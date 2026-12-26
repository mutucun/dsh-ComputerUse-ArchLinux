/** Niri observations, bounded snapshot capabilities and serialized desktop operations. */
import { createHash, randomUUID } from 'node:crypto'
import type { AttachmentStore, ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import { z } from 'zod'
import type { Config } from './config.ts'
import type { Commands } from './commands.ts'
import { DesktopQueue } from './commands.ts'
import { frameFor, mapPoint, type DesktopState, type Frame } from './state.ts'
import { allowedWindows, type WindowRequest } from './windows.ts'
import type { Desktop } from './desktop.ts'
import { targetId } from './windows/generic.ts'
import { LiveSessionManager } from './live-session.ts'
import { Input } from './input.ts'
export { Input } from './input.ts'

/** Opaque, activation-local observation capability. */
export const SnapshotId = z.string().uuid().brand<'NiriSnapshotId'>()
/** An AT-SPI node is re-resolved and matched before activation. */
export const AccessibleNode = z.object({ path: z.array(z.number().int().nonnegative()).max(32), name: z.string(), role: z.string(), actions: z.array(z.string()) })
const Tree = z.object({ nodes: z.array(AccessibleNode), truncated: z.boolean() })
const AccessibleIdentity = z.object({ pid: z.number().int().positive(), title: z.string().min(1) })
const AccessibleList = z.object({ targets: z.array(AccessibleIdentity) })
type SemanticTarget = { id: number; pid: number; title: string; fingerprint?: string }
/** Private to one live stream. Never serialized into tool results. */
export interface LiveCapture {
  grantId?: string
  last?: {
    fingerprint: string
    digest: string
    image: ImageAttachmentRef
    valid(): boolean
    release(): void
  }
}
type Snapshot = { owner: object | undefined; expires: number } & (
  | { kind: 'image'; image: ImageAttachmentRef; frame: Frame }
  | { kind: 'tree'; nodes: z.infer<typeof AccessibleNode>[]; target: SemanticTarget }
)

/** Stateful provider implementation; the plugin owns its queue and all registrations. */
export class DesktopBackend {
  readonly queue: DesktopQueue
  readonly live: LiveSessionManager
  private readonly snapshots = new Map<z.infer<typeof SnapshotId>, Snapshot>()
  private capabilities: unknown
  get captureTimeoutMs() { return this.desktop.prepareCapture ? this.config.portalTimeoutMs : this.config.commandTimeoutMs }
  constructor(private readonly commands: Commands, private readonly config: Config, private readonly attachments: AttachmentStore,
    private readonly desktop: Desktop) {
    this.queue = new DesktopQueue(config.maxPendingCalls, config.commandTimeoutMs)
    this.live = new LiveSessionManager(this)
  }
  get configForLive() { return this.config }

  /** Verify the selected compositor and required protocols without moving input.
   * @param signal - startup cancellation.
   */
  async initialize(signal: AbortSignal): Promise<void> {
    this.capabilities = await this.desktop.initialize(signal)
  }

  /** Query current IPC state; these three reads are not an atomic compositor transaction.
   * @param signal - execution cancellation.
   * @returns parsed windows, stable workspace ids and logical output geometry.
   */
  async state(signal: AbortSignal): Promise<DesktopState> {
    const state = await this.desktop.state(signal)
    return { ...state, windows: allowedWindows(state, this.config.allowedAppIds) }
  }

  /** Observe without launching apps, activating windows or reading clipboard contents.
   * @param signal - invocation cancellation.
   * @returns current state and the selected session's capabilities.
   */
  async observe(signal: AbortSignal) {
    const state = await this.state(signal)
    const result = { ...state, capabilities: this.capabilities, readOnly: this.config.readOnly.get() }
    if (!this.independentAccessibility()) return result
    try {
      return { ...result, accessibilityTargets: await this.accessibleTargets(signal) }
    } catch (error) {
      signal.throwIfAborted()
      return { ...result, accessibilityTargets: [], notices: [...(state.notices ?? []),
        `AT-SPI unavailable: ${String(error).split('\n')[0]?.slice(0, 160)}`] }
    }
  }

  /** Capture a client rectangle or its entire output without changing the clipboard.
   * @param windowId - stable window id from observation.
   * @param owner - invoking Agent, used to scope snapshot capabilities.
   * @param signal - invocation cancellation.
   * @param area - explicit capture extent; output includes other visible applications.
   * @param live - optional per-session grant and last observation.
   * @returns a durable image reference and input-coordinate metadata.
   */
  async capture(windowId: number, owner: object | undefined, signal: AbortSignal, area: 'window' | 'output' = 'window', live?: LiveCapture) {
    await this.desktop.prepareCapture?.(windowId, area, owner, signal, live?.grantId)
    const { frame, data } = await this.nativeCapture(windowId, signal, area)
    signal.throwIfAborted()
    // Compare source bytes before paying for normalization and durable storage.
    // Only the immutable image reference is reused, never an input capability.
    const digest = live ? createHash('sha256').update(data).digest('hex') : undefined
    const cached = live?.last
    const image = cached && cached.digest === digest && cached.fingerprint === frame.fingerprint && cached.valid()
      ? cached.image : await this.attachments.saveImage({ data, mediaType: 'image/png', name: 'niri-window.png' })
    signal.throwIfAborted()
    cached?.release()
    const expires = Date.now() + this.config.snapshotTtlMs
    const snapshotId = this.remember({ kind: 'image', owner, frame, image, expires })
    if (live && digest !== undefined) {
      if (frame.window.sessionId) live.grantId = frame.window.sessionId
      live.last = { fingerprint: frame.fingerprint, digest, image,
        valid: () => this.snapshots.has(snapshotId) && expires > Date.now(),
        release: () => { this.snapshots.delete(snapshotId) } }
    }
    return { data: { snapshotId, windowId, area, output: frame.output, width: image.width, height: image.height, coordinates: 'stored-image-pixels' }, image }
  }

  /** Capture raw PNG bytes for the official CUA native protocol. */
  async nativeCapture(windowId: number, signal: AbortSignal, area: 'window' | 'output' = 'window') {
    const frame = frameFor(await this.state(signal), windowId, area)
    const data = await this.desktop.capture(frame, signal)
    if (frameFor(await this.state(signal), windowId, area).fingerprint !== frame.fingerprint) {
      throw new Error('Window changed during capture; capture again')
    }
    if (data.byteLength > this.config.maxImageBytes) throw new Error('Screenshot exceeds maxImageBytes')
    return { data, frame }
  }

  /** Use niri's semantic API instead of simulated desktop shortcuts.
   * @param request - focus or move operation, with app identity copied from observation.
   * @param signal - invocation cancellation.
   * @returns dispatch acknowledgement and a fresh, non-atomic state observation.
   */
  async windowAction(request: { windowId: number; expectedAppId: string | null; action: 'focus' | 'move' | 'float' | 'tile'; workspaceId?: number | undefined }, signal: AbortSignal) {
    this.writable()
    const state = await this.state(signal)
    const window = state.windows.find(item => item.id === request.windowId)
    if (!window || window.app_id !== request.expectedAppId) throw new Error('Window identity changed or is not allowed; observe again')
    if (request.action === 'move' && !state.workspaces.some(item => item.id === request.workspaceId)) throw new Error('A current workspaceId is required for move')
    this.writable()
    this.snapshots.clear()
    const target: WindowRequest = { windowId: request.windowId, action: request.action, ...(request.workspaceId === undefined ? {} : { workspaceId: request.workspaceId }) }
    await this.desktop.windowAction(target, signal)
    return { dispatched: true, ...await this.state(signal) }
  }

  /** Dispatch one pixel/keyboard operation, consuming its fresh observation token.
   * @param id - image snapshot capability.
   * @param action - bounded, validated input operation.
   * @param owner - invoking Agent.
   * @param signal - invocation cancellation.
   * @returns dispatch acknowledgement; applications must still be observed for success.
   */
  async input(id: z.infer<typeof SnapshotId>, action: z.infer<typeof Input>, owner: object | undefined, signal: AbortSignal) {
    this.writable()
    const snapshot = await this.current(id, owner, signal)
    if (snapshot.kind !== 'image') throw new Error('Input requires a screenshot snapshotId')
    const { targetKind, is_focused } = snapshot.frame.window
    const sharedOutput = this.config.allowedAppIds.length === 0 && snapshot.frame.area === 'output' && (
      (targetKind === 'portal' && this.desktop.name === 'portal') ||
      (targetKind === 'output' && this.desktop.name === 'generic' && this.config.allowOutputInput))
    if (!is_focused && !sharedOutput) throw new Error('Focus the target window and capture again before input')
    if (action.kind === 'text' && (action.text.length > this.config.maxTextLength || action.text.includes('\0'))) throw new Error('Text is too long or contains NUL')
    let point: { x: number; y: number } | undefined
    let target: { x: number; y: number } | undefined
    if ('x' in action) {
      point = mapPoint(snapshot.frame, snapshot.image, action.x, action.y)
      if (action.kind === 'drag') {
        if (action.toX === undefined || action.toY === undefined) throw new Error('Drag requires toX and toY')
        target = mapPoint(snapshot.frame, snapshot.image, action.toX, action.toY)
      }
      if (action.kind === 'scroll' && action.amount === undefined) throw new Error('Scroll requires amount')
    }
    this.writable()
    this.snapshots.clear() // Failed or partial input also invalidates earlier capabilities.
    if (action.kind === 'text') await this.desktop.type(action.text, signal)
    else if (action.kind === 'key') await this.desktop.key(action.key, action.modifiers, signal)
    else {
      await this.desktop.pointer({
        kind: action.kind, button: action.button, axis: action.axis, amount: action.amount,
        point: point!, ...(target ? { target } : {}),
      }, snapshot.frame, signal)
    }
    return { dispatched: true, windowId: snapshot.frame.window.id, instruction: 'Observe application state before deciding whether the task succeeded.' }
  }

  /** Read a bounded accessibility tree for one unambiguously matched app window.
   * @param windowId - visible window id.
   * @param owner - invoking Agent.
   * @param signal - invocation cancellation.
   * @returns semantic node paths, actions and a scoped snapshot id.
   */
  async tree(windowId: number, owner: object | undefined, signal: AbortSignal) {
    const target = await this.semanticTarget(windowId, signal)
    const tree = Tree.parse(await this.desktop.tree({ ...this.accessibilityRequest(target), operation: 'tree' }, signal))
    const snapshotId = this.remember({ kind: 'tree', target, owner, expires: Date.now() + this.config.snapshotTtlMs, nodes: tree.nodes })
    return { snapshotId, windowId, ...tree }
  }

  /** Run a supplementary AT-SPI operation for one official CUA window target.
   * @param windowId - shared window id, or undefined for a global AT-SPI operation.
   * @param request - helper operation fields, such as set_value or select_text.
   * @param signal - execution cancellation.
   */
  async accessibilityOperation(windowId: number | undefined, request: object, signal: AbortSignal) {
    this.writable()
    if (!this.config.accessibility) throw new Error('Accessibility is disabled in this deployment')
    const target = windowId === undefined ? undefined : await this.semanticTarget(windowId, signal)
    // Resolving a target may outlive an operator change to the volatile setting.
    signal.throwIfAborted()
    this.writable()
    this.snapshots.clear()
    return this.desktop.tree(target ? { ...this.accessibilityRequest(target), ...request } : request, signal)
  }

  /** Activate only a node/action pair advertised by this Agent's prior tree.
   * @param id - tree snapshot capability.
   * @param path - exact child-index path in that tree.
   * @param action - advertised AT-SPI action name.
   * @param owner - invoking Agent.
   * @param signal - invocation cancellation.
   * @returns application dispatch acknowledgement.
   */
  async activate(id: z.infer<typeof SnapshotId>, path: number[], action: string, owner: object | undefined, signal: AbortSignal) {
    this.writable()
    const snapshot = await this.current(id, owner, signal)
    if (snapshot.kind !== 'tree') throw new Error('Accessibility actions require a tree snapshotId')
    const node = snapshot.nodes.find(item => JSON.stringify(item.path) === JSON.stringify(path))
    if (!node || !node.actions.includes(action)) throw new Error('Node/action was not advertised in this snapshot')
    this.writable()
    this.snapshots.clear()
    return z.object({ dispatched: z.literal(true) }).parse(await this.desktop.activate({ ...this.accessibilityRequest(snapshot.target), operation: 'act', node, action }, signal))
  }

  /** Stop pending input before the plugin releases the exclusive provider slot. */
  async dispose(): Promise<void> { await this.live.dispose(); await this.queue.dispose(); this.snapshots.clear(); await this.desktop.dispose?.() }

  private writable(): void { if (this.config.readOnly.get()) throw new Error('Desktop is read-only; enable input in trusted plugin Settings first') }
  private independentAccessibility() { return this.desktop.name === 'generic' || this.desktop.name === 'portal' }
  private async accessibleTargets(signal: AbortSignal): Promise<SemanticTarget[]> {
    if (!this.config.accessibility || this.config.allowedAppIds.length) return []
    const timeoutMs = Math.min(2000, this.config.commandTimeoutMs)
    const list = AccessibleList.parse(await this.desktop.tree({ operation: 'list_accessible', maxNodes: this.config.maxTreeNodes,
      maxTextLength: this.config.maxTextLength, timeoutMs }, AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])))
    return list.targets.map(({ pid, title }) => ({ pid, title, id: 2 ** 50 + targetId('atspi', JSON.stringify([pid, title])) }))
  }
  private async semanticTarget(id: number, signal: AbortSignal): Promise<SemanticTarget> {
    if (!this.config.accessibility) throw new Error('Accessibility is disabled in this deployment')
    if (this.independentAccessibility()) {
      const matches = (await this.accessibleTargets(signal)).filter(target => target.id === id)
      if (matches.length !== 1) throw new Error('Use an unambiguous ID from niri_observe.accessibilityTargets')
      return matches[0]!
    }
    const frame = frameFor(await this.state(signal), id, 'output')
    if (frame.window.pid === null || frame.window.title === null) throw new Error('AT-SPI requires a window PID and title')
    return { id, pid: frame.window.pid, title: frame.window.title, fingerprint: frame.fingerprint }
  }
  private accessibilityRequest({ pid, title }: SemanticTarget) {
    return { pid, title, maxNodes: this.config.maxTreeNodes, maxDepth: this.config.maxTreeDepth, maxTextLength: this.config.maxTextLength, timeoutMs: this.config.commandTimeoutMs }
  }
  private remember(snapshot: Snapshot): z.infer<typeof SnapshotId> {
    for (const [id, item] of this.snapshots) if (item.expires <= Date.now()) this.snapshots.delete(id)
    while (this.snapshots.size >= this.config.maxSnapshots) this.snapshots.delete(this.snapshots.keys().next().value!)
    const id = SnapshotId.parse(randomUUID())
    this.snapshots.set(id, snapshot)
    return id
  }
  private async current(id: z.infer<typeof SnapshotId>, owner: object | undefined, signal: AbortSignal): Promise<Snapshot> {
    const snapshot = this.snapshots.get(id)
    if (!snapshot || snapshot.owner !== owner || snapshot.expires <= Date.now()) throw new Error('Unknown, expired, consumed, or foreign snapshotId; observe again')
    const changed = snapshot.kind === 'tree'
      ? JSON.stringify(await this.semanticTarget(snapshot.target.id, signal)) !== JSON.stringify(snapshot.target)
      : frameFor(await this.state(signal), snapshot.frame.window.id, snapshot.frame.area).fingerprint !== snapshot.frame.fingerprint
    if (changed) throw new Error('Focus, identity or window geometry changed; observe again')
    if (snapshot.expires <= Date.now()) throw new Error('Snapshot expired during validation; observe again')
    return snapshot
  }
}
