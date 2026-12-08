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
    <div className="rounded-2xl border border-white/[0.08] bg-zinc-900/70 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="font-semibold text-zinc-100">Select Tabs</p>
          <p className="text-[10.5px] text-zinc-400">
            {selectedCount} / {maxTabs} selected • Only selected tabs are read
          </p>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={disabled || tabs.length === 0}
            onClick={onSelectAll}
            className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-medium text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-40"
          >
            Select {Math.min(maxTabs, tabs.length)}
          </button>
          <button
            type="button"
            disabled={disabled || selectedCount === 0}
            onClick={onClearAll}
            className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-medium text-zinc-300 transition hover:bg-white/[0.08] disabled:opacity-40"
          >
            Clear
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onRefreshTabs}
            className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] text-zinc-300 transition hover:bg-white/[0.08] disabled:opacity-40"
            title="Refresh open tabs"
          >
            ↻
          </button>
        </div>
      </div>

      <div className="mt-2.5 max-h-44 space-y-1 overflow-y-auto pr-0.5">
        {tabs.length === 0 ? (
          <p className="py-3 text-center text-[11px] text-zinc-500">
            No eligible http(s) tabs open.
          </p>
        ) : (
          tabs.map((tab) => {
            const isChecked = selectedTabIds.includes(tab.id);
            const atLimit = !isChecked && selectedCount >= maxTabs;

            return (
              <label
                key={tab.id}
                className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-1.5 transition ${
                  isChecked
                    ? 'border-sky-500/40 bg-sky-500/10'
                    : 'border-white/[0.06] bg-zinc-950/60 hover:border-white/15'
                } ${disabled || atLimit ? 'opacity-55' : ''}`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  disabled={disabled || atLimit}
                  onChange={(e) => onToggleTab(tab.id, e.target.checked)}
                  className="h-3.5 w-3.5 shrink-0 rounded border-zinc-600 bg-zinc-800 accent-sky-500"
                />

                {tab.favIconUrl ? (
                  <img src={tab.favIconUrl} alt="" className="h-3.5 w-3.5 shrink-0 rounded-sm" />
                ) : (
                  <span className="h-3.5 w-3.5 shrink-0 rounded-sm bg-zinc-800 text-center text-[9px] leading-[14px] text-zinc-400">
                    •
                  </span>
                )}

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-zinc-200">{tab.title}</p>
                  <p className="truncate text-[10px] text-zinc-400">
                    {tab.domain}
                    {tab.active ? ' • active' : ''}
                  </p>
                </div>

                {tab.cached && (
                  <span className="shrink-0 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9px] text-emerald-300">
                    Cached
                  </span>
                )}
                {tab.stale && (
                  <span className="shrink-0 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[9px] text-amber-300">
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
