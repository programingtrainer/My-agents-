import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { AGENTS, getAgent } from "./registry";
import { buildTaskFeedbackLesson, sanitizeLearningFeedback } from "./learning";
import { canRequestTaskCancellation } from "./task-coordination";
import { handleAgentRun } from "./run";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

type PlanStep = { agentId: string; objective: string; parallelGroup: number };
type TaskRow = {
  id: string; title: string; prompt: string; status: string; plan_json: string | null;
  result: string | null; review_json: string | null; created_at: string; updated_at: string;
  recovery_attempt_count: number; recovery_state: string; recovery_last_at: string | null; recovery_last_error: string | null;
  retry_of_task_id: string | null; cancel_state: string; cancel_requested_at: string | null; cancelled_at: string | null; cancel_reason: string | null;
};
type TaskStepProgressRow = {
  sequence_no: number; parallelGroup: number; agent_id: string; objective: string;
  status: string; result: string | null; error: string | null; attemptCount: number;
  created_at: string; updated_at: string; dependsOnJson: string;
};

async function finalizeTaskCancellation(env: Env, taskId: string, userId: string, now: string): Promise<void> {
  if (!env.DB) return;
  const updated = await env.DB.prepare(
    "UPDATE agent_tasks SET cancel_state = 'cancelled', cancelled_at = COALESCE(cancelled_at, ?), cancel_reason = COALESCE(cancel_reason, 'user_requested'), updated_at = ? " +
    "WHERE id = ? AND user_id = ? AND status IN ('queued','planning','running') AND cancel_state = 'requested'"
  ).bind(now, now, taskId, userId).run();
  if ((updated.meta?.changes ?? 0) !== 1) {
    const latest = await env.DB.prepare("SELECT status, cancel_state FROM agent_tasks WHERE id = ? AND user_id = ?")
      .bind(taskId, userId).first<{ status: string; cancel_state: string }>();
    if (latest && (latest.status === "completed" || latest.status === "failed") && latest.cancel_state === "requested") {
      await env.DB.prepare(
        "UPDATE agent_tasks SET cancel_state = 'none', cancel_requested_at = NULL, cancel_reason = 'workflow_finished_before_termination', updated_at = ? WHERE id = ? AND user_id = ? AND cancel_state = 'requested'"
      ).bind(now, taskId, userId).run();
      return;
    }
    if (!latest || latest.cancel_state !== "cancelled") return;
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_task_context WHERE task_id = ? AND user_id = ?").bind(taskId, userId),
    env.DB.prepare(
      "INSERT OR IGNORE INTO agent_operations_events (id, user_id, task_id, event_type, details_json, created_at) VALUES (?, ?, ?, 'task_cancelled', ?, ?)"
    ).bind("task-cancelled-" + taskId, userId, taskId, JSON.stringify({ reason: "user_requested" }), now)
  ]);
}

async function reconcileCancellationTooLate(
  env: Env,
  taskId: string,
  userId: string,
  workflowStatus: "complete" | "errored",
  result: string | null,
  now: string
): Promise<"completed" | "failed"> {
  const status = workflowStatus === "complete" && result ? "completed" : "failed";
  const statements = [
    env.DB!.prepare(
      "UPDATE agent_tasks SET status = ?, cancel_state = 'none', cancel_requested_at = NULL, cancel_reason = ?, updated_at = ? WHERE id = ? AND user_id = ? AND cancel_state = 'requested'"
    ).bind(status, "workflow_" + workflowStatus + "_before_termination", now, taskId, userId),
    env.DB!.prepare("DELETE FROM agent_task_context WHERE task_id = ? AND user_id = ?").bind(taskId, userId)
  ];
  if (status === "failed") {
    statements.push(env.DB!.prepare(
      "UPDATE agent_task_steps SET status = 'failed', error = 'workflow_ended_before_cancellation', updated_at = ? " +
      "WHERE task_id = ? AND user_id = ? AND status IN ('pending','running')"
    ).bind(now, taskId, userId));
  }
  await env.DB?.batch(statements);
  return status;
}

async function invokeAgent(request: Request, env: Env, agentId: string, prompt: string): Promise<{ response: Response; data: Record<string, unknown> }> {
  const url = new URL(request.url);
  url.pathname = "/v1/agents/" + agentId + "/run";
  const internal = new Request(url.toString(), {
    method: "POST",
    headers: {
      authorization: request.headers.get("authorization") || "",
      "content-type": "application/json"
    },
    body: JSON.stringify({ prompt })
  });
  const response = await handleAgentRun(internal, env, url.pathname);
  if (!response) throw new Error("agent_route_unavailable");
  return { response, data: await response.json() as Record<string, unknown> };
}

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/i, "");
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("planner_invalid_json");
  return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
}

function validatePlan(value: unknown): PlanStep[] {
  if (!value || typeof value !== "object") throw new Error("planner_invalid_plan");
  const steps = (value as { steps?: unknown }).steps;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 3) throw new Error("planner_invalid_steps");
  const seen = new Set<string>();
  const parsed = steps.map((raw, index) => {
    if (!raw || typeof raw !== "object") throw new Error("planner_invalid_step");
    const item = raw as Record<string, unknown>;
    const agentId = typeof item.agentId === "string" ? item.agentId : "";
    const objective = typeof item.objective === "string" ? item.objective.trim() : "";
    const parallelGroup = item.parallelGroup === undefined ? index : item.parallelGroup;
    const agent = getAgent(agentId);
    if (!agent || !agent.enabled || agentId === "chief_sayed" || agentId === "secretary_sarah") {
      throw new Error("planner_selected_unavailable_agent");
    }
    if (!objective || objective.length > 1200 || seen.has(agentId)) throw new Error("planner_invalid_objective");
    if (!Number.isInteger(parallelGroup) || (parallelGroup as number) < 0 || (parallelGroup as number) > 2) {
      throw new Error("planner_invalid_parallel_group");
    }
    seen.add(agentId);
    return { agentId, objective, parallelGroup: parallelGroup as number };
  });
  const sizes = new Map<number, number>();
  const order: number[] = [];
  for (const step of parsed) {
    sizes.set(step.parallelGroup, (sizes.get(step.parallelGroup) || 0) + 1);
    if (order[order.length - 1] !== step.parallelGroup) order.push(step.parallelGroup);
  }
  if (order.length && order[0] !== 0) throw new Error("planner_parallel_groups_must_start_at_zero");
  if (order.some((group, index) => index > 0 && group !== order[index - 1] + 1)) {
    throw new Error("planner_parallel_groups_must_be_contiguous");
  }
  if ([...sizes.values()].some((size) => size > 2)) throw new Error("planner_parallel_limit_exceeded");
  return parsed;
}

async function getLessons(env: Env, userId: string): Promise<string> {
  if (!env.DB) return "";
  const rows = await env.DB.prepare(
    "SELECT lesson, sentiment FROM agent_lessons WHERE user_id = ? ORDER BY created_at DESC LIMIT 5"
  ).bind(userId).all<{ lesson: string; sentiment: string }>();
  return (rows.results || []).map((row, index) =>
    (index + 1) + ". [" + row.sentiment + "] " + row.lesson.slice(0, 220)
  ).join("\n");
}

async function storeLesson(env: Env, userId: string, taskId: string, lesson: string): Promise<void> {
  try {
    await env.DB?.prepare(
      "INSERT INTO agent_lessons (id, user_id, source_task_id, lesson, sentiment, created_at) VALUES (?, ?, ?, ?, 'improve', ?)"
    ).bind(crypto.randomUUID(), userId, taskId, lesson.slice(0, 1200), new Date().toISOString()).run();
  } catch (error) {
    console.warn("Could not persist agent improvement lesson", error instanceof Error ? error.message : "unknown_error");
  }
}

async function updateTask(env: Env, taskId: string, userId: string, status: string, values: { plan?: string; result?: string; review?: string } = {}) {
  if (!env.DB) return;
  await env.DB.prepare(
    "UPDATE agent_tasks SET status = ?, plan_json = COALESCE(?, plan_json), result = COALESCE(?, result), review_json = COALESCE(?, review_json), updated_at = ? WHERE id = ? AND user_id = ?"
  ).bind(status, values.plan ?? null, values.result ?? null, values.review ?? null, new Date().toISOString(), taskId, userId).run();
}

export async function handleAgentTasks(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (!pathname.startsWith("/v1/tasks")) return null;
  if (!env.DB) return json({ error: "Task storage is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  if (pathname === "/v1/tasks" && request.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return json({ error: "Invalid JSON body" }, 400); }
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const attachmentContext = typeof body.attachmentContext === "string" ? body.attachmentContext.trim() : "";
    if (!prompt || prompt.length > 5000) return json({ error: "Enter a task between 1 and 5000 characters" }, 400);
    if (attachmentContext.length > 8000) return json({ error: "Attached text context exceeds the 8000-character limit" }, 400);
    if (!env.USER_KEYS_ENCRYPTION_KEY) return json({ error: "Secure AI execution is not configured" }, 503);
    if (!env.TASK_WORKFLOW) return json({ error: "Durable task execution is not configured" }, 503);

    const taskId = crypto.randomUUID();
    const now = new Date().toISOString();
    const title = typeof body.title === "string" && body.title.trim()
      ? body.title.trim().slice(0, 120) : prompt.slice(0, 100);
    // Enforce a per-user active-task ceiling atomically in the INSERT itself.
    // This avoids a read-then-write race when several requests arrive together.
    const inserted = await env.DB.prepare(
      "INSERT INTO agent_tasks (id, user_id, title, prompt, status, created_at, updated_at) " +
      "SELECT ?, ?, ?, ?, 'queued', ?, ? " +
      "WHERE (SELECT COUNT(*) FROM agent_tasks WHERE user_id = ? AND status IN ('queued','planning','running') AND cancel_state != 'cancelled') < 3"
    ).bind(taskId, user.id, title, prompt, now, now, user.id).run();
    if ((inserted.meta?.changes ?? 0) !== 1) {
      return json({
        error: "active_task_limit_reached",
        message: "You already have 3 active tasks. Wait for one to finish before starting another.",
        activeTaskLimit: 3
      }, 429);
    }

    try {
      if (attachmentContext) {
        await env.DB.prepare(
          "INSERT INTO agent_task_context (task_id, user_id, attachment_context, created_at) VALUES (?, ?, ?, ?)"
        ).bind(taskId, user.id, attachmentContext, now).run();
      }
      await env.TASK_WORKFLOW.create({ id: taskId, params: { taskId, userId: user.id } });
      return json({ ok: true, taskId, status: "queued", title }, 202);
    } catch (error) {
      const message = error instanceof Error ? error.message : "workflow_start_failed";
      try {
        await env.DB.prepare("DELETE FROM agent_task_context WHERE task_id = ? AND user_id = ?").bind(taskId, user.id).run();
      } catch { console.warn("Could not clean task attachment context after workflow start failure", { taskId }); }
      await updateTask(env, taskId, user.id, "failed");
      console.error("Could not start task workflow", { taskId, reason: message.slice(0, 160) });
      return json({ error: "task_workflow_start_failed", taskId }, 503);
    }
  }

  const cancelMatch = /^\/v1\/tasks\/([a-f0-9-]+)\/cancel$/.exec(pathname);
  if (cancelMatch && request.method === "POST") {
    const task = await env.DB.prepare(
      "SELECT id, status, cancel_state, result FROM agent_tasks WHERE id = ? AND user_id = ?"
    ).bind(cancelMatch[1], user.id).first<{ id: string; status: string; cancel_state: string; result: string | null }>();
    if (!task) return json({ error: "Task not found" }, 404);
    const effectiveStatus = task.cancel_state === "cancelled" ? "cancelled" : task.cancel_state === "requested" ? "cancelling" : task.status;
    if (effectiveStatus === "cancelled") return json({ ok: true, status: "cancelled", alreadyCancelled: true });
    if (effectiveStatus === "completed" || effectiveStatus === "failed") {
      return json({ error: "task_already_finished", status: effectiveStatus }, 409);
    }
    if (!canRequestTaskCancellation(effectiveStatus) && effectiveStatus !== "cancelling") {
      return json({ error: "task_cannot_be_cancelled", status: task.status }, 409);
    }
    if (!env.TASK_WORKFLOW) return json({ error: "Durable task execution is not configured" }, 503);

    const now = new Date().toISOString();
    if (task.cancel_state !== "requested") {
      const requested = await env.DB.prepare(
        "UPDATE agent_tasks SET cancel_state = 'requested', cancel_requested_at = ?, cancel_reason = 'user_requested', updated_at = ? " +
        "WHERE id = ? AND user_id = ? AND status IN ('queued','planning','running') AND cancel_state = 'none'"
      ).bind(now, now, task.id, user.id).run();
      if ((requested.meta?.changes ?? 0) !== 1) {
        const current = await env.DB.prepare("SELECT status, cancel_state FROM agent_tasks WHERE id = ? AND user_id = ?")
          .bind(task.id, user.id).first<{ status: string; cancel_state: string }>();
        if (!current || current.cancel_state !== "requested") {
          return json({ error: "task_state_changed", status: current?.status || "unknown" }, 409);
        }
      }
    }

    try {
      const instance = await env.TASK_WORKFLOW.get(task.id);
      const workflowState = await instance.status();
      if (workflowState.status === "complete" || workflowState.status === "errored") {
        const latest = await env.DB.prepare("SELECT result FROM agent_tasks WHERE id = ? AND user_id = ?")
          .bind(task.id, user.id).first<{ result: string | null }>();
        const finalStatus = await reconcileCancellationTooLate(env, task.id, user.id, workflowState.status, latest?.result ?? task.result, now);
        return json({ error: "task_already_finished", status: finalStatus }, 409);
      }
      if (workflowState.status === "terminated") {
        await finalizeTaskCancellation(env, task.id, user.id, now);
        return json({ ok: true, status: "cancelled" });
      }
      if (["queued", "running", "paused", "waiting", "waitingForPause", "rollingBack"].includes(workflowState.status)) {
        await instance.terminate();
        await finalizeTaskCancellation(env, task.id, user.id, new Date().toISOString());
        return json({ ok: true, status: "cancelled" });
      }
      return json({ ok: true, status: "cancelling", message: "Cancellation is queued and will be completed by the workflow or operations monitor." }, 202);
    } catch (error) {
      // Keep the cancellation marker. The workflow checks it before each stage,
      // and the scheduled monitor retries termination if the binding is transiently unavailable.
      console.warn("Task cancellation requested but not yet confirmed", {
        taskId: task.id,
        reason: error instanceof Error ? error.message.slice(0, 120) : "workflow_cancel_unavailable"
      });
      return json({ ok: true, status: "cancelling", cancellationRequested: true }, 202);
    }
  }

  const retryMatch = /^\/v1\/tasks\/([a-f0-9-]+)\/retry$/.exec(pathname);
  if (retryMatch && request.method === "POST") {
    const source = await env.DB.prepare(
      "SELECT id, title, prompt, status FROM agent_tasks WHERE id = ? AND user_id = ?"
    ).bind(retryMatch[1], user.id).first<{ id: string; title: string; prompt: string; status: string }>();
    if (!source) return json({ error: "Task not found" }, 404);
    if (source.status !== "failed") return json({ error: "Only failed tasks can be retried" }, 409);
    if (source.prompt.includes("[Attached text files:")) {
      return json({
        error: "task_requires_reattachment",
        message: "This task used text attachments. Create a new task and attach those files again before retrying."
      }, 409);
    }
    const taskId = crypto.randomUUID();
    const now = new Date().toISOString();
    const title = ("Retry: " + source.title).slice(0, 120);
    const inserted = await env.DB.prepare(
      "INSERT OR IGNORE INTO agent_tasks (id, user_id, title, prompt, status, created_at, updated_at, retry_of_task_id) " +
      "SELECT ?, ?, ?, ?, 'queued', ?, ?, ? " +
      "WHERE (SELECT COUNT(*) FROM agent_tasks WHERE user_id = ? AND status IN ('queued','planning','running') AND cancel_state != 'cancelled') < 3 " +
      "AND NOT EXISTS (SELECT 1 FROM agent_tasks WHERE retry_of_task_id = ? AND status IN ('queued','planning','running') AND cancel_state != 'cancelled')"
    ).bind(taskId, user.id, title, source.prompt, now, now, source.id, user.id, source.id).run();
    if ((inserted.meta?.changes ?? 0) !== 1) {
      const active = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM agent_tasks WHERE user_id = ? AND status IN ('queued','planning','running') AND cancel_state != 'cancelled'"
      ).bind(user.id).first<{ count: number }>();
      if (Number(active?.count || 0) >= 3) {
        return json({ error: "active_task_limit_reached", activeTaskLimit: 3 }, 429);
      }
      return json({ error: "retry_already_running", message: "A retry for this task is already active." }, 409);
    }
    if (!env.TASK_WORKFLOW) {
      await updateTask(env, taskId, user.id, "failed");
      return json({ error: "Durable task execution is not configured" }, 503);
    }
    try {
      await env.TASK_WORKFLOW.create({ id: taskId, params: { taskId, userId: user.id } });
      return json({ ok: true, taskId, status: "queued", title, retryOfTaskId: source.id }, 202);
    } catch (error) {
      const message = error instanceof Error ? error.message : "workflow_start_failed";
      await updateTask(env, taskId, user.id, "failed");
      console.error("Could not start task retry workflow", { taskId, reason: message.slice(0, 160) });
      return json({ error: "task_workflow_start_failed", taskId }, 503);
    }
  }

  const feedbackMatch = /^\/v1\/tasks\/([a-f0-9-]+)\/feedback$/.exec(pathname);
  if (feedbackMatch && request.method === "POST") {
    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return json({ error: "Invalid JSON body" }, 400); }
    const rating = Number(body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return json({ error: "Rating must be an integer from 1 to 5" }, 400);
    const feedback = sanitizeLearningFeedback(body.feedback);
    const task = await env.DB.prepare(
      "SELECT id, status FROM agent_tasks WHERE id = ? AND user_id = ?"
    ).bind(feedbackMatch[1], user.id).first<{ id: string; status: string }>();
    if (!task) return json({ error: "Task not found" }, 404);
    if (task.status !== "completed" && task.status !== "failed") {
      return json({ error: "Task feedback is available after the task completes or fails" }, 409);
    }
    const now = new Date().toISOString();
    const lesson = buildTaskFeedbackLesson(rating, feedback);
    const stepRows = await env.DB.prepare(
      "SELECT DISTINCT agent_id FROM agent_task_steps WHERE task_id = ? AND user_id = ?"
    ).bind(task.id, user.id).all<{ agent_id: string }>();
    const agentIds = [...new Set((stepRows.results || []).map((row) => row.agent_id).filter(Boolean))];
    const scopes: Array<{ type: "user" | "agent" | "group"; id: string }> = [{ type: "user", id: "*" }];
    if (agentIds.length === 1) {
      scopes.push({ type: "agent", id: agentIds[0] });
    } else {
      const groupIds = [...new Set(agentIds.map((id) => getAgent(id)?.group).filter((group): group is string => Boolean(group)))];
      for (const groupId of groupIds) scopes.push({ type: "group", id: groupId });
    }
    const statements = [
      env.DB.prepare(
        "INSERT INTO agent_task_feedback (id, task_id, user_id, rating, feedback, created_at) VALUES (?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(task_id, user_id) DO UPDATE SET rating = excluded.rating, feedback = excluded.feedback, created_at = excluded.created_at"
      ).bind(crypto.randomUUID(), task.id, user.id, rating, feedback, now)
    ];
    for (const scope of scopes) {
      const scopeLesson = scope.type === "user"
        ? lesson.lesson
        : lesson.lesson + " This is an overall task outcome signal for the " + scope.type + " scope, not proof that one contributor caused the rating.";
      statements.push(env.DB.prepare(
        "INSERT INTO agent_lessons (id, user_id, source_task_id, lesson, sentiment, created_at, scope_type, scope_id, tags, confidence, last_used_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL) " +
        "ON CONFLICT(user_id, source_task_id, scope_type, scope_id) DO UPDATE SET lesson = excluded.lesson, sentiment = excluded.sentiment, created_at = excluded.created_at, tags = excluded.tags, confidence = excluded.confidence, last_used_at = NULL"
      ).bind(crypto.randomUUID(), user.id, task.id, scopeLesson.slice(0, 2400), lesson.sentiment, now, scope.type, scope.id, lesson.tags, lesson.confidence));
    }
    await env.DB.batch(statements);
    return json({ ok: true, saved: true, lessonStored: true, sentiment: lesson.sentiment, scopesLearned: scopes.length });
  }

  const taskMatch = /^\/v1\/tasks\/([a-f0-9-]+)$/.exec(pathname);
  if (taskMatch && request.method === "GET") {
    const task = await env.DB.prepare(
      "SELECT id, title, prompt, CASE WHEN cancel_state = 'cancelled' THEN 'cancelled' WHEN cancel_state = 'requested' THEN 'cancelling' ELSE status END AS status, retry_of_task_id, plan_json, result, review_json, created_at, updated_at, recovery_attempt_count, recovery_state, recovery_last_at, recovery_last_error, cancel_state, cancel_requested_at, cancelled_at, cancel_reason FROM agent_tasks WHERE id = ? AND user_id = ?"
    ).bind(taskMatch[1], user.id).first<TaskRow>();
    if (!task) return json({ error: "Task not found" }, 404);
    const steps = await env.DB.prepare(
      "SELECT sequence_no, parallel_group AS parallelGroup, agent_id, objective, status, result, error, attempt_count AS attemptCount, created_at, updated_at, depends_on_json AS dependsOnJson FROM agent_task_steps WHERE task_id = ? AND user_id = ? ORDER BY sequence_no"
    ).bind(task.id, user.id).all<TaskStepProgressRow>();
    const effectiveTaskStatus = task.cancel_state === "cancelled" ? "cancelled" : task.cancel_state === "requested" ? "cancelling" : task.status;
    const stepRows = (steps.results || []).map((step) => {
      let dependsOn: number[] = [];
      try {
        const parsed = JSON.parse(step.dependsOnJson || "[]");
        if (Array.isArray(parsed)) dependsOn = parsed.filter((value): value is number => Number.isInteger(value) && value > 0);
      } catch { /* Legacy step rows have no dependency metadata. */ }
      const effectiveStepStatus = effectiveTaskStatus === "cancelled" && (step.status === "pending" || step.status === "running") ? "cancelled" : step.status;
      return { ...step, status: effectiveStepStatus, dependsOn };
    });
    const progress = {
      total: stepRows.length,
      completed: stepRows.filter((step) => step.status === "completed").length,
      running: stepRows.filter((step) => step.status === "running").length,
      failed: stepRows.filter((step) => step.status === "failed").length,
      pending: stepRows.filter((step) => step.status === "pending").length,
      cancelled: stepRows.filter((step) => step.status === "cancelled").length,
      retryAttempts: stepRows.reduce((sum, step) => sum + Math.max(0, step.attemptCount - 1), 0)
    };
    return json({ task, progress, steps: stepRows });
  }

  if (pathname === "/v1/tasks" && request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT t.id, t.title, CASE WHEN t.cancel_state = 'cancelled' THEN 'cancelled' WHEN t.cancel_state = 'requested' THEN 'cancelling' ELSE t.status END AS status, t.retry_of_task_id, t.created_at, t.updated_at, t.recovery_attempt_count, t.recovery_state, t.recovery_last_at, t.recovery_last_error, t.cancel_state, t.cancel_requested_at, t.cancelled_at, t.cancel_reason, (SELECT COUNT(*) FROM agent_task_steps s WHERE s.task_id = t.id AND s.user_id = t.user_id) AS total_steps, (SELECT COUNT(*) FROM agent_task_steps s WHERE s.task_id = t.id AND s.user_id = t.user_id AND s.status = 'completed') AS completed_steps, (SELECT COUNT(*) FROM agent_task_steps s WHERE s.task_id = t.id AND s.user_id = t.user_id AND s.status = 'running') AS running_steps, (SELECT COUNT(*) FROM agent_task_steps s WHERE s.task_id = t.id AND s.user_id = t.user_id AND s.status = 'failed') AS failed_steps, (CASE WHEN t.cancel_state = 'cancelled' THEN (SELECT COUNT(*) FROM agent_task_steps s WHERE s.task_id = t.id AND s.user_id = t.user_id AND s.status IN ('pending','running')) ELSE 0 END) AS cancelled_steps FROM agent_tasks t WHERE t.user_id = ? ORDER BY t.created_at DESC LIMIT 50"
    ).bind(user.id).all();
    const active = await env.DB.prepare(
      "SELECT COUNT(*) AS active_count FROM agent_tasks WHERE user_id = ? AND status IN ('queued','planning','running') AND cancel_state != 'cancelled'"
    ).bind(user.id).first<{ active_count: number }>();
    return json({
      tasks: rows.results || [],
      activeTaskCount: Number(active?.active_count || 0),
      activeTaskLimit: 3
    });
  }
  return json({ error: "Method not allowed" }, 405);
}
