/** Hyprland window layer: `hyprctl` inventory and address-scoped dispatchers. */
import { z } from 'zod'
import type { Commands } from '../commands.ts'
import type { Config } from '../config.ts'
import type { DesktopState } from '../state.ts'
import { transformName, windowOnOutput, type WindowLayer, type WindowRequest } from '../windows.ts'

const Monitor = z.object({
  id: z.number(), name: z.string(), x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(),
  scale: z.number().positive(), transform: z.number().int(), focused: z.boolean(),
  activeWorkspace: z.object({ id: z.number(), name: z.string() }),
})
const Client = z.object({
  address: z.string().regex(/^0x[0-9a-f]+$/u), title: z.string().default(''), class: z.string().default(''),
  pid: z.number().nullable().optional(), workspace: z.object({ id: z.number(), name: z.string() }),
  at: z.tuple([z.number(), z.number()]), size: z.tuple([z.number(), z.number()]),
  floating: z.boolean(), focusHistoryID: z.number().int(), monitor: z.number().int(), mapped: z.boolean().optional(),
})

/** Hyprland identifies windows by hexadecimal address; the shared schema keeps a safe integer. */
export function addressId(address: string): number {
  const id = Number.parseInt(address.slice(2), 16)
  if (!Number.isSafeInteger(id)) throw new Error(`Unsupported Hyprland client address: ${address}`)
  return id
}

/** Inverse of {@link addressId} for dispatcher arguments. */
export function idAddress(id: number): string {
  return `0x${id.toString(16)}`
}

export class HyprlandWindows implements WindowLayer {
  readonly name = 'hyprland'
  /** Hyprland 0.57 replaced keyword dispatchers with Lua expressions. */
  private luaDispatchers = true
  constructor(private readonly commands: Commands, private readonly config: Config) {}

  private async json(args: string[], signal: AbortSignal): Promise<unknown> {
    return JSON.parse(await this.commands.run([this.config.hyprctlCommand, '-j', ...args], signal))
  }

  async state(signal: AbortSignal): Promise<DesktopState> {
    const monitors = z.array(Monitor).parse(await this.json(['monitors'], signal))
    const clients = z.array(Client).parse(await this.json(['clients'], signal)).filter(client => client.mapped !== false)
    const geometry = new Map(monitors.map(monitor => [monitor.id, monitor]))
    const windows: DesktopState['windows'] = []
    for (const client of clients) {
      const monitor = geometry.get(client.monitor)
      if (!monitor) continue
      windows.push(windowOnOutput({
        id: addressId(client.address), title: client.title, appId: client.class || null, pid: client.pid ?? null,
        workspaceId: client.workspace.id, focused: client.focusHistoryID === 0,
        output: { x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height },
        rect: { x: client.at[0], y: client.at[1], width: client.size[0], height: client.size[1] },
      }))
    }
    const workspaces: DesktopState['workspaces'] = monitors.map(monitor => ({
      id: monitor.activeWorkspace.id, idx: monitor.activeWorkspace.id, name: monitor.activeWorkspace.name,
      output: monitor.name, is_active: true,
    }))
    for (const client of clients) {
      if (!workspaces.some(workspace => workspace.id === client.workspace.id)) {
        workspaces.push({ id: client.workspace.id, idx: client.workspace.id, name: client.workspace.name, output: null, is_active: false })
      }
    }
    return {
      windows, workspaces,
      // hyprctl reports the mode resolution, which is physical; layout and client
      // geometry are logical, so the output rectangle must be divided by the scale.
      outputs: Object.fromEntries(monitors.map(monitor => [monitor.name, { logical: {
        x: monitor.x, y: monitor.y, width: monitor.width / monitor.scale, height: monitor.height / monitor.scale,
        scale: monitor.scale, transform: transformName(monitor.transform),
      } }])),
    }
  }

  async initialize(signal: AbortSignal): Promise<void> {
    const version = z.object({ tag: z.string().optional(), version: z.string().optional() }).passthrough()
      .parse(await this.json(['version'], signal))
    const match = /(\d+)\.(\d+)/u.exec(version.tag ?? version.version ?? '')
    if (match) this.luaDispatchers = Number(match[1]) > 0 || Number(match[2]) >= 57
  }

  async action(request: WindowRequest, signal: AbortSignal): Promise<void> {
    const address = `address:${idAddress(request.windowId)}`
    const dispatch = (expression: string, ...legacy: string[]): Promise<string> => this.commands.run(
      this.luaDispatchers
        ? [this.config.hyprctlCommand, 'dispatch', expression]
        : [this.config.hyprctlCommand, 'dispatch', ...legacy],
      signal,
    )
    if (request.action === 'focus') return void await dispatch(`hl.dsp.focus({ window = "${address}" })`, 'focuswindow', address)
    if (request.action === 'move') {
      if (request.workspaceId === undefined) throw new Error('A current workspaceId is required for move')
      return void await dispatch(
        `hl.dsp.window.move({ workspace = ${request.workspaceId}, window = "${address}" })`,
        'movetoworkspace', `${request.workspaceId},${address}`,
      )
    }
    const window = (await this.state(signal)).windows.find(item => item.id === request.windowId)
    const floating = (await this.json(['clients'], signal)) as { address?: string; floating?: boolean }[]
    const current = floating.find(client => client.address === idAddress(request.windowId))
    if (window === undefined || current === undefined) throw new Error('Window is no longer managed by Hyprland')
    if (current.floating === (request.action === 'float')) return
    await dispatch(
      `hl.dsp.window.float({ action = "${request.action === 'float' ? 'enable' : 'disable'}", window = "${address}" })`,
      'togglefloating', address,
    )
  }
}
