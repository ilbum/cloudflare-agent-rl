import type { Env } from "./environment-agent";
import { getQuestions, saveResult } from "./db";

// Fallback used only when D1 has no questions yet (before seeding).
const SAMPLE_QUESTIONS = [
  {
    id: "sample-1",
    level: 1,
    question: "What is the IATA airport code for Charles de Gaulle Airport?",
    expected_answer: "CDG",
    file_name: null,
  },
  {
    id: "sample-2",
    level: 1,
    question: "How many bones are in the adult human body?",
    expected_answer: "206",
    file_name: null,
  },
  {
    id: "sample-3",
    level: 1,
    question: "In what year did the Berlin Wall fall?",
    expected_answer: "1989",
    file_name: null,
  },
];

export const AVAILABLE_MODELS = [
  {
    id: "@cf/meta/llama-3.1-8b-instruct",
    name: "Llama 3.1 8B",
    tier: "fast",
  },
  {
    id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    name: "Llama 3.3 70B (fp8)",
    tier: "quality",
  },
  {
    id: "@cf/mistral/mistral-7b-instruct-v0.1",
    name: "Mistral 7B",
    tier: "cheap",
  },
] as const;

const SYSTEM_PROMPT =
  "Answer the question with only the final answer. " +
  "No explanation. No punctuation unless it is part of the answer. " +
  "Be as short as possible — a number, a word, or a short phrase.";

export function scoreAnswer(
  agentAnswer: string,
  expectedAnswer: string
): boolean {
  const norm = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/[.,!?;:]+$/, "");
  return norm(agentAnswer) === norm(expectedAnswer);
}

async function runSingleQuestion(
  env: Env,
  modelId: string,
  question: string
): Promise<{ agentAnswer: string; latencyMs: number; error?: string }> {
  const t0 = Date.now();
  try {
    const aiResponse = await env.AI.run(
      modelId as "@cf/meta/llama-3.1-8b-instruct",
      {
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: question },
        ],
      }
    );
    return {
      agentAnswer:
        (aiResponse as { response?: string }).response?.trim() ?? "",
      latencyMs: Date.now() - t0,
    };
  } catch (e) {
    return {
      agentAnswer: "",
      latencyMs: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

// POST /api/eval  { modelId, question, expectedAnswer }
export async function handleEval(
  request: Request,
  env: Env
): Promise<Response> {
  let body: { modelId?: string; question?: string; expectedAnswer?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { modelId, question, expectedAnswer } = body;
  if (!modelId || !question || !expectedAnswer) {
    return Response.json(
      { error: "Missing required fields: modelId, question, expectedAnswer" },
      { status: 400 }
    );
  }

  const { agentAnswer, latencyMs } = await runSingleQuestion(
    env,
    modelId,
    question
  );
  const isCorrect = scoreAnswer(agentAnswer, expectedAnswer);

  return Response.json({ agentAnswer, isCorrect, latencyMs, expectedAnswer });
}

// POST /api/eval/batch  { modelId, level?, limit? }
// Pulls questions from D1 (falls back to sample set if DB is empty).
// Returns a run_id that can be used to retrieve results later.
export async function handleBatchEval(
  request: Request,
  env: Env
): Promise<Response> {
  let body: { modelId?: string; level?: number; limit?: number };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { modelId, level, limit = 10 } = body;
  if (!modelId) {
    return Response.json(
      { error: "Missing required field: modelId" },
      { status: 400 }
    );
  }

  // Load from D1; fall back to hardcoded samples if not seeded yet.
  let questions = await getQuestions(env, { level, limit });
  if (questions.length === 0) {
    questions = SAMPLE_QUESTIONS.slice(0, limit);
  }

  const runId = crypto.randomUUID();

  // Run in batches of 3 to avoid overwhelming the AI binding.
  const rows = [];
  for (let i = 0; i < questions.length; i += 3) {
    const batch = questions.slice(i, i + 3);
    const batchResults = await Promise.all(
      batch.map(async (q) => {
        const { agentAnswer, latencyMs, error } = await runSingleQuestion(
          env,
          modelId,
          q.question
        );
        const isCorrect = error ? false : scoreAnswer(agentAnswer, q.expected_answer);

        await saveResult(env, {
          id: crypto.randomUUID(),
          run_id: runId,
          question_id: q.id,
          level: q.level,
          model_id: modelId,
          agent_answer: agentAnswer,
          expected_answer: q.expected_answer,
          is_correct: isCorrect ? 1 : 0,
          steps_taken: 1,
          latency_ms: latencyMs,
        });

        return { ...q, agentAnswer, isCorrect, latencyMs, error };
      })
    );
    rows.push(...batchResults);
  }

  const correct = rows.filter((r) => r.isCorrect).length;
  const errors = rows.filter((r) => r.error);
  return Response.json({
    runId,
    modelId,
    total: rows.length,
    correct,
    accuracy: rows.length > 0 ? correct / rows.length : 0,
    errors: errors.length > 0 ? errors.map((r) => r.error) : undefined,
    results: rows,
  });
}
