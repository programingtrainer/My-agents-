import { AGENTS } from "./agents/registry";

export interface Env {
  APP_ENV: string;
}

const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  }
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "my-agents-api", environment: env.APP_ENV });
    }

    // Provider credentials are account-scoped. This public endpoint intentionally
    // reports capabilities only; account-specific status requires authentication.
    if (request.method === "GET" && url.pathname === "/v1/providers/status") {
      return json({
        scope: "per-user",
        requiresAuthentication: true,
        supportedProviders: ["openai", "gemini", "groq"]
      });
    }

    if (request.method === "GET" && url.pathname === "/v1/agents") {
      return json({
        count: AGENTS.length,
        agents: AGENTS.map(({ id, name, group, center, provider, requiresApproval, enabled }) => ({
          id, name, group, center, provider, requiresApproval, enabled
        }))
      });
    }

    return json({ error: "Not found" }, 404);
  }
} satisfies ExportedHandler<Env>;
