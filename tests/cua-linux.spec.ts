import { expect, it } from 'vitest'
import { createLinuxCuaChannel } from '../src/cua-linux.ts'

function fakeBackend() {
  const window = { id: 7, title: 'Editor', app_id: 'org.test.Editor', pid: 42, workspace_id: 1,
    output: 'DP-1', is_focused: true, visible: true,
    layout: { tile_pos_in_workspace_view: [10, 20], window_offset_in_tile: [0, 0], window_size: [640, 480] } }
  const state = { windows: [window], workspaces: [{ id: 1, idx: 1, name: '1', output: 'DP-1', is_active: true }],
    outputs: { 'DP-1': { logical: { x: 0, y: 0, width: 1280, height: 720, scale: 1, transform: 'Normal' as const } } } }
  return {
    state: async () => state,
    nativeCapture: async () => ({ data: Buffer.from('png'), frame: { window, output: 'DP-1', outputX: 0, outputY: 0, width: 640, height: 480 } }),
    capture: async () => ({ data: { snapshotId: 'snapshot' } }),
    input: async () => ({ dispatched: true }),
    windowAction: async () => undefined,
    tree: async () => ({ nodes: [], truncated: false }),
    activate: async () => ({ dispatched: true }),
  } as any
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

it('maps Linux discovery and screenshot operations to the official CUA wire protocol', async () => {
  const channel = createLinuxCuaChannel({ backend: fakeBackend(), config: { accessibility: true } as any })
  const capabilities = await reply(channel, { method: 'getCapabilities', params: {} })
  expect(capabilities.result.platform).toBe('linux')
  const apps = await reply(channel, { method: 'listApps', params: {} })
  expect(apps.result[0]).toMatchObject({ id: 'linux-app:b3JnLnRlc3QuRWRpdG9y', isRunning: true })
  const app = await reply(channel, { method: 'getApp', params: { selector: 'linux-app:b3JnLnRlc3QuRWRpdG9y' } })
  const windows = await reply(channel, { method: 'listWindows', params: { appHandle: app.result.appHandle } })
  expect(windows.result[0]).toMatchObject({ windowId: 'linux-window:7', title: 'Editor', isOnScreen: true })
  const screenshot = await reply(channel, { method: 'screenshot', params: { appHandle: app.result.appHandle, windowId: 'linux-window:7' } })
  expect(screenshot.result).toMatchObject({ mimeType: 'image/png', windowId: 'linux-window:7', pixelWidth: 640, pixelHeight: 480 })
  expect(Buffer.from(screenshot.result.data, 'base64').toString()).toBe('png')
  channel.close()
})

it('returns structured errors instead of dropping an official CUA request', async () => {
  const channel = createLinuxCuaChannel({ backend: fakeBackend(), config: {} as any })
  const result = await reply(channel, { method: 'getApp', params: { selector: 'missing' } })
  expect(result.error.code).toBe('LINUX_CUA')
  expect(result.error.message).toContain('Application not found')
  channel.close()
})
