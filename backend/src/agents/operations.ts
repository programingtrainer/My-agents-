import type { Env } from "../index";
import { requireUser } from "../auth/routes";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

type StaleTask = { id: string; user_id: string; status: string; updated_at: string; result: string | null };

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
    "This is an automated operational snapshot. A stalled task is flagged for review;",
    "the monitor does not terminate a running workflow."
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
      "UPDATE agent_action_approvals SET status = CASE WHEN provider IN ('discord','telegram') THEN 'unknown' ELSE 'failed' END, " +
      "result_json = CASE WHEN provider = 'discord' THEN ? WHEN provider = 'telegram' THEN ? ELSE ? END, updated_at = ? " +
      "WHERE status = 'executing' AND updated_at < ?"
    ).bind(
      JSON.stringify({ error: "discord_send_outcome_unknown" }),
      JSON.stringify({ error: "telegram_send_outcome_unknown" }),
      JSON.stringify({ error: "execution_lease_expired" }),
      nowIso,
      approvalLeaseCutoff
    ),
    env.DB.prepare(
      "DELETE FROM agent_action_approvals WHERE status IN ('executed','rejected','failed','expired','unknown') AND updated_at < ?"
    ).bind(approvalRetentionCutoff)
  ]);

  // Detect long-running tasks without changing their state or interrupting a live Workflow.
  const stale = await env.DB.prepare(
    "SELECT id, user_id, status, updated_at, result FROM agent_tasks " +
    "WHERE status IN ('queued','planning','running') AND updated_at < ? ORDER BY updated_at LIMIT 100"
  ).bind(staleCutoff).all<StaleTask>();

  for (const task of stale.results || []) {
    const ageMinutes = Math.max(0, Math.floor((scheduledAt - new Date(task.updated_at).getTime()) / 60000));
    const eventId = "stalled-" + task.id + "-" + task.updated_at;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO agent_operations_events (id, user_id, task_id, event_type, details_json, created_at) VALUES (?, ?, ?, 'task_stalled', ?, ?)"
    ).bind(eventId, task.user_id, task.id, JSON.stringify({
      status: task.status,
      ageMinutes,
      note: "Task has not reported progress for more than 45 minutes. Durable Workflow status is being checked before changing task state."
    }), nowIso).run();

    // Reconcile only terminal Workflow states. Never restart a running, queued,
    // paused, waiting, or unknown instance from the monitor: doing so could
    // duplicate provider/model calls or consume another concurrency slot.
    if (!env.TASK_WORKFLOW) continue;
    try {
      const instance = await env.TASK_WORKFLOW.get(task.id);
      const workflowState = await instance.status();
      const workflowStatus = workflowState.status;
      if (!["errored", "terminated", "complete"].includes(workflowStatus)) continue;

      const nextStatus = workflowStatus === "complete" && task.result ? "completed" : "failed";
      const reason = workflowStatus === "complete"
        ? (task.result ? "workflow_completed_reconciled" : "workflow_completed_without_result")
        : "workflow_" + workflowStatus;
      const updated = await env.DB.prepare(
        "UPDATE agent_tasks SET status = ?, updated_at = ? " +
        "WHERE id = ? AND user_id = ? AND status IN ('queued','planning','running')"
      ).bind(nextStatus, nowIso, task.id, task.user_id).run();
      if ((updated.meta?.changes ?? 0) !== 1) continue;

      if (nextStatus === "failed") {
        await env.DB.prepare(
          "UPDATE agent_task_steps SET status = 'failed', error = ?, updated_at = ? " +
          "WHERE task_id = ? AND user_id = ? AND status IN ('queued','running')"
        ).bind(reason, nowIso, task.id, task.user_id).run();
      }
      await env.DB.prepare("DELETE FROM agent_task_context WHERE task_id = ? AND user_id = ?")
        .bind(task.id, task.user_id).run();
      await env.DB.prepare(
        "INSERT OR IGNORE INTO agent_operations_events (id, user_id, task_id, event_type, details_json, created_at) VALUES (?, ?, ?, 'task_reconciled', ?, ?)"
      ).bind(
        "reconciled-" + task.id + "-" + task.updated_at + "-" + workflowStatus,
        task.user_id,
        task.id,
        JSON.stringify({
          previousStatus: task.status,
          workflowStatus,
          taskStatus: nextStatus,
          reason
        }),
        nowIso
      ).run();
    } catch (error) {
      // A missing/temporarily unavailable Workflow is not proof that the task
      // failed. Keep the task untouched and retain the stalled event.
      console.warn("Could not reconcile stale task Workflow", {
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
        "SUM(CASE WHEN status IN ('queued','planning','running') THEN 1 ELSE 0 END) AS active " +
        "FROM agent_tasks WHERE user_id = ? AND updated_at >= ? AND updated_at < ?"
      ).bind(row.user_id, periodStart, periodEnd).first<Record<string, number | null>>(),
      env.DB.prepare(
        "SELECT COUNT(*) AS count FROM agent_tasks WHERE user_id = ? AND status IN ('queued','planning','running')"
      ).bind(row.user_id).first<{ count: number }>(),
      env.DB.prepare(
        "SELECT COUNT(*) AS count FROM agent_tasks WHERE user_id = ? AND status IN ('queued','planning','running') AND updated_at < ?"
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
