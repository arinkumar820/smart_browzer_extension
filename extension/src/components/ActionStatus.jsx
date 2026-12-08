import React from 'react';

const STATUS_BADGE = {
  running: 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30',
  awaiting_approval: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30',
  completed: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30',
  cancelled: 'bg-zinc-800 text-zinc-300 ring-1 ring-white/10',
  failed: 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30',
  error: 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30'
};

function formatActionSummary(action) {
  if (!action || !action.action) return '';
  if (action.action === 'type') return `type "${action.value}" -> ${action.target?.text || action.target?.elementId}`;
  if (action.action === 'click') return `click -> ${action.target?.text || action.target?.elementId}`;
  if (action.action === 'scroll') return `scroll ${action.direction || 'down'} (${action.amount || 600}px)`;
  if (action.action === 'navigate') return `navigate -> ${action.url}`;
  if (action.action === 'wait') return `wait ${action.durationMs || 800}ms`;
  if (action.action === 'extract') return `extract -> ${action.query}`;
  return action.action;
}

export default function ActionStatus({ state, onStop, onApprove, onReject }) {
  if (!state) return null;

  const isActive = state.status === 'running' || state.status === 'awaiting_approval';
  const badgeStyle = STATUS_BADGE[state.status] || STATUS_BADGE.running;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-zinc-900/80 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${badgeStyle}`}>
            {(state.status || 'running').replace(/_/g, ' ')}
          </span>
          <span className="text-[11px] text-zinc-400">
            Step {state.stepNumber}/{state.maxActions}
            {state.retryCount > 0 ? ` • Retries ${state.retryCount}/${state.maxRetries}` : ''}
          </span>
        </div>

        {isActive && (
          <button
            type="button"
            onClick={onStop}
            className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-rose-500"
          >
            Stop
          </button>
        )}
      </div>

      <p className="mt-2 text-[11.5px] text-zinc-300">
        <span className="font-medium text-zinc-400">Instruction:</span> {state.instruction}
      </p>

      <div className="mt-2 rounded-xl border border-white/[0.06] bg-zinc-950/70 px-2.5 py-2">
        <div className="flex items-center gap-2">
          {state.status === 'running' && (
            <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
          )}
          <span className="font-medium text-zinc-200">{state.phaseLabel}</span>
        </div>
        {state.currentAction && (
          <p className="mt-1 font-mono text-[11px] text-sky-300">
            {formatActionSummary(state.currentAction)}
          </p>
        )}
      </div>

      {state.status === 'awaiting_approval' && state.pendingAction && (
        <div className="mt-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5">
          <p className="font-semibold text-amber-200">Confirmation Required</p>
          <p className="mt-1 text-[11px] text-amber-100/90">
            {state.pendingAction.approvalReason || 'Approve this browser action before execution?'}
          </p>
          <p className="mt-1 font-mono text-[11px] text-amber-300">
            {formatActionSummary(state.pendingAction)}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={onApprove}
              className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
            >
              Approve &amp; Execute
            </button>
            <button
              type="button"
              onClick={onReject}
              className="rounded-lg border border-white/10 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {Array.isArray(state.steps) && state.steps.length > 0 && (
        <div className="mt-2.5 space-y-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
            Action Log
          </p>
          {state.steps.map((step, idx) => (
            <div
              key={`${step.stepNumber}-${idx}`}
              className="flex items-start gap-2 rounded-lg border border-white/[0.05] bg-zinc-950/50 px-2.5 py-1.5 text-[11px]"
            >
              <span className={`mt-0.5 shrink-0 font-semibold ${step.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                {step.ok ? '✓' : '✕'}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-mono text-[10px] text-zinc-300">
                  #{step.stepNumber} {formatActionSummary(step.action)}
                </p>
                {step.detail && <p className="text-zinc-400">{step.detail}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      {state.finalMessage && (
        <div className="mt-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-2 text-[11.5px] text-emerald-200">
          {state.finalMessage}
        </div>
      )}

      {state.error && (
        <div className="mt-2.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-2.5 py-2 text-[11.5px] text-rose-200">
          {state.error}
        </div>
      )}
    </div>
  );
}
