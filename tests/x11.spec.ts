/** X11 parsing, capture and input wiring, without a running X server. */
import { stat, writeFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import type { Commands } from '../src/commands.ts'
import { Config, detectDesktop, sessionEnvironment } from '../src/index.ts'
import { X11Desktop, parseMonitors, parseProps } from '../src/desktops/x11.ts'
import { frameFor, type DesktopState } from '../src/state.ts'

/** Answers recorded fixtures per argv prefix and records what the desktop asked for. */
class Fixture implements Commands {
  readonly calls: string[][] = []
  readonly stdin: string[] = []
  onCommand?: (argv: string[], signal: AbortSignal) => Promise<void> | void
  constructor(private readonly answers: Record<string, string | Error>) {}
  async run(argv: string[], signal: AbortSignal, input?: string): Promise<string> {
    signal.throwIfAborted()
    this.calls.push(argv)
    if (input !== undefined) this.stdin.push(input)
    await this.onCommand?.(argv, signal)
    signal.throwIfAborted()
    const key = argv.slice(1, 3).join(' ')
    const value = this.answers[argv.slice(1).join(' ')] ?? this.answers[key] ?? this.answers[argv[1] ?? ''] ?? ''
    if (value instanceof Error) throw value
    return value
  }
}

const screen = '1920 1080'
const monitors = 'Monitors: 1\n 0: +*eDP-1 1920/344x1080/193+0+0  eDP-1\n'
const dual = 'Monitors: 2\n 0: +eDP-1 1920/344x1080/193+0+0  eDP-1\n 1: +*DP-2 1280/337x1024/270+1920+56  DP-2\n'
const geometry = 'WINDOW=52428803\nX=100\nY=200\nWIDTH=800\nHEIGHT=600\nSCREEN=0\n'

function desktop(overrides: Record<string, string | Error> = {}, config = Config({})) {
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
  return { commands, layer: new X11Desktop(commands, config, async () => ({ nodes: [], truncated: false })) }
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

it('locates clients independently on the same desktop and chooses the largest visible intersection', async () => {
  const { layer } = desktop({
    getdisplaygeometry: '3200 1080', '--listmonitors': dual,
    'search --onlyvisible': '52428803\n52428804\n52428805\n52428806',
    'getwindowgeometry --shell 52428804': geometry.replace('X=100', 'X=2000'),
    'getwindowgeometry --shell 52428805': geometry.replace('X=100', 'X=1800'),
    'getwindowgeometry --shell 52428806': geometry.replace('X=100', 'X=4000'),
  })
  const state = await layer.state(new AbortController().signal)
  expect(state.workspaces).toEqual([{ id: 1, idx: 1, name: '1', output: 'DP-2', is_active: true }])
  expect(state.windows.map(w => w.output)).toEqual(['eDP-1', 'DP-2', 'DP-2', undefined])
  expect(state.windows[1]?.layout.tile_pos_in_workspace_view).toEqual([80, 144])
  expect(state.windows[2]?.layout.tile_pos_in_workspace_view).toEqual([-120, 144])
  expect(state.windows[3]?.visible).toBe(false)
  expect(frameFor(state, 52428803)).toMatchObject({ output: 'eDP-1', x: 100, y: 200 })
  expect(frameFor(state, 52428804)).toMatchObject({ output: 'DP-2', outputX: 1920, outputY: 56, x: 80, y: 144 })
  expect(frameFor(state, 52428805, 'output')).toMatchObject({ output: 'DP-2', width: 1280 })
  expect(() => frameFor(state, 52428806, 'output')).toThrow('not visible')
})

it('uses EWMH clients and desktop membership including empty, minimized and all-desktop windows', async () => {
  const { layer, commands } = desktop({
    '-root': [
      '_NET_CLIENT_LIST_STACKING(WINDOW): window id # 0x20, 0x21, 0x20, 0x22, 0x23',
      '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x21',
      '_NET_CURRENT_DESKTOP(CARDINAL) = 2',
      '_NET_NUMBER_OF_DESKTOPS(CARDINAL) = 4',
    ].join('\n'),
    '-id 33': '_NET_WM_DESKTOP(CARDINAL) = 2',
    '-id 34': '_NET_WM_DESKTOP(CARDINAL) = 4294967295',
    '-id 35': '_NET_WM_STATE(ATOM) = _NET_WM_STATE_HIDDEN, _NET_WM_STATE_ABOVE',
  })
  const state = await layer.state(new AbortController().signal)
  expect(state.windows.map(w => [w.id, w.workspace_id, w.visible, w.is_focused])).toEqual([
    [32, 1, false, false], [33, 2, true, true], [34, 2, true, false], [35, 2, false, false],
  ])
  expect(state.workspaces.map(w => [w.id, w.is_active])).toEqual([[0, false], [1, false], [2, true], [3, false]])
  expect(commands.calls.some(argv => argv[1] === 'search')).toBe(false)
  expect(() => frameFor(state, 35, 'output')).toThrow('not visible')
})

it('returns an empty fallback desktop for xdotool no-match, but propagates real search errors', async () => {
  const signal = new AbortController().signal
  const { layer } = desktop({
    '-root': new Error('xprop unavailable'), '--listmonitors': new Error('RandR unavailable'),
    getwindowfocus: new Error('root has focus'), 'search --onlyvisible': new Error('xdotool failed (1): '),
  })
  const state = await layer.state(signal)
  expect(state.windows).toEqual([])
  expect(state.workspaces).toEqual([{ id: 0, idx: 0, name: '0', output: 'screen', is_active: true }])
  const failed = desktop({ 'search --onlyvisible': new Error('xdotool failed (1): Cannot open display') })
  await expect(failed.layer.state(signal)).rejects.toThrow('Cannot open display')
})

it('keeps the top of a long stacking list within the observation budget and bounds empty desktops', async () => {
  const ids = Array.from({ length: 70 }, (_, i) => `0x${(i + 1).toString(16)}`)
  const { layer } = desktop({ '-root': [
    `_NET_CLIENT_LIST_STACKING(WINDOW): window id # ${ids.join(', ')}`,
    '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x46', '_NET_NUMBER_OF_DESKTOPS(CARDINAL) = 4294967295',
    '_NET_CURRENT_DESKTOP(CARDINAL) = 1',
  ].join('\n') })
  const state = await layer.state(new AbortController().signal)
  expect(state.windows).toHaveLength(64)
  expect(state.windows.at(-1)).toMatchObject({ id: 70, is_focused: true })
  expect(state.workspaces).toHaveLength(256)
})

it('keeps remaining clients when windows disappear mid-query, without guessing a focus', async () => {
  const { layer, commands } = desktop({
    '-root': '_NET_CLIENT_LIST(WINDOW): window id # 0x10, 0x11, 0x12, 0x13\n_NET_ACTIVE_WINDOW(WINDOW): window id # 0x0',
    'getwindowgeometry --shell 16': new Error('BadWindow'), 'getwindowname 17': new Error('BadWindow'),
    '-id 18': new Error('X Error: BadWindow (invalid Window parameter)'), getwindowfocus: '19', 'getwindowname 19': '',
  })
  const state = await layer.state(new AbortController().signal)
  expect(state.windows).toHaveLength(1)
  expect(state.windows[0]).toMatchObject({ id: 19, title: null, is_focused: false })
  expect(commands.calls.some(argv => argv[1] === 'getwindowfocus')).toBe(false)
})

it('rejects malformed display geometry and ignores windows with incomplete shell coordinates', async () => {
  const signal = new AbortController().signal
  for (const size of ['0 1080', '-1 720', '1920 1080 junk']) {
    await expect(desktop({ getdisplaygeometry: size }).layer.state(signal)).rejects.toThrow('screen size')
  }
  const { layer } = desktop({ 'getwindowgeometry --shell 52428803': geometry.replace('X=100', 'X=') })
  const state = await layer.state(signal)
  expect(state.windows.map(w => w.id)).toEqual([52428804])
})

it('reports the detected outputs, window manager actions and limits, and activates managed clients', async () => {
  const { layer, commands } = desktop({
    getdisplaygeometry: '3200 1080', '--listmonitors': dual,
    '-root': '_NET_SUPPORTED(ATOM) = _NET_ACTIVE_WINDOW, _NET_WM_DESKTOP\n_NET_CLIENT_LIST(WINDOW): window id # \n_NET_CURRENT_DESKTOP(CARDINAL) = 3',
  })
  const signal = new AbortController().signal
  expect(await layer.initialize(signal)).toMatchObject({
    screen: { width: 3200, height: 1080 }, outputs: ['DP-2', 'eDP-1'],
    inventory: 'ewmh', windowActions: ['focus', 'move'], limitations: expect.arrayContaining([expect.stringContaining('float')]),
  })
  const state = await layer.state(signal)
  expect(state.windows).toEqual([])
  expect(state.workspaces).toEqual([{ id: 3, idx: 3, name: '3', output: 'DP-2', is_active: true }])
  await layer.windowAction({ action: 'focus', windowId: 7 }, signal)
  expect(commands.calls.at(-1)).toEqual(['xdotool', 'windowactivate', '7'])
  const bare = desktop({ '-root': new Error('no EWMH'), '--listmonitors': new Error('no RandR') })
  expect(await bare.layer.initialize(signal)).toMatchObject({ outputs: ['screen'], inventory: 'xdotool', windowActions: ['focus'] })
  await bare.layer.windowAction({ action: 'focus', windowId: 7 }, signal)
  expect(bare.commands.calls.at(-1)).toEqual(['xdotool', 'windowfocus', '7'])
  await expect(bare.layer.windowAction({ action: 'move', windowId: 7, workspaceId: 1 }, signal)).rejects.toThrow('EWMH')
})

it('captures the window or a cropped root and types through xdotool', async () => {
  const { commands, layer } = desktop()
  const signal = new AbortController().signal
  const state: DesktopState = await layer.state(signal)
  const frame = frameFor(state, 52428803)
  await expect(layer.capture(frame, signal)).rejects.toThrow()
  await expect(layer.capture({ ...frame, area: 'output' }, signal)).rejects.toThrow()
  await layer.type('你好 x11', signal)
  await layer.type('--help\n你好\n', signal)
  await layer.key('Return', ['ctrl'], signal)
  const captureCalls = commands.calls.filter(argv => argv[1] === '-window')
  expect(captureCalls[0]?.slice(1, 3)).toEqual(['-window', '52428803'])
  expect(captureCalls[1]?.slice(1, 5)).toEqual(['-window', 'root', '-crop', '800x600+100+200'])
  expect(commands.stdin).toEqual(['你好 x11', '--help\n你好\n'])
  expect(commands.calls.filter(argv => argv[1] === 'type')).toEqual([
    ['xdotool', 'type', '--clearmodifiers', '--delay', '12', '--file', '-'],
    ['xdotool', 'type', '--clearmodifiers', '--delay', '12', '--file', '-'],
  ])
  expect(commands.calls.some(argv => argv[1] === 'key' && argv.at(-1) === 'ctrl+Return')).toBe(true)
})

it('crops the chosen output and removes temporary files on both sides of maxImageBytes', async () => {
  const { layer, commands } = desktop({
    getdisplaygeometry: '3200 1080', '--listmonitors': dual,
    'getwindowgeometry --shell': geometry.replace('X=100', 'X=2000'),
  }, Config({ maxImageBytes: 1024 }))
  const signal = new AbortController().signal
  const state = await layer.state(signal)
  const paths: string[] = []
  commands.onCommand = async argv => {
    const path = argv.at(-1)!
    paths.push(path)
    await writeFile(path, Buffer.alloc(argv[2] === 'root' ? 1024 : 1025, 42))
  }
  await expect(layer.capture(frameFor(state, 52428803, 'output'), signal)).resolves.toEqual(Buffer.alloc(1024, 42))
  expect(commands.calls.at(-1)?.slice(0, -1)).toEqual(['import', '-window', 'root', '-crop', '1280x1024+1920+56'])
  await expect(layer.capture(frameFor(state, 52428803), signal)).rejects.toThrow('maxImageBytes')
  expect(paths).toHaveLength(2)
  for (const path of paths) await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('preserves signed RandR offsets in root crops and separates negative XTest coordinates from options', async () => {
  const { layer, commands } = desktop({
    '--listmonitors': ' 0: +*DP-1 1920/344x1080/193-1920+-56  DP-1',
    'getwindowgeometry --shell': geometry.replace('X=100', 'X=-1800'),
  })
  const signal = new AbortController().signal
  const frame = frameFor(await layer.state(signal), 52428803, 'output')
  await expect(layer.capture(frame, signal)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(commands.calls.at(-1)?.slice(0, -1)).toEqual(['import', '-window', 'root', '-crop', '1920x1080-1920-56'])
  await layer.pointer({ kind: 'move', button: 'left', axis: 'vertical', point: { x: 200, y: 100 } }, frame, signal)
  expect(commands.calls.at(-1)).toEqual(['xdotool', 'mousemove', '--sync', '--', '-1720', '44'])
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
  await layer.pointer({ kind: 'scroll', button: 'left', axis: 'vertical', amount: 200, point: { x: 150, y: 260 } }, frame, signal)
  const pointer = new Set(['mousemove', 'click', 'mousedown', 'mouseup'])
  const sent = commands.calls.filter(argv => pointer.has(argv[1] ?? ''))
  expect(sent.map(argv => argv.slice(1).join(' '))).toEqual([
    'mousemove --sync 150 260', 'click 3',
    'mousemove --sync 150 260', 'mousedown 1', 'mousemove --sync 200 300', 'mouseup 1',
    'mousemove --sync 150 260', 'click 5', 'click 5',
  ])
})

it('converts scroll pixels into X11 wheel clicks', async () => {
  const { commands, layer } = desktop()
  const signal = new AbortController().signal
  const frame = frameFor(await layer.state(signal), 52428803)
  commands.calls.length = 0
  await layer.pointer({ kind: 'scroll', button: 'left', axis: 'vertical', amount: 250, point: { x: 150, y: 260 } }, frame, signal)
  await layer.pointer({ kind: 'scroll', button: 'left', axis: 'vertical', amount: -49, point: { x: 150, y: 260 } }, frame, signal)
  await layer.pointer({ kind: 'scroll', button: 'left', axis: 'horizontal', amount: 100, point: { x: 150, y: 260 } }, frame, signal)
  await layer.pointer({ kind: 'scroll', button: 'left', axis: 'vertical', amount: 0, point: { x: 150, y: 260 } }, frame, signal)
  const sent = commands.calls.filter(argv => ['mousemove', 'click', 'mousedown', 'mouseup'].includes(argv[1] ?? ''))
  expect(sent.map(argv => argv.slice(1).join(' '))).toEqual([
    'mousemove --sync 150 260', 'click 5', 'click 5', 'click 5',
    'mousemove --sync 150 260', 'click 4',
    'mousemove --sync 150 260', 'click 7',
    'mousemove --sync 150 260',
  ])
})

it('maps fractional output-local pixels once and validates both drag points before moving', async () => {
  const { layer, commands } = desktop({
    getdisplaygeometry: '3200 1080', '--listmonitors': dual,
    'getwindowgeometry --shell': geometry.replace('X=100', 'X=2000'),
  })
  const signal = new AbortController().signal
  const frame = frameFor(await layer.state(signal), 52428803)
  const drag = { kind: 'drag', button: 'middle', axis: 'horizontal', point: { x: 80, y: 144 } } as const
  await layer.pointer({ ...drag, target: { x: 879.9, y: 743.9 } }, frame, signal)
  expect(commands.calls.slice(-4)).toEqual([
    ['xdotool', 'mousemove', '--sync', '2000', '200'], ['xdotool', 'mousedown', '2'],
    ['xdotool', 'mousemove', '--sync', '2799', '799'], ['xdotool', 'mouseup', '2'],
  ])
  const before = commands.calls.length
  await expect(layer.pointer(drag, frame, signal)).rejects.toThrow('target')
  await expect(layer.pointer({ ...drag, target: { x: 880, y: 144 } }, frame, signal)).rejects.toThrow('outside')
  await expect(layer.pointer({ ...drag, kind: 'click', point: { x: NaN, y: 144 } }, frame, signal)).rejects.toThrow('outside')
  expect(commands.calls).toHaveLength(before)
})

it.each(['mousedown', 'mousemove', 'move failure'])('releases the drag button on cancellation or error during %s', async failure => {
  const { layer, commands } = desktop()
  const controller = new AbortController()
  const frame = frameFor(await layer.state(controller.signal), 52428803)
  const cause = new Error('drag interrupted')
  let releaseSignal: AbortSignal | undefined
  commands.onCommand = (argv, signal) => {
    if (argv[1] === 'mouseup') releaseSignal = signal
    if (argv[1] === 'mousedown' && failure === 'mousedown') controller.abort(cause)
    if (argv[1] === 'mousemove' && argv.at(-1) === '300') {
      if (failure === 'move failure') throw cause
      controller.abort(cause)
    }
  }
  await expect(layer.pointer({ kind: 'drag', button: 'right', axis: 'vertical', point: { x: 150, y: 260 }, target: { x: 200, y: 300 } }, frame, controller.signal)).rejects.toBe(cause)
  expect(commands.calls.filter(argv => argv[1] === 'mouseup')).toEqual([['xdotool', 'mouseup', '3']])
  expect(releaseSignal).not.toBe(controller.signal)
  expect(releaseSignal?.aborted).toBe(false)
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
