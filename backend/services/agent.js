/**
 * Phase 1 Agent Orchestrator.
 * Coordinates prompt construction, chunked full-page reading, local Ollama inference, and response validation.
 */

import crypto from 'node:crypto';
import {
  buildAgentStepMessages,
  buildChunkMessages,
  buildMessages,
  buildSynthesisMessages
} from '../prompts/browser-agent.js';
import {
  MAX_AGENT_ACTIONS,
  MAX_AGENT_RETRIES,
  ValidationError,
  parseAndValidateProposedAction,
  validateAgentStepRequest,
  validateAnalyzeRequest,
  validateAgentResponse
} from './validator.js';

const MIN_DOM_TEXT_WITHOUT_SCREENSHOT = 40;
const CHUNK_SIZE_CHARS = 5500;
const MAX_CHUNKS = 6;

/**
 * Split long webpage text cleanly at paragraph or line boundaries.
 */
export function splitTextIntoChunks(text, chunkSize = CHUNK_SIZE_CHARS, maxChunks = MAX_CHUNKS) {
  const trimmed = (text || '').trim();
  if (!trimmed) return [];
  if (trimmed.length <= chunkSize) return [trimmed];

  const chunks = [];
  let cursor = 0;

  while (cursor < trimmed.length && chunks.length < maxChunks) {
    const remaining = trimmed.length - cursor;
    if (remaining <= chunkSize || chunks.length === maxChunks - 1) {
      chunks.push(trimmed.slice(cursor, cursor + chunkSize).trim());
      break;
    }

    const windowEnd = cursor + chunkSize;
    let splitAt = trimmed.lastIndexOf('\n\n', windowEnd);
    if (splitAt <= cursor + Math.floor(chunkSize * 0.4)) {
      splitAt = trimmed.lastIndexOf('\n', windowEnd);
    }
    if (splitAt <= cursor + Math.floor(chunkSize * 0.4)) {
      splitAt = trimmed.lastIndexOf(' ', windowEnd);
    }
    if (splitAt <= cursor) {
      splitAt = windowEnd;
    }

    const piece = trimmed.slice(cursor, splitAt).trim();
    if (piece) {
      chunks.push(piece);
    }
    cursor = splitAt;
    while (cursor < trimmed.length && (trimmed[cursor] === '\n' || trimmed[cursor] === ' ')) {
      cursor += 1;
    }
  }

  return chunks;
}

export function createBrowserAgent({ ollamaClient }) {
  const tasks = new Map();

  function getOrCreateTask(taskId, instruction) {
    const id = taskId || crypto.randomUUID();
    if (!tasks.has(id)) {
      if (tasks.size > 50) {
        const oldestKey = tasks.keys().next().value;
        tasks.delete(oldestKey);
      }
      tasks.set(id, {
        taskId: id,
        instruction,
        status: 'running',
        cancelled: false,
        stepsUsed: 0,
        retriesUsed: 0,
        createdAt: Date.now()
      });
    }
    return tasks.get(id);
  }

  return {
    /**
     * Cancel an active Phase 2 browser automation task.
     */
    cancelTask(taskId) {
      if (taskId && tasks.has(taskId)) {
        const state = tasks.get(taskId);
        state.cancelled = true;
        state.status = 'cancelled';
        return { taskId, status: 'cancelled' };
      }
      return { taskId: taskId || null, status: 'cancelled' };
    },

    /**
     * Phase 2 THINK + VALIDATE step: inspects observation, calls Ollama for structured JSON action,
     * validates action parameters & safety rules, and tracks execution limits.
     */
    async planAgentStep(rawPayload) {
      const startedAt = Date.now();
      const validated = validateAgentStepRequest(rawPayload);
      const task = getOrCreateTask(validated.taskId, validated.instruction);

      if (task.cancelled) {
        throw new ValidationError('Task was cancelled by the user.', 409, 'TASK_CANCELLED');
      }

      if (validated.stepNumber > MAX_AGENT_ACTIONS) {
        task.status = 'failed';
        throw new ValidationError(`Reached maximum limit of ${MAX_AGENT_ACTIONS} actions.`, 400, 'MAX_ACTIONS_EXCEEDED');
      }

      if (validated.retryCount > MAX_AGENT_RETRIES) {
        task.status = 'failed';
        throw new ValidationError(`Reached maximum limit of ${MAX_AGENT_RETRIES} retries.`, 400, 'MAX_RETRIES_EXCEEDED');
      }

      task.stepsUsed = validated.stepNumber;
      task.retriesUsed = validated.retryCount;

      const messages = buildAgentStepMessages({
        instruction: validated.instruction,
        observation: validated.observation,
        stepHistory: validated.stepHistory,
        lastActionResult: validated.lastActionResult,
        stepNumber: validated.stepNumber,
        maxActions: MAX_AGENT_ACTIONS
      });

      const inference = await ollamaClient.chat({
        model: validated.model,
        messages,
        format: 'json',
        options: {
          temperature: 0.1,
          num_ctx: 4096,
          num_predict: 220
        }
      });

      if (task.cancelled) {
        throw new ValidationError('Task was cancelled by the user.', 409, 'TASK_CANCELLED');
      }

      let proposedAction = parseAndValidateProposedAction(
        inference.content,
        validated.observation
      );

      const actionSignature = (a) => {
        if (!a) return '';
        if (a.action === 'click') return `click:${a.target?.elementId || ''}`;
        if (a.action === 'type') return `type:${a.target?.elementId || ''}:${a.value || ''}`;
        return a.action || '';
      };

      const sig = actionSignature(proposedAction);
      const alreadyDone = validated.stepHistory.some((s) => s.ok && actionSignature(s.action) === sig);
      const scrollStuck =
        proposedAction.action === 'scroll' &&
        ((proposedAction.direction === 'down' && validated.observation.scroll?.atBottom) ||
          (proposedAction.direction === 'up' && validated.observation.scroll?.atTop));

      if (
        (proposedAction.action === 'extract' && alreadyDone) ||
        ((proposedAction.action === 'click' || proposedAction.action === 'type') && alreadyDone) ||
        scrollStuck
      ) {
        proposedAction = {
          action: 'finish',
          message:
            validated.lastActionResult?.extractedData ||
            validated.lastActionResult?.detail ||
            `Completed on ${validated.observation.title}.`,
          reason: 'Prevented repeated action loop and returned current progress.',
          requiresApproval: false
        };
      }

      if (proposedAction.action === 'finish') {
        task.status = 'completed';
      } else if (proposedAction.requiresApproval) {
        task.status = 'awaiting_approval';
      } else {
        task.status = 'running';
      }

      return {
        taskId: task.taskId,
        stepNumber: validated.stepNumber,
        maxActions: MAX_AGENT_ACTIONS,
        retryCount: validated.retryCount,
        maxRetries: MAX_AGENT_RETRIES,
        status: task.status,
        model: inference.model || validated.model,
        proposedAction,
        timings: {
          totalMs: Date.now() - startedAt,
          ollamaMs: inference.totalDurationMs
        }
      };
    },

    /**
     * Analyze a webpage for a user's Phase 1 request (ask, summarize, extract).
     * Automatically chunks long pages so the entire extracted DOM is read within the local context budget.
     */
    async analyzePage(rawPayload) {
      const startedAt = Date.now();
      const validated = validateAnalyzeRequest(rawPayload);
      const { task, question, model, history, page } = validated;

      const hasScreenshot = Boolean(page.screenshot);
      const textLen = page.text.trim().length;
      const hasSelectedText = Boolean(page.metadata?.selectedText);

      if (!hasScreenshot && !hasSelectedText && (page.domStatus === 'insufficient' || textLen < MIN_DOM_TEXT_WITHOUT_SCREENSHOT)) {
        return {
          answer: 'DOM extraction returned very little readable text on this page. Requesting a visible-tab screenshot for local visual analysis.',
          needsScreenshot: true,
          usedScreenshot: false,
          chunksProcessed: 0,
          model,
          timings: {
            totalMs: Date.now() - startedAt,
            ollamaMs: 0
          },
          action: {
            type: 'none',
            allowedInPhase: 1
          }
        };
      }

      const chunks = splitTextIntoChunks(page.text);

      // Fast single-pass path when page fits inside one context window.
      if (chunks.length <= 1) {
        const messages = buildMessages({ task, question, page, history });
        const inference = await ollamaClient.chat({ model, messages });
        const result = validateAgentResponse(inference.content, {
          usedScreenshot: hasScreenshot,
          model: inference.model || model
        });

        return {
          ...result,
          chunksProcessed: chunks.length,
          timings: {
            totalMs: Date.now() - startedAt,
            ollamaMs: inference.totalDurationMs
          },
          evalCount: inference.evalCount
        };
      }

      // Multi-chunk full-page path: scan each section concisely, then synthesize.
      let totalOllamaMs = 0;
      let totalEvalCount = 0;
      const relevantNotes = [];

      for (let i = 0; i < chunks.length; i += 1) {
        const chunkMessages = buildChunkMessages({
          task,
          question,
          page,
          chunkText: chunks[i],
          chunkIndex: i,
          totalChunks: chunks.length
        });

        const chunkRes = await ollamaClient.chat({
          model,
          messages: chunkMessages,
          options: { num_predict: 160 }
        });

        if (typeof chunkRes.totalDurationMs === 'number') {
          totalOllamaMs += chunkRes.totalDurationMs;
        }
        if (typeof chunkRes.evalCount === 'number') {
          totalEvalCount += chunkRes.evalCount;
        }

        const cleanedNote = validateAgentResponse(chunkRes.content, {
          usedScreenshot: false,
          model: chunkRes.model || model
        }).answer;

        const isEmptySignal = /^none\.?$/i.test(cleanedNote.trim());
        if (cleanedNote && (task === 'summarize' || !isEmptySignal)) {
          relevantNotes.push({
            index: i,
            total: chunks.length,
            note: cleanedNote
          });
        }
      }

      if (relevantNotes.length === 0 && !hasScreenshot) {
        return {
          answer: `I read all ${chunks.length} sections of this webpage (${textLen} characters) and found no content matching your request.`,
          needsScreenshot: false,
          usedScreenshot: false,
          chunksProcessed: chunks.length,
          model,
          timings: {
            totalMs: Date.now() - startedAt,
            ollamaMs: totalOllamaMs
          },
          evalCount: totalEvalCount,
          action: {
            type: 'none',
            allowedInPhase: 1
          }
        };
      }

      const synthesisMessages = buildSynthesisMessages({
        task,
        question,
        page,
        chunkNotes: relevantNotes,
        history
      });

      const finalInference = await ollamaClient.chat({
        model,
        messages: synthesisMessages
      });

      if (typeof finalInference.totalDurationMs === 'number') {
        totalOllamaMs += finalInference.totalDurationMs;
      }
      if (typeof finalInference.evalCount === 'number') {
        totalEvalCount += finalInference.evalCount;
      }

      const result = validateAgentResponse(finalInference.content, {
        usedScreenshot: hasScreenshot,
        model: finalInference.model || model
      });

      return {
        ...result,
        chunksProcessed: chunks.length,
        timings: {
          totalMs: Date.now() - startedAt,
          ollamaMs: totalOllamaMs
        },
        evalCount: totalEvalCount
      };
    }
  };
}
