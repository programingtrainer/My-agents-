import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { getAgent } from "./registry";
import { isTransientWorkflowFailure, recoveryErrorCode } from "./task-recovery-policy";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

type StaleTask = {
  id: string; user_id: string; status: string; updated_at: string; result: string | null;
  plan_json: string | null; recovery_attempt_count: number; recovery_state: string;
};

type RecoveryPoint = { stepName: string; taskStatus: "planning" | "running" } | { blocked: string };

const MAX_AUTOMATIC_RECOVERIES = 2;
const RECOVERY_COOLDOWN_MS = 10 * 60 * 1000;
const RECOVERY_LEASE_MS = 5 * 60 * 1000;

async function chooseRecoveryPoint(env: Env, task: StaleTask): Promise<RecoveryPoint> {
  if (!task.plan_json) return { stepName: "load-task", taskStatus: "planning" };

  let plan: { steps?: Array<{ agentId?: string }> };
  try {
    plan = JSON.parse(task.plan_json) as { steps?: Array<{ agentId?: string }> };
  } catch {
    return { blocked: "stored_plan_invalid" };
  }
  if (!Array.isArray(plan.steps) || plan.steps.length < 1 || plan.steps.length > 3) {
    return { blocked: "stored_plan_invalid" };
  }

  const rows = await env.DB!.prepare(
    "SELECT sequence_no, agent_id, status, result FROM agent_task_steps WHERE task_id = ? AND user_id = ? ORDER BY sequence_no"
  ).bind(task.id, task.user_id).all<{
    sequence_no: number; agent_id: string; status: string; result: string | null;
  }>();
  const bySequence = new Map((rows.results || []).map((row) => [row.sequence_no, row]));
  if (bySequence.size === 0) return { stepName: "plan-task", taskStatus: "planning" };

  for (let index = 0; index < plan.steps.length; index++) {
    const sequence = index + 1;
    const row = bySequence.get(sequence);
    if (row?.status === "completed" && typeof row.result === "string") continue;

    const agentId = typeof plan.steps[index]?.agentId === "string"
      ? plan.steps[index].agentId as string
      : row?.agent_id || "";
    const agent = getAgent(agentId);
    const approvalTools = ["github_propose_changes", "discord_propose_message", "telegram_propose_message", "slack_propose_message"];
    if (agent?.allowedTools.some((tool) => approvalTools.includes(tool))) {
      return { blocked: "approval_capable_agent_requires_manual_retry" };
    }
    return { stepName: "specialist-" + sequence, taskStatus: "running" };
  }

  // Restart from the last specialist step: it is guaranteed to exist in the
  // Workflow history, and its D1 completion guard avoids repeating model calls.
  return { stepName: "specialist-" + plan.steps.length, taskStatus: "running" };
}

async function recordRecoveryEvent(
  env: Env,
  task: StaleTask,
  eventType: string,
  details: Record<string, unknown>,
  at: string
): Promise<void> {
  await env.DB?.prepare(
    "INSERT OR IGNORE INTO agent_operations_events (id, user_id, task_id, event_type, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(
    eventType + "-" + task.id + "-" + at,
    task.user_id,
    task.id,
    eventType,
    JSON.stringify(details),
    at
  ).run();
}

async function recoverErroredTask(
  env: Env,
  task: StaleTask,
  instance: WorkflowInstance,
  workflowError: { name?: string; message?: string } | undefined,
  nowIso: string,
  recoveryLeaseCutoff: string
): Promise<boolean> {
  if (!env.TASK_WORKFLOW) return false;

  if (!isTransientWorkflowFailure(workflowError)) {
    const code = recoveryErrorCode(workflowError);
    await env.DB!.prepare(
      "UPDATE agent_tasks SET status = 'failed', recovery_state = 'blocked', recovery_last_error = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('queued','planning','running','failed') AND cancel_state = 'none'"
    ).bind(code, nowIso, task.id, task.user_id).run();
    await recordRecoveryEvent(env, task, "task_recovery_blocked", { reason: code }, nowIso);
    return false;
  }

  if (task.recovery_attempt_count >= MAX_AUTOMATIC_RECOVERIES) {
    await env.DB!.prepare(
      "UPDATE agent_tasks SET status = 'failed', recovery_state = 'exhausted', recovery_last_error = 'automatic_recovery_limit_reached', updated_at = ? WHERE id = ? AND user_id = ?"
    ).bind(nowIso, task.id, task.user_id).run();
    await recordRecoveryEvent(env, task, "task_recovery_exhausted", {
      attempts: task.recovery_attempt_count
    }, nowIso);
    return false;
  }

  const point = await chooseRecoveryPoint(env, task);
  if ("blocked" in point) {
    await env.DB!.prepare(
      "UPDATE agent_tasks SET status = 'failed', recovery_state = 'blocked', recovery_last_error = ?, updated_at = ? WHERE id = ? AND user_id = ?"
    ).bind(point.blocked, nowIso, task.id, task.user_id).run();
    await recordRecoveryEvent(env, task, "task_recovery_blocked", { reason: point.blocked }, nowIso);
    return false;
  }

  const claimed = await env.DB!.prepare(
    "UPDATE agent_tasks SET status = ?, recovery_state = 'recovering', recovery_attempt_count = recovery_attempt_count + 1, recovery_last_at = ?, recovery_last_error = NULL, updated_at = ? " +
    "WHERE id = ? AND user_id = ? AND status IN ('queued','planning','running','failed') AND cancel_state = 'none' " +
    "AND recovery_attempt_count < ? AND (recovery_state IN ('idle','restarted') OR (recovery_state = 'recovering' AND recovery_last_at < ?)) AND updated_at = ?"
  ).bind(
    point.taskStatus,
    nowIso,
    nowIso,
    task.id,
    task.user_id,
    MAX_AUTOMATIC_RECOVERIES,
    recoveryLeaseCutoff,
    task.updated_at
  ).run();
  if ((claimed.meta?.changes ?? 0) !== 1) return false;

  const attempt = task.recovery_attempt_count + 1;
  await recordRecoveryEvent(env, task, "task_recovery_started", {
    attempt,
    maxAttempts: MAX_AUTOMATIC_RECOVERIES,
    restartFrom: point.stepName
  }, nowIso);

  try {
    if (point.stepName === "load-task") {
      // Before a persisted plan exists, no specialist has run. Restarting from
      // the beginning is safe and reconstructs all deterministic setup steps.
      await instance.restart();
    } else {
      await instance.restart({ from: { name: point.stepName } });
    }
    await env.DB!.prepare(
      "UPDATE agent_tasks SET recovery_state = 'restarted', recovery_last_error = NULL WHERE id = ? AND user_id = ? AND recovery_state = 'recovering' AND cancel_state = 'none'"
    ).bind(task.id, task.user_id).run();
    await recordRecoveryEvent(env, task, "task_recovery_restarted", {
      attempt,
      restartFrom: point.stepName
    }, new Date().toISOString());
    return true;
  } catch (error) {
    const code = recoveryErrorCode({
      name: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : "workflow_restart_failed"
    });
    const nextState = attempt >= MAX_AUTOMATIC_RECOVERIES ? "exhausted" : "idle";
    await env.DB!.prepare(
      "UPDATE agent_tasks SET status = 'failed', recovery_state = ?, recovery_last_error = ?, updated_at = ? WHERE id = ? AND user_id = ? AND recovery_state = 'recovering' AND cancel_state = 'none'"
    ).bind(nextState, code, new Date().toISOString(), task.id, task.user_id).run();
    await recordRecoveryEvent(env, task, "task_recovery_failed", {
      attempt,
      reason: code,
      nextState
    }, new Date().toISOString());
    console.warn("Could not restart failed task Workflow", {
      taskId: task.id,
      attempt,
      reason: code
    });
    return false;
  }
}

function pdfEscape(value: string): string {
  return value.replace(/[^\x20-\x7E]/g, "?").replace(/[\\()]/g, "\\$&");
}

function buildHourlyPdfBase64(report: {
  periodStart: string; periodEnd: string; generatedAt: string;
  tasksUpdated: number; completed: number; failed: number;
  activeAtGeneration: number; stalledAtGeneration: number;
}): string {
  const lines = [
    "MY AGENTS - HOURLY OPERATIONS REPORT",
    "Period: " + report.periodStart + " to " + report.periodEnd,
    "Generated: " + report.generatedAt,
    "",
    "TASK ACTIVITY",
    "Tasks updated: " + report.tasksUpdated,
    "Completed: " + report.completed,
    "Failed: " + report.failed,
    "Active at generation: " + report.activeAtGeneration,
    "Stalled for over 45 minutes: " + report.stalledAtGeneration,
    "",
    "This is an automated operational snapshot. Stalled tasks are inspected;",
    "eligible transient failures may be restarted from a persisted safe checkpoint."
  ];
  const commands = ["BT", "/F1 16 Tf", "50 790 Td", "(" + pdfEscape(lines[0]) + ") Tj", "/F1 10 Tf"];
  for (const line of lines.slice(1)) {
    commands.push("0 -22 Td");
    commands.push("(" + pdfEscape(line) + ") Tj");
  }
  commands.push("ET");
  const stream = commands.join("\n") + "\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream"
  ];
  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(document.length);
    document += (index + 1) + " 0 obj\n" + objects[index] + "\nendobj\n";
  }
  const xrefOffset = document.length;
  document += "xref\n0 " + (objects.length + 1) + "\n";
  document += "0000000000 65535 f \n";
  for (const offset of offsets.slice(1)) {
    document += String(offset).padStart(10, "0") + " 00000 n \n";
  }
  document += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\n";
  document += "startxref\n" + xrefOffset + "\n%%EOF";
  return btoa(document);
}

async function finalizePendingCancellation(
  env: Env,
  task: { id: string; user_id: string; status: string; updated_at: string; result: string | null; plan_json: string | null; recovery_attempt_count: number; recovery_state: string },
  nowIso: string
): Promise<void> {
  if (task.status === "completed" || task.status === "failed") {
    await env.DB?.prepare(
      "UPDATE agent_tasks SET cancel_state = 'none', cancel_requested_at = NULL, cancel_reason = 'workflow_finished_before_termination', updated_at = ? WHERE id = ? AND user_id = ? AND cancel_state = 'requested'"
    ).bind(nowIso, task.id, task.user_id).run();
    return;
  }
  const updated = await env.DB!.prepare(
    "UPDATE agent_tasks SET cancel_state = 'cancelled', cancelled_at = COALESCE(cancelled_at, ?), cancel_reason = COALESCE(cancel_reason, 'user_requested'), updated_at = ? " +
    "WHERE id = ? AND user_id = ? AND status IN ('queued','planning','running') AND cancel_state = 'requested'"
  ).bind(nowIso, nowIso, task.id, task.user_id).run();
  if ((updated.meta?.changes ?? 0) !== 1) return;
  await env.DB!.prepare("DELETE FROM agent_task_context WHERE task_id = ? AND user_id = ?")
    .bind(task.id, task.user_id).run();
  await recordRecoveryEvent(env, task, "task_cancelled", { reason: "user_requested" }, nowIso);
}

async function reconcileCancellationRace(
  env: Env,
  task: { id: string; user_id: string; status: string; updated_at: string; result: string | null; plan_json: string | null; recovery_attempt_count: number; recovery_state: string },
  workflowStatus: "complete" | "errored",
  nowIso: string
): Promise<void> {
  const status = workflowStatus === "complete" && task.result ? "completed" : "failed";
  await env.DB?.prepare(
    "UPDATE agent_tasks SET status = ?, cancel_state = 'none', cancel_requested_at = NULL, cancel_reason = ?, updated_at = ? WHERE id = ? AND user_id = ? AND cancel_state = 'requested'"
  ).bind(status, "workflow_" + workflowStatus + "_before_termination", nowIso, task.id, task.user_id).run();
  if (status === "failed") {
    await env.DB?.prepare(
      "UPDATE agent_task_steps SET status = 'failed', error = 'workflow_ended_before_cancellation', updated_at = ? " +
      "WHERE task_id = ? AND user_id = ? AND status IN ('pending','running')"
    ).bind(nowIso, task.id, task.user_id).run();
  }
  await env.DB?.prepare("DELETE FROM agent_task_context WHERE task_id = ? AND user_id = ?")
    .bind(task.id, task.user_id).run();
  await recordRecoveryEvent(env, task, "task_cancellation_too_late", {
    workflowStatus,
    taskStatus: status
  }, nowIso);
}

export async function runScheduledOperations(env: Env, scheduledAt: number, makeHourlyReport: boolean): Promise<void> {
  if (!env.DB) throw new Error("operations_database_unavailable");
  const now = new Date(scheduledAt);
  const nowIso = now.toISOString();
  const staleCutoff = new Date(scheduledAt - 45 * 60 * 1000).toISOString();
  // Attachment context is temporary execution data, never task history. Keep a
  // 24-hour safety TTL in case a Workflow cannot reach its terminal cleanup step.
  const attachmentContextCutoff = new Date(scheduledAt - 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare("DELETE FROM agent_task_context WHERE created_at < ?")
    .bind(attachmentContextCutoff).run();

  // Approval execution is idempotent per proposal branch. If a Worker dies
  // mid-request, release the stale execution lease so the user can retry.
  const approvalLeaseCutoff = new Date(scheduledAt - 5 * 60 * 1000).toISOString();
  const approvalRetentionCutoff = new Date(scheduledAt - 90 * 86400000).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'expired', updated_at = ? WHERE status = 'pending' AND expires_at <= ?"
    ).bind(nowIso, nowIso),
    env.DB.prepare(
      "UPDATE agent_action_approvals SET status = CASE WHEN provider IN ('discord','telegram','slack') THEN 'unknown' ELSE 'failed' END, " +
      "result_json = CASE WHEN provider = 'discord' THEN ? WHEN provider = 'telegram' THEN ? WHEN provider = 'slack' THEN ? ELSE ? END, updated_at = ? " +
      "WHERE status = 'executing' AND updated_at < ?"
    ).bind(
      JSON.stringify({ error: "discord_send_outcome_unknown" }),
      JSON.stringify({ error: "telegram_send_outcome_unknown" }),
      JSON.stringify({ error: "slack_send_outcome_unknown" }),
      JSON.stringify({ error: "execution_lease_expired" }),
      nowIso,
      approvalLeaseCutoff
    ),
    env.DB.prepare(
      "DELETE FROM agent_action_approvals WHERE status IN ('executed','rejected','failed','expired','unknown') AND updated_at < ?"
    ).bind(approvalRetentionCutoff)
  ]);

  const pendingCancellations = await env.DB.prepare(
    "SELECT id, user_id, status, updated_at, result, plan_json, recovery_attempt_count, recovery_state, cancel_requested_at FROM agent_tasks " +
    "WHERE cancel_state = 'requested' AND cancel_requested_at IS NOT NULL ORDER BY cancel_requested_at LIMIT 100"
  ).all<StaleTask & { cancel_requested_at: string }>();

  for (const task of pendingCancellations.results || []) {
    if (!env.TASK_WORKFLOW) continue;
    try {
      const instance = await env.TASK_WORKFLOW.get(task.id);
      const workflowState = await instance.status();
      if (workflowState.status === "complete" || workflowState.status === "errored") {
        await reconcileCancellationRace(env, task, workflowState.status, nowIso);
        continue;
      }
      if (workflowState.status === "terminated") {
        await finalizePendingCancellation(env, task, nowIso);
        continue;
      }
      if (["queued", "running", "paused", "waiting", "waitingForPause", "rollingBack"].includes(workflowState.status)) {
        await instance.terminate();
        await finalizePendingCancellation(env, task, new Date().toISOString());
      }
    } catch (error) {
      // If the Workflow instance is not yet available or terminate() is transiently
      // unavailable, keep the marker briefly. The Workflow checks it before every
      // phase; after two minutes the monitor finalizes the cancelled state.
      const requestedAt = Date.parse(task.cancel_requested_at);
      if (Number.isFinite(requestedAt) && scheduledAt - requestedAt >= 2 * 60 * 1000) {
        await finalizePendingCancellation(env, task, nowIso);
      }
      console.warn("Could not finish pending task cancellation", {
        taskId: task.id,
        reason: error instanceof Error ? error.message.slice(0, 120) : "workflow_cancel_unavailable"
      });
    }
  }

  // Reconcile long-running tasks and safely restart only errored Workflow instances.
  const recoveryCutoff = new Date(scheduledAt - RECOVERY_COOLDOWN_MS).toISOString();
  const recoveryLeaseCutoff = new Date(scheduledAt - RECOVERY_LEASE_MS).toISOString();
  const stale = await env.DB.prepare(
    "SELECT id, user_id, status, updated_at, result, plan_json, recovery_attempt_count, recovery_state FROM agent_tasks " +
    "WHERE cancel_state = 'none' AND ((status IN ('queued','planning','running') AND updated_at < ?) " +
    "OR (status = 'failed' AND updated_at < ? AND recovery_attempt_count < ? AND recovery_state IN ('idle','restarted','recovering'))) " +
    "ORDER BY updated_at LIMIT 100"
  ).bind(staleCutoff, recoveryCutoff, MAX_AUTOMATIC_RECOVERIES).all<StaleTask>();

  for (const task of stale.results || []) {
    const ageMinutes = Math.max(0, Math.floor((scheduledAt - new Date(task.updated_at).getTime()) / 60000));
    const eventId = "stalled-" + task.id + "-" + task.updated_at;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO agent_operations_events (id, user_id, task_id, event_type, details_json, created_at) VALUES (?, ?, ?, 'task_stalled', ?, ?)"
    ).bind(eventId, task.user_id, task.id, JSON.stringify({
      status: task.status,
      ageMinutes,
      note: "Task has not reported progress. Durable Workflow status is checked before recovery or reconciliation."
    }), nowIso).run();

    if (!env.TASK_WORKFLOW) continue;
    try {
      const instance = await env.TASK_WORKFLOW.get(task.id);
      const workflowState = await instance.status();
      const workflowStatus = workflowState.status;

      if (workflowStatus === "errored") {
        await recoverErroredTask(
          env,
          task,
          instance,
          workflowState.error,
          nowIso,
          recoveryLeaseCutoff
        );
        continue;
      }

      if (["queued", "running", "paused", "waiting", "waitingForPause", "rollingBack"].includes(workflowStatus)) {
        // If a previous monitor invocation claimed recovery but died after the
        // restart was accepted, restore the app row to the actual live state.
        if (task.status === "failed" || task.recovery_state === "recovering") {
          await env.DB.prepare(
            "UPDATE agent_tasks SET status = 'running', recovery_state = 'restarted', recovery_last_error = NULL, updated_at = ? " +
            "WHERE id = ? AND user_id = ? AND status IN ('failed','planning','running','queued')"
          ).bind(nowIso, task.id, task.user_id).run();
        }
        continue;
      }

      if (!["terminated", "complete"].includes(workflowStatus)) continue;

      const nextStatus = workflowStatus === "complete" && task.result ? "completed" : "failed";
      const reason = workflowStatus === "complete"
        ? (task.result ? "workflow_completed_reconciled" : "workflow_completed_without_result")
        : "workflow_terminated";
      const updated = await env.DB.prepare(
        "UPDATE agent_tasks SET status = ?, recovery_state = CASE WHEN ? = 'completed' THEN 'reconciled' ELSE 'blocked' END, recovery_last_error = ?, updated_at = ? " +
        "WHERE id = ? AND user_id = ? AND status IN ('queued','planning','running','failed') AND cancel_state = 'none'"
      ).bind(nextStatus, nextStatus, nextStatus === "failed" ? reason : null, nowIso, task.id, task.user_id).run();
      if ((updated.meta?.changes ?? 0) !== 1) continue;

      if (nextStatus === "failed") {
        await env.DB.prepare(
          "UPDATE agent_task_steps SET status = 'failed', error = ?, updated_at = ? " +
          "WHERE task_id = ? AND user_id = ? AND status IN ('queued','running')"
        ).bind(reason, nowIso, task.id, task.user_id).run();
      }
      await env.DB.prepare("DELETE FROM agent_task_context WHERE task_id = ? AND user_id = ?")
        .bind(task.id, task.user_id).run();
      await recordRecoveryEvent(env, task, "task_reconciled", {
        previousStatus: task.status,
        workflowStatus,
        taskStatus: nextStatus,
        reason
      }, nowIso);
    } catch (error) {
      // A missing/temporarily unavailable Workflow is not proof that the task failed.
      console.warn("Could not inspect stale task Workflow", {
        taskId: task.id,
        reason: error instanceof Error ? error.message.slice(0, 120) : "workflow_status_unavailable"
      });
    }
  }

  // Keep operational history bounded; the API exposes the latest 24 hourly reports.
  const retentionCutoff = new Date(scheduledAt - 30 * 86400000).toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM agent_operations_reports WHERE created_at < ?").bind(retentionCutoff),
    env.DB.prepare("DELETE FROM agent_operations_events WHERE created_at < ?").bind(retentionCutoff)
  ]);

  if (!makeHourlyReport) return;

  // The hourly cron fires at the top of the hour, so report the hour that just ended.
  const currentHour = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), 0, 0, 0
  ));
  const periodEnd = currentHour.toISOString();
  const periodStart = new Date(currentHour.getTime() - 60 * 60 * 1000).toISOString();
  const users = await env.DB.prepare(
    "SELECT DISTINCT user_id FROM agent_tasks WHERE created_at >= ? OR updated_at >= ? LIMIT 1000"
  ).bind(new Date(scheduledAt - 30 * 86400000).toISOString(), new Date(scheduledAt - 30 * 86400000).toISOString()).all<{ user_id: string }>();

  for (const row of users.results || []) {
    const [period, active, staleCount] = await Promise.all([
      env.DB.prepare(
        "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed, " +
        "SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed, " +
        "SUM(CASE WHEN status IN ('queued','planning','running') AND cancel_state != 'cancelled' THEN 1 ELSE 0 END) AS active " +
        "FROM agent_tasks WHERE user_id = ? AND updated_at >= ? AND updated_at < ?"
      ).bind(row.user_id, periodStart, periodEnd).first<Record<string, number | null>>(),
      env.DB.prepare(
        "SELECT COUNT(*) AS count FROM agent_tasks WHERE user_id = ? AND status IN ('queued','planning','running') AND cancel_state != 'cancelled'"
      ).bind(row.user_id).first<{ count: number }>(),
      env.DB.prepare(
        "SELECT COUNT(*) AS count FROM agent_tasks WHERE user_id = ? AND status IN ('queued','planning','running') AND cancel_state = 'none' AND updated_at < ?"
      ).bind(row.user_id, staleCutoff).first<{ count: number }>()
    ]);
    const report = {
      periodStart,
      periodEnd,
      generatedAt: nowIso,
      tasksUpdated: Number(period?.total || 0),
      completed: Number(period?.completed || 0),
      failed: Number(period?.failed || 0),
      activeAtGeneration: Number(active?.count || 0),
      stalledAtGeneration: Number(staleCount?.count || 0),
      source: "scheduled_d1_snapshot"
    };
    const pdfBase64 = buildHourlyPdfBase64(report);
    await env.DB.prepare(
      "INSERT INTO agent_operations_reports (id, user_id, period_start, period_end, report_json, pdf_base64, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(user_id, period_start) DO UPDATE SET pdf_base64 = COALESCE(agent_operations_reports.pdf_base64, excluded.pdf_base64)"
    ).bind(
      "hourly-" + row.user_id + "-" + periodStart,
      row.user_id,
      periodStart,
      periodEnd,
      JSON.stringify(report),
      pdfBase64,
      nowIso
    ).run();
  }
}

export async function handleAgentOperations(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const downloadLatestPdf = pathname === "/v1/operations/reports/latest.pdf";
  if (pathname !== "/v1/operations/reports" && !downloadLatestPdf) return null;
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  if (!env.DB) return json({ error: "Operations storage is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  if (downloadLatestPdf) {
    const latest = await env.DB.prepare(
      "SELECT pdf_base64 FROM agent_operations_reports WHERE user_id = ? AND pdf_base64 IS NOT NULL ORDER BY period_start DESC LIMIT 1"
    ).bind(user.id).first<{ pdf_base64: string }>();
    if (!latest?.pdf_base64) return json({ error: "No scheduled PDF report is available yet" }, 404);
    const binary = atob(latest.pdf_base64);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new Response(bytes, {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": 'attachment; filename="my-agents-hourly-report.pdf"',
        "cache-control": "no-store",
        "x-content-type-options": "nosniff"
      }
    });
  }

  const [reports, events] = await Promise.all([
    env.DB.prepare(
      "SELECT id, period_start AS periodStart, period_end AS periodEnd, report_json AS reportJson, " +
      "CASE WHEN pdf_base64 IS NOT NULL THEN 1 ELSE 0 END AS pdfAvailable, created_at AS createdAt " +
      "FROM agent_operations_reports WHERE user_id = ? ORDER BY period_start DESC LIMIT 24"
    ).bind(user.id).all(),
    env.DB.prepare(
      "SELECT id, task_id AS taskId, event_type AS eventType, details_json AS detailsJson, created_at AS createdAt " +
      "FROM agent_operations_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
    ).bind(user.id).all()
  ]);

  return json({ reports: reports.results || [], events: events.results || [], monitoring: {
    staleTaskThresholdMinutes: 45,
    reportFrequency: "hourly",
    reportRetentionReturned: 24,
    eventRetentionReturned: 50
  }});
}
