/**
 * In-Memory Multi-Tab Context Manager (Phase 3).
 * Associates extracted webpage context with source tab IDs,
 * handles expiration, detects navigation/stale data, and removes closed tabs.
 */

import { normalizeTabSource } from './context-manager.js';

export const MAX_SELECTED_TABS = 5;
export const DEFAULT_CONTEXT_TTL_MS = 15 * 60 * 1000;

export function createTabContextManager({ ttlMs = DEFAULT_CONTEXT_TTL_MS } = {}) {
  const tabStore = new Map();
  let lastTask = '';
  let lastUpdatedAt = null;

  function purgeExpired(now = Date.now()) {
    for (const [tabId, entry] of tabStore.entries()) {
      if (now > entry.expiresAt) {
        tabStore.delete(tabId);
      }
    }
  }

  return {
    maxTabs: MAX_SELECTED_TABS,
    ttlMs,

    /**
     * Store or refresh a single tab's normalized context.
     */
    upsertTabContext(rawSource) {
      purgeExpired();
      const normalized = normalizeTabSource(rawSource);
      const now = Date.now();
      const entry = {
        ...normalized,
        expiresAt: now + ttlMs
      };
      tabStore.set(entry.tabId, entry);
      lastUpdatedAt = new Date(now).toISOString();
      return entry;
    },

    /**
     * Replace the active research context with the verified selected tabs.
     */
    setResearchContext(rawSources, task = '') {
      purgeExpired();
      tabStore.clear();
      const entries = [];
      for (const src of rawSources.slice(0, MAX_SELECTED_TABS)) {
        entries.push(this.upsertTabContext(src));
      }
      lastTask = task;
      lastUpdatedAt = new Date().toISOString();
      return entries;
    },

    /**
     * Mark a stored tab context as stale if the tab navigated to a different URL.
     */
    markTabStale(tabId, newUrl = '') {
      const entry = tabStore.get(tabId);
      if (!entry) return false;
      if (!newUrl || entry.url !== newUrl) {
        entry.stale = true;
        return true;
      }
      return false;
    },

    /**
     * Remove a closed or deselected tab from the research context.
     */
    removeTab(tabId) {
      return tabStore.delete(tabId);
    },

    /**
     * Return a single tab entry if present and not expired.
     */
    getTab(tabId) {
      purgeExpired();
      return tabStore.get(tabId) || null;
    },

    /**
     * Return an API-safe snapshot of the current in-memory multi-tab context.
     */
    getSnapshot() {
      purgeExpired();
      const tabs = Array.from(tabStore.values()).map((entry) => ({
        tabId: entry.tabId,
        title: entry.title,
        url: entry.url,
        domain: entry.domain,
        contentLength: entry.content.length,
        originalLength: entry.originalLength,
        headingsCount: entry.headings.length,
        truncated: entry.truncated,
        stale: entry.stale,
        extractedAt: entry.extractedAt,
        expiresAt: new Date(entry.expiresAt).toISOString()
      }));

      return {
        count: tabs.length,
        maxTabs: MAX_SELECTED_TABS,
        ttlMs,
        lastTask,
        lastUpdatedAt,
        tabs
      };
    }
  };
}
