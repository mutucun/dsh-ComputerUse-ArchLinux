/** Resolve the interpreter that can load the Wayland helper, provisioning a private virtual environment when allowed. */
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Commands } from './commands.ts'
import type { Config } from './config.ts'

/** The helper's only Python dependency; GI bindings must come from the distribution. */
export const WAYLAND_REQUIREMENT = 'python-wayland==1.0.0'

/** A usable interpreter and whether this plugin created it. */
export interface PythonEnvironment {
  command: string
  provisioned: boolean
}

type Check = { ok: true } | { ok: false; reason: string }

/** Absolute directory holding the managed virtual environment. */
export function dataDirectory(config: Config, env: { XDG_DATA_HOME?: string | undefined; HOME?: string | undefined }): string {
  if (config.dataDir) return config.dataDir
  const base = env.XDG_DATA_HOME || join(env.HOME || homedir(), '.local', 'share')
  return join(base, 'dsh-computer-use-archlinux')
}

/** Interpreter path inside the managed virtual environment. */
export function managedPython(directory: string): string {
  return join(directory, 'venv', 'bin', 'python')
}

/** Import probe matching the helper's real dependencies. */
export function probeScript(accessibility: boolean): string {
  return accessibility
    ? 'import wayland, gi; gi.require_version("Atspi", "2.0"); from gi.repository import Atspi'
    : 'import wayland'
}

async function check(commands: Commands, python: string, accessibility: boolean, signal: AbortSignal): Promise<Check> {
  try {
    await commands.run([python, '-c', probeScript(accessibility)], signal)
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message.split('\n')[0]!.slice(0, 240) : String(error) }
  }
}

/** Create the virtual environment and install the pinned Wayland binding. */
async function provision(config: Config, commands: Commands, directory: string, signal: AbortSignal): Promise<void> {
  const budget = AbortSignal.any([signal, AbortSignal.timeout(config.provisionTimeoutMs)])
  await commands.run(['python3', '-m', 'venv', '--system-site-packages', join(directory, 'venv')], budget)
  const index = config.pipIndexUrl === undefined ? [] : ['--index-url', config.pipIndexUrl]
  await commands.run([managedPython(directory), '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', ...index, WAYLAND_REQUIREMENT], budget)
}

/** Choose an interpreter before any desktop command runs.
 *
 * `pythonCommand: auto` tries the managed environment, then `python3`, then provisions once.
 * An explicit command is used as written so a deployment never silently changes interpreter.
 * @param options - validated settings, command runner, session environment and cancellation.
 * @returns the interpreter to use for every helper invocation.
 */
export async function resolvePython(options: {
  config: Config
  commands: Commands
  env: { XDG_DATA_HOME?: string | undefined; HOME?: string | undefined }
  signal: AbortSignal
  optionalAccessibility?: boolean
}): Promise<PythonEnvironment> {
  const { config, commands, env, signal } = options
  const accessibility = config.accessibility && !options.optionalAccessibility
  const directory = dataDirectory(config, env)
  const managed = managedPython(directory)
  const requested = config.pythonCommand

  if (requested !== 'auto') {
    const result = await check(commands, requested, accessibility, signal)
    if (result.ok) return { command: requested, provisioned: false }
    throw new Error(`pythonCommand "${requested}" cannot import the Wayland helper dependencies: ${result.reason}. `
      + `Install ${WAYLAND_REQUIREMENT}${accessibility ? ' plus python-gobject' : ''} for that interpreter, or set pythonCommand to "auto"`)
  }

  const rejected: string[] = []
  for (const candidate of [managed, 'python3']) {
    const result = await check(commands, candidate, accessibility, signal)
    if (result.ok) return { command: candidate, provisioned: false }
    rejected.push(`${candidate}: ${result.reason}`)
  }

  if (!config.autoProvision) {
    throw new Error(`No Python interpreter can import the Wayland helper dependencies. Tried ${rejected.join('; ')}. `
      + `Install ${WAYLAND_REQUIREMENT} or enable autoProvision`)
  }

  try {
    await provision(config, commands, directory, signal)
  } catch (error) {
    throw new Error(`Failed to prepare ${directory}: ${error instanceof Error ? error.message : String(error)}. `
      + `Create a virtual environment yourself and point pythonCommand at it`, { cause: error })
  }
  const provisioned = await check(commands, managed, accessibility, signal)
  if (!provisioned.ok) {
    throw new Error(`Prepared ${managed} but it still cannot import the helper dependencies: ${provisioned.reason}`)
  }
  return { command: managed, provisioned: true }
}
