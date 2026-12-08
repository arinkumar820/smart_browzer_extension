import React from 'react';

export default function TabSelector({
  tabs,
  selectedTabIds,
  maxTabs = 5,
  disabled = false,
  onToggleTab,
  onSelectAll,
  onClearAll,
  onRefreshTabs
}) {
  const selectedCount = selectedTabIds.length;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="font-semibold text-slate-200">Select Tabs to Analyze</p>
          <p className="text-[10px] text-slate-400">
            {selectedCount} / {maxTabs} selected • Unselected tabs are never read
          </p>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={disabled || tabs.length === 0}
            onClick={onSelectAll}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            Select {Math.min(maxTabs, tabs.length)}
          </button>
          <button
            type="button"
            disabled={disabled || selectedCount === 0}
            onClick={onClearAll}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 disabled:opacity-40"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onRefreshTabs}
            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 disabled:opacity-40"
            title="Refresh open tabs list"
          >
            ↻
          </button>
        </div>
      </div>

      <div className="mt-2 max-h-44 space-y-1 overflow-y-auto pr-0.5">
        {tabs.length === 0 ? (
          <p className="py-2 text-center text-[11px] text-slate-400">
            No eligible http(s) tabs open.
          </p>
        ) : (
          tabs.map((tab) => {
            const isChecked = selectedTabIds.includes(tab.id);
            const atLimit = !isChecked && selectedCount >= maxTabs;

            return (
              <label
                key={tab.id}
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 transition ${
                  isChecked
                    ? 'border-sky-700/70 bg-sky-950/40'
                    : 'border-slate-800/80 bg-slate-950/60 hover:border-slate-700'
                } ${disabled || atLimit ? 'opacity-60' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  disabled={disabled || atLimit}
                  onChange={(e) => onToggleTab(tab.id, e.target.checked)}
                  className="h-3.5 w-3.5 shrink-0 rounded border-slate-600 bg-slate-800 accent-sky-500"
                />

                {tab.favIconUrl ? (
                  <img
                    src={tab.favIconUrl}
                    alt=""
                    className="h-3.5 w-3.5 shrink-0 rounded-sm"
                  />
                ) : (
                  <span className="h-3.5 w-3.5 shrink-0 rounded-sm bg-slate-800 text-center text-[9px] leading-[14px] text-slate-400">
                    •
                  </span>
                )}

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-slate-200">
                    {tab.title}
                  </p>
                  <p className="truncate text-[10px] text-slate-400">
                    {tab.domain}
                    {tab.active ? ' • active' : ''}
                  </p>
                </div>

                {tab.cached && (
                  <span className="shrink-0 rounded bg-emerald-950 px-1.5 py-0.5 text-[9px] text-emerald-300">
                    Cached
                  </span>
                )}
                {tab.stale && (
                  <span className="shrink-0 rounded bg-amber-950 px-1.5 py-0.5 text-[9px] text-amber-300">
                    Stale
                  </span>
                )}
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}
