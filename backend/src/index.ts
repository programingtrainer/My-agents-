import { AGENTS } from "./agents/registry";
import { handleAuth, requireUser } from "./auth/routes";
import { handlePasscodes } from "./auth/passcodes";
import { handleGoogleAuth } from "./auth/google";
import { websiteResponse } from "./site";
import { handleUserProviderKeys } from "./providers/user-keys";

export interface Env {
  APP_ENV: string;
  DB?: D1Database;
  BOSS_SETUP_CODE?: string;
  USER_KEYS_ENCRYPTION_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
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

    if (url.pathname === "/" && request.method === "GET") return websiteResponse();

    const googleResponse = await handleGoogleAuth(request, env, url.pathname);
    if (googleResponse) return googleResponse;

    if (url.pathname.startsWith("/v1/boss-passcode")) {
      const passcodeResponse = await handlePasscodes(request, env, url.pathname);
      if (passcodeResponse) return passcodeResponse;
    }

    if (url.pathname.startsWith("/v1/auth/")) {
      const authResponse = await handleAuth(request, env, url.pathname);
      if (authResponse) return authResponse;
    }

    if (url.pathname.startsWith("/v1/providers/keys")) {
      const keyResponse = await handleUserProviderKeys(request, env, url.pathname);
      if (keyResponse) return keyResponse;
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "my-agents-api", environment: env.APP_ENV });
    }

    if (request.method === "GET" && url.pathname === "/v1/providers/status") {
      const user = await requireUser(request, env);
      if (!user) return json({ error: "Authentication required" }, 401);
      if (!env.DB) return json({ error: "Database is not configured" }, 503);
      const rows = await env.DB.prepare(
        "SELECT provider FROM user_provider_keys WHERE user_id = ?"
      ).bind(user.id).all<{ provider: string }>();
      const configured = new Set((rows.results || []).map((row) => row.provider));
      return json({
        providers: {
          openai: configured.has("openai"),
          gemini: configured.has("gemini"),
          groq: configured.has("groq")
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
