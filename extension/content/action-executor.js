/**
 * Phase 2 Action Executor Content Script (content/action-executor.js).
 * Executes strictly validated browser actions on the active DOM without eval or arbitrary JS.
 */

(() => {
  if (window.__LOCAL_BROWSER_AI_ACTION_EXECUTOR__) {
    return;
  }
  window.__LOCAL_BROWSER_AI_ACTION_EXECUTOR__ = true;

  const SENSITIVE_PATTERN = /(password|passcode|pin|cvv|cvc|card|credit|debit|iban|routing|ssn|secret|token|auth|otp)/i;

  function findElementById(elementId) {
    if (!elementId || typeof elementId !== 'string') {
      return null;
    }
    return document.querySelector(`[data-lba-id="${CSS.escape(elementId)}"]`);
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function isSensitiveElement(el) {
    const type = (el.getAttribute('type') || '').toLowerCase();
    const meta = `${el.getAttribute('name') || ''} ${el.id || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`;
    return type === 'password' || SENSITIVE_PATTERN.test(meta);
  }

  function setInputValue(el, value) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'select') {
      const match = Array.from(el.options).find(
        (opt) => opt.value === value || opt.text.trim().toLowerCase() === value.trim().toLowerCase()
      );
      if (!match) {
        throw new Error(`Option "${value}" not found in select element.`);
      }
      el.value = match.value;
    } else if (el.isContentEditable) {
      el.textContent = value;
    } else {
      const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor?.set) {
        descriptor.set.call(el, value);
      } else {
        el.value = value;
      }
    }

    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function executeClick(action) {
    const el = findElementById(action.target?.elementId);
    if (!el || !isElementVisible(el)) {
      return { ok: false, detail: `Element "${action.target?.elementId}" is no longer visible on the page.` };
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
      return { ok: false, detail: `Element "${action.target?.elementId}" is disabled.` };
    }
    if (isSensitiveElement(el)) {
      return { ok: false, detail: 'Refused to interact with sensitive element.' };
    }

    const href = el.getAttribute('href') || '';
    if (/^javascript:/i.test(href.trim())) {
      return { ok: false, detail: 'Refused javascript: link.' };
    }

    el.scrollIntoView({ behavior: 'instant', block: 'center' });
    el.focus({ preventScroll: true });
    el.click();

    const label = (el.innerText || el.getAttribute('aria-label') || el.value || action.target?.elementId)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);

    return {
      ok: true,
      action: 'click',
      detail: `Clicked "${label}".`
    };
  }

  function executeType(action) {
    const el = findElementById(action.target?.elementId);
    if (!el || !isElementVisible(el)) {
      return { ok: false, detail: `Input "${action.target?.elementId}" is no longer visible.` };
    }
    if (el.disabled || el.readOnly) {
      return { ok: false, detail: `Input "${action.target?.elementId}" is disabled or read-only.` };
    }
    if (isSensitiveElement(el)) {
      return { ok: false, detail: 'Refused typing into sensitive field.' };
    }

    el.scrollIntoView({ behavior: 'instant', block: 'center' });
    el.focus({ preventScroll: true });
    setInputValue(el, action.value);

    return {
      ok: true,
      action: 'type',
      detail: `Entered "${action.value}" into ${action.target?.text || action.target?.elementId}.`
    };
  }

  async function executeScroll(action) {
    const beforeY = Math.round(window.scrollY || 0);
    const maxY = Math.max(0, (document.documentElement.scrollHeight || 0) - (window.innerHeight || 0));

    if (action.target?.elementId) {
      const el = findElementById(action.target.elementId);
      if (!el) {
        return { ok: false, detail: `Target "${action.target.elementId}" not found for scrolling.` };
      }
      el.scrollIntoView({ behavior: 'instant', block: 'center' });
    } else if (action.direction === 'top') {
      window.scrollTo(0, 0);
    } else if (action.direction === 'bottom') {
      window.scrollTo(0, maxY);
    } else if (action.direction === 'up') {
      window.scrollBy(0, -(action.amount || 600));
    } else {
      window.scrollBy(0, action.amount || 600);
    }

    await new Promise((resolve) => setTimeout(resolve, 150));
    const afterY = Math.round(window.scrollY || 0);

    return {
      ok: true,
      action: 'scroll',
      detail: `Scrolled ${action.direction || 'down'} from ${beforeY}px to ${afterY}px (max ${Math.round(maxY)}px).`
    };
  }

  async function executeWait(action) {
    const duration = Math.min(5000, Math.max(100, Number(action.durationMs) || 800));
    const targetText = action.target?.text;
    const elementId = action.target?.elementId;

    if (!targetText && !elementId) {
      await new Promise((resolve) => setTimeout(resolve, duration));
      return { ok: true, action: 'wait', detail: `Waited ${duration}ms.` };
    }

    const deadline = Date.now() + duration;
    while (Date.now() < deadline) {
      if (elementId && isElementVisible(findElementById(elementId))) {
        return { ok: true, action: 'wait', detail: `Element ${elementId} is visible.` };
      }
      if (targetText && (document.body?.innerText || '').includes(targetText)) {
        return { ok: true, action: 'wait', detail: `Text "${targetText}" appeared.` };
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    return { ok: false, detail: `Timed out waiting ${duration}ms for target.` };
  }

  function executeExtract(action) {
    if (action.target?.elementId) {
      const el = findElementById(action.target.elementId);
      if (!el) {
        return { ok: false, detail: `Element "${action.target.elementId}" not found for extraction.` };
      }
      const extractedData = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
      return {
        ok: true,
        action: 'extract',
        extractedData,
        detail: `Extracted text from ${action.target.elementId}.`
      };
    }

    const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
      .filter((h) => isElementVisible(h))
      .map((h) => (h.innerText || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 20);

    const bodySnippet = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2500);
    const extractedData = `Headings: ${headings.join(' | ')}\n\nPage Text:\n${bodySnippet}`;

    return {
      ok: true,
      action: 'extract',
      extractedData,
      detail: `Extracted headings and visible text for "${action.query}".`
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'EXECUTE_ACTION') {
      return false;
    }

    (async () => {
      const action = message.action || {};
      switch (action.action) {
        case 'click':
          return executeClick(action);
        case 'type':
          return executeType(action);
        case 'scroll':
          return await executeScroll(action);
        case 'wait':
          return await executeWait(action);
        case 'extract':
          return executeExtract(action);
        default:
          return { ok: false, detail: `Unsupported executor action "${action.action}".` };
      }
    })()
      .then(sendResponse)
      .catch((err) => {
        sendResponse({
          ok: false,
          detail: err instanceof Error ? err.message : 'Action execution failed.'
        });
      });

    return true;
  });
})();
