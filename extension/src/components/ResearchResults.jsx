import React from 'react';
import FormattedMessage from './FormattedMessage.jsx';
import SourceReference from './SourceReference.jsx';

const STATUS_STYLE = {
  extracting: 'bg-sky-950 text-sky-300 ring-1 ring-sky-700/60',
  analyzing: 'bg-sky-950 text-sky-300 ring-1 ring-sky-700/60',
  completed: 'bg-emerald-950 text-emerald-300 ring-1 ring-emerald-700/60',
  cancelled: 'bg-slate-800 text-slate-300 ring-1 ring-slate-600',
  error: 'bg-rose-950 text-rose-300 ring-1 ring-rose-700/60'
};

export default function ResearchResults({
  state,
  onCancel,
  onFocusTab,
  onGrantPermission
}) {
  if (!state) return null;

  const isRunning = state.status === 'extracting' || state.status === 'analyzing';
  const badgeClass = STATUS_STYLE[state.status] || STATUS_STYLE.extracting;

  return (
    <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/90 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${badgeClass}`}>
            {state.status}
          </span>
          <span className="text-[11px] text-slate-400">
            {state.extractedCount}/{state.totalTabs} tabs
          </span>
        </div>

        {isRunning && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
          >
            Cancel
          </button>
        )}
      </div>

      <p className="text-[11px] text-slate-400">
        <span className="font-medium text-slate-300">Research Task:</span> {state.instruction}
      </p>

      {isRunning && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 text-[11px] text-slate-200">
          <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
          <span className="truncate">{state.progressText}</span>
        </div>
      )}

      {state.error && (
        <div className="rounded-lg border border-rose-800/60 bg-rose-950/50 px-2.5 py-2 text-[11px] text-rose-200">
          <p>{state.error}</p>
          {state.needsPermission && (
            <button
              type="button"
              onClick={onGrantPermission}
              className="mt-1.5 rounded bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
            >
              Allow Page Access &amp; Retry
            </button>
          )}
        </div>
      )}

      {state.analysis && (
        <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs leading-relaxed text-slate-100">
          <FormattedMessage text={state.analysis} />

          <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-1.5 text-[10px] text-slate-400">
            <span>{state.model || 'qwen3.5:4b'}</span>
            <span>•</span>
            <span>{state.sources?.length || 0} tab(s)</span>
            {state.truncated && (
              <>
                <span>•</span>
                <span className="text-amber-300">Context truncated to fit local budget</span>
              </>
            )}
            {state.timings?.totalMs != null && (
              <>
                <span>•</span>
                <span>{(state.timings.totalMs / 1000).toFixed(1)}s</span>
              </>
            )}
          </div>
        </div>
      )}

      {Array.isArray(state.sources) && state.sources.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Sources ({state.sources.length})
          </p>
          {state.sources.map((src) => (
            <SourceReference key={src.tabId} source={src} onFocusTab={onFocusTab} />
          ))}
        </div>
      )}
    </div>
  );
}
