/** Interpreter resolution and provisioning decisions, without a desktop or network. */
import { expect, it } from 'vitest'
import type { Commands } from '../src/commands.ts'
import { Config } from '../src/index.ts'
import { dataDirectory, managedPython, probeScript, resolvePython, WAYLAND_REQUIREMENT } from '../src/python.ts'

const env = { HOME: '/home/fixture' }
const directory = '/home/fixture/.local/share/dsh-computer-use-archlinux'
const managed = `${directory}/venv/bin/python`

/** Records every argv and answers per predicate, standing in for the managed subprocess runtime. */
class FakeCommands implements Commands {
  readonly calls: string[][] = []
  constructor(private readonly accepts: (argv: string[]) => boolean) {}
  async run(argv: string[]): Promise<string> {
    this.calls.push(argv)
    if (!this.accepts(argv)) throw new Error(`${argv[0]} failed (1): ModuleNotFoundError: No module named 'wayland'`)
    return ''
  }
}

it('derives the managed environment from XDG_DATA_HOME and probes only the required modules', () => {
  expect(dataDirectory(Config({}), env)).toBe(directory)
  expect(dataDirectory(Config({ dataDir: '/srv/niri' }), env)).toBe('/srv/niri')
  expect(managedPython('/srv/niri')).toBe('/srv/niri/venv/bin/python')
  expect(dataDirectory(Config({}), { XDG_DATA_HOME: '/xdg' })).toBe('/xdg/dsh-computer-use-archlinux')
  expect(probeScript(true)).toContain('Atspi')
  expect(probeScript(false)).toBe('import wayland')
})

it('reuses the managed environment without creating one', async () => {
  const commands = new FakeCommands(argv => argv[0] === managed)
  await expect(resolvePython({ config: Config({}), commands, env, signal: new AbortController().signal }))
    .resolves.toEqual({ command: managed, provisioned: false })
  expect(commands.calls).toEqual([[managed, '-c', probeScript(true)]])
})

it('falls back to the system interpreter when the managed environment is unusable', async () => {
  const commands = new FakeCommands(argv => argv[0] === 'python3')
  await expect(resolvePython({ config: Config({}), commands, env, signal: new AbortController().signal }))
    .resolves.toEqual({ command: 'python3', provisioned: false })
  expect(commands.calls.map(argv => argv[0])).toEqual([managed, 'python3'])
})

it('provisions once when no interpreter can import the helper dependencies', async () => {
  let prepared = false
  const commands = new FakeCommands(argv => {
    if (argv.includes('venv')) { prepared = true; return true }
    if (argv.includes('pip')) return true
    return argv[0] === managed && prepared
  })
  await expect(resolvePython({ config: Config({}), commands, env, signal: new AbortController().signal }))
    .resolves.toEqual({ command: managed, provisioned: true })
  const created = commands.calls.find(argv => argv.includes('venv'))
  expect(created).toEqual(['python3', '-m', 'venv', '--system-site-packages', `${directory}/venv`])
  const installed = commands.calls.find(argv => argv.includes('pip'))
  expect(installed).toContain(WAYLAND_REQUIREMENT)
  expect(installed).not.toContain('--index-url')
  expect(commands.calls.at(-1)).toEqual([managed, '-c', probeScript(true)])
})

it('passes a configured pip mirror and skips provisioning when disabled', async () => {
  let prepared = false
  const mirrored = new FakeCommands(argv => {
    if (argv.includes('venv')) { prepared = true; return true }
    if (argv.includes('pip')) return true
    return argv[0] === managed && prepared
  })
  await resolvePython({ config: Config({ pipIndexUrl: 'https://mirror.example/simple' }), commands: mirrored, env, signal: new AbortController().signal })
  expect(mirrored.calls.find(argv => argv.includes('pip'))).toContain('https://mirror.example/simple')

  const offline = new FakeCommands(() => false)
  await expect(resolvePython({ config: Config({ autoProvision: false }), commands: offline, env, signal: new AbortController().signal }))
    .rejects.toThrow(`${WAYLAND_REQUIREMENT} or enable autoProvision`)
  expect(offline.calls.some(argv => argv.includes('venv'))).toBe(false)
})

it('keeps an explicit interpreter authoritative and reports an actionable failure', async () => {
  const commands = new FakeCommands(argv => argv[0] === managed)
  await expect(resolvePython({ config: Config({ pythonCommand: '/opt/py/bin/python' }), commands, env, signal: new AbortController().signal }))
    .rejects.toThrow('set pythonCommand to "auto"')
  expect(commands.calls.map(argv => argv[0])).toEqual(['/opt/py/bin/python'])

  const working = new FakeCommands(() => true)
  await expect(resolvePython({ config: Config({ pythonCommand: '/opt/py/bin/python' }), commands: working, env, signal: new AbortController().signal }))
    .resolves.toEqual({ command: '/opt/py/bin/python', provisioned: false })
})

it('reports provisioning failure with the manual fallback', async () => {
  const commands = new FakeCommands(argv => argv.includes('venv'))
  await expect(resolvePython({ config: Config({}), commands, env, signal: new AbortController().signal }))
    .rejects.toThrow('Create a virtual environment yourself and point pythonCommand at it')
})
