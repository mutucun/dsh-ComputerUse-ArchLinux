import type { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-tools'

export async function executeTool(ctx: Context, name: string, args: object, id: string) {
  const batch = await ctx.tools.execute({
    calls: [{ type: 'tool-call', name, id: ToolCallId(id), arguments: JSON.stringify(args) }],
    signal: new AbortController().signal,
  })
  const outcome = batch.results[0]
  if (batch.results.length !== 1 || !outcome || outcome.callId !== id) {
    throw new Error(`Missing or mismatched tool result for ${name}`)
  }
  return outcome.result
}
