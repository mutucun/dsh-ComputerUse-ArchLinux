/** Stock released Harness composition, failed-start rollback, stale tokens and quiescent unload. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import ComputerUse from '@deepseek-ai/dsh-computer-use'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { executeTool } from './execute.ts'
import { z } from 'zod'
import * as Provider from '../src/index.ts'
import { fakeDesktop } from './fake-desktop.ts'

const resources: { ctx: Context; root: string }[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const { ctx, root } of resources.splice(0)) {
    try { await ctx.fiber.dispose() } finally { await rm(root, { recursive: true, force: true }) }
  }
})
async function setup(options: object = {}, hang = false) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-niri-plugin-'))
  const ctx = new Context(); resources.push({ ctx, root })
  const { state, save, config } = await fakeDesktop(root, hang)
  await ctx.plugin(ComputerUse); await ctx.plugin(SystemPrompt); await ctx.plugin(ToolRuntime); await ctx.plugin(NativeExecutor)
  await ctx.plugin(Attachments, { dshHome: join(root, 'store') })
  const provider = ctx.plugin(Provider, { ...config, ...options })
  let sequence = 0
  const call = (name: string, args: object) => executeTool(ctx, name, args, String(++sequence))
  const successful = async (name: string, args: object) => {
    const result = await call(name, args)
    if (result.isError) throw new Error(JSON.stringify(result.content))
    return result
  }
  const snapshot = async () => z.object({ data: z.object({ snapshotId: z.string() }) }).parse((await successful('niri_capture', { windowId: 7 })).value).data.snapshotId
  return { ctx, root, provider, state, save, call, successful, snapshot }
}

it('registers six ordinary tools on stock Harness, captures durable images and starts read-only', async () => {
  const fixture = await setup(); await fixture.provider.await()
  expect((await fixture.ctx.systemPrompt.assemble()).tools).toHaveLength(10)
  const capture = await fixture.successful('niri_capture', { windowId: 7 })
  expect(capture.content.some(block => block.type === 'image')).toBe(true)
  expect(JSON.stringify(capture.value)).not.toContain('iVBOR')
  expect((await fixture.call('niri_window', { windowId: 7, expectedAppId: 'fixture', action: 'focus' })).isError).toBe(true)
  await fixture.provider.dispose()
  expect(fixture.ctx.computerUse.providerName).toBeUndefined()
  expect(fixture.ctx.tools.schemas()).toEqual([])
})

it('rejects stale focus, coordinates, wrong token kinds and token reuse before input', async () => {
  const f = await setup({ readOnly: false }); await f.provider.await()
  const id = await f.snapshot()
  expect((await f.call('niri_input', { snapshotId: id, action: { kind: 'click', x: 1, y: 0 } })).isError).toBe(true)
  f.state.windows[0]!.is_focused = false; await f.save()
  expect((await f.call('niri_input', { snapshotId: id, action: { kind: 'text', text: 'wrong target' } })).isError).toBe(true)
  f.state.windows[0]!.is_focused = true; await f.save()
  await f.successful('niri_input', { snapshotId: id, action: { kind: 'text', text: '$(literal)\n你好' } })
  expect((await f.call('niri_input', { snapshotId: id, action: { kind: 'text', text: 'duplicate' } })).isError).toBe(true)
  const tree = await f.successful('niri_accessibility', { windowId: 7 })
  const semanticId = z.object({ data: z.object({ snapshotId: z.string() }) }).parse(tree.value).data.snapshotId
  expect((await f.call('niri_input', { snapshotId: semanticId, action: { kind: 'text', text: 'bad kind' } })).isError).toBe(true)
  expect((await f.call('niri_activate', { snapshotId: semanticId, path: [1], action: 'click' })).isError).toBe(true)
  await f.successful('niri_activate', { snapshotId: semanticId, path: [0], action: 'click' })
  const lines = (await readFile(join(f.root, 'commands.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { args: string[]; input: string })
  const typed = lines.filter(line => line.args.at(-1) === '-')
  expect(typed.map(line => line.input)).toEqual(['$(literal)\n你好'])
  expect(typed[0]?.args.slice(0, 3)).toEqual(['-s', '150', '-'])
})

it('evicts old capabilities and rejects expired tokens without typing', async () => {
  const f = await setup({ readOnly: false, maxSnapshots: 1 }); await f.provider.await()
  const old = await f.snapshot()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  const recent = await f.snapshot()
  expect((await f.call('niri_input', { snapshotId: old, action: { kind: 'text', text: 'evicted' } })).isError).toBe(true)
  clock.mockReturnValue(31_000)
  expect((await f.call('niri_input', { snapshotId: recent, action: { kind: 'text', text: 'expired' } })).isError).toBe(true)
  const log = await readFile(join(f.root, 'commands.jsonl'), 'utf8')
  expect(log).not.toContain('"-s","150","-"]')
})

it('filters app identities and fails capture rather than guessing tiled coordinates', async () => {
  const blocked = await setup({ allowedAppIds: ['another-app'] }); await blocked.provider.await()
  expect((await blocked.call('niri_capture', { windowId: 7 })).isError).toBe(true)
  const f = await setup(); await f.provider.await()
  const state = { ...f.state, windows: f.state.windows.map(window => ({ ...window, layout: { ...window.layout, tile_pos_in_workspace_view: null } })) }
  await writeFile(join(f.root, 'state.json'), JSON.stringify(state))
  expect((await f.call('niri_capture', { windowId: 7 })).isError).toBe(true)
  await f.successful('niri_capture', { windowId: 7, area: 'output' })
  await f.successful('niri_accessibility', { windowId: 7 })
})

it('cancels unfinished setup and retains computer-use ownership until the child exits', async () => {
  const f = await setup({}, true)
  let pid = 0
  await vi.waitFor(async () => { pid = Number(await readFile(join(f.root, 'ready'), 'utf8')); expect(pid).toBeGreaterThan(0) })
  const stopped = f.provider.dispose()
  expect(f.ctx.computerUse.providerName).toBe('niri')
  await stopped
  expect(() => process.kill(pid, 0)).toThrow()
  expect(f.ctx.computerUse.providerName).toBeUndefined()
})

it('dispatches stable workspace IDs via the niri socket helper', async () => {
  const f = await setup({ readOnly: false }); await f.provider.await()
  await f.successful('niri_window', { windowId: 7, expectedAppId: 'fixture', action: 'move', workspaceId: 8 })
  const log = (await readFile(join(f.root, 'commands.jsonl'), 'utf8')).trim().split('\n')
    .map(line => JSON.parse(line) as { args: string[]; input: string })
  expect(log.some(line => line.args.includes('raw-request'))).toBe(false)
  const command = log.find(line => line.input.includes('MoveWindowToWorkspace'))
  expect(JSON.parse(command?.input ?? 'null')).toEqual({
    operation: 'window_action', action: { MoveWindowToWorkspace: { window_id: 7, reference: { Id: 8 }, focus: true } },
  })
})

it('resolves semantic targets without sharing a screen and honors read-only and app filters', async () => {
  const f = await setup({ compositor: 'portal' })
  await f.provider.await()
  const result = await f.successful('niri_observe', {})
  const { accessibilityTargets } = z.object({ data: z.object({ accessibilityTargets: z.array(z.object({ id: z.number(), pid: z.number() })) }) }).parse(result.value).data
  expect(accessibilityTargets[0]!.pid).toBe(123)
  const tree = await f.successful('niri_accessibility', { windowId: accessibilityTargets[0]!.id })
  const { snapshotId } = z.object({ data: z.object({ snapshotId: z.string() }) }).parse(tree.value).data
  expect((await f.call('niri_activate', { snapshotId, path: [0], action: 'click' })).isError).toBe(true)
  expect(await readFile(join(f.root, 'portal.jsonl'), 'utf8')).not.toContain('"open"')
  const restricted = await setup({ compositor: 'portal', allowedAppIds: ['fixture'] })
  await restricted.provider.await()
  expect((await restricted.successful('niri_observe', {})).value).toMatchObject({ data: { windows: [], accessibilityTargets: [] } })
  expect((await restricted.call('niri_capture', { windowId: 0, area: 'output' })).isError).toBe(true)
})

it('opens the portal only on explicit output capture and discards revoked grants', async () => {
  const f = await setup({ compositor: 'portal', accessibility: false, readOnly: false })
  await f.provider.await()
  const observe = await f.successful('niri_observe', {})
  expect(observe.value).toMatchObject({ data: { windows: [{ id: 0, targetKind: 'portal', is_focused: false }] } })
  expect((await f.call('niri_capture', { windowId: 0 })).isError).toBe(true)
  const events = async () => (await readFile(join(f.root, 'portal.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
  expect(await events()).toEqual([{ operation: 'probe' }])
  const capture = await f.successful('niri_capture', { windowId: 0, area: 'output' })
  const { snapshotId } = z.object({ data: z.object({ snapshotId: z.string() }) }).parse(capture.value).data
  expect(await events()).toContainEqual({ operation: 'open', input: true })
  await writeFile(join(f.root, 'revoked'), 'yes')
  expect((await f.call('niri_input', { snapshotId, action: { kind: 'text', text: 'stale' } })).isError).toBe(true)
  expect((await events()).some(e => e.operation === 'type')).toBe(false)
})

it('never reopens a revoked portal from a live refresh', async () => {
  const f = await setup({ compositor: 'portal', accessibility: false })
  await f.provider.await()
  const start = await f.successful('computer_session_start', { windowId: 0, area: 'output' })
  const { sessionId } = z.object({ data: z.object({ sessionId: z.string() }) }).parse(start.value).data
  await writeFile(join(f.root, 'revoked'), 'yes')
  const frame = () => f.call('computer_session_frame', { sessionId })
  await vi.waitFor(async () => expect((await frame()).isError).toBe(true), { timeout: 3_000 })
  // Allow a second tick after status reported the lost grant.
  await new Promise(resolve => setTimeout(resolve, 800))
  expect((await frame()).isError).toBe(true)
  await f.successful('computer_session_stop', { sessionId })
  const log = await readFile(join(f.root, 'portal.jsonl'), 'utf8')
  expect(log.match(/"operation":"open"/g)).toHaveLength(1)
})
