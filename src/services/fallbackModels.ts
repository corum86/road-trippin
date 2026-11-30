// Free models outside Google, asked when Gemini can't answer (its quota is
// used up, it is overloaded, or its answer can't be used). Groq is asked
// first, then OpenRouter; both take the OpenAI chat-completions format and
// accept calls from the browser. A provider is used only when its key is in
// .env (GROQ_API_KEY, OPENROUTER_API_KEY; vite.config.ts lets the browser see
// them). Like the Gemini key, they end up in the browser bundle.
//
// Free limits, as the providers state them: Groq about 30 requests a minute,
// 1,000 a day and 8,000 tokens a minute per model; OpenRouter 20 requests a
// minute and 50 a day across all its free models (1,000 a day once 10 dollars
// of credit were ever bought).

type Provider = 'groq' | 'openrouter';

interface Candidate {
  provider: Provider;
  model: string;
  /** settings this model needs on top of the shared ones */
  extra?: Record<string, unknown>;
}

const ENDPOINTS: Record<Provider, string> = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
};

// Tried in this order. The Groq models reason before they answer: kept short,
// and left out of the reply, since only the answer is wanted. Their token
// limit counts what may be written too, so that is capped well under it.
const CANDIDATES: readonly Candidate[] = [
  {
    provider: 'groq',
    model: 'openai/gpt-oss-120b',
    extra: { reasoning_effort: 'low', include_reasoning: false, max_completion_tokens: 3000 },
  },
  // Groq states a limit of 1,000 output tokens a minute for this one and at
  // times refuses a request that may write 3,000 (HTTP 429, at once), at
  // times not (2026-11-16). With a cap of 1,000 its answer is cut off, in
  // either language, so it keeps 3,000 and is passed over when refused.
  {
    provider: 'groq',
    model: 'qwen/qwen3.8-27b',
    extra: { reasoning_effort: 'none', include_reasoning: false, max_completion_tokens: 3000 },
  },
  { provider: 'openrouter', model: 'google/gemma-4-31b-it:free', extra: { max_tokens: 8192 } },
  // Reasons at length: at its default effort the Greek answer spent all of
  // 8,192 tokens and wrote no JSON (2026-11-16); at "low" it took 50-70 s and
  // up to 7,800 tokens.
  {
    provider: 'openrouter',
    model: 'nvidia/nemotron-3.5-super-vl:free',
    extra: { max_tokens: 16384, reasoning: { effort: 'low', exclude: true } },
  },
];

// Free models can be slow to start: a minute and a half before giving up on one.
const REQUEST_TIMEOUT_MS = 90_000;
// After a refused key, or no credit left, the provider is left alone for a
// while; after "too many requests", only that model, for a minute.
const PROVIDER_PAUSE_MS = 10 * 60_000;
const MODEL_PAUSE_MS = 60_000;
const pausedUntil = new Map<string, number>();

function keyOf(provider: Provider): string | undefined {
  return provider === 'groq' ? import.meta.env.GROQ_API_KEY : import.meta.env.OPENROUTER_API_KEY;
}

/** Whether any provider here has a key. */
export function hasFallbackModels(): boolean {
  return CANDIDATES.some((candidate) => !!keyOf(candidate.provider));
}

function isPaused(name: string): boolean {
  return Date.now() < (pausedUntil.get(name) ?? 0);
}

/** The answer's text, without reasoning a model wrote into it. */
function answerText(body: unknown): string {
  const content = (body as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content;
  return typeof content === 'string' ? content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() : '';
}

export interface FallbackAnswer {
  text: string;
  provider: Provider;
  model: string;
}

/**
 * The first answer `accept` takes, from the models above in order, or
 * undefined when none gave one (or no provider has a key). Never throws.
 */
export async function askFallbackModels(
  prompt: string,
  accept: (text: string) => boolean,
  logContext: string,
): Promise<FallbackAnswer | undefined> {
  for (const { provider, model, extra } of CANDIDATES) {
    const apiKey = keyOf(provider);
    if (!apiKey || isPaused(provider) || isPaused(`${provider}/${model}`)) continue;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const started = Date.now();
    try {
      const res = await fetch(ENDPOINTS[provider], {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.2,
          ...extra,
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const detail = (await res.text().catch(() => '')).slice(0, 300);
        console.warn(`[ai] ${logContext}: ${provider} ${model} refused, HTTP ${res.status}: ${detail}`);
        if (res.status === 401 || res.status === 402 || res.status === 403) {
          pausedUntil.set(provider, Date.now() + PROVIDER_PAUSE_MS);
        } else if (res.status === 429) {
          pausedUntil.set(`${provider}/${model}`, Date.now() + MODEL_PAUSE_MS);
        }
        continue;
      }
      const text = answerText(await res.json().catch(() => null));
      if (text && accept(text)) {
        console.info(`[ai] ${logContext}: answered by ${provider} ${model} in ${Date.now() - started} ms`);
        return { text, provider, model };
      }
      console.warn(`[ai] ${logContext}: ${provider} ${model} gave no usable answer`);
    } catch (err) {
      console.warn(`[ai] ${logContext}: ${provider} ${model} failed:`, err);
    } finally {
      clearTimeout(timeout);
    }
  }
  return undefined;
}
