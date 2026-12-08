/**
 * Phase 4 In-Memory Task State Manager (services/task-state.js).
 * Tracks task lifecycle, plans, completed/failed/pending steps,
 * execution limits, and deduplicates step execution.
 */

import crypto from 'node:crypto';
import { ValidationError } from './validator.js';

export const TASK_STATUSES = new Set([
  'planning',
  'running',
  'waiting_for_approval',
  'paused',
  'recovering',
  'completed',
  'failed',
  'cancelled'
]);

export const DEFAULT_MAX_ACTIONS = 20;
export const DEFAULT_MAX_PLAN_STEPS = 10;
export const DEFAULT_MAX_RETRIES = 3;
export const DEFAULT_TASK_TIMEOUT_MS = 5 * 60 * 1000;

export function createTaskStateManager() {
  const tasks = new Map();
  let activeTaskId = null;

  function touch(task) {
    task.updatedAt = new Date().toISOString();
  }

  return {
    /**
     * Create a new autonomous task. Enforces one active task at a time.
     */
    createTask({
      goal,
      maxActions = DEFAULT_MAX_ACTIONS,
      maxRetries = DEFAULT_MAX_RETRIES,
      timeoutMs = DEFAULT_TASK_TIMEOUT_MS
    }) {
      if (activeTaskId) {
        const current = tasks.get(activeTaskId);
        if (current && ['planning', 'running', 'waiting_for_approval', 'paused', 'recovering'].includes(current.status)) {
          throw new ValidationError(
            `Another autonomous task (${current.taskId}) is currently ${current.status}. Stop it before starting a new one.`,
            409,
            'ACTIVE_TASK_EXISTS'
          );
        }
      }

      const taskId = `task_${crypto.randomBytes(4).toString('hex')}`;
      const now = new Date().toISOString();
      const task = {
        taskId,
        goal,
        status: 'planning',
        currentStep: 0,
        totalSteps: 0,
        completedSteps: [],
        failedSteps: [],
        pendingSteps: [],
        plan: null,
        actionLog: [],
        executedKeys: new Set(),
        sources: [],
        approvalRequired: false,
        pendingApproval: null,
        actionsUsed: 0,
        maxActions,
        retriesUsed: 0,
        maxRetries,
        timeoutMs,
        startedAtMs: Date.now(),
        finalReport: '',
        error: '',
        createdAt: now,
        updatedAt: now
      };

      tasks.set(taskId, task);
      activeTaskId = taskId;
      return task;
    },

    getTask(taskId) {
      if (taskId) return tasks.get(taskId) || null;
      return activeTaskId ? tasks.get(activeTaskId) || null : null;
    },

    getActiveTask() {
      return activeTaskId ? tasks.get(activeTaskId) || null : null;
    },

    setPlan(taskId, plan) {
      const task = tasks.get(taskId);
      if (!task) return null;

      task.plan = plan;
      task.totalSteps = plan.steps.length;
      task.pendingSteps = plan.steps.map((s) => ({ ...s, status: 'pending' }));
      task.completedSteps = [];
      task.failedSteps = [];
      task.currentStep = plan.steps.length > 0 ? 1 : 0;
      if (task.pendingSteps[0]) {
        task.pendingSteps[0].status = 'running';
      }
      task.status = 'running';
      touch(task);
      return task;
    },

    replaceRemainingPlan(taskId, newSteps) {
      const task = tasks.get(taskId);
      if (!task) return null;

      const offset = task.completedSteps.length;
      const normalized = newSteps.slice(0, DEFAULT_MAX_PLAN_STEPS - offset).map((s, idx) => ({
        ...s,
        id: offset + idx + 1,
        status: idx === 0 ? 'running' : 'pending'
      }));

      task.pendingSteps = normalized;
      task.totalSteps = offset + normalized.length;
      task.currentStep = normalized.length > 0 ? normalized[0].id : offset;
      if (task.plan) {
        task.plan.steps = [...task.completedSteps, ...normalized];
      }
      touch(task);
      return task;
    },

    setStatus(taskId, status, extra = {}) {
      const task = tasks.get(taskId);
      if (!task || !TASK_STATUSES.has(status)) return null;

      task.status = status;
      if (extra.error !== undefined) task.error = extra.error;
      if (extra.finalReport !== undefined) task.finalReport = extra.finalReport;
      if (['completed', 'failed', 'cancelled'].includes(status) && activeTaskId === taskId) {
        activeTaskId = null;
      }
      touch(task);
      return task;
    },

    setApprovalPending(taskId, approval) {
      const task = tasks.get(taskId);
      if (!task) return null;
      task.approvalRequired = Boolean(approval);
      task.pendingApproval = approval || null;
      if (approval) {
        task.status = 'waiting_for_approval';
      }
      touch(task);
      return task;
    },

    clearApproval(taskId) {
      const task = tasks.get(taskId);
      if (!task) return null;
      task.approvalRequired = false;
      task.pendingApproval = null;
      touch(task);
      return task;
    },

    hasExecutedKey(taskId, key) {
      const task = tasks.get(taskId);
      return Boolean(task && key && task.executedKeys.has(key));
    },

    recordAction(taskId, entry, dedupKey = '') {
      const task = tasks.get(taskId);
      if (!task) return null;
      task.actionsUsed += 1;
      task.actionLog.push({
        actionNumber: task.actionsUsed,
        timestamp: new Date().toISOString(),
        ...entry
      });
      if (dedupKey && entry.ok) {
        task.executedKeys.add(dedupKey);
      }
      if (Array.isArray(entry.sources) && entry.sources.length > 0) {
        const seen = new Set(task.sources.map((s) => `${s.tabId || ''}:${s.url}`));
        for (const src of entry.sources) {
          const k = `${src.tabId || ''}:${src.url}`;
          if (!seen.has(k)) {
            seen.add(k);
            task.sources.push(src);
          }
        }
      }
      touch(task);
      return task;
    },

    completeCurrentPlanStep(taskId, summary = '') {
      const task = tasks.get(taskId);
      if (!task || task.pendingSteps.length === 0) return null;

      const done = task.pendingSteps.shift();
      done.status = 'completed';
      if (summary) done.result = summary;
      task.completedSteps.push(done);

      if (task.pendingSteps.length > 0) {
        task.pendingSteps[0].status = 'running';
        task.currentStep = task.pendingSteps[0].id;
      }
      if (task.plan) {
        task.plan.steps = [...task.completedSteps, ...task.pendingSteps];
      }
      touch(task);
      return task;
    },

    markCurrentStepFailed(taskId, reason = '') {
      const task = tasks.get(taskId);
      if (!task || task.pendingSteps.length === 0) return null;
      const current = task.pendingSteps[0];
      task.failedSteps.push({
        id: current.id,
        description: current.description,
        reason,
        timestamp: new Date().toISOString()
      });
      touch(task);
      return task;
    },

    isTimedOut(task) {
      return Date.now() - task.startedAtMs > task.timeoutMs;
    },

    getSnapshot(taskId) {
      const task = this.getTask(taskId);
      if (!task) return null;

      return {
        taskId: task.taskId,
        goal: task.goal,
        status: task.status,
        currentStep: task.currentStep,
        totalSteps: task.totalSteps,
        completedSteps: task.completedSteps,
        failedSteps: task.failedSteps,
        pendingSteps: task.pendingSteps,
        actionsUsed: task.actionsUsed,
        maxActions: task.maxActions,
        retriesUsed: task.retriesUsed,
        maxRetries: task.maxRetries,
        approvalRequired: task.approvalRequired,
        pendingApproval: task.pendingApproval,
        actionLog: task.actionLog,
        sources: task.sources,
        finalReport: task.finalReport,
        error: task.error,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt
      };
    }
  };
}
