import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { decryptProviderKey } from "../security/provider-keys";
import { commitApprovedGitHubFiles, validateFiles } from "./repositories";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
});

type ApprovalPayload = {
  commitMessage: string;
  files: Array<{ path: string; content: string }>;
};

export async function createGitHubApproval(
  env: Env,
  userId: string,
  agentId: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!env.DB) throw new Error("approval_storage_unavailable");
  const githubCredential = await env.DB.prepare(
    "SELECT 1 AS configured FROM user_integrations WHERE user_id = ? AND provider = 'github'"
  ).bind(userId).first<{ configured: number }>();
  if (!githubCredential) throw new Error("missing_github_key");
  const repository = typeof args.repo === "string" ? args.repo.trim() : "";
  const repoParts = repository.split("/");
  if (repoParts.length !== 2 || repoParts.some((part) =>
    !/^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9])?$/.test(part) || part === "." || part === ".."
  )) {
    throw new Error("invalid_github_repository");
  }
  const summary = typeof args.summary === "string" ? args.summary.replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
  const commitMessage = typeof args.commit_message === "string"
    ? args.commit_message.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()
    : "";
  if (!summary || summary.length > 240) throw new Error("invalid_approval_summary");
  if (!commitMessage || commitMessage.length > 180) throw new Error("invalid_approval_commit_message");

  let files: Array<{ path: string; content: string }>;
  try {
    files = validateFiles(args.files);
  } catch {
    throw new Error("invalid_approval_files");
  }
  if (files.length < 1 || files.length > 10) throw new Error("approval_requires_1_to_10_files");
  const totalBytes = files.reduce((total, file) => total + new TextEncoder().encode(file.content).byteLength, 0);
  if (totalBytes > 100_000) throw new Error("approval_files_exceed_100kb");

  const id = crypto.randomUUID();
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const payload: ApprovalPayload = { commitMessage, files };
  await env.DB.prepare(
    "INSERT INTO agent_action_approvals (id, user_id, agent_id, provider, action_type, repository, summary, payload_json, status, created_at, updated_at, expires_at) VALUES (?, ?, ?, 'github', 'commit_files', ?, ?, ?, 'pending', ?, ?, ?)"
  ).bind(id, userId, agentId, repository, summary, JSON.stringify(payload), createdAt, createdAt, expiresAt).run();

  return {
    approvalId: id,
    status: "pending_approval",
    provider: "github",
    repository,
    summary,
    fileCount: files.length,
    expiresAt,
    note: "No repository change has been made. The user must approve this proposal first."
  };
}

export async function handleGitHubApprovals(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  if (!pathname.startsWith("/v1/approvals")) return null;
  if (!env.DB) return json({ error: "Approval storage is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  if (pathname === "/v1/approvals" && request.method === "GET") {
    const now = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'expired', updated_at = ? WHERE user_id = ? AND status = 'pending' AND expires_at <= ?"
    ).bind(now, user.id, now).run();
    const rows = await env.DB.prepare(
      "SELECT id, agent_id, provider, action_type, repository, summary, payload_json, status, result_json, created_at, updated_at, expires_at, decided_at, completed_at FROM agent_action_approvals WHERE user_id = ? ORDER BY created_at DESC LIMIT 15"
    ).bind(user.id).all<{
      id: string; agent_id: string; provider: string; action_type: string; repository: string;
      summary: string; payload_json: string; status: string; result_json: string | null;
      created_at: string; updated_at: string; expires_at: string; decided_at: string | null; completed_at: string | null;
    }>();
    const approvals = (rows.results || []).map((row) => {
      let payload: ApprovalPayload = { commitMessage: "", files: [] };
      let result: Record<string, unknown> | null = null;
      try { payload = JSON.parse(row.payload_json) as ApprovalPayload; } catch { /* malformed old row */ }
      try { result = row.result_json ? JSON.parse(row.result_json) as Record<string, unknown> : null; } catch { /* malformed old row */ }
      return {
        id: row.id,
        agentId: row.agent_id,
        provider: row.provider,
        actionType: row.action_type,
        repository: row.repository,
        summary: row.summary,
        commitMessage: payload.commitMessage,
        files: Array.isArray(payload.files) ? payload.files.map((file) => ({
          path: String(file.path || ""),
          content: ["pending", "failed", "executing"].includes(row.status) ? String(file.content || "") : ""
        })) : [],
        status: row.status,
        result,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        expiresAt: row.expires_at,
        decidedAt: row.decided_at,
        completedAt: row.completed_at
      };
    });
    return json({ approvals });
  }

  const match = /^\/v1\/approvals\/([0-9a-f-]{36})\/decision$/.exec(pathname);
  if (request.method !== "POST" || !match) return json({ error: "Not found" }, 404);
  if (!env.USER_KEYS_ENCRYPTION_KEY) return json({ error: "Secure integration storage is not configured" }, 503);

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return json({ error: "Invalid JSON body" }, 400); }
  if (body.decision !== "approve" && body.decision !== "reject") {
    return json({ error: "Decision must be approve or reject" }, 400);
  }

  const approval = await env.DB.prepare(
    "SELECT id, agent_id, repository, summary, payload_json, status, expires_at, updated_at FROM agent_action_approvals WHERE id = ? AND user_id = ?"
  ).bind(match[1], user.id).first<{
    id: string; agent_id: string; repository: string; summary: string; payload_json: string;
    status: string; expires_at: string; updated_at: string;
  }>();
  if (!approval) return json({ error: "Approval request not found" }, 404);
  if (approval.status === "executed" || approval.status === "rejected" || approval.status === "expired") {
    return json({ error: "This approval request is already closed", status: approval.status }, 409);
  }
  const now = new Date().toISOString();
  if (["pending", "failed", "executing"].includes(approval.status) && approval.expires_at <= now) {
    await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'expired', updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('pending','failed','executing')"
    ).bind(now, approval.id, user.id).run();
    return json({ error: "Approval request expired", status: "expired" }, 410);
  }

  if (body.decision === "reject") {
    if (approval.status !== "pending") return json({ error: "Only pending requests can be rejected", status: approval.status }, 409);
    const rejected = await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'rejected', decided_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'pending'"
    ).bind(now, now, approval.id, user.id).run();
    if ((rejected.meta?.changes ?? 0) !== 1) return json({ error: "Approval request changed; refresh and try again" }, 409);
    return json({ ok: true, approvalId: approval.id, status: "rejected" });
  }

  const credential = await env.DB.prepare(
    "SELECT encrypted_key, iv FROM user_integrations WHERE user_id = ? AND provider = 'github'"
  ).bind(user.id).first<{ encrypted_key: string; iv: string }>();
  if (!credential) return json({ error: "missing_github_connection", message: "Connect GitHub in API Center before approving repository changes." }, 409);

  let payload: ApprovalPayload;
  try {
    payload = JSON.parse(approval.payload_json) as ApprovalPayload;
    if (!payload || !Array.isArray(payload.files) || payload.files.length < 1) throw new Error("invalid_payload");
  } catch {
    await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'failed', result_json = ?, updated_at = ? WHERE id = ? AND user_id = ?"
    ).bind(JSON.stringify({ error: "invalid_approval_payload" }), now, approval.id, user.id).run();
    return json({ error: "Approval payload is invalid" }, 422);
  }

  const staleExecution = approval.status === "executing"
    && Number.isFinite(Date.parse(approval.updated_at))
    && Date.now() - Date.parse(approval.updated_at) > 5 * 60 * 1000;
  if (approval.status === "executing" && !staleExecution) {
    return json({ error: "Approval is already being processed", status: approval.status }, 409);
  }
  const claimed = staleExecution
    ? await env.DB.prepare(
        "UPDATE agent_action_approvals SET updated_at = ? WHERE id = ? AND user_id = ? AND status = 'executing' AND updated_at = ?"
      ).bind(now, approval.id, user.id, approval.updated_at).run()
    : await env.DB.prepare(
        "UPDATE agent_action_approvals SET status = 'executing', decided_at = COALESCE(decided_at, ?), updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('pending','failed')"
      ).bind(now, now, approval.id, user.id).run();
  if ((claimed.meta?.changes ?? 0) !== 1) return json({ error: "Approval is already being processed or closed", status: approval.status }, 409);

  try {
    const token = await decryptProviderKey(
      credential.encrypted_key, credential.iv, user.id, "github", env.USER_KEYS_ENCRYPTION_KEY
    );
    const [owner, repo] = approval.repository.split("/");
    const result = await commitApprovedGitHubFiles(
      token, owner, repo, payload.files, payload.commitMessage, approval.id
    );
    const completedAt = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'executed', result_json = ?, completed_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'executing'"
    ).bind(JSON.stringify(result), completedAt, completedAt, approval.id, user.id).run();
    return json({ ok: true, approvalId: approval.id, status: "executed", result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "github_approval_failed";
    const errorCode = message.startsWith("github_") ? message.split(":")[0] : message.slice(0, 80);
    await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'failed', result_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'executing'"
    ).bind(JSON.stringify({ error: errorCode }), new Date().toISOString(), approval.id, user.id).run();
    if (message.includes("github_401:") || message.includes("github_403:") || message === "github_write_permission_required") {
      return json({ error: "github_write_permission_error", message: "GitHub did not grant write access to this repository. No changes were merged into the default branch." }, 403);
    }
    if (message === "github_approval_branch_conflict") {
      return json({ error: "github_approval_branch_conflict", message: "The approval branch already contains different changes. Review it in GitHub before retrying." }, 409);
    }
    return json({ error: "github_approval_execution_failed", message: "GitHub could not apply the approved proposal. The default branch was not modified; you can review the request and retry if appropriate." }, 502);
  }
}
