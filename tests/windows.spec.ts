/** Compositor selection and the sway/Hyprland window layers, without a live session. */
import { expect, it } from 'vitest'
import type { Commands } from '../src/commands.ts'
import { Config, detectCompositor, sessionEnvironment } from '../src/index.ts'
import { SwayWindows } from '../src/windows/sway.ts'
import { HyprlandWindows, addressId, idAddress } from '../src/windows/hyprland.ts'
import { transformName, windowOnOutput } from '../src/windows.ts'

const rect = (x: number, y: number, width = 800, height = 600) => ({ x, y, width, height })

/** Answers recorded fixtures by argv and records what the layer asked for. */
class Fixture implements Commands {
  readonly calls: string[][] = []
  constructor(private readonly answers: (argv: string[]) => unknown) {}
  async run(argv: string[]): Promise<string> {
    this.calls.push(argv)
    const value = this.answers(argv)
    if (value instanceof Error) throw value
    return typeof value === 'string' ? value : JSON.stringify(value)
  }
}

const swayTree = {
  id: 1, type: 'root', name: 'root', rect: rect(0, 0), nodes: [{
    id: 2, type: 'output', name: 'DP-1', rect: rect(0, 0, 2560, 1440), nodes: [{
      id: 8, type: 'workspace', name: '1', num: 1, output: 'DP-1', rect: rect(0, 0, 2560, 1440), focused: false, nodes: [
        { id: 7, type: 'con', name: 'Fixture', app_id: 'fixture', pid: 42, focused: true, rect: rect(100, 50), nodes: [] },
        { id: 9, type: 'con', name: 'Hidden', app_id: 'other', pid: 43, focused: false, rect: rect(900, 50), nodes: [] },
      ],
      floating_nodes: [{ id: 10, type: 'floating_con', name: 'Float', app_id: 'float', pid: 44, focused: false, rect: rect(1200, 700), nodes: [] }],
    }],
  }],
}

const swayOutputs = [{ name: 'DP-1', active: true, rect: rect(0, 0, 2560, 1440), scale: 1.25, transform: 'normal' }]

it('normalizes clockwise Sway rotations and keeps the visible workspace on an unfocused output', async () => {
  const tree = structuredClone(swayTree)
  tree.nodes[0]!.nodes[0]!.nodes[0]!.focused = false
  for (const [transform, expected] of [['90', '270'], ['270', '90'], ['flipped-90', 'Flipped270'], ['flipped-270', 'Flipped90']]) {
    const outputs = [{ ...swayOutputs[0], current_workspace: '1', transform }]
    const commands = new Fixture(argv => argv.includes('get_tree') ? tree : outputs)
    const state = await new SwayWindows(commands, Config({})).state(new AbortController().signal)
    expect(state.outputs['DP-1']?.logical?.transform).toBe(expected)
    expect(state.workspaces[0]?.is_active).toBe(true)
  }
})

it('maps a sway tree onto the shared state shape and filters hidden workspaces', async () => {
  const commands = new Fixture(argv => argv.includes('get_tree') ? swayTree : argv.includes('get_outputs') ? swayOutputs : { major: 1, minor: 10 })
  const layer = new SwayWindows(commands, Config({}))
  const state = await layer.state(new AbortController().signal)
  expect(state.outputs['DP-1']?.logical).toMatchObject({ width: 2560, height: 1440, scale: 1.25, transform: 'Normal' })
  expect(state.windows.map(window => [window.id, window.app_id, window.workspace_id, window.is_focused]))
    .toEqual([[7, 'fixture', 8, true], [9, 'other', 8, false], [10, 'float', 8, false]])
  expect(state.windows[0]?.layout).toMatchObject({ tile_pos_in_workspace_view: [100, 50], window_size: [800, 600] })
  expect(state.workspaces).toEqual([{ id: 8, idx: 1, name: '1', output: 'DP-1', is_active: true }])
  await layer.initialize(new AbortController().signal)
})

it('drives sway through criteria and resolves the workspace name for a move', async () => {
  const commands = new Fixture(argv => argv.includes('get_tree') ? swayTree : argv.includes('get_outputs') ? swayOutputs : '')
  const layer = new SwayWindows(commands, Config({}))
  const signal = new AbortController().signal
  await layer.action({ windowId: 7, action: 'focus' }, signal)
  await layer.action({ windowId: 7, action: 'float' }, signal)
  await layer.action({ windowId: 7, action: 'tile' }, signal)
  await layer.action({ windowId: 7, action: 'move', workspaceId: 8 }, signal)
  const sent = commands.calls.filter(argv => argv[1]?.startsWith('[con_id='))
  expect(sent.map(argv => argv[2])).toEqual(['focus', 'floating enable', 'floating disable', 'move container to workspace "1"'])
  await expect(layer.action({ windowId: 7, action: 'move', workspaceId: 99 }, signal)).rejects.toThrow('resolvable name')
})

const monitors = [{ id: 0, name: 'eDP-1', x: 0, y: 0, width: 2048, height: 1280, scale: 1.25, transform: 0, focused: true,
  activeWorkspace: { id: 1, name: 'one' } }]
const clients = [
  { address: '0x55d0aabbccdd', title: 'Fixture', class: 'fixture', pid: 42, workspace: { id: 1, name: 'one' },
    at: [10, 20], size: [700, 500], floating: false, focusHistoryID: 0, monitor: 0, mapped: true },
  { address: '0x55d0eeff0011', title: 'Float', class: 'float', pid: 44, workspace: { id: 3, name: 'three' },
    at: [900, 200], size: [400, 300], floating: true, focusHistoryID: 2, monitor: 0, mapped: true },
]

it('maps Hyprland monitors and clients, keeping addresses reversible', async () => {
  const commands = new Fixture(argv => argv.includes('monitors') ? monitors : clients)
  const layer = new HyprlandWindows(commands, Config({}))
  const state = await layer.state(new AbortController().signal)
  // 2048x1280 is the mode size; at scale 1.25 the layout rectangle is 1638.4x1024.
  expect(state.outputs['eDP-1']?.logical).toMatchObject({ width: 1638.4, height: 1024, scale: 1.25, transform: 'Normal' })
  expect(state.windows.map(window => [window.app_id, window.is_focused, window.workspace_id]))
    .toEqual([['fixture', true, 1], ['float', false, 3]])
  expect(state.windows[0]?.layout).toMatchObject({ tile_pos_in_workspace_view: [10, 20], window_size: [700, 500] })
  expect(state.workspaces.map(workspace => [workspace.id, workspace.is_active])).toEqual([[1, true], [3, false]])
  for (const client of clients) expect(idAddress(addressId(client.address))).toBe(client.address)
  await expect(layer.state(new AbortController().signal)).resolves.toBeDefined()
})

it('toggles Hyprland floating only when the current mode differs', async () => {
  const commands = new Fixture(argv => argv.includes('version') ? { tag: 'v0.57.2' } : argv.includes('monitors') ? monitors : clients)
  const layer = new HyprlandWindows(commands, Config({}))
  const signal = new AbortController().signal
  await layer.action({ windowId: addressId(clients[0]!.address), action: 'float' }, signal)
  await layer.action({ windowId: addressId(clients[1]!.address), action: 'float' }, signal)
  await layer.action({ windowId: addressId(clients[0]!.address), action: 'focus' }, signal)
  await layer.action({ windowId: addressId(clients[0]!.address), action: 'move', workspaceId: 3 }, signal)
  const dispatches = commands.calls.filter(argv => argv[1] === 'dispatch').map(argv => argv[2])
  expect(dispatches).toEqual([
    `hl.dsp.window.float({ action = "enable", window = "address:${clients[0]!.address}" })`,
    `hl.dsp.focus({ window = "address:${clients[0]!.address}" })`,
    `hl.dsp.window.move({ workspace = 3, window = "address:${clients[0]!.address}" })`,
  ])
})

it('falls back to keyword dispatchers on Hyprland releases before 0.57', async () => {
  const commands = new Fixture(argv => argv.includes('version') ? { tag: 'v0.56.1' } : argv.includes('monitors') ? monitors : clients)
  const layer = new HyprlandWindows(commands, Config({}))
  const signal = new AbortController().signal
  await layer.initialize(signal)
  await layer.action({ windowId: addressId(clients[0]!.address), action: 'focus' }, signal)
  await layer.action({ windowId: addressId(clients[0]!.address), action: 'move', workspaceId: 3 }, signal)
  const dispatches = commands.calls.filter(argv => argv[1] === 'dispatch').map(argv => argv.slice(2).join(' '))
  expect(dispatches).toEqual([
    `focuswindow address:${clients[0]!.address}`,
    `movetoworkspace 3,address:${clients[0]!.address}`,
  ])
})

it('converts Hyprland physical mode sizes into logical output rectangles', async () => {
  const scaled = [{ ...monitors[0]!, width: 3840, height: 2160, scale: 2 }]
  const commands = new Fixture(argv => argv.includes('monitors') ? scaled : clients)
  const layer = new HyprlandWindows(commands, Config({}))
  const state = await layer.state(new AbortController().signal)
  expect(state.outputs['eDP-1']?.logical).toMatchObject({ width: 1920, height: 1080, scale: 2 })
})

it('normalizes transforms and rejects unknown spellings', () => {
  expect(['normal', '0', 0].map(value => transformName(value))).toEqual(['Normal', 'Normal', 'Normal'])
  expect(transformName('flipped-90')).toBe('Flipped90')
  expect(transformName(7)).toBe('Flipped270')
  expect(() => transformName('diagonal')).toThrow('Unsupported output transform')
})

it('converts absolute layout rectangles into output-local positions', () => {
  const window = windowOnOutput({ id: 1, title: 't', appId: 'a', pid: 1, workspaceId: 2, focused: true,
    output: { x: 2048, y: 0, width: 2048, height: 1280 }, rect: { x: 2100, y: 100, width: 500, height: 400 } })
  expect(window.layout.tile_pos_in_workspace_view).toEqual([52, 100])
  expect(window.layout.window_offset_in_tile).toEqual([0, 0])
  expect(window.layout.window_size).toEqual([500, 400])
})

it('detects the compositor from explicit settings or session markers', () => {
  expect(detectCompositor(Config({ compositor: 'sway' }), {})).toBe('sway')
  expect(detectCompositor(Config({}), { NIRI_SOCKET: '/run/niri.sock' })).toBe('niri')
  expect(detectCompositor(Config({}), { SWAYSOCK: '/run/sway.sock' })).toBe('sway')
  expect(detectCompositor(Config({ socketPath: '/run/niri.sock' }), {})).toBe('niri')
  expect(detectCompositor(Config({}), { HYPRLAND_INSTANCE_SIGNATURE: 'sig' })).toBe('hyprland')
  expect(() => detectCompositor(Config({}), {})).toThrow('Cannot detect the compositor')
  expect(sessionEnvironment(Config({ runtimeDir: '/run/user/1000', waylandDisplay: 'wayland-1' }), {}, 'sway'))
    .toEqual({ WAYLAND_DISPLAY: 'wayland-1', XDG_RUNTIME_DIR: '/run/user/1000', LC_CTYPE: 'C.UTF-8' })
})
