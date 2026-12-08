import React from 'react';
import FormattedMessage from './FormattedMessage.jsx';
import SourceReference from './SourceReference.jsx';

export default function TaskResult({ state, onFocusTab }) {
  if (!state) return null;
  if (!state.finalReport && !state.error && !['completed', 'failed', 'cancelled'].includes(state.status)) {
    return null;
  }

  return (
    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/90 p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-200">Final Result</span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
            state.status === 'completed'
              ? 'bg-emerald-950 text-emerald-300'
              : state.status === 'cancelled'
                ? 'bg-slate-800 text-slate-300'
                : 'bg-rose-950 text-rose-300'
          }`}
        >
          {state.status}
        </span>
      </div>

      {state.error && (
        <div className="rounded-lg border border-rose-800/60 bg-rose-950/50 px-2.5 py-2 text-[11px] text-rose-200">
          {state.error}
        </div>
      )}

      {state.finalReport && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs leading-relaxed text-slate-100">
          <FormattedMessage text={state.finalReport} />
        </div>
      )}

      {Array.isArray(state.sources) && state.sources.length > 0 && (
        <div className="space-y-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Referenced Pages ({state.sources.length})
          </p>
          {state.sources.map((src, idx) => (
            <SourceReference
              key={`${src.tabId || idx}-${src.url}`}
              source={{
                tabId: src.tabId || idx + 1,
                title: src.title || src.url,
                url: src.url,
                domain: src.domain || (() => { try { return new URL(src.url).hostname; } catch { return ''; } })()
              }}
              onFocusTab={src.tabId ? onFocusTab : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
