/**
 * Context Manager for Phase 3 Multi-Tab Intelligence.
 * Normalizes webpage content, removes duplicate lines, enforces per-tab and
 * overall context budgets, and preserves source identity.
 */

import { sanitizeText } from './validator.js';

export const MAX_PER_TAB_RAW_CHARS = 12000;
export const DEFAULT_OVERALL_BUDGET_CHARS = 7500;
export const MIN_PER_TAB_BUDGET_CHARS = 1000;

/**
 * Remove duplicate consecutive or repeated boilerplate lines within a single page.
 */
export function deduplicateText(rawText) {
  const cleaned = sanitizeText(rawText || '');
  const lines = cleaned.split('\n');
  const seen = new Set();
  const kept = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (kept.length > 0 && kept[kept.length - 1] !== '') {
        kept.push('');
      }
      continue;
    }

    // Deduplicate repeated navigation/boilerplate lines longer than 18 chars.
    const key = trimmed.toLowerCase();
    if (trimmed.length > 18 && seen.has(key)) {
      continue;
    }
    if (trimmed.length > 18) {
      seen.add(key);
    }
    kept.push(trimmed);
  }

  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Extract domain safely from a validated URL.
 */
export function getDomainFromUrl(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/**
 * Normalize one extracted tab source before storing in TabContextManager.
 */
export function normalizeTabSource(source) {
  const deduped = deduplicateText(source.content || source.text || '');
  const rawTruncated = deduped.length > MAX_PER_TAB_RAW_CHARS;
  const content = rawTruncated ? deduped.slice(0, MAX_PER_TAB_RAW_CHARS) : deduped;

  const headings = Array.isArray(source.headings)
    ? [...new Set(source.headings.map((h) => sanitizeText(h, 160).trim()).filter(Boolean))].slice(0, 20)
    : [];

  const links = Array.isArray(source.links)
    ? source.links
        .filter((l) => l && typeof l.url === 'string' && /^https?:\/\//i.test(l.url))
        .slice(0, 15)
        .map((l) => ({
          text: sanitizeText(l.text || '', 100).trim(),
          url: sanitizeText(l.url, 300).trim()
        }))
    : [];

  return {
    tabId: source.tabId,
    title: sanitizeText(source.title || '', 250).trim() || '(Untitled Tab)',
    url: source.url,
    domain: getDomainFromUrl(source.url),
    content,
    headings,
    links,
    metadata: source.metadata || {},
    extractedAt: source.extractedAt || new Date().toISOString(),
    truncated: Boolean(source.truncated || rawTruncated),
    stale: Boolean(source.stale),
    originalLength: deduped.length
  };
}

/**
 * Fit all normalized sources cleanly within the LLM overall character budget
 * without mixing content across sources.
 */
export function prepareContextForLlm(sources, overallBudgetChars = DEFAULT_OVERALL_BUDGET_CHARS) {
  if (!Array.isArray(sources) || sources.length === 0) {
    return { preparedSources: [], anyTruncated: false };
  }

  const perTabBudget = Math.max(
    MIN_PER_TAB_BUDGET_CHARS,
    Math.floor(overallBudgetChars / sources.length)
  );

  let anyTruncated = false;
  const preparedSources = sources.map((src) => {
    const needsTrim = src.content.length > perTabBudget;
    const truncated = Boolean(src.truncated || needsTrim);
    if (truncated) anyTruncated = true;

    const fittedContent = needsTrim
      ? `${src.content.slice(0, perTabBudget).trim()}\n[...content truncated at ${perTabBudget} chars to fit local context budget]`
      : src.content;

    return {
      ...src,
      content: fittedContent,
      truncated
    };
  });

  return { preparedSources, anyTruncated };
}
