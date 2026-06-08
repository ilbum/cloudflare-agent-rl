CREATE TABLE IF NOT EXISTS gaia_questions (
  id              TEXT PRIMARY KEY,
  level           INTEGER NOT NULL,
  question        TEXT NOT NULL,
  expected_answer TEXT,
  file_name       TEXT,
  annotator       TEXT
);

CREATE TABLE IF NOT EXISTS benchmark_results (
  id              TEXT PRIMARY KEY,
  run_id          TEXT NOT NULL,
  question_id     TEXT NOT NULL,
  level           INTEGER NOT NULL,
  model_id        TEXT NOT NULL,
  agent_answer    TEXT,
  expected_answer TEXT NOT NULL,
  is_correct      INTEGER NOT NULL DEFAULT 0,
  steps_taken     INTEGER DEFAULT 0,
  latency_ms      INTEGER,
  created_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_results_run      ON benchmark_results(run_id);
CREATE INDEX IF NOT EXISTS idx_results_question ON benchmark_results(question_id);
CREATE INDEX IF NOT EXISTS idx_questions_level  ON gaia_questions(level);
