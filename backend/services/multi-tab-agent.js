/**
 * Phase 3 Multi-Tab Agent Orchestrator.
 * Coordinates validation, context budgeting, source attribution,
 * and single-request local Ollama cross-tab analysis.
 */

import { buildMultiTabMessages } from '../prompts/multi-tab-agent.js';
import { prepareContextForLlm } from './context-manager.js';
import { validateAgentResponse, validateMultiTabAnalyzeRequest, ValidationError } from './validator.js';

export function createMultiTabAgent({ ollamaClient, tabContextManager }) {
  return {
    /**
     * Analyze 1..5 user-selected browser tabs together using local Ollama.
     */
    async analyzeMultiTab(rawPayload, { signal } = {}) {
      const startedAt = Date.now();
      const validated = validateMultiTabAnalyzeRequest(rawPayload);

      if (signal?.aborted) {
        throw new ValidationError('Multi-tab research task was cancelled.', 499, 'TASK_CANCELLED');
      }

      const storedEntries = tabContextManager.setResearchContext(
        validated.sources,
        validated.task
      );

      const { preparedSources, anyTruncated } = prepareContextForLlm(storedEntries);
      const messages = buildMultiTabMessages({
        task: validated.task,
        sources: preparedSources,
        anyTruncated
      });

      const inference = await ollamaClient.chat({
        model: validated.model,
        messages,
        signal,
        options: {
          temperature: 0.2,
          num_ctx: 4096,
          num_predict: 650
        }
      });

      const cleaned = validateAgentResponse(inference.content, {
        usedScreenshot: false,
        model: inference.model || validated.model
      });

      return {
        success: true,
        analysis: cleaned.answer,
        model: cleaned.model,
        truncated: anyTruncated,
        sources: preparedSources.map((src) => ({
          tabId: src.tabId,
          title: src.title,
          url: src.url,
          domain: src.domain,
          extractedAt: src.extractedAt,
          truncated: src.truncated,
          stale: src.stale
        })),
        timings: {
          totalMs: Date.now() - startedAt,
          ollamaMs: inference.totalDurationMs
        },
        evalCount: inference.evalCount
      };
    }
  };
}
