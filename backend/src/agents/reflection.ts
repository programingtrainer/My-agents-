import type { Env } from "../index";
import { callBrain, configureModels, resolveUserBrain } from "./run";
import { buildReflectionPrompt, parseReflection } from "./intelligence.ts";

type Delegated = { agentId: string; agentName: string; result: string };

/**
 * After a task completes, the coordinator reviews what happened and stores
 * short, reusable lessons per agent. Future runs retrieve them automatically
 * (see retrieveAgentLessons), so the team improves after every task.
 * Best effort: never throws and never blocks task completion.
 */
export async function reflectOnTask(
  env: Env,
  userId: string,
  taskId: string,
  taskPrompt: string,
  delegated: Delegated[],
  finalResult: string
): Promise<number> {
  if (!env.DB || !finalResult.trim()) return 0;
  configureModels(env);
  const brain = await resolveUserBrain(env, userId, "chief_sayed");
  if (!brain) return 0;
  const reply = await callBrain(
    brain.provider,
    brain.key,
    "You are a precise learning analyst for an AI team. Output only the requested JSON.",
    buildReflectionPrompt(taskPrompt, delegated, finalResult),
    900
  );
  const lessons = parseReflection(reply.text, new Set(delegated.map((item) => item.agentId)));
  if (!lessons.length) return 0;

  // One row per scope per task (unique index); merge lessons that share a scope.
  const byScope = new Map<string, { scopeType: "agent" | "user"; scopeId: string; lessons: string[]; tags: Set<string>; confidence: number }>();
  for (const item of lessons) {
    const key = item.agentId ? "agent:" + item.agentId : "user:*";
    const entry = byScope.get(key) ?? {
      scopeType: item.agentId ? "agent" as const : "user" as const,
      scopeId: item.agentId ?? "*",
      lessons: [], tags: new Set<string>(), confidence: 0
    };
    entry.lessons.push(item.lesson);
    item.tags.split(",").forEach((tag) => entry.tags.add(tag));
    entry.confidence = Math.max(entry.confidence, item.confidence);
    byScope.set(key, entry);
  }
  const now = new Date().toISOString();
  let stored = 0;
  for (const entry of byScope.values()) {
    await env.DB.prepare(
      "INSERT INTO agent_lessons (id, user_id, source_task_id, lesson, sentiment, created_at, scope_type, scope_id, tags, confidence, last_used_at) " +
      "VALUES (?, ?, ?, ?, 'improve', ?, ?, ?, ?, ?, NULL) " +
      "ON CONFLICT(user_id, source_task_id, scope_type, scope_id) DO NOTHING"
    ).bind(
      crypto.randomUUID(), userId, taskId + "-reflect", entry.lessons.join(" ").slice(0, 900), now,
      entry.scopeType, entry.scopeId, [...entry.tags].slice(0, 8).join(","), entry.confidence
    ).run();
    stored++;
  }
  // Keep the self-generated lesson set fresh and bounded.
  await env.DB.prepare(
    "DELETE FROM agent_lessons WHERE user_id = ? AND tags LIKE 'self-reflection%' AND created_at < ?"
  ).bind(userId, new Date(Date.now() - 180 * 86400000).toISOString()).run();
  return stored;
}
