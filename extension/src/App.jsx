import React, { useEffect, useRef, useState } from 'react';
import ActionStatus from './components/ActionStatus.jsx';
import FormattedMessage from './components/FormattedMessage.jsx';
import TabSelector from './components/TabSelector.jsx';
import ResearchResults from './components/ResearchResults.jsx';
import TaskPlan from './components/TaskPlan.jsx';
import AgentProgress from './components/AgentProgress.jsx';
import ApprovalDialog from './components/ApprovalDialog.jsx';
import TaskResult from './components/TaskResult.jsx';

const TASKS = [
  { id: 'ask', label: 'Ask', placeholder: 'Ask anything about this page...' },
  { id: 'summarize', label: 'Summarize', placeholder: 'Optional focus for summary (or press Send)...' },
  { id: 'extract', label: 'Extract', placeholder: 'What to extract? (prices, dates, contacts...)' },
  { id: 'automate', label: 'Automate', placeholder: 'Command the page (e.g., Enter Python in search)...' }
];

function sendExtensionMessage(type, payload) {
  return new Promise((resolve, reject) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      reject(new Error('Chrome extension runtime is unavailable in this preview.'));
      return;
    }
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function formatDomain(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url || 'No active page';
  }
}

export default function App() {
  const [workspaceMode, setWorkspaceMode] = useState('single'); // 'single' | 'multi' | 'autonomous'
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [activeTab, setActiveTab] = useState(null);

  const [task, setTask] = useState('ask');
  const [input, setInput] = useState('');
  const [includeScreenshot, setIncludeScreenshot] = useState(false);
  const [messages, setMessages] = useState([]);
  const [copiedId, setCopiedId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [needsPermission, setNeedsPermission] = useState(false);
  const [pendingRequest, setPendingRequest] = useState(null);
  const [agentState, setAgentState] = useState(null);

  const [eligibleTabs, setEligibleTabs] = useState([]);
  const [selectedTabIds, setSelectedTabIds] = useState([]);
  const [maxTabs, setMaxTabs] = useState(5);
  const [multiTabState, setMultiTabState] = useState(null);
  const [autonomousState, setAutonomousState] = useState(null);

  const chatEndRef = useRef(null);

  async function refreshStatus() {
    try {
      const [healthRes, tabRes] = await Promise.all([
        sendExtensionMessage('GET_HEALTH'),
        sendExtensionMessage('GET_ACTIVE_TAB')
      ]);

      if (healthRes?.ok) {
        setHealth(healthRes.health);
        setHealthError('');
      } else {
        setHealth(null);
        setHealthError(healthRes?.error || 'Backend offline (127.0.0.1:8787)');
      }

      if (tabRes?.ok) {
        setActiveTab(tabRes.tab);
      }
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Unable to check status.');
    }
  }

  async function refreshEligibleTabs() {
    try {
      const res = await sendExtensionMessage('GET_ELIGIBLE_TABS');
      if (res?.ok) {
        setEligibleTabs(res.tabs || []);
        setSelectedTabIds(res.selectedTabIds || []);
        if (res.maxTabs) setMaxTabs(res.maxTabs);
      }
    } catch {
      // Ignore outside Chrome runtime
    }
  }

  useEffect(() => {
    refreshStatus();
    refreshEligibleTabs();
    sendExtensionMessage('GET_AGENT_STATE')
      .then((res) => {
        if (res?.ok && res.state) setAgentState(res.state);
      })
      .catch(() => {});
    sendExtensionMessage('GET_MULTI_TAB_STATE')
      .then((res) => {
        if (res?.ok && res.state) setMultiTabState(res.state);
      })
      .catch(() => {});
    sendExtensionMessage('GET_AUTONOMOUS_STATE')
      .then((res) => {
        if (res?.ok && res.state) setAutonomousState(res.state);
      })
      .catch(() => {});

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      const listener = (message) => {
        if (message?.type === 'AGENT_STATUS_UPDATE') {
          setAgentState(message.state);
        } else if (message?.type === 'MULTI_TAB_STATUS_UPDATE') {
          setMultiTabState(message.state);
          refreshEligibleTabs();
        } else if (message?.type === 'AUTONOMOUS_STATUS_UPDATE') {
          setAutonomousState(message.state);
        }
      };
      chrome.runtime.onMessage.addListener(listener);
      return () => chrome.runtime.onMessage.removeListener(listener);
    }
    return undefined;
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, agentState, multiTabState, autonomousState]);

  async function executeTask({ taskType, questionText, forceScreenshot }) {
    const trimmed = questionText.trim();
    if ((taskType === 'ask' || taskType === 'extract') && !trimmed) {
      return;
    }

    const displayPrompt =
      taskType === 'summarize' && !trimmed
        ? 'Summarize this webpage.'
        : taskType === 'extract'
          ? `Extract: ${trimmed}`
          : trimmed;

    setErrorBanner('');
    setNeedsPermission(false);
    setPendingRequest({ taskType, questionText: trimmed, forceScreenshot });
    setLoading(true);

    const historyForBackend = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [
      ...prev,
      { id: `${Date.now()}-user`, role: 'user', content: displayPrompt, task: taskType }
    ]);

    if (questionText === input) {
      setInput('');
    }

    try {
      const res = await sendExtensionMessage('RUN_PAGE_TASK', {
        task: taskType,
        question: trimmed,
        history: historyForBackend,
        includeScreenshot: forceScreenshot,
        autoScreenshot: true
      });

      if (!res?.ok) {
        if (res?.needsPermission) setNeedsPermission(true);
        setErrorBanner(res?.error || 'Failed to analyze webpage.');
        setMessages((prev) => prev.slice(0, -1));
        if (questionText === input) setInput(trimmed);
        return;
      }

      setPendingRequest(null);
      if (res.pageMeta) {
        setActiveTab((prev) => ({
          ...(prev || {}),
          title: res.pageMeta.title,
          url: res.pageMeta.url,
          restricted: false
        }));
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-assistant`,
          role: 'assistant',
          content: res.data.answer,
          meta: {
            model: res.data.model,
            usedScreenshot: Boolean(res.pageMeta?.usedScreenshot || res.data.usedScreenshot),
            chunksProcessed: res.data.chunksProcessed ?? 1,
            wordCount: res.pageMeta?.wordCount ?? 0,
            totalMs: res.data.timings?.totalMs ?? null
          }
        }
      ]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unexpected error.');
      setMessages((prev) => prev.slice(0, -1));
    } finally {
      setLoading(false);
    }
  }

  async function startAutomation(instructionText) {
    const trimmed = instructionText.trim();
    if (!trimmed) return;
    setErrorBanner('');
    setNeedsPermission(false);
    setPendingRequest({ taskType: 'automate', questionText: trimmed });
    setInput('');

    try {
      const res = await sendExtensionMessage('START_AGENT_TASK', { instruction: trimmed });
      if (!res?.ok) {
        if (res?.needsPermission) setNeedsPermission(true);
        setErrorBanner(res?.error || 'Could not start browser automation.');
        setInput(trimmed);
        return;
      }
      setPendingRequest(null);
      setAgentState(res.state);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start automation.');
      setInput(trimmed);
    }
  }

  async function handleStopAgent() {
    const res = await sendExtensionMessage('STOP_AGENT_TASK').catch(() => null);
    if (res?.state) setAgentState(res.state);
  }

  async function handleApproval(approved) {
    const type = approved ? 'APPROVE_AGENT_ACTION' : 'REJECT_AGENT_ACTION';
    const res = await sendExtensionMessage(type).catch(() => null);
    if (res?.state) setAgentState(res.state);
  }

  async function handleToggleTab(tabId, selected) {
    const res = await sendExtensionMessage('SET_TAB_SELECTION', { tabId, selected }).catch(() => null);
    if (res) {
      if (!res.ok && res.error) setErrorBanner(res.error);
      else setErrorBanner('');
      if (res.tabs) setEligibleTabs(res.tabs);
      if (res.selectedTabIds) setSelectedTabIds(res.selectedTabIds);
    }
  }

  async function handleSelectAllTabs() {
    const ids = eligibleTabs.slice(0, maxTabs).map((t) => t.id);
    const res = await sendExtensionMessage('SET_TAB_SELECTION', { tabIds: ids }).catch(() => null);
    if (res?.ok) {
      setErrorBanner('');
      setEligibleTabs(res.tabs || []);
      setSelectedTabIds(res.selectedTabIds || []);
    }
  }

  async function handleClearAllTabs() {
    const res = await sendExtensionMessage('SET_TAB_SELECTION', { tabIds: [] }).catch(() => null);
    if (res?.ok) {
      setEligibleTabs(res.tabs || []);
      setSelectedTabIds([]);
    }
  }

  async function startMultiTabResearch(instructionText) {
    const trimmed = instructionText.trim();
    if (!trimmed) return;
    setErrorBanner('');
    setNeedsPermission(false);
    setPendingRequest({ taskType: 'multi_tab', questionText: trimmed });
    setInput('');

    try {
      const res = await sendExtensionMessage('START_MULTI_TAB_RESEARCH', {
        task: trimmed,
        tabIds: selectedTabIds
      });
      if (!res?.ok) {
        if (res?.needsPermission) setNeedsPermission(true);
        setErrorBanner(res?.error || 'Could not start multi-tab research.');
        setInput(trimmed);
        return;
      }
      setPendingRequest(null);
      setMultiTabState(res.state);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start multi-tab research.');
      setInput(trimmed);
    }
  }

  async function handleCancelMultiTab() {
    const res = await sendExtensionMessage('CANCEL_MULTI_TAB_RESEARCH').catch(() => null);
    if (res?.state) setMultiTabState(res.state);
  }

  async function handleFocusTab(tabId) {
    await sendExtensionMessage('FOCUS_TAB', { tabId }).catch(() => {});
  }

  async function startAutonomousTask(goalText) {
    const trimmed = goalText.trim();
    if (!trimmed) return;
    setErrorBanner('');
    setNeedsPermission(false);
    setPendingRequest({ taskType: 'autonomous', questionText: trimmed });
    setInput('');

    try {
      const res = await sendExtensionMessage('START_AUTONOMOUS_TASK', { goal: trimmed });
      if (!res?.ok) {
        if (res?.needsPermission) setNeedsPermission(true);
        setErrorBanner(res?.error || 'Could not start autonomous agent.');
        setInput(trimmed);
        return;
      }
      setPendingRequest(null);
      setAutonomousState(res.state);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start autonomous agent.');
      setInput(trimmed);
    }
  }

  async function handleAutonomousControl(type, payload) {
    const res = await sendExtensionMessage(type, payload).catch((err) => {
      setErrorBanner(err instanceof Error ? err.message : 'Control request failed.');
      return null;
    });
    if (res?.state) setAutonomousState(res.state);
  }

  async function handleGrantPermissionAndRetry() {
    if (!chrome?.permissions?.request) {
      setErrorBanner('Click the extension toolbar icon on this tab to grant activeTab access.');
      return;
    }

    const granted = await chrome.permissions.request({
      origins: ['http://*/*', 'https://*/*']
    });

    if (granted) {
      setNeedsPermission(false);
      setErrorBanner('');
      if (pendingRequest?.taskType === 'automate') {
        await startAutomation(pendingRequest.questionText);
      } else if (pendingRequest?.taskType === 'autonomous') {
        await startAutonomousTask(pendingRequest.questionText);
      } else if (pendingRequest?.taskType === 'multi_tab') {
        await startMultiTabResearch(pendingRequest.questionText);
      } else if (multiTabState?.needsPermission && multiTabState?.instruction) {
        await startMultiTabResearch(multiTabState.instruction);
      } else if (pendingRequest) {
        await executeTask(pendingRequest);
      }
    } else {
      setErrorBanner('Tab access was not granted. You can also click the extension toolbar icon on the tab.');
    }
  }

  function handleCopy(id, text) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1500);
    }).catch(() => {});
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (loading) return;
    if (workspaceMode === 'autonomous') {
      startAutonomousTask(input);
      return;
    }
    if (workspaceMode === 'multi') {
      startMultiTabResearch(input);
      return;
    }
    if (task === 'automate') {
      startAutomation(input);
      return;
    }
    executeTask({
      taskType: task,
      questionText: input,
      forceScreenshot: includeScreenshot
    });
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  }

  const backendOnline = Boolean(health?.ok);
  const ollamaReady = Boolean(health?.ollama?.reachable && health?.ollama?.modelAvailable);
  const currentTaskConfig = TASKS.find((t) => t.id === task) || TASKS[0];

  const canClear =
    messages.length > 0 ||
    (agentState && agentState.status !== 'running' && agentState.status !== 'awaiting_approval') ||
    (multiTabState && multiTabState.status !== 'extracting' && multiTabState.status !== 'analyzing') ||
    (autonomousState && ['completed', 'failed', 'cancelled'].includes(autonomousState.status));

  const isBusy =
    loading ||
    agentState?.status === 'running' ||
    multiTabState?.status === 'extracting' ||
    multiTabState?.status === 'analyzing' ||
    ['planning', 'running', 'recovering', 'waiting_for_approval', 'paused'].includes(autonomousState?.status);

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      {/* Compact Header */}
      <header className="border-b border-white/[0.08] bg-zinc-900/70 px-3 pt-2.5 pb-2 backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500/20 to-indigo-500/20 ring-1 ring-sky-400/30">
              <svg className="h-4 w-4 text-sky-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 3l1.9 5.8H20l-4.9 3.6 1.9 5.8L12 14.6l-5 3.6 1.9-5.8L4 8.8h6.1L12 3z" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-[13px] font-semibold tracking-tight text-zinc-100">
                  Local Browser AI
                </h1>
                <span
                  title="All inference stays locally on 127.0.0.1"
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-300 ring-1 ring-emerald-500/25"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Local
                </span>
              </div>
              {/* Single compact connection status line */}
              <div className="mt-0.5 flex items-center gap-2 text-[10px] text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <span className={`h-1.5 w-1.5 rounded-full ${backendOnline ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                  {backendOnline ? 'Server OK' : 'Server Offline'}
                </span>
                <span className="text-zinc-600">•</span>
                <span className="inline-flex items-center gap-1 truncate">
                  <span className={`h-1.5 w-1.5 rounded-full ${ollamaReady ? 'bg-sky-400' : 'bg-amber-400'}`} />
                  {health?.ollama?.reachable
                    ? health.ollama.modelAvailable
                      ? health.ollama.preferredModel
                      : `Missing ${health.ollama.preferredModel}`
                    : 'Ollama Offline'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {canClear && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  if (agentState && agentState.status !== 'running' && agentState.status !== 'awaiting_approval') {
                    setAgentState(null);
                  }
                  if (multiTabState && multiTabState.status !== 'extracting' && multiTabState.status !== 'analyzing') {
                    setMultiTabState(null);
                  }
                  if (autonomousState && ['completed', 'failed', 'cancelled'].includes(autonomousState.status)) {
                    setAutonomousState(null);
                  }
                }}
                className="rounded-lg px-2 py-1 text-[11px] font-medium text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100"
                title="Clear conversation & completed tasks"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                refreshStatus();
                refreshEligibleTabs();
              }}
              className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-zinc-300 transition hover:bg-white/[0.08] hover:text-white"
              title="Refresh connection and tab info"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.6m14.8 2A8 8 0 004.6 9m0 0H9m11 11v-5h-.6m0 0a8 8 0 01-15.2-2M19.4 15H15" />
              </svg>
            </button>
          </div>
        </div>

        {/* Workspace Mode Switcher */}
        <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl border border-white/[0.06] bg-zinc-950/80 p-1 text-[11px]">
          <button
            type="button"
            onClick={() => setWorkspaceMode('single')}
            className={`rounded-lg py-1 font-medium transition ${
              workspaceMode === 'single'
                ? 'bg-zinc-800 text-white shadow-sm ring-1 ring-white/10'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Current Page
          </button>
          <button
            type="button"
            onClick={() => {
              setWorkspaceMode('multi');
              refreshEligibleTabs();
            }}
            className={`rounded-lg py-1 font-medium transition ${
              workspaceMode === 'multi'
                ? 'bg-zinc-800 text-white shadow-sm ring-1 ring-white/10'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Multi-Tab {selectedTabIds.length > 0 ? `(${selectedTabIds.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('autonomous')}
            className={`rounded-lg py-1 font-medium transition ${
              workspaceMode === 'autonomous'
                ? 'bg-zinc-800 text-white shadow-sm ring-1 ring-white/10'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Autonomous
          </button>
        </div>
      </header>

      {/* Slim Active Page Strip (Single-Page Mode) */}
      {workspaceMode === 'single' && (
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-zinc-900/30 px-3.5 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <svg className="h-3.5 w-3.5 shrink-0 text-zinc-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="9" />
              <path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 010 18M12 3a14 14 0 000 18" />
            </svg>
            <div className="min-w-0">
              <p className="truncate text-[11.5px] font-medium text-zinc-200">
                {activeTab?.title || 'Ready to read active tab'}
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-zinc-400">
            {activeTab?.restricted
              ? 'Restricted'
              : activeTab?.url
                ? formatDomain(activeTab.url)
                : 'On-demand'}
          </span>
        </div>
      )}

      {/* Offline / Error / Permission Banner */}
      {(healthError || errorBanner) && (
        <div className="border-b border-rose-500/25 bg-rose-950/40 px-3.5 py-2 text-[11.5px] text-rose-200">
          <p>{errorBanner || `${healthError} — Run "npm start" in backend/`}</p>
          {needsPermission && (
            <button
              type="button"
              onClick={handleGrantPermissionAndRetry}
              className="mt-1.5 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
            >
              Allow Page Access &amp; Retry
            </button>
          )}
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {workspaceMode === 'autonomous' ? (
          <>
            {autonomousState ? (
              <>
                <AgentProgress
                  state={autonomousState}
                  onPause={() => handleAutonomousControl('PAUSE_AUTONOMOUS_TASK')}
                  onResume={() => handleAutonomousControl('RESUME_AUTONOMOUS_TASK')}
                  onStop={() => handleAutonomousControl('STOP_AUTONOMOUS_TASK')}
                />
                <ApprovalDialog
                  approval={autonomousState.pendingApproval}
                  onApprove={(approvalId) =>
                    handleAutonomousControl('RESOLVE_AUTONOMOUS_APPROVAL', { approvalId, decision: 'approve' })
                  }
                  onReject={(approvalId) =>
                    handleAutonomousControl('RESOLVE_AUTONOMOUS_APPROVAL', { approvalId, decision: 'reject' })
                  }
                  onCancel={(approvalId) =>
                    handleAutonomousControl('RESOLVE_AUTONOMOUS_APPROVAL', { approvalId, decision: 'cancel' })
                  }
                />
                <TaskPlan state={autonomousState} />
                <TaskResult state={autonomousState} onFocusTab={handleFocusTab} />
              </>
            ) : (
              <div className="flex h-full flex-col justify-center px-1 py-4">
                <div className="rounded-2xl border border-white/[0.08] bg-zinc-900/60 p-4">
                  <p className="text-[13px] font-semibold text-zinc-100">Autonomous Agent</p>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-400">
                    Describe a goal—the local agent creates a plan, runs browser &amp; multi-tab tools,
                    recovers from errors, and asks approval before sensitive actions.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {[
                      'Find all links on this page and summarize them.',
                      'Scroll down and extract key headings.'
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={isBusy}
                        onClick={() => startAutonomousTask(preset)}
                        className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-left text-[11px] text-zinc-300 transition hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-white"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        ) : workspaceMode === 'multi' ? (
          <>
            <TabSelector
              tabs={eligibleTabs}
              selectedTabIds={selectedTabIds}
              maxTabs={maxTabs}
              disabled={multiTabState?.status === 'extracting' || multiTabState?.status === 'analyzing'}
              onToggleTab={handleToggleTab}
              onSelectAll={handleSelectAllTabs}
              onClearAll={handleClearAllTabs}
              onRefreshTabs={refreshEligibleTabs}
            />

            <ResearchResults
              state={multiTabState}
              onCancel={handleCancelMultiTab}
              onFocusTab={handleFocusTab}
              onGrantPermission={handleGrantPermissionAndRetry}
            />

            {!multiTabState && (
              <div className="rounded-2xl border border-white/[0.08] bg-zinc-900/50 p-3.5">
                <p className="text-[12.5px] font-semibold text-zinc-100">Multi-Tab Research</p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-400">
                  Select up to {maxTabs} tabs above, then ask to compare products, summarize articles,
                  or compare job requirements. Unselected tabs are never read.
                </p>
              </div>
            )}
          </>
        ) : (
          <>
            {agentState && (
              <ActionStatus
                state={agentState}
                onStop={handleStopAgent}
                onApprove={() => handleApproval(true)}
                onReject={() => handleApproval(false)}
              />
            )}

            {messages.length === 0 && !agentState ? (
              <div className="flex h-full flex-col justify-center px-1 py-4">
                <div className="rounded-2xl border border-white/[0.08] bg-zinc-900/60 p-4">
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300 ring-1 ring-sky-500/20">
                    On-Demand • Zero Cloud Upload
                  </div>
                  <h2 className="mt-2.5 text-[14px] font-semibold tracking-tight text-zinc-100">
                    What can I help with on this page?
                  </h2>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-400">
                    Read, summarize, extract structured facts, or automate clicks and forms locally with{' '}
                    <code className="rounded bg-white/10 px-1 py-0.5 text-[11px] text-sky-300">qwen3.5:4b</code>.
                  </p>

                  {/* Quick-Action Starter Chips */}
                  <div className="mt-3.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() =>
                        executeTask({
                          taskType: 'summarize',
                          questionText: '',
                          forceScreenshot: includeScreenshot
                        })
                      }
                      className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-white disabled:opacity-50"
                    >
                      Summarize Page
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() =>
                        executeTask({
                          taskType: 'extract',
                          questionText: 'Key facts, entities, dates, and main takeaways',
                          forceScreenshot: includeScreenshot
                        })
                      }
                      className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-white disabled:opacity-50"
                    >
                      Extract Key Facts
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setTask('ask');
                        setInput('What are the main sections and links on this page?');
                      }}
                      className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 transition hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-white disabled:opacity-50"
                    >
                      Explain Structure
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`group flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`relative max-w-[94%] rounded-2xl px-3.5 py-2.5 text-[12.5px] leading-relaxed ${
                      msg.role === 'user'
                        ? 'whitespace-pre-wrap bg-sky-600 text-white shadow-sm'
                        : 'border border-white/[0.08] bg-zinc-900/90 text-zinc-100'
                    }`}
                  >
                    {msg.role === 'assistant' ? <FormattedMessage text={msg.content} /> : msg.content}
                  </div>

                  {msg.role === 'assistant' && (
                    <div className="mt-1 flex w-full items-center justify-between px-1 text-[10px] text-zinc-500">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {msg.meta?.model && <span>{msg.meta.model}</span>}
                        <span>•</span>
                        <span>{msg.meta?.usedScreenshot ? 'DOM + Screenshot' : 'DOM text'}</span>
                        {msg.meta?.chunksProcessed > 1 && (
                          <>
                            <span>•</span>
                            <span>{msg.meta.chunksProcessed} sections</span>
                          </>
                        )}
                        {msg.meta?.totalMs !== null && (
                          <>
                            <span>•</span>
                            <span>{(msg.meta.totalMs / 1000).toFixed(1)}s</span>
                          </>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCopy(msg.id, msg.content)}
                        className="rounded px-1.5 py-0.5 text-[10px] text-zinc-400 opacity-0 transition group-hover:opacity-100 hover:bg-white/[0.06] hover:text-zinc-200"
                      >
                        {copiedId === msg.id ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}

            {loading && (
              <div className="flex items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-zinc-900/80 px-3.5 py-2.5 text-xs text-zinc-300">
                <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
                <span>Reading page &amp; running local inference...</span>
              </div>
            )}
          </>
        )}

        <div ref={chatEndRef} />
      </main>

      {/* Modern Floating Composer */}
      <form onSubmit={handleSubmit} className="border-t border-white/[0.08] bg-zinc-950/95 p-2.5">
        <div className="rounded-2xl border border-white/10 bg-zinc-900/90 p-2 shadow-lg transition focus-within:border-sky-500/50">
          {workspaceMode === 'single' && (
            <div className="mb-1.5 flex items-center justify-between gap-1.5">
              <div className="inline-flex rounded-lg bg-zinc-950/90 p-0.5 ring-1 ring-white/[0.06]">
                {TASKS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTask(item.id)}
                    className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                      task === item.id
                        ? 'bg-sky-600 text-white shadow-sm'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={task === 'automate'}
                onClick={() => setIncludeScreenshot((v) => !v)}
                title="Attach visible tab screenshot"
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-medium transition disabled:opacity-35 ${
                  includeScreenshot && task !== 'automate'
                    ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
                    : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                }`}
              >
                <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 8a2 2 0 012-2h2l1.5-2h7L17 6h2a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V8z" />
                  <circle cx="12" cy="13" r="3.5" />
                </svg>
                <span>Shot</span>
              </button>
            </div>
          )}

          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                workspaceMode === 'autonomous'
                  ? 'Describe your goal (e.g., Find all links and summarize)...'
                  : workspaceMode === 'multi'
                    ? `Ask across ${selectedTabIds.length} selected tab(s)...`
                    : currentTaskConfig.placeholder
              }
              disabled={isBusy}
              className="flex-1 resize-none bg-transparent px-1.5 py-1 text-[12.5px] text-zinc-100 placeholder-zinc-500 focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={
                isBusy ||
                (workspaceMode === 'multi'
                  ? !input.trim() || selectedTabIds.length === 0
                  : workspaceMode === 'autonomous'
                    ? !input.trim()
                    : (task === 'ask' || task === 'extract' || task === 'automate') && !input.trim())
              }
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-sky-600 px-3 text-[11.5px] font-semibold text-white shadow-sm transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <span>
                {workspaceMode === 'autonomous'
                  ? 'Start'
                  : workspaceMode === 'multi'
                    ? 'Analyze'
                    : task === 'automate'
                      ? 'Run'
                      : 'Send'}
              </span>
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14m-6-6l6 6-6 6" />
              </svg>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
