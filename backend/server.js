/**
 * Native Node.js HTTP server for Local Browser AI (Phase 1).
 * Binds strictly to 127.0.0.1 and exposes /health and /api/analyze.
 * Zero external frameworks.
 */

import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { createOllamaClient, OllamaError } from './services/ollama.js';
import { createBrowserAgent } from './services/agent.js';
import { createTabContextManager } from './services/tab-context.js';
import { createMultiTabAgent } from './services/multi-tab-agent.js';
import { createAgentOrchestrator } from './services/agent-orchestrator.js';
import { DEFAULT_MODEL, MAX_BODY_BYTES, ValidationError } from './services/validator.js';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = Number(process.env.PORT || 8787);

/**
 * Allow only local origins and Chrome extension origins.
 */
function isAllowedOrigin(origin) {
  if (!origin) {
    return true;
  }
  if (origin.startsWith('chrome-extension://')) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    );
  } catch {
    return false;
  }
}

/**
 * Guard against DNS rebinding by ensuring the Host header targets localhost/127.0.0.1.
 */
function isLocalHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') {
    return false;
  }
  const hostname = hostHeader.split(':')[0].toLowerCase();
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

function setSecurityAndCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

/**
 * Read and parse a JSON request body with strict byte-size enforcement.
 */
async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const contentType = req.headers['content-type'] || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new ValidationError('Content-Type must be application/json.', 415, 'UNSUPPORTED_MEDIA_TYPE');
  }

  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      throw new ValidationError(`Request body exceeds ${maxBytes} bytes limit.`, 413, 'PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) {
    throw new ValidationError('Request body cannot be empty.', 400, 'EMPTY_BODY');
  }

  try {
    return JSON.parse(raw);
  } catch {
    throw new ValidationError('Malformed JSON in request body.', 400, 'INVALID_JSON');
  }
}

/**
 * Create the native Node.js HTTP server with injected or default services.
 */
export function createAppServer({
  ollamaClient = createOllamaClient(),
  defaultModel = process.env.OLLAMA_MODEL || DEFAULT_MODEL
} = {}) {
  const agent = createBrowserAgent({ ollamaClient });
  const tabContextManager = createTabContextManager();
  const multiTabAgent = createMultiTabAgent({ ollamaClient, tabContextManager });
  const orchestrator = createAgentOrchestrator({ ollamaClient, multiTabAgent, tabContextManager });

  return http.createServer(async (req, res) => {
    setSecurityAndCorsHeaders(req, res);

    if (!isLocalHostHeader(req.headers.host)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: 'FORBIDDEN_HOST', message: 'Only localhost Host headers are accepted.' }
      });
      return;
    }

    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin)) {
      sendJson(res, 403, {
        ok: false,
        error: { code: 'FORBIDDEN_ORIGIN', message: 'Origin is not permitted by local privacy policy.' }
      });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    let pathname = '/';
    let searchParams = new URLSearchParams();
    try {
      const parsedUrl = new URL(req.url || '/', `http://${req.headers.host}`);
      pathname = parsedUrl.pathname;
      searchParams = parsedUrl.searchParams;
    } catch {
      sendJson(res, 400, {
        ok: false,
        error: { code: 'INVALID_URL', message: 'Invalid request URL.' }
      });
      return;
    }

    try {
      if (pathname === '/') {
        if (req.method !== 'GET') {
          sendJson(res, 405, {
            ok: false,
            error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for /.' }
          });
          return;
        }

        sendJson(res, 200, {
          ok: true,
          service: 'local-browser-ai-backend',
          phase: 4,
          message: 'Local Browser AI backend is running (Phases 1-4).'
        });
        return;
      }

      if (pathname === '/health') {
        if (req.method !== 'GET') {
          sendJson(res, 405, {
            ok: false,
            error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for /health.' }
          });
          return;
        }

        const ollama = await ollamaClient.checkHealth(defaultModel);
        sendJson(res, 200, {
          ok: true,
          service: 'local-browser-ai-backend',
          phase: 4,
          privacy: {
            localOnly: true,
            bindHost: DEFAULT_HOST,
            externalRequests: false
          },
          ollama
        });
        return;
      }

      if (pathname === '/api/analyze' || pathname === '/api/chat') {
        if (req.method !== 'POST') {
          sendJson(res, 405, {
            ok: false,
            error: { code: 'METHOD_NOT_ALLOWED', message: `Use POST for ${pathname}.` }
          });
          return;
        }

        const body = await readJsonBody(req);
        if (!body.model) {
          body.model = defaultModel;
        }
        const data = await agent.analyzePage(body);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (pathname === '/api/agent/step') {
        if (req.method !== 'POST') {
          sendJson(res, 405, {
            ok: false,
            error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/agent/step.' }
          });
          return;
        }

        const body = await readJsonBody(req);
        if (!body.model) {
          body.model = defaultModel;
        }
        const data = await agent.planAgentStep(body);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (pathname === '/api/agent/cancel') {
        if (req.method !== 'POST') {
          sendJson(res, 405, {
            ok: false,
            error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/agent/cancel.' }
          });
          return;
        }

        const body = await readJsonBody(req);
        const data = agent.cancelTask(body?.taskId);
        sendJson(res, 200, { ok: true, data });
        return;
      }

      if (pathname === '/api/tabs/context') {
        if (req.method === 'GET') {
          sendJson(res, 200, { ok: true, ...tabContextManager.getSnapshot() });
          return;
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req);
          const tabId = Number(body?.tabId);
          if (!Number.isInteger(tabId) || tabId < 0) {
            throw new ValidationError('tabId must be a valid integer.');
          }
          if (body.action === 'remove') {
            tabContextManager.removeTab(tabId);
          } else if (body.action === 'mark_stale') {
            tabContextManager.markTabStale(tabId, typeof body.url === 'string' ? body.url : '');
          } else {
            throw new ValidationError('action must be "remove" or "mark_stale".');
          }
          sendJson(res, 200, { ok: true, ...tabContextManager.getSnapshot() });
          return;
        }
        sendJson(res, 405, {
          ok: false,
          error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET or POST for /api/tabs/context.' }
        });
        return;
      }

      if (pathname === '/api/multi-tab/analyze') {
        if (req.method !== 'POST') {
          sendJson(res, 405, {
            ok: false,
            error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/multi-tab/analyze.' }
          });
          return;
        }

        const body = await readJsonBody(req);
        if (!body.model) {
          body.model = defaultModel;
        }
        const abortController = new AbortController();
        req.on('close', () => {
          if (!res.writableEnded) {
            abortController.abort();
          }
        });

        const result = await multiTabAgent.analyzeMultiTab(body, { signal: abortController.signal });
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      // --- Phase 4: Autonomous Browser Agent Endpoints ---

      if (pathname === '/api/agent/start') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/agent/start.' } });
          return;
        }
        const body = await readJsonBody(req);
        if (!body.model) body.model = defaultModel;
        const data = await orchestrator.startTask(body);
        sendJson(res, 200, { ok: true, ...data });
        return;
      }

      if (pathname === '/api/agent/pause') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/agent/pause.' } });
          return;
        }
        const body = await readJsonBody(req);
        const task = orchestrator.pauseTask(body?.taskId);
        sendJson(res, 200, { ok: true, task });
        return;
      }

      if (pathname === '/api/agent/resume') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/agent/resume.' } });
          return;
        }
        const body = await readJsonBody(req);
        const task = orchestrator.resumeTask(body?.taskId);
        sendJson(res, 200, { ok: true, task });
        return;
      }

      if (pathname === '/api/agent/stop') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/agent/stop.' } });
          return;
        }
        const body = await readJsonBody(req);
        const task = orchestrator.stopTask(body?.taskId);
        sendJson(res, 200, { ok: true, task });
        return;
      }

      if (pathname === '/api/agent/status') {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for /api/agent/status.' } });
          return;
        }
        const taskId = searchParams.get('taskId') || undefined;
        const task = orchestrator.getStatus(taskId);
        sendJson(res, 200, { ok: true, task });
        return;
      }

      if (pathname === '/api/agent/plan') {
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for /api/agent/plan.' } });
          return;
        }
        const taskId = searchParams.get('taskId') || undefined;
        const plan = orchestrator.getPlan(taskId);
        sendJson(res, 200, { ok: true, plan });
        return;
      }

      if (pathname === '/api/agent/approval') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/agent/approval.' } });
          return;
        }
        const body = await readJsonBody(req);
        const result = orchestrator.resolveApproval(body);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      if (pathname === '/api/agent/orchestrate') {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for /api/agent/orchestrate.' } });
          return;
        }
        const body = await readJsonBody(req);
        if (!body.model) body.model = defaultModel;
        const result = await orchestrator.orchestrateStep(body);
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      sendJson(res, 404, {
        ok: false,
        error: { code: 'NOT_FOUND', message: `Route ${pathname} not found.` }
      });
    } catch (err) {
      if (err instanceof ValidationError) {
        sendJson(res, err.statusCode, {
          ok: false,
          error: { code: err.code, message: err.message }
        });
        return;
      }

      if (err instanceof OllamaError) {
        sendJson(res, err.statusCode, {
          ok: false,
          error: { code: err.code, message: err.message }
        });
        return;
      }

      console.error('[local-browser-ai-backend] Unexpected error:', err);
      sendJson(res, 500, {
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: 'Unexpected internal server error.' }
      });
    }
  });
}

// Start listening only when executed directly (allows clean unit/integration testing).
const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  const server = createAppServer();

  server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
    console.log(`[Local Browser AI] Phase 1 backend listening at http://${DEFAULT_HOST}:${DEFAULT_PORT}`);
    console.log(`[Local Browser AI] Privacy mode: localhost-only, local Ollama inference (${DEFAULT_MODEL})`);
  });

  const shutdown = (signal) => {
    console.log(`\n[Local Browser AI] Received ${signal}, shutting down...`);
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
