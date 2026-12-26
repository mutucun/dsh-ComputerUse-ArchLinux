import { expect, it } from 'vitest'
import { LiveSessionManager } from '../src/live-session.ts'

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
