/** Validated desktop input operations shared by the backend and live sessions. */
import { z } from 'zod'

/** One validated input operation; no raw shell or compositor command is accepted. */
export const Input = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string().min(1) }),
  z.object({ kind: z.literal('key'), key: z.string().regex(/^[A-Za-z0-9_]+$/u).max(64), modifiers: z.array(z.enum(['ctrl', 'alt', 'shift', 'logo', 'altgr'])).max(5).default([]) }),
  ...(['move', 'click', 'drag', 'scroll'] as const).map(kind => z.object({ kind: z.literal(kind), x: z.number().finite(), y: z.number().finite(),
    button: z.enum(['left', 'right', 'middle']).default('left'), toX: z.number().finite().optional(), toY: z.number().finite().optional(),
    axis: z.enum(['vertical', 'horizontal']).default('vertical'), amount: z.number().min(-1000).max(1000).optional() })),
])
