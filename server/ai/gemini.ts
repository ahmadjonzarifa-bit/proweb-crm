/**
 * Google Gemini provider (REST generateContent, no SDK). Used when GEMINI_API_KEY is set; takes priority over Claude.
 * Key goes in the x-goog-api-key header (never in the URL). Model: GEMINI_MODEL, default alias `gemini-flash-latest`.
 */
export const GEMINI_MODEL = () => process.env.GEMINI_MODEL || 'gemini-flash-latest';
export const geminiEnabled = () => !!process.env.GEMINI_API_KEY && process.env.AI_DISABLED !== '1';
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

export interface GeminiContent { role: 'user' | 'model'; parts: any[] }

export class GeminiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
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

export async function geminiGenerate(params: { system: string; contents: GeminiContent[]; tools?: { name: string; description: string; input_schema: object }[]; maxOutputTokens?: number }) {
  const body: any = {
    systemInstruction: { parts: [{ text: params.system }] },
    contents: params.contents,
    generationConfig: { temperature: 0.2, maxOutputTokens: params.maxOutputTokens ?? 2048 },
  };
  if (params.tools?.length)
    body.tools = [{ functionDeclarations: params.tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.input_schema) })) }];
  const res = await fetch(`${BASE}/models/${encodeURIComponent(GEMINI_MODEL())}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) throw new GeminiError(res.status, data?.error?.message || `Gemini HTTP ${res.status}`);
  return data;
}

/** First candidate's content (model turn, appended to history unchanged so thought signatures are preserved). */
export const candidateContent = (data: any): GeminiContent | null => data?.candidates?.[0]?.content ?? null;
export const textOfParts = (parts: any[] = []) => parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
export const isBlocked = (data: any) => !!data?.promptFeedback?.blockReason || ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(data?.candidates?.[0]?.finishReason);
