import { routeAgentRequest } from "agents";
import { EnvironmentAgent } from "./environment-agent";
import type { Env } from "./environment-agent";
import { handleEval, handleBatchEval, AVAILABLE_MODELS } from "./eval";
import { countQuestions, getQuestions, getRunResults } from "./db";

export { EnvironmentAgent };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { method } = request;

    if (method === "GET" && url.pathname === "/api/models") {
      return Response.json({ models: AVAILABLE_MODELS });
    }

    if (method === "POST" && url.pathname === "/api/eval") {
      return handleEval(request, env);
    }

    if (method === "POST" && url.pathname === "/api/eval/batch") {
      return handleBatchEval(request, env);
    }

    if (method === "GET" && url.pathname === "/api/questions") {
      const level = url.searchParams.get("level");
      const limit = Number(url.searchParams.get("limit") ?? "10");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      const questions = await getQuestions(env, {
        level: level ? Number(level) : undefined,
        limit,
        offset,
      });
      return Response.json({ questions });
    }

    if (method === "GET" && url.pathname === "/api/questions/stats") {
      const stats = await countQuestions(env);
      return Response.json({ stats });
    }

    if (method === "GET" && url.pathname.startsWith("/api/runs/")) {
      const runId = url.pathname.split("/").at(-1) ?? "";
      const results = await getRunResults(env, runId);
      if (!results.length) {
        return Response.json({ error: "Run not found" }, { status: 404 });
      }
      const correct = results.filter((r) => r.is_correct === 1).length;
      return Response.json({
        runId,
        total: results.length,
        correct,
        accuracy: correct / results.length,
        results,
      });
    }

    return (
      (await routeAgentRequest(request, env)) ??
      new Response("Not found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;
