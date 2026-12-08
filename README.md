# Local Browser AI

A privacy-first Chrome Extension (Manifest V3) powered **100% locally** by **Ollama** (`qwen3.5:4b`) and a **native Node.js HTTP backend**—similar to Claude for Chrome, with zero cloud AI calls, zero telemetry, and no external data uploads.

```text
+-------------------+      +-----------------------+      +-----------------------+      +------------------+
|  Active Tab(s)    | <--> | Chrome Extension MV3  | <--> | Local Node.js Server  | <--> |  Local Ollama    |
|  DOM & Actions    |      | Side Panel + Worker   |      | 127.0.0.1:8787        |      |  127.0.0.1:11434 |
|  (User-Authorized)|      | (React + Content JS)  |      | Validate/Plan/Context |      |  (qwen3.5:4b)    |
+-------------------+      +-----------------------+      +-----------------------+      +------------------+

Data Flow:
  1. User Prompt       -> React Side Panel -> background.js (Service Worker)
  2. On-Demand Read    -> content.js / page-reader.js extracts DOM (passwords/tokens stripped)
  3. Sanitize & Prompt -> server.js -> validator.js -> <untrusted_...> prompt isolation
  4. Local Inference   -> ollama.js -> http://127.0.0.1:11434/api/chat (qwen3.5:4b)
  5. Validate & Act    -> JSON validated -> ApprovalDialog (if sensitive) -> action-executor.js
  6. Verify & Render   -> Re-observe DOM / attribute tab sources -> Side Panel UI
```

---

## Key Capabilities by Phase

- **Phase 1 — Local Webpage Assistant (`Current Page` → `Ask` / `Summarize` / `Extract`)**
  - On-demand DOM text & metadata extraction (with full-page chunked reading up to `33,000` chars).
  - Automatic or manual visible-tab screenshot fallback (`chrome.tabs.captureVisibleTab`) when DOM text is sparse or visual-heavy.
- **Phase 2 — Browser Automation (`Current Page` → `Automate`)**
  - `OBSERVE → THINK → VALIDATE → EXECUTE → VERIFY → REPEAT` loop.
  - Supports `click`, `type`, `scroll`, `navigate`, `wait`, `extract`, and `finish` with stable `data-lba-id` element targeting, password/token redaction, and anti-loop guards.
- **Phase 3 — Multi-Tab Intelligence (`Multi-Tab` Mode)**
  - Explicit user selection of up to `5` eligible `http(s)` tabs (unselected tabs are never read).
  - Sequential extraction, line deduplication, context budgeting, stale/closed tab tracking, and source-attributed cross-tab comparisons/summaries.
- **Phase 4 — Autonomous Browser Agent (`Autonomous` Mode)**
  - Natural-language task planning (`1..10` validated steps), tool orchestration across Phase 2 & Phase 3 tools, error recovery & dynamic replanning, single-use human approval for sensitive actions, pause/resume/stop controls, and completion verification.

---

## Privacy & Security Architecture

- **100% Local Inference:** `ollama.js` strictly enforces loopback-only Ollama endpoints (`127.0.0.1`, `localhost`, `::1`).
- **Localhost-Only Backend:** `server.js` binds strictly to `127.0.0.1:8787`, validates `Host` headers against DNS rebinding, and restricts CORS to `chrome-extension://*` and loopback origins.
- **No Passive Tab Snooping:** DOM scripts are injected on demand via `chrome.scripting.executeScript` only when the user initiates a request. Tab lifecycle listeners track only already-selected/cached research tabs.
- **Untrusted Webpage Isolation:** All webpage text, headings, elements, and multi-tab sources are wrapped in explicit `<untrusted_...>` boundaries so prompt injections inside pages cannot override user instructions.
- **Zero Arbitrary JavaScript:** No `eval`, `new Function`, or LLM-generated script execution. `javascript:`, `chrome://`, `about:`, `file://`, and Chrome Web Store pages are rejected.
- **Sensitive Data Protection:** Password fields and inputs matching `password|passcode|pin|cvv|card|credit|ssn|token|secret|auth|otp` have values stripped before reaching the backend/LLM.
- **Human-in-the-Loop Approval:** Form submissions (non-search), messaging, purchases, file actions, account edits, and cross-domain navigations pause for single-use approval (`Approve`, `Reject`, or `Cancel Task`).

---

## Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Extension UI** | JavaScript, React 19, Vite 6, Tailwind CSS v4 |
| **Chrome APIs** | Manifest V3, Side Panel API, Tabs API, Scripting API, Runtime Messaging API, Content Scripts |
| **Backend** | Node.js (ES Modules), Native `node:http`, Native `fetch`, `node:test` (zero external runtime dependencies) |
| **Local AI** | Ollama (`http://127.0.0.1:11434`), default model `qwen3.5:4b` |
| **Storage** | In-memory only (no database in Phases 1–4) |

---

## Project Folder Structure

```text
local-browser-ai/
├── README.md
├── backend/
│   ├── package.json                    # ES module config & native `node --test` runner
│   ├── server.js                       # Native Node.js HTTP server (127.0.0.1:8787)
│   ├── prompts/
│   │   ├── browser-agent.js            # Phase 1 & Phase 2 prompts + compact observation builder
│   │   └── multi-tab-agent.js          # Phase 3 cross-tab prompt + source-isolated blocks
│   ├── services/
│   │   ├── ollama.js                   # Loopback-enforced Ollama /api/tags & /api/chat client
│   │   ├── validator.js                # Request, URL, screenshot, action & multi-tab validators
│   │   ├── agent.js                    # Phase 1 chunked reader & Phase 2 action planner
│   │   ├── context-manager.js          # Line deduplication & per-tab/overall token budgets
│   │   ├── tab-context.js              # In-memory multi-tab store (TTL, stale & close sync)
│   │   ├── multi-tab-agent.js          # Phase 3 cross-tab analysis orchestrator
│   │   ├── task-state.js               # Phase 4 task lifecycle, deduplication & limits
│   │   ├── task-planner.js             # Phase 4 JSON plan generator, validator & replanner
│   │   ├── recovery-manager.js         # Phase 4 failure classifier & retry/replan/abort logic
│   │   ├── approval-manager.js         # Phase 4 single-use human confirmation manager
│   │   └── agent-orchestrator.js       # Phase 4 plan/tool orchestrator & goal verification
│   └── tests/
│       ├── backend.test.js             # Phase 1 & Phase 2 unit + HTTP integration tests
│       ├── phase3.test.js              # Phase 3 tests (12 scenarios)
│       └── phase4.test.js              # Phase 4 tests (12 scenarios)
├── extension/
│   ├── manifest.json                   # MV3 manifest with minimal permissions
│   ├── package.json                    # React, Vite, Tailwind dependencies
│   ├── vite.config.js                  # Bundles sidepanel.html & copies scripts into dist/
│   ├── sidepanel.html                  # Extension Side Panel entry HTML
│   ├── background.js                   # MV3 service worker coordinating Phases 1-4
│   ├── tab-manager.js                  # Eligible tab list, max-5 selection, cache & staleness
│   ├── content.js                      # Phase 1 on-demand DOM & metadata reader
│   ├── content/
│   │   ├── page-reader.js              # Phase 2 DOM observer & Phase 3 multi-tab extractor
│   │   └── action-executor.js          # Phase 2 DOM click, type, scroll, wait & extract runner
│   └── src/
│       ├── main.jsx                    # React mount
│       ├── style.css                   # Tailwind CSS v4 import
│       ├── App.jsx                     # Side Panel UI (Current Page, Multi-Tab, Autonomous)
│       └── components/
│           ├── FormattedMessage.jsx    # Safe inline Markdown renderer (no raw HTML injection)
│           ├── ActionStatus.jsx        # Phase 2 step log, confirmation & Stop button
│           ├── TabSelector.jsx         # Phase 3 eligible tab picker (max 5)
│           ├── ResearchResults.jsx     # Phase 3 progress, Cancel & consolidated output
│           ├── SourceReference.jsx     # Clickable source card (focuses Chrome tab)
│           ├── TaskPlan.jsx            # Phase 4 step-by-step plan viewer
│           ├── AgentProgress.jsx       # Phase 4 status, action/retry counters, Pause/Resume/Stop
│           ├── ApprovalDialog.jsx      # Phase 4 sensitive-action approval prompt
│           └── TaskResult.jsx          # Phase 4 final verified report & source list
└── test-site/
    ├── server.js                       # Local static test server (127.0.0.1:4175)
    ├── index.html                      # Local sandbox (search, links, scroll, table, form, XSS test)
    └── result.html                     # Search result target page
```

---

## System Architecture

```mermaid
flowchart LR
    UI["React Side Panel (App.jsx)"] <-->|"chrome.runtime Messaging"| BG["Service Worker (background.js)"]
    BG <-->|"Tab State & Cache"| TM["Tab Manager (tab-manager.js)"]
    BG <-->|"chrome.scripting & tabs.sendMessage"| CS1["DOM Reader (content.js / page-reader.js)"]
    BG <-->|"chrome.tabs.sendMessage"| CS2["Action Executor (action-executor.js)"]
    BG <-->|"HTTP JSON (127.0.0.1:8787)"| API["Native Node.js Server (server.js)"]

    subgraph Backend["Local Backend (127.0.0.1:8787)"]
        API --> VAL["Validator (validator.js)"]
        VAL --> P12["Phase 1 & 2 Agent (agent.js)"]
        VAL --> P3["Phase 3 Multi-Tab Agent (multi-tab-agent.js)"]
        VAL --> P4["Phase 4 Orchestrator (agent-orchestrator.js)"]
        P3 <--> CM["Context & Tab Managers"]
        P4 <--> TP["TaskPlanner / State / Recovery / Approval"]
        P12 --> OL["Ollama Client (ollama.js)"]
        P3 --> OL
        P4 --> OL
    end

    OL <-->|"HTTP JSON (127.0.0.1:11434)"| OLLAMA["Local Ollama (qwen3.5:4b)"]
```

---

## End-to-End Data Flows

### 1. Phase 1 — Webpage Q&A / Summarize / Extract

```mermaid
sequenceDiagram
    participant U as User / Side Panel
    participant BG as background.js
    participant CS as content.js
    participant BE as Backend /api/analyze
    participant OL as Ollama (qwen3.5:4b)

    U->>BG: RUN_PAGE_TASK (ask / summarize / extract)
    BG->>CS: Inject & EXTRACT_PAGE_CONTENT
    CS-->>BG: URL, title, metadata, text (<=33k chars), domStatus
    opt domStatus == "insufficient" or Screenshot checked
        BG->>BG: chrome.tabs.captureVisibleTab (JPEG 65%)
    end
    BG->>BE: POST /api/analyze
    BE->>BE: Validate & split >5.5k chars into chunks (max 6)
    BE->>OL: POST /api/chat (think: false)
    OL-->>BE: Grounded answer (or [NEEDS_SCREENSHOT])
    BE-->>BG: Validated Phase 1 response
    BG-->>U: Render FormattedMessage + metadata badge
```

### 2. Phase 2 — Browser Automation Loop

```mermaid
flowchart TD
    O["1. OBSERVE: page-reader.js assigns stable data-lba-id & redacts passwords"] --> T["2. THINK: POST /api/agent/step ranks top 35 elements & asks Ollama (format: json)"]
    T --> V["3. VALIDATE: validator.js blocks JS/eval/sensitive targets & flags form submits"]
    V -->|"requiresApproval: true"| AP["Pause in ActionStatus.jsx for Approve / Cancel"]
    AP -->|Approved| EX
    V -->|"requiresApproval: false"| EX["4. EXECUTE: action-executor.js / chrome.tabs.update (10s timeout)"]
    EX --> VF["5. VERIFY: Re-observe updated DOM, check loop-breaker & retry <= 3"]
    VF -->|"action != finish & step < 10"| O
    VF -->|"action == finish"| DONE["Task Completed"]
```

### 3. Phase 3 — Multi-Tab Intelligence

1. **Select:** `TabSelector.jsx` requests `GET_ELIGIBLE_TABS` (`tab-manager.js` returns open `http(s)` tabs; max `5` selectable).
2. **Extract:** `background.js` iterates sequentially over only selected `tabIds`, reusing fresh cached extractions and running `EXTRACT_MULTI_TAB` (`8s` timeout) on uncached/stale tabs.
3. **Budget & Isolate:** `context-manager.js` deduplicates boilerplate lines and allocates an overall `7,500`-char budget evenly across selected tabs; `multi-tab-agent.js` wraps each tab in `<untrusted_tab_source tabId="..." ...>` tags.
4. **Analyze:** One sequential `POST /api/chat` (`num_ctx: 4096`) produces structured findings citing `[Tab <id>: <title> (<domain>)]`.
5. **Lifecycle Sync:** Closing or navigating a selected tab triggers `tabManager.handleTabRemoved` / `handleTabUpdated` and syncs `/api/tabs/context`.

### 4. Phase 4 — Autonomous Browser Agent

```mermaid
flowchart TD
    G["User Goal (Autonomous Tab)"] --> P["POST /api/agent/start -> task-planner.js creates & validates 1..10 step plan"]
    P --> L["background.js Loop: Observe active tab + list eligible tabs"]
    L --> OR["POST /api/agent/orchestrate -> Select 1 registered tool"]
    OR -->|"Sensitive Action"| AD["ApprovalDialog.jsx -> POST /api/agent/approval (Approve / Reject / Cancel)"]
    OR -->|"compare/summarize/collect_research"| MT["Reuse Phase 3 multiTabAgent"]
    OR -->|"complete_task"| VER["verifyCompletion() blocks premature finish if no evidence"]
    OR -->|"Browser / Tab Tool"| EX["Execute tool (click, type, scroll, navigate, extract, tabs) -> 20 actions max"]
    EX -->|"Failure"| REC["recovery-manager.js -> retry / taskPlanner.replan / abort after 3 retries"]
    REC --> L
    EX -->|"Success"| L
    VER -->|"Verified"| REP["TaskResult.jsx: Final report + clickable sources"]
```

---

## Backend API Reference (`http://127.0.0.1:8787`)

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/` | Backend liveness summary (`phase: 4`) |
| `GET` | `/health` | Privacy flags, Ollama reachability, and available local models |
| `POST` | `/api/analyze` *(alias `/api/chat`)* | **Phase 1:** Analyze active page (`ask`, `summarize`, `extract`, optional screenshot) |
| `POST` | `/api/agent/step` | **Phase 2:** Plan & validate one JSON browser action from DOM observation |
| `POST` | `/api/agent/cancel` | **Phase 2:** Cancel active Phase 2 task (`409 TASK_CANCELLED` on further steps) |
| `GET` | `/api/tabs/context` | **Phase 3:** Inspect current in-memory multi-tab research context snapshot |
| `POST` | `/api/tabs/context` | **Phase 3:** Sync `remove` or `mark_stale` for tracked tab IDs |
| `POST` | `/api/multi-tab/analyze` | **Phase 3:** Cross-tab analysis across `1..5` verified tab sources |
| `POST` | `/api/agent/start` | **Phase 4:** Create autonomous task & validated step plan |
| `POST` | `/api/agent/orchestrate` | **Phase 4:** Run one observe → select tool → validate → recovery/approval step |
| `POST` | `/api/agent/pause` | **Phase 4:** Pause running autonomous task |
| `POST` | `/api/agent/resume` | **Phase 4:** Resume paused autonomous task |
| `POST` | `/api/agent/stop` | **Phase 4:** Stop task and abort in-flight Ollama request |
| `GET` | `/api/agent/status` | **Phase 4:** Retrieve current task state snapshot (`?taskId=...`) |
| `GET` | `/api/agent/plan` | **Phase 4:** Retrieve current task execution plan (`?taskId=...`) |
| `POST` | `/api/agent/approval` | **Phase 4:** Resolve pending single-use approval (`approve`, `reject`, `cancel`) |

---

## Execution Limits & Configuration

### Built-in Limits
- **Phase 1:** Max `33,000` extracted chars (`6` chunks × `5,500` chars), `8 MB` HTTP body limit.
- **Phase 2:** Max `10` actions per task, `3` retries, `10s` per-action timeout.
- **Phase 3:** Max `5` selected tabs, `12,000` raw chars/tab, `7,500` overall LLM char budget, `15 min` context TTL, `8s` per-tab extraction timeout.
- **Phase 4:** Max `20` actions, `10` plan steps, `3` recovery retries, `1` active autonomous task, `5 min` overall task timeout.

### Environment Variables (Backend)
- `PORT` — Backend listen port (default: `8787`, always bound to `127.0.0.1`)
- `OLLAMA_BASE_URL` — Must resolve to localhost/loopback (default: `http://127.0.0.1:11434`)
- `OLLAMA_MODEL` — Local Ollama model tag (default: `qwen3.5:4b`)
- `OLLAMA_NUM_CTX` — Default context window for Phase 1 (default: `2048`; Phases 2–4 use `4096`)
- `OLLAMA_NUM_PREDICT` — Default max generated tokens (default: `384`)
- `OLLAMA_KEEP_ALIVE` — How long Ollama keeps the model warm in memory (default: `30m`)
- `TEST_SITE_PORT` — Local sandbox port in `test-site/server.js` (default: `4175`)

---

## Local Setup & Running

### 1. Start Ollama & Pull Model
Ensure [Ollama](https://ollama.com) is installed and running locally:
```bash
ollama pull qwen3.5:4b
```

### 2. Start the Local Backend
```powershell
cd "d:\Browzer extenstion\local-browser-ai\backend"
npm test
npm start
```
Verify health at `http://127.0.0.1:8787/health`.

### 3. Build & Load the Chrome Extension
```powershell
cd "d:\Browzer extenstion\local-browser-ai\extension"
npm install
npm run build
```
In Chrome:
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `d:\Browzer extenstion\local-browser-ai\extension\dist` *(select the `dist` folder, not the `extension` root)*.
3. Open any normal `http://` or `https://` tab (Chrome restricts `chrome://` and Web Store tabs) and click the **Local Browser AI** toolbar icon to open the Side Panel.

### 4. (Optional) Start the Local Test Sandbox
```powershell
cd "d:\Browzer extenstion\local-browser-ai\test-site"
node server.js
```
Open `http://127.0.0.1:4175/` in Chrome to test search, multi-link navigation, scroll extraction, form confirmation prompts, and prompt-injection defense safely offline.

---

## Automated Verification
Run all Phase 1, 2, 3, and 4 unit & HTTP integration tests (`25` tests via Node's built-in `node:test`):
```powershell
cd "d:\Browzer extenstion\local-browser-ai\backend"
npm test
```
