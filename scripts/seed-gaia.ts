/**
 * Fetches the GAIA validation split from HuggingFace datasets server API and
 * inserts all questions into the remote D1 database via wrangler.
 *
 * Usage:
 *   HF_TOKEN=hf_xxx node --experimental-strip-types scripts/seed-gaia.ts
 *
 * HF_TOKEN is required — accept the GAIA dataset terms at
 * https://huggingface.co/datasets/gaia-benchmark/GAIA before running.
 */

import { execSync } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HF_TOKEN = process.env["HF_TOKEN"];
if (!HF_TOKEN) {
  console.error("Error: HF_TOKEN environment variable is required.");
  console.error(
    "Get a token at https://huggingface.co/settings/tokens and accept"
  );
  console.error(
    "the dataset terms at https://huggingface.co/datasets/gaia-benchmark/GAIA"
  );
  process.exit(1);
}

const LEVELS = ["2023_level1", "2023_level2", "2023_level3"] as const;
const BASE_URL = "https://datasets-server.huggingface.co/rows";
const PAGE_SIZE = 100;

interface HFRow {
  row_idx: number;
  row: {
    task_id: string;
    Question: string;
    Level: number;
    "Final answer": string;
    file_name: string;
    "Annotator Metadata": Record<string, string>;
  };
}

interface HFResponse {
  rows: HFRow[];
  num_rows_total: number;
}

function escape(s: string): string {
  return s.replace(/'/g, "''");
}

async function fetchPage(
  config: string,
  offset: number
): Promise<HFResponse> {
  const url = new URL(BASE_URL);
  url.searchParams.set("dataset", "gaia-benchmark/GAIA");
  url.searchParams.set("config", config);
  url.searchParams.set("split", "validation");
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("length", String(PAGE_SIZE));

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${HF_TOKEN}` },
  });

  if (!res.ok) {
    throw new Error(`HuggingFace API error ${res.status}: ${await res.text()}`);
  }

  return res.json() as Promise<HFResponse>;
}

async function fetchAllForLevel(config: string): Promise<HFRow[]> {
  const first = await fetchPage(config, 0);
  const total = first.num_rows_total;
  console.log(`  ${config}: ${total} rows`);

  const pages: Promise<HFResponse>[] = [];
  for (let offset = PAGE_SIZE; offset < total; offset += PAGE_SIZE) {
    pages.push(fetchPage(config, offset));
  }

  const rest = await Promise.all(pages);
  return [first, ...rest].flatMap((p) => p.rows);
}

async function main() {
  console.log("Fetching GAIA validation split from HuggingFace...");

  const allRows: HFRow[] = [];
  for (const level of LEVELS) {
    const rows = await fetchAllForLevel(level);
    allRows.push(...rows);
  }

  console.log(`\nTotal questions fetched: ${allRows.length}`);

  // Build one SQL file with all inserts
  const inserts = allRows.map(({ row: r }) => {
    const annotator = escape(JSON.stringify(r["Annotator Metadata"] ?? {}));
    return (
      `INSERT OR IGNORE INTO gaia_questions (id, level, question, expected_answer, file_name, annotator) VALUES (` +
      `'${escape(r.task_id)}', ` +
      `${r.Level}, ` +
      `'${escape(r.Question)}', ` +
      `'${escape(r["Final answer"] ?? "")}', ` +
      `${r.file_name ? `'${escape(r.file_name)}'` : "NULL"}, ` +
      `'${annotator}'` +
      `);`
    );
  });

  const sql = inserts.join("\n");
  const tmpFile = join(tmpdir(), `gaia-seed-${Date.now()}.sql`);
  writeFileSync(tmpFile, sql, "utf8");

  console.log(`\nRunning schema migration...`);
  execSync(`npx wrangler d1 execute agent-rl-db --file schema.sql --remote`, {
    stdio: "inherit",
  });

  console.log(`\nInserting ${allRows.length} questions into D1...`);
  execSync(
    `npx wrangler d1 execute agent-rl-db --file "${tmpFile}" --remote`,
    { stdio: "inherit" }
  );

  unlinkSync(tmpFile);

  console.log("\nDone! Verify with:");
  console.log(
    "  npx wrangler d1 execute agent-rl-db --command 'SELECT level, COUNT(*) as n FROM gaia_questions GROUP BY level' --remote"
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
