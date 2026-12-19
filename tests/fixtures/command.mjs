/** Fake external commands only; stock-plugin tests use real Cordis, subprocesses and image storage. */
import { readFile, appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
const root = process.env.XDG_RUNTIME_DIR
const args = process.argv.slice(2)
if (args[0]?.endsWith('portal.py')) {
  for await (const line of createInterface({ input: process.stdin })) {
    const req = JSON.parse(line)
    await appendFile(join(root, 'portal.jsonl'), line + '\n')
    const status = { active: !existsSync(join(root, 'revoked')) }
    const result = { probe: { screencast: true, remoteDesktop: true, pointer: true, keyboard: true },
      open: { width: 1280, height: 720, pointer: req.input, keyboard: req.input }, status,
      capture: { captured: true }, close: { closed: true } }[req.operation] ?? { dispatched: true }
    if (req.operation === 'capture') await writeFile(req.path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64'))
    console.log(JSON.stringify({ ok: true, result }))
    if (req.operation === 'close') break
  }
  process.exit(0)
}
const chunks = []
for await (const chunk of process.stdin) chunks.push(chunk)
const input = Buffer.concat(chunks).toString()
await appendFile(join(root, 'commands.jsonl'), JSON.stringify({ args, input, pid: process.pid }) + '\n')
const state = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'))
const output = value => process.stdout.write(JSON.stringify(value))
if (args[0]?.endsWith('desktop.py')) {
  const request = JSON.parse(input)
  if (request.operation === 'probe' && state.hang) {
    process.on('SIGTERM', () => {})
    setInterval(() => {}, 1000)
    await writeFile(join(root, 'ready'), String(process.pid))
  } else if (request.operation === 'probe') output({ protocols: { zwlr_virtual_pointer_manager_v1: 2, zwp_virtual_keyboard_manager_v1: 1, zwlr_screencopy_manager_v1: 3 }, outputs: ['test'], accessibility: true })
  else if (request.operation === 'list_accessible') output({ targets: [{ pid: 123, title: 'Test' }] })
  else if (request.operation === 'tree') output({ nodes: [{ path: [0], name: 'Increment', role: 'push button', actions: ['click'] }], truncated: false })
  else output({ dispatched: true })
} else if (args[0] === 'msg') {
  if (args[2] === 'version') output({ cli: '26.04 fixture', compositor: '26.04 fixture' })
  else if (args[2] === 'raw-request') output({ Ok: 'Handled' })
  else output(state[args[2]])
} else if (args.includes('-g') || args.includes('-o')) {
  await writeFile(args.at(-1), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64'))
}
