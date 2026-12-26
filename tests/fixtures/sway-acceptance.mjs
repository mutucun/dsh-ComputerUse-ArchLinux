/** DSH acceptance flow for the disposable GTK fixture on a private display. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const root = process.env.SWAY_ACCEPTANCE_ROOT
const expected = ['niri_observe', 'niri_capture', 'niri_window', 'niri_input', 'niri_accessibility', 'niri_activate',
  'computer_session_start', 'computer_session_frame', 'computer_session_action', 'computer_session_stop']
const readState = () => JSON.parse(readFileSync(`${root}/app/state.json`, 'utf8'))

export const name = 'sway-acceptance'
export const inject = ['tools', 'computerUse']

async function call(ctx, name, args) {
  const id = `${name}-${Math.random()}`
  const batch = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
    signal: AbortSignal.timeout(20_000),
  })
  const outcome = batch.results[0]
  assert(batch.results.length === 1 && outcome?.callId === id, `${name}: missing or mismatched result`)
  const result = outcome.result
  if (result.isError) throw new Error(`${name}: ${JSON.stringify(result.content).slice(0, 400)}`)
  // Some hosts expose only the rendered JSON text, others also retain the canonical value.
  const data = result.value?.data ?? JSON.parse(result.content.find(block => block.type === 'text')?.text)
  if (name === 'niri_capture') assert(result.content.some(block => block.type === 'image'), 'missing image')
  return data
}

async function waitForState(text, count) {
  for (let left = 50; left; left--) {
    const state = readState()
    if (state.text === text && state.count === count) return state
    await delay(100)
  }
  const state = readState()
  assert.deepEqual({ text: state.text, count: state.count }, { text, count })
  return state
}

export async function apply(ctx) {
  const steps = []
  const record = (step, detail) => steps.push({ step, ok: true, detail })
  const save = ok => writeFileSync(`${root}/acceptance.json`, JSON.stringify({ ok, provider: ctx.computerUse.providerName, steps }, null, 2))
  try {
    for (let left = 300; ; left--) {
      const tools = ctx.tools.getAll?.() ?? ctx.tools.schemas()
      const missing = expected.filter(n => !tools.some(tool => tool.name === n))
      if (!missing.length) break
      if (!left) throw new Error(`tools missing: ${missing.join(', ')}`)
      await delay(100)
    }
    const provider = process.env.SWAY_ACCEPTANCE_PROVIDER ?? 'sway'
    assert.equal(ctx.computerUse.providerName, provider, `expected ${provider} provider`)
    const generic = provider === 'generic'
    const observe = await call(ctx, 'niri_observe', {})
    const outputs = Object.keys(observe.outputs)
    assert(outputs.length > 0, 'no outputs')
    const inventory = observe.capabilities?.inventory
    if (process.env.SWAY_ACCEPTANCE_MANAGED === '1') assert.equal(inventory, 'ewmh', 'expected EWMH inventory')
    record('observe', { provider, outputs, windows: observe.windows.length, inventory })

    const fixture = readState()
    const matches = observe.windows.filter(item => item.title === 'DSH Niri Fixture')
    assert.equal(matches.length, 1, 'expected exactly one GTK fixture window')
    const window = matches[0]
    const noPid = generic && window.pid == null
    if (!noPid) assert.equal(window.pid, fixture.pid, 'fixture PID mismatch')
    record('locate', { id: window.id, app_id: window.app_id, pid: window.pid, focused: window.is_focused })

    const windowId = window.id
    const focused = await call(ctx, 'niri_window', { windowId, expectedAppId: window.app_id, action: 'focus' })
    assert.equal(focused.dispatched, true)
    assert.equal(focused.windows.find(item => item.id === windowId)?.is_focused, true, 'fixture did not receive focus')
    record('focus', { dispatched: true, focused: true })

    const area = generic ? 'output' : 'window'
    async function capture() {
      const shot = await call(ctx, 'niri_capture', { windowId, area })
      assert.equal(shot.area, area)
      assert.equal(shot.windowId, windowId)
      assert(shot.width > 0 && shot.height > 0 && shot.snapshotId, 'invalid capture metadata')
      record(`capture-${area}`, { width: shot.width, height: shot.height, image: true })
      return shot.snapshotId
    }

    const text = '你好 sway'
    const first = await capture()
    await call(ctx, 'niri_input', { snapshotId: first, action: { kind: 'text', text } })
    await waitForState(text, 0)
    record('type', { text })

    const second = await capture()
    assert.notEqual(first, second, 'capture did not issue a fresh snapshot')
    const [x, y] = readState().button
    await call(ctx, 'niri_input', { snapshotId: second, action: { kind: 'click', x, y } })
    const clicked = await waitForState(text, 1)
    record('click', { count: clicked.count, button: [x, y], pointer: clicked.pointer_events })

    let accessibilityId = windowId
    if (noPid) {
      const targets = (observe.accessibilityTargets ?? []).filter(item => item.pid === fixture.pid && item.title === window.title)
      assert.equal(targets.length, 1, 'expected one AT-SPI target matching GTK PID and title')
      accessibilityId = targets[0].id
      record('accessibility-target', { id: accessibilityId, pid: fixture.pid, title: window.title })
    }
    const tree = await call(ctx, 'niri_accessibility', { windowId: accessibilityId })
    const node = tree.nodes.find(item => item.name === 'Increment counter' && item.actions.length > 0)
    assert(node, 'missing actionable Increment counter')
    record('accessibility', { nodes: tree.nodes.length, truncated: tree.truncated, actionable: true })
    await call(ctx, 'niri_activate', { snapshotId: tree.snapshotId, path: node.path, action: node.actions[0] })
    const activated = await waitForState(text, 2)
    record('activate', { count: activated.count })

    const liveStart = await call(ctx, 'computer_session_start', { windowId, area })
    assert(liveStart.sessionId && liveStart.frameId && liveStart.snapshotId, 'missing live session frame')
    record('live-start', { sessionId: liveStart.sessionId, frameId: liveStart.frameId, width: liveStart.width, height: liveStart.height })
    const [liveX, liveY] = readState().button
    const live = await call(ctx, 'computer_session_action', {
      sessionId: liveStart.sessionId, frameId: liveStart.frameId,
      actions: [{ kind: 'click', x: liveX, y: liveY }],
    })
    assert.equal(live.results[0].dispatched, true, 'live action not dispatched')
    assert.notEqual(live.frameId, liveStart.frameId, 'live action did not return a fresh frame')
    const liveState = await waitForState(text, 3)
    record('live-action', { count: liveState.count, frameId: live.frameId })
    const liveFrame = await call(ctx, 'computer_session_frame', { sessionId: liveStart.sessionId })
    assert(liveFrame.frameId && liveFrame.snapshotId, 'missing live frame')
    await call(ctx, 'computer_session_stop', { sessionId: liveStart.sessionId })
    record('live-stop', { sessionId: liveStart.sessionId })
    save(true)
  } catch (error) {
    steps.push({ step: 'flow', ok: false, error: String(error).slice(0, 400) })
    save(false)
  }
}
