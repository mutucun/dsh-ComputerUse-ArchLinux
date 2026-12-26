/** Desktop operations behind one seam, so a new display server is a new implementation. */
import type { DesktopState, Frame } from './state.ts'
import type { WindowRequest } from './windows.ts'

/** One resolved pointer operation, in output-local logical coordinates. */
export interface PointerEvent {
  kind: 'move' | 'click' | 'drag' | 'scroll'
  button: 'left' | 'right' | 'middle'
  axis: 'vertical' | 'horizontal'
  point: { x: number; y: number }
  target?: { x: number; y: number } | undefined
  amount?: number | undefined
}

/** Everything the shared tool layer needs from a display server. */
export interface Desktop {
  /** Display server reported in observations and errors. */
  readonly name: string
  /** Verify prerequisites once at startup; returns the capability record to publish. */
  initialize(signal: AbortSignal): Promise<unknown>
  /** A live refresh may only reuse the grant selected on its first capture. */
  prepareCapture?(windowId: number, area: Frame['area'], owner: object | undefined, signal: AbortSignal, grantId?: string): Promise<void>
  dispose?(): Promise<void>
  /** Read windows, workspaces and logical outputs. */
  state(signal: AbortSignal): Promise<DesktopState>
  /** Dispatch one semantic window action; identity has already been rechecked. */
  windowAction(request: WindowRequest, signal: AbortSignal): Promise<void>
  /** Capture exactly this frame and return PNG bytes. */
  capture(frame: Frame, signal: AbortSignal): Promise<Buffer>
  /** Move and press at an already-mapped logical point. */
  pointer(event: PointerEvent, frame: Frame, signal: AbortSignal): Promise<void>
  /** Type literal text into the focused surface. */
  type(text: string, signal: AbortSignal): Promise<void>
  /** Press one key with modifiers. */
  key(key: string, modifiers: string[], signal: AbortSignal): Promise<void>
  /** Read a bounded accessibility tree; the caller validates the payload. */
  tree(request: object, signal: AbortSignal): Promise<unknown>
  /** Invoke one advertised accessibility action; the caller validates the payload. */
  activate(request: object, signal: AbortSignal): Promise<unknown>
}
