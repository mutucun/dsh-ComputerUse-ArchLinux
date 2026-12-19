/** Sway window layer: `swaymsg` inventory and criteria-based actions. */
import { z } from 'zod'
import type { Commands } from '../commands.ts'
import type { Config } from '../config.ts'
import type { DesktopState } from '../state.ts'
import { transformName, windowOnOutput, type WindowLayer, type WindowRequest } from '../windows.ts'

const Rect = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
const OutputNode = z.object({ name: z.string(), active: z.boolean(), rect: Rect, scale: z.number().positive(), transform: z.union([z.string(), z.number()]), current_workspace: z.string().nullable().optional() })

/** Sway IPC spells rotations clockwise, wl_output.transform is counterclockwise. */
function swayTransform(value: string | number) {
  const name = transformName(value)
  const swapped = { '90': '270', '270': '90', Flipped90: 'Flipped270', Flipped270: 'Flipped90' } as const
  return name in swapped ? swapped[name as keyof typeof swapped] : name
}
/** Sway nests containers arbitrarily; only these fields decide identity and geometry. */
interface Node {
  id: number
  type: string
  name: string | null
  focused?: boolean | undefined
  visible?: boolean | null | undefined
  app_id?: string | null | undefined
  pid?: number | null | undefined
  output?: string | null | undefined
  num?: number | null | undefined
  rect: { x: number; y: number; width: number; height: number }
  window_properties?: { class?: string | null | undefined } | undefined
  nodes?: Node[] | undefined
  floating_nodes?: Node[] | undefined
}

const TreeNode: z.ZodType<Node> = z.lazy(() => z.object({
  id: z.number(), type: z.string(), name: z.string().nullable(), focused: z.boolean().optional(), visible: z.boolean().nullable().optional(),
  app_id: z.string().nullable().optional(), pid: z.number().nullable().optional(), rect: Rect,
  output: z.string().nullable().optional(), num: z.number().nullable().optional(),
  window_properties: z.object({ class: z.string().nullable().optional() }).optional(),
  nodes: z.array(TreeNode).optional(), floating_nodes: z.array(TreeNode).optional(),
}))

interface Located { workspace: Node; output: string }

/** Collect client containers with the workspace and output that own them. */
function collect(node: Node, context: Located | undefined, into: { node: Node; workspace: Node; output: string }[]): void {
  const next: Located | undefined = node.type === 'workspace'
    ? { workspace: node, output: node.output ?? '' }
    : context
  if ((node.type === 'con' || node.type === 'floating_con') && next !== undefined) {
    const appId = node.app_id ?? node.window_properties?.class ?? null
    if (appId !== null) into.push({ node, workspace: next.workspace, output: next.output })
  }
  for (const child of [...(node.nodes ?? []), ...(node.floating_nodes ?? [])]) collect(child, next, into)
}

/** Sway reports layout coordinates directly, so no inverse transform is needed. */
export class SwayWindows implements WindowLayer {
  readonly name = 'sway'
  constructor(private readonly commands: Commands, private readonly config: Config) {}

  private async json(args: string[], signal: AbortSignal): Promise<unknown> {
    return JSON.parse(await this.commands.run([this.config.swayCommand, ...args], signal))
  }

  async state(signal: AbortSignal): Promise<DesktopState> {
    const outputs = z.array(OutputNode).parse(await this.json(['-t', 'get_outputs', '-r'], signal)).filter(output => output.active)
    const tree = TreeNode.parse(await this.json(['-t', 'get_tree', '-r'], signal))
    const located: { node: Node; workspace: Node; output: string }[] = []
    collect(tree, undefined, located)
    const geometry = new Map(outputs.map(output => [output.name, output]))
    const windows: DesktopState['windows'] = []
    for (const { node, workspace, output } of located) {
      const target = geometry.get(output || workspace.output || '')
      if (!target) continue
      windows.push(windowOnOutput({
        id: node.id, title: node.name, appId: node.app_id ?? node.window_properties?.class ?? null, pid: node.pid ?? null,
        workspaceId: workspace.id, focused: node.focused === true, output: target.rect, rect: node.rect,
      }))
    }
    // Older IPC versions omit current_workspace. The focused client still identifies its workspace.
    const focusedWorkspaces = new Set(located.filter(item => item.node.focused === true).map(item => item.workspace.id))
    const workspaces: DesktopState['workspaces'] = []
    const visit = (node: Node): void => {
      if (node.type === 'workspace') {
        workspaces.push({ id: node.id, idx: node.num ?? 0, name: node.name, output: node.output ?? null,
          is_active: node.focused === true || node.visible === true || focusedWorkspaces.has(node.id)
            || (node.name !== null && geometry.get(node.output ?? '')?.current_workspace === node.name) })
      }
      for (const child of [...(node.nodes ?? []), ...(node.floating_nodes ?? [])]) visit(child)
    }
    visit(tree)
    return {
      windows, workspaces,
      outputs: Object.fromEntries(outputs.map(output => [output.name, { logical: {
        x: output.rect.x, y: output.rect.y, width: output.rect.width, height: output.rect.height,
        scale: output.scale, transform: swayTransform(output.transform),
      } }])),
    }
  }

  async initialize(signal: AbortSignal): Promise<void> {
    z.object({ major: z.number(), minor: z.number() }).parse(await this.json(['-t', 'get_version', '-r'], signal))
  }

  async action(request: WindowRequest, signal: AbortSignal): Promise<void> {
    const criteria = `[con_id=${request.windowId}]`
    const run = (command: string): Promise<string> => this.commands.run([this.config.swayCommand, criteria, command], signal)
    if (request.action === 'focus') return void await run('focus')
    if (request.action === 'float') return void await run('floating enable')
    if (request.action === 'tile') return void await run('floating disable')
    const workspace = (await this.state(signal)).workspaces.find(item => item.id === request.workspaceId)
    if (!workspace?.name) throw new Error('A current workspaceId with a resolvable name is required for move')
    await run(`move container to workspace "${workspace.name}"`)
  }
}
