import Anthropic from '@anthropic-ai/sdk';

export const AI_MODEL = () => process.env.AI_MODEL || 'claude-opus-5-5';
export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY && process.env.AI_DISABLED !== '1';

let client: Anthropic | null = null;
/** Test hook: inject a fake client (tests/claude-loop.test.ts). */
export function setClientForTests(c: unknown) { client = c as Anthropic | null; }
export function getClient(): Anthropic {
  if (!client) client = new Anthropic({ timeout: 60_000, maxRetries: 1 });
  return client;
}

/**
 * One Messages API call. Adaptive thinking + low effort (chat-style latency),
 * server-side refusal fallback enabled (Opus 5.5 default per Anthropic guidance).
 */
export async function createMessage(params: { system: string; messages: any[]; tools?: any[]; max_tokens?: number }) {
  const body: any = {
    model: AI_MODEL(),
    max_tokens: params.max_tokens ?? 4096,
    system: params.system,
    messages: params.messages,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'low' },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  };
  if (params.tools?.length) body.tools = params.tools;
  return ((await getClient()).beta.messages.create(body)) as any;
}

export const textOf = (content: any[]) =>
  content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
