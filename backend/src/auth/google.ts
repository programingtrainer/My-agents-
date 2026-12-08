import type { Env } from "../index";

const encoder = new TextEncoder();
const SESSION_SECONDS = 60 * 60 * 24 * 30;
// Cloudflare Workers Web Crypto supports at most 100,000 PBKDF2 iterations.
const PASSWORD_ITERATIONS = 100_000;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}
function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ location, "cache-control": "no-store" });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
}
function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function createSession(env: Env, user: { id: string; email: string; role: "boss" | "user" }) {
  const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + SESSION_SECONDS;
  await env.DB!.prepare(
    "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), user.id, await sha256Hex(token), now, expiresAt).run();
  return { token, expiresAt };
}
function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get("cookie") || "";
  const entry = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(name + "="));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : null;
}

export async function handleGoogleAuth(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (pathname === "/v1/auth/google/start" && request.method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_REDIRECT_URI || !env.DB) {
      return redirect("/?google_error=not_configured");
    }
    const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare("DELETE FROM google_oauth_states WHERE expires_at <= ?").bind(now).run();
    await env.DB.prepare("INSERT INTO google_oauth_states (state_hash, created_at, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(state), now, now + 600).run();
    const target = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    target.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
    target.searchParams.set("redirect_uri", env.GOOGLE_REDIRECT_URI);
    target.searchParams.set("response_type", "code");
    target.searchParams.set("scope", "openid email profile");
    target.searchParams.set("state", state);
    target.searchParams.set("prompt", "select_account");
    return redirect(target.toString(), "myagents_oauth_state=" + encodeURIComponent(state) + "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600");
  }

  if (pathname === "/v1/auth/google/callback" && request.method === "GET") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REDIRECT_URI || !env.DB) {
      return redirect("/?google_error=not_configured");
    }
    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const cookieState = cookieValue(request, "myagents_oauth_state");
    const clearCookie = "myagents_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
    if (!code || !state || !cookieState || state !== cookieState) {
      return redirect("/?google_error=state", clearCookie);
    }
    const stateHash = await sha256Hex(state);
    const stateRow = await env.DB.prepare("SELECT state_hash FROM google_oauth_states WHERE state_hash = ? AND expires_at > ?")
      .bind(stateHash, Math.floor(Date.now() / 1000)).first<{ state_hash: string }>();
    await env.DB.prepare("DELETE FROM google_oauth_states WHERE state_hash = ?").bind(stateHash).run();
    if (!stateRow) return redirect("/?google_error=expired", clearCookie);

    try {
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: env.GOOGLE_REDIRECT_URI,
          grant_type: "authorization_code"
        })
      });
      if (!tokenResponse.ok) {
        console.error("Google OAuth token exchange rejected", tokenResponse.status);
        return redirect("/?google_error=exchange", clearCookie);
      }
      const tokenData = await tokenResponse.json() as { access_token?: string };
      if (!tokenData.access_token) return redirect("/?google_error=exchange", clearCookie);

      const profileResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
        headers: { authorization: "Bearer " + tokenData.access_token }
      });
      if (!profileResponse.ok) {
        console.error("Google OAuth userinfo request rejected", profileResponse.status);
        return redirect("/?google_error=profile", clearCookie);
      }
      const profile = await profileResponse.json() as { sub?: string; email?: string; email_verified?: boolean };
      if (!profile.sub || !profile.email || profile.email_verified !== true) {
        return redirect("/?google_error=unverified", clearCookie);
      }
      const email = profile.email.trim().toLowerCase();
      let user = await env.DB.prepare("SELECT id, email, role FROM users WHERE google_sub = ?")
        .bind(profile.sub).first<{ id: string; email: string; role: "boss" | "user" }>();

      if (!user) {
        const existingEmail = await env.DB.prepare("SELECT id FROM users WHERE email = ?")
          .bind(email).first<{ id: string }>();
        if (existingEmail) return redirect("/?google_error=account_exists", clearCookie);

        const salt = crypto.getRandomValues(new Uint8Array(16));
        const randomPassword = base64url(crypto.getRandomValues(new Uint8Array(48)));
        const key = await crypto.subtle.importKey("raw", encoder.encode(randomPassword), "PBKDF2", false, ["deriveBits"]);
        const bits = await crypto.subtle.deriveBits(
          { name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS }, key, 256
        );
        const toB64 = (bytes: Uint8Array) => {
          let binary = "";
          for (const byte of bytes) binary += String.fromCharCode(byte);
          return btoa(binary);
        };
        const id = crypto.randomUUID();
        await env.DB.prepare(
          "INSERT INTO users (id, email, password_hash, password_salt, password_iterations, role, created_at, google_sub) VALUES (?, ?, ?, ?, ?, 'user', ?, ?)"
        ).bind(id, email, toB64(new Uint8Array(bits)), toB64(salt), PASSWORD_ITERATIONS, Math.floor(Date.now() / 1000), profile.sub).run();
        user = { id, email, role: "user" };
      }

      const session = await createSession(env, user);
      return redirect("/#session=" + encodeURIComponent(session.token), clearCookie);
    } catch (error) {
      console.error("Google OAuth callback failed", error instanceof Error ? error.message : "Unknown error");
      return redirect("/?google_error=failed", clearCookie);
    }
  }
  return null;
}
