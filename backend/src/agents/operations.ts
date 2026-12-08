import type { Env } from "../index";
import { requireUser } from "../auth/routes";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

type StaleTask = { id: string; user_id: string; status: string; updated_at: string };

export async function runScheduledOperations(env: Env, scheduledAt: number, makeHourlyReport: boolean): Promise<void> {
  if (!env.DB) throw new Error("operations_database_unavailable");
  const now = new Date(scheduledAt);
  const nowIso = now.toISOString();
  const staleCutoff = new Date(scheduledAt - 45 * 60 * 1000).toISOString();

  // Detect long-running tasks without changing their state or interrupting a live Workflow.
  const stale = await env.DB.prepare(
    "SELECT id, user_id, status, updated_at FROM agent_tasks " +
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
      note: "Task has not reported progress for more than 45 minutes. It was flagged for review; no running Workflow was terminated."
    }), nowIso).run();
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
    await env.DB.prepare(
      "INSERT OR IGNORE INTO agent_operations_reports (id, user_id, period_start, period_end, report_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).bind(
      "hourly-" + row.user_id + "-" + periodStart,
      row.user_id,
      periodStart,
      periodEnd,
      JSON.stringify(report),
      nowIso
    ).run();
  }
}

export async function handleAgentOperations(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (pathname !== "/v1/operations/reports") return null;
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
  if (!env.DB) return json({ error: "Operations storage is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  const [reports, events] = await Promise.all([
    env.DB.prepare(
      "SELECT id, period_start AS periodStart, period_end AS periodEnd, report_json AS reportJson, created_at AS createdAt " +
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
