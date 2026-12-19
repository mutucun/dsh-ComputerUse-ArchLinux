import { expect, it, vi } from 'vitest'
import { GenericWindows } from '../src/windows/generic.ts'
import { WaylandDesktop } from '../src/desktops/wayland.ts'
import { Config, detectDesktop, detectCompositor, sessionEnvironment } from '../src/index.ts'
import { frameFor, type DesktopState } from '../src/state.ts'

it('uses window output over a shared workspace and rejects hidden clients', () => {
  const state: DesktopState = {
    windows: [{ id: 1, workspace_id: 2, app_id: 'app', pid: 10, title: 'w', is_focused: false,
      output: 'B', layout: { tile_pos_in_workspace_view: [8, 9], window_size: [100, 100], window_offset_in_tile: [0, 0] } }],
    workspaces: [{ id: 2, idx: 2, is_active: true, name: null, output: 'A' }],
    outputs: { B: { logical: { x: 1920, y: 0, width: 1280, height: 720, transform: 'Normal', scale: 1 } } },
  }
  expect(frameFor(state, 1)).toMatchObject({ output: 'B', outputX: 1920, x: 8, y: 9 })
  state.windows[0]!.visible = false
  expect(() => frameFor(state, 1)).toThrow('not visible')
})

it('respects an explicit X display and preserves its authentication and accessibility bus', () => {
  const config = Config({ display: ':34' })
  const env = { DISPLAY: ':11', WAYLAND_DISPLAY: 'wayland-0', XAUTHORITY: '/test/Xauthority', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/test/bus' }
  expect(detectDesktop(config, env)).toBe('x11')
  expect(sessionEnvironment(config, env, 'generic', 'x11')).toEqual({ DISPLAY: ':34', XAUTHORITY: '/test/Xauthority', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/test/bus', LC_CTYPE: 'C.UTF-8' })
})

it('selects the portal for desktop shells with Xwayland and generic protocols for unknown compositors', () => {
  for (const shell of ['ubuntu:GNOME', 'KDE']) {
    expect(detectCompositor(Config({}), { XDG_CURRENT_DESKTOP: shell, WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':1' })).toBe('portal')
  }
  expect(detectCompositor(Config({}), { WAYLAND_DISPLAY: 'wayland-0' })).toBe('generic')
  expect(detectCompositor(Config({ compositor: 'generic' }), { NIRI_SOCKET: '/tmp/test' })).toBe('generic')
  expect(detectCompositor(Config({ compositor: 'portal' }), { SWAYSOCK: '/tmp/test' })).toBe('portal')
})

const signal = new AbortController().signal
const monitor = { logical: { x: -800, y: 0, width: 800, height: 600, scale: 1, transform: 'Normal' } }
const client = { key: 'stable', appId: 'app', title: 'Editor', focused: true, output: 'DP-1' }

it('keeps foreign window identities across reorder and rejects ambiguous focus', async () => {
  const windows = [client, { ...client, key: 'second', focused: false }]
  const helper = vi.fn(async (request: object) => 'key' in request ? { dispatched: true } : { windows, outputs: { 'DP-1': monitor }, protocol: 'wlr' })
  const layer = new GenericWindows(helper)
  const first = (await layer.state(signal)).windows.find(w => w.is_focused)!
  windows.reverse()
  const state = await layer.state(signal)
  expect(frameFor(state, first.id, 'output')).toMatchObject({ output: 'DP-1', outputX: -800 })
  expect(() => frameFor(state, first.id)).toThrow('position')
  await layer.action({ windowId: first.id, action: 'focus' }, signal)
  expect(helper).toHaveBeenCalledWith({ operation: 'foreign_focus', key: 'stable' }, signal)
  windows.push(client)
  await expect(layer.action({ windowId: first.id, action: 'focus' }, signal)).rejects.toThrow(/ambiguous|stale/iu)
})

it('retains named output capture without clients or input protocols', async () => {
  const helper = async (request: object) => 'operation' in request && request.operation === 'probe'
    ? { protocols: { zwlr_screencopy_manager_v1: 3 }, outputs: ['DP-1'], accessibility: false }
    : { outputs: { 'DP-1': monitor }, protocol: 'none', windows: [] }
  const commands = { run: vi.fn(async () => '') }
  const desktop = new WaylandDesktop(commands, Config({}), helper, new GenericWindows(helper))
  expect(await desktop.initialize(signal)).toMatchObject({ capture: true, keyboard: false, pointer: false })
  const state = await desktop.state(signal)
  const target = state.windows.find(w => w.targetKind === 'output')!
  expect(target.is_focused).toBe(false)
  expect(frameFor(state, target.id, 'output')).toMatchObject({ width: 800, height: 600 })
  await expect(desktop.type('text', signal)).rejects.toThrow('virtual_keyboard')
  expect(commands.run).not.toHaveBeenCalled()
})
