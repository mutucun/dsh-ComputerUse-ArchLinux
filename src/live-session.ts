/** Latest-frame desktop sessions for low-latency Computer Use loops. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { DesktopBackend } from './backend.ts'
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
    snapshotId: string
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
  windowId: number
  area: 'window' | 'output'
  stream: FrameStream<LiveFrameResult>
  expiresAt: number
  actions: number
  stopped: boolean
}

/** Owns a bounded latest-frame session. Every action consumes the current stream frame token. */
export class LiveSessionManager {
  private readonly sessions = new Map<z.infer<typeof LiveSessionId>, Session>()
  private readonly starts = new Map<object | undefined, number[]>()
  private readonly batches = new Map<object | undefined, number[]>()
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
    if (this.sessions.size >= this.maxSessions) throw new Error('Too many live desktop sessions')
    const ownerCount = [...this.sessions.values()].filter(session => session.owner === owner).length
    if (ownerCount >= this.maxSessionsPerOwner) throw new Error('Too many live desktop sessions for this Agent')
    this.checkRate(this.starts, owner, this.maxSessionStartsPerMinute, 'Live session start rate limit exceeded')
    const id = LiveSessionId.parse(randomUUID())
    const stream = new FrameStream<LiveFrameResult>(
      currentSignal => this.capture(windowId, area, owner, currentSignal, id),
      { intervalMs: Math.max(50, Math.round(1000 / this.fps)), timeoutMs: this.backend.configForLive.commandTimeoutMs },
    )
    const frame = await stream.start(signal)
    this.sessions.set(id, { id, owner, windowId, area, stream, expiresAt: this.now() + this.ttlMs, actions: 0, stopped: false })
    this.recordRate(this.starts, owner)
    return frame
  }

  async frame(id: string, owner: object | undefined, signal: AbortSignal) {
    const session = this.get(id, owner)
    session.expiresAt = this.now() + this.ttlMs
    return session.stream.latest ?? session.stream.refresh(signal)
  }

  async action(id: string, frameId: string, actions: LiveAction[], owner: object | undefined, signal: AbortSignal) {
    const session = this.get(id, owner)
    const latest = session.stream.latest
    if (!latest || latest.data.frameId !== frameId) throw new Error('Live frame expired; request a fresh frame before acting')
    this.checkRate(this.batches, owner, this.maxActionBatchesPerMinute, 'Live action batch rate limit exceeded')
    await session.stream.pause()
    try {
      if ((session.stream.latest?.data.frameId ?? '') !== frameId) throw new Error('Live frame expired; request a fresh frame before acting')
      const results: { kind: string; dispatched: boolean }[] = []
      for (const action of actions) {
        signal.throwIfAborted()
        const result = await this.backend.input(session.stream.latest!.data.snapshotId as any, action as any, owner, signal)
        results.push({ kind: action.kind, dispatched: Boolean(result.dispatched) })
        session.actions++
        await session.stream.refresh(signal)
      }
      session.expiresAt = this.now() + this.ttlMs
      this.recordRate(this.batches, owner)
      return { results, frame: session.stream.latest! }
    } finally {
      session.stream.resume()
    }
  }

  async stop(id: string, owner: object | undefined) {
    const session = this.get(id, owner)
    this.stopSession(session)
    this.sessions.delete(session.id)
    return { stopped: true, sessionId: session.id }
  }

  /** Observable stream counters for diagnostics and tests. */
  stats(id: string, owner: object | undefined): LiveSessionStats {
    const session = this.get(id, owner)
    return { frames: session.stream.captures, droppedFrames: session.stream.dropped, actions: session.actions }
  }

  async dispose() {
    for (const session of this.sessions.values()) this.stopSession(session)
    this.sessions.clear()
  }

  private checkRate(map: Map<object | undefined, number[]>, owner: object | undefined, limit: number, message: string): void {
    const now = this.now()
    const recent = (map.get(owner) ?? []).filter(time => now - time < this.actionWindowMs)
    map.set(owner, recent)
    if (recent.length >= limit) throw new Error(message)
  }

  private recordRate(map: Map<object | undefined, number[]>, owner: object | undefined): void {
    const recent = map.get(owner) ?? []
    recent.push(this.now())
    map.set(owner, recent)
  }

  private async capture(windowId: number, area: 'window' | 'output', owner: object | undefined, signal: AbortSignal, sessionId: string): Promise<LiveFrameResult> {
    const result = await this.backend.capture(windowId, owner, signal, area)
    return { ...result, data: { ...result.data, coordinates: 'stored-image-pixels' as const, sessionId, frameId: LiveFrameId.parse(randomUUID()), capturedAt: Date.now() } }
  }

  private get(id: string, owner: object | undefined) {
    const session = this.sessions.get(LiveSessionId.parse(id))
    if (!session || session.stopped || session.expiresAt <= this.now() || session.owner !== owner) throw new Error('Unknown, expired or foreign live session')
    return session
  }

  private stopSession(session: Session) {
    session.stopped = true
    session.stream.stop()
  }
}
