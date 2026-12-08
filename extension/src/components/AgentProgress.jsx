import React from 'react';

const STATUS_BADGE = {
  planning: 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30',
  running: 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30',
  recovering: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30',
  waiting_for_approval: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30',
  paused: 'bg-zinc-800 text-amber-200 ring-1 ring-amber-500/30',
  completed: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30',
  failed: 'bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30',
  cancelled: 'bg-zinc-800 text-zinc-300 ring-1 ring-white/10'
};

export default function AgentProgress({ state, onPause, onResume, onStop }) {
  if (!state) return null;

  const isRunning = ['planning', 'running', 'recovering'].includes(state.status);
  const isPaused = state.status === 'paused';
  const isStoppable = !['completed', 'failed', 'cancelled'].includes(state.status);
  const badgeClass = STATUS_BADGE[state.status] || STATUS_BADGE.running;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-zinc-900/80 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${badgeClass}`}>
            {String(state.status || 'running').replace(/_/g, ' ')}
          </span>
          <span className="text-[10.5px] text-zinc-400">
            Actions {state.actionsUsed || 0}/{state.maxActions || 20}
            {state.retriesUsed > 0 ? ` • Retries ${state.retriesUsed}/${state.maxRetries || 3}` : ''}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {isRunning && (
            <button
              type="button"
              onClick={onPause}
              className="rounded-lg border border-white/10 bg-white/[0.05] px-2 py-1 text-[10px] font-medium text-zinc-200 hover:bg-white/10"
            >
              Pause
            </button>
          )}
          {isPaused && (
            <button
              type="button"
              onClick={onResume}
              className="rounded-lg bg-sky-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-sky-500"
            >
              Resume
            </button>
          )}
          {isStoppable && (
            <button
              type="button"
              onClick={onStop}
              className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-rose-500"
            >
              Stop
            </button>
          )}
        </div>
      </div>

      <p className="mt-2 text-[11.5px] text-zinc-300">
        <span className="font-medium text-zinc-400">Goal:</span> {state.goal}
      </p>

      {state.currentActivity && isRunning && (
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-white/[0.06] bg-zinc-950/70 px-2.5 py-1.5 text-[11px] text-sky-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
          <span className="truncate">{state.currentActivity}</span>
        </div>
      )}

      {Array.isArray(state.actionLog) && state.actionLog.length > 0 && (
        <div className="mt-2 max-h-36 space-y-1 overflow-y-auto pr-0.5">
          {state.actionLog.map((entry, idx) => (
            <div
              key={`${entry.actionNumber}-${idx}`}
              className="flex items-start gap-2 rounded-lg border border-white/[0.05] bg-zinc-950/50 px-2 py-1 text-[10px]"
            >
              <span className={`mt-0.5 shrink-0 font-bold ${entry.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                {entry.ok ? '✓' : '✕'}
              </span>
              <div className="min-w-0 flex-1">
                <span className="font-mono text-zinc-300">#{entry.actionNumber} {entry.tool}</span>
                {entry.detail && <p className="text-zinc-400">{entry.detail}</p>}
              </div>
            </div>
          ))}
        </div>
      )}

      {Array.isArray(state.failedSteps) && state.failedSteps.length > 0 && (
        <div className="mt-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-200">
          Recovery ({state.failedSteps.length}): {state.failedSteps[state.failedSteps.length - 1].reason}
        </div>
      )}
    </div>
  );
}
