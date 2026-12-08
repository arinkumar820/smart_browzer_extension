import React from 'react';

const STEP_ICON = {
  completed: { symbol: '✓', color: 'text-emerald-400' },
  running: { symbol: '●', color: 'text-sky-400 animate-pulse' },
  failed: { symbol: '✕', color: 'text-rose-400' },
  pending: { symbol: '○', color: 'text-zinc-600' }
};

export default function TaskPlan({ state }) {
  if (!state) return null;

  const steps = [...(state.completedSteps || []), ...(state.pendingSteps || [])];
  if (steps.length === 0) return null;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-zinc-900/70 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-zinc-200">Execution Plan</p>
        <span className="text-[10px] text-zinc-400">
          Step {state.currentStep || 0}/{state.totalSteps || steps.length}
        </span>
      </div>

      <div className="mt-2 space-y-1">
        {steps.map((step) => {
          const badge = STEP_ICON[step.status] || STEP_ICON.pending;
          return (
            <div
              key={step.id}
              className={`flex items-start gap-2 rounded-xl px-2.5 py-1.5 text-[11px] ${
                step.status === 'running' ? 'bg-sky-500/10 ring-1 ring-sky-500/30' : 'bg-zinc-950/50'
              }`}
            >
              <span className={`mt-0.5 shrink-0 text-[10px] ${badge.color}`}>{badge.symbol}</span>
              <div className="min-w-0 flex-1">
                <p className={step.status === 'completed' ? 'text-zinc-500 line-through' : 'text-zinc-200'}>
                  {step.id}. {step.description}
                </p>
                {step.toolHint && (
                  <p className="font-mono text-[9.5px] text-zinc-500">{step.toolHint}</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
