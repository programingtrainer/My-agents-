import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { AGENTS, getAgent } from "./registry";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

type MemoryRow = {
  id: string;
  scope_type: "agent" | "group";
  scope_id: string;
  title: string;
  content: string;
  tags: string;
  importance: number;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
};

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "have", "your", "you", "are",
  "was", "were", "will", "would", "could", "should", "about", "into", "when", "what",
  "where", "which", "then", "than", "also", "just", "على", "من", "في", "عن", "الى",
  "إلى", "ده", "دي", "دا", "هو", "هي", "كان", "مع", "كل", "بعد", "قبل", "ايه",
  "إيه", "ازاي", "كيف", "هذا", "هذه", "ذلك", "التي", "الذي", "هناك", "انا", "أنا"
]);

function terms(value: string): Set<string> {
  return new Set((value.toLocaleLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu) || [])
    .filter((word) => !STOP_WORDS.has(word)).slice(0, 100));
}

function scopeAllowed(scopeType: string, scopeId: string): boolean {
  if (scopeType === "agent") {
    const agent = getAgent(scopeId);
    return Boolean(agent?.enabled);
  }
  return scopeType === "group" && AGENTS.some((agent) => agent.enabled && agent.group === scopeId);
}

export function rankAgentMemoryRows(rows: MemoryRow[], prompt: string, nowMs = Date.now()) {
  const queryTerms = terms(prompt);
  return rows.map((row) => {
    const titleTerms = terms(row.title);
    const contentTerms = terms(row.content);
    const tagTerms = terms(row.tags.replace(/[,;|]/g, " "));
    let overlap = 0;
    let titleOverlap = 0;
    let tagOverlap = 0;
    for (const word of queryTerms) {
      if (contentTerms.has(word) || titleTerms.has(word) || tagTerms.has(word)) overlap++;
      if (titleTerms.has(word)) titleOverlap++;
      if (tagTerms.has(word)) tagOverlap++;
    }
    const updatedAt = Date.parse(row.updated_at);
    const ageDays = Number.isFinite(updatedAt) ? Math.max(0, (nowMs - updatedAt) / 86400000) : 365;
    const recency = ageDays <= 7 ? 1.2 : ageDays <= 30 ? 0.8 : ageDays <= 90 ? 0.35 : 0;
    const score = overlap * 2.2 + titleOverlap * 1.5 + tagOverlap * 2.5 + row.importance * 0.35 + recency;
    return { row, score, overlap };
  }).filter((item) => queryTerms.size === 0 || item.overlap > 0 || item.row.importance >= 4)
    .sort((a, b) => b.score - a.score || b.row.updated_at.localeCompare(a.row.updated_at))
    .slice(0, 5);
}

export function rankAgentLessonRows(
  rows: Array<{ id: string; scope_type: string; scope_id: string; lesson: string; sentiment: string; tags: string; confidence: number; created_at: string }>,
  prompt: string,
  nowMs = Date.now()
) {
  const queryTerms = terms(prompt);
  return rows.map((row) => {
    const lessonTerms = terms(row.lesson);
    const tagTerms = terms(row.tags.replace(/[,;|]/g, " "));
    let overlap = 0;
    let tagOverlap = 0;
    for (const word of queryTerms) {
      if (lessonTerms.has(word) || tagTerms.has(word)) overlap++;
      if (tagTerms.has(word)) tagOverlap++;
    }
    const createdAt = Date.parse(row.created_at);
    const ageDays = Number.isFinite(createdAt) ? Math.max(0, (nowMs - createdAt) / 86400000) : 365;
    const recency = ageDays <= 14 ? 0.8 : ageDays <= 60 ? 0.4 : 0;
    const score = overlap * 2.5 + tagOverlap * 2 + Math.max(0, Math.min(1, row.confidence)) * 2 + recency;
    return { row, score, overlap };
  }).sort((a, b) => b.score - a.score || b.row.created_at.localeCompare(a.row.created_at))
    .slice(0, 5);
}

export async function retrieveAgentMemory(
  env: Env,
  userId: string,
  agentId: string,
  groupId: string,
  prompt: string
): Promise<string> {
  if (!env.DB) return "";
  try {
    const rows = await env.DB.prepare(
      "SELECT id, scope_type, scope_id, title, content, tags, importance, created_at, updated_at, last_used_at FROM agent_memories WHERE user_id = ? AND ((scope_type = 'agent' AND scope_id = ?) OR (scope_type = 'group' AND scope_id = ?)) ORDER BY importance DESC, updated_at DESC LIMIT 200"
    ).bind(userId, agentId, groupId).all<MemoryRow>();
    const ranked = rankAgentMemoryRows(rows.results || [], prompt);
    if (!ranked.length) return "";
    const ids = ranked.map((item) => item.row.id);
    const placeholders = ids.map(() => "?").join(",");
    await env.DB.prepare(
      "UPDATE agent_memories SET last_used_at = ? WHERE user_id = ? AND id IN (" + placeholders + ")"
    ).bind(new Date().toISOString(), userId, ...ids).run();
    return ranked.map(({ row }, index) =>
      (index + 1) + ". [" + row.scope_type + ":" + row.scope_id + "; importance " + row.importance + "] "
      + (row.title ? row.title + " — " : "") + row.content.slice(0, 900)
    ).join("\n");
  } catch (error) {
    console.warn("Agent memory retrieval unavailable", error instanceof Error ? error.message : "unknown_error");
    return "";
  }
}

export async function handleAgentMemory(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (pathname !== "/v1/memory" && !pathname.startsWith("/v1/memory/")) return null;
  if (!env.DB) return json({ error: "Memory storage is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  if (pathname === "/v1/memory" && request.method === "GET") {
    const url = new URL(request.url);
    const agentId = url.searchParams.get("agentId") || "";
    const groupId = url.searchParams.get("groupId") || "";
    if (agentId && !getAgent(agentId)) return json({ error: "Unknown agent" }, 404);
    if (groupId && !AGENTS.some((agent) => agent.group === groupId)) return json({ error: "Unknown group" }, 404);
    let query = "SELECT id, scope_type AS scopeType, scope_id AS scopeId, title, content, tags, importance, created_at AS createdAt, updated_at AS updatedAt FROM agent_memories WHERE user_id = ?";
    const params: (string | number)[] = [user.id];
    if (agentId && groupId) {
      query += " AND ((scope_type = 'agent' AND scope_id = ?) OR (scope_type = 'group' AND scope_id = ?))";
      params.push(agentId, groupId);
    } else if (agentId) {
      const agent = getAgent(agentId);
      query += " AND ((scope_type = 'agent' AND scope_id = ?) OR (scope_type = 'group' AND scope_id = ?))";
      params.push(agentId, agent!.group);
    } else if (groupId) {
      query += " AND scope_type = 'group' AND scope_id = ?";
      params.push(groupId);
    }
    query += " ORDER BY importance DESC, updated_at DESC LIMIT 100";
    const rows = await env.DB.prepare(query).bind(...params).all();
    return json({ memories: rows.results || [] });
  }

  if (pathname === "/v1/memory/lessons" && request.method === "GET") {
    const url = new URL(request.url);
    const agentId = url.searchParams.get("agentId") || "";
    const groupId = url.searchParams.get("groupId") || "";
    if (agentId && !getAgent(agentId)) return json({ error: "Unknown agent" }, 404);
    if (groupId && !AGENTS.some((agent) => agent.group === groupId)) return json({ error: "Unknown group" }, 404);
    let query = "SELECT id, scope_type AS scopeType, scope_id AS scopeId, lesson, sentiment, tags, confidence, created_at AS createdAt, source_task_id AS sourceTaskId FROM agent_lessons WHERE user_id = ?";
    const params: string[] = [user.id];
    if (agentId && groupId) {
      query = "SELECT id, scope_type AS scopeType, scope_id AS scopeId, lesson, sentiment, tags, confidence, created_at AS createdAt, source_task_id AS sourceTaskId FROM agent_lessons WHERE user_id = ? AND (scope_type = 'user' OR (scope_type = 'agent' AND scope_id = ?) OR (scope_type = 'group' AND scope_id = ?))";
      params.push(agentId, groupId);
    } else if (agentId) {
      const agent = getAgent(agentId);
      query = "SELECT id, scope_type AS scopeType, scope_id AS scopeId, lesson, sentiment, tags, confidence, created_at AS createdAt, source_task_id AS sourceTaskId FROM agent_lessons WHERE user_id = ? AND (scope_type = 'user' OR (scope_type = 'agent' AND scope_id = ?) OR (scope_type = 'group' AND scope_id = ?))";
      params.push(agentId, agent!.group);
    } else if (groupId) {
      query = "SELECT id, scope_type AS scopeType, scope_id AS scopeId, lesson, sentiment, tags, confidence, created_at AS createdAt, source_task_id AS sourceTaskId FROM agent_lessons WHERE user_id = ? AND (scope_type = 'user' OR (scope_type = 'group' AND scope_id = ?))";
      params.push(groupId);
    }
    query += " ORDER BY created_at DESC LIMIT 50";
    const rows = await env.DB.prepare(query).bind(...params).all();
    return json({ lessons: rows.results || [] });
  }

  if (pathname === "/v1/memory" && request.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return json({ error: "Invalid JSON body" }, 400); }
    const scopeType = typeof body.scopeType === "string" ? body.scopeType : "";
    const scopeId = typeof body.scopeId === "string" ? body.scopeId.trim() : "";
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";
    const content = typeof body.content === "string" ? body.content.trim() : "";
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((tag): tag is string => typeof tag === "string").map((tag) => tag.trim().slice(0, 32)).filter(Boolean).slice(0, 10).join(",")
      : "";
    const importance = typeof body.importance === "number" && Number.isInteger(body.importance)
      ? Math.max(1, Math.min(5, body.importance)) : 3;
    if (!scopeAllowed(scopeType, scopeId)) return json({ error: "Choose an enabled agent or a valid group scope" }, 400);
    if (!content || content.length > 2000) return json({ error: "Memory content must be between 1 and 2000 characters" }, 400);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO agent_memories (id, user_id, scope_type, scope_id, title, content, tags, importance, last_used_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)"
    ).bind(id, user.id, scopeType, scopeId, title, content, tags, importance, now, now).run();
    return json({ ok: true, id, scopeType, scopeId, title, content, tags, importance, createdAt: now }, 201);
  }

  const deleteMatch = /^\/v1\/memory\/([a-f0-9-]{36})$/.exec(pathname);
  if (deleteMatch && request.method === "DELETE") {
    const result = await env.DB.prepare(
      "DELETE FROM agent_memories WHERE id = ? AND user_id = ?"
    ).bind(deleteMatch[1], user.id).run();
    return json({ ok: true, deleted: (result.meta?.changes || 0) > 0 });
  }
  return json({ error: "Not found" }, 404);
}


export async function retrieveAgentLessons(
  env: Env,
  userId: string,
  agentId = "",
  groupId = "",
  prompt = ""
): Promise<string> {
  if (!env.DB) return "";
  try {
    let sql = "SELECT id, scope_type, scope_id, lesson, sentiment, created_at, tags, confidence FROM agent_lessons WHERE user_id = ? AND scope_type = 'user'";
    const params: string[] = [userId];
    if (agentId && groupId) {
      sql = "SELECT id, scope_type, scope_id, lesson, sentiment, created_at, tags, confidence FROM agent_lessons WHERE user_id = ? AND (scope_type = 'user' OR (scope_type = 'agent' AND scope_id = ?) OR (scope_type = 'group' AND scope_id = ?))";
      params.push(agentId, groupId);
    } else if (agentId) {
      sql = "SELECT id, scope_type, scope_id, lesson, sentiment, created_at, tags, confidence FROM agent_lessons WHERE user_id = ? AND (scope_type = 'user' OR (scope_type = 'agent' AND scope_id = ?))";
      params.push(agentId);
    } else if (groupId) {
      sql = "SELECT id, scope_type, scope_id, lesson, sentiment, created_at, tags, confidence FROM agent_lessons WHERE user_id = ? AND (scope_type = 'user' OR (scope_type = 'group' AND scope_id = ?))";
      params.push(groupId);
    }
    const rows = await env.DB.prepare(sql + " ORDER BY created_at DESC LIMIT 100").bind(...params).all<{
      id: string; scope_type: string; scope_id: string; lesson: string; sentiment: string;
      created_at: string; tags: string; confidence: number;
    }>();
    const ranked = rankAgentLessonRows(rows.results || [], prompt);
    if (!ranked.length) return "";
    const ids = ranked.map((item) => item.row.id);
    const placeholders = ids.map(() => "?").join(",");
    await env.DB.prepare(
      "UPDATE agent_lessons SET last_used_at = ? WHERE user_id = ? AND id IN (" + placeholders + ")"
    ).bind(new Date().toISOString(), userId, ...ids).run();
    return ranked.map(({ row }, index) =>
      (index + 1) + ". [" + row.scope_type + ":" + row.scope_id + "; " + row.sentiment + "; confidence " + row.confidence.toFixed(2) + "] "
      + row.lesson.slice(0, 500)
    ).join("\n");
  } catch (error) {
    console.warn("Agent learning context unavailable", error instanceof Error ? error.message : "unknown_error");
    return "";
  }
}
