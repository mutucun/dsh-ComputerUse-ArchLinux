/** Protocol-only Wayland window inventory. Neither foreign protocol supplies client rectangles. */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { Helper } from '../helper.ts'
import { Output, type DesktopState } from '../state.ts'
import type { WindowLayer, WindowRequest } from '../windows.ts'

const Inventory = z.object({
  protocol: z.enum(['wlr', 'ext', 'none']), outputs: z.record(z.string(), Output),
  windows: z.array(z.object({ key: z.string().min(1), appId: z.string().nullable(), title: z.string().nullable(),
    focused: z.boolean(), output: z.string().nullable() })),
})

/** Six digest bytes fit exactly in a JavaScript integer. Zero is reserved for the portal picker. */
export function targetId(kind: string, key: string): number {
  return createHash('sha256').update(kind).update('\0').update(key).digest().readUIntBE(0, 6) + 1
}

export function outputTarget(output: string, sessionId?: string): DesktopState['windows'][number] {
  return { id: sessionId ? 0 : targetId('output', output), title: output, app_id: null, pid: null,
    workspace_id: null, is_focused: false, output, targetKind: sessionId ? 'portal' : 'output',
    ...(sessionId ? { sessionId } : {}),
    layout: { tile_pos_in_workspace_view: null, window_offset_in_tile: [0, 0], window_size: [0, 0] } }
}

export class GenericWindows implements WindowLayer {
  readonly name = 'generic'
  constructor(private readonly helper: Helper) {}

  async initialize(signal: AbortSignal): Promise<void> { await this.state(signal) }

  private async inventory(signal: AbortSignal) {
    return Inventory.parse(await this.helper({ operation: 'foreign_inventory' }, signal))
  }

  async state(signal: AbortSignal): Promise<DesktopState> {
    const { outputs, windows: clients, protocol } = await this.inventory(signal)
    const windows: DesktopState['windows'] = []
    const notices = [`Foreign toplevel protocol: ${protocol}. Use area=output. Output targets are monitors, not focused windows.`]
    const counts = new Map<number, number>()
    for (const { key } of clients) {
      const id = targetId(protocol, key)
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    const names = Object.keys(outputs).filter(name => outputs[name]?.logical)
    for (const client of clients) {
      const id = targetId(protocol, client.key)
      if (counts.get(id) !== 1) continue
      const output = client.output ?? (names.length === 1 ? names[0] : undefined)
      windows.push({ id, app_id: client.appId, title: client.title, pid: null, is_focused: protocol === 'wlr' && client.focused,
        workspace_id: null, ...(output ? { output } : {}),
        layout: { tile_pos_in_workspace_view: null, window_offset_in_tile: [0, 0], window_size: [0, 0] } })
    }
    if (windows.length < clients.length) notices.push('Omitted ambiguous window identities. Change duplicate titles before focusing.')
    for (const name of names) {
      const target = outputTarget(name)
      if (!counts.has(target.id)) windows.push(target)
    }
    return { windows, workspaces: [], outputs, notices }
  }

  async action(request: WindowRequest, signal: AbortSignal): Promise<void> {
    if (request.action !== 'focus') throw new Error('Generic Wayland windows only support focus via wlr-foreign-toplevel-management')
    const { windows, protocol } = await this.inventory(signal)
    if (protocol !== 'wlr') throw new Error('This compositor does not offer wlr foreign-toplevel activation')
    const matches = windows.filter(client => targetId(protocol, client.key) === request.windowId)
    if (matches.length !== 1) throw new Error('Foreign window is stale or ambiguous; observe again')
    z.object({ dispatched: z.literal(true) }).parse(await this.helper({ operation: 'foreign_focus', key: matches[0]!.key }, signal))
  }
}
