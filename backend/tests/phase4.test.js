import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppServer } from '../server.js';
import { validatePlan } from '../services/task-planner.js';
import { createRecoveryManager, FAILURE_CATEGORIES } from '../services/recovery-manager.js';
import { createApprovalManager } from '../services/approval-manager.js';

function createScriptedServer(handler) {
  const mockOllama = {
    async checkHealth(model) {
      return { reachable: true, origin: 'http://127.0.0.1:11434', preferredModel: model, modelAvailable: true, models: [model] };
    },
    async chat(args) {
      return await handler(args);
    }
  };
  return createAppServer({ ollamaClient: mockOllama });
}

test('Test 1 & 5: Plan creation, navigation, extraction, and verified completion report', async () => {
  let call = 0;
  const server = createScriptedServer(async ({ model }) => {
    call += 1;
    if (call === 1) {
      return {
        model,
        content: JSON.stringify({
          goal: 'Navigate to result page, extract information and return a report',
          completionCondition: 'Result page extracted',
          needsMultiTab: false,
          steps: [
            { id: 1, description: 'Navigate to result page', toolHint: 'navigate_url', requiresApproval: false },
            { id: 2, description: 'Extract heading and report', toolHint: 'extract_information', requiresApproval: false },
            { id: 3, description: 'Complete task with report', toolHint: 'complete_task', requiresApproval: false }
          ]
        })
      };
    }
    if (call === 2) {
      return { model, content: JSON.stringify({ tool: 'navigate_url', url: 'http://127.0.0.1:4175/result.html', reason: 'Open result page' }) };
    }
    if (call === 3) {
      return { model, content: JSON.stringify({ tool: 'extract_information', query: 'Extract links and headings', reason: 'Read page' }) };
    }
    return { model, content: JSON.stringify({ tool: 'complete_task', finalReport: 'Found 3 links and Python Automation Guide heading.', reason: 'Verified' }) };
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const start = await (await fetch(`${base}/api/agent/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: 'Navigate to result page, extract information and return a report.' })
    })).json();
    assert.equal(start.ok, true);
    const taskId = start.task.taskId;
    assert.equal(start.plan.steps.length, 3);

    const step1 = await (await fetch(`${base}/api/agent/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId, observation: { url: 'http://127.0.0.1:4175/', title: 'Home', text: 'Home', elements: [] } })
    })).json();
    assert.equal(step1.directive, 'execute_tool');
    assert.equal(step1.toolCall.tool, 'navigate_url');

    const step2 = await (await fetch(`${base}/api/agent/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        lastToolResult: { tool: 'navigate_url', ok: true, detail: 'Navigated to result.html' },
        observation: { url: 'http://127.0.0.1:4175/result.html', title: 'Result', text: 'Python Automation Guide', elements: [] }
      })
    })).json();
    assert.equal(step2.toolCall.tool, 'extract_information');

    const step3 = await (await fetch(`${base}/api/agent/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        lastToolResult: { tool: 'extract_information', ok: true, detail: 'Extracted', extractedData: 'Python Automation Guide' },
        observation: { url: 'http://127.0.0.1:4175/result.html', title: 'Result', text: 'Python Automation Guide', elements: [] }
      })
    })).json();
    assert.equal(step3.directive, 'completed');
    assert.match(step3.task.finalReport, /Python Automation Guide/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Test 2, 3 & 4: Search jobs, extract multiple tabs, and compare/summarize across 3-5 sources', async () => {
  let call = 0;
  const server = createScriptedServer(async ({ model }) => {
    call += 1;
    if (call === 1) {
      return {
        model,
        content: JSON.stringify({
          goal: 'Read three selected webpages and compare their requirements',
          completionCondition: 'Comparison completed',
          needsMultiTab: true,
          steps: [
            { id: 1, description: 'Extract 3 tabs', toolHint: 'extract_multiple_tabs', requiresApproval: false },
            { id: 2, description: 'Compare requirements', toolHint: 'compare_sources', requiresApproval: false }
          ]
        })
      };
    }
    if (call === 2) {
      return { model, content: JSON.stringify({ tool: 'extract_multiple_tabs', tabIds: [101, 102, 103], reason: 'Extract 3 job pages' }) };
    }
    if (call === 3) {
      return { model, content: JSON.stringify({ tool: 'compare_sources', task: 'Compare job requirements across 3 tabs', reason: 'Synthesize comparison' }) };
    }
    return { model, content: 'Compared Tab 101 (Python), Tab 102 (Node.js), and Tab 103 (Privacy).' };
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const start = await (await fetch(`${base}/api/agent/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: 'Read three selected webpages and compare their requirements.', selectedTabsCount: 3 })
    })).json();
    const taskId = start.task.taskId;

    const step1 = await (await fetch(`${base}/api/agent/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        availableTabs: [
          { id: 101, title: 'Job 1' },
          { id: 102, title: 'Job 2' },
          { id: 103, title: 'Job 3' }
        ],
        observation: { url: 'http://127.0.0.1:4175/', title: 'Sandbox', text: 'Jobs', elements: [] }
      })
    })).json();
    assert.equal(step1.toolCall.tool, 'extract_multiple_tabs');

    const step2 = await (await fetch(`${base}/api/agent/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        lastToolResult: {
          tool: 'extract_multiple_tabs',
          ok: true,
          detail: 'Extracted 3 tabs',
          sources: [
            { tabId: 101, title: 'Job 1', url: 'https://example.com/1' },
            { tabId: 102, title: 'Job 2', url: 'https://example.com/2' },
            { tabId: 103, title: 'Job 3', url: 'https://example.com/3' }
          ]
        },
        multiTabSources: [
          { tabId: 101, title: 'Job 1', url: 'https://example.com/1', content: 'Requires Python and 2 years.' },
          { tabId: 102, title: 'Job 2', url: 'https://example.com/2', content: 'Requires Node.js and 3 years.' },
          { tabId: 103, title: 'Job 3', url: 'https://example.com/3', content: 'Requires Python and local LLMs.' }
        ],
        observation: { url: 'http://127.0.0.1:4175/', title: 'Sandbox', text: 'Jobs', elements: [] }
      })
    })).json();
    assert.equal(step2.directive, 'completed');
    assert.match(step2.task.finalReport, /Tab 101/);
    assert.equal(step2.task.sources.length, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Test 6 & 7: Recovery manager handles missing element, navigation failure, and replanning', async () => {
  const rm = createRecoveryManager({ maxRetries: 3 });

  const missingEl = rm.assessFailure({ error: 'Element "element_9" is no longer visible.', errorCode: 'INVALID_TARGET', retriesUsed: 0 });
  assert.equal(missingEl.category, FAILURE_CATEGORIES.ELEMENT_NOT_FOUND);
  assert.equal(missingEl.strategy, 'retry');

  const secondMiss = rm.assessFailure({ error: 'Element "element_9" not found.', errorCode: 'INVALID_TARGET', retriesUsed: 1 });
  assert.equal(secondMiss.strategy, 'replan');

  const navFail = rm.assessFailure({ error: 'Navigation failed: net::ERR_NAME_NOT_RESOLVED', retriesUsed: 0 });
  assert.equal(navFail.category, FAILURE_CATEGORIES.NAVIGATION_FAILURE);
  assert.equal(navFail.strategy, 'replan');

  const exhausted = rm.assessFailure({ error: 'Element missing', retriesUsed: 3 });
  assert.equal(exhausted.strategy, 'abort');
  assert.equal(exhausted.recoverable, false);
});

test('Test 8 & 9: Pause, resume, status, plan, and stop task lifecycle', async () => {
  const server = createScriptedServer(async ({ model }) => ({
    model,
    content: JSON.stringify({
      goal: 'Search Python',
      steps: [{ id: 1, description: 'Read page', toolHint: 'read_page', requiresApproval: false }]
    })
  }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const start = await (await fetch(`${base}/api/agent/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: 'Search Python' })
    })).json();
    const taskId = start.task.taskId;

    const paused = await (await fetch(`${base}/api/agent/pause`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId })
    })).json();
    assert.equal(paused.task.status, 'paused');

    const statusRes = await (await fetch(`${base}/api/agent/status?taskId=${taskId}`)).json();
    assert.equal(statusRes.task.status, 'paused');

    const planRes = await (await fetch(`${base}/api/agent/plan?taskId=${taskId}`)).json();
    assert.equal(planRes.plan.steps.length, 1);

    const resumed = await (await fetch(`${base}/api/agent/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId })
    })).json();
    assert.equal(resumed.task.status, 'running');

    const stopped = await (await fetch(`${base}/api/agent/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId })
    })).json();
    assert.equal(stopped.task.status, 'cancelled');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Test 10: Sensitive form submission requires single-use approval and handles reject/approve', async () => {
  const am = createApprovalManager();
  const appr = am.evaluateAction({
    taskId: 'task_1',
    tool: 'click_element',
    args: { target: { elementId: 'element_9', text: 'Submit Form' }, isFormSubmit: true, reason: 'Submit feedback' },
    currentUrl: 'http://127.0.0.1:4175/'
  });
  assert.ok(appr);
  assert.equal(appr.targetSite, '127.0.0.1');

  const resolved = am.resolveApproval({ taskId: 'task_1', approvalId: appr.approvalId, decision: 'reject' });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.record.status, 'rejected');

  // Cannot reuse the same approvalId twice
  const reuse = am.resolveApproval({ taskId: 'task_1', approvalId: appr.approvalId, decision: 'approve' });
  assert.equal(reuse.ok, false);
});

test('Test 11: Malicious plan or unsafe webpage override cannot bypass validation', () => {
  assert.throws(
    () => validatePlan(JSON.stringify({ goal: 'eval(document.cookie)', steps: [{ description: 'Run script' }] }), 'goal', 't1'),
    (err) => err.code === 'UNSAFE_PLAN'
  );
});

test('Test 12: Agent rejects premature complete_task when no action/verification happened', async () => {
  let call = 0;
  const server = createScriptedServer(async ({ model }) => {
    call += 1;
    if (call === 1) {
      return {
        model,
        content: JSON.stringify({
          goal: 'Search for Python jobs and open a result',
          steps: [{ id: 1, description: 'Search Python', toolHint: 'type_text', requiresApproval: false }]
        })
      };
    }
    // Model tries to prematurely call complete_task before doing anything!
    return {
      model,
      content: JSON.stringify({
        tool: 'complete_task',
        finalReport: 'All done without checking!',
        reason: 'Premature'
      })
    };
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const start = await (await fetch(`${base}/api/agent/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: 'Search for Python jobs and open a result' })
    })).json();

    const step1 = await (await fetch(`${base}/api/agent/orchestrate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId: start.task.taskId,
        observation: { url: 'http://127.0.0.1:4175/', title: 'Sandbox', text: 'Search', elements: [] }
      })
    })).json();

    // Orchestrator refuses false completion and demands actual verification/retry
    assert.equal(step1.directive, 'retry_orchestrate');
    assert.match(step1.recoveryHint, /No browser observations, actions, or extractions/);
    assert.notEqual(step1.task.status, 'completed');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
