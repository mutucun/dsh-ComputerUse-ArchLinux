/** Acceptance flow against a disposable headless Sway session; writes its verdict to acceptance.json. */
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const root = process.env.SWAY_ACCEPTANCE_ROOT
const expected = ['niri_observe', 'niri_capture', 'niri_window', 'niri_input', 'niri_accessibility', 'niri_activate']

export const name = 'sway-acceptance'
export const inject = ['tools', 'computerUse']

async function call(ctx, name, args) {
  const batch = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id: `${name}-${Math.random()}`, name, arguments: JSON.stringify(args) }],
    signal: AbortSignal.timeout(20_000),
  })
  const result = batch.results[0]?.result
  if (!result) throw new Error(`${name}: no result`)
  if (result.isError) throw new Error(`${name}: ${JSON.stringify(result.content).slice(0, 400)}`)
  return result
}

export async function apply(ctx) {
  const steps = []
  const record = (step, detail) => steps.push({ step, ok: true, detail })
  const fail = (step, error) => {
    steps.push({ step, ok: false, error: String(error).slice(0, 400) })
    writeFileSync(`${root}/acceptance.json`, JSON.stringify({ ok: false, provider: ctx.computerUse.providerName, steps }, null, 2))
  }
  try {
    for (let left = 300; left && !expected.every(n => ctx.tools.schemas().some(s => s.name === n)); left--) await delay(100)
    if (!expected.every(n => ctx.tools.schemas().some(s => s.name === n))) throw new Error('tools missing')

    const observe = (await call(ctx, 'niri_observe', {})).value.data
    record('observe', { provider: ctx.computerUse.providerName, outputs: Object.keys(observe.outputs), windows: observe.windows.length })
    const expectedProvider = process.env.SWAY_ACCEPTANCE_PROVIDER ?? 'sway'
    if (ctx.computerUse.providerName !== expectedProvider) throw new Error(`expected ${expectedProvider} provider, got ${ctx.computerUse.providerName}`)

    const window = observe.windows.find(item => item.app_id === 'dsh-niri-fixture') ?? observe.windows[0]
    if (!window) throw new Error('fixture window not found')
    record('locate', { id: window.id, app_id: window.app_id, workspace_id: window.workspace_id, focused: window.is_focused })

    const focused = (await call(ctx, 'niri_window', { windowId: window.id, expectedAppId: window.app_id, action: 'focus' })).value.data
    record('focus', { dispatched: focused.dispatched, focused: focused.windows.find(item => item.id === window.id)?.is_focused })

    const shot = await call(ctx, 'niri_capture', { windowId: window.id, area: 'window' })
    const image = shot.content.find(block => block.type === 'image')
    const snapshotId = shot.value.data.snapshotId
    record('capture-window', { width: shot.value.data.width, height: shot.value.data.height, image: image !== undefined })

    const readText = () => JSON.parse(readFileSync(`${root}/app/state.json`, 'utf8')).text
    await call(ctx, 'niri_input', { snapshotId, action: { kind: 'text', text: '你好 sway' } })
    await delay(700)
    record('type', { text: readText() })

    const shot2 = await call(ctx, 'niri_capture', { windowId: window.id, area: 'window' })
    const button = JSON.parse(process.env.SWAY_ACCEPTANCE_BUTTON)
    await call(ctx, 'niri_input', { snapshotId: shot2.value.data.snapshotId, action: { kind: 'click', x: button[0], y: button[1] } })
    await delay(600)
    const clicked = JSON.parse(readFileSync(`${root}/app/state.json`, 'utf8'))
    record('click', { count: clicked.count, button: clicked.button, pointer: clicked.pointer_events, sent: button, image: [shot2.value.data.width, shot2.value.data.height] })

    const tree = (await call(ctx, 'niri_accessibility', { windowId: window.id })).value.data
    const node = tree.nodes.find(item => item.name === 'Increment counter' && item.actions.length > 0)
    record('accessibility', { nodes: tree.nodes.length, truncated: tree.truncated, actionable: node !== undefined })
    if (node) await call(ctx, 'niri_activate', { snapshotId: tree.snapshotId, path: node.path, action: node.actions[0] })
    await delay(600)

    writeFileSync(`${root}/acceptance.json`, JSON.stringify({ ok: true, provider: ctx.computerUse.providerName, steps }, null, 2))
  } catch (error) {
    fail('flow', error)
  }
}
