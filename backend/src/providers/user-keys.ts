import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { encryptProviderKey, type ProviderId } from "../security/provider-keys";

const providers = new Set<ProviderId>([
  "openai", "gemini", "groq", "github", "cloudflare", "huggingface",
  "telegram", "discord", "slack", "notion", "supabase", "firebase",
  "tavily", "resend"
]);

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

export async function handleUserProviderKeys(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  if (!pathname.startsWith("/v1/providers/keys")) return null;
  if (!env.DB) return json({ error: "Database is not configured" }, 503);

  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  if (request.method === "POST" && pathname === "/v1/providers/keys") {
    if (!env.USER_KEYS_ENCRYPTION_KEY) {
      return json({ error: "Secure integration storage is not configured" }, 503);
    }
    const contentLength = Number(request.headers.get("content-length") || "0");
    if (contentLength > 8192) return json({ error: "Request is too large" }, 413);

    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return json({ error: "Invalid JSON body" }, 400); }

    if (typeof body.provider !== "string" || !providers.has(body.provider as ProviderId)) {
      return json({ error: "Unsupported integration" }, 400);
    }
    if (typeof body.apiKey !== "string" || body.apiKey.trim().length < 8 || body.apiKey.length > 4096) {
      return json({ error: "Invalid integration credential" }, 400);
    }

    const provider = body.provider as ProviderId;
    try {
      const encrypted = await encryptProviderKey(body.apiKey, user.id, provider, env.USER_KEYS_ENCRYPTION_KEY);
      const now = new Date().toISOString();
      await env.DB.prepare(
        "INSERT INTO user_integrations (user_id, provider, encrypted_key, iv, key_version, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, provider) DO UPDATE SET encrypted_key = excluded.encrypted_key, iv = excluded.iv, key_version = excluded.key_version, updated_at = excluded.updated_at"
      ).bind(user.id, provider, encrypted.ciphertext, encrypted.iv, encrypted.keyVersion, now).run();
      return json({ ok: true, provider, configured: true });
    } catch {
      return json({ error: "Integration credential could not be saved securely" }, 500);
    }
  }

  const match = /^\/v1\/providers\/keys\/([a-z0-9_-]+)$/.exec(pathname);
  if (request.method === "DELETE" && match && providers.has(match[1] as ProviderId)) {
    const provider = match[1] as ProviderId;
    await env.DB.prepare("DELETE FROM user_integrations WHERE user_id = ? AND provider = ?")
      .bind(user.id, provider).run();
    return json({ ok: true, provider, configured: false });
  }

  return json({ error: "Method not allowed" }, 405);
}
