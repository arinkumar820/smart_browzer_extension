import React from 'react';

const STATUS_BADGE = {
  planning: 'bg-sky-950 text-sky-300 ring-1 ring-sky-700/60',
  running: 'bg-sky-950 text-sky-300 ring-1 ring-sky-700/60',
  recovering: 'bg-amber-950 text-amber-300 ring-1 ring-amber-700/60',
  waiting_for_approval: 'bg-amber-950 text-amber-300 ring-1 ring-amber-700/60',
  paused: 'bg-slate-800 text-amber-200 ring-1 ring-amber-700/50',
  completed: 'bg-emerald-950 text-emerald-300 ring-1 ring-emerald-700/60',
  failed: 'bg-rose-950 text-rose-300 ring-1 ring-rose-700/60',
  cancelled: 'bg-slate-800 text-slate-300 ring-1 ring-slate-600'
};

export default function AgentProgress({ state, onPause, onResume, onStop }) {
  if (!state) return null;

  const isRunning = ['planning', 'running', 'recovering'].includes(state.status);
  const isPaused = state.status === 'paused';
  const isStoppable = !['completed', 'failed', 'cancelled'].includes(state.status);
  const badgeClass = STATUS_BADGE[state.status] || STATUS_BADGE.running;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${badgeClass}`}>
            {String(state.status || 'running').replace(/_/g, ' ')}
          </span>
          <span className="text-[10px] text-slate-400">
            Actions {state.actionsUsed || 0}/{state.maxActions || 20}
            {state.retriesUsed > 0 ? ` • Retries ${state.retriesUsed}/${state.maxRetries || 3}` : ''}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {isRunning && (
            <button
              type="button"
              onClick={onPause}
              className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-[10px] font-medium text-slate-200 hover:bg-slate-700"
            >
              Pause
            </button>
          )}
          {isPaused && (
            <button
              type="button"
              onClick={onResume}
              className="rounded bg-sky-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-sky-500"
            >
              Resume
            </button>
          )}
          {isStoppable && (
            <button
              type="button"
              onClick={onStop}
              className="rounded bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-rose-500"
            >
              Stop
            </button>
          )}
        </div>
      </div>

      <p className="mt-2 text-[11px] text-slate-300">
        <span className="font-medium text-slate-400">Goal:</span> {state.goal}
      </p>

      {state.currentActivity && isRunning && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px] text-sky-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
          <span className="truncate">{state.currentActivity}</span>
        </div>
      )}

      {Array.isArray(state.actionLog) && state.actionLog.length > 0 && (
        <div className="mt-2 max-h-36 space-y-1 overflow-y-auto pr-0.5">
          {state.actionLog.map((entry, idx) => (
            <div
              key={`${entry.actionNumber}-${idx}`}
              className="flex items-start gap-2 rounded border border-slate-800/80 bg-slate-950/50 px-2 py-1 text-[10px]"
            >
              <span className={`mt-0.5 shrink-0 font-bold ${entry.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                {entry.ok ? '✓' : '✕'}
              </span>
              <div className="min-w-0 flex-1">
                <span className="font-mono text-slate-300">#{entry.actionNumber} {entry.tool}</span>
                {entry.detail && <p className="text-slate-400">{entry.detail}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      {Array.isArray(state.failedSteps) && state.failedSteps.length > 0 && (
        <div className="mt-2 rounded-lg border border-amber-800/50 bg-amber-950/30 px-2.5 py-1.5 text-[10px] text-amber-200">
          Recovery triggered ({state.failedSteps.length}): {state.failedSteps[state.failedSteps.length - 1].reason}
        </div>
      )}
    </div>
  );
}
