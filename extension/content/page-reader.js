/**
 * Phase 2 DOM Observer Content Script (content/page-reader.js).
 * Extracts visible DOM text, headings, scroll metrics, and interactive elements
 * with stable element IDs while redacting passwords and sensitive fields.
 */

(() => {
  if (window.__LOCAL_BROWSER_AI_PAGE_READER__) {
    return;
  }
  window.__LOCAL_BROWSER_AI_PAGE_READER__ = true;

  const MAX_ELEMENTS = 75;
  const MAX_TEXT_CHARS = 3500;
  const SENSITIVE_PATTERN = /(password|passcode|pin|cvv|cvc|card|credit|debit|iban|routing|ssn|secret|token|auth|otp)/i;
  const SEARCH_PATTERN = /(search|find|lookup|filter|query)/i;
  const SENSITIVE_ACTION_PATTERN = /(submit|send|register|sign\s*(?:in|up)|log\s*in|checkout|pay|buy|purchase|order|delete|remove|confirm|post|transfer|apply)/i;

  let idCounter = window.__LOCAL_BROWSER_AI_ID_COUNTER__ || 0;

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isInViewport(el) {
    const rect = el.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    return rect.bottom >= 0 && rect.right >= 0 && rect.top <= vh && rect.left <= vw;
  }

  function getStableElementId(el) {
    if (el.dataset.lbaId) {
      return el.dataset.lbaId;
    }
    idCounter += 1;
    window.__LOCAL_BROWSER_AI_ID_COUNTER__ = idCounter;
    const id = `element_${idCounter}`;
    el.dataset.lbaId = id;
    return id;
  }

  function getAssociatedLabel(el) {
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label?.innerText) {
        return label.innerText.replace(/\s+/g, ' ').trim();
      }
    }
    const parentLabel = el.closest('label');
    if (parentLabel?.innerText) {
      return parentLabel.innerText.replace(/\s+/g, ' ').trim();
    }
    return '';
  }

  function extractInteractiveElements() {
    const selector = [
      'a[href]',
      'button',
      'input',
      'textarea',
      'select',
      '[role="button"]',
      '[role="link"]',
      '[role="textbox"]',
      '[contenteditable="true"]'
    ].join(', ');

    const candidates = Array.from(document.querySelectorAll(selector));
    const elements = [];

    for (const el of candidates) {
      if (elements.length >= MAX_ELEMENTS) break;
      if (!isElementVisible(el)) continue;

      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && type === 'hidden') continue;

      const name = (el.getAttribute('name') || '').trim();
      const id = (el.id || '').trim();
      const ariaLabel = (el.getAttribute('aria-label') || getAssociatedLabel(el)).trim().slice(0, 120);
      const placeholder = (el.getAttribute('placeholder') || '').trim().slice(0, 120);
      const rawText = String(
        type === 'submit' || type === 'button'
          ? (el.value || el.innerText || el.textContent || '')
          : (el.innerText || el.textContent || '')
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);

      const sensitive =
        type === 'password' ||
        SENSITIVE_PATTERN.test(`${name} ${id} ${ariaLabel} ${placeholder} ${el.getAttribute('autocomplete') || ''}`);

      const form = el.closest('form');
      const inForm = Boolean(form);
      const isFormSubmit = Boolean(
        inForm &&
        ((tag === 'button' && type !== 'button' && type !== 'reset') ||
          (tag === 'input' && (type === 'submit' || type === 'image')))
      );

      const contextText = `${rawText} ${ariaLabel} ${name} ${id} ${form?.getAttribute('role') || ''} ${form?.id || ''} ${form?.className || ''}`;
      const isSearchAction =
        SEARCH_PATTERN.test(contextText) &&
        !SENSITIVE_ACTION_PATTERN.test(`${rawText} ${ariaLabel} ${name} ${id}`);

      const hrefAttr = tag === 'a' ? (el.getAttribute('href') || '').trim() : '';
      let resolvedHref = '';
      if (hrefAttr && !/^javascript:/i.test(hrefAttr)) {
        try {
          resolvedHref = new URL(hrefAttr, window.location.href).toString().slice(0, 300);
        } catch {
          resolvedHref = hrefAttr.slice(0, 300);
        }
      }

      elements.push({
        elementId: getStableElementId(el),
        tag,
        type,
        text: rawText,
        ariaLabel,
        placeholder,
        name: name.slice(0, 100),
        id: id.slice(0, 100),
        href: resolvedHref,
        value: sensitive ? '' : (typeof el.value === 'string' && tag !== 'button' ? el.value.slice(0, 150) : ''),
        visible: true,
        disabled: Boolean(el.disabled || el.getAttribute('aria-disabled') === 'true'),
        contentEditable: el.isContentEditable,
        inForm,
        isFormSubmit,
        isSearchAction,
        sensitive
      });
    }

    return elements;
  }

  function extractViewportText() {
    const blocks = Array.from(
      document.querySelectorAll('h1, h2, h3, h4, p, li, td, th, label, blockquote, pre, article section')
    );
    const inViewLines = [];
    const seen = new Set();

    for (const block of blocks) {
      if (!isElementVisible(block) || !isInViewport(block)) continue;
      const text = (block.innerText || '').replace(/\s+/g, ' ').trim();
      if (text && !seen.has(text)) {
        seen.add(text);
        inViewLines.push(text);
      }
      if (inViewLines.join('\n').length >= MAX_TEXT_CHARS) break;
    }

    if (inViewLines.length > 0) {
      return inViewLines.join('\n').slice(0, MAX_TEXT_CHARS);
    }
    return (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT_CHARS);
  }

  function extractHeadings() {
    const nodes = Array.from(document.querySelectorAll('h1, h2, h3'));
    const all = [];
    const visible = [];
    const seenAll = new Set();
    const seenVis = new Set();

    for (const node of nodes) {
      if (!isElementVisible(node)) continue;
      const text = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!text) continue;
      if (!seenAll.has(text) && all.length < 30) {
        seenAll.add(text);
        all.push(text);
      }
      if (isInViewport(node) && !seenVis.has(text) && visible.length < 15) {
        seenVis.add(text);
        visible.push(text);
      }
    }

    return { all, visible };
  }

  function observePage() {
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    const scrollHeight = document.documentElement.scrollHeight || document.body?.scrollHeight || 0;
    const scrollY = Math.round(window.scrollY || window.pageYOffset || 0);
    const maxY = Math.max(0, Math.round(scrollHeight - viewportHeight));
    const { all: headings, visible: visibleHeadings } = extractHeadings();
    const fullText = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT_CHARS);

    return {
      url: window.location.href,
      title: document.title || '(Untitled Page)',
      text: fullText,
      viewportText: extractViewportText(),
      headings,
      visibleHeadings,
      scroll: {
        x: Math.round(window.scrollX || 0),
        y: scrollY,
        maxY,
        viewportHeight: Math.round(viewportHeight),
        scrollHeight: Math.round(scrollHeight),
        atTop: scrollY <= 4,
        atBottom: scrollY >= maxY - 4
      },
      elements: extractInteractiveElements()
    };
  }

  function extractMultiTabData() {
    const MAX_MULTI_TAB_CHARS = 12000;
    const bodyText = (document.body?.innerText || '').trim();
    const mainEl = document.querySelector('main, [role="main"]');
    const mainText = (mainEl?.innerText || '').trim();
    const chosen =
      mainText.length >= 200 && mainText.length >= bodyText.length * 0.5
        ? mainText
        : bodyText;

    const content = chosen
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, MAX_MULTI_TAB_CHARS);

    const { all: headings } = extractHeadings();

    const links = [];
    const seenLinks = new Set();
    for (const a of document.querySelectorAll('a[href]')) {
      if (links.length >= 15) break;
      if (!isElementVisible(a)) continue;
      const hrefAttr = (a.getAttribute('href') || '').trim();
      if (!hrefAttr || /^javascript:/i.test(hrefAttr)) continue;
      let resolved;
      try {
        resolved = new URL(hrefAttr, window.location.href).toString();
      } catch {
        continue;
      }
      if (!/^https?:\/\//i.test(resolved) || seenLinks.has(resolved)) continue;
      seenLinks.add(resolved);
      const text = (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100);
      if (text) {
        links.push({ text, url: resolved.slice(0, 300) });
      }
    }

    const getMeta = (sel) => document.querySelector(sel)?.getAttribute('content')?.trim() || '';
    const wordCount = content ? content.split(/\s+/).filter(Boolean).length : 0;

    return {
      title: document.title || '(Untitled Page)',
      url: window.location.href,
      domain: window.location.hostname,
      content,
      headings: headings.slice(0, 20),
      links,
      domStatus: content.length < 120 ? 'insufficient' : 'ok',
      extractedAt: new Date().toISOString(),
      metadata: {
        description: getMeta('meta[name="description"]') || getMeta('meta[property="og:description"]'),
        author: getMeta('meta[name="author"]') || getMeta('meta[property="article:author"]'),
        publishedTime: getMeta('meta[property="article:published_time"]') || getMeta('meta[name="date"]'),
        language: document.documentElement?.lang || '',
        wordCount
      }
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'OBSERVE_PAGE') {
      try {
        sendResponse({ ok: true, observation: observePage() });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to observe webpage DOM.'
        });
      }
      return false;
    }

    if (message?.type === 'EXTRACT_MULTI_TAB') {
      try {
        sendResponse({ ok: true, extracted: extractMultiTabData() });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to extract multi-tab content.'
        });
      }
      return false;
    }

    return false;
  });
})();
