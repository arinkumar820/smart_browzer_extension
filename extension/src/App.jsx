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
  { id: 'ask', label: 'Ask', placeholder: 'Ask a question about this webpage...' },
  { id: 'summarize', label: 'Summarize', placeholder: 'Optional focus for the summary (or leave blank)...' },
  { id: 'extract', label: 'Extract', placeholder: 'What should I extract? (e.g., pricing, dates, contacts)' },
  { id: 'automate', label: 'Automate', placeholder: 'Instruct the browser agent (e.g., Enter Python in the search field)...' }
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
  const [workspaceMode, setWorkspaceMode] = useState('single'); // 'single' | 'multi'
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [activeTab, setActiveTab] = useState(null);

  const [task, setTask] = useState('ask');
  const [input, setInput] = useState('');
  const [includeScreenshot, setIncludeScreenshot] = useState(false);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [needsPermission, setNeedsPermission] = useState(false);
  const [pendingRequest, setPendingRequest] = useState(null);
  const [agentState, setAgentState] = useState(null);

  // Phase 3 Multi-Tab State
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
        setHealthError(healthRes?.error || 'Backend unreachable');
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
  }, [messages, loading, agentState, multiTabState]);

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
      {
        id: `${Date.now()}-user`,
        role: 'user',
        content: displayPrompt,
        task: taskType
      }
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
        if (res?.needsPermission) {
          setNeedsPermission(true);
        }
        setErrorBanner(res?.error || 'Failed to analyze webpage.');
        setMessages((prev) => prev.slice(0, -1));
        if (questionText === input) {
          setInput(trimmed);
        }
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

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-900/90 px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-sm shadow-emerald-500/50" />
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">
              Local Browser AI
            </h1>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
              100% Local
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {(messages.length > 0 ||
              (agentState && agentState.status !== 'running' && agentState.status !== 'awaiting_approval') ||
              (multiTabState && multiTabState.status !== 'extracting' && multiTabState.status !== 'analyzing') ||
              (autonomousState && ['completed', 'failed', 'cancelled'].includes(autonomousState.status))) && (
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
                className="rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                title="Clear conversation and finished tasks"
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
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
              title="Refresh local backend and active tab status"
            >
              Refresh
            </button>
          </div>
        </div>

        {/* Status pills */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            className={`rounded-full px-2 py-0.5 font-medium ${
              backendOnline
                ? 'bg-emerald-950/80 text-emerald-300 ring-1 ring-emerald-700/50'
                : 'bg-rose-950/80 text-rose-300 ring-1 ring-rose-700/50'
            }`}
          >
            Backend: {backendOnline ? '127.0.0.1:8787' : 'Offline'}
          </span>

          <span
            className={`rounded-full px-2 py-0.5 font-medium ${
              ollamaReady
                ? 'bg-sky-950/80 text-sky-300 ring-1 ring-sky-700/50'
                : 'bg-amber-950/80 text-amber-300 ring-1 ring-amber-700/50'
            }`}
          >
            {health?.ollama?.reachable
              ? health.ollama.modelAvailable
                ? `Ollama: ${health.ollama.preferredModel}`
                : `Model missing: ${health.ollama.preferredModel}`
              : 'Ollama: Offline'}
          </span>
        </div>

        {healthError && (
          <p className="mt-1.5 text-[11px] text-rose-300">{healthError}</p>
        )}

        {/* Workspace Mode Switcher: Current Page | Multi-Tab | Autonomous */}
        <div className="mt-2.5 grid grid-cols-3 gap-1 rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setWorkspaceMode('single')}
            className={`rounded-md py-1 font-medium transition ${
              workspaceMode === 'single'
                ? 'bg-slate-800 text-sky-300 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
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
            className={`rounded-md py-1 font-medium transition ${
              workspaceMode === 'multi'
                ? 'bg-slate-800 text-sky-300 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Multi-Tab ({selectedTabIds.length})
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('autonomous')}
            className={`rounded-md py-1 font-medium transition ${
              workspaceMode === 'autonomous'
                ? 'bg-slate-800 text-sky-300 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Autonomous
          </button>
        </div>
      </header>

      {/* Active Page Card (Single-Page Mode) */}
      {workspaceMode === 'single' && (
        <div className="border-b border-slate-800/80 bg-slate-900/50 px-3.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-slate-200">
              {activeTab?.title || 'Click Refresh or send a prompt to read active tab'}
            </p>
            <p className="truncate text-[11px] text-slate-400">
              {activeTab?.url ? formatDomain(activeTab.url) : 'On-demand extraction only (no passive tracking)'}
            </p>
          </div>
          {activeTab?.restricted && (
            <span className="shrink-0 rounded bg-amber-950 px-1.5 py-0.5 text-[10px] text-amber-300">
              Restricted tab
            </span>
          )}
        </div>

        {/* Quick Phase 1 Actions */}
        <div className="mt-2 flex flex-wrap gap-1.5">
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
            className="rounded-md border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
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
            className="rounded-md border border-slate-700 bg-slate-800/90 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            Extract Key Facts
          </button>
        </div>
      </div>
      )}

      {/* Error / Permission Banner */}

      {/* Error / Permission Banner */}
      {errorBanner && (
        <div className="border-b border-rose-800/60 bg-rose-950/60 px-3.5 py-2 text-xs text-rose-200">
          <p>{errorBanner}</p>
          {needsPermission && (
            <button
              type="button"
              onClick={handleGrantPermissionAndRetry}
              className="mt-1.5 rounded bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
            >
              Allow Page Access & Retry
            </button>
          )}
        </div>
      )}

      {/* Main Body */}
      <main className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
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
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-300">
                <p className="font-semibold text-slate-100">Phase 4: Autonomous Browser Agent</p>
                <p className="mt-1.5 leading-relaxed text-slate-400">
                  Describe a high-level goal. The local agent creates a step-by-step plan,
                  executes browser &amp; multi-tab tools, recovers from errors, requests approval
                  before sensitive actions, and verifies completion locally.
                </p>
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
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3.5 text-xs text-slate-300">
                <p className="font-semibold text-slate-100">Phase 3: Multi-Tab Research</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  Select up to {maxTabs} open tabs above, then ask to compare products, summarize articles,
                  or compare job requirements. Only selected tabs are read, and everything stays local.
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
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 text-xs text-slate-300">
                <p className="font-semibold text-slate-100">Local Webpage Assistant</p>
                <p className="mt-1.5 leading-relaxed text-slate-400">
                  Ask questions, summarize, extract facts, or automate actions on the active tab.
                  All text stays strictly on your machine via local Ollama (
                  <code className="text-sky-300">qwen3.5:4b</code>).
                </p>
                <ul className="mt-2.5 list-disc space-y-1 pl-4 text-[11px] text-slate-400">
                  <li>DOM text &amp; metadata are read only when you submit a request.</li>
                  <li>Screenshots are captured automatically if DOM text is insufficient.</li>
                </ul>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'whitespace-pre-wrap bg-sky-600 text-white'
                        : 'border border-slate-800 bg-slate-900 text-slate-100'
                    }`}
                  >
                    {msg.role === 'assistant' ? <FormattedMessage text={msg.content} /> : msg.content}
                  </div>

                  {msg.role === 'assistant' && msg.meta && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1 text-[10px] text-slate-400">
                      <span>{msg.meta.model}</span>
                      <span>•</span>
                      <span>{msg.meta.usedScreenshot ? 'DOM + Screenshot' : 'DOM text'}</span>
                      {msg.meta.chunksProcessed > 1 && (
                        <>
                          <span>•</span>
                          <span>{msg.meta.chunksProcessed} sections</span>
                        </>
                      )}
                      {msg.meta.totalMs !== null && (
                        <>
                          <span>•</span>
                          <span>{(msg.meta.totalMs / 1000).toFixed(1)}s</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}

            {loading && (
              <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-2.5 text-xs text-slate-300">
                <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
                <span>Reading page &amp; running local inference...</span>
              </div>
            )}
          </>
        )}

        <div ref={chatEndRef} />
      </main>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="border-t border-slate-800 bg-slate-900/90 p-3">
        {workspaceMode === 'single' && (
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
              {TASKS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTask(item.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    task === item.id
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={includeScreenshot}
                onChange={(e) => setIncludeScreenshot(e.target.checked)}
                disabled={task === 'automate'}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-800 accent-sky-500 disabled:opacity-40"
              />
              <span>Screenshot</span>
            </label>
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
                ? 'Describe your goal (e.g., Search Python jobs and summarize top 3)...'
                : workspaceMode === 'multi'
                  ? `Ask across ${selectedTabIds.length} selected tab(s) (e.g., Compare prices and specs)...`
                  : currentTaskConfig.placeholder
            }
            disabled={
              loading ||
              agentState?.status === 'running' ||
              multiTabState?.status === 'extracting' ||
              multiTabState?.status === 'analyzing' ||
              ['planning', 'running', 'recovering', 'waiting_for_approval', 'paused'].includes(autonomousState?.status)
            }
            className="flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={
              loading ||
              agentState?.status === 'running' ||
              multiTabState?.status === 'extracting' ||
              multiTabState?.status === 'analyzing' ||
              ['planning', 'running', 'recovering', 'waiting_for_approval', 'paused'].includes(autonomousState?.status) ||
              (workspaceMode === 'multi'
                ? !input.trim() || selectedTabIds.length === 0
                : workspaceMode === 'autonomous'
                  ? !input.trim()
                  : (task === 'ask' || task === 'extract' || task === 'automate') && !input.trim())
            }
            className="h-9 shrink-0 rounded-lg bg-sky-600 px-3 text-xs font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {workspaceMode === 'autonomous'
              ? 'Start'
              : workspaceMode === 'multi'
                ? 'Analyze'
                : task === 'automate'
                  ? 'Run'
                  : 'Send'}
          </button>
        </div>
      </form>
    </div>
  );
}
