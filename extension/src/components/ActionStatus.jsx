import React from 'react';

const STATUS_BADGE = {
  running: 'bg-sky-950 text-sky-300 ring-1 ring-sky-700/60',
  awaiting_approval: 'bg-amber-950 text-amber-300 ring-1 ring-amber-700/60',
  completed: 'bg-emerald-950 text-emerald-300 ring-1 ring-emerald-700/60',
  cancelled: 'bg-slate-800 text-slate-300 ring-1 ring-slate-600',
  failed: 'bg-rose-950 text-rose-300 ring-1 ring-rose-700/60',
  error: 'bg-rose-950 text-rose-300 ring-1 ring-rose-700/60'
};

function formatActionSummary(action) {
  if (!action || !action.action) return '';
  if (action.action === 'type') {
    return `type "${action.value}" -> ${action.target?.text || action.target?.elementId}`;
  }
  if (action.action === 'click') {
    return `click -> ${action.target?.text || action.target?.elementId}`;
  }
  if (action.action === 'scroll') {
    return `scroll ${action.direction || 'down'} (${action.amount || 600}px)`;
  }
  if (action.action === 'navigate') {
    return `navigate -> ${action.url}`;
  }
  if (action.action === 'wait') {
    return `wait ${action.durationMs || 800}ms`;
  }
  if (action.action === 'extract') {
    return `extract -> ${action.query}`;
  }
  if (action.action === 'finish') {
    return 'finish';
  }
  return action.action;
}

export default function ActionStatus({ state, onStop, onApprove, onReject }) {
  if (!state) return null;

  const isActive = state.status === 'running' || state.status === 'awaiting_approval';
  const badgeStyle = STATUS_BADGE[state.status] || STATUS_BADGE.running;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 text-xs">
      {/* Header + Stop button */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${badgeStyle}`}>
            {(state.status || 'running').replace(/_/g, ' ')}
          </span>
          <span className="text-[11px] text-slate-400">
            Step {state.stepNumber}/{state.maxActions}
            {state.retryCount > 0 ? ` • Retries ${state.retryCount}/${state.maxRetries}` : ''}
          </span>
        </div>

        {isActive && (
          <button
            type="button"
            onClick={onStop}
            className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
          >
            Stop Task
          </button>
        )}
      </div>

      {/* User Instruction */}
      <p className="mt-2 text-[11px] text-slate-400">
        <span className="font-medium text-slate-300">Instruction:</span> {state.instruction}
      </p>

      {/* Current Phase / Action */}
      <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2">
        <div className="flex items-center gap-2">
          {state.status === 'running' && (
            <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
          )}
          <span className="font-medium text-slate-200">{state.phaseLabel}</span>
        </div>
        {state.currentAction && (
          <p className="mt-1 font-mono text-[11px] text-sky-300">
            {formatActionSummary(state.currentAction)}
          </p>
        )}
      </div>

      {/* Confirmation Prompt */}
      {state.status === 'awaiting_approval' && state.pendingAction && (
        <div className="mt-2.5 rounded-lg border border-amber-700/70 bg-amber-950/60 p-2.5">
          <p className="font-semibold text-amber-200">Confirmation Required</p>
          <p className="mt-1 text-[11px] text-amber-100">
            {state.pendingAction.approvalReason || 'Approve this browser action before execution?'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-amber-300">
            {formatActionSummary(state.pendingAction)}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={onApprove}
              className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
            >
              Approve &amp; Execute
            </button>
            <button
              type="button"
              onClick={onReject}
              className="rounded border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            >
              Cancel Action
            </button>
          </div>
        </div>
      )}

      {/* Executed Steps Log */}
      {Array.isArray(state.steps) && state.steps.length > 0 && (
        <div className="mt-2.5 space-y-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Action Log
          </p>
          {state.steps.map((step, idx) => (
            <div
              key={`${step.stepNumber}-${idx}`}
              className="flex items-start gap-2 rounded-md border border-slate-800/80 bg-slate-950/50 px-2 py-1.5 text-[11px]"
            >
              <span className={`mt-0.5 shrink-0 font-semibold ${step.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                {step.ok ? '✓' : '✕'}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[10px] text-slate-300">
                  #{step.stepNumber} {formatActionSummary(step.action)}
                </p>
                {step.detail && (
                  <p className="text-slate-400">{step.detail}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Final Completion or Error */}
      {state.finalMessage && (
        <div className="mt-2.5 rounded-lg border border-emerald-800/60 bg-emerald-950/40 px-2.5 py-2 text-[11px] text-emerald-200">
          {state.finalMessage}
        </div>
      )}

      {state.error && (
        <div className="mt-2.5 rounded-lg border border-rose-800/60 bg-rose-950/50 px-2.5 py-2 text-[11px] text-rose-200">
          {state.error}
        </div>
      )}
    </div>
  );
}
