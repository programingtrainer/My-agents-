import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { decryptProviderKey } from "../security/provider-keys";

const CHUNK = 400_000;
const MAX_BASE64 = 3_500_000;
const MAX_PER_USER = 12;
const DAILY_LIMIT = 15;

type Generated = { mime: string; data: string; provider: string };

async function userKey(env: Env, userId: string, provider: "gemini" | "openai"): Promise<string | null> {
  const row = await env.DB!.prepare("SELECT encrypted_key, iv FROM user_integrations WHERE user_id = ? AND provider = ?")
    .bind(userId, provider).first<{ encrypted_key: string; iv: string }>();
  if (!row || !env.USER_KEYS_ENCRYPTION_KEY) return null;
  try { return await decryptProviderKey(row.encrypted_key, row.iv, userId, provider, env.USER_KEYS_ENCRYPTION_KEY); }
  catch { return null; }
}

async function geminiImage(key: string, prompt: string): Promise<Generated> {
  const list = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(8000) });
  const listed = list.ok ? await list.json() as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> } : {};
  const candidates = (listed.models || [])
    .filter((m) => typeof m.name === "string" && /image/i.test(m.name) && !/imagen|embed|tts/i.test(m.name) && (m.supportedGenerationMethods || []).includes("generateContent"))
    .map((m) => String(m.name).replace(/^models\//, ""))
    .sort((a, b) => Number(/flash-image$/.test(b)) - Number(/flash-image$/.test(a)) || a.length - b.length);
  if (!candidates.length) throw new Error("image_generation_no_gemini_image_model");
  let lastError = "image_generation_failed";
  for (const model of candidates.slice(0, 2)) {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
      method: "POST", headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } }),
      signal: AbortSignal.timeout(90_000)
    });
    const raw = await response.text();
    let data: { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }>; error?: { message?: string } } = {};
    try { data = JSON.parse(raw); } catch { /* not json */ }
    if (!response.ok) { lastError = "image_generation_gemini_" + response.status + ":" + (data.error?.message || "error").slice(0, 120); continue; }
    const part = (data.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
    if (part?.inlineData?.data) return { mime: part.inlineData.mimeType || "image/png", data: part.inlineData.data, provider: "gemini" };
    lastError = "image_generation_blocked_or_empty";
  }
  throw new Error(lastError);
}

async function openaiImage(key: string, prompt: string): Promise<Generated> {
  let lastError = "image_generation_failed";
  for (const model of ["gpt-image-1", "dall-e-3"]) {
    const body: Record<string, unknown> = { model, prompt, size: "1024x1024", n: 1 };
    if (model === "dall-e-3") body.response_format = "b64_json"; else body.quality = "medium";
    const response = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(90_000)
    });
    const data = await response.json().catch(() => ({})) as { data?: Array<{ b64_json?: string }>; error?: { message?: string } };
    if (!response.ok) { lastError = "image_generation_openai_" + response.status + ":" + (data.error?.message || "error").slice(0, 120); continue; }
    const b64 = data.data?.[0]?.b64_json;
    if (b64) return { mime: "image/png", data: b64, provider: "openai" };
  }
  throw new Error(lastError);
}

/** Generates an image with the user's own Gemini (preferred) or OpenAI key and stores it for the chat. */
export async function generateImageForUser(env: Env, userId: string, prompt: string): Promise<{ imageId: string; marker: string; provider: string }> {
  if (!env.DB) throw new Error("image_generation_storage_unavailable");
  const text = prompt.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 1500);
  if (text.length < 3) throw new Error("image_generation_invalid_prompt");
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM agent_images WHERE user_id = ? AND created_at > ?").bind(userId, since).first<{ n: number }>();
  if ((used?.n ?? 0) >= DAILY_LIMIT) throw new Error("image_generation_daily_limit");
  const [gemini, openai] = await Promise.all([userKey(env, userId, "gemini"), userKey(env, userId, "openai")]);
  if (!gemini && !openai) throw new Error("image_generation_no_provider_key");
  let generated: Generated | null = null;
  let firstError: Error | null = null;
  for (const attempt of [gemini && (() => geminiImage(gemini, text)), openai && (() => openaiImage(openai, text))]) {
    if (!attempt) continue;
    try { generated = await attempt(); break; } catch (e) { firstError ??= e instanceof Error ? e : new Error("image_generation_failed"); }
  }
  if (!generated) throw firstError ?? new Error("image_generation_failed");
  if (generated.data.length > MAX_BASE64) throw new Error("image_generation_too_large");

  const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  const pieces: string[] = [];
  for (let i = 0; i < generated.data.length; i += CHUNK) pieces.push(generated.data.slice(i, i + CHUNK));
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO agent_images (id, user_id, prompt, mime, chunks, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, userId, text, generated.mime, pieces.length, now),
    ...pieces.map((data, seq) => env.DB!.prepare("INSERT INTO agent_image_chunks (image_id, seq, data) VALUES (?, ?, ?)").bind(id, seq, data))
  ]);
  // Retention: newest 12 per user, nothing older than 3 days.
  const stale = await env.DB.prepare(
    "SELECT id FROM agent_images WHERE user_id = ? AND (created_at < ? OR id NOT IN (SELECT id FROM agent_images WHERE user_id = ? ORDER BY created_at DESC LIMIT ?))"
  ).bind(userId, new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString(), userId, MAX_PER_USER).all<{ id: string }>();
  for (const row of stale.results || []) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM agent_image_chunks WHERE image_id = ?").bind(row.id),
      env.DB.prepare("DELETE FROM agent_images WHERE id = ?").bind(row.id)
    ]);
  }
  return { imageId: id, marker: "[[image:" + id + "]]", provider: generated.provider };
}

/** GET /v1/images/:id -> { mime, data(base64) } for the owner only. */
export async function handleImages(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const match = /^\/v1\/images\/([a-f0-9]{16})$/.exec(pathname);
  if (!match) return null;
  if (request.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405 });
  if (!env.DB) return Response.json({ error: "Storage is not configured" }, { status: 503 });
  const user = await requireUser(request, env);
  if (!user) return Response.json({ error: "Authentication required" }, { status: 401 });
  const image = await env.DB.prepare("SELECT mime FROM agent_images WHERE id = ? AND user_id = ?").bind(match[1], user.id).first<{ mime: string }>();
  if (!image) return Response.json({ error: "image_not_found", message: "الصورة اتمسحت أو منتهية الصلاحية." }, { status: 404 });
  const chunks = await env.DB.prepare("SELECT data FROM agent_image_chunks WHERE image_id = ? ORDER BY seq").bind(match[1]).all<{ data: string }>();
  return Response.json({ mime: image.mime, data: (chunks.results || []).map((c) => c.data).join("") });
}
