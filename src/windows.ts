/** Compositor-specific window inventory and semantic actions, behind one seam. */
import type { DesktopState } from './state.ts'
import type { Helper } from './helper.ts'

/** One validated semantic window operation. */
export interface WindowRequest {
  windowId: number
  action: 'focus' | 'move' | 'float' | 'tile'
  workspaceId?: number | undefined
}

/** Window layer a deployment selects; capture and input stay compositor-agnostic. */
export interface WindowLayer {
  /** Compositor family reported in observations and errors. */
  readonly name: string
  /** Read windows, workspaces and logical outputs. */
  state(signal: AbortSignal): Promise<DesktopState>
  /** Verify compositor-specific preconditions once at startup. */
  initialize(signal: AbortSignal): Promise<void>
  /** Dispatch one semantic action; the caller has already rechecked identity. */
  action(request: WindowRequest, signal: AbortSignal): Promise<void>
}

/** Compositors this build can drive. */
export type Compositor = 'niri' | 'sway' | 'hyprland' | 'generic' | 'portal'

/** Output transform spelling shared by niri, sway and Hyprland. */
export type OutputTransform = NonNullable<DesktopState['outputs'][string]['logical']>['transform']

const TRANSFORMS: Record<string, OutputTransform> = {
  normal: 'Normal', '0': 'Normal',
  '90': '90', '1': '90',
  '180': '180', '2': '180',
  '270': '270', '3': '270',
  flipped: 'Flipped', '4': 'Flipped',
  'flipped-90': 'Flipped90', '5': 'Flipped90',
  'flipped-180': 'Flipped180', '6': 'Flipped180',
  'flipped-270': 'Flipped270', '7': 'Flipped270',
}

/** Normalize a compositor's transform spelling; unknown values reject instead of guessing. */
export function transformName(value: string | number): OutputTransform {
  const name = TRANSFORMS[String(value).toLowerCase()]
  if (!name) throw new Error(`Unsupported output transform: ${String(value)}`)
  return name
}

/** Apply the configured app-id allow list; an empty list means every application. */
export function allowedWindows(state: DesktopState, allowed: string[]): DesktopState['windows'] {
  if (allowed.length === 0) return state.windows
  return state.windows.filter(window => window.app_id !== null && allowed.includes(window.app_id))
}

/** Build the shared state shape from absolute layout rectangles on one output. */
export function windowOnOutput(options: {
  id: number
  title: string | null
  appId: string | null
  pid: number | null
  workspaceId: number | null
  focused: boolean
  output: { x: number; y: number; width: number; height: number }
  rect: { x: number; y: number; width: number; height: number }
}): DesktopState['windows'][number] {
  const { output, rect } = options
  return {
    id: options.id,
    title: options.title,
    app_id: options.appId,
    pid: options.pid,
    workspace_id: options.workspaceId,
    is_focused: options.focused,
    layout: {
      tile_pos_in_workspace_view: [rect.x - output.x, rect.y - output.y],
      window_offset_in_tile: [0, 0],
      window_size: [rect.width, rect.height],
    },
  }
}

/** Helper-backed window actions keep one request shape across compositors. */
export function helperAction(helper: Helper, action: object, signal: AbortSignal): Promise<void> {
  return helper({ operation: 'window_action', action }, signal).then(() => undefined)
}
