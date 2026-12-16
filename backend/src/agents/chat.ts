import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { getAgent } from "./registry";
import { handleAgentRun, runAgentForUser, parseImages } from "./run";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

type MessageRow = { id: string; role: "user" | "assistant"; content: string; provider: string | null; model: string | null; created_at: string };

type AgentRef = { id: string; name: string };

async function buildFullPrompt(db: D1Database, userId: string, agentId: string, userMessage: MessageRow, promptText: string): Promise<string> {
  // History = the messages that came before this user message (so edits/regenerations stay consistent).
  const history = await db.prepare(
    "SELECT role, content FROM agent_chat_messages WHERE user_id = ? AND agent_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT 12"
  ).bind(userId, agentId, userMessage.created_at).all<{ role: string; content: string }>();

  // Keep the combined prompt below the run endpoint's 12k character limit.
  let historyBudget = Math.max(0, 10800 - promptText.length);
  const recentFirst: string[] = [];
  for (const row of history.results || []) {
    if (historyBudget <= 0) break;
    const prefix = row.role === "assistant" ? "Agent: " : "User: ";
    const content = row.content.slice(-Math.min(1400, Math.max(0, historyBudget - prefix.length)));
    if (!content) continue;
    const line = prefix + content;
    recentFirst.push(line);
    historyBudget -= line.length + 1;
  }
  const transcript = recentFirst.reverse().join("\n");
  const fullPrompt = transcript
    ? "Conversation history (oldest first):\n" + transcript + "\n\nNew user message:\n" + promptText
    : promptText;

  return fullPrompt;
}

export type ChatReplyParams = { userId: string; agentId: string; userMessageId: string; promptText: string; images: unknown[]; groupId?: string };

/** Runs the agent for a stored user message and stores the answer (or a readable failure) as the reply. */
export async function generateAndStoreReply(env: Env, p: ChatReplyParams): Promise<void> {
  const db = env.DB!;
  const userRow = await db.prepare("SELECT id, role, content, provider, model, created_at FROM agent_chat_messages WHERE id = ? AND user_id = ? AND agent_id = ?")
    .bind(p.userMessageId, p.userId, p.agentId).first<MessageRow>();
  if (!userRow) return; // deleted or edited away meanwhile
  const store = async (content: string, provider: string | null, model: string | null) => {
    await db.prepare("INSERT INTO agent_chat_messages (id, user_id, agent_id, role, content, provider, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), p.userId, p.agentId, "assistant", content, provider, model, new Date().toISOString()).run();
  };
  try {
    const fullPrompt = await buildFullPrompt(db, p.userId, p.agentId, userRow, p.promptText);
    const response = await runAgentForUser(env, p.userId, p.agentId, fullPrompt, true, true, parseImages(p.images));
    const result = await response.json() as Record<string, unknown>;
    if (!response.ok) {
      await store("⚠️ " + String(result.message || result.error || "تعذر إكمال الرد، حاول تاني."), null, "error");
    } else {
      await store(typeof result.result === "string" && result.result ? result.result : "مقدرتش أكمل الرد المرة دي. ابعت طلبك تاني.",
        typeof result.provider === "string" ? result.provider : null, typeof result.model === "string" ? result.model : null);
    }
  } catch (error) {
    await store("⚠️ حصلت مشكلة أثناء تجهيز الرد (" + (error instanceof Error ? error.message.slice(0, 80) : "unknown") + "). ابعت طلبك تاني.", null, "error");
  } finally {
    await db.prepare("DELETE FROM agent_progress WHERE user_id = ? AND agent_id = ?").bind(p.userId, p.agentId).run().catch(() => undefined);
  }
}

async function generateReply(
  request: Request, env: Env, userId: string, agent: AgentRef, userMessage: MessageRow, promptText: string, images: unknown[] = []
): Promise<Response> {
  const db = env.DB!;
  const fullPrompt = await buildFullPrompt(db, userId, agent.id, userMessage, promptText);

  const runUrl = new URL(request.url);
  runUrl.pathname = "/v1/agents/" + agent.id + "/run";
  const runRequest = new Request(runUrl.toString(), {
    method: "POST",
    headers: { "authorization": request.headers.get("authorization") || "", "content-type": "application/json" },
    body: JSON.stringify({ prompt: fullPrompt, reportProgress: true, images })
  });
  const runResponse = await handleAgentRun(runRequest, env, runUrl.pathname);
  await db.prepare("DELETE FROM agent_progress WHERE user_id = ? AND agent_id = ?").bind(userId, agent.id).run().catch(() => undefined);
  if (!runResponse) return json({ error: "Agent execution route is unavailable" }, 500);
  const result = await runResponse.json() as Record<string, unknown>;
  if (!runResponse.ok) return json({ ...result, userMessage }, runResponse.status);
  const answer = typeof result.result === "string" ? result.result : "";
  const provider = typeof result.provider === "string" ? result.provider : null;
  const model = typeof result.model === "string" ? result.model : null;
  const assistantMessage: MessageRow = {
    id: crypto.randomUUID(), role: "assistant", content: answer, provider, model,
    created_at: new Date(new Date(userMessage.created_at).getTime() + 1 + Math.max(0, Date.now() - new Date(userMessage.created_at).getTime())).toISOString()
  };
  await db.prepare(
    "INSERT INTO agent_chat_messages (id, user_id, agent_id, role, content, provider, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(assistantMessage.id, userId, agent.id, assistantMessage.role, assistantMessage.content, provider, model, assistantMessage.created_at).run();
  return json({ ok: true, agent, userMessage, assistantMessage, provider, model });
}

export async function handleAgentChat(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const match = /^\/v1\/agents\/([a-z0-9_-]+)\/chat(?:\/(regenerate|stop)|\/messages\/([A-Za-z0-9-]{8,64}))?$/.exec(pathname);
  if (!match) return null;
  if (!env.DB) return json({ error: "Chat storage is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);
  const agent = getAgent(match[1]);
  if (!agent || !agent.enabled) return json({ error: "Agent is unavailable" }, 404);
  const agentRef: AgentRef = { id: agent.id, name: agent.name };
  const isRegenerate = match[2] === "regenerate";
  const isStop = match[2] === "stop";
  const messageId = match[3];
  const db = env.DB;

  if (isStop) {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const last = await db.prepare("SELECT id FROM agent_chat_messages WHERE user_id = ? AND agent_id = ? AND role = 'user' ORDER BY created_at DESC LIMIT 1")
      .bind(user.id, agent.id).first<{ id: string }>();
    if (last && env.CHAT_WORKFLOW) { try { await (await env.CHAT_WORKFLOW.get("chat-" + last.id)).terminate(); } catch { /* already finished */ } }
    await db.prepare("DELETE FROM agent_progress WHERE user_id = ? AND agent_id = ?").bind(user.id, agent.id).run().catch(() => undefined);
    return json({ ok: true, stopped: true });
  }

  // ---- Message-level operations: edit (PATCH) and delete (DELETE) ----
  if (messageId) {
    const target = await db.prepare(
      "SELECT id, role, content, provider, model, created_at FROM agent_chat_messages WHERE id = ? AND user_id = ? AND agent_id = ?"
    ).bind(messageId, user.id, agent.id).first<MessageRow>();
    if (!target) return json({ error: "message_not_found" }, 404);

    if (request.method === "DELETE") {
      await db.prepare("DELETE FROM agent_chat_messages WHERE id = ? AND user_id = ? AND agent_id = ?").bind(messageId, user.id, agent.id).run();
      return json({ ok: true, deleted: messageId });
    }

    if (request.method === "PATCH" || request.method === "PUT") {
      if (target.role !== "user") return json({ error: "only_user_messages_can_be_edited" }, 422);
      let patch: Record<string, unknown>;
      try { patch = await request.json() as Record<string, unknown>; }
      catch { return json({ error: "Invalid JSON body" }, 400); }
      const text = typeof patch.content === "string" ? patch.content.trim() : "";
      if (!text || text.length > 8000) return json({ error: "Enter a message between 1 and 8000 characters" }, 400);
      // Editing rewrites the conversation from that point: drop everything after it, then answer again.
      await db.batch([
        db.prepare("DELETE FROM agent_chat_messages WHERE user_id = ? AND agent_id = ? AND created_at > ?").bind(user.id, agent.id, target.created_at),
        db.prepare("UPDATE agent_chat_messages SET content = ? WHERE id = ? AND user_id = ?").bind(text.slice(0, 2000), messageId, user.id)
      ]);
      return generateReply(request, env, user.id, agentRef, { ...target, content: text.slice(0, 2000) }, text);
    }
    return json({ error: "Method not allowed" }, 405);
  }

  // ---- Regenerate the last answer ----
  if (isRegenerate) {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const lastUser = await db.prepare(
      "SELECT id, role, content, provider, model, created_at FROM agent_chat_messages WHERE user_id = ? AND agent_id = ? AND role = 'user' ORDER BY created_at DESC LIMIT 1"
    ).bind(user.id, agent.id).first<MessageRow>();
    if (!lastUser) return json({ error: "nothing_to_regenerate" }, 404);
    await db.prepare("DELETE FROM agent_chat_messages WHERE user_id = ? AND agent_id = ? AND created_at > ?").bind(user.id, agent.id, lastUser.created_at).run();
    return generateReply(request, env, user.id, agentRef, lastUser, lastUser.content);
  }

  if (request.method === "GET" && new URL(request.url).searchParams.get("progress") === "1") {
    const row = await db.prepare("SELECT steps FROM agent_progress WHERE user_id = ? AND agent_id = ? AND updated_at > ?")
      .bind(user.id, agent.id, new Date(Date.now() - 4 * 60 * 1000).toISOString()).first<{ steps: string }>().catch(() => null);
    return json({ progress: row?.steps || "" });
  }

  if (request.method === "GET") {
    const rows = await db.prepare(
      "SELECT id, role, content, provider, model, created_at FROM agent_chat_messages WHERE user_id = ? AND agent_id = ? ORDER BY created_at DESC LIMIT 60"
    ).bind(user.id, agent.id).all<MessageRow>();
    return json({ agent: agentRef, messages: (rows.results || []).reverse() });
  }

  if (request.method === "DELETE") {
    await db.prepare("DELETE FROM agent_chat_messages WHERE user_id = ? AND agent_id = ?").bind(user.id, agent.id).run();
    return json({ ok: true, cleared: true });
  }

  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return json({ error: "Invalid JSON body" }, 400); }
  if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 8000) {
    return json({ error: "Enter a message between 1 and 8000 characters" }, 400);
  }

  const promptText = body.prompt.trim();
  const displayPrompt = typeof body.displayPrompt === "string" && body.displayPrompt.trim()
    ? body.displayPrompt.trim().slice(0, 2000)
    : promptText.slice(0, 2000);
  const userMessage: MessageRow = {
    id: crypto.randomUUID(), role: "user", content: displayPrompt,
    provider: null, model: null, created_at: new Date().toISOString()
  };
  await db.prepare(
    "INSERT INTO agent_chat_messages (id, user_id, agent_id, role, content, provider, model, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(userMessage.id, user.id, agent.id, userMessage.role, userMessage.content, null, null, userMessage.created_at).run();
  const images = Array.isArray(body.images) ? body.images.slice(0, 3) : [];
  // Background mode: the reply is produced by a durable workflow, so it completes even if the app is closed.
  if (env.CHAT_WORKFLOW && body.background !== false) {
    try {
      await env.CHAT_WORKFLOW.create({ id: "chat-" + userMessage.id, params: { userId: user.id, agentId: agent.id, userMessageId: userMessage.id, promptText, images } });
      return json({ ok: true, accepted: true, agent: agentRef, userMessage }, 202);
    } catch (error) {
      console.warn("Chat workflow could not start; answering inline", { reason: error instanceof Error ? error.message.slice(0, 100) : "unknown" });
    }
  }
  return generateReply(request, env, user.id, agentRef, userMessage, promptText, images);
}
