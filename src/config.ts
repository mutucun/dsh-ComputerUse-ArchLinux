/** Deployment settings and live operator controls. */
import type { Volatile } from '@deepseek-ai/cordis'
import s from '@deepseek-ai/schemastery'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'

/** Paths select one local compositor; input is opt-in. */
export interface Config {
  readOnly: Volatile<boolean>
  desktop: 'auto' | 'wayland' | 'x11'
  display?: string
  xdotoolCommand: string
  xpropCommand: string
  xrandrCommand: string
  importCommand: string
  compositor: 'auto' | 'niri' | 'sway' | 'hyprland' | 'generic' | 'portal'
  portalTimeoutMs: number
  portalIdleMs: number
  allowOutputInput: boolean
  niriCommand: string
  swayCommand: string
  hyprctlCommand: string
  grimCommand: string
  wtypeCommand: string
  pythonCommand: string
  autoProvision: boolean
  dataDir?: string
  pipIndexUrl?: string
  provisionTimeoutMs: number
  socketPath?: string
  waylandDisplay?: string
  runtimeDir?: string
  dbusAddress?: string
  accessibility: boolean
  allowedAppIds: string[]
  commandTimeoutMs: number
  terminationGraceMs: number
  maxOutputBytes: number
  maxImageBytes: number
  maxSnapshots: number
  snapshotTtlMs: number
  maxPendingCalls: number
  maxTreeNodes: number
  maxTreeDepth: number
  maxTextLength: number
  keyboardSettleMs: number
}

const duration = (value: number) => s.number().step(1).min(1).max(MAX_TIMER_DELAY_MS).default(value)
const command = (value: string) => s.string().pattern(/\S/u).default(value)
/** Validate paths, resource budgets and Settings UI controls. */
// Explicit annotation keeps declaration output portable when DSH 0.3 pulls a
// second schemastery minor into the profile's pnpm graph.
export const Config: any = s.object({ // eslint-disable-line @typescript-eslint/no-explicit-any
  readOnly: s.boolean().default(true).volatile(),
  desktop: s.union(['auto', 'wayland', 'x11'] as const).default('auto'),
  display: s.string(),
  xdotoolCommand: command('xdotool'),
  xpropCommand: command('xprop'),
  xrandrCommand: command('xrandr'),
  importCommand: command('import'),
  compositor: s.union(['auto', 'niri', 'sway', 'hyprland', 'generic', 'portal'] as const).default('auto'),
  portalTimeoutMs: duration(90_000), portalIdleMs: duration(120_000),
  allowOutputInput: s.boolean().default(false),
  niriCommand: command('niri'),
  swayCommand: command('swaymsg'),
  hyprctlCommand: command('hyprctl'),
  grimCommand: command('grim'),
  wtypeCommand: command('wtype'),
  pythonCommand: command('auto'),
  autoProvision: s.boolean().default(true),
  dataDir: s.string(), pipIndexUrl: s.string(),
  provisionTimeoutMs: duration(180_000),
  socketPath: s.string(), waylandDisplay: s.string(), runtimeDir: s.string(), dbusAddress: s.string(),
  accessibility: s.boolean().default(true),
  allowedAppIds: s.array(String).default([]),
  commandTimeoutMs: duration(15_000), terminationGraceMs: duration(1_000),
  maxOutputBytes: s.number().step(1).min(1024).max(Number.MAX_SAFE_INTEGER).default(1_048_576),
  maxImageBytes: s.number().step(1).min(1024).max(Number.MAX_SAFE_INTEGER).default(16_777_216),
  maxSnapshots: s.number().step(1).min(1).max(256).default(16),
  snapshotTtlMs: duration(30_000),
  maxPendingCalls: s.number().step(1).min(1).max(1024).default(32),
  maxTreeNodes: s.number().step(1).min(1).max(4096).default(256),
  maxTreeDepth: s.number().step(1).min(1).max(32).default(12),
  maxTextLength: s.number().step(1).min(1).max(1_048_576).default(16_384),
  keyboardSettleMs: duration(150),
})
