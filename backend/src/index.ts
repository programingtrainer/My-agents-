import { AGENTS } from "./agents/registry";

export interface Env {
  APP_ENV: string;
  OPENAI_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GROQ_API_KEY?: string;
}

const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "my-agents-api", environment: env.APP_ENV });
    }

    if (request.method === "GET" && url.pathname === "/v1/providers/status") {
      return json({
        providers: {
          openai: Boolean(env.OPENAI_API_KEY),
          gemini: Boolean(env.GEMINI_API_KEY),
          groq: Boolean(env.GROQ_API_KEY)
        }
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
