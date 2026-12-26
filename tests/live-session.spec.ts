import { afterEach, expect, it, vi } from 'vitest'
import { LiveSessionManager } from '../src/live-session.ts'
import { DesktopBackend, SnapshotId } from '../src/backend.ts'
import type { Desktop } from '../src/desktop.ts'
import type { Config } from '../src/config.ts'
import type { AttachmentStore } from '@deepseek-ai/dsh-attachment'

afterEach(() => { vi.useRealTimers() })

function fakeBackend() {
  let counter = 0
  const actions: unknown[] = []
  return {
    actions,
    configForLive: { commandTimeoutMs: 1000 },
    queue: { run: async (_signal: AbortSignal, body: (signal: AbortSignal) => Promise<unknown>) => body(_signal) },
    async capture(windowId: number, owner: object | undefined, _signal: AbortSignal, area: 'window' | 'output') {
      const frame = ++counter
      return { data: { snapshotId: `snapshot-${frame}`, windowId, area, output: 'DP-1', width: 640, height: 480, coordinates: 'stored-image-pixels' as const }, image: { attachmentId: `image-${frame}`, mediaType: 'image/png' as const, bytes: 1, width: 640, height: 480 } }
    },
    async input(snapshotId: string, action: unknown) { actions.push([snapshotId, action]); return { dispatched: true } },
    dispose: async () => undefined,
  } as any
}

/** Keep real queue, snapshot expiry, frame fingerprints and input checks. */
function fixture() {
  const output = { x: 0, y: 0, width: 800, height: 600, scale: 1, transform: 'Normal' as const }
  const capture = vi.fn(async (): Promise<Buffer> => Buffer.from('same image'))
  const type = vi.fn(async () => {})
  const desktop = { name: 'fixture', capture, type, state: async () => ({
    windows: [{ id: 7, pid: 42, app_id: 'fixture', title: 'Fixture', workspace_id: null, output: 'DP-1', is_focused: true,
      layout: { tile_pos_in_workspace_view: [0, 0], window_size: [800, 600], window_offset_in_tile: [0, 0] } }],
    workspaces: [], outputs: { 'DP-1': { logical: output } },
  }) } as unknown as Desktop
  const config = { commandTimeoutMs: 5_000, maxPendingCalls: 8, maxImageBytes: 1024, maxSnapshots: 16, snapshotTtlMs: 750,
    allowedAppIds: [], readOnly: { get: () => false }, maxTextLength: 100 } as unknown as Config
  const saveImage = vi.fn(async ({ data }: { data: Buffer }) => ({ attachmentId: data.toString(), width: 800, height: 600,
    mediaType: 'image/png', bytes: data.length }))
  const backend = new DesktopBackend({ run: vi.fn() }, config, { saveImage } as unknown as AttachmentStore, desktop)
  return { backend, live: backend.live, output, capture, saveImage, type, owner: {}, signal: new AbortController().signal }
}

it('reuses the stored attachment only for identical captures within one live session', async () => {
  vi.useFakeTimers()
  const { backend, live, capture, saveImage, owner, signal } = fixture()
  try {
    const { data } = await live.start(7, 'window', owner, signal)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(capture).toHaveBeenCalledTimes(11)
    expect(saveImage).toHaveBeenCalledOnce()
    capture.mockResolvedValue(Buffer.from('new image'))
    await vi.advanceTimersByTimeAsync(500)
    expect(saveImage).toHaveBeenCalledTimes(2)
    await live.stop(data.sessionId, owner)
    await live.start(7, 'window', {}, signal)
    expect(saveImage).toHaveBeenCalledTimes(3)
  } finally { await backend.dispose() }
})

it('keeps stationary frames actionable with a fresh snapshot and rotates the id after input', async () => {
  vi.useFakeTimers()
  const { backend, live, type, owner, signal } = fixture()
  try {
    const { data } = await live.start(7, 'window', owner, signal)
    await vi.advanceTimersByTimeAsync(1_500)
    const { data: current } = await live.frame(data.sessionId, owner, signal)
    expect(current.frameId).toBe(data.frameId)
    expect(current.snapshotId).not.toBe(data.snapshotId)
    expect(current.capturedAt).toBeGreaterThan(data.capturedAt)
    const actions = [{ kind: 'text' as const, text: 'once' }]
    const result = await live.action(data.sessionId, data.frameId, actions, owner, signal)
    expect(result.frame.data.frameId).not.toBe(data.frameId)
    await expect(live.action(data.sessionId, data.frameId, actions, owner, signal)).rejects.toThrow('expired')
    expect(type).toHaveBeenCalledOnce()
  } finally { await backend.dispose() }
})

it('does not revive tokens consumed by another tool even on an unchanged desktop', async () => {
  vi.useFakeTimers()
  const { backend, live, type, owner, signal } = fixture()
  try {
    const { data } = await live.start(7, 'window', owner, signal)
    const action = { kind: 'text' as const, text: 'once' }
    await backend.input(SnapshotId.parse(data.snapshotId), action, owner, signal)
    await vi.advanceTimersByTimeAsync(500)
    await expect(live.action(data.sessionId, data.frameId, [action], owner, signal)).rejects.toThrow('expired')
    const current = await live.frame(data.sessionId, owner, signal)
    await backend.input(SnapshotId.parse(current.data.snapshotId), action, owner, signal)
    const replacement = await live.frame(data.sessionId, owner, signal)
    expect(replacement.data.frameId).not.toBe(current.data.frameId)
    expect(type).toHaveBeenCalledTimes(2)
  } finally { await backend.dispose() }
})

it('invalidates a frame when either desktop metadata or image content changes', async () => {
  vi.useFakeTimers()
  const { backend, live, output, capture, type, owner, signal } = fixture()
  try {
    const { data } = await live.start(7, 'window', owner, signal)
    output.scale = 2
    await vi.advanceTimersByTimeAsync(500)
    const scaled = await live.frame(data.sessionId, owner, signal)
    expect(scaled.data.frameId).not.toBe(data.frameId)
    capture.mockResolvedValue(Buffer.from('other image'))
    await vi.advanceTimersByTimeAsync(500)
    await expect(live.action(data.sessionId, scaled.data.frameId, [{ kind: 'text', text: 'old' }], owner, signal)).rejects.toThrow('expired')
    expect(type).not.toHaveBeenCalled()
  } finally { await backend.dispose() }
})

it('reports failed refreshes, retires the last snapshot and recovers with a new id', async () => {
  vi.useFakeTimers()
  const { backend, live, capture, type, owner, signal } = fixture()
  try {
    const { data } = await live.start(7, 'window', owner, signal)
    capture.mockRejectedValueOnce(new Error('display unavailable'))
    await vi.advanceTimersByTimeAsync(500)
    await expect(live.frame(data.sessionId, owner, signal)).rejects.toThrow('display unavailable')
    const action = { kind: 'text' as const, text: 'old' }
    await expect(live.action(data.sessionId, data.frameId, [action], owner, signal)).rejects.toThrow('expired')
    await expect(backend.input(SnapshotId.parse(data.snapshotId), action, owner, signal)).rejects.toThrow('snapshotId')
    expect(type).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    const fresh = await live.frame(data.sessionId, owner, signal)
    expect(fresh.data.frameId).not.toBe(data.frameId)
    await live.stop(data.sessionId, owner)
    await expect(backend.input(SnapshotId.parse(fresh.data.snapshotId), action, owner, signal)).rejects.toThrow('snapshotId')
  } finally { await backend.dispose() }
})

it('never repeats partial input or reissues its frame after a failed batch', async () => {
  vi.useFakeTimers()
  const { backend, live, capture, type, owner, signal } = fixture()
  try {
    const { data } = await live.start(7, 'window', owner, signal)
    const actions = [{ kind: 'text' as const, text: 'once' }, { kind: 'text' as const, text: 'twice' }]
    capture.mockRejectedValueOnce(new Error('lost after input'))
    await expect(live.action(data.sessionId, data.frameId, actions, owner, signal)).rejects.toThrow('lost after input')
    await expect(live.frame(data.sessionId, owner, signal)).rejects.toThrow('lost after input')
    await vi.advanceTimersByTimeAsync(500)
    const fresh = await live.frame(data.sessionId, owner, signal)
    expect(fresh.data.frameId).not.toBe(data.frameId)
    type.mockRejectedValueOnce(new Error('partial dispatch'))
    await expect(live.action(data.sessionId, fresh.data.frameId, actions, owner, signal)).rejects.toThrow('partial dispatch')
    await vi.advanceTimersByTimeAsync(500)
    await expect(live.action(data.sessionId, fresh.data.frameId, actions, owner, signal)).rejects.toThrow('expired')
    expect(type).toHaveBeenCalledTimes(2)
  } finally { await backend.dispose() }
})

it('skips busy ticks and serializes foreground work behind an active refresh', async () => {
  vi.useFakeTimers()
  const { backend, live, capture, owner, signal } = fixture()
  const foreground = Promise.withResolvers<void>()
  const background = Promise.withResolvers<Buffer>()
  try {
    const { data } = await backend.queue.run(signal, s => live.start(7, 'output', owner, s))
    const pending = backend.queue.run(signal, () => foreground.promise)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(capture).toHaveBeenCalledOnce()
    expect(live.stats(data.sessionId, owner).droppedFrames).toBe(2)
    foreground.resolve()
    await pending
    capture.mockReturnValueOnce(background.promise)
    await vi.advanceTimersByTimeAsync(500)
    expect(capture).toHaveBeenCalledTimes(2)
    const entered = vi.fn(async () => {})
    const waiting = backend.queue.run(signal, entered)
    await vi.advanceTimersByTimeAsync(10)
    expect(entered).not.toHaveBeenCalled()
    background.resolve(Buffer.from('new image'))
    await waiting
    expect(entered).toHaveBeenCalledOnce()
    const frame = await live.frame(data.sessionId, owner, signal)
    await backend.queue.run(signal, s => live.action(data.sessionId, frame.data.frameId, [{ kind: 'text', text: 'ok' }], owner, s))
  } finally {
    foreground.resolve()
    background.resolve(Buffer.from('done'))
    await backend.dispose()
  }
})

it('keeps only the newest frame and executes an ordered action batch', async () => {
  const backend = fakeBackend(); const manager = new LiveSessionManager(backend, 10_000, 100)
  const owner = {}; const started = await manager.start(7, 'output', owner, new AbortController().signal)
  expect(started.data.frameId).toBeTruthy()
  const result = await manager.action(started.data.sessionId, started.data.frameId, [
    { kind: 'text', text: 'one' }, { kind: 'key', key: 'Return', modifiers: [] },
  ], owner, new AbortController().signal)
  expect(backend.actions.map((item: any) => item[0])).toEqual(['snapshot-1', 'snapshot-2'])
  expect(result.frame.data.snapshotId).toBe('snapshot-3')
  await manager.stop(started.data.sessionId, owner)
})

it('rejects a foreign owner and an expired frame', async () => {
  const backend = fakeBackend(); const manager = new LiveSessionManager(backend, 10, 100)
  const owner = {}; const started = await manager.start(7, 'output', owner, new AbortController().signal)
  await expect(manager.frame(started.data.sessionId, {}, new AbortController().signal)).rejects.toThrow('foreign')
  await new Promise(resolve => setTimeout(resolve, 20))
  await expect(manager.action(started.data.sessionId, started.data.frameId, [{ kind: 'text', text: 'late' }], owner, new AbortController().signal)).rejects.toThrow('expired')
})

it('renews on reads, then releases idle sessions and stops captures without another call', async () => {
  vi.useFakeTimers()
  const backend = fakeBackend()
  const capture = vi.spyOn(backend, 'capture')
  const manager = new LiveSessionManager(backend, 1_200, 2, { maxSessions: 1 })
  const owner = {}; const signal = new AbortController().signal
  try {
    const { data } = await manager.start(7, 'output', owner, signal)
    await vi.advanceTimersByTimeAsync(1_000)
    await manager.frame(data.sessionId, owner, signal)
    await vi.advanceTimersByTimeAsync(1_100)
    expect(manager.stats(data.sessionId, owner).frames).toBe(5)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(capture).toHaveBeenCalledTimes(5)
    await expect(manager.frame(data.sessionId, owner, signal)).rejects.toThrow('expired')
    await expect(manager.start(7, 'output', owner, signal)).resolves.toHaveProperty('data.frameId')
  } finally { await manager.dispose() }
})

it.each(['expire', 'stop', 'dispose'])('cancels a pending refresh on %s', async end => {
  vi.useFakeTimers()
  const backend = fakeBackend()
  const manager = new LiveSessionManager(backend, 800)
  const owner = {}; const signal = new AbortController().signal
  const { data } = await manager.start(7, 'output', owner, signal)
  let cancelled = false
  const capture = vi.spyOn(backend, 'capture').mockImplementation((_id, _owner, pending) =>
    new Promise((_resolve, reject) => (pending as AbortSignal).addEventListener('abort', () => {
      cancelled = true
      reject(new Error('cancelled'))
    }, { once: true })))
  try {
    await vi.advanceTimersByTimeAsync(500)
    expect(capture).toHaveBeenCalledOnce()
    if (end === 'stop') await manager.stop(data.sessionId, owner)
    else if (end === 'dispose') await manager.dispose()
    else await vi.advanceTimersByTimeAsync(300)
    expect(cancelled).toBe(true)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(capture).toHaveBeenCalledOnce()
  } finally { await manager.dispose() }
})

it('drops scheduled ticks while a capture is in flight', async () => {
  const backend = fakeBackend()
  const gate = Promise.withResolvers<void>()
  let calls = 0
  const capture = backend.capture
  backend.capture = async (...args: any[]) => {
    if (++calls === 2) await gate.promise
    return capture(...args)
  }
  const manager = new LiveSessionManager(backend, 10_000, 100)
  const owner = {}
  const started = await manager.start(7, 'output', owner, new AbortController().signal)
  const session = [...(manager as any).sessions.values()][0]
  const pending = session.stream.refresh(new AbortController().signal)
  await new Promise(resolve => setTimeout(resolve, 60))
  expect(session.stream.dropped).toBeGreaterThan(0)
  gate.resolve()
  await pending
  await manager.stop(started.data.sessionId, owner)
})

it('enforces session and action batch limits', async () => {
  let now = 0
  const manager = new LiveSessionManager(fakeBackend(), 10_000, 2, {
    maxSessions: 2, maxSessionsPerOwner: 1, maxSessionStartsPerMinute: 2, maxActionBatchesPerMinute: 1,
    actionWindowMs: 1_000, now: () => now,
  })
  const owner = {}; const signal = new AbortController().signal
  const started = await manager.start(7, 'output', owner, signal)
  await expect(manager.start(7, 'output', owner, signal)).rejects.toThrow('for this Agent')
  const first = await manager.action(started.data.sessionId, started.data.frameId, [{ kind: 'text', text: 'a' }], owner, signal)
  expect(first.results[0]!.dispatched).toBe(true)
  await expect(manager.action(started.data.sessionId, first.frame.data.frameId, [{ kind: 'text', text: 'b' }], owner, signal))
    .rejects.toThrow('rate limit')
  now += 1_001
  await expect(manager.action(started.data.sessionId, first.frame.data.frameId, [{ kind: 'text', text: 'b' }], owner, signal))
    .resolves.toMatchObject({ results: [{ dispatched: true }] })
  expect(manager.stats(started.data.sessionId, owner).frames).toBeGreaterThanOrEqual(3)
})
