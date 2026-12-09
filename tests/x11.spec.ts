/** X11 parsing, capture and input wiring, without a running X server. */
import { expect, it } from 'vitest'
import type { Commands } from '../src/commands.ts'
import { Config, detectDesktop, sessionEnvironment } from '../src/index.ts'
import { X11Desktop, parseMonitors, parseProps } from '../src/desktops/x11.ts'
import { frameFor, type DesktopState } from '../src/state.ts'

/** Answers recorded fixtures per argv prefix and records what the desktop asked for. */
class Fixture implements Commands {
  readonly calls: string[][] = []
  constructor(private readonly answers: Record<string, string | Error>) {}
  async run(argv: string[]): Promise<string> {
    this.calls.push(argv)
    const key = argv.slice(1, 3).join(' ')
    const value = this.answers[key] ?? this.answers[argv[1] ?? ''] ?? ''
    if (value instanceof Error) throw value
    return value
  }
}

const screen = '1920 1080'
const monitors = 'Monitors: 1\n 0: +*eDP-1 1920/344x1080/193+0+0  eDP-1\n'
const geometry = 'WINDOW=52428803\nX=100\nY=200\nWIDTH=800\nHEIGHT=600\nSCREEN=0\n'

function desktop(overrides: Record<string, string | Error> = {}) {
  const commands = new Fixture({
    'getdisplaygeometry': screen,
    '--listmonitors': monitors,
    'getwindowfocus': '52428803',
    'search --onlyvisible': '52428803\n52428804\n',
    'getwindowgeometry --shell': geometry,
    'getwindowname': 'Fixture window\n',
    '-id': '_NET_WM_PID(CARDINAL) = 42\n_NET_WM_DESKTOP(CARDINAL) = 1\nWM_CLASS(STRING) = "fixture", "Fixture"\n',
    ...overrides,
  })
  return { commands, layer: new X11Desktop(commands, Config({}), async () => ({ nodes: [], truncated: false })) }
}

it('parses xrandr monitors and falls back to one screen-sized output', () => {
  const parsed = parseMonitors(monitors, { width: 1920, height: 1080 })
  expect(parsed['eDP-1']?.logical).toMatchObject({ x: 0, y: 0, width: 1920, height: 1080, scale: 1 })
  expect(parseMonitors('Monitors: 0\n', { width: 1280, height: 720 })).toEqual({
    screen: { logical: { x: 0, y: 0, width: 1280, height: 720, scale: 1, transform: 'Normal' } },
  })
})

it('extracts app identity, pid and desktop from xprop output', () => {
  expect(parseProps('WM_CLASS(STRING) = "a", "B"\n_NET_WM_PID(CARDINAL) = 7\n_NET_WM_DESKTOP(CARDINAL) = 2\n'))
    .toEqual({ appId: 'B', pid: 7, desktop: 2 })
  expect(parseProps('')).toEqual({ appId: null, pid: null, desktop: null })
})

it('maps X11 windows onto the shared state shape', async () => {
  const { layer } = desktop()
  const state = await layer.state(new AbortController().signal)
  expect(state.outputs['eDP-1']?.logical).toMatchObject({ width: 1920, height: 1080 })
  expect(state.windows[0]).toMatchObject({ id: 52428803, title: 'Fixture window', app_id: 'Fixture', pid: 42, workspace_id: 1, is_focused: true })
  expect(state.windows[0]?.layout).toMatchObject({ tile_pos_in_workspace_view: [100, 200], window_size: [800, 600] })
  expect(state.workspaces).toEqual([{ id: 1, idx: 1, name: '1', output: 'eDP-1', is_active: true }])
})

it('captures the window or a cropped root and types through xdotool', async () => {
  const { commands, layer } = desktop()
  const signal = new AbortController().signal
  const state: DesktopState = await layer.state(signal)
  const frame = frameFor(state, 52428803)
  await expect(layer.capture(frame, signal)).rejects.toThrow()
  await expect(layer.capture({ ...frame, area: 'output' }, signal)).rejects.toThrow()
  await layer.type('你好 x11', signal)
  await layer.key('Return', ['ctrl'], signal)
  const captureCalls = commands.calls.filter(argv => argv[1] === '-window')
  expect(captureCalls[0]?.slice(1, 3)).toEqual(['-window', '52428803'])
  expect(captureCalls[1]?.slice(1, 5)).toEqual(['-window', 'root', '-crop', '800x600+100+200'])
  expect(commands.calls.some(argv => argv[1] === 'type' && argv.at(-1) === '你好 x11')).toBe(true)
  expect(commands.calls.some(argv => argv[1] === 'key' && argv.at(-1) === 'ctrl+Return')).toBe(true)
})

it('focuses and moves windows, and refuses float or tile', async () => {
  const { commands, layer } = desktop()
  const signal = new AbortController().signal
  await layer.windowAction({ windowId: 7, action: 'focus' }, signal)
  await layer.windowAction({ windowId: 7, action: 'move', workspaceId: 2 }, signal)
  expect(commands.calls.map(argv => argv.slice(1, 3).join(' '))).toEqual(['windowfocus 7', 'set_desktop_for_window 7'])
  await expect(layer.windowAction({ windowId: 7, action: 'float' }, signal)).rejects.toThrow('no portable float action')
})

it('drives the pointer with XTest button numbers', async () => {
  const { commands, layer } = desktop()
  const signal = new AbortController().signal
  const state = await layer.state(signal)
  const frame = frameFor(state, 52428803)
  await layer.pointer({ kind: 'click', button: 'right', axis: 'vertical', point: { x: 150, y: 260 } }, frame, signal)
  await layer.pointer({ kind: 'drag', button: 'left', axis: 'vertical', point: { x: 150, y: 260 }, target: { x: 200, y: 300 } }, frame, signal)
  await layer.pointer({ kind: 'scroll', button: 'left', axis: 'vertical', amount: 2, point: { x: 150, y: 260 } }, frame, signal)
  const pointer = new Set(['mousemove', 'click', 'mousedown', 'mouseup'])
  const sent = commands.calls.filter(argv => pointer.has(argv[1] ?? ''))
  expect(sent.map(argv => argv.slice(1).join(' '))).toEqual([
    'mousemove --sync 150 260', 'click 3',
    'mousemove --sync 150 260', 'mousedown 1', 'mousemove --sync 200 300', 'mouseup 1',
    'mousemove --sync 150 260', 'click 5', 'click 5',
  ])
})

it('detects X11 from DISPLAY and builds its session environment', () => {
  expect(detectDesktop(Config({}), { DISPLAY: ':0' })).toBe('x11')
  expect(detectDesktop(Config({}), { WAYLAND_DISPLAY: 'wayland-1', DISPLAY: ':0' })).toBe('wayland')
  expect(detectDesktop(Config({ desktop: 'x11' }), {})).toBe('x11')
  expect(detectDesktop(Config({ waylandDisplay: 'wayland-test' }), {})).toBe('wayland')
  expect(detectDesktop(Config({ display: ':0' }), {})).toBe('x11')
  expect(() => detectDesktop(Config({}), {})).toThrow('Cannot detect the display server')
  expect(sessionEnvironment(Config({}), { DISPLAY: ':0' }, 'niri', 'x11')).toEqual({ DISPLAY: ':0', LC_CTYPE: 'C.UTF-8' })
  expect(() => sessionEnvironment(Config({}), {}, 'niri', 'x11')).toThrow('DISPLAY')
})
