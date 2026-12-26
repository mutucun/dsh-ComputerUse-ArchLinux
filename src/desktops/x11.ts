/** X11 desktop: EWMH/ICCCM window inventory, `import` capture and XTest input. */
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { Commands } from '../commands.ts'
import type { Config } from '../config.ts'
import type { Desktop, PointerEvent } from '../desktop.ts'
import { scrollSteps } from '../input.ts'
import type { DesktopState, Frame } from '../state.ts'
import type { WindowRequest } from '../windows.ts'

const Geometry = z.object({ X: z.int(), Y: z.int(), WIDTH: z.int().min(2), HEIGHT: z.int().min(2) })
const BUTTONS = { left: 1, middle: 2, right: 3 } as const
const MODIFIERS: Record<string, string> = { ctrl: 'ctrl', alt: 'alt', shift: 'shift', logo: 'super', altgr: 'ISO_Level3_Shift' }
const ROOT_PROPERTIES = ['_NET_CLIENT_LIST_STACKING', '_NET_CLIENT_LIST', '_NET_ACTIVE_WINDOW', '_NET_CURRENT_DESKTOP', '_NET_NUMBER_OF_DESKTOPS', '_NET_SUPPORTED']
const MAX_CLIENTS = 64
const MAX_DESKTOPS = 256
const ALL_DESKTOPS = 0xffffffff

/** Parse `xrandr --listmonitors`, falling back to one screen-sized output. */
export function parseMonitors(listing: string, screen: { width: number; height: number }): DesktopState['outputs'] {
  const entries: [string, DesktopState['outputs'][string]][] = []
  for (const line of listing.split('\n')) {
    const match = /^\s*\d+:\s+\+?(\*?)(\S+)\s+(\d+)\/\d+x(\d+)\/\d+(?:\+(-?\d+)|(-\d+))(?:\+(-?\d+)|(-\d+))(?:\s|$)/u.exec(line)
    if (!match) continue
    const [, primary, name, width, height, x, negativeX, y, negativeY] = match
    const logical = { x: Number(x ?? negativeX), y: Number(y ?? negativeY), width: Number(width), height: Number(height), scale: 1, transform: 'Normal' as const }
    if (![logical.x, logical.y, logical.width, logical.height].every(Number.isSafeInteger) || !logical.width || !logical.height) continue
    if (primary) entries.unshift([name!, { logical }])
    else entries.push([name!, { logical }])
  }
  if (!entries.length) {
    entries.push(['screen', { logical: { x: 0, y: 0, ...screen, scale: 1, transform: 'Normal' } }])
  }
  return Object.fromEntries(entries)
}

function monitorFor(outputs: DesktopState['outputs'], { X, Y, WIDTH, HEIGHT }: z.infer<typeof Geometry>) {
  let best: string | undefined
  let area = 0
  for (const [name, { logical }] of Object.entries(outputs)) {
    if (!logical) continue
    const width = Math.min(X + WIDTH, logical.x + logical.width) - Math.max(X, logical.x)
    const height = Math.min(Y + HEIGHT, logical.y + logical.height) - Math.max(Y, logical.y)
    if (width > 0 && height > 0 && width * height > area) {
      best = name
      area = width * height
    }
  }
  return best
}

function cardinal(value?: string): number | undefined {
  if (!value || !/^(?:0x[\da-f]+|\d+)$/iu.test(value)) return undefined
  const number = Number(value)
  return number <= 0xffffffff ? number : undefined
}

function clientIds(text: string, focused?: number): number[] {
  const ids = new Set<number>()
  for (const token of text.split(/[,\s]+/u)) {
    const id = cardinal(token)
    if (id) ids.add(id)
  }
  // EWMH stacking order runs bottom to top. Keep the active client even with focus-follows-mouse.
  const clients = [...ids].slice(-MAX_CLIENTS)
  if (focused && ids.has(focused) && !clients.includes(focused)) clients[0] = focused
  return clients
}

function rootProperties(text: string) {
  const properties = new Map<string, string>()
  for (const line of text.split('\n')) {
    const match = /^(_NET_\w+)\(\w+\)(?:\s*=|:\s*window id #)(.*)$/u.exec(line)
    if (match) properties.set(match[1]!, match[2]!.trim())
  }
  const list = properties.get('_NET_CLIENT_LIST_STACKING') ?? properties.get('_NET_CLIENT_LIST')
  const supported = properties.get('_NET_SUPPORTED')?.split(/[,\s]+/u)
  const focused = cardinal(properties.get('_NET_ACTIVE_WINDOW'))
  const current = cardinal(properties.get('_NET_CURRENT_DESKTOP'))
  return {
    clients: list === undefined ? undefined : clientIds(list, focused),
    focused, current,
    activate: supported?.includes('_NET_ACTIVE_WINDOW') ?? focused !== undefined,
    move: supported?.includes('_NET_WM_DESKTOP') ?? current !== undefined,
    count: Math.min(cardinal(properties.get('_NET_NUMBER_OF_DESKTOPS')) ?? 0, MAX_DESKTOPS),
  }
}

/** Read `WM_CLASS` and `_NET_WM_PID` values out of `xprop` output. */
export function parseProps(text: string): { appId: string | null; pid: number | null; desktop: number | null } {
  const cls = /WM_CLASS\(STRING\) = (.*)/u.exec(text)
  const pid = /_NET_WM_PID\(CARDINAL\) = (\d+)/u.exec(text)
  const desk = /^_NET_WM_DESKTOP\(CARDINAL\) = (\S+)/mu.exec(text)
  let appId: string | null = null
  if (cls?.[1]) {
    const parts = [...cls[1].matchAll(/"([^"]*)"/gu)].map(m => m[1])
    appId = parts.at(-1) ?? null
  }
  return { appId, pid: cardinal(pid?.[1]) ?? null, desktop: cardinal(desk?.[1]) ?? null }
}

export class X11Desktop implements Desktop {
  readonly name = 'x11'
  private manager?: { activate: boolean; move: boolean }
  private inputReady = false
  constructor(private readonly commands: Commands, private readonly config: Config, private readonly helper: (request: object, signal: AbortSignal) => Promise<unknown>) {}

  async initialize(signal: AbortSignal): Promise<unknown> {
    const { screen, outputs, root } = await this.inspect(signal)
    return {
      desktop: 'x11', display: this.config.display ?? null, screen, outputs: Object.keys(outputs),
      inventory: root.clients ? 'ewmh' : 'xdotool', windowActions: root.move ? ['focus', 'move'] : ['focus'],
      capture: 'ImageMagick import', input: 'xdotool/XTest',
      limitations: [
        'No portable float or tile actions. Visibility does not account for occlusion.',
        `At most ${MAX_CLIENTS} clients and ${MAX_DESKTOPS} numbered desktops are queried.`,
        'Capture requires import. Input requires XTest and a compatible keyboard layout.',
        ...(!root.clients ? ['Only visible named windows are discoverable without EWMH client lists.'] : []),
        ...(!root.move ? ['Moving between desktops requires EWMH _NET_WM_DESKTOP support.'] : []),
      ],
    }
  }

  private async inspect(signal: AbortSignal) {
    const geometry = await this.run([this.config.xdotoolCommand, 'getdisplaygeometry'], signal)
    const dimensions = geometry.trim().split(/\s+/u)
    const [width, height] = dimensions.map(cardinal)
    if (!width || !height || dimensions.length !== 2) throw new Error('xdotool getdisplaygeometry returned no usable screen size')
    const screen = { width, height }
    const monitors = await this.optional([this.config.xrandrCommand, '--listmonitors'], signal)
    const root = rootProperties(await this.optional([this.config.xpropCommand, '-root', ...ROOT_PROPERTIES], signal))
    this.manager = { activate: root.activate, move: root.move }
    return { screen, outputs: parseMonitors(monitors, screen), root }
  }

  private run(argv: string[], signal: AbortSignal, input?: string): Promise<string> {
    return this.commands.run(argv, signal, input)
  }

  private async optional(argv: string[], signal: AbortSignal): Promise<string> {
    try {
      return await this.run(argv, signal)
    } catch {
      signal.throwIfAborted()
      return ''
    }
  }

  private async visibleClients(signal: AbortSignal, focused?: number): Promise<number[]> {
    try {
      return clientIds(await this.run([this.config.xdotoolCommand, 'search', '--onlyvisible', '--name', '.'], signal), focused)
    } catch (error) {
      signal.throwIfAborted()
      // xdotool search exits 1 with empty stderr when there are no matches.
      if (error instanceof Error && error.message.trim() === `${this.config.xdotoolCommand} failed (1):`) return []
      throw error
    }
  }

  async state(signal: AbortSignal): Promise<DesktopState> {
    const { outputs, root } = await this.inspect(signal)
    const primary = Object.keys(outputs)[0]!
    // A zero active window or an empty client list is meaningful on a managed desktop.
    const focused = root.focused ?? cardinal((await this.optional([this.config.xdotoolCommand, 'getwindowfocus'], signal)).trim())
    const listed = root.clients ?? await this.visibleClients(signal, focused)
    const windows: DesktopState['windows'] = []
    for (const id of listed) {
      let geometry: z.infer<typeof Geometry>
      let title: string | null
      try {
        const shell = await this.run([this.config.xdotoolCommand, 'getwindowgeometry', '--shell', String(id)], signal)
        const fields = shell.matchAll(/^(X|Y|WIDTH|HEIGHT)=(-?\d+)$/gmu)
        geometry = Geometry.parse(Object.fromEntries([...fields].map(([, key, value]) => [key, Number(value)])))
        title = (await this.run([this.config.xdotoolCommand, 'getwindowname', String(id)], signal)).trim() || null
      } catch {
        signal.throwIfAborted()
        continue
      }
      let props = ''
      try {
        props = await this.run([this.config.xpropCommand, '-id', String(id), 'WM_CLASS', '_NET_WM_PID', '_NET_WM_DESKTOP', '_NET_WM_STATE', 'WM_STATE'], signal)
      } catch (error) {
        signal.throwIfAborted()
        // Only the --onlyvisible fallback establishes visibility without xprop.
        if (root.clients || (error instanceof Error && error.message.includes('BadWindow'))) continue
      }
      const output = monitorFor(outputs, geometry)
      const origin = outputs[output ?? primary]!.logical!
      const meta = parseProps(props)
      const desktop = meta.desktop === null || meta.desktop === ALL_DESKTOPS ? root.current ?? 0 : meta.desktop
      const hidden = /^_NET_WM_STATE\(ATOM\).*\b_NET_WM_STATE_HIDDEN\b|^\s*window state: Iconic\b/mu.test(props)
      const visible = !!output && !hidden && (root.current === undefined || desktop === root.current)
      windows.push({
        id,
        title,
        app_id: meta.appId,
        pid: meta.pid,
        workspace_id: desktop,
        ...(output ? { output } : {}),
        visible,
        is_focused: visible && id === focused,
        layout: {
          tile_pos_in_workspace_view: [geometry.X - origin.x, geometry.Y - origin.y],
          window_offset_in_tile: [0, 0],
          window_size: [geometry.WIDTH, geometry.HEIGHT],
        },
      })
    }
    const desktops = new Set(Array.from({ length: root.count }, (_, id) => id))
    if (root.current !== undefined) desktops.add(root.current)
    for (const window of windows) if (window.workspace_id !== null) desktops.add(window.workspace_id)
    if (!desktops.size) desktops.add(0)
    return {
      windows,
      workspaces: [...desktops].sort((a, b) => a - b).map(id => ({ id, idx: id, name: String(id), output: primary, is_active: root.current === undefined || root.current === id })),
      outputs,
    }
  }

  async windowAction(request: WindowRequest, signal: AbortSignal): Promise<void> {
    if (request.action === 'focus') {
      await this.run([this.config.xdotoolCommand, this.manager?.activate ? 'windowactivate' : 'windowfocus', String(request.windowId)], signal)
      return
    }
    if (request.action === 'move') {
      if (request.workspaceId === undefined) throw new Error('A current workspaceId is required for move')
      if (this.manager?.move === false) throw new Error('Moving windows requires EWMH _NET_WM_DESKTOP support')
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
        const offset = (value: number) => value < 0 ? String(value) : `+${value}`
        await this.run([this.config.importCommand, '-window', 'root', '-crop',
          `${frame.width}x${frame.height}${offset(frame.outputX + frame.x)}${offset(frame.outputY + frame.y)}`, path], signal)
      }
      if ((await stat(path)).size > this.config.maxImageBytes) throw new Error('Screenshot exceeds maxImageBytes')
      return await readFile(path, { signal })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  private async prepareInput(signal: AbortSignal): Promise<void> {
    if (this.inputReady) return
    await this.helper({ platform: 'x11', operation: 'prepare_xtest' }, signal)
    signal.throwIfAborted()
    this.inputReady = true
  }

  async pointer(event: PointerEvent, frame: Frame, signal: AbortSignal): Promise<void> {
    const move = (point: PointerEvent['point']) => {
      if (!(point.x >= frame.x && point.x < frame.x + frame.width && point.y >= frame.y && point.y < frame.y + frame.height)) {
        throw new Error('Pointer coordinates are outside the captured frame')
      }
      const x = frame.outputX + Math.floor(point.x)
      const y = frame.outputY + Math.floor(point.y)
      return [this.config.xdotoolCommand, 'mousemove', '--sync', ...(x < 0 || y < 0 ? ['--'] : []), String(x), String(y)]
    }
    const start = move(event.point)
    const target = event.kind === 'drag' && event.target ? move(event.target) : undefined
    if (event.kind === 'drag' && !target) throw new Error('Drag requires a target point')
    await this.prepareInput(signal)
    await this.run(start, signal)
    if (event.kind === 'click') {
      await this.run([this.config.xdotoolCommand, 'click', String(BUTTONS[event.button])], signal)
      return
    }
    if (target) {
      signal.throwIfAborted()
      const button = String(BUTTONS[event.button])
      try {
        await this.run([this.config.xdotoolCommand, 'mousedown', button], signal)
        await this.run(target, signal)
      } finally {
        // Cancellation can arrive after XTest received the press but before xdotool exits.
        await this.run([this.config.xdotoolCommand, 'mouseup', button], AbortSignal.timeout(2000))
      }
      signal.throwIfAborted()
      return
    }
    if (event.kind === 'scroll') {
      const amount = event.amount ?? 0
      const button = event.axis === 'horizontal' ? (amount > 0 ? 7 : 6) : (amount > 0 ? 5 : 4)
      for (let step = 0; step < Math.min(Math.abs(scrollSteps(amount)), 20); step++) {
        await this.run([this.config.xdotoolCommand, 'click', String(button)], signal)
      }
    }
  }

  async type(text: string, signal: AbortSignal): Promise<void> {
    await this.prepareInput(signal)
    await this.run([this.config.xdotoolCommand, 'type', '--clearmodifiers', '--delay', '12', '--file', '-'], signal, text)
  }

  async key(key: string, modifiers: string[], signal: AbortSignal): Promise<void> {
    await this.prepareInput(signal)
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
