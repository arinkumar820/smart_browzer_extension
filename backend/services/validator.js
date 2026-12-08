/**
 * Request, page-context, and model-response validation for Phase 1.
 * Treats all webpage data and model outputs as untrusted input.
 */

export const DEFAULT_MODEL = 'qwen3.5:4b';
export const MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MB (supports optional screenshot)
export const MAX_QUESTION_CHARS = 4000;
export const MAX_PAGE_TEXT_CHARS = 33000;
export const MAX_TITLE_CHARS = 500;
export const MAX_URL_CHARS = 2048;
export const MAX_HEADINGS = 30;
export const MAX_HISTORY_TURNS = 4;
export const MAX_SCREENSHOT_BASE64_CHARS = 7 * 1024 * 1024;
export const MAX_AGENT_ACTIONS = 10;
export const MAX_AGENT_RETRIES = 3;
export const MAX_AGENT_ELEMENTS = 80;

const ALLOWED_TASKS = new Set(['ask', 'summarize', 'extract']);
const ALLOWED_AGENT_ACTIONS = new Set(['click', 'type', 'scroll', 'navigate', 'wait', 'extract', 'finish']);
const ALLOWED_SCROLL_DIRECTIONS = new Set(['down', 'up', 'top', 'bottom']);
const EDITABLE_TAGS = new Set(['input', 'textarea', 'select']);
const MODEL_NAME_PATTERN = /^[a-zA-Z0-9._:/-]{1,100}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/=\r\n]+$/;
const SENSITIVE_FIELD_PATTERN = /(password|passcode|pin|cvv|cvc|card|credit|debit|iban|routing|ssn|secret|token|auth|otp)/i;
const SENSITIVE_ACTION_PATTERN = /(submit|send|register|sign\s*(?:in|up)|log\s*in|checkout|pay|buy|purchase|order|delete|remove|confirm|post|transfer|apply)/i;
const SEARCH_ACTION_PATTERN = /(search|find|lookup|filter|query)/i;
const DANGEROUS_CODE_PATTERN = /(<\s*script|javascript:|vbscript:|data:text\/html|\beval\s*\(|\bnew\s+Function\b|chrome:\/\/|file:\/\/)/i;

export class ValidationError extends Error {
  constructor(message, statusCode = 400, code = 'VALIDATION_ERROR') {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Strip ASCII control characters (except tab, LF, CR) and normalize line endings.
 */
export function sanitizeText(value, maxLength) {
  if (typeof value !== 'string') {
    return '';
  }
  const cleaned = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  if (maxLength && cleaned.length > maxLength) {
    return cleaned.slice(0, maxLength);
  }
  return cleaned;
}

/**
 * Validate that a webpage URL uses http: or https: and is within length limits.
 */
export function validatePageUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new ValidationError('page.url is required and must be a non-empty string.');
  }

  const trimmed = rawUrl.trim();
  if (trimmed.length > MAX_URL_CHARS) {
    throw new ValidationError(`page.url exceeds maximum length of ${MAX_URL_CHARS} characters.`);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('page.url must be a valid URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('page.url must use http:// or https:// protocol.', 400, 'INVALID_URL_PROTOCOL');
  }

  return parsed.toString();
}

/**
 * Validate and normalize an optional base64 screenshot payload.
 * Accepts raw base64 or a data:image/(png|jpeg|webp);base64,... URL.
 */
export function validateScreenshot(rawScreenshot) {
  if (rawScreenshot === undefined || rawScreenshot === null || rawScreenshot === '') {
    return null;
  }

  if (typeof rawScreenshot !== 'string') {
    throw new ValidationError('page.screenshot must be a base64 string.');
  }

  let base64 = rawScreenshot.trim();
  const dataUrlMatch = base64.match(/^data:image\/(?:png|jpeg|jpg|webp);base64,(.+)$/i);
  if (dataUrlMatch) {
    base64 = dataUrlMatch[1];
  } else if (base64.startsWith('data:')) {
    throw new ValidationError('page.screenshot data URL must be image/png, image/jpeg, or image/webp.');
  }

  base64 = base64.replace(/\s+/g, '');

  if (!base64) {
    return null;
  }

  if (base64.length > MAX_SCREENSHOT_BASE64_CHARS) {
    throw new ValidationError('page.screenshot exceeds maximum allowed size.', 413, 'SCREENSHOT_TOO_LARGE');
  }

  if (!BASE64_PATTERN.test(base64)) {
    throw new ValidationError('page.screenshot contains invalid base64 characters.');
  }

  return base64;
}

/**
 * Validate optional webpage metadata object.
 */
function validateMetadata(rawMeta) {
  if (rawMeta === undefined || rawMeta === null) {
    return {};
  }
  if (typeof rawMeta !== 'object' || Array.isArray(rawMeta)) {
    throw new ValidationError('page.metadata must be a plain object.');
  }

  const headings = Array.isArray(rawMeta.headings)
    ? rawMeta.headings
        .filter((item) => typeof item === 'string' && item.trim().length > 0)
        .slice(0, MAX_HEADINGS)
        .map((item) => sanitizeText(item.trim(), 200))
    : [];

  return {
    description: sanitizeText(rawMeta.description || '', 1000).trim(),
    author: sanitizeText(rawMeta.author || '', 200).trim(),
    publishedTime: sanitizeText(rawMeta.publishedTime || '', 100).trim(),
    language: sanitizeText(rawMeta.language || '', 32).trim(),
    canonicalUrl: sanitizeText(rawMeta.canonicalUrl || '', MAX_URL_CHARS).trim(),
    selectedText: sanitizeText(rawMeta.selectedText || '', 4000).trim(),
    headings,
    wordCount: Number.isFinite(rawMeta.wordCount) ? Math.max(0, Math.floor(rawMeta.wordCount)) : 0,
    linksCount: Number.isFinite(rawMeta.linksCount) ? Math.max(0, Math.floor(rawMeta.linksCount)) : 0,
    imageCount: Number.isFinite(rawMeta.imageCount) ? Math.max(0, Math.floor(rawMeta.imageCount)) : 0,
    canvasCount: Number.isFinite(rawMeta.canvasCount) ? Math.max(0, Math.floor(rawMeta.canvasCount)) : 0
  };
}

/**
 * Validate recent single-page chat history turns.
 */
function validateHistory(rawHistory) {
  if (rawHistory === undefined || rawHistory === null) {
    return [];
  }
  if (!Array.isArray(rawHistory)) {
    throw new ValidationError('history must be an array.');
  }

  const recent = rawHistory.slice(-MAX_HISTORY_TURNS);
  const validated = [];

  for (const turn of recent) {
    if (!turn || typeof turn !== 'object' || Array.isArray(turn)) {
      throw new ValidationError('Each history item must be an object.');
    }
    if (turn.role !== 'user' && turn.role !== 'assistant') {
      throw new ValidationError('history item role must be "user" or "assistant".');
    }
    if (typeof turn.content !== 'string') {
      throw new ValidationError('history item content must be a string.');
    }
    const content = sanitizeText(turn.content, 4000).trim();
    if (content) {
      validated.push({ role: turn.role, content });
    }
  }

  return validated;
}

/**
 * Validate incoming POST /api/analyze request body.
 */
export function validateAnalyzeRequest(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  const task = typeof payload.task === 'string' ? payload.task.trim().toLowerCase() : 'ask';
  if (!ALLOWED_TASKS.has(task)) {
    throw new ValidationError('task must be one of: ask, summarize, extract.');
  }

  const rawQuestion = typeof payload.question === 'string' ? payload.question : payload.prompt;
  const question = sanitizeText(rawQuestion || '', MAX_QUESTION_CHARS).trim();

  if (task === 'ask' && !question) {
    throw new ValidationError('question is required when task is "ask".');
  }
  if (task === 'extract' && !question) {
    throw new ValidationError('question is required when task is "extract" (specify what to extract).');
  }

  if (!payload.page || typeof payload.page !== 'object' || Array.isArray(payload.page)) {
    throw new ValidationError('page object is required.');
  }

  const url = validatePageUrl(payload.page.url);
  const title = sanitizeText(payload.page.title || '', MAX_TITLE_CHARS).trim() || '(Untitled Page)';
  const rawText = typeof payload.page.text === 'string' ? payload.page.text : '';
  const sanitizedText = sanitizeText(rawText);
  const textTruncated = sanitizedText.length > MAX_PAGE_TEXT_CHARS;
  const text = textTruncated ? sanitizedText.slice(0, MAX_PAGE_TEXT_CHARS) : sanitizedText;

  const screenshot = validateScreenshot(payload.page.screenshot);
  const metadata = validateMetadata(payload.page.metadata);
  const domStatus = payload.page.domStatus === 'insufficient' ? 'insufficient' : 'ok';

  if (!text.trim() && !screenshot && domStatus !== 'insufficient') {
    throw new ValidationError('Either page.text or page.screenshot must contain content.');
  }

  let model = DEFAULT_MODEL;
  if (payload.model !== undefined && payload.model !== null && payload.model !== '') {
    if (typeof payload.model !== 'string' || !MODEL_NAME_PATTERN.test(payload.model.trim())) {
      throw new ValidationError('Invalid model name format.');
    }
    model = payload.model.trim();
  }

  const history = validateHistory(payload.history);

  return {
    task,
    question,
    model,
    history,
    page: {
      url,
      title,
      text,
      textTruncated,
      domStatus,
      metadata,
      screenshot
    }
  };
}

/**
 * Validate and sanitize the structured response produced for Phase 1.
 * Phase 1 never permits executable browser actions.
 */
export function validateAgentResponse(rawContent, { usedScreenshot = false, model = DEFAULT_MODEL } = {}) {
  const cleaned = sanitizeText(typeof rawContent === 'string' ? rawContent : '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  const screenshotSignal = /\[NEEDS_SCREENSHOT\]/i.test(cleaned);
  const answer = cleaned.replace(/\[NEEDS_SCREENSHOT\]/gi, '').trim();

  return {
    answer: answer || 'I could not generate an answer from the current page content.',
    needsScreenshot: screenshotSignal && !usedScreenshot,
    usedScreenshot: Boolean(usedScreenshot),
    model,
    action: {
      type: 'none',
      allowedInPhase: 1
    }
  };
}

/**
 * Validate and sanitize DOM interactive elements observed for Phase 2.
 * Strips any sensitive field values (passwords, cards, tokens).
 */
function validateObservedElements(rawElements) {
  if (!Array.isArray(rawElements)) {
    return [];
  }

  return rawElements.slice(0, MAX_AGENT_ELEMENTS).flatMap((el) => {
    if (!el || typeof el !== 'object' || Array.isArray(el)) {
      return [];
    }

    const elementId = sanitizeText(el.elementId || '', 64).trim();
    const tag = sanitizeText(el.tag || '', 32).trim().toLowerCase();
    if (!elementId || !tag) {
      return [];
    }

    const type = sanitizeText(el.type || '', 32).trim().toLowerCase();
    const name = sanitizeText(el.name || '', 100).trim();
    const id = sanitizeText(el.id || '', 100).trim();
    const ariaLabel = sanitizeText(el.ariaLabel || '', 120).trim();
    const placeholder = sanitizeText(el.placeholder || '', 120).trim();
    const text = sanitizeText(el.text || '', 120).trim();
    const href = sanitizeText(el.href || '', 500).trim();

    const sensitive = Boolean(
      el.sensitive ||
      type === 'password' ||
      SENSITIVE_FIELD_PATTERN.test(`${name} ${id} ${ariaLabel} ${placeholder}`)
    );

    return [{
      elementId,
      tag,
      type,
      text,
      ariaLabel,
      placeholder,
      name,
      id,
      href: /^javascript:/i.test(href) ? '' : href,
      value: sensitive ? '' : sanitizeText(el.value || '', 200),
      visible: el.visible !== false,
      disabled: Boolean(el.disabled),
      contentEditable: Boolean(el.contentEditable),
      inForm: Boolean(el.inForm),
      isFormSubmit: Boolean(el.isFormSubmit),
      isSearchAction: Boolean(el.isSearchAction),
      sensitive
    }];
  });
}

/**
 * Validate incoming Phase 2 agent step request (OBSERVE -> THINK).
 */
export function validateAgentStepRequest(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  const instruction = sanitizeText(payload.instruction || '', 2000).trim();
  if (!instruction) {
    throw new ValidationError('instruction is required for browser automation.');
  }
  if (DANGEROUS_CODE_PATTERN.test(instruction)) {
    throw new ValidationError('Instruction contains disallowed script or restricted URL protocol.', 400, 'UNSAFE_INSTRUCTION');
  }

  const taskId = typeof payload.taskId === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(payload.taskId.trim())
    ? payload.taskId.trim()
    : '';

  const stepNumber = Number.isInteger(payload.stepNumber) ? payload.stepNumber : 1;
  if (stepNumber < 1 || stepNumber > MAX_AGENT_ACTIONS) {
    throw new ValidationError(`Maximum action limit (${MAX_AGENT_ACTIONS}) exceeded.`, 400, 'MAX_ACTIONS_EXCEEDED');
  }

  const retryCount = Number.isInteger(payload.retryCount) ? payload.retryCount : 0;
  if (retryCount < 0 || retryCount > MAX_AGENT_RETRIES) {
    throw new ValidationError(`Maximum retry limit (${MAX_AGENT_RETRIES}) exceeded.`, 400, 'MAX_RETRIES_EXCEEDED');
  }

  if (!payload.observation || typeof payload.observation !== 'object' || Array.isArray(payload.observation)) {
    throw new ValidationError('observation object is required.');
  }

  const obs = payload.observation;
  const url = validatePageUrl(obs.url);
  const title = sanitizeText(obs.title || '', MAX_TITLE_CHARS).trim() || '(Untitled Page)';
  const text = sanitizeText(obs.text || '', 6000);
  const viewportText = sanitizeText(obs.viewportText || '', 6000);
  const headings = Array.isArray(obs.headings)
    ? obs.headings.filter((h) => typeof h === 'string').slice(0, 30).map((h) => sanitizeText(h.trim(), 200))
    : [];
  const visibleHeadings = Array.isArray(obs.visibleHeadings)
    ? obs.visibleHeadings.filter((h) => typeof h === 'string').slice(0, 15).map((h) => sanitizeText(h.trim(), 200))
    : [];

  const scroll = obs.scroll && typeof obs.scroll === 'object'
    ? {
        x: Number.isFinite(obs.scroll.x) ? obs.scroll.x : 0,
        y: Number.isFinite(obs.scroll.y) ? obs.scroll.y : 0,
        maxY: Number.isFinite(obs.scroll.maxY) ? obs.scroll.maxY : 0,
        viewportHeight: Number.isFinite(obs.scroll.viewportHeight) ? obs.scroll.viewportHeight : 0,
        scrollHeight: Number.isFinite(obs.scroll.scrollHeight) ? obs.scroll.scrollHeight : 0,
        atTop: Boolean(obs.scroll.atTop),
        atBottom: Boolean(obs.scroll.atBottom)
      }
    : { x: 0, y: 0, maxY: 0, viewportHeight: 0, scrollHeight: 0, atTop: true, atBottom: true };

  const elements = validateObservedElements(obs.elements);

  let model = DEFAULT_MODEL;
  if (payload.model !== undefined && payload.model !== null && payload.model !== '') {
    if (typeof payload.model !== 'string' || !MODEL_NAME_PATTERN.test(payload.model.trim())) {
      throw new ValidationError('Invalid model name format.');
    }
    model = payload.model.trim();
  }

  const stepHistory = Array.isArray(payload.stepHistory)
    ? payload.stepHistory.slice(-MAX_AGENT_ACTIONS).map((item) => ({
        action: item?.action && typeof item.action === 'object' ? item.action : {},
        ok: Boolean(item?.ok),
        detail: sanitizeText(item?.detail || '', 400)
      }))
    : [];

  const lastActionResult = payload.lastActionResult && typeof payload.lastActionResult === 'object'
    ? {
        ok: Boolean(payload.lastActionResult.ok),
        detail: sanitizeText(payload.lastActionResult.detail || '', 500),
        extractedData: sanitizeText(payload.lastActionResult.extractedData || '', 2000)
      }
    : null;

  return {
    taskId,
    instruction,
    stepNumber,
    retryCount,
    model,
    stepHistory,
    lastActionResult,
    observation: {
      url,
      title,
      text,
      viewportText,
      headings,
      visibleHeadings,
      scroll,
      elements
    }
  };
}

function extractJsonObject(rawText) {
  const cleaned = sanitizeText(typeof rawText === 'string' ? rawText : '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?\s*([\s\S]*?)```/gi, '$1')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    throw new ValidationError('Model did not return valid JSON action output.', 422, 'MALFORMED_MODEL_ACTION');
  }
}

function assertNoDangerousStrings(obj) {
  for (const val of Object.values(obj)) {
    if (typeof val === 'string' && DANGEROUS_CODE_PATTERN.test(val)) {
      throw new ValidationError('Model proposed unsafe script or disallowed protocol.', 400, 'UNSAFE_ACTION_BLOCKED');
    }
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      assertNoDangerousStrings(val);
    }
  }
}

/**
 * Parse and strictly validate a Phase 2 LLM-proposed browser action against observed elements & safety rules.
 */
export function parseAndValidateProposedAction(rawContent, observation) {
  const parsed = extractJsonObject(rawContent);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ValidationError('Proposed action must be a JSON object.', 422, 'MALFORMED_MODEL_ACTION');
  }

  assertNoDangerousStrings(parsed);

  const action = typeof parsed.action === 'string' ? parsed.action.trim().toLowerCase() : '';
  if (!ALLOWED_AGENT_ACTIONS.has(action)) {
    throw new ValidationError(`Unsupported or disallowed action "${action || 'empty'}".`, 400, 'UNSUPPORTED_ACTION');
  }

  const reason = sanitizeText(parsed.reason || '', 400).trim() || 'Requested step.';
  const elementMap = new Map((observation?.elements || []).map((el) => [el.elementId, el]));

  if (action === 'finish') {
    const message = sanitizeText(parsed.message || parsed.answer || '', 4000).trim();
    if (!message) {
      throw new ValidationError('finish action requires a non-empty message.', 422, 'INVALID_ACTION_PARAMS');
    }
    return {
      action: 'finish',
      message,
      reason,
      requiresApproval: false
    };
  }

  if (action === 'scroll') {
    const direction = typeof parsed.direction === 'string' && ALLOWED_SCROLL_DIRECTIONS.has(parsed.direction.trim().toLowerCase())
      ? parsed.direction.trim().toLowerCase()
      : 'down';
    const rawAmount = Number(parsed.amount);
    const amount = Number.isFinite(rawAmount) ? Math.min(2000, Math.max(100, Math.round(rawAmount))) : 600;
    const elementId = parsed.target?.elementId ? sanitizeText(parsed.target.elementId, 64).trim() : '';

    if (elementId && !elementMap.has(elementId)) {
      throw new ValidationError(`Target element "${elementId}" not found in current observation.`, 422, 'INVALID_TARGET');
    }

    return {
      action: 'scroll',
      direction,
      amount,
      ...(elementId ? { target: { elementId } } : {}),
      reason,
      requiresApproval: false
    };
  }

  if (action === 'wait') {
    const rawDuration = Number(parsed.durationMs);
    const durationMs = Number.isFinite(rawDuration) ? Math.min(5000, Math.max(100, Math.round(rawDuration))) : 800;
    const targetText = sanitizeText(parsed.target?.text || '', 120).trim();
    const elementId = parsed.target?.elementId ? sanitizeText(parsed.target.elementId, 64).trim() : '';

    return {
      action: 'wait',
      durationMs,
      ...(elementId || targetText ? { target: { ...(elementId ? { elementId } : {}), ...(targetText ? { text: targetText } : {}) } } : {}),
      reason,
      requiresApproval: false
    };
  }

  if (action === 'extract') {
    const query = sanitizeText(parsed.query || parsed.reason || '', 500).trim();
    if (!query) {
      throw new ValidationError('extract action requires a query.', 422, 'INVALID_ACTION_PARAMS');
    }
    const elementId = parsed.target?.elementId ? sanitizeText(parsed.target.elementId, 64).trim() : '';
    if (elementId && !elementMap.has(elementId)) {
      throw new ValidationError(`Target element "${elementId}" not found in current observation.`, 422, 'INVALID_TARGET');
    }
    return {
      action: 'extract',
      query,
      ...(elementId ? { target: { elementId } } : {}),
      reason,
      requiresApproval: false
    };
  }

  if (action === 'navigate') {
    const url = validatePageUrl(parsed.url);
    return {
      action: 'navigate',
      url,
      reason,
      requiresApproval: true,
      approvalReason: `Navigate to external or new URL: ${url}`
    };
  }

  // click and type require an observed, visible, non-sensitive element
  const elementId = typeof parsed.target?.elementId === 'string' ? parsed.target.elementId.trim() : '';
  if (!elementId || !elementMap.has(elementId)) {
    throw new ValidationError(`Target element "${elementId || 'missing'}" is not present in the current page observation.`, 422, 'INVALID_TARGET');
  }

  const targetEl = elementMap.get(elementId);
  if (!targetEl.visible || targetEl.disabled) {
    throw new ValidationError(`Target element "${elementId}" is invisible or disabled.`, 422, 'INVALID_TARGET');
  }

  if (targetEl.sensitive) {
    throw new ValidationError(`Refusing interaction with sensitive field "${elementId}".`, 403, 'SENSITIVE_TARGET_FORBIDDEN');
  }

  if (action === 'type') {
    if (!EDITABLE_TAGS.has(targetEl.tag) && !targetEl.contentEditable) {
      throw new ValidationError(`Element "${elementId}" (<${targetEl.tag}>) is not an editable input field.`, 422, 'INVALID_TARGET');
    }
    if (targetEl.type === 'hidden' || targetEl.type === 'file') {
      throw new ValidationError(`Cannot type into "${targetEl.type}" input "${elementId}".`, 403, 'SENSITIVE_TARGET_FORBIDDEN');
    }
    if (typeof parsed.value !== 'string') {
      throw new ValidationError('type action requires a string "value".', 422, 'INVALID_ACTION_PARAMS');
    }
    const value = sanitizeText(parsed.value, 1000);
    return {
      action: 'type',
      target: {
        elementId,
        text: targetEl.placeholder || targetEl.ariaLabel || targetEl.name || elementId
      },
      value,
      reason,
      requiresApproval: false
    };
  }

  // action === 'click'
  const labelText = `${targetEl.text} ${targetEl.ariaLabel} ${targetEl.name} ${targetEl.id}`.trim();
  const isSensitiveSubmit =
    (targetEl.isFormSubmit && !targetEl.isSearchAction) ||
    (SENSITIVE_ACTION_PATTERN.test(labelText) && !SEARCH_ACTION_PATTERN.test(labelText));

  const requiresApproval = Boolean(parsed.requiresApproval) || isSensitiveSubmit;
  const approvalReason = requiresApproval
    ? `Confirm sensitive action or form submission: "${targetEl.text || targetEl.ariaLabel || elementId}".`
    : undefined;

  return {
    action: 'click',
    target: {
      elementId,
      text: targetEl.text || targetEl.ariaLabel || targetEl.placeholder || elementId
    },
    reason,
    requiresApproval,
    ...(approvalReason ? { approvalReason } : {})
  };
}

/**
 * Validate incoming POST /api/multi-tab/analyze request payload (Phase 3).
 * Rejects invalid URLs, duplicate tab IDs, > 5 tabs, or empty source lists.
 */
export function validateMultiTabAnalyzeRequest(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  const task = sanitizeText(payload.task || payload.question || '', 2000).trim();
  if (!task) {
    throw new ValidationError('task is required for multi-tab analysis.');
  }
  if (DANGEROUS_CODE_PATTERN.test(task)) {
    throw new ValidationError('task contains disallowed script or restricted URL protocol.', 400, 'UNSAFE_INSTRUCTION');
  }

  if (!Array.isArray(payload.sources) || payload.sources.length === 0) {
    throw new ValidationError('sources must be a non-empty array of selected tabs.');
  }
  if (payload.sources.length > 5) {
    throw new ValidationError('Maximum 5 selected tabs are allowed per multi-tab research request.', 400, 'MAX_TABS_EXCEEDED');
  }

  let model = DEFAULT_MODEL;
  if (payload.model !== undefined && payload.model !== null && payload.model !== '') {
    if (typeof payload.model !== 'string' || !MODEL_NAME_PATTERN.test(payload.model.trim())) {
      throw new ValidationError('Invalid model name format.');
    }
    model = payload.model.trim();
  }

  const seenTabIds = new Set();
  const sources = payload.sources.map((src, index) => {
    if (!src || typeof src !== 'object' || Array.isArray(src)) {
      throw new ValidationError(`sources[${index}] must be an object.`);
    }

    const tabId = Number(src.tabId);
    if (!Number.isInteger(tabId) || tabId < 0) {
      throw new ValidationError(`sources[${index}].tabId must be a non-negative integer.`);
    }
    if (seenTabIds.has(tabId)) {
      throw new ValidationError(`Duplicate tabId ${tabId} in sources.`);
    }
    seenTabIds.add(tabId);

    const url = validatePageUrl(src.url);
    const title = sanitizeText(src.title || '', MAX_TITLE_CHARS).trim() || '(Untitled Tab)';
    const content = sanitizeText(src.content || src.text || '', 20000);
    if (!content.trim() && (!Array.isArray(src.headings) || src.headings.length === 0)) {
      throw new ValidationError(`sources[${index}] (Tab ${tabId}) has no extractable content.`);
    }

    const headings = Array.isArray(src.headings)
      ? src.headings.filter((h) => typeof h === 'string').slice(0, 20).map((h) => sanitizeText(h, 200))
      : [];

    const links = Array.isArray(src.links)
      ? src.links
          .filter((l) => l && typeof l.url === 'string' && /^https?:\/\//i.test(l.url))
          .slice(0, 15)
          .map((l) => ({
            text: sanitizeText(l.text || '', 100),
            url: sanitizeText(l.url, 300)
          }))
      : [];

    const metadata = validateMetadata(src.metadata);
    const extractedAt = typeof src.extractedAt === 'string' ? sanitizeText(src.extractedAt, 64) : new Date().toISOString();

    return {
      tabId,
      title,
      url,
      content,
      headings,
      links,
      metadata,
      extractedAt,
      stale: Boolean(src.stale),
      truncated: Boolean(src.truncated)
    };
  });

  return { task, model, sources };
}
