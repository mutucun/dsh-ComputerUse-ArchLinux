/** Wayland desktop: grim capture, wlr virtual pointer and a virtual keyboard via wtype. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { Commands } from '../commands.ts'
import type { Config } from '../config.ts'
import type { Helper } from '../helper.ts'
import type { Desktop, PointerEvent } from '../desktop.ts'
import type { DesktopState, Frame } from '../state.ts'
import type { WindowLayer, WindowRequest } from '../windows.ts'

const Probe = z.object({
  protocols: z.record(z.string(), z.number().int()),
  outputs: z.array(z.string()),
  accessibility: z.boolean(),
})
const REQUIRED = [
  ['zwlr_virtual_pointer_manager_v1', 2],
  ['zwp_virtual_keyboard_manager_v1', 1],
  ['zwlr_screencopy_manager_v1', 1],
] as const

/** Capture and input need the wlroots protocols; the window layer supplies inventory. */
export class WaylandDesktop implements Desktop {
  readonly name: string
  constructor(
    private readonly commands: Commands,
    private readonly config: Config,
    private readonly helper: Helper,
    private readonly windows: WindowLayer,
  ) {
    this.name = windows.name
  }

  async initialize(signal: AbortSignal): Promise<unknown> {
    const capabilities = Probe.parse(await this.helper({ operation: 'probe', accessibility: this.config.accessibility }, signal))
    for (const [protocol, minimum] of REQUIRED) {
      if ((capabilities.protocols[protocol] ?? 0) < minimum) {
        throw new Error(`${this.name} lacks ${protocol} v${minimum}; screenshots or pointer input would be unsupported`)
      }
    }
    await this.windows.initialize(signal)
    return capabilities
  }

  state(signal: AbortSignal): Promise<DesktopState> {
    return this.windows.state(signal)
  }

  windowAction(request: WindowRequest, signal: AbortSignal): Promise<void> {
    return this.windows.action(request, signal)
  }

  async capture(frame: Frame, signal: AbortSignal): Promise<Buffer> {
    const root = await mkdtemp(join(tmpdir(), 'dsh-niri-capture-'))
    try {
      const path = join(root, 'window.png')
      await this.helper({ operation: 'check' }, signal)
      const extent = frame.area === 'output' ? ['-o', frame.output]
        : ['-g', `${frame.outputX + frame.x},${frame.outputY + frame.y} ${frame.width}x${frame.height}`]
      await this.commands.run([this.config.grimCommand, '-s', '1', ...extent, path], signal)
      return await readFile(path)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  async pointer(event: PointerEvent, frame: Frame, signal: AbortSignal): Promise<void> {
    await this.helper({
      operation: 'pointer', kind: event.kind, button: event.button, axis: event.axis, amount: event.amount,
      x: event.point.x, y: event.point.y, ...(event.target ? { toX: event.target.x, toY: event.target.y } : {}),
      output: frame.output, transform: frame.transform, width: frame.outputWidth, height: frame.outputHeight,
    }, signal)
  }

  async type(text: string, signal: AbortSignal): Promise<void> {
    // The compositor applies a new virtual keyboard's keymap asynchronously; without this
    // pause the first key event is routinely dropped (measured 3/5 on sway 1.12).
    await this.commands.run([this.config.wtypeCommand, '-s', String(this.config.keyboardSettleMs), '-'], signal, text)
  }

  tree(request: object, signal: AbortSignal): Promise<unknown> {
    return this.helper(request, signal)
  }

  activate(request: object, signal: AbortSignal): Promise<unknown> {
    return this.helper(request, signal)
  }

  async key(key: string, modifiers: string[], signal: AbortSignal): Promise<void> {
    await this.commands.run([this.config.wtypeCommand, '-s', String(this.config.keyboardSettleMs),
      ...modifiers.flatMap(modifier => ['-M', modifier]), '-k', key,
      ...[...modifiers].reverse().flatMap(modifier => ['-m', modifier])], signal)
  }
}
