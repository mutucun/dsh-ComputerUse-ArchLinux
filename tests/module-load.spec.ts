import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

it('loads built backend and live-session modules without an ESM cycle error', () => {
  const output = execFileSync(process.execPath, ['--input-type=module', '-e',
    "await import('./dist/backend.js'); await import('./dist/live-session.js'); console.log('ok')"],
  { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' })
  expect(output).toContain('ok')
})
