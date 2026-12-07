import type { Env } from "../index";

const encoder = new TextEncoder();
const PASSWORD_ITERATIONS = 310_000;
const SESSION_SECONDS = 60 * 60 * 24 * 30;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const MAX_LOGIN_FAILURES = 8;

type Role = "boss" | "user";
type UserRow = {
  id: string;
  email: string;
  role: Role;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
};
type SessionUser = { id: string; email: string; role: Role };

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function constantTimeStringEqual(left: string, right: string): Promise<boolean> {
  const [a, b] = await Promise.all([sha256Hex(left), sha256Hex(right)]);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

async function hashPassword(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256
  );
  return new Uint8Array(bits);
}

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

async function readCredentials(request: Request): Promise<{ email: string; password: string; setupCode?: string } | null> {
  const contentLength = Number(request.headers.get("content-length") || "0");
  if (contentLength > 8192) return null;
  try {
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.email !== "string" || typeof body.password !== "string") return null;
    const email = body.email.trim().toLowerCase();
    const password = body.password;
    if (email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    if (password.length < 12 || password.length > 128) return null;
    const setupCode = typeof body.setupCode === "string" ? body.setupCode : undefined;
    if (setupCode !== undefined && setupCode.length > 256) return null;
    return { email, password, setupCode };
  } catch {
    return null;
  }
}

async function issueSession(env: Env, user: SessionUser): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken();
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + SESSION_SECONDS;
  await env.DB!.prepare(
    "INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), user.id, await sha256Hex(token), now, expiresAt).run();
  return { token, expiresAt };
}

async function createAccount(env: Env, email: string, password: string, role: Role): Promise<SessionUser> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const passwordHash = await hashPassword(password, salt, PASSWORD_ITERATIONS);
  const user: SessionUser = { id: crypto.randomUUID(), email, role };
  await env.DB!.prepare(
    "INSERT INTO users (id, email, password_hash, password_salt, password_iterations, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).bind(
    user.id,
    email,
    toBase64Url(passwordHash),
    toBase64Url(salt),
    PASSWORD_ITERATIONS,
    role,
    Math.floor(Date.now() / 1000)
  ).run();
  return user;
}

async function authenticate(request: Request, env: Env): Promise<SessionUser | null> {
  const header = request.headers.get("authorization") || "";
  const match = /^Bearer ([A-Za-z0-9_-]{40,100})$/.exec(header);
  if (!match) return null;
  const tokenHash = await sha256Hex(match[1]);
  const now = Math.floor(Date.now() / 1000);
  return env.DB!.prepare(
    "SELECT users.id, users.email, users.role FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?"
  ).bind(tokenHash, now).first<SessionUser>();
}

async function loginThrottleKey(request: Request, email: string): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return sha256Hex(email + ":" + ip);
}

async function loginIsThrottled(env: Env, key: string): Promise<boolean> {
  const cutoff = Math.floor(Date.now() / 1000) - LOGIN_WINDOW_SECONDS;
  const row = await env.DB!.prepare(
    "SELECT COUNT(*) AS attempts FROM auth_login_attempts WHERE throttle_key = ? AND attempted_at > ?"
  ).bind(key, cutoff).first<{ attempts: number }>();
  return (row?.attempts || 0) >= MAX_LOGIN_FAILURES;
}

async function recordLoginFailure(env: Env, key: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await env.DB!.prepare("DELETE FROM auth_login_attempts WHERE attempted_at <= ?")
    .bind(now - LOGIN_WINDOW_SECONDS).run();
  await env.DB!.prepare("INSERT INTO auth_login_attempts (throttle_key, attempted_at) VALUES (?, ?)")
    .bind(key, now).run();
}

export async function handleAuth(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (!pathname.startsWith("/v1/auth/")) return null;
  if (!env.DB) return json({ error: "Authentication storage is not configured yet" }, 503);

  if (request.method === "POST" && pathname === "/v1/auth/register") {
    const credentials = await readCredentials(request);
    if (!credentials) return json({ error: "Use a valid email and a password of at least 12 characters" }, 400);
    try {
      const user = await createAccount(env, credentials.email, credentials.password, "user");
      const session = await issueSession(env, user);
      return json({ user, ...session }, 201);
    } catch {
      return json({ error: "An account with this email may already exist" }, 409);
    }
  }

  if (request.method === "POST" && pathname === "/v1/auth/bootstrap-boss") {
    if (!env.BOSS_SETUP_CODE) return json({ error: "Boss setup is not configured" }, 503);
    const credentials = await readCredentials(request);
    if (!credentials) return json({ error: "Use a valid email and a password of at least 12 characters" }, 400);
    if (typeof credentials.setupCode !== "string" || !await constantTimeStringEqual(credentials.setupCode, env.BOSS_SETUP_CODE)) {
      return json({ error: "Invalid setup credentials" }, 401);
    }
    try {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const passwordHash = await hashPassword(credentials.password, salt, PASSWORD_ITERATIONS);
      const userId = crypto.randomUUID();
      const now = Math.floor(Date.now() / 1000);
      const results = await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO users (id, email, password_hash, password_salt, password_iterations, role, created_at) SELECT ?, ?, ?, ?, ?, 'boss', ? WHERE NOT EXISTS (SELECT 1 FROM app_settings WHERE setting_key = 'boss_user_id')"
        ).bind(userId, credentials.email, toBase64Url(passwordHash), toBase64Url(salt), PASSWORD_ITERATIONS, now),
        env.DB.prepare(
          "INSERT OR IGNORE INTO app_settings (setting_key, setting_value, updated_at) SELECT 'boss_user_id', ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE id = ? AND role = 'boss')"
        ).bind(userId, now, userId)
      ]);
      if ((results[0].meta.changes || 0) !== 1) {
        return json({ error: "Boss account has already been initialized" }, 409);
      }
      const user: SessionUser = { id: userId, email: credentials.email, role: "boss" };
      const session = await issueSession(env, user);
      return json({ user, ...session }, 201);
    } catch {
      return json({ error: "Boss account could not be created; check whether this email is already registered" }, 409);
    }
  }

  if (request.method === "POST" && pathname === "/v1/auth/login") {
    const credentials = await readCredentials(request);
    if (!credentials) return json({ error: "Invalid email or password" }, 400);
    const throttleKey = await loginThrottleKey(request, credentials.email);
    if (await loginIsThrottled(env, throttleKey)) {
      return json({ error: "Too many login attempts. Try again in 15 minutes." }, 429);
    }
    const user = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
      .bind(credentials.email).first<UserRow>();
    if (!user) {
      await recordLoginFailure(env, throttleKey);
      return json({ error: "Invalid email or password" }, 401);
    }
    const actual = await hashPassword(credentials.password, fromBase64Url(user.password_salt), user.password_iterations);
    const expected = fromBase64Url(user.password_hash);
    let difference = actual.length ^ expected.length;
    for (let i = 0; i < Math.min(actual.length, expected.length); i++) difference |= actual[i] ^ expected[i];
    if (difference !== 0) {
      await recordLoginFailure(env, throttleKey);
      return json({ error: "Invalid email or password" }, 401);
    }
    await env.DB.prepare("DELETE FROM auth_login_attempts WHERE throttle_key = ?").bind(throttleKey).run();
    const sessionUser: SessionUser = { id: user.id, email: user.email, role: user.role };
    const session = await issueSession(env, sessionUser);
    return json({ user: sessionUser, ...session });
  }

  if (request.method === "GET" && pathname === "/v1/auth/me") {
    const user = await authenticate(request, env);
    return user ? json({ user }) : json({ error: "Authentication required" }, 401);
  }

  if (request.method === "POST" && pathname === "/v1/auth/logout") {
    const header = request.headers.get("authorization") || "";
    const match = /^Bearer ([A-Za-z0-9_-]{40,100})$/.exec(header);
    if (match) {
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(match[1])).run();
    }
    return json({ ok: true });
  }

  return json({ error: "Method not allowed" }, 405);
}

export async function requireUser(request: Request, env: Env): Promise<SessionUser | null> {
  if (!env.DB) return null;
  return authenticate(request, env);
}
