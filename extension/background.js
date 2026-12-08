/**
 * Background Service Worker for Local Browser AI (Phase 1 + Phase 2 + Phase 3).
 * Coordinates Chrome Side Panel, Phase 1 DOM/screenshot analysis,
 * Phase 2 browser automation loop, and Phase 3 multi-tab research.
 */

import { createTabManager, isEligibleTabUrl, MAX_SELECTED_TABS } from './tab-manager.js';

const BACKEND_BASE_URL = 'http://127.0.0.1:8787';
const MAX_AGENT_ACTIONS = 10;
const MAX_AGENT_RETRIES = 3;
const ACTION_TIMEOUT_MS = 10000;
const EXTRACTION_TIMEOUT_MS = 8000;

let activeAgentTask = null;
let activeMultiTabTask = null;
let activeAutonomousRuntime = null;
const tabManager = createTabManager({ maxTabs: MAX_SELECTED_TABS });

function configureSidePanel() {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanel();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanel();
});

configureSidePanel();

function isRestrictedPageUrl(url) {
  if (!url || typeof url !== 'string') {
    return true;
  }
  const lower = url.toLowerCase();
  return (
    (!lower.startsWith('http://') && !lower.startsWith('https://')) ||
    lower.startsWith('https://chromewebstore.google.com') ||
    lower.startsWith('https://chrome.google.com/webstore')
  );
}

function isPermissionError(errorMessage = '') {
  return /cannot access contents of|missing host permission|permission|not allowed/i.test(errorMessage);
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  if (!tab || typeof tab.id !== 'number') {
    throw new Error('No active browser tab found.');
  }
  return tab;
}

async function injectAndMessage(tabId, file, message) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: [file]
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (isPermissionError(msg)) {
      const permissionErr = new Error(
        'Permission required to read this tab. Click "Allow Page Access" or click the extension toolbar icon on this tab.'
      );
      permissionErr.needsPermission = true;
      throw permissionErr;
    }
    throw new Error(`Unable to inject ${file}: ${msg}`);
  }

  return await chrome.tabs.sendMessage(tabId, message);
}

async function extractDomFromTab(tabId) {
  try {
    const response = await injectAndMessage(tabId, 'content.js', { type: 'EXTRACT_PAGE_CONTENT' });
    if (!response?.ok || !response.page) {
      throw new Error(response?.error || 'Failed to read webpage content.');
    }
    return { ok: true, page: response.page };
  } catch (err) {
    if (err?.needsPermission) {
      return { ok: false, needsPermission: true, error: err.message };
    }
    throw err;
  }
}

async function captureVisibleTabScreenshot(windowId) {
  try {
    return await chrome.tabs.captureVisibleTab(windowId, {
      format: 'jpeg',
      quality: 65
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isPermissionError(message)) {
      const permissionErr = new Error(
        'Screenshot capture requires tab access. Click "Allow Page Access" or click the extension toolbar icon on this tab.'
      );
      permissionErr.needsPermission = true;
      throw permissionErr;
    }
    throw new Error(`Screenshot capture failed: ${message}`);
  }
}

async function postJsonToBackend(path, payload, signal) {
  let response;
  try {
    response = await fetch(`${BACKEND_BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      const abortErr = new Error('Task stopped by user.');
      abortErr.cancelled = true;
      throw abortErr;
    }
    throw new Error(
      'Local backend is unreachable at http://127.0.0.1:8787. Start the Node.js backend first.'
    );
  }

  const json = await response.json().catch(() => null);
  if (!response.ok || !json?.ok) {
    throw new Error(json?.error?.message || `Backend error (HTTP ${response.status}).`);
  }

  return json.data ?? json;
}

async function handleGetHealth() {
  try {
    const response = await fetch(`${BACKEND_BASE_URL}/health`, { method: 'GET' });
    const json = await response.json();
    return { ok: true, health: json };
  } catch {
    return {
      ok: false,
      error: 'Local backend offline (http://127.0.0.1:8787)'
    };
  }
}

async function handleGetActiveTab() {
  try {
    const tab = await getActiveTab();
    return {
      ok: true,
      tab: {
        id: tab.id,
        title: tab.title || '(Untitled Tab)',
        url: tab.url || '',
        restricted: isRestrictedPageUrl(tab.url)
      }
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not inspect active tab.'
    };
  }
}

async function handleRunPageTask(request) {
  const tab = await getActiveTab();

  if (isRestrictedPageUrl(tab.url)) {
    return {
      ok: false,
      error: 'Chrome restricts extensions from reading internal browser pages (chrome://, about:, or Chrome Web Store). Open a regular http(s) webpage and try again.'
    };
  }

  const extraction = await extractDomFromTab(tab.id);
  if (!extraction.ok) {
    return extraction;
  }

  const page = extraction.page;
  let capturedScreenshot = false;

  if (request.includeScreenshot || (request.autoScreenshot !== false && page.domStatus === 'insufficient')) {
    page.screenshot = await captureVisibleTabScreenshot(tab.windowId);
    capturedScreenshot = true;
  }

  const basePayload = {
    task: request.task || 'ask',
    question: request.question || '',
    history: Array.isArray(request.history) ? request.history : [],
    page
  };

  let data = await postJsonToBackend('/api/analyze', basePayload);

  if (data.needsScreenshot && !capturedScreenshot && request.autoScreenshot !== false) {
    page.screenshot = await captureVisibleTabScreenshot(tab.windowId);
    capturedScreenshot = true;
    data = await postJsonToBackend('/api/analyze', {
      ...basePayload,
      page
    });
  }

  return {
    ok: true,
    data,
    pageMeta: {
      title: page.title,
      url: page.url,
      wordCount: page.metadata?.wordCount || 0,
      domStatus: page.domStatus,
      usedScreenshot: Boolean(data.usedScreenshot || capturedScreenshot)
    }
  };
}

// --- Phase 2: Browser Automation Orchestration ---

function serializeAgentState(task) {
  if (!task) return null;
  return {
    taskId: task.taskId,
    tabId: task.tabId,
    instruction: task.instruction,
    status: task.status,
    phaseLabel: task.phaseLabel,
    stepNumber: task.stepNumber,
    maxActions: MAX_AGENT_ACTIONS,
    retryCount: task.retryCount,
    maxRetries: MAX_AGENT_RETRIES,
    currentAction: task.currentAction,
    pendingAction: task.pendingAction,
    steps: task.steps,
    finalMessage: task.finalMessage,
    error: task.error
  };
}

function broadcastAgentState(task) {
  const snapshot = serializeAgentState(task);
  chrome.runtime.sendMessage({ type: 'AGENT_STATUS_UPDATE', state: snapshot }).catch(() => {});
}

async function observeTab(tabId) {
  const response = await injectAndMessage(tabId, 'content/page-reader.js', { type: 'OBSERVE_PAGE' });
  if (!response?.ok || !response.observation) {
    throw new Error(response?.error || 'Failed to observe webpage DOM.');
  }
  return response.observation;
}

function waitForTabSettled(tabId, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };

    const onUpdated = (updatedTabId, info) => {
      if (updatedTabId === tabId && info.status === 'complete') {
        setTimeout(finish, 150);
      }
    };

    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);

    chrome.tabs.get(tabId).then((tab) => {
      if (tab?.status === 'complete') {
        // Give links a brief moment to initiate navigation if clicked just now.
        setTimeout(() => {
          chrome.tabs.get(tabId).then((laterTab) => {
            if (laterTab?.status === 'complete') {
              finish();
            }
          }).catch(finish);
        }, 250);
      }
    }).catch(finish);
  });
}

async function executeValidatedAction(tabId, action) {
  const timeoutPromise = new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`Action "${action.action}" timed out after ${ACTION_TIMEOUT_MS / 1000}s.`)), ACTION_TIMEOUT_MS)
  );

  const runPromise = (async () => {
    if (action.action === 'navigate') {
      await chrome.tabs.update(tabId, { url: action.url });
      await waitForTabSettled(tabId, 6000);
      return { ok: true, action: 'navigate', detail: `Navigated to ${action.url}.` };
    }

    const result = await injectAndMessage(tabId, 'content/action-executor.js', {
      type: 'EXECUTE_ACTION',
      action
    });

    if (action.action === 'click' && result?.ok) {
      await waitForTabSettled(tabId, 5000);
    }

    return result || { ok: false, detail: 'No response from action executor.' };
  })();

  return await Promise.race([runPromise, timeoutPromise]);
}

function waitForUserApproval(task, proposedAction) {
  return new Promise((resolve) => {
    task.status = 'awaiting_approval';
    task.phaseLabel = 'Waiting for user confirmation';
    task.pendingAction = proposedAction;
    task.approvalResolver = resolve;
    broadcastAgentState(task);
  });
}

async function runAgentLoop(task) {
  try {
    while (!task.cancelled && task.stepNumber < MAX_AGENT_ACTIONS) {
      task.stepNumber += 1;
      task.status = 'running';
      task.phaseLabel = 'Observing webpage...';
      task.pendingAction = null;
      broadcastAgentState(task);

      const currentTab = await chrome.tabs.get(task.tabId);
      if (isRestrictedPageUrl(currentTab?.url)) {
        throw new Error('Navigation entered a restricted browser page. Automation stopped for safety.');
      }

      const observation = await observeTab(task.tabId);
      if (task.cancelled) break;

      task.phaseLabel = 'Thinking (local Ollama)...';
      broadcastAgentState(task);

      const stepHistoryForBackend = task.steps.map((s) => ({
        action: s.action,
        ok: s.ok,
        detail: s.detail
      }));

      let plan;
      try {
        plan = await postJsonToBackend(
          '/api/agent/step',
          {
            taskId: task.taskId,
            instruction: task.instruction,
            stepNumber: task.stepNumber,
            retryCount: task.retryCount,
            observation,
            stepHistory: stepHistoryForBackend,
            lastActionResult: task.lastActionResult
          },
          task.abortController.signal
        );
      } catch (err) {
        if (err?.cancelled || task.cancelled) break;
        task.retryCount += 1;
        task.lastActionResult = {
          ok: false,
          detail: err instanceof Error ? err.message : 'Model planning/validation failed.'
        };
        task.steps.push({
          stepNumber: task.stepNumber,
          action: { action: 'validate' },
          ok: false,
          detail: task.lastActionResult.detail
        });
        if (task.retryCount > MAX_AGENT_RETRIES) {
          throw new Error(`Stopped after ${MAX_AGENT_RETRIES} recoverable validation/planning failures: ${task.lastActionResult.detail}`);
        }
        continue;
      }

      if (task.cancelled) break;

      const proposed = plan.proposedAction;
      task.currentAction = proposed;

      if (proposed.action === 'finish') {
        task.steps.push({
          stepNumber: task.stepNumber,
          action: proposed,
          ok: true,
          detail: proposed.message
        });
        task.status = 'completed';
        task.phaseLabel = 'Task completed';
        task.finalMessage = proposed.message;
        task.currentAction = null;
        broadcastAgentState(task);
        return;
      }

      if (proposed.requiresApproval) {
        const approved = await waitForUserApproval(task, proposed);
        task.pendingAction = null;
        task.approvalResolver = null;

        if (!approved || task.cancelled) {
          task.status = 'cancelled';
          task.phaseLabel = 'Cancelled by user';
          task.finalMessage = 'Sensitive action was not approved. Task stopped safely.';
          broadcastAgentState(task);
          return;
        }
      }

      task.status = 'running';
      task.phaseLabel = `Executing ${proposed.action}...`;
      broadcastAgentState(task);

      const execResult = await executeValidatedAction(task.tabId, proposed);
      if (task.cancelled) break;

      task.phaseLabel = 'Verifying outcome...';
      broadcastAgentState(task);

      if (!execResult.ok) {
        task.retryCount += 1;
      }

      task.lastActionResult = execResult;
      task.steps.push({
        stepNumber: task.stepNumber,
        action: proposed,
        ok: Boolean(execResult.ok),
        detail: execResult.detail || '',
        extractedData: execResult.extractedData || ''
      });
      broadcastAgentState(task);

      if (!execResult.ok && task.retryCount > MAX_AGENT_RETRIES) {
        throw new Error(`Stopped after ${MAX_AGENT_RETRIES} execution failures: ${execResult.detail}`);
      }
    }

    if (task.cancelled) {
      task.status = 'cancelled';
      task.phaseLabel = 'Stopped by user';
      task.finalMessage = task.finalMessage || 'Task stopped by user.';
      broadcastAgentState(task);
      return;
    }

    task.status = 'failed';
    task.phaseLabel = 'Iteration limit reached';
    task.error = `Reached maximum limit of ${MAX_AGENT_ACTIONS} actions without finishing.`;
    broadcastAgentState(task);
  } catch (err) {
    if (task.cancelled || err?.cancelled) {
      task.status = 'cancelled';
      task.phaseLabel = 'Stopped by user';
      task.finalMessage = 'Task stopped by user.';
    } else {
      task.status = 'error';
      task.phaseLabel = 'Error';
      task.error = err instanceof Error ? err.message : 'Browser automation failed.';
      task.needsPermission = Boolean(err?.needsPermission);
    }
    broadcastAgentState(task);
  }
}

async function handleStartAgentTask(request) {
  const instruction = typeof request?.instruction === 'string' ? request.instruction.trim() : '';
  if (!instruction) {
    return { ok: false, error: 'Please enter an automation instruction.' };
  }

  const tab = await getActiveTab();
  if (isRestrictedPageUrl(tab.url)) {
    return {
      ok: false,
      error: 'Chrome restricts extensions from automating internal browser pages (chrome://, about:, or Chrome Web Store).'
    };
  }

  // Verify tab permission upfront via initial observation before starting the loop.
  try {
    await observeTab(tab.id);
  } catch (err) {
    return {
      ok: false,
      needsPermission: Boolean(err?.needsPermission),
      error: err instanceof Error ? err.message : 'Cannot access active tab.'
    };
  }

  if (activeAgentTask && (activeAgentTask.status === 'running' || activeAgentTask.status === 'awaiting_approval')) {
    activeAgentTask.cancelled = true;
    activeAgentTask.abortController?.abort();
    activeAgentTask.approvalResolver?.(false);
  }

  const task = {
    taskId: `task_${Date.now()}`,
    tabId: tab.id,
    instruction,
    status: 'running',
    phaseLabel: 'Starting task...',
    stepNumber: 0,
    retryCount: 0,
    currentAction: null,
    pendingAction: null,
    approvalResolver: null,
    lastActionResult: null,
    steps: [],
    finalMessage: '',
    error: '',
    cancelled: false,
    abortController: new AbortController()
  };

  activeAgentTask = task;
  broadcastAgentState(task);
  runAgentLoop(task);

  return { ok: true, state: serializeAgentState(task) };
}

async function handleStopAgentTask() {
  if (!activeAgentTask) {
    return { ok: true, state: null };
  }

  activeAgentTask.cancelled = true;
  activeAgentTask.status = 'cancelled';
  activeAgentTask.phaseLabel = 'Stopping...';
  activeAgentTask.abortController?.abort();
  activeAgentTask.approvalResolver?.(false);
  broadcastAgentState(activeAgentTask);

  postJsonToBackend('/api/agent/cancel', { taskId: activeAgentTask.taskId }).catch(() => {});
  return { ok: true, state: serializeAgentState(activeAgentTask) };
}

function handleApprovalDecision(approved) {
  if (!activeAgentTask || activeAgentTask.status !== 'awaiting_approval' || !activeAgentTask.approvalResolver) {
    return { ok: false, error: 'No action is awaiting confirmation.' };
  }
  activeAgentTask.approvalResolver(Boolean(approved));
  return { ok: true, state: serializeAgentState(activeAgentTask) };
}

// --- Phase 3: Multi-Tab Intelligence ---

chrome.tabs.onRemoved.addListener((tabId) => {
  const wasTracked = tabManager.handleTabRemoved(tabId);
  if (wasTracked) {
    postJsonToBackend('/api/tabs/context', { action: 'remove', tabId }).catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  const update = tabManager.handleTabUpdated(tabId, changeInfo);
  if (update.affected) {
    postJsonToBackend('/api/tabs/context', {
      action: 'mark_stale',
      tabId,
      url: update.url
    }).catch(() => {});
  }
});

function serializeMultiTabState(task) {
  if (!task) return null;
  return {
    taskId: task.taskId,
    instruction: task.instruction,
    status: task.status,
    progressText: task.progressText,
    extractedCount: task.extractedCount,
    totalTabs: task.totalTabs,
    sources: task.sources,
    analysis: task.analysis,
    truncated: task.truncated,
    model: task.model,
    timings: task.timings,
    error: task.error,
    needsPermission: Boolean(task.needsPermission)
  };
}

function broadcastMultiTabState(task) {
  chrome.runtime.sendMessage({
    type: 'MULTI_TAB_STATUS_UPDATE',
    state: serializeMultiTabState(task)
  }).catch(() => {});
}

async function extractTabWithTimeout(tabId) {
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`Timed out extracting tab ${tabId}.`)), EXTRACTION_TIMEOUT_MS)
  );
  const run = (async () => {
    const res = await injectAndMessage(tabId, 'content/page-reader.js', { type: 'EXTRACT_MULTI_TAB' });
    if (!res?.ok || !res.extracted) {
      throw new Error(res?.error || `Failed to extract content from tab ${tabId}.`);
    }
    return res.extracted;
  })();
  return await Promise.race([run, timeout]);
}

async function handleGetEligibleTabs() {
  const tabs = await tabManager.listEligibleTabs();
  return {
    ok: true,
    tabs,
    selectedTabIds: tabManager.getSelectedTabIds(),
    maxTabs: tabManager.maxTabs
  };
}

async function handleSetTabSelection(payload) {
  if (Array.isArray(payload?.tabIds)) {
    tabManager.setSelection(payload.tabIds);
    const tabs = await tabManager.listEligibleTabs();
    return { ok: true, tabs, selectedTabIds: tabManager.getSelectedTabIds(), maxTabs: tabManager.maxTabs };
  }
  const toggleRes = tabManager.toggleTab(payload?.tabId, Boolean(payload?.selected));
  const tabs = await tabManager.listEligibleTabs();
  return {
    ok: toggleRes.ok,
    error: toggleRes.error,
    tabs,
    selectedTabIds: tabManager.getSelectedTabIds(),
    maxTabs: tabManager.maxTabs
  };
}

async function runMultiTabResearch(task, tabIds) {
  const sources = [];

  try {
    for (let i = 0; i < tabIds.length; i += 1) {
      if (task.cancelled) break;
      const tabId = tabIds[i];

      let tab;
      try {
        tab = await chrome.tabs.get(tabId);
      } catch {
        throw new Error(`Selected tab (ID ${tabId}) was closed during extraction. Please refresh tabs and try again.`);
      }

      if (!isEligibleTabUrl(tab?.url)) {
        throw new Error(`Tab "${tab?.title || tabId}" is no longer an eligible http(s) webpage.`);
      }

      task.progressText = `Extracting tab ${i + 1}/${tabIds.length}: ${tab.title || tab.url}`;
      broadcastMultiTabState(task);

      let extracted = tabManager.getCachedExtraction(tabId, tab.url);
      if (!extracted) {
        extracted = await extractTabWithTimeout(tabId);
        tabManager.saveExtraction(tabId, extracted);
      }

      sources.push({
        tabId,
        title: extracted.title || tab.title,
        url: extracted.url || tab.url,
        content: extracted.content,
        headings: extracted.headings,
        links: extracted.links,
        metadata: extracted.metadata,
        extractedAt: extracted.extractedAt
      });

      task.extractedCount = sources.length;
      task.sources = sources.map((s) => ({
        tabId: s.tabId,
        title: s.title,
        url: s.url,
        domain: (() => { try { return new URL(s.url).hostname; } catch { return ''; } })(),
        extractedAt: s.extractedAt
      }));
      broadcastMultiTabState(task);
    }

    if (task.cancelled) {
      task.status = 'cancelled';
      task.progressText = 'Research task cancelled.';
      broadcastMultiTabState(task);
      return;
    }

    task.status = 'analyzing';
    task.progressText = `Analyzing ${sources.length} tab(s) locally with Ollama...`;
    broadcastMultiTabState(task);

    const res = await postJsonToBackend(
      '/api/multi-tab/analyze',
      { task: task.instruction, sources },
      task.abortController.signal
    );

    if (task.cancelled) {
      task.status = 'cancelled';
      task.progressText = 'Research task cancelled.';
      broadcastMultiTabState(task);
      return;
    }

    task.status = 'completed';
    task.progressText = 'Analysis complete';
    task.analysis = res.analysis;
    task.sources = res.sources;
    task.truncated = Boolean(res.truncated);
    task.model = res.model;
    task.timings = res.timings;
    broadcastMultiTabState(task);
  } catch (err) {
    if (task.cancelled || err?.cancelled) {
      task.status = 'cancelled';
      task.progressText = 'Research task cancelled.';
    } else {
      task.status = 'error';
      task.progressText = 'Research failed';
      task.error = err instanceof Error ? err.message : 'Multi-tab analysis failed.';
      task.needsPermission = Boolean(err?.needsPermission);
    }
    broadcastMultiTabState(task);
  }
}

async function handleStartMultiTabResearch(payload) {
  const instruction = typeof payload?.task === 'string' ? payload.task.trim() : '';
  if (!instruction) {
    return { ok: false, error: 'Please enter a multi-tab research instruction.' };
  }

  const tabIds = Array.isArray(payload?.tabIds) && payload.tabIds.length > 0
    ? payload.tabIds.filter((id) => typeof id === 'number')
    : tabManager.getSelectedTabIds();

  if (tabIds.length === 0) {
    return { ok: false, error: 'Select at least 1 tab to analyze.' };
  }
  if (tabIds.length > MAX_SELECTED_TABS) {
    return { ok: false, error: `Select at most ${MAX_SELECTED_TABS} tabs per analysis.` };
  }

  // Cancel any previous running multi-tab task cleanly.
  if (activeMultiTabTask && (activeMultiTabTask.status === 'extracting' || activeMultiTabTask.status === 'analyzing')) {
    activeMultiTabTask.cancelled = true;
    activeMultiTabTask.abortController?.abort();
  }

  const task = {
    taskId: `mt_${Date.now()}`,
    instruction,
    status: 'extracting',
    progressText: `Starting extraction across ${tabIds.length} tab(s)...`,
    extractedCount: 0,
    totalTabs: tabIds.length,
    sources: [],
    analysis: '',
    truncated: false,
    model: '',
    timings: null,
    error: '',
    needsPermission: false,
    cancelled: false,
    abortController: new AbortController()
  };

  activeMultiTabTask = task;
  broadcastMultiTabState(task);
  runMultiTabResearch(task, tabIds);

  return { ok: true, state: serializeMultiTabState(task) };
}

function handleCancelMultiTabResearch() {
  if (!activeMultiTabTask) {
    return { ok: true, state: null };
  }
  activeMultiTabTask.cancelled = true;
  activeMultiTabTask.status = 'cancelled';
  activeMultiTabTask.progressText = 'Cancelled by user.';
  activeMultiTabTask.abortController?.abort();
  broadcastMultiTabState(activeMultiTabTask);
  return { ok: true, state: serializeMultiTabState(activeMultiTabTask) };
}

// --- Phase 4: Autonomous Browser Agent ---

function broadcastAutonomousState(runtime) {
  if (!runtime) return;
  chrome.runtime.sendMessage({
    type: 'AUTONOMOUS_STATUS_UPDATE',
    state: runtime.snapshot
  }).catch(() => {});
}

async function executeRegisteredTool(runtime, toolCall) {
  const { tool, args, dedupKey } = toolCall;

  try {
    if (tool === 'read_page') {
      const obs = await observeTab(runtime.tabId);
      return {
        tool,
        ok: true,
        dedupKey,
        detail: `Observed "${obs.title}" (${obs.elements?.length || 0} elements).`,
        extractedData: obs.viewportText || obs.text
      };
    }

    if (tool === 'capture_screenshot') {
      const tab = await chrome.tabs.get(runtime.tabId);
      const dataUrl = await captureVisibleTabScreenshot(tab.windowId);
      const page = (await extractDomFromTab(runtime.tabId)).page || { url: tab.url, title: tab.title, text: '' };
      page.screenshot = dataUrl;
      const visionRes = await postJsonToBackend('/api/analyze', {
        task: 'ask',
        question: runtime.snapshot?.goal || 'Describe the visible page content.',
        page
      }, runtime.abortController.signal);
      return {
        tool,
        ok: true,
        dedupKey,
        detail: 'Captured screenshot and analyzed visually with Ollama.',
        extractedData: visionRes.answer
      };
    }

    if (tool === 'select_tabs') {
      tabManager.setSelection(args.tabIds);
      return {
        tool,
        ok: true,
        dedupKey,
        detail: `Selected ${args.tabIds.length} tab(s): ${args.tabIds.join(', ')}.`
      };
    }

    if (tool === 'extract_multiple_tabs') {
      const sources = [];
      for (const tid of args.tabIds) {
        if (runtime.stopped) break;
        const tab = await chrome.tabs.get(tid);
        if (!isEligibleTabUrl(tab?.url)) continue;
        let extracted = tabManager.getCachedExtraction(tid, tab.url);
        if (!extracted) {
          extracted = await extractTabWithTimeout(tid);
          tabManager.saveExtraction(tid, extracted);
        }
        sources.push({
          tabId: tid,
          title: extracted.title || tab.title,
          url: extracted.url || tab.url,
          content: extracted.content,
          headings: extracted.headings,
          links: extracted.links,
          metadata: extracted.metadata,
          extractedAt: extracted.extractedAt
        });
      }
      runtime.pendingMultiTabSources = sources;
      return {
        tool,
        ok: sources.length > 0,
        dedupKey,
        detail: `Extracted content from ${sources.length} tab(s).`,
        sources: sources.map((s) => ({ tabId: s.tabId, title: s.title, url: s.url }))
      };
    }

    // Map Phase 4 single-tab tool names to Phase 2 action executor.
    const actionMap = {
      click_element: 'click',
      type_text: 'type',
      scroll_page: 'scroll',
      navigate_url: 'navigate',
      wait_for_element: 'wait',
      extract_information: 'extract'
    };

    const mappedAction = { ...args, action: actionMap[tool] };
    const res = await executeValidatedAction(runtime.tabId, mappedAction);
    return {
      tool,
      ok: Boolean(res?.ok),
      dedupKey,
      detail: res?.detail || `${tool} finished.`,
      extractedData: res?.extractedData || ''
    };
  } catch (err) {
    return {
      tool,
      ok: false,
      dedupKey,
      detail: err instanceof Error ? err.message : `Tool "${tool}" failed.`
    };
  }
}

async function runAutonomousLoop(runtime) {
  let lastToolResult = null;

  try {
    while (!runtime.stopped) {
      if (runtime.paused) {
        await new Promise((resolve) => {
          runtime.resumeResolver = resolve;
        });
        runtime.resumeResolver = null;
        if (runtime.stopped) break;
      }

      const currentTab = await chrome.tabs.get(runtime.tabId).catch(() => null);
      if (!currentTab || isRestrictedPageUrl(currentTab.url)) {
        throw new Error('Active tab closed or navigated to a restricted browser URL.');
      }

      const observation = await observeTab(runtime.tabId);
      const availableTabs = await tabManager.listEligibleTabs();

      const stepRes = await postJsonToBackend(
        '/api/agent/orchestrate',
        {
          taskId: runtime.taskId,
          observation,
          availableTabs,
          multiTabSources: runtime.pendingMultiTabSources || [],
          lastToolResult
        },
        runtime.abortController.signal
      );

      runtime.pendingMultiTabSources = [];
      lastToolResult = null;

      if (stepRes.task) {
        runtime.snapshot = stepRes.task;
        broadcastAutonomousState(runtime);
      }

      if (stepRes.directive === 'completed' || stepRes.directive === 'failed') {
        runtime.stopped = true;
        return;
      }

      if (stepRes.directive === 'wait_paused') {
        runtime.paused = true;
        continue;
      }

      if (stepRes.directive === 'await_approval') {
        const approvedTool = await new Promise((resolve) => {
          runtime.approvalResolver = resolve;
        });
        runtime.approvalResolver = null;
        if (runtime.stopped) return;
        if (approvedTool) {
          lastToolResult = await executeRegisteredTool(runtime, approvedTool);
        }
        continue;
      }

      if (stepRes.directive === 'retry_orchestrate') {
        continue;
      }

      if (stepRes.directive === 'execute_tool' && stepRes.toolCall) {
        runtime.snapshot.currentActivity = `Executing ${stepRes.toolCall.tool}...`;
        broadcastAutonomousState(runtime);
        lastToolResult = await executeRegisteredTool(runtime, stepRes.toolCall);
      }
    }
  } catch (err) {
    if (!runtime.stopped) {
      runtime.snapshot = {
        ...(runtime.snapshot || {}),
        status: err?.cancelled ? 'cancelled' : 'failed',
        error: err instanceof Error ? err.message : 'Autonomous execution error.'
      };
      broadcastAutonomousState(runtime);
    }
  }
}

async function handleStartAutonomousTask(payload) {
  const goal = typeof payload?.goal === 'string' ? payload.goal.trim() : '';
  if (!goal) {
    return { ok: false, error: 'Please enter a goal for the autonomous agent.' };
  }

  const tab = await getActiveTab();
  if (isRestrictedPageUrl(tab.url)) {
    return {
      ok: false,
      error: 'Chrome restricts extensions on internal browser pages (chrome://, about:, or Chrome Web Store).'
    };
  }

  let initialObs;
  try {
    initialObs = await observeTab(tab.id);
  } catch (err) {
    return {
      ok: false,
      needsPermission: Boolean(err?.needsPermission),
      error: err instanceof Error ? err.message : 'Cannot access active tab.'
    };
  }

  if (activeAutonomousRuntime && !activeAutonomousRuntime.stopped) {
    await handleStopAutonomousTask();
  }

  const selectedCount = tabManager.getSelectedTabIds().length;
  const startRes = await postJsonToBackend('/api/agent/start', {
    goal,
    pageSummary: `${initialObs.title} (${initialObs.url})`,
    selectedTabsCount: selectedCount
  });

  const runtime = {
    taskId: startRes.task.taskId,
    tabId: tab.id,
    snapshot: { ...startRes.task, plan: startRes.plan },
    paused: false,
    stopped: false,
    pendingMultiTabSources: [],
    resumeResolver: null,
    approvalResolver: null,
    abortController: new AbortController()
  };

  activeAutonomousRuntime = runtime;
  broadcastAutonomousState(runtime);
  runAutonomousLoop(runtime);

  return { ok: true, state: runtime.snapshot };
}

async function handlePauseAutonomousTask() {
  if (!activeAutonomousRuntime) return { ok: false, error: 'No active autonomous task.' };
  activeAutonomousRuntime.paused = true;
  const res = await postJsonToBackend('/api/agent/pause', { taskId: activeAutonomousRuntime.taskId });
  activeAutonomousRuntime.snapshot = { ...activeAutonomousRuntime.snapshot, ...res.task };
  broadcastAutonomousState(activeAutonomousRuntime);
  return { ok: true, state: activeAutonomousRuntime.snapshot };
}

async function handleResumeAutonomousTask() {
  if (!activeAutonomousRuntime) return { ok: false, error: 'No paused autonomous task.' };
  const res = await postJsonToBackend('/api/agent/resume', { taskId: activeAutonomousRuntime.taskId });
  activeAutonomousRuntime.paused = false;
  activeAutonomousRuntime.snapshot = { ...activeAutonomousRuntime.snapshot, ...res.task };
  broadcastAutonomousState(activeAutonomousRuntime);
  activeAutonomousRuntime.resumeResolver?.();
  return { ok: true, state: activeAutonomousRuntime.snapshot };
}

async function handleStopAutonomousTask() {
  if (!activeAutonomousRuntime) return { ok: true, state: null };
  activeAutonomousRuntime.stopped = true;
  activeAutonomousRuntime.paused = false;
  activeAutonomousRuntime.abortController?.abort();
  activeAutonomousRuntime.resumeResolver?.();
  activeAutonomousRuntime.approvalResolver?.(null);

  const res = await postJsonToBackend('/api/agent/stop', { taskId: activeAutonomousRuntime.taskId }).catch(() => null);
  if (res?.task) {
    activeAutonomousRuntime.snapshot = { ...activeAutonomousRuntime.snapshot, ...res.task };
  } else {
    activeAutonomousRuntime.snapshot = { ...activeAutonomousRuntime.snapshot, status: 'cancelled' };
  }
  broadcastAutonomousState(activeAutonomousRuntime);
  return { ok: true, state: activeAutonomousRuntime.snapshot };
}

async function handleResolveAutonomousApproval(payload) {
  if (!activeAutonomousRuntime) return { ok: false, error: 'No autonomous task found.' };
  const res = await postJsonToBackend('/api/agent/approval', {
    taskId: activeAutonomousRuntime.taskId,
    approvalId: payload?.approvalId,
    decision: payload?.decision
  });

  activeAutonomousRuntime.snapshot = { ...activeAutonomousRuntime.snapshot, ...res.task };
  if (payload?.decision === 'cancel') {
    activeAutonomousRuntime.stopped = true;
  }
  broadcastAutonomousState(activeAutonomousRuntime);
  activeAutonomousRuntime.approvalResolver?.(res.approvedAction || null);
  return { ok: true, state: activeAutonomousRuntime.snapshot };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'GET_HEALTH':
        return await handleGetHealth();
      case 'GET_ACTIVE_TAB':
        return await handleGetActiveTab();
      case 'RUN_PAGE_TASK':
        return await handleRunPageTask(message.payload || {});
      case 'START_AGENT_TASK':
        return await handleStartAgentTask(message.payload || {});
      case 'STOP_AGENT_TASK':
        return await handleStopAgentTask();
      case 'APPROVE_AGENT_ACTION':
        return handleApprovalDecision(true);
      case 'REJECT_AGENT_ACTION':
        return handleApprovalDecision(false);
      case 'GET_AGENT_STATE':
        return { ok: true, state: serializeAgentState(activeAgentTask) };
      case 'GET_ELIGIBLE_TABS':
        return await handleGetEligibleTabs();
      case 'SET_TAB_SELECTION':
        return await handleSetTabSelection(message.payload || {});
      case 'START_MULTI_TAB_RESEARCH':
        return await handleStartMultiTabResearch(message.payload || {});
      case 'CANCEL_MULTI_TAB_RESEARCH':
        return handleCancelMultiTabResearch();
      case 'GET_MULTI_TAB_STATE':
        return { ok: true, state: serializeMultiTabState(activeMultiTabTask) };
      case 'START_AUTONOMOUS_TASK':
        return await handleStartAutonomousTask(message.payload || {});
      case 'PAUSE_AUTONOMOUS_TASK':
        return await handlePauseAutonomousTask();
      case 'RESUME_AUTONOMOUS_TASK':
        return await handleResumeAutonomousTask();
      case 'STOP_AUTONOMOUS_TASK':
        return await handleStopAutonomousTask();
      case 'RESOLVE_AUTONOMOUS_APPROVAL':
        return await handleResolveAutonomousApproval(message.payload || {});
      case 'GET_AUTONOMOUS_STATE':
        return { ok: true, state: activeAutonomousRuntime?.snapshot || null };
      case 'FOCUS_TAB':
        if (typeof message?.payload?.tabId === 'number') {
          await chrome.tabs.update(message.payload.tabId, { active: true });
          return { ok: true };
        }
        return { ok: false, error: 'Invalid tabId.' };
      default:
        return { ok: false, error: 'Unknown message type.' };
    }
  })()
    .then(sendResponse)
    .catch((err) => {
      sendResponse({
        ok: false,
        needsPermission: Boolean(err?.needsPermission),
        error: err instanceof Error ? err.message : 'Unexpected extension error.'
      });
    });

  return true;
});
