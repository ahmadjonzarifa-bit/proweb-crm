/**
 * Google Gemini provider (REST generateContent, no SDK). Used when GEMINI_API_KEY is set; takes priority over Claude.
 * Key goes in the x-goog-api-key header (never in the URL). Model: GEMINI_MODEL, default alias `gemini-flash-lite-latest`.
 */
export const GEMINI_MODEL = () => process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
/** Tried in order. Lite goes first: it answers in seconds, while full Flash was often overloaded (503) when measured on 2026-12-15. */
export const geminiModels = () => [...new Set([GEMINI_MODEL(), 'gemini-flash-lite-latest', 'gemini-flash-latest'])];
export const geminiEnabled = () => !!process.env.GEMINI_API_KEY && process.env.AI_DISABLED !== '1';
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export interface GeminiContent { role: 'user' | 'model'; parts: any[] }

export class GeminiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const RETRYABLE = new Set([0, 404, 429, 500, 502, 503, 504]); // 0 = network error or timeout
/** Whole answer must fit well inside the 60 s serverless limit, leaving time for the offline fallback. */
export const TOTAL_BUDGET_MS = 40_000;
const CALL_TIMEOUT_MS = 15_000;

export interface GeminiAttempt { model: string; deadline: number }
/** Runs the whole exchange on one model; if that model is unavailable, restarts it on the next one (our tools are read-only). */
export async function withGeminiFallback<T>(run: (a: GeminiAttempt) => Promise<T>): Promise<T> {
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  let last: unknown;
  for (const model of geminiModels()) {
    if (deadline - Date.now() < 2000) break;
    try { return await run({ model, deadline }); }
    catch (e) {
      if (!(e instanceof GeminiError) || !RETRYABLE.has(e.status)) throw e;
      console.warn(`[gemini] ${model} unavailable (${e.status}): ${e.message.slice(0, 120)}`);
      last = e;
    }
  }
  throw last;
}

/** JSON Schema of our tools → Gemini function parameters (drops keywords Gemini does not accept). */
export function toGeminiSchema(schema: any): any {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const out: any = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'additionalProperties' || k === '$schema') continue;
    out[k] = k === 'properties' ? Object.fromEntries(Object.entries(v as object).map(([p, s]) => [p, toGeminiSchema(s)])) : toGeminiSchema(v);
  }
  return out;
}

export async function geminiGenerate(attempt: GeminiAttempt, params: { system: string; contents: GeminiContent[]; tools?: { name: string; description: string; input_schema: object }[]; maxOutputTokens?: number }) {
  const body: any = {
    systemInstruction: { parts: [{ text: params.system }] },
    contents: params.contents,
    generationConfig: { temperature: 0.2, maxOutputTokens: params.maxOutputTokens ?? 8192 },
  };
  if (params.tools?.length)
    body.tools = [{ functionDeclarations: params.tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.input_schema) })) }];
  const left = attempt.deadline - Date.now();
  if (left <= 0) throw new GeminiError(0, 'time budget exhausted');
  const res = await fetch(`${BASE}/models/${encodeURIComponent(attempt.model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(Math.min(CALL_TIMEOUT_MS, left)),
  }).catch((e: any) => { throw new GeminiError(0, e?.message || 'network error'); });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) throw new GeminiError(res.status, data?.error?.message || `Gemini HTTP ${res.status}`);
  return data;
}

/** First candidate's content (model turn, appended to history unchanged so thought signatures are preserved). */
export const candidateContent = (data: any): GeminiContent | null => data?.candidates?.[0]?.content ?? null;
export const textOfParts = (parts: any[] = []) => parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
/** The chat renders plain text: drop markdown bold/headings, turn list markers into bullets. */
export const plainText = (t: string) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/^(\s*)[*-]\s+/gm, '$1• ');

/** Visible answer text; an empty one (e.g. output limit spent on thinking) counts as a failed attempt. */
export function requireText(data: any): string {
  const text = textOfParts(candidateContent(data)?.parts);
  if (!text) throw new GeminiError(502, `empty answer (${data?.candidates?.[0]?.finishReason || 'no candidate'})`);
  return plainText(text);
}
export const isBlocked = (data: any) => !!data?.promptFeedback?.blockReason || ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(data?.candidates?.[0]?.finishReason);
