import { expect, it, vi } from 'vitest'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { ActionNamesResult, ActionResult, CapabilitiesResult, NativeAppsResult, NativeScreenshotResult, StateResult, WindowsResult } from '@deepseek-ai/dsh-cua/protocol'
import { createCuaApi } from '@deepseek-ai/dsh-cua/api'
import { createLinuxCuaChannel } from '../src/cua-linux.ts'
import { DesktopQueue } from '../src/commands.ts'
import { DesktopBackend } from '../src/backend.ts'
import type { Desktop } from '../src/desktop.ts'
import type { Config } from '../src/config.ts'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'

function fakeBackend() {
  const window = { id: 7, title: 'Editor', app_id: 'org.test.Editor', pid: 42, workspace_id: 1,
    output: 'DP-1', is_focused: true, visible: true,
    layout: { tile_pos_in_workspace_view: [10, 20], window_offset_in_tile: [0, 0], window_size: [640, 480] } }
  const state = { windows: [window], workspaces: [{ id: 1, idx: 1, name: '1', output: 'DP-1', is_active: true }],
    outputs: { 'DP-1': { logical: { x: 0, y: 0, width: 1280, height: 720, scale: 1, transform: 'Normal' as const } } } }
  const calls: unknown[] = []
  const backend = {
    queue: new DesktopQueue(8, 5_000),
    state: async () => state,
    nativeCapture: async () => ({ data: Buffer.from('png'), frame: { window, output: 'DP-1', outputX: 0, outputY: 0, width: 640, height: 480 } }),
    capture: async () => ({ data: { snapshotId: 'snap-1', width: 800, height: 600 }, image: { width: 800, height: 600 } }),
    input: async (...args: unknown[]) => { calls.push(['input', ...args]); return { dispatched: true } },
    windowAction: async (...args: unknown[]) => { calls.push(['windowAction', ...args]) },
    tree: async () => ({ snapshotId: 'backend-tree-1', nodes: [
      { path: [], name: 'Editor', role: 'frame', actions: [] },
      { path: [0], name: 'Increment', role: 'push button', actions: ['click'] },
    ], truncated: false }),
    activate: async (...args: unknown[]) => { calls.push(['activate', ...args]); return { dispatched: true } },
    accessibilityOperation: async (...args: unknown[]) => { calls.push(['accessibilityOperation', ...args]); return { dispatched: true } },
  } as any
  return { backend, calls }
}

async function reply(channel: ReturnType<typeof createLinuxCuaChannel>, request: object) {
  const stream = channel.stdout
  const result = new Promise<any>((resolve, reject) => {
    let text = ''
    const onData = (chunk: Buffer) => {
      text += chunk.toString()
      const index = text.indexOf('\n')
      if (index < 0) return
      stream.off('data', onData)
      try { resolve(JSON.parse(text.slice(0, index))) } catch (error) { reject(error) }
    }
    stream.on('data', onData)
  })
  channel.stdin.write(JSON.stringify({ id: 'test', ...request }) + '\n')
  return result
}

it('serializes CUA with foreground tools and cancels a waiting request before dispatch', async () => {
  const { backend, calls } = fakeBackend()
  const channel = createLinuxCuaChannel({ backend, config: { accessibility: true } as any })
  const gate = Promise.withResolvers<void>()
  const active = backend.queue.run(new AbortController().signal, () => gate.promise)
  const state = vi.spyOn(backend, 'state')
  try {
    const waiting = reply(channel, { method: 'sendKeyEvent', params: { key: 'Return', direction: 'down' } })
    await nextTurn()
    expect(state).not.toHaveBeenCalled()
    channel.stdin.write(JSON.stringify({ type: 'cancel', id: 'test' }) + '\n')
    gate.resolve()
    await active
    expect((await waiting).error.message).toMatch(/cancel|abort/i)
    expect(calls).toEqual([])
    const result = await reply(channel, { method: 'listApps', params: {} })
    expect(result.result).toHaveLength(1)
  } finally {
    gate.resolve()
    channel.close()
    await channel.waitForClose()
    await backend.queue.dispose()
  }
})

it('keeps CUA tree reads available but guards every supplementary AT-SPI write', async () => {
  let readOnly = true
  const config = { readOnly: { get: () => readOnly }, accessibility: true, allowedAppIds: [], maxSnapshots: 8,
    snapshotTtlMs: 30_000, maxPendingCalls: 8, commandTimeoutMs: 5_000 } as unknown as Config
  const { backend: source } = fakeBackend()
  const tree = vi.fn(async ({ operation }) => operation === 'tree' ? source.tree() : { dispatched: true })
  const desktop = { name: 'fixture', state: source.state, tree } as unknown as Desktop
  const backend = new DesktopBackend({ run: vi.fn() }, config, {} as AttachmentStore, desktop)
  const channel = createLinuxCuaChannel({ backend, config })
  try {
    const target = { appHandle: 'org.test.Editor', windowId: 'linux-window:7' }
    const state = await reply(channel, { method: 'getState', params: target })
    const { snapshotId } = StateResult.parse(state.result)
    const base = { ...target, snapshotId, elementId: 'e2' }
    const requests = [
      { method: 'setValue', params: { ...base, value: 'hello' } },
      { method: 'selectText', params: { ...base, text: 'Inc' } },
      { method: 'sendKeyEvent', params: { ...target, key: 'Return', direction: 'down' } },
      { method: 'toggleMouse', params: { ...target, mouseButton: 'left', direction: 'down' } },
    ]
    for (const request of requests) expect((await reply(channel, request)).error?.message).toContain('read-only')
    expect(tree).toHaveBeenCalledOnce()
    readOnly = false
    expect((await reply(channel, requests[0]!)).result).toEqual({ dispatched: true })
    readOnly = true
    expect((await reply(channel, requests[2]!)).error?.message).toContain('read-only')
    expect(tree).toHaveBeenCalledTimes(2)
  } finally {
    channel.close()
    await channel.waitForClose()
    await backend.dispose()
  }
})

it('maps Linux discovery and screenshot operations to the official CUA wire protocol', async () => {
  const { backend } = fakeBackend()
  const channel = createLinuxCuaChannel({ backend, config: { accessibility: true } as any })
  const capabilities = await reply(channel, { method: 'getCapabilities', params: {} })
  expect(CapabilitiesResult.parse(capabilities.result).platform).toBe('linux')
  const apps = await reply(channel, { method: 'listApps', params: {} })
  expect(NativeAppsResult.parse(apps.result)[0]).toMatchObject({ id: 'linux-app:b3JnLnRlc3QuRWRpdG9y', isRunning: true })
  const app = await reply(channel, { method: 'getApp', params: { selector: 'linux-app:b3JnLnRlc3QuRWRpdG9y' } })
  expect(app.result.authorization.id).toMatch(/^[a-f0-9]{64}$/)
  expect(app.result.authorization.name).toBe('Editor')
  const windows = await reply(channel, { method: 'listWindows', params: { appHandle: app.result.appHandle } })
  expect(WindowsResult.parse(windows.result)[0]).toMatchObject({ windowId: 'linux-window:7', title: 'Editor', isOnScreen: true })
  const screenshot = await reply(channel, { method: 'screenshot', params: { appHandle: app.result.appHandle, windowId: 'linux-window:7' } })
  const shot = NativeScreenshotResult.parse(screenshot.result)
  expect(shot).toMatchObject({ mimeType: 'image/png', windowId: 'linux-window:7', pixelWidth: 640, pixelHeight: 480 })
  expect(Buffer.from(shot.data, 'base64').toString()).toBe('png')
  channel.close()
})

it('exposes accessibility element ids and maps invoke/performAction to the backend', async () => {
  const { backend, calls } = fakeBackend()
  const channel = createLinuxCuaChannel({ backend, config: { accessibility: true } as any })
  const app = await reply(channel, { method: 'getApp', params: { selector: 'linux-app:b3JnLnRlc3QuRWRpdG9y' } })
  const state = await reply(channel, { method: 'getState', params: { appHandle: app.result.appHandle, windowId: 'linux-window:7' } })
  const parsed = StateResult.parse(state.result)
  expect(parsed.tree).toContain('e2')
  expect(parsed.tree).toContain('Increment')
  const actions = await reply(channel, { method: 'listActions', params: { appHandle: app.result.appHandle, windowId: 'linux-window:7', snapshotId: parsed.snapshotId, elementId: 'e2' } })
  expect(ActionNamesResult.parse(actions.result)).toEqual(['click'])
  const invoked = await reply(channel, { method: 'invoke', params: { appHandle: app.result.appHandle, windowId: 'linux-window:7', snapshotId: parsed.snapshotId, elementId: 'e2' } })
  expect(ActionResult.parse(invoked.result).dispatched).toBe(true)
  expect(calls.some(call => Array.isArray(call) && call[0] === 'activate')).toBe(true)
  const state2 = await reply(channel, { method: 'getState', params: { appHandle: app.result.appHandle, windowId: 'linux-window:7' } })
  const parsed2 = StateResult.parse(state2.result)
  const bad = await reply(channel, { method: 'performAction', params: { appHandle: app.result.appHandle, windowId: 'linux-window:7', snapshotId: parsed2.snapshotId, elementId: 'e2', action: 'nope' } })
  expect(bad.error.message).toContain('does not advertise')
  channel.close()
})

it('converts relative coordinates and official modifier names for Linux input', async () => {
  const { backend, calls } = fakeBackend()
  const channel = createLinuxCuaChannel({ backend, config: { accessibility: true } as any })
  const app = await reply(channel, { method: 'getApp', params: { selector: 'linux-app:b3JnLnRlc3QuRWRpdG9y' } })
  const appHandle = app.result.appHandle
  await reply(channel, { method: 'click', params: { appHandle, windowId: 'linux-window:7', x: 500, y: 500, relative: true, mouseButton: 'left' } })
  const inputCall = calls.find(call => Array.isArray(call) && call[0] === 'input') as any
  expect(inputCall[2]).toMatchObject({ kind: 'click', x: 400, y: 300 })
  await reply(channel, { method: 'pressKey', params: { appHandle, windowId: 'linux-window:7', key: 'Return', modifiers: ['control', 'shift'] } })
  const keyCall = calls.filter(call => Array.isArray(call) && call[0] === 'input').at(-1) as any
  expect(keyCall[2]).toEqual({ kind: 'key', key: 'Return', modifiers: ['ctrl', 'shift'] })
  channel.close()
})

it('maps CUA scroll lines to signed scroll pixels', async () => {
  const { backend, calls } = fakeBackend()
  const channel = createLinuxCuaChannel({ backend, config: { accessibility: true } as any })
  const app = await reply(channel, { method: 'getApp', params: { selector: 'linux-app:b3JnLnRlc3QuRWRpdG9y' } })
  const appHandle = app.result.appHandle
  const scroll = (params: object) => reply(channel, {
    method: 'scroll', params: { appHandle, windowId: 'linux-window:7', x: 100, y: 200, ...params },
  })
  const input = () => calls.filter(call => Array.isArray(call) && call[0] === 'input').at(-1) as any[]
  await scroll({ deltaLinesX: 0, deltaLinesY: 2 })
  expect(input()[2]).toMatchObject({ kind: 'scroll', x: 100, y: 200, amount: -200, axis: 'vertical' })
  await scroll({ deltaLinesX: -3, deltaLinesY: 0 })
  expect(input()[2]).toMatchObject({ kind: 'scroll', amount: 300, axis: 'horizontal' })
  await scroll({ deltaLinesX: 1, deltaLinesY: -2 })
  expect(input()[2]).toMatchObject({ kind: 'scroll', amount: 200, axis: 'vertical' })
  channel.close()
})

it('returns structured errors instead of dropping an official CUA request', async () => {
  const { backend } = fakeBackend()
  const channel = createLinuxCuaChannel({ backend, config: {} as any })
  const result = await reply(channel, { method: 'getApp', params: { selector: 'missing' } })
  expect(result.error.code).toBe('LINUX_CUA')
  expect(result.error.message).toContain('Application not found')
  channel.close()
})

it('drives the official CuaApi facade through the Linux channel', async () => {
  const { backend } = fakeBackend()
  const channel = createLinuxCuaChannel({ backend, config: { accessibility: true } as any })
  const dispatch = async (operation: { method: string; params: Record<string, unknown> }) => {
    const answer = await reply(channel, { method: operation.method, params: operation.params })
    if (answer.error) throw new Error(answer.error.message)
    return answer.result
  }
  const api = createCuaApi(dispatch as any)
  const capabilities = await api.getCapabilities()
  expect(capabilities.platform).toBe('linux')
  const apps = await api.listApps()
  expect(apps[0]).toMatchObject({ displayName: 'Editor', isRunning: true })
  const app = await api.getApp(apps[0]!.id)
  const windows = await app.getWindows()
  expect(windows[0]).toMatchObject({ windowId: 'linux-window:7', title: 'Editor' })
  const window = await app.getWindow(windows[0]!.windowId)
  const tree = await window.getAccessibilityTree()
  expect(tree).toContain('Increment')
  expect(await window.listActions('e2' as never)).toEqual(['click'])
  const result = await window.invoke('e2' as never)
  expect(result.dispatched).toBe(true)
  channel.close()
})

it('maps setValue, selectText, sendKeyEvent and toggleMouse to the Linux backend', async () => {
  const { backend, calls } = fakeBackend()
  const channel = createLinuxCuaChannel({ backend, config: { accessibility: true } as any })
  const app = await reply(channel, { method: 'getApp', params: { selector: 'linux-app:b3JnLnRlc3QuRWRpdG9y' } })
  const appHandle = app.result.appHandle
  const state = await reply(channel, { method: 'getState', params: { appHandle, windowId: 'linux-window:7' } })
  const { snapshotId } = StateResult.parse(state.result)
  const base = { appHandle, windowId: 'linux-window:7', snapshotId, elementId: 'e2' }
  expect(ActionResult.parse((await reply(channel, { method: 'setValue', params: { ...base, value: 'hello' } })).result).dispatched).toBe(true)
  expect(ActionResult.parse((await reply(channel, { method: 'selectText', params: { ...base, text: 'Inc' } })).result).dispatched).toBe(true)
  expect(ActionResult.parse((await reply(channel, { method: 'sendKeyEvent', params: { appHandle, windowId: 'linux-window:7', key: 'Return', direction: 'down' } })).result).dispatched).toBe(true)
  expect(ActionResult.parse((await reply(channel, { method: 'toggleMouse', params: { appHandle, windowId: 'linux-window:7', mouseButton: 'left', direction: 'down' } })).result).dispatched).toBe(true)
  const ops = calls.filter(call => Array.isArray(call) && call[0] === 'accessibilityOperation').map(call => (call as any[])[2])
  expect(ops[0]).toMatchObject({ operation: 'set_value', value: 'hello' })
  expect(ops[1]).toMatchObject({ operation: 'select_text', text: 'Inc' })
  expect(ops[2]).toMatchObject({ operation: 'key_event', key: 'Return', direction: 'down' })
  expect(ops[3]).toMatchObject({ operation: 'toggle_mouse', button: 'left', direction: 'down' })
  channel.close()
})
