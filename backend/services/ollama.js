/**
 * Local Ollama HTTP client using Node.js native Fetch API.
 * Strictly enforces loopback-only endpoints so data never leaves localhost.
 */

import { DEFAULT_MODEL } from './validator.js';

const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const DEFAULT_NUM_CTX = Number(process.env.OLLAMA_NUM_CTX || 2048);
const DEFAULT_NUM_PREDICT = Number(process.env.OLLAMA_NUM_PREDICT || 384);
const DEFAULT_KEEP_ALIVE = process.env.OLLAMA_KEEP_ALIVE || '30m';

export class OllamaError extends Error {
  constructor(message, statusCode = 502, code = 'OLLAMA_ERROR') {
    super(message);
    this.name = 'OllamaError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Validate that the configured Ollama URL points strictly to localhost.
 */
export function resolveLocalOllamaUrl(rawUrl = process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434') {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new OllamaError('Invalid OLLAMA_BASE_URL configuration.', 500, 'INVALID_OLLAMA_URL');
  }

  if (parsed.protocol !== 'http:') {
    throw new OllamaError('OLLAMA_BASE_URL must use http:// on localhost.', 500, 'INVALID_OLLAMA_PROTOCOL');
  }

  if (!ALLOWED_LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new OllamaError(
      `Refusing non-local Ollama host "${parsed.hostname}". Only localhost inference is permitted.`,
      500,
      'NON_LOCAL_OLLAMA_FORBIDDEN'
    );
  }

  return parsed.origin;
}

/**
 * Create an Ollama client bound to localhost.
 */
export function createOllamaClient({
  baseUrl = resolveLocalOllamaUrl(),
  fetchImpl = globalThis.fetch,
  healthTimeoutMs = 4000,
  chatTimeoutMs = 120000
} = {}) {
  const origin = resolveLocalOllamaUrl(baseUrl);

  async function requestJson(path, { method = 'GET', body, timeoutMs, signal }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const response = await fetchImpl(`${origin}${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });

      const rawText = await response.text();
      let parsed = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = { rawText };
        }
      }

      if (!response.ok) {
        const detail = parsed?.error || parsed?.message || `HTTP ${response.status}`;
        throw new OllamaError(`Ollama API error: ${detail}`, response.status >= 500 ? 502 : 400, 'OLLAMA_HTTP_ERROR');
      }

      return parsed;
    } catch (err) {
      if (err instanceof OllamaError) {
        throw err;
      }
      if (err?.name === 'AbortError') {
        if (signal?.aborted) {
          throw new OllamaError('Ollama request cancelled by user.', 499, 'TASK_CANCELLED');
        }
        throw new OllamaError(`Ollama request timed out after ${Math.round(timeoutMs / 1000)}s.`, 504, 'OLLAMA_TIMEOUT');
      }
      throw new OllamaError(
        `Cannot reach local Ollama at ${origin}. Make sure Ollama is running locally.`,
        503,
        'OLLAMA_UNREACHABLE'
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  return {
    origin,

    /**
     * Check whether local Ollama is reachable and whether the target model is installed.
     */
    async checkHealth(preferredModel = DEFAULT_MODEL) {
      try {
        const data = await requestJson('/api/tags', { method: 'GET', timeoutMs: healthTimeoutMs });
        const models = Array.isArray(data?.models) ? data.models.map((m) => m.name).filter(Boolean) : [];
        const modelAvailable = models.some(
          (name) => name === preferredModel || name === `${preferredModel}:latest`
        );

        return {
          reachable: true,
          origin,
          preferredModel,
          modelAvailable,
          models
        };
      } catch (err) {
        return {
          reachable: false,
          origin,
          preferredModel,
          modelAvailable: false,
          models: [],
          error: err.message
        };
      }
    },

    /**
     * Send a non-streaming chat completion request to local Ollama (/api/chat).
     */
    async chat({ model = DEFAULT_MODEL, messages, format, signal, options = {} }) {
      const payload = {
        model,
        messages,
        stream: false,
        think: false,
        keep_alive: DEFAULT_KEEP_ALIVE,
        ...(format ? { format } : {}),
        options: {
          temperature: 0.2,
          num_ctx: DEFAULT_NUM_CTX,
          num_predict: DEFAULT_NUM_PREDICT,
          ...options
        }
      };

      try {
        const data = await requestJson('/api/chat', {
          method: 'POST',
          body: payload,
          timeoutMs: chatTimeoutMs,
          signal
        });

        return {
          content: data?.message?.content ?? '',
          model: data?.model || model,
          totalDurationMs: typeof data?.total_duration === 'number'
            ? Math.round(data.total_duration / 1e6)
            : null,
          evalCount: typeof data?.eval_count === 'number' ? data.eval_count : null
        };
      } catch (err) {
        // If an alternative local model rejects the top-level `think` flag, retry once without it.
        if (
          err instanceof OllamaError &&
          err.statusCode === 400 &&
          /think/i.test(err.message)
        ) {
          const fallbackPayload = { ...payload };
          delete fallbackPayload.think;
          const data = await requestJson('/api/chat', {
            method: 'POST',
            body: fallbackPayload,
            timeoutMs: chatTimeoutMs
          });
          return {
            content: data?.message?.content ?? '',
            model: data?.model || model,
            totalDurationMs: typeof data?.total_duration === 'number'
              ? Math.round(data.total_duration / 1e6)
              : null,
            evalCount: typeof data?.eval_count === 'number' ? data.eval_count : null
          };
        }
        throw err;
      }
    }
  };
}
