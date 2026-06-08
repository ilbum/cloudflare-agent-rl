import { routeAgentRequest } from "agents";
import { EnvironmentAgent } from "./environment-agent";
import type { Env } from "./environment-agent";
import { handleEval, handleBatchEval, AVAILABLE_MODELS } from "./eval";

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

    return (
      (await routeAgentRequest(request, env)) ??
      new Response("Not found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;
