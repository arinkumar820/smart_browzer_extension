/**
 * On-demand DOM Reader Content Script (Phase 1).
 * Injected only when the user explicitly requests page analysis.
 * Performs zero passive tracking or background monitoring.
 */

(() => {
  if (window.__LOCAL_BROWSER_AI_CONTENT_REGISTERED__) {
    return;
  }
  window.__LOCAL_BROWSER_AI_CONTENT_REGISTERED__ = true;

  const MAX_EXTRACTED_CHARS = 33000;
  const MAX_HEADINGS = 30;
  const INSUFFICIENT_TEXT_THRESHOLD = 120;

  function getMetaContent(selector) {
    const el = document.querySelector(selector);
    return el?.getAttribute('content')?.trim() || '';
  }

  function extractHeadings() {
    const nodes = Array.from(document.querySelectorAll('h1, h2, h3'));
    const seen = new Set();
    const headings = [];

    for (const node of nodes) {
      if (headings.length >= MAX_HEADINGS) break;
      const text = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
      if (text && !seen.has(text)) {
        seen.add(text);
        headings.push(text.slice(0, 200));
      }
    }

    return headings;
  }

  function extractReadableText() {
    if (document.contentType === 'application/pdf') {
      return '';
    }

    const bodyText = (document.body?.innerText || '').trim();
    const mainContainer = document.querySelector('main, [role="main"]');
    const mainText = (mainContainer?.innerText || '').trim();

    // Only prefer <main> if it captures a substantial share of the full page body;
    // otherwise read the entire document.body so multi-article or multi-section pages aren't clipped.
    const chosen =
      mainText.length >= 200 && mainText.length >= bodyText.length * 0.5
        ? mainText
        : bodyText;

    const normalized = chosen
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return normalized.slice(0, MAX_EXTRACTED_CHARS);
  }

  function extractPageContext() {
    const text = extractReadableText();
    const selectedText = (window.getSelection?.()?.toString() || '').trim().slice(0, 4000);
    const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const canvasCount = document.querySelectorAll('canvas').length;
    const imageCount = document.querySelectorAll('img').length;
    const linksCount = document.querySelectorAll('a[href]').length;

    const isPdf = document.contentType === 'application/pdf';
    const isSparseCanvas = canvasCount > 0 && text.length < 200;
    const domStatus =
      isPdf || isSparseCanvas || (text.length < INSUFFICIENT_TEXT_THRESHOLD && !selectedText)
        ? 'insufficient'
        : 'ok';

    return {
      url: window.location.href,
      title: document.title || '(Untitled Page)',
      text,
      domStatus,
      metadata: {
        description:
          getMetaContent('meta[name="description"]') ||
          getMetaContent('meta[property="og:description"]'),
        author:
          getMetaContent('meta[name="author"]') ||
          getMetaContent('meta[property="article:author"]'),
        publishedTime:
          getMetaContent('meta[property="article:published_time"]') ||
          getMetaContent('meta[name="date"]'),
        language: document.documentElement?.lang || '',
        canonicalUrl: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
        selectedText,
        headings: extractHeadings(),
        wordCount,
        linksCount,
        imageCount,
        canvasCount
      }
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'EXTRACT_PAGE_CONTENT') {
      return false;
    }

    try {
      const page = extractPageContext();
      sendResponse({ ok: true, page });
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to extract webpage DOM.'
      });
    }
    return false;
  });
})();
