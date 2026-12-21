/** Official DSH CUA provider backed by the existing Linux Desktop module. */
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { CuaBackend, CuaConfig as OfficialCuaConfig } from '@deepseek-ai/dsh-cua'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { NativeChannel, NativeClientConfig } from '@deepseek-ai/dsh-cua/native-client'
import type { DesktopBackend } from './backend.ts'
import type { Config } from './config.ts'

type LinuxCuaOptions = { backend: DesktopBackend; config: Config }
type Request = { id: string; method: string; params: Record<string, any> }

const appHandle = (appId: string) => `linux-app:${Buffer.from(appId).toString('base64url')}`
const appIdOf = (handle: string) => handle.startsWith('linux-app:') ? Buffer.from(handle.slice(10), 'base64url').toString() : handle
const windowId = (id: number) => `linux-window:${id}`
const numericWindow = (value: unknown): number => {
  if (typeof value !== 'string' || !value.startsWith('linux-window:')) throw new Error('Invalid Linux window handle')
  const id = Number(value.slice(13))
  if (!Number.isSafeInteger(id)) throw new Error('Invalid Linux window handle')
  return id
}

function capabilities(config: Config) {
  return {
    platform: 'linux', permissions: { accessibility: config.accessibility, screenRecording: true },
    appLevelAccessibility: false, systemInput: false, keyboard: ['window'], sessionLocked: false,
    methods: ['getCapabilities', 'listApps', 'findApps', 'getApp', 'activate', 'show', 'listWindows', 'getState',
      'listActions', 'getActionSchema', 'performAction', 'invoke', 'mouseMove', 'click', 'typeText', 'pressKey',
      'paste', 'scroll', 'drag', 'screenshot'], coordinateSpace: 'screenshot-pixels', browser: false,
  }
}

function bounds(state: any, window: any) {
  const output = state.outputs[window.output ?? state.workspaces.find((w: any) => w.id === window.workspace_id)?.output ?? '']?.logical
  const position = window.layout.tile_pos_in_workspace_view
  if (!output || !position) return { x: 0, y: 0, width: window.layout.window_size[0], height: window.layout.window_size[1] }
  return { x: output.x + position[0], y: output.y + position[1], width: window.layout.window_size[0], height: window.layout.window_size[1] }
}

function apps(state: any) {
  const groups = new Map<string, any[]>()
  for (const window of state.windows) {
    const id = window.app_id ?? (window.pid === null ? 'unknown' : `pid:${window.pid}`)
    const group = groups.get(id) ?? []
    group.push(window); groups.set(id, group)
  }
  return [...groups].map(([id, windows]) => ({ id: appHandle(id), identity: id, name: windows[0]?.title ?? id,
    bundleId: id, isRunning: true, pid: windows[0]?.pid ?? undefined }))
}

async function operation(request: Request, options: LinuxCuaOptions, owner: object): Promise<JsonValue> {
  const { backend } = options
  const state = await backend.state(new AbortController().signal)
  const p = request.params
  const appWindows = (handle: string) => state.windows.filter((w: any) => (w.app_id ?? (w.pid === null ? 'unknown' : `pid:${w.pid}`)) === appIdOf(handle))
  if (request.method === 'getCapabilities') return capabilities(options.config) as any
  if (request.method === 'listApps') return apps(state) as any
  if (request.method === 'findApps') return (apps(state) as any[]).filter(app => p.query == null || app.name.toLowerCase().includes(String(p.query).toLowerCase()) || app.identity.toLowerCase().includes(String(p.query).toLowerCase())) as any
  if (request.method === 'getApp') {
    const all = apps(state) as any[]; const selected = all.find(app => app.id === p.selector || app.identity === p.selector || app.name === p.selector)
    if (!selected) throw new Error('Application not found')
    return { appHandle: selected.id, name: selected.name, bundleId: selected.bundleId, running: true } as any
  }
  if (request.method === 'listWindows') return appWindows(p.appHandle).map((w: any) => ({ windowId: windowId(w.id), appName: w.app_id ?? 'Linux application', title: w.title ?? '', bounds: bounds(state, w), isOnScreen: w.visible !== false, onCurrentSpace: w.visible !== false })) as any
  if (request.method === 'activate' || request.method === 'show') {
    const windows = appWindows(p.appHandle); const target = p.windowId ? windows.find((w: any) => windowId(w.id) === p.windowId) : windows[0]
    if (!target) throw new Error('Window not found')
    await backend.windowAction({ windowId: target.id, expectedAppId: target.app_id, action: 'focus' }, new AbortController().signal)
    return { dispatched: true, windowId: windowId(target.id), foregroundChanged: null } as any
  }
  if (request.method === 'screenshot') {
    const raw = await backend.nativeCapture(numericWindow(p.windowId), new AbortController().signal, 'window')
    return { mimeType: 'image/png', data: raw.data.toString('base64'), pixelWidth: raw.frame.width, pixelHeight: raw.frame.height,
      windowId: p.windowId, bounds: bounds(state, raw.frame.window), coordinateSpace: 'window-pixels' } as any
  }
  if (request.method === 'getState') {
    if (!p.windowId) return { appHandle: p.appHandle, windowId: null, snapshotId: `state:${Date.now()}`, tree: '', windows: appWindows(p.appHandle).map((w: any) => ({ windowId: windowId(w.id), appName: w.app_id ?? 'Linux application', title: w.title ?? '', bounds: bounds(state, w), isOnScreen: w.visible !== false, onCurrentSpace: w.visible !== false })), truncated: false } as any
    const id = numericWindow(p.windowId); const tree = await backend.tree(id, owner, new AbortController().signal)
    return { appHandle: p.appHandle, windowId: p.windowId, snapshotId: `linux-tree:${Date.now()}`, tree: JSON.stringify(tree), windows: [], truncated: Boolean((tree as any).truncated) } as any
  }
  if (request.method === 'getActionSchema') return { type: 'object', properties: { argument: {} }, required: [], additionalProperties: false } as any
  if (request.method === 'listActions') return [] as any
  if (request.method === 'invoke' || request.method === 'performAction') throw new Error('Linux CUA element actions require the niri_* accessibility snapshot in this release')
  if (request.method === 'typeText' || request.method === 'paste') {
    const windows = appWindows(p.appHandle); const target = p.windowId ? windows.find((w: any) => windowId(w.id) === p.windowId) : windows[0]
    if (!target) throw new Error('Window not found')
    const cap = await backend.capture(target.id, owner, new AbortController().signal, 'window')
    await backend.input(cap.data.snapshotId, { kind: 'text', text: p.text }, owner, new AbortController().signal)
    return { dispatched: true } as any
  }
  if (request.method === 'pressKey') {
    const windows = appWindows(p.appHandle); const target = p.windowId ? windows.find((w: any) => windowId(w.id) === p.windowId) : windows[0]
    if (!target) throw new Error('Window not found')
    const cap = await backend.capture(target.id, owner, new AbortController().signal, 'window')
    await backend.input(cap.data.snapshotId, { kind: 'key', key: p.key, modifiers: p.modifiers ?? [] }, owner, new AbortController().signal)
    return { dispatched: true } as any
  }
  if (request.method === 'click' || request.method === 'mouseMove' || request.method === 'scroll' || request.method === 'drag') {
    const target = appWindows(p.appHandle).find((w: any) => windowId(w.id) === p.windowId)
    if (!target) throw new Error('Window not found')
    const cap = await backend.capture(target.id, owner, new AbortController().signal, 'window')
    const action = request.method === 'click' ? { kind: 'click', x: p.x, y: p.y, button: p.mouseButton ?? 'left', axis: 'vertical' }
      : request.method === 'mouseMove' ? { kind: 'move', x: p.x, y: p.y, button: 'left', axis: 'vertical' }
      : request.method === 'scroll' ? { kind: 'scroll', x: p.x, y: p.y, amount: p.deltaLinesY * 100, button: 'left', axis: 'vertical' }
      : { kind: 'drag', x: p.fromX, y: p.fromY, toX: p.toX, toY: p.toY, button: p.mouseButton ?? 'left', axis: 'vertical' }
    await backend.input(cap.data.snapshotId, action as any, owner, new AbortController().signal)
    return { dispatched: true } as any
  }
  throw new Error(`Linux CUA method ${request.method} is not implemented`)
}

export function createLinuxCuaChannel(options: LinuxCuaOptions): NativeChannel {
  const input = new PassThrough(); const output = new PassThrough(); const owner = {}
  let buffer = ''; let closed = false
  input.on('data', async (chunk: Buffer) => {
    buffer += chunk.toString(); let line
    while ((line = buffer.indexOf('\n')) >= 0) {
      const raw = buffer.slice(0, line); buffer = buffer.slice(line + 1)
      if (!raw) continue
      try { const request = JSON.parse(raw) as Request; output.write(JSON.stringify({ id: request.id, result: await operation(request, options, owner) }) + '\n') }
      catch (error) { const request = (() => { try { return JSON.parse(raw) as Request } catch { return { id: 'invalid' } } })(); output.write(JSON.stringify({ id: request.id, error: { code: 'LINUX_CUA', message: String(error) } }) + '\n') }
    }
  })
  return { stdin: input, stdout: output, done: new Promise<void>(resolve => input.on('end', () => { closed = true; output.end(); resolve() })), close: () => { if (!closed) input.end() }, waitForClose: async () => {} }
}

export async function installLinuxCua(ctx: Context, options: LinuxCuaOptions) {
  // Load the official CUA package only when the host actually provides it:
  // older DSH releases and unit tests do not carry its 0.3 peer graph.
  const { CuaConfig, installCua } = await import('@deepseek-ai/dsh-cua')
  const config = CuaConfig({ requireSystemInputApproval: false, agentPreset: false, offerSkill: true,
    allowedApps: [], standaloneRunCode: {}, blockSystemInput: true }) as OfficialCuaConfig
  const backend: CuaBackend = {
    helperPath: fileURLToPath(new URL('../helper/desktop.py', import.meta.url)),
    createChannel: (_owner, _config: NativeClientConfig) => createLinuxCuaChannel(options),
    getGuidance: () => 'Linux Computer Use selects applications and windows, reads accessibility trees and dispatches guarded screenshot-coordinate input.',
    capabilities: { ...capabilities(options.config), methods: capabilities(options.config).methods as any } as any,
    permissionParameters: () => ({}),
  }
  return installCua(ctx, config, backend)
}
