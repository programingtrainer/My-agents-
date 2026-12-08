import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { getAgent } from "./registry";
import { handleAgentRun } from "./run";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

type MessageRow = { id: string; role: "user" | "assistant"; content: string; provider: string | null; model: string | null; created_at: string };

export async function handleAgentChat(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const match = /^\/v1\/agents\/([a-z0-9_-]+)\/chat$/.exec(pathname);
  if (!match) return null;
  if (!env.DB) return json({ error: "Chat storage is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);
  const agent = getAgent(match[1]);
  if (!agent || !agent.enabled) return json({ error: "Agent is unavailable" }, 404);

  if (request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT id, role, content, provider, model, created_at FROM agent_chat_messages WHERE user_id = ? AND agent_id = ? ORDER BY created_at DESC LIMIT 60"
    ).bind(user.id, agent.id).all<MessageRow>();
    return json({ agent: { id: agent.id, name: agent.name }, messages: (rows.results || []).reverse() });
  }

  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return json({ error: "Invalid JSON body" }, 400); }
  if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 8000) {
    return json({ error: "Enter a message between 1 and 8000 characters" }, 400);
  }

  const history = await env.DB.prepare(
    "SELECT role, content FROM agent_chat_messages WHERE user_id = ? AND agent_id = ? ORDER BY created_at DESC LIMIT 16"
  ).bind(user.id, agent.id).all<{ role: string; content: string }>();
  const transcript = (history.results || []).reverse()
    .map((row) => (row.role === "assistant" ? "Agent" : "User") + ": " + row.content.slice(0, 3000))
    .join("\n");
  const fullPrompt = transcript
    ? "Conversation history (oldest first):\n" + transcript + "\n\nNew user message:\n" + body.prompt.trim()
    : body.prompt.trim();

  const runUrl = new URL(request.url);
  runUrl.pathname = "/v1/agents/" + agent.id + "/run";
  const runRequest = new Request(runUrl.toString(), {
    method: "POST",
    headers: { "authorization": request.headers.get("authorization") || "", "content-type": "application/json" },
    body: JSON.stringify({ prompt: fullPrompt })
  });
  const runResponse = await handleAgentRun(runRequest, env, runUrl.pathname);
  if (!runResponse) return json({ error: "Agent execution route is unavailable" }, 500);
  const result = await runResponse.json() as Record<string, unknown>;
  if (!runResponse.ok) return json(result, runResponse.status);
  const answer = typeof result.result === "string" ? result.result : "";
  const provider = typeof result.provider === "string" ? result.provider : null;
  const model = typeof result.model === "string" ? result.model : null;
  const now = new Date().toISOString();
  const userMessage: MessageRow = { id: crypto.randomUUID(), role: "user", content: body.prompt.trim(), provider: null, model: null, created_at: now };
  const assistantMessage: MessageRow = { id: crypto.randomUUID(), role: "assistant", content: answer, provider, model, created_at: new Date(Date.now() + 1).toISOString() };
  await env.DB.batch([
    env.DB.prepare("INSERT INTO agent_chat_messages (id, user_id, agent_id, role, content, provider, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(userMessage.id, user.id, agent.id, userMessage.role, userMessage.content, null, null, userMessage.created_at),
    env.DB.prepare("INSERT INTO agent_chat_messages (id, user_id, agent_id, role, content, provider, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(assistantMessage.id, user.id, agent.id, assistantMessage.role, assistantMessage.content, provider, model, assistantMessage.created_at)
  ]);
  return json({ ok: true, agent: { id: agent.id, name: agent.name }, userMessage, assistantMessage, provider, model });
}
