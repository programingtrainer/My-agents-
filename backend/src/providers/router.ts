import type { Env } from "../index";
import { requireUser } from "../auth/routes";

const allowed = new Set(["openai", "gemini", "groq"]);
export const OPENAI_MODELS = ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-5.4-mini", "gpt-5.5", "gpt-5.5-pro"] as const;
export const isAllowedOpenAIModel = (model: unknown): model is typeof OPENAI_MODELS[number] => typeof model === "string" && (OPENAI_MODELS as readonly string[]).includes(model);
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

export async function handleRouter(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (pathname !== "/v1/router") return null;
  if (!env.DB) return json({ error: "Database is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT agent_id, provider, model FROM user_router_preferences WHERE user_id = ?"
    ).bind(user.id).all<{ agent_id: string; provider: string; model: string }>();
    const preferences: Record<string, string> = {};
    const models: Record<string, string> = {};
    for (const row of rows.results || []) {
      preferences[row.agent_id] = row.provider;
      if (isAllowedOpenAIModel(row.model)) models[row.agent_id] = row.model;
    }
    const configuredRows = await env.DB.prepare(
      "SELECT provider FROM user_integrations WHERE user_id = ? AND provider IN ('openai', 'gemini', 'groq')"
    ).bind(user.id).all<{ provider: string }>();
    return json({
      defaultProvider: preferences["*"] || "openai",
      defaultModel: models["*"] || "gpt-6-luna",
      agents: preferences,
      agentModels: models,
      configuredProviders: (configuredRows.results || []).map((row) => row.provider)
    });
  }

  if (request.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return json({ error: "Invalid JSON body" }, 400); }
    const provider = body.provider;
    const agentId = typeof body.agentId === "string" ? body.agentId : "*";
    const model = body.model === undefined || body.model === null ? null : body.model;
    if (provider === "openai" && model !== null && !isAllowedOpenAIModel(model)) return json({ error: "unsupported_openai_model", message: "Choose a model from the supported OpenAI model list." }, 400);
    if (model !== null && typeof model !== "string") return json({ error: "Invalid model" }, 400);
    if (typeof provider !== "string" || !allowed.has(provider)) return json({ error: "Choose ChatGPT, Gemini, or Groq" }, 400);
    if (agentId !== "*" && !/^[a-z0-9_-]{2,80}$/.test(agentId)) return json({ error: "Invalid agent id" }, 400);
    const credential = await env.DB.prepare(
      "SELECT 1 AS configured FROM user_integrations WHERE user_id = ? AND provider = ?"
    ).bind(user.id, provider).first<{ configured: number }>();
    if (!credential) {
      return json({ error: "provider_key_missing", message: "Add this provider's API key in API Center before selecting it." }, 409);
    }
    await env.DB.prepare(
      "INSERT INTO user_router_preferences (user_id, agent_id, provider, model, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, agent_id) DO UPDATE SET provider = excluded.provider, model = COALESCE(excluded.model, user_router_preferences.model), updated_at = excluded.updated_at"
    ).bind(user.id, agentId, provider, provider === "openai" ? (model || "gpt-6-luna") : null, new Date().toISOString()).run();
    return json({ ok: true, agentId, provider, model: provider === "openai" ? (model || "gpt-6-luna") : null });
  }

  return json({ error: "Method not allowed" }, 405);
}
