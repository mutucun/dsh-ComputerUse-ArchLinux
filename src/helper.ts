/** One helper invocation against the selected Wayland session. */
import { fileURLToPath } from 'node:url'
import type { Commands } from './commands.ts'

/** Shipped helper path, resolved from the built entry point. */
export const helperPath = fileURLToPath(new URL('../helper/desktop.py', import.meta.url))

/** Run the helper over stdin so no request text reaches a shell command line. */
export type Helper = (request: object, signal: AbortSignal) => Promise<unknown>

/** Bind one interpreter and command runner into the shared helper interface. */
export function makeHelper(commands: Commands, python: string): Helper {
  return async (request, signal) => JSON.parse(await commands.run([python, helperPath], signal, JSON.stringify(request)))
}
