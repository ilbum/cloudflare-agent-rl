import { useState, useEffect } from "react";

interface Model {
  id: string;
  name: string;
  tier: string;
}

interface ResultRow {
  id: string;
  level: number;
  question: string;
  expected_answer: string;
  agentAnswer: string;
  isCorrect: boolean;
  latencyMs: number;
}

interface RunResponse {
  runId: string;
  modelId: string;
  total: number;
  correct: number;
  accuracy: number;
  results: ResultRow[];
}

interface LevelStat {
  level: number;
  count: number;
}

const LIMITS = [5, 10, 20, 50] as const;
const LEVELS = ["all", "1", "2", "3"] as const;

export default function App() {
  const [models, setModels] = useState<Model[]>([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [level, setLevel] = useState<(typeof LEVELS)[number]>("1");
  const [limit, setLimit] = useState<(typeof LIMITS)[number]>(10);
  const [loading, setLoading] = useState(false);
  const [run, setRun] = useState<RunResponse | null>(null);
  const [error, setError] = useState("");
  const [stats, setStats] = useState<LevelStat[]>([]);

  useEffect(() => {
    fetch("/api/models")
      .then((r) => r.json())
      .then(({ models }: { models: Model[] }) => {
        setModels(models);
        setSelectedModel(models[0]?.id ?? "");
      })
      .catch(() => {});

    fetch("/api/questions/stats")
      .then((r) => r.json())
      .then(({ stats }: { stats: LevelStat[] }) => setStats(stats))
      .catch(() => {});
  }, []);

  const totalQuestions = stats.reduce((s, r) => s + r.count, 0);

  async function startRun() {
    setLoading(true);
    setError("");
    setRun(null);
    try {
      const body: Record<string, unknown> = { modelId: selectedModel, limit };
      if (level !== "all") body["level"] = Number(level);

      const res = await fetch("/api/eval/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setRun((await res.json()) as RunResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Run failed");
    } finally {
      setLoading(false);
    }
  }

  const selectedModelName = models.find((m) => m.id === selectedModel)?.name;
  const avgLatency = run
    ? Math.round(
        run.results.reduce((s, r) => s + r.latencyMs, 0) / run.results.length
      )
    : 0;

  return (
    <div className="app">
      <header>
        <h1>Agent RL — GAIA Benchmark</h1>
        {totalQuestions > 0 ? (
          <p className="subtitle">
            {totalQuestions} questions loaded ·{" "}
            {stats.map((s) => `L${s.level}: ${s.count}`).join(" · ")}
          </p>
        ) : (
          <p className="subtitle warning">
            No questions in DB yet — run{" "}
            <code>HF_TOKEN=hf_xxx npm run db:seed</code> to load GAIA
          </p>
        )}
      </header>

      <section className="controls">
        <div className="field">
          <label>Model</label>
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
          >
            {(["fast", "balanced", "quality", "reasoning", "large"] as const).map(
              (tier) => {
                const group = models.filter((m) => m.tier === tier);
                if (!group.length) return null;
                return (
                  <optgroup
                    key={tier}
                    label={tier.charAt(0).toUpperCase() + tier.slice(1)}
                  >
                    {group.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </optgroup>
                );
              }
            )}
          </select>
        </div>

        <div className="field">
          <label>Level</label>
          <div className="radio-group">
            {LEVELS.map((l) => (
              <label key={l} className="radio">
                <input
                  type="radio"
                  name="level"
                  checked={level === l}
                  onChange={() => setLevel(l)}
                />
                {l === "all" ? "All" : `L${l}`}
              </label>
            ))}
          </div>
        </div>

        <div className="field">
          <label>Questions</label>
          <select
            value={limit}
            onChange={(e) =>
              setLimit(Number(e.target.value) as (typeof LIMITS)[number])
            }
          >
            {LIMITS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>

        <button
          className="run-btn"
          onClick={startRun}
          disabled={loading || !selectedModel}
        >
          {loading ? "Running…" : "Run Benchmark"}
        </button>
      </section>

      {error && <div className="error">{error}</div>}

      {loading && (
        <div className="loading">
          <div className="spinner" />
          <p>
            Running {limit} questions against {selectedModelName}…
          </p>
          <p className="hint">This may take 1–2 minutes.</p>
        </div>
      )}

      {run && !loading && (
        <section className="results">
          <div className="summary">
            <Stat
              value={`${(run.accuracy * 100).toFixed(1)}%`}
              label="Accuracy"
              highlight={run.accuracy >= 0.5}
            />
            <Stat value={`${run.correct}/${run.total}`} label="Correct" />
            <Stat value={`${avgLatency}ms`} label="Avg Latency" />
            <Stat value={run.runId.slice(0, 8)} label="Run ID" mono />
          </div>

          <table className="results-table">
            <thead>
              <tr>
                <th>L</th>
                <th>Question</th>
                <th>Expected</th>
                <th>Got</th>
                <th></th>
                <th>ms</th>
              </tr>
            </thead>
            <tbody>
              {run.results.map((r, i) => (
                <tr key={i} className={r.isCorrect ? "correct" : "wrong"}>
                  <td>{r.level}</td>
                  <td className="question-cell">{r.question}</td>
                  <td>
                    <code>{r.expected_answer}</code>
                  </td>
                  <td>
                    <code>{r.agentAnswer || "—"}</code>
                  </td>
                  <td className="verdict">{r.isCorrect ? "✓" : "✗"}</td>
                  <td className="latency">{r.latencyMs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

function Stat({
  value,
  label,
  highlight,
  mono,
}: {
  value: string;
  label: string;
  highlight?: boolean;
  mono?: boolean;
}) {
  return (
    <div className="stat">
      <span className={`stat-value${highlight ? " good" : ""}${mono ? " mono" : ""}`}>
        {value}
      </span>
      <span className="stat-label">{label}</span>
    </div>
  );
}
