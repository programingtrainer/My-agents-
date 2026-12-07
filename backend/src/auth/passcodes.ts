import type { Env } from "../index";
import { requireUser } from "./routes";

const encoder = new TextEncoder();
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const WINDOW_SECONDS = 15 * 60;
const MAX_ATTEMPTS = 8;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
  });
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function generatePasscode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let value = "";
  for (const byte of bytes) value += alphabet[byte & 31];
  return value.match(/.{1,5}/g)!.join("-");
}

function normalizePasscode(value: string): string {
  return value.toUpperCase().replace(/-/g, "").replace(/\s/g, "");
}

async function throttleKey(request: Request): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return sha256Hex("boss-passcode:" + ip);
}

export async function handlePasscodes(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (!pathname.startsWith("/v1/boss-passcode")) return null;
  if (!env.DB) return json({ error: "Database is not configured" }, 503);

  if (request.method === "GET" && pathname === "/v1/boss-passcode/status") {
    const user = await requireUser(request, env);
    if (!user) return json({ error: "Authentication required" }, 401);
    const row = await env.DB.prepare("SELECT boss_passcode_hash FROM users WHERE id = ?")
      .bind(user.id).first<{ boss_passcode_hash: string | null }>();
    return json({ created: Boolean(row?.boss_passcode_hash) });
  }

  if (request.method === "POST" && pathname === "/v1/boss-passcode") {
    const user = await requireUser(request, env);
    if (!user) return json({ error: "Authentication required" }, 401);
    const existing = await env.DB.prepare("SELECT boss_passcode_hash FROM users WHERE id = ?")
      .bind(user.id).first<{ boss_passcode_hash: string | null }>();
    if (existing?.boss_passcode_hash) return json({ error: "A Boss Passcode already exists for this account. It cannot be regenerated from this endpoint." }, 409);

    for (let attempt = 0; attempt < 3; attempt++) {
      const passcode = generatePasscode();
      const hash = await sha256Hex(normalizePasscode(passcode));
      try {
        const result = await env.DB.prepare(
          "UPDATE users SET boss_passcode_hash = ? WHERE id = ? AND boss_passcode_hash IS NULL"
        ).bind(hash, user.id).run();
        if ((result.meta.changes || 0) === 1) {
          return json({ passcode, warning: "Copy this code now. It is shown only once." }, 201);
        }
      } catch {
        // A unique-index collision is extraordinarily unlikely; retry with fresh randomness.
      }
    }
    return json({ error: "Could not create a unique passcode. Please try again." }, 503);
  }

  if (request.method === "POST" && pathname === "/v1/boss-passcode/login") {
    let body: Record<string, unknown>;
    try {
      const length = Number(request.headers.get("content-length") || "0");
      if (length > 1024) return json({ error: "Invalid request" }, 400);
      body = await request.json() as Record<string, unknown>;
    } catch {
      return json({ error: "Invalid request" }, 400);
    }
    if (typeof body.passcode !== "string" || body.passcode.length > 64) {
      return json({ error: "Invalid Boss Passcode" }, 400);
    }
    const normalized = normalizePasscode(body.passcode);
    if (!/^[A-Z2-9]{20}$/.test(normalized)) return json({ error: "Invalid Boss Passcode" }, 401);

    const key = await throttleKey(request);
    const cutoff = Math.floor(Date.now() / 1000) - WINDOW_SECONDS;
    const attempts = await env.DB.prepare(
      "SELECT COUNT(*) AS attempts FROM passcode_login_attempts WHERE throttle_key = ? AND attempted_at > ?"
    ).bind(key, cutoff).first<{ attempts: number }>();
    if ((attempts?.attempts || 0) >= MAX_ATTEMPTS) {
      return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
    }

    const hash = await sha256Hex(normalized);
    const user = await env.DB.prepare(
      "SELECT id, email, role FROM users WHERE boss_passcode_hash = ?"
    ).bind(hash).first<{ id: string; email: string; role: "boss" | "user" }>();

    if (!user) {
      const now = Math.floor(Date.now() / 1000);
      await env.DB.prepare("DELETE FROM passcode_login_attempts WHERE attempted_at <= ?").bind(cutoff).run();
      await env.DB.prepare("INSERT INTO passcode_login_attempts (throttle_key, attempted_at) VALUES (?, ?)")
        .bind(key, now).run();
      return json({ error: "Invalid Boss Passcode" }, 401);
    }

    await env.DB.prepare("DELETE FROM passcode_login_attempts WHERE throttle_key = ?").bind(key).run();
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = now + 60 * 60 * 24 * 30;
    await env.DB.prepare(
      "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(crypto.randomUUID(), user.id, await sha256Hex(token), now, expiresAt).run();
    return json({ user, token, expiresAt });
  }

  return json({ error: "Method not allowed" }, 405);
}
