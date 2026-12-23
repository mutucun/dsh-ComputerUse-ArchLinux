/** Latest-frame desktop sessions for low-latency Computer Use loops. */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { DesktopBackend } from './backend.ts'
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

type Session = {
  id: z.infer<typeof LiveSessionId>
  owner: object | undefined
  windowId: number
  area: 'window' | 'output'
  frame: LiveFrameResult
  expiresAt: number
  timer?: ReturnType<typeof setInterval> | undefined
  refreshing: boolean
  stopped: boolean
}

/** Owns a bounded latest-frame session. Every action consumes the current snapshot. */
export class LiveSessionManager {
  private readonly sessions = new Map<z.infer<typeof LiveSessionId>, Session>()
  constructor(private readonly backend: DesktopBackend, private readonly ttlMs = 30_000, private readonly fps = 2) {}

  async start(windowId: number, area: 'window' | 'output', owner: object | undefined, signal: AbortSignal) {
    const id = LiveSessionId.parse(randomUUID())
    const frame = await this.capture(windowId, area, owner, signal, id)
    const session: Session = { id, owner, windowId, area, frame, expiresAt: Date.now() + this.ttlMs, refreshing: false, stopped: false }
    session.timer = setInterval(() => { void this.refresh(session).catch(() => undefined) }, Math.max(100, Math.round(1000 / this.fps)))
    session.timer.unref()
    this.sessions.set(id, session)
    return frame
  }

  async frame(id: string, owner: object | undefined, signal: AbortSignal) {
    const session = this.get(id, owner)
    session.frame = await this.capture(session.windowId, session.area, owner, signal, session.id)
    session.expiresAt = Date.now() + this.ttlMs
    return session.frame
  }

  async action(id: string, frameId: string, actions: LiveAction[], owner: object | undefined, signal: AbortSignal) {
    const session = this.get(id, owner)
    if (session.frame.data.frameId !== frameId) throw new Error('Live frame expired; request a fresh frame before acting')
    const results: { kind: string; dispatched: boolean }[] = []
    for (const action of actions) {
      signal.throwIfAborted()
      const result = await this.backend.input(session.frame.data.snapshotId as any, action as any, owner, signal)
      results.push({ kind: action.kind, dispatched: Boolean(result.dispatched) })
      session.frame = await this.capture(session.windowId, session.area, owner, signal, session.id)
    }
    session.expiresAt = Date.now() + this.ttlMs
    return { results, frame: session.frame }
  }

  async stop(id: string, owner: object | undefined) {
    const session = this.get(id, owner)
    this.stopSession(session)
    this.sessions.delete(session.id)
    return { stopped: true, sessionId: session.id }
  }

  async dispose() {
    for (const session of this.sessions.values()) this.stopSession(session)
    this.sessions.clear()
  }

  private async refresh(session: Session) {
    if (session.stopped || session.refreshing || session.expiresAt <= Date.now()) {
      if (session.expiresAt <= Date.now()) { this.stopSession(session); this.sessions.delete(session.id) }
      return
    }
    session.refreshing = true
    try {
      session.frame = await this.capture(session.windowId, session.area, session.owner, AbortSignal.timeout(this.backend.configForLive.commandTimeoutMs), session.id)
    } finally { session.refreshing = false }
  }

  private async capture(windowId: number, area: 'window' | 'output', owner: object | undefined, signal: AbortSignal, sessionId: string): Promise<LiveFrameResult> {
    const result = await this.backend.capture(windowId, owner, signal, area)
    return { ...result, data: { ...result.data, coordinates: 'stored-image-pixels' as const, sessionId, frameId: LiveFrameId.parse(randomUUID()), capturedAt: Date.now() } }
  }

  private get(id: string, owner: object | undefined) {
    const session = this.sessions.get(LiveSessionId.parse(id))
    if (!session || session.stopped || session.expiresAt <= Date.now() || session.owner !== owner) throw new Error('Unknown, expired or foreign live session')
    return session
  }

  private stopSession(session: Session) {
    session.stopped = true
    if (session.timer) clearInterval(session.timer)
  }
}
