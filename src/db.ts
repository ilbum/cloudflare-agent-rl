import type { Env } from "./environment-agent";

export interface GaiaQuestion {
  id: string;
  level: number;
  question: string;
  expected_answer: string;
  file_name: string | null;
}

export interface BenchmarkResult {
  id: string;
  run_id: string;
  question_id: string;
  level: number;
  model_id: string;
  agent_answer: string;
  expected_answer: string;
  is_correct: number;
  steps_taken: number;
  latency_ms: number;
  created_at: number;
}

export async function getQuestions(
  env: Env,
  opts: { level?: number; limit?: number; offset?: number } = {}
): Promise<GaiaQuestion[]> {
  const { level, limit = 10, offset = 0 } = opts;

  const { results } = level
    ? await env.DB.prepare(
        `SELECT id, level, question, expected_answer, file_name
         FROM gaia_questions WHERE level = ? LIMIT ? OFFSET ?`
      )
        .bind(level, limit, offset)
        .all<GaiaQuestion>()
    : await env.DB.prepare(
        `SELECT id, level, question, expected_answer, file_name
         FROM gaia_questions LIMIT ? OFFSET ?`
      )
        .bind(limit, offset)
        .all<GaiaQuestion>();

  return results;
}

export async function countQuestions(
  env: Env
): Promise<{ level: number; count: number }[]> {
  const { results } = await env.DB.prepare(
    `SELECT level, COUNT(*) as count FROM gaia_questions GROUP BY level ORDER BY level`
  ).all<{ level: number; count: number }>();
  return results;
}

export async function saveResult(
  env: Env,
  result: Omit<BenchmarkResult, "created_at">
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO benchmark_results
       (id, run_id, question_id, level, model_id, agent_answer,
        expected_answer, is_correct, steps_taken, latency_ms, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      result.id,
      result.run_id,
      result.question_id,
      result.level,
      result.model_id,
      result.agent_answer,
      result.expected_answer,
      result.is_correct,
      result.steps_taken,
      result.latency_ms,
      Date.now()
    )
    .run();
}

export async function getRunResults(
  env: Env,
  runId: string
): Promise<BenchmarkResult[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM benchmark_results WHERE run_id = ? ORDER BY created_at ASC`
  )
    .bind(runId)
    .all<BenchmarkResult>();
  return results;
}
