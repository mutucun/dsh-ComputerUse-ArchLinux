/** Latest-frame desktop sessions for low-latency Computer Use loops. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { DesktopBackend, LiveCapture, SnapshotId } from './backend.ts'
import { FrameStream } from './frame-stream.ts'
import { Input } from './input.ts'

export const LiveSessionId = z.string().uuid().brand<'LinuxLiveSessionId'>()
export const LiveFrameId = z.string().uuid().brand<'LinuxLiveFrameId'>()
export const LiveActions = z.array(Input).min(1).max(16)
export type LiveAction = z.infer<typeof Input>

export interface LiveFrameResult {
  data: {
    sessionId: string
    frameId: string
    snapshotId: z.infer<typeof SnapshotId>
    windowId: number
    area: 'window' | 'output'
    output: string
    width: number
    height: number
    coordinates: 'stored-image-pixels'
    capturedAt: number
  }
  image: ImageAttachmentRef
}

export interface LiveSessionLimits {
  /** Maximum live sessions held by this backend. */
  maxSessions?: number
  /** Maximum live sessions per Agent owner. */
  maxSessionsPerOwner?: number
  /** Sliding-window limits for starts and action batches. */
  maxSessionStartsPerMinute?: number
  maxActionBatchesPerMinute?: number
  actionWindowMs?: number
  /** Clock injection for deterministic rate-limit tests. */
  now?: () => number
}

export interface LiveSessionStats {
  frames: number
  droppedFrames: number
  actions: number
}

type Session = {
  id: z.infer<typeof LiveSessionId>
  owner: object | undefined
  capture: LiveCapture
  stream: FrameStream<LiveFrameResult>
  expiresAt: number
  idle?: NodeJS.Timeout
  actions: number
  stopped: boolean
}

/** Owns a bounded latest-frame session. Every action consumes the current stream frame token. */
export class LiveSessionManager {
  private readonly sessions = new Map<z.infer<typeof LiveSessionId>, Session>()
  private disposed = false
  // Keep rate limits across stops without retaining Agents after their lifetime.
  private readonly anonymous = {}
  private readonly starts = new WeakMap<object, number[]>()
  private readonly batches = new WeakMap<object, number[]>()
  private readonly maxSessions: number
  private readonly maxSessionsPerOwner: number
  private readonly maxSessionStartsPerMinute: number
  private readonly maxActionBatchesPerMinute: number
  private readonly actionWindowMs: number
  private readonly now: () => number

  constructor(private readonly backend: DesktopBackend, private readonly ttlMs = 30_000, private readonly fps = 2,
    limits: LiveSessionLimits = {}) {
    this.maxSessions = limits.maxSessions ?? 8
    this.maxSessionsPerOwner = limits.maxSessionsPerOwner ?? 4
    this.maxSessionStartsPerMinute = limits.maxSessionStartsPerMinute ?? 10
    this.maxActionBatchesPerMinute = limits.maxActionBatchesPerMinute ?? 120
    this.actionWindowMs = limits.actionWindowMs ?? 60_000
    this.now = limits.now ?? (() => Date.now())
  }

  async start(windowId: number, area: 'window' | 'output', owner: object | undefined, signal: AbortSignal) {
    if (this.disposed) throw new Error('Live session manager unloaded')
    // Timers may be delayed by a busy event loop. Never count expired slots.
    for (const session of this.sessions.values()) if (session.expiresAt <= this.now()) this.stopSession(session)
    if (this.sessions.size >= this.maxSessions) throw new Error('Too many live desktop sessions')
    const ownerCount = [...this.sessions.values()].filter(session => session.owner === owner).length
    if (ownerCount >= this.maxSessionsPerOwner) throw new Error('Too many live desktop sessions for this Agent')
    this.checkRate(this.starts, owner, this.maxSessionStartsPerMinute, 'Live session start rate limit exceeded')
    const id = LiveSessionId.parse(randomUUID())
    const capture: LiveCapture = {}
    const stream = new FrameStream<LiveFrameResult>(async (currentSignal, previous) => {
      const last = capture.last
      const reusable = last?.valid() !== false
      const { data, image } = await this.backend.capture(windowId, owner, currentSignal, area, capture)
      // Background observations may renew an unchanged view. Explicit refreshes
      // after input never reuse an action token, even if no pixels changed.
      const unchanged = previous && reusable && last?.fingerprint === capture.last?.fingerprint && previous.image.attachmentId === image.attachmentId
        && previous.data.width === data.width && previous.data.height === data.height && previous.data.output === data.output
      const frameId = unchanged ? previous.data.frameId : LiveFrameId.parse(randomUUID())
      return { image, data: { ...data, coordinates: 'stored-image-pixels', sessionId: id, frameId, capturedAt: this.now() } }
    }, { intervalMs: Math.max(50, Math.round(1000 / this.fps)), timeoutMs: this.backend.configForLive.commandTimeoutMs,
      queue: this.backend.queue, discard: () => { capture.last?.release(); delete capture.last } })
    let frame: LiveFrameResult
    try {
      frame = await stream.start(signal)
      if (this.disposed) throw new Error('Live session manager unloaded')
    } catch (error) {
      stream.stop()
      throw error
    }
    const session: Session = { id, owner, capture, stream, expiresAt: 0, actions: 0, stopped: false }
    this.sessions.set(id, session)
    this.renew(session)
    this.recordRate(this.starts, owner)
    return frame
  }

  async frame(id: string, owner: object | undefined, signal: AbortSignal) {
    const session = this.get(id, owner)
    signal.throwIfAborted()
    if (session.stream.error !== undefined) throw session.stream.error
    this.renew(session)
    if (session.capture.last?.valid() === false) return session.stream.refresh(signal)
    return session.stream.latest ?? session.stream.refresh(signal)
  }

  async action(id: string, frameId: string, actions: LiveAction[], owner: object | undefined, signal: AbortSignal) {
    const session = this.get(id, owner)
    const latest = session.stream.latest
    if (!latest || latest.data.frameId !== frameId || session.capture.last?.valid() === false) throw new Error('Live frame expired; request a fresh frame before acting')
    this.checkRate(this.batches, owner, this.maxActionBatchesPerMinute, 'Live action batch rate limit exceeded')
    // A foreground action is active work, never idle time.
    clearTimeout(session.idle)
    session.expiresAt = Infinity
    try {
      await session.stream.pause()
      if ((session.stream.latest?.data.frameId ?? '') !== frameId) throw new Error('Live frame expired; request a fresh frame before acting')
      const results: { kind: string; dispatched: boolean }[] = []
      for (const action of actions) {
        signal.throwIfAborted()
        try {
          const result = await this.backend.input(session.stream.latest!.data.snapshotId, action, owner, signal)
          results.push({ kind: action.kind, dispatched: Boolean(result.dispatched) })
          session.actions++
          await session.stream.refresh(signal)
        } catch (error) {
          // A partial dispatch must never become retryable through its old frame.
          session.stream.invalidate(error)
          throw error
        }
      }
      this.recordRate(this.batches, owner)
      return { results, frame: session.stream.latest! }
    } finally {
      this.renew(session)
      session.stream.resume()
    }
  }

  async stop(id: string, owner: object | undefined) {
    const session = this.get(id, owner)
    this.stopSession(session)
    return { stopped: true, sessionId: session.id }
  }

  /** Observable stream counters for diagnostics and tests. */
  stats(id: string, owner: object | undefined): LiveSessionStats {
    const session = this.get(id, owner)
    return { frames: session.stream.captures, droppedFrames: session.stream.dropped, actions: session.actions }
  }

  async dispose() {
    this.disposed = true
    for (const session of this.sessions.values()) this.stopSession(session)
  }

  private checkRate(map: WeakMap<object, number[]>, owner: object | undefined, limit: number, message: string): void {
    const now = this.now()
    const key = owner ?? this.anonymous
    const recent = (map.get(key) ?? []).filter(time => now - time < this.actionWindowMs)
    map.set(key, recent)
    if (recent.length >= limit) throw new Error(message)
  }

  private recordRate(map: WeakMap<object, number[]>, owner: object | undefined): void {
    const key = owner ?? this.anonymous
    const recent = map.get(key) ?? []
    recent.push(this.now())
    map.set(key, recent)
  }

  private get(id: string, owner: object | undefined) {
    const session = this.sessions.get(LiveSessionId.parse(id))
    if (session && session.expiresAt <= this.now()) this.stopSession(session)
    if (!session || session.stopped || session.owner !== owner) throw new Error('Unknown, expired or foreign live session')
    return session
  }

  private renew(session: Session) {
    if (session.stopped) return
    clearTimeout(session.idle)
    session.expiresAt = this.now() + this.ttlMs
    session.idle = setTimeout(() => this.stopSession(session), this.ttlMs)
    session.idle.unref()
  }

  private stopSession(session: Session) {
    clearTimeout(session.idle)
    this.sessions.delete(session.id)
    session.stopped = true
    session.stream.stop()
  }
}
