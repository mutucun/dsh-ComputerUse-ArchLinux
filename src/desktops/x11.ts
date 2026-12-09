/** X11 desktop: EWMH/ICCCM window inventory, `import` capture and XTest input. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { Commands } from '../commands.ts'
import type { Config } from '../config.ts'
import type { Desktop, PointerEvent } from '../desktop.ts'
import type { DesktopState, Frame } from '../state.ts'
import type { WindowRequest } from '../windows.ts'

const Geometry = z.object({ X: z.number(), Y: z.number(), WIDTH: z.number(), HEIGHT: z.number() })
const BUTTONS = { left: 1, middle: 2, right: 3 } as const
const MODIFIERS: Record<string, string> = { ctrl: 'ctrl', alt: 'alt', shift: 'shift', logo: 'super', altgr: 'ISO_Level3_Shift' }

/** Parse `xrandr --listmonitors`, falling back to one screen-sized output. */
export function parseMonitors(listing: string, screen: { width: number; height: number }): DesktopState['outputs'] {
  const outputs: DesktopState['outputs'] = {}
  for (const line of listing.split('\n')) {
    const match = /^\s*\d+:\s+\+?\*?([\w.-]+)\s+(\d+)\/\d+x(\d+)\/\d+\+(-?\d+)\+(-?\d+)/u.exec(line)
    if (!match) continue
    const [, name, width, height, x, y] = match
    outputs[name!] = { logical: { x: Number(x), y: Number(y), width: Number(width), height: Number(height), scale: 1, transform: 'Normal' } }
  }
  if (Object.keys(outputs).length === 0) {
    outputs['screen'] = { logical: { x: 0, y: 0, width: screen.width, height: screen.height, scale: 1, transform: 'Normal' } }
  }
  return outputs
}

/** Read `WM_CLASS` and `_NET_WM_PID` values out of `xprop` output. */
export function parseProps(text: string): { appId: string | null; pid: number | null; desktop: number | null } {
  const cls = /WM_CLASS\(STRING\) = (.*)/u.exec(text)
  const pid = /_NET_WM_PID\(CARDINAL\) = (\d+)/u.exec(text)
  const desk = /_NET_WM_DESKTOP\(CARDINAL\) = (\d+)/u.exec(text)
  let appId: string | null = null
  if (cls?.[1]) {
    const parts = [...cls[1].matchAll(/"([^"]*)"/gu)].map(m => m[1])
    appId = parts.at(-1) ?? null
  }
  return { appId, pid: pid ? Number(pid[1]) : null, desktop: desk ? Number(desk[1]) : null }
}

export class X11Desktop implements Desktop {
  readonly name = 'x11'
  constructor(private readonly commands: Commands, private readonly config: Config, private readonly helper: (request: object, signal: AbortSignal) => Promise<unknown>) {}

  async initialize(signal: AbortSignal): Promise<unknown> {
    const geometry = await this.run([this.config.xdotoolCommand, 'getdisplaygeometry'], signal)
    const [width, height] = geometry.trim().split(/\s+/u).map(Number)
    if (!width || !height) throw new Error('xdotool getdisplaygeometry returned no usable screen size')
    return { display: this.config.display ?? null, screen: { width, height } }
  }

  private run(argv: string[], signal: AbortSignal, input?: string): Promise<string> {
    return this.commands.run(argv, signal, input)
  }

  async state(signal: AbortSignal): Promise<DesktopState> {
    const screen = await this.run([this.config.xdotoolCommand, 'getdisplaygeometry'], signal)
    const [width, height] = screen.trim().split(/\s+/u).map(Number)
    let monitors = ''
    try {
      monitors = await this.run([this.config.xrandrCommand, '--listmonitors'], signal)
    } catch {
      monitors = ''
    }
    const outputs = parseMonitors(monitors, { width: width ?? 0, height: height ?? 0 })
    const primary = Object.keys(outputs)[0]!
    const origin = outputs[primary]!.logical!
    // Without a window manager XGetInputFocus reports the root window, which
    // xdotool treats as an error; that simply means nothing holds focus yet.
    let focused = 0
    try {
      focused = Number((await this.run([this.config.xdotoolCommand, 'getwindowfocus'], signal)).trim())
    } catch {
      focused = 0
    }
    const listed = (await this.run([this.config.xdotoolCommand, 'search', '--onlyvisible', '--name', '.'], signal))
      .split('\n').map(value => Number(value.trim())).filter(value => Number.isSafeInteger(value) && value > 0).slice(0, 64)
    const windows: DesktopState['windows'] = []
    for (const id of listed) {
      let geometry: z.infer<typeof Geometry>
      try {
        geometry = Geometry.parse(Object.fromEntries((await this.run([this.config.xdotoolCommand, 'getwindowgeometry', '--shell', String(id)], signal))
          .split('\n').filter(Boolean).map(line => line.split('=') as [string, string]).map(([k, v]) => [k, Number(v)])))
      } catch {
        continue
      }
      if (geometry.WIDTH < 2 || geometry.HEIGHT < 2) continue
      const title = (await this.run([this.config.xdotoolCommand, 'getwindowname', String(id)], signal)).trim() || null
      let props = ''
      try {
        props = await this.run([this.config.xpropCommand, '-id', String(id), 'WM_CLASS', '_NET_WM_PID', '_NET_WM_DESKTOP'], signal)
      } catch {
        props = ''
      }
      const meta = parseProps(props)
      windows.push({
        id,
        title,
        app_id: meta.appId,
        pid: meta.pid,
        workspace_id: meta.desktop ?? 0,
        is_focused: id === focused,
        layout: {
          tile_pos_in_workspace_view: [geometry.X - origin.x, geometry.Y - origin.y],
          window_offset_in_tile: [0, 0],
          window_size: [geometry.WIDTH, geometry.HEIGHT],
        },
      })
    }
    const desktops = new Set<number>()
    for (const window of windows) if (window.workspace_id !== null) desktops.add(window.workspace_id)
    return {
      windows,
      workspaces: [...desktops].sort((a, b) => a - b).map(id => ({ id, idx: id, name: String(id), output: primary, is_active: true })),
      outputs,
    }
  }

  async windowAction(request: WindowRequest, signal: AbortSignal): Promise<void> {
    if (request.action === 'focus') {
      // `windowfocus` works without a window manager; `windowactivate` needs EWMH.
      await this.run([this.config.xdotoolCommand, 'windowfocus', String(request.windowId)], signal)
      return
    }
    if (request.action === 'move') {
      if (request.workspaceId === undefined) throw new Error('A current workspaceId is required for move')
      await this.run([this.config.xdotoolCommand, 'set_desktop_for_window', String(request.windowId), String(request.workspaceId)], signal)
      return
    }
    throw new Error(`X11 has no portable ${request.action} action; focus or move instead`)
  }

  async capture(frame: Frame, signal: AbortSignal): Promise<Buffer> {
    const root = await mkdtemp(join(tmpdir(), 'dsh-x11-capture-'))
    try {
      const path = join(root, 'window.png')
      if (frame.area === 'window') {
        await this.run([this.config.importCommand, '-window', String(frame.window.id), path], signal)
      } else {
        await this.run([this.config.importCommand, '-window', 'root', '-crop',
          `${frame.width}x${frame.height}+${frame.outputX + frame.x}+${frame.outputY + frame.y}`, path], signal)
      }
      return await readFile(path)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  async pointer(event: PointerEvent, _frame: Frame, signal: AbortSignal): Promise<void> {
    const absolute = (point: { x: number; y: number }) => [String(Math.round(point.x + _frame.outputX)), String(Math.round(point.y + _frame.outputY))]
    await this.run([this.config.xdotoolCommand, 'mousemove', '--sync', ...absolute(event.point)], signal)
    if (event.kind === 'click') {
      await this.run([this.config.xdotoolCommand, 'click', String(BUTTONS[event.button])], signal)
      return
    }
    if (event.kind === 'drag') {
      if (!event.target) throw new Error('Drag requires a target point')
      await this.run([this.config.xdotoolCommand, 'mousedown', String(BUTTONS[event.button])], signal)
      await this.run([this.config.xdotoolCommand, 'mousemove', '--sync', ...absolute(event.target)], signal)
      await this.run([this.config.xdotoolCommand, 'mouseup', String(BUTTONS[event.button])], signal)
      return
    }
    if (event.kind === 'scroll') {
      const amount = event.amount ?? 0
      const button = event.axis === 'horizontal' ? (amount > 0 ? 7 : 6) : (amount > 0 ? 5 : 4)
      for (let step = 0; step < Math.min(Math.abs(Math.round(amount)), 20); step++) {
        await this.run([this.config.xdotoolCommand, 'click', String(button)], signal)
      }
    }
  }

  async type(text: string, signal: AbortSignal): Promise<void> {
    await this.run([this.config.xdotoolCommand, 'type', '--clearmodifiers', '--delay', '12', '--', text], signal)
  }

  async key(key: string, modifiers: string[], signal: AbortSignal): Promise<void> {
    const chord = [...modifiers.map(modifier => MODIFIERS[modifier] ?? modifier), key].join('+')
    await this.run([this.config.xdotoolCommand, 'key', '--clearmodifiers', chord], signal)
  }

  tree(request: object, signal: AbortSignal): Promise<unknown> {
    return this.helper({ ...request, platform: 'x11' }, signal)
  }

  activate(request: object, signal: AbortSignal): Promise<unknown> {
    return this.helper({ ...request, platform: 'x11' }, signal)
  }
}
