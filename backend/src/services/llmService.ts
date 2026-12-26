import { env } from '../config/env';

/**
 * LLM wrapper over OpenAI's chat completions endpoint.
 *
 * Plain `fetch` (Node 22 global), no SDK. Each call is a single-shot inference:
 * one system prompt, one user prompt, one text (or JSON) answer back.
 */

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Model map. Digest = the weekly narrative (quality tier). Recap = per-feed
 * blurbs and classification (cheap tier). Both overridable via env.
 */
export const LlmModel = {
  Digest: env.LLM_DIGEST_MODEL,
  Recap: env.LLM_RECAP_MODEL,
} as const;

export type LlmModelId = string;

export interface LlmCallOptions {
  model: LlmModelId;
  systemPrompt: string;
  prompt: string;
  timeoutMs?: number;
  /** Ask the API for a JSON object. Set automatically by callLlmJson. */
  json?: boolean;
}

export class LlmError extends Error {
  constructor(message: string, public readonly detail?: string) {
    super(message);
    this.name = 'LlmError';
  }
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: { content?: string | null };
    finish_reason?: string;
  }>;
  error?: { message?: string; type?: string };
}

/**
 * Run a single-shot completion. Returns the model's text output.
 */
export async function callLlm(options: LlmCallOptions): Promise<string> {
  // Imported here because settingsService reads the database and this module is loaded early.
  const { getSetting, SETTINGS } = await import('./settingsService');
  const apiKey = await getSetting(SETTINGS.OPENAI_API_KEY);
  if (!apiKey) {
    throw new LlmError('No OpenAI key is set. Add one in Admin, Integrations, or set OPENAI_API_KEY.');
  }

  let systemPrompt = options.systemPrompt;
  if (options.json && !/json/i.test(systemPrompt) && !/json/i.test(options.prompt)) {
    // OpenAI's JSON mode refuses requests unless the word "JSON" appears somewhere.
    systemPrompt += ' Respond with a JSON object.';
  }

  const body: Record<string, unknown> = {
    model: options.model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: options.prompt },
    ],
  };
  // gpt-5 / o-series reasoning models reject non-default temperature.
  if (!/^(gpt-5|o\d)/.test(options.model)) {
    body.temperature = 0.3;
  }
  if (options.json) {
    body.response_format = { type: 'json_object' };
  }

  let response: Response;
  try {
    response = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new LlmError(`OpenAI request failed: ${message}`);
  }

  const rawText = await response.text();
  let parsed: ChatCompletionResponse;
  try {
    parsed = JSON.parse(rawText) as ChatCompletionResponse;
  } catch {
    throw new LlmError(`OpenAI returned non-JSON (HTTP ${response.status})`, rawText.slice(0, 500));
  }

  if (!response.ok) {
    const message = parsed.error?.message || `HTTP ${response.status}`;
    throw new LlmError(`OpenAI error: ${message}`, rawText.slice(0, 500));
  }

  const choice = parsed.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content !== 'string' || content.length === 0) {
    throw new LlmError('OpenAI returned an empty completion', rawText.slice(0, 500));
  }
  if (choice?.finish_reason === 'length') {
    throw new LlmError('OpenAI completion was cut off (finish_reason=length)', content.slice(0, 500));
  }
  return content;
}

/**
 * Ask for a JSON response and parse it. Uses JSON mode, but still tolerates
 * fences or a prose preamble in case a model ignores it.
 * Throws if parsing fails; the caller should retry or fall back.
 */
export async function callLlmJson<T = unknown>(options: LlmCallOptions): Promise<T> {
  const text = await callLlm({ ...options, json: true });
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const firstBrace = cleaned.search(/[\[{]/);
  const candidate = firstBrace >= 0 ? cleaned.slice(firstBrace) : cleaned;
  try {
    return JSON.parse(candidate) as T;
  } catch (err) {
    throw new LlmError(`Failed to parse LLM JSON: ${(err as Error).message}`, candidate.slice(0, 500));
  }
}

/**
 * True when the key is set and the cheap model answers a trivial prompt.
 */
export async function checkLlmAvailable(): Promise<boolean> {
  if (!env.OPENAI_API_KEY) return false;
  try {
    const out = await callLlm({
      model: LlmModel.Recap,
      systemPrompt: 'Output exactly what is asked, nothing more.',
      prompt: 'Output the single word: ok',
      timeoutMs: 30_000,
    });
    return out.trim().toLowerCase().startsWith('ok');
  } catch {
    return false;
  }
}

/**
 * Cheap check for status pages. Reads the saved setting; does not call OpenAI.
 */
export async function isLlmConfigured(): Promise<boolean> {
  const { isLlmConfigured: configured } = await import('./settingsService');
  return configured();
}
