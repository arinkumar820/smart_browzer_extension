import React from 'react';

export default function SourceReference({ source, onFocusTab }) {
  if (!source) return null;

  return (
    <button
      type="button"
      onClick={() => onFocusTab?.(source.tabId)}
      title={`Switch to tab: ${source.url}`}
      className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-left text-[11px] hover:border-sky-700/60 hover:bg-slate-900"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-slate-200">{source.title}</p>
        <p className="truncate text-[10px] text-slate-400">
          Tab {source.tabId} • {source.domain || source.url}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {source.truncated && (
          <span className="rounded bg-amber-950 px-1.5 py-0.5 text-[9px] text-amber-300">
            Truncated
          </span>
        )}
        {source.stale && (
          <span className="rounded bg-rose-950 px-1.5 py-0.5 text-[9px] text-rose-300">
            Stale
          </span>
        )}
      </div>
    </button>
  );
}
