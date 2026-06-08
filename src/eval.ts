import type { Env } from "./environment-agent";

// Three hardcoded GAIA Level 1 questions — no tools required, short exact answers.
// These are replaced by real dataset questions in Day 2.
export const SAMPLE_QUESTIONS = [
  {
    id: "sample-1",
    level: 1,
    question: "What is the IATA airport code for Charles de Gaulle Airport?",
    expected_answer: "CDG",
  },
  {
    id: "sample-2",
    level: 1,
    question: "How many bones are in the adult human body?",
    expected_answer: "206",
  },
  {
    id: "sample-3",
    level: 1,
    question: "In what year did the Berlin Wall fall?",
    expected_answer: "1989",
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

function normalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:]+$/, ""); // strip trailing punctuation
}

export function scoreAnswer(agentAnswer: string, expectedAnswer: string): boolean {
  return normalize(agentAnswer) === normalize(expectedAnswer);
}

// POST /api/eval  { modelId, question, expectedAnswer }
export async function handleEval(request: Request, env: Env): Promise<Response> {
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

  const t0 = Date.now();

  const aiResponse = await env.AI.run(
    modelId as "@cf/meta/llama-3.1-8b-instruct",
    {
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: question },
      ],
    }
  );

  const latencyMs = Date.now() - t0;
  const agentAnswer =
    (aiResponse as { response?: string }).response?.trim() ?? "";
  const isCorrect = scoreAnswer(agentAnswer, expectedAnswer);

  return Response.json({ agentAnswer, isCorrect, latencyMs, expectedAnswer });
}

// POST /api/eval/batch  { modelId }  — runs all SAMPLE_QUESTIONS in parallel
export async function handleBatchEval(
  request: Request,
  env: Env
): Promise<Response> {
  let body: { modelId?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { modelId } = body;
  if (!modelId) {
    return Response.json({ error: "Missing required field: modelId" }, { status: 400 });
  }

  const results = await Promise.all(
    SAMPLE_QUESTIONS.map(async (q) => {
      const t0 = Date.now();
      const aiResponse = await env.AI.run(
        modelId as "@cf/meta/llama-3.1-8b-instruct",
        {
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: q.question },
          ],
        }
      );
      const latencyMs = Date.now() - t0;
      const agentAnswer =
        (aiResponse as { response?: string }).response?.trim() ?? "";
      const isCorrect = scoreAnswer(agentAnswer, q.expected_answer);
      return { ...q, agentAnswer, isCorrect, latencyMs };
    })
  );

  const correct = results.filter((r) => r.isCorrect).length;
  return Response.json({
    modelId,
    total: results.length,
    correct,
    accuracy: correct / results.length,
    results,
  });
}
