/**
 * Multi-Tab Selection & Cache Manager (Phase 3).
 * Tracks eligible tabs, user selection (max 5), extraction cache,
 * stale URL detection, and closed-tab cleanup without monitoring unselected tabs.
 */

export const MAX_SELECTED_TABS = 5;

export function isEligibleTabUrl(url) {
  if (!url || typeof url !== 'string') {
    return false;
  }
  const lower = url.toLowerCase();
  return (
    (lower.startsWith('http://') || lower.startsWith('https://')) &&
    !lower.startsWith('https://chromewebstore.google.com') &&
    !lower.startsWith('https://chrome.google.com/webstore')
  );
}

export function getDomain(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

export function createTabManager({ maxTabs = MAX_SELECTED_TABS } = {}) {
  const selectedTabIds = new Set();
  const extractedCache = new Map();

  return {
    maxTabs,

    /**
     * List eligible browser tabs without reading any tab DOM.
     */
    async listEligibleTabs() {
      const tabs = await chrome.tabs.query({ windowType: 'normal' });
      const eligible = [];

      for (const tab of tabs) {
        if (typeof tab.id !== 'number' || !isEligibleTabUrl(tab.url)) {
          continue;
        }
        const cached = extractedCache.get(tab.id);
        const stale = Boolean(cached && (cached.stale || cached.url !== tab.url));
        if (cached && cached.url !== tab.url) {
          cached.stale = true;
        }

        eligible.push({
          id: tab.id,
          title: tab.title || '(Untitled Tab)',
          url: tab.url,
          domain: getDomain(tab.url),
          favIconUrl: typeof tab.favIconUrl === 'string' && tab.favIconUrl.startsWith('http') ? tab.favIconUrl : '',
          active: Boolean(tab.active),
          selected: selectedTabIds.has(tab.id),
          cached: Boolean(cached && !stale),
          stale
        });
      }

      // Prune selected IDs that are no longer open or eligible.
      const eligibleIds = new Set(eligible.map((t) => t.id));
      for (const id of Array.from(selectedTabIds)) {
        if (!eligibleIds.has(id)) {
          selectedTabIds.delete(id);
        }
      }

      return eligible.sort((a, b) => Number(b.active) - Number(a.active));
    },

    /**
     * Replace selected tab IDs (enforcing maxTabs cap).
     */
    setSelection(tabIds) {
      selectedTabIds.clear();
      if (!Array.isArray(tabIds)) return [];
      for (const id of tabIds) {
        if (typeof id === 'number' && selectedTabIds.size < maxTabs) {
          selectedTabIds.add(id);
        }
      }
      return Array.from(selectedTabIds);
    },

    /**
     * Toggle selection of a single tab ID.
     */
    toggleTab(tabId, selected) {
      if (typeof tabId !== 'number') {
        return { ok: false, error: 'Invalid tab ID.' };
      }
      if (selected) {
        if (!selectedTabIds.has(tabId) && selectedTabIds.size >= maxTabs) {
          return {
            ok: false,
            error: `You can select up to ${maxTabs} tabs at a time.`,
            selectedTabIds: Array.from(selectedTabIds)
          };
        }
        selectedTabIds.add(tabId);
      } else {
        selectedTabIds.delete(tabId);
      }
      return { ok: true, selectedTabIds: Array.from(selectedTabIds) };
    },

    getSelectedTabIds() {
      return Array.from(selectedTabIds);
    },

    isSelected(tabId) {
      return selectedTabIds.has(tabId);
    },

    /**
     * Return cached extraction only if it is fresh and matches the tab's current URL.
     */
    getCachedExtraction(tabId, currentUrl) {
      const entry = extractedCache.get(tabId);
      if (!entry || entry.stale || entry.url !== currentUrl) {
        return null;
      }
      return entry;
    },

    saveExtraction(tabId, extracted) {
      extractedCache.set(tabId, {
        ...extracted,
        tabId,
        stale: false
      });
    },

    /**
     * Clean up when a tab closes.
     */
    handleTabRemoved(tabId) {
      const wasTracked = selectedTabIds.has(tabId) || extractedCache.has(tabId);
      selectedTabIds.delete(tabId);
      extractedCache.delete(tabId);
      return wasTracked;
    },

    /**
     * Mark cached extraction stale if a selected/cached tab navigates to a new URL.
     */
    handleTabUpdated(tabId, changeInfo) {
      if (!selectedTabIds.has(tabId) && !extractedCache.has(tabId)) {
        return { affected: false };
      }
      const cached = extractedCache.get(tabId);
      if (cached && changeInfo?.url && changeInfo.url !== cached.url) {
        cached.stale = true;
        return { affected: true, url: changeInfo.url };
      }
      if (cached && changeInfo?.status === 'loading') {
        cached.stale = true;
        return { affected: true, url: cached.url };
      }
      return { affected: false };
    }
  };
}
