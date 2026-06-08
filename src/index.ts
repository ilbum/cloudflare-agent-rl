import { routeAgentRequest } from "agents";
import { EnvironmentAgent } from "./environment-agent";
import type { Env } from "./environment-agent";

export { EnvironmentAgent };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return (
      (await routeAgentRequest(request, env)) ??
      new Response("Not found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;
