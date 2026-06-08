# Agent RL — GAIA Benchmark Platform on Cloudflare

**Goal:** A web app where you pick a Cloudflare Workers AI model, run it against the GAIA benchmark, and see accuracy results in real time — with a built-in RL loop that improves agent performance over iterations.

---

## 1. GAIA Benchmark — What We're Evaluating

**Dataset:** `gaia-benchmark/GAIA` on HuggingFace — 466 hand-crafted tasks requiring real-world multi-step reasoning.

| Split | Size | Answers |
|-------|------|---------|
| Validation | 165–166 | Public (use for dev) |
| Test | 300 | Hidden (leaderboard only) |

**Three difficulty levels:**

| Level | Steps | Tools | Human accuracy |
|-------|-------|-------|----------------|
| 1 | < 5 | None or minimal | ~92% |
| 2 | 5–10 | Web search + calculator | ~92% |
| 3 | Arbitrary | File reading + multimodal + code | ~92% |

GPT-4 plugins scored ~15% in 2023. The 2026 SOTA reaches ~92% with multi-agent proprietary systems. Open-source RL-trained 4B models (LiteResearcher) now hit **71.3%**.

**Scoring:** Exact string match against a short, unambiguous ground-truth answer. Binary reward makes this ideal for RL.

**Tools agents need:**
- Web search / browsing (required for most Level 2+)
- Python / code execution (Level 2–3)
- Calculator (arithmetic-heavy sub-tasks)
- File reading (PDFs, images, audio attached to some questions)
- Image understanding / multimodal (Level 3)

**Example Level 3 question:**
> "Which fruits shown in the 2008 painting *Embroidery from Uzbekistan* were served at the October 1949 breakfast menu of the ocean liner later used as a floating prop in *The Last Voyage*?"

Expected answer: `"oranges, grapes"` — requires image search → film research → historical archival → set intersection.

**Key baselines (2025–2026):**

| Agent | Score |
|-------|-------|
| Human | ~92% |
| GPT-4 + plugins (2023) | ~15% |
| Claude Opus 4 | ~64.8% |
| Claude 3.7 Sonnet | ~74% |
| LiteResearcher-4B (RL, 2026) | 71.3% |
| Top leaderboard (proprietary) | 92–93% |

---

## 2. Agent RL — The Core Concept

GAIA's binary reward (correct/incorrect final answer) is a perfect RL signal — no human labeling required.

**What "Agent RL" means in this app:**

```
Episode:  question → agent loop (tool calls) → final answer
Reward:   +1 if exact match, 0 otherwise
Policy:   the model + system prompt + few-shot context
```

**Four RL layers, escalating in complexity:**

| Layer | Method | Requires |
|-------|--------|---------|
| 1 | In-context RL (prompt optimization) | Just inference |
| 2 | Parameter search (temp, top-p) | Multiple inference runs |
| 3 | Contextual bandit (model routing) | Cross-model data |
| 4 | GRPO fine-tuning export | External GPU cluster |

Layers 1–3 run fully on Cloudflare. Layer 4 exports trajectories in GRPO format for offline training (HuggingFace, Modal, etc.).

---

## 3. System Architecture

```
┌─────────────────────────────────────────────────────────┐
│                   Cloudflare Pages                       │
│              React + Vite (Static Site)                  │
│   ModelSelector │ RunConfig │ LiveProgress │ Dashboard   │
└────────────────────┬────────────────────────────────────┘
                     │ fetch / SSE
┌────────────────────▼────────────────────────────────────┐
│              Cloudflare Worker (Hono)                    │
│   /api/models  /api/runs  /api/runs/:id/stream           │
│   /api/results /api/rl/export                            │
└────┬──────────────┬──────────────────┬──────────────────┘
     │              │                  │
     ▼              ▼                  ▼
 Queues         D1 (SQL)           KV (Cache)
 (async jobs)   (results +         (question
                 questions)         lookup)
     │
     ▼
┌──────────────────────────────────────┐
│        Cloudflare Workflows           │
│       BenchmarkWorkflow               │
│  for each question (parallel steps): │
│    1. load question from D1           │
│    2. run GAIA agent loop             │
│    3. score answer                    │
│    4. store result                    │
│    5. push progress to DO             │
└──────────────┬───────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│         GAIA Agent (Worker)           │
│   ReAct loop: Thought → Tool → Obs   │
│   Models: llama-3.1-70b-instruct     │
│           llama-3.1-8b-instruct      │
│           mistral-7b-instruct        │
│   Tools: webSearch, calculator,      │
│          codeEval, fileReader        │
└──────────────┬───────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│         Workers AI  (env.AI)          │
│   + AI Gateway (logging, caching)    │
│   + R2 (GAIA attached files)         │
│   + Durable Objects (run progress)   │
│   + Analytics Engine (metrics)       │
└──────────────────────────────────────┘
```

---

## 4. Tech Stack

| Layer | Technology | Rationale |
|-------|-----------|-----------|
| Frontend | React + Vite → **Cloudflare Pages** | Static site, auto-deploy from git |
| API | **Hono** on Workers | Typed, lightweight, edge-native |
| Orchestration | **Cloudflare Workflows** | Built-in retry, step caching, parallelism, unlimited wall-clock |
| Inference | **Workers AI** (Llama 3.1 70B/8B, Mistral 7B) | Native binding, tool calling |
| AI observability | **AI Gateway** | Per-request cost tracking, caching, multi-provider fallback |
| Results DB | **D1 (SQLite)** | Structured queries, complex analytics joins |
| Questions cache | **KV** | Sub-ms lookup by question ID |
| Async jobs | **Queues** | Decouple HTTP from long-running work |
| Real-time push | **Durable Objects** (+ SSE) | Coordinate progress across parallel Workflow steps |
| Dataset files | **R2** | Store attached PDFs, images, audio from GAIA questions |
| Metrics | **Analytics Engine** | High-cardinality per-step latency, cost, token usage |
| Deployment | **Wrangler** | `wrangler deploy`, `wrangler dev` |

---

## 5. Available Workers AI Models

Models to expose in the UI (all support chat completion + tool calling):

| Model ID | Neurons/call | Best for |
|----------|-------------|---------|
| `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | ~2000 | Highest accuracy |
| `@cf/meta/llama-3.1-8b-instruct` | ~200 | Speed/cost balance |
| `@cf/mistral/mistral-7b-instruct-v0.1` | ~50 | Fastest/cheapest |
| `@cf/google/gemma-3-12b-it` | ~400 | Strong reasoning |
| `@cf/deepseek-ai/deepseek-r1-distill-qwen-32b` | ~800 | Multi-step reasoning |

**Rate limits:** Free tier = 10,000 neurons/day. For a 165-question Level 1 run using Llama 8B (~200 neurons × 5 steps avg = 1,000 neurons/question) → ~165,000 neurons = ~17× daily free quota → paid tier required for full runs.

**Estimated cost per run (paid tier, Llama 8B, 165 questions):**
- ~165 × 5 steps × 200 neurons = ~165,000 neurons
- At Cloudflare pricing → check current rate at `developers.cloudflare.com/workers-ai/platform/pricing`

---

## 6. Data Model (D1 Schema)

```sql
-- Pre-loaded from HuggingFace validation split (165 questions)
CREATE TABLE gaia_questions (
  id          TEXT PRIMARY KEY,  -- original task_id
  level       INTEGER NOT NULL,  -- 1, 2, or 3
  question    TEXT NOT NULL,
  answer      TEXT,              -- NULL for test split
  file_name   TEXT,              -- companion file key in R2
  file_type   TEXT,              -- 'pdf' | 'image' | 'audio' | NULL
  annotator   TEXT               -- JSON: steps, tools, source
);

-- One row per benchmark run (model × config × timestamp)
CREATE TABLE benchmark_runs (
  id                  TEXT PRIMARY KEY,  -- UUID
  model_id            TEXT NOT NULL,
  level_filter        INTEGER,           -- NULL = all levels
  question_count      INTEGER,
  status              TEXT NOT NULL DEFAULT 'pending',
  -- pending | running | completed | failed
  total_questions     INTEGER DEFAULT 0,
  completed_questions INTEGER DEFAULT 0,
  correct_answers     INTEGER DEFAULT 0,
  total_tokens        INTEGER DEFAULT 0,
  total_cost_usd      REAL DEFAULT 0,
  rl_iteration        INTEGER DEFAULT 0, -- which RL round
  created_at          INTEGER NOT NULL,
  completed_at        INTEGER
);

-- One row per question per run
CREATE TABLE benchmark_results (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL REFERENCES benchmark_runs(id),
  question_id     TEXT NOT NULL REFERENCES gaia_questions(id),
  level           INTEGER NOT NULL,
  agent_answer    TEXT,
  expected_answer TEXT,
  is_correct      INTEGER NOT NULL DEFAULT 0, -- 0 | 1
  steps_taken     INTEGER DEFAULT 0,
  tokens_used     INTEGER DEFAULT 0,
  latency_ms      INTEGER,
  trajectory      TEXT,  -- JSON array of {step, thought, tool, tool_input, observation}
  error           TEXT,  -- if agent errored
  created_at      INTEGER NOT NULL
);

-- Successful trajectories used for in-context RL
CREATE TABLE rl_demonstrations (
  id              TEXT PRIMARY KEY,
  question_id     TEXT NOT NULL REFERENCES gaia_questions(id),
  run_id          TEXT NOT NULL REFERENCES benchmark_runs(id),
  trajectory      TEXT NOT NULL,  -- JSON, same shape as benchmark_results.trajectory
  model_id        TEXT NOT NULL,
  steps_taken     INTEGER,
  selected_at     INTEGER  -- when promoted to few-shot pool
);

-- Model routing policy (contextual bandit state)
CREATE TABLE model_routing (
  model_id        TEXT NOT NULL,
  level           INTEGER NOT NULL,
  attempts        INTEGER DEFAULT 0,
  successes       INTEGER DEFAULT 0,
  updated_at      INTEGER,
  PRIMARY KEY (model_id, level)
);

CREATE INDEX idx_results_run    ON benchmark_results(run_id);
CREATE INDEX idx_results_q      ON benchmark_results(question_id);
CREATE INDEX idx_runs_model     ON benchmark_runs(model_id);
CREATE INDEX idx_questions_level ON gaia_questions(level);
```

---

## 7. API Design

All routes under `/api`, served by the Hono Worker.

```
GET  /api/models                    → list of available Workers AI model IDs
GET  /api/questions?level=1&limit=10 → sample questions from D1
POST /api/runs                      → create + enqueue benchmark run
     body: { modelId, level, questionCount, rlIteration }
GET  /api/runs                      → list runs (paginated)
GET  /api/runs/:id                  → run status + aggregate stats
GET  /api/runs/:id/stream           → SSE stream of live progress events
GET  /api/runs/:id/results          → paginated per-question results
GET  /api/runs/:id/trajectory/:qid  → full agent trajectory for one question
GET  /api/rl/demonstrations         → current few-shot pool
POST /api/rl/export                 → export trajectories as GRPO training JSONL
GET  /api/analytics/accuracy        → accuracy over time per model
GET  /api/analytics/cost            → token cost per model per level
```

**SSE event schema** (`/api/runs/:id/stream`):
```json
{
  "type": "progress",
  "questionId": "abc123",
  "level": 2,
  "isCorrect": true,
  "stepsUsed": 4,
  "completed": 47,
  "total": 165
}
```

---

## 8. File Structure

```
agent-rl/
├── packages/
│   ├── frontend/                    # Cloudflare Pages
│   │   ├── src/
│   │   │   ├── components/
│   │   │   │   ├── ModelSelector.tsx
│   │   │   │   ├── BenchmarkConfig.tsx
│   │   │   │   ├── RunProgress.tsx      # SSE consumer + live bar
│   │   │   │   ├── ResultsDashboard.tsx # accuracy charts
│   │   │   │   ├── TrajectoryViewer.tsx # step-by-step tool calls
│   │   │   │   └── RLPanel.tsx          # RL iteration controls
│   │   │   ├── pages/
│   │   │   │   ├── index.tsx            # run launcher
│   │   │   │   ├── runs/[id].tsx        # live run view
│   │   │   │   └── compare.tsx          # multi-model comparison
│   │   │   └── lib/api.ts
│   │   ├── vite.config.ts
│   │   └── package.json
│   └── worker/                      # Cloudflare Worker
│       ├── src/
│       │   ├── index.ts             # Hono app + bindings
│       │   ├── routes/
│       │   │   ├── models.ts
│       │   │   ├── runs.ts
│       │   │   ├── results.ts
│       │   │   └── rl.ts
│       │   ├── workflows/
│       │   │   └── benchmark.ts     # BenchmarkWorkflow (Cloudflare Workflow)
│       │   ├── agents/
│       │   │   ├── gaia-agent.ts    # ReAct loop
│       │   │   ├── tools.ts         # webSearch, calculator, codeEval, fileReader
│       │   │   └── prompts.ts       # system prompt + few-shot injection
│       │   ├── durable-objects/
│       │   │   └── run-progress.ts  # RunProgress DO for SSE fanout
│       │   ├── rl/
│       │   │   ├── in-context.ts    # few-shot trajectory selector
│       │   │   ├── bandit.ts        # epsilon-greedy model routing
│       │   │   └── export.ts        # GRPO JSONL exporter
│       │   ├── scoring/
│       │   │   └── evaluator.ts     # exact match + normalizer
│       │   └── db/
│       │       ├── schema.sql
│       │       └── queries.ts
│       ├── wrangler.toml
│       └── package.json
├── scripts/
│   ├── seed-gaia.ts                 # load HuggingFace → D1
│   └── download-files.ts            # GAIA file attachments → R2
├── package.json                     # workspace root
└── rl-plan.md
```

---

## 9. wrangler.toml

```toml
name = "agent-rl-worker"
main = "src/index.ts"
compatibility_date = "2025-01-01"
compatibility_flags = ["nodejs_compat"]

[ai]
binding = "AI"

[[d1_databases]]
binding = "DB"
database_name = "agent-rl-db"
database_id = "REPLACE_WITH_ID"

[[kv_namespaces]]
binding = "QUESTIONS_CACHE"
id = "REPLACE_WITH_ID"

[[r2_buckets]]
binding = "GAIA_FILES"
bucket_name = "agent-rl-gaia-files"

[[queues.producers]]
queue = "benchmark-jobs"
binding = "JOB_QUEUE"

[[queues.consumers]]
queue = "benchmark-jobs"
max_batch_size = 1
max_retries = 3
dead_letter_queue = "benchmark-jobs-dlq"

[[workflows]]
name = "benchmark-workflow"
binding = "BENCHMARK_WORKFLOW"
class_name = "BenchmarkWorkflow"

[[durable_objects.bindings]]
name = "RUN_PROGRESS"
class_name = "RunProgress"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["RunProgress"]

[analytics_engine_datasets]
binding = "METRICS"
dataset = "agent_rl_metrics"

[observability]
enabled = true
head_sampling_rate = 1
```

---

## 10. Agent Loop Implementation

Each GAIA question runs through a ReAct (Reason + Act) loop:

```typescript
// src/agents/gaia-agent.ts
interface Step {
  thought: string;
  tool: string;
  toolInput: string;
  observation: string;
}

async function runGAIAAgent(
  question: string,
  env: Env,
  opts: { modelId: string; maxSteps?: number; fewShotExamples?: string }
): Promise<{ answer: string; trajectory: Step[]; tokensUsed: number }> {
  const maxSteps = opts.maxSteps ?? 10;
  const trajectory: Step[] = [];

  const messages: ChatMessage[] = [
    { role: 'system', content: buildSystemPrompt(opts.fewShotExamples) },
    { role: 'user', content: question },
  ];

  for (let step = 0; step < maxSteps; step++) {
    const response = await env.AI.run(opts.modelId as any, {
      messages,
      tools: TOOL_DEFINITIONS,
      max_tokens: 1024,
    });

    if (response.tool_calls?.length) {
      const call = response.tool_calls[0];
      const observation = await executeTool(call.name, call.arguments, env);
      trajectory.push({
        thought: response.response ?? '',
        tool: call.name,
        toolInput: JSON.stringify(call.arguments),
        observation,
      });
      messages.push({ role: 'assistant', content: null, tool_calls: response.tool_calls });
      messages.push({ role: 'tool', tool_call_id: call.id, content: observation });
    } else {
      // Model produced final answer (no tool call)
      return {
        answer: extractFinalAnswer(response.response ?? ''),
        trajectory,
        tokensUsed: estimateTokens(messages),
      };
    }
  }

  return { answer: '', trajectory, tokensUsed: estimateTokens(messages) };
}
```

**Tool definitions (GAIA minimum viable set):**

| Tool | Implementation | Notes |
|------|---------------|-------|
| `web_search` | Brave Search API via `fetch()` | Required for most Level 2+ |
| `calculator` | `mathjs` in Worker | Safe eval, no code exec needed |
| `read_file` | R2 file + Workers AI (Whisper/LLaVA) | PDFs → text, images → description |
| `code_eval` | Cloudflare Sandbox or Workers AI code model | Level 2–3 Python tasks |

---

## 11. Workflow Orchestration

```typescript
// src/workflows/benchmark.ts
import { WorkflowEntrypoint, WorkflowStep, WorkflowEvent } from 'cloudflare:workers';

interface Params {
  runId: string;
  modelId: string;
  questionIds: string[];
  rlIteration: number;
}

export class BenchmarkWorkflow extends WorkflowEntrypoint<Env, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep) {
    const { runId, modelId, questionIds, rlIteration } = event.payload;

    // Load few-shot demonstrations for this RL iteration
    const fewShots = await step.do('load-few-shots', async () =>
      loadRLDemonstrations(this.env, rlIteration)
    );

    // Run questions in parallel batches of 5
    for (let i = 0; i < questionIds.length; i += 5) {
      const batch = questionIds.slice(i, i + 5);

      await Promise.all(batch.map((qid) =>
        step.do(`eval-${qid}`, {
          retries: { limit: 2, delay: '10s', backoff: 'exponential' },
          timeout: '3 minutes',
        }, async () => {
          const q = await loadQuestion(this.env, qid);
          const { answer, trajectory, tokensUsed } = await runGAIAAgent(
            q.question, this.env, { modelId, fewShotExamples: fewShots }
          );
          const isCorrect = scoreAnswer(answer, q.answer);
          await saveResult(this.env, { runId, qid, answer, trajectory, isCorrect, tokensUsed });
          await updateProgress(this.env, runId, isCorrect);
          return { isCorrect };
        })
      ));
    }

    await markRunComplete(this.env, runId);
  }
}
```

**Key Workflow properties:**
- Steps are **idempotent** — safe to retry (step name = cache key)
- `Promise.all` on `step.do` = **true parallelism** — 5 questions at once
- Unlimited wall-clock time (only CPU counts toward limit)
- Built-in exponential backoff per question

---

## 12. Real-Time Progress (Durable Object + SSE)

```typescript
// src/durable-objects/run-progress.ts
export class RunProgress extends DurableObject {
  private subscribers = new Set<WritableStreamDefaultWriter>();

  async fetch(req: Request) {
    if (req.headers.get('Upgrade') === 'websocket') {
      // Internal: Workflow pushes updates here
      const { 0: client, 1: server } = new WebSocketPair();
      this.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    // External: Browser subscribes to SSE
    const { readable, writable } = new TransformStream();
    this.subscribers.add(writable.getWriter());
    return new Response(readable, {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  }

  async webSocketMessage(ws: WebSocket, message: string) {
    // Broadcast progress event to all SSE subscribers
    const event = `data: ${message}\n\n`;
    for (const writer of this.subscribers) {
      writer.write(new TextEncoder().encode(event)).catch(() => this.subscribers.delete(writer));
    }
  }
}
```

---

## 13. RL Layers — Implementation Plan

### Layer 1: In-Context RL

After each run, promote correct trajectories to the `rl_demonstrations` table. Future runs inject the top-K as few-shot examples in the system prompt.

```typescript
// src/rl/in-context.ts
async function loadRLDemonstrations(env: Env, iteration: number): Promise<string> {
  if (iteration === 0) return ''; // baseline — no examples

  const demos = await env.DB.prepare(`
    SELECT gq.question, br.trajectory, br.agent_answer
    FROM rl_demonstrations rd
    JOIN gaia_questions gq ON rd.question_id = gq.id
    JOIN benchmark_results br ON rd.run_id = br.run_id AND rd.question_id = br.question_id
    WHERE rd.selected_at IS NOT NULL
    ORDER BY RANDOM()
    LIMIT 3
  `).all();

  return formatFewShotBlock(demos.results);
}
```

**Expected gain:** Each RL iteration adds 3–5% accuracy on similar question types based on the AgentFlow paper (Stanford, 2025).

### Layer 2: Hyperparameter Search

Run each question with temperatures `[0.1, 0.5, 1.0]`. Track which temperature wins most often per level. Update the default temperature per model×level in `model_routing` table.

### Layer 3: Contextual Bandit (Model Routing)

Use **epsilon-greedy** (ε = 0.1) to route each question to the model with the highest observed accuracy for that level. After N runs, the bandit learns that (e.g.) Llama 70B dominates Level 3 while Mistral 7B is good enough for Level 1.

```typescript
// src/rl/bandit.ts
async function selectModel(env: Env, level: number, candidates: string[]): Promise<string> {
  if (Math.random() < 0.1) return candidates[Math.floor(Math.random() * candidates.length)]; // explore

  const rows = await env.DB.prepare(`
    SELECT model_id, successes * 1.0 / MAX(attempts, 1) AS ucb
    FROM model_routing WHERE level = ? AND model_id IN (${candidates.map(() => '?').join(',')})
    ORDER BY ucb DESC LIMIT 1
  `).bind(level, ...candidates).first<{ model_id: string }>();

  return rows?.model_id ?? candidates[0];
}
```

### Layer 4: GRPO Export

Export collected trajectories as JSONL for offline fine-tuning:

```typescript
// src/rl/export.ts
// GRPO format: each row = one episode with reward
interface GRPORow {
  prompt: string;            // GAIA question
  response: string;          // full trajectory (tool calls + final answer)
  reward: number;            // 1.0 or 0.0
  model: string;
}
```

Upload to HuggingFace or Modal for GRPO fine-tuning using `verl` or `trl`. The resulting fine-tuned model can be re-uploaded to Cloudflare Workers AI when custom model support is available (currently in beta via `@cf/` custom uploads).

---

## 14. GAIA Dataset Loading

The HuggingFace datasets library (Python) can't run in Workers. Use a Node.js seed script:

```typescript
// scripts/seed-gaia.ts
import { Ai } from '@cloudflare/ai';
import { loadDataset } from '@huggingface/datasets'; // requires hf_token

const LEVELS = ['2023_level1', '2023_level2', '2023_level3'];

for (const config of LEVELS) {
  const dataset = await loadDataset('gaia-benchmark/GAIA', config, { split: 'validation' });
  for (const row of dataset) {
    await db.prepare(`
      INSERT OR IGNORE INTO gaia_questions (id, level, question, answer, file_name, annotator)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(row.task_id, parseInt(config.slice(-1)), row.Question,
            row['Final answer'], row.file_name ?? null,
            JSON.stringify(row.Annotator_Metadata)).run();

    if (row.file_name) await uploadToR2(row.file_name, data_dir);
  }
}
```

Run once: `npx wrangler d1 execute agent-rl-db --file schema.sql && npx tsx scripts/seed-gaia.ts`

**Files (PDFs, images, audio) are uploaded to R2** for Workers to access at runtime.

---

## 15. Frontend Pages

### `/` — Launch Page
- Dropdown: model selector (fetched from `/api/models`)
- Radio: level filter (All / Level 1 / Level 2 / Level 3)
- Slider: question count (10 / 50 / 165)
- RL iteration indicator (current iteration number, last accuracy)
- "Run Benchmark" button → `POST /api/runs` → redirect to `/runs/:id`

### `/runs/:id` — Live Run View
- Progress bar (completed/total questions)
- Live feed: each question result as it completes (SSE)
- Running accuracy % (correct/completed)
- Token usage + estimated cost counter

### `/compare` — Multi-Model Dashboard
- Side-by-side accuracy per model per level (bar chart)
- Accuracy over RL iterations (line chart — shows improvement)
- Token efficiency: accuracy / tokens per question
- Export to CSV

### `/runs/:id/question/:qid` — Trajectory Inspector
- Full ReAct trace: thought → tool call → observation → next thought
- Highlighted correct/incorrect final answer
- Diff with expected answer

---

## 16. Implementation Phases

### Phase 0 — Foundation (Week 1)
- [ ] Scaffold monorepo (`pnpm workspaces`)
- [ ] Create D1 database, run schema migration
- [ ] Seed GAIA validation set (Level 1 first, 146 questions)
- [ ] Upload Level 1 file attachments to R2
- [ ] Deploy skeleton Worker + Pages

### Phase 1 — MVP Benchmark Runner (Week 2)
- [ ] Model selector UI + `/api/models` endpoint
- [ ] `POST /api/runs` → Queue → BenchmarkWorkflow (5-question test)
- [ ] Basic ReAct loop with only `calculator` and `web_search` tools
- [ ] Exact-match scorer
- [ ] Store results in D1
- [ ] Results page with accuracy %

### Phase 2 — Full Benchmark + Real-Time UI (Week 3)
- [ ] All 3 GAIA levels
- [ ] Durable Object + SSE live progress
- [ ] Trajectory inspector view
- [ ] File reading tool (R2 → Workers AI Whisper/LLaVA for audio/image)
- [ ] Analytics Engine: per-step token + latency metrics
- [ ] AI Gateway integration for request logging + cost tracking

### Phase 3 — Multi-Model Comparison (Week 4)
- [ ] Compare page with charts (Recharts or Chart.js)
- [ ] Run same config across all available models
- [ ] Cost/accuracy scatter plot
- [ ] Download results as CSV/JSON

### Phase 4 — RL Loop (Week 5)
- [ ] Iteration counter in UI
- [ ] In-context RL: auto-promote best trajectories to `rl_demonstrations`
- [ ] Layer 2: temperature search (3 temps per question in parallel)
- [ ] Layer 3: contextual bandit model routing
- [ ] GRPO export endpoint (`/api/rl/export`)
- [ ] Accuracy-over-iterations chart

---

## 17. Constraints & Known Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| Workers AI rate limits (10K neurons/day free) | Full benchmark run not possible on free tier | Use paid tier; run Level 1 subset on free |
| Llama function-calling reliability | Tool calls may malform | Parse tool calls with fallback regex; validate with Zod |
| GAIA test set answers are hidden | Can't score test split | Use validation set (165 questions, answers public) |
| Web search tool cost / rate limits | Expensive at scale | Cache search results in KV (TTL 1 hour); rate limit per run |
| Level 3 questions require multimodal | LLaVA in Workers AI may not handle all formats | Flag Level 3 questions with unsupported files; skip or use fallback |
| Workers AI no fine-tuning | Layer 4 RL requires external GPU | Export GRPO data; document HuggingFace/Modal workflow |
| HuggingFace dataset access | Requires gated access approval for GAIA test split | Use validation split only; apply for test access separately |
| Workflow step size limits | Large trajectories may exceed step return size | Store trajectories in D1, return only ID from step |

---

## 18. Success Metrics

| Metric | Target |
|--------|--------|
| Baseline accuracy (Llama 8B, Level 1) | > 30% |
| Accuracy after 3 RL iterations | > 40% (in-context RL gain) |
| P95 latency per question (Level 1) | < 30 seconds |
| UI → results time for 10-question run | < 5 minutes |
| Cost per full Level 1 run (165 questions) | < $1.00 |
| Multi-model comparison across 3 models | Available in Phase 3 |

---

## 19. Key References

| Resource | URL |
|----------|-----|
| GAIA paper | arxiv.org/abs/2311.12983 |
| GAIA leaderboard | gaia-benchmark-leaderboard.hf.space |
| LiteResearcher (RL SOTA) | arxiv.org/abs/2604.17931 |
| AgentFlow (Flow-GRPO) | Stanford, Oct 2025 |
| AgentGym-RL | github.com/WooooDyy/AgentGym-RL |
| verl (GRPO training) | github.com/volcengine/verl |
| Workers AI docs | developers.cloudflare.com/workers-ai |
| Cloudflare Workflows | developers.cloudflare.com/workflows |
| Agents SDK | developers.cloudflare.com/agents |
| AI Gateway | developers.cloudflare.com/ai-gateway |
