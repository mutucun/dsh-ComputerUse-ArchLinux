/** niri window layer: IPC inventory and socket-dispatched semantic actions. */
import { z } from 'zod'
import type { Commands } from '../commands.ts'
import type { Config } from '../config.ts'
import type { Helper } from '../helper.ts'
import { Output, Window, Workspace, type DesktopState } from '../state.ts'
import { helperAction, type WindowLayer, type WindowRequest } from '../windows.ts'

/** niri reports logical geometry directly, so state parsing is shared verbatim. */
export class NiriWindows implements WindowLayer {
  readonly name = 'niri'
  constructor(private readonly commands: Commands, private readonly config: Config, private readonly helper: Helper) {}

  async state(signal: AbortSignal): Promise<DesktopState> {
    const query = async (name: string): Promise<unknown> => JSON.parse(await this.commands.run([this.config.niriCommand, 'msg', '--json', name], signal))
    return {
      windows: z.array(Window).parse(await query('windows')),
      workspaces: z.array(Workspace).parse(await query('workspaces')),
      outputs: z.record(z.string(), Output).parse(await query('outputs')),
    }
  }

  async initialize(signal: AbortSignal): Promise<void> {
    z.object({ cli: z.string(), compositor: z.string() })
      .parse(JSON.parse(await this.commands.run([this.config.niriCommand, 'msg', '--json', 'version'], signal)))
  }

  async action(request: WindowRequest, signal: AbortSignal): Promise<void> {
    const action = request.action === 'focus' ? { FocusWindow: { id: request.windowId } }
      : request.action === 'float' ? { MoveWindowToFloating: { id: request.windowId } }
      : request.action === 'tile' ? { MoveWindowToTiling: { id: request.windowId } }
      : { MoveWindowToWorkspace: { window_id: request.windowId, reference: { Id: request.workspaceId }, focus: true } }
    await helperAction(this.helper, action, signal)
  }
}
