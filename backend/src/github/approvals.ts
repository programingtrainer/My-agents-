import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { decryptProviderKey } from "../security/provider-keys";
import { commitApprovedGitHubFiles, openPullRequest, validateFiles } from "./repositories";
import { applyEdits, decodeBase64Utf8, wouldShrinkFile, type TextEdit } from "./safe-edit";
import { parseDiscordWebhookUrl, validateDiscordMessage } from "../security/discord-webhook";
import { isTelegramBotToken, isTelegramChatId, validateTelegramMessage } from "../security/telegram-bot";
import { isSlackBotToken, isSlackChannelId, sendSlackMessage, validateSlackMessage } from "../security/slack";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
});

type ApprovalPayload = {
  commitMessage?: string;
  files?: Array<{ path: string; content: string }>;
  content?: string;
  webhookFingerprint?: string;
  tokenFingerprint?: string;
  chatId?: string;
  text?: string;
  channelId?: string;
  slackTokenFingerprint?: string;
};

async function fetchExistingFile(token: string, owner: string, repo: string, path: string): Promise<string | null> {
  try {
    const response = await fetch(
      "https://api.github.com/repos/" + owner + "/" + repo + "/contents/" + path.split("/").map(encodeURIComponent).join("/"),
      { headers: { authorization: "Bearer " + token, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "MY-AGENTS" } }
    );
    if (response.status === 404) return null;
    if (!response.ok) return null; // do not block on provider hiccups
    const data = await response.json() as { content?: string; encoding?: string; type?: string };
    if (data.type !== "file" || data.encoding !== "base64" || typeof data.content !== "string") return null;
    return decodeBase64Utf8(data.content);
  } catch {
    return null;
  }
}

async function fingerprint(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(digest).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createGitHubApproval(
  env: Env,
  userId: string,
  agentId: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!env.DB) throw new Error("approval_storage_unavailable");
  const githubCredential = await env.DB.prepare(
    "SELECT encrypted_key, iv FROM user_integrations WHERE user_id = ? AND provider = 'github'"
  ).bind(userId).first<{ encrypted_key: string; iv: string }>();
  if (!githubCredential) throw new Error("missing_github_key");
  const repository = typeof args.repo === "string" ? args.repo.trim() : "";
  const repoParts = repository.split("/");
  if (repoParts.length !== 2 || repoParts.some((part) =>
    !/^[A-Za-z0-9_.-]{1,100}$/.test(part) || part === "." || part === ".." || part.toLowerCase().endsWith(".git")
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
    // Entries may carry {path, edits:[{find,replace}]} instead of full content.
    const rawFiles = Array.isArray(args.files) ? args.files as Array<Record<string, unknown>> : [];
    const editEntries = new Map<string, TextEdit[]>();
    const prepared = rawFiles.map((entry) => {
      if (entry && typeof entry === "object" && Array.isArray(entry.edits) && typeof entry.path === "string") {
        editEntries.set(entry.path.trim().replace(/^\/+/, ""), entry.edits as TextEdit[]);
        return { path: entry.path, content: "" };
      }
      return entry;
    });
    files = validateFiles(prepared);
    const owner = repoParts[0] as string;
    const repoName = repoParts[1] as string;
    if (!env.USER_KEYS_ENCRYPTION_KEY) throw new Error("tool_storage_unavailable");
    const token = await decryptProviderKey(githubCredential.encrypted_key, githubCredential.iv, userId, "github", env.USER_KEYS_ENCRYPTION_KEY);
    for (const file of files) {
      const existing = await fetchExistingFile(token, owner, repoName, file.path);
      const edits = editEntries.get(file.path);
      if (edits) {
        if (existing === null) throw new Error("approval_edit_needs_existing_file");
        file.content = applyEdits(existing, edits);
      } else if (existing !== null && wouldShrinkFile(existing, file.content)) {
        throw new Error("approval_would_shrink_file");
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/^approval_(edit_|would_shrink)/.test(message)) throw error;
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
  const inserted = await env.DB.prepare(
    "INSERT INTO agent_action_approvals (id, user_id, agent_id, provider, action_type, repository, summary, payload_json, status, created_at, updated_at, expires_at) " +
    "SELECT ?, ?, ?, 'github', 'commit_files', ?, ?, ?, 'pending', ?, ?, ? " +
    "WHERE (SELECT COUNT(*) FROM agent_action_approvals WHERE user_id = ? AND status IN ('pending','executing')) < 20"
  ).bind(id, userId, agentId, repository, summary, JSON.stringify(payload), createdAt, createdAt, expiresAt, userId).run();
  if ((inserted.meta?.changes ?? 0) !== 1) throw new Error("approval_queue_full");

  return {
    approvalId: id,
    status: "pending_approval",
    provider: "github",
    repository,
    summary,
    fileCount: files.length,
    totalKB: Math.round(totalBytes / 102.4) / 10,
    filePaths: files.map((f) => f.path),
    expiresAt,
    note: "No repository change has been made. The user must approve this proposal first. Report the exact file count and what is still missing."
  };
}

export async function createDiscordApproval(
  env: Env,
  userId: string,
  agentId: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!env.DB) throw new Error("approval_storage_unavailable");
  if (!env.USER_KEYS_ENCRYPTION_KEY) throw new Error("tool_storage_unavailable");
  const credential = await env.DB.prepare(
    "SELECT encrypted_key, iv, validation_status FROM user_integrations WHERE user_id = ? AND provider = 'discord'"
  ).bind(userId).first<{ encrypted_key: string; iv: string; validation_status: string }>();
  if (!credential) throw new Error("missing_discord_key");
  if (credential.validation_status !== "valid") throw new Error("discord_webhook_not_validated");
  const webhookValue = await decryptProviderKey(
    credential.encrypted_key, credential.iv, userId, "discord", env.USER_KEYS_ENCRYPTION_KEY
  );
  const webhookFingerprint = await fingerprint(webhookValue);

  const messageValidation = validateDiscordMessage(args.content);
  if (!messageValidation.ok) throw new Error(messageValidation.error);
  const message = messageValidation.content;
  const summary = (typeof args.summary === "string"
    ? args.summary.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 180)
    : "") || "Discord message proposal";
  const id = crypto.randomUUID();
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const payload: ApprovalPayload = { content: message, webhookFingerprint };
  const inserted = await env.DB.prepare(
    "INSERT INTO agent_action_approvals (id, user_id, agent_id, provider, action_type, repository, summary, payload_json, status, created_at, updated_at, expires_at) " +
    "SELECT ?, ?, ?, 'discord', 'send_message', 'Discord webhook', ?, ?, 'pending', ?, ?, ? " +
    "WHERE (SELECT COUNT(*) FROM agent_action_approvals WHERE user_id = ? AND status IN ('pending','executing')) < 20"
  ).bind(id, userId, agentId, summary || "Discord message proposal", JSON.stringify(payload), createdAt, createdAt, expiresAt, userId).run();
  if ((inserted.meta?.changes ?? 0) !== 1) throw new Error("approval_queue_full");

  return {
    approvalId: id,
    status: "pending_approval",
    provider: "discord",
    summary,
    messageLength: message.length,
    expiresAt,
    note: "No Discord message has been sent. The user must approve this proposal first."
  };
}

export async function createTelegramApproval(
  env: Env,
  userId: string,
  agentId: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!env.DB) throw new Error("approval_storage_unavailable");
  if (!env.USER_KEYS_ENCRYPTION_KEY) throw new Error("tool_storage_unavailable");
  const credential = await env.DB.prepare(
    "SELECT encrypted_key, iv, validation_status FROM user_integrations WHERE user_id = ? AND provider = 'telegram'"
  ).bind(userId).first<{ encrypted_key: string; iv: string; validation_status: string }>();
  if (!credential) throw new Error("missing_telegram_key");
  if (credential.validation_status !== "valid") throw new Error("telegram_bot_not_validated");
  const botToken = await decryptProviderKey(
    credential.encrypted_key, credential.iv, userId, "telegram", env.USER_KEYS_ENCRYPTION_KEY
  );
  const tokenFingerprint = await fingerprint(botToken);

  const chatId = typeof args.chat_id === "string" ? args.chat_id.trim() : "";
  if (!isTelegramChatId(chatId)) throw new Error("invalid_telegram_chat_id");
  const messageValidation = validateTelegramMessage(args.text);
  if (!messageValidation.ok) throw new Error(messageValidation.error);
  const message = messageValidation.text;
  const summary = (typeof args.summary === "string"
    ? args.summary.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 180)
    : "") || "Telegram message proposal";

  const id = crypto.randomUUID();
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const payload: ApprovalPayload = { chatId, text: message, tokenFingerprint };
  const inserted = await env.DB.prepare(
    "INSERT INTO agent_action_approvals (id, user_id, agent_id, provider, action_type, repository, summary, payload_json, status, created_at, updated_at, expires_at) " +
    "SELECT ?, ?, ?, 'telegram', 'send_message', 'Telegram', ?, ?, 'pending', ?, ?, ? " +
    "WHERE (SELECT COUNT(*) FROM agent_action_approvals WHERE user_id = ? AND status IN ('pending','executing')) < 20"
  ).bind(id, userId, agentId, summary, JSON.stringify(payload), createdAt, createdAt, expiresAt, userId).run();
  if ((inserted.meta?.changes ?? 0) !== 1) throw new Error("approval_queue_full");

  return {
    approvalId: id,
    status: "pending_approval",
    provider: "telegram",
    chatId,
    summary,
    messageLength: message.length,
    expiresAt,
    note: "No Telegram message has been sent. The user must approve this proposal first."
  };
}

export async function createSlackApproval(
  env: Env,
  userId: string,
  agentId: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (!env.DB) throw new Error("approval_storage_unavailable");
  if (!env.USER_KEYS_ENCRYPTION_KEY) throw new Error("tool_storage_unavailable");
  const credential = await env.DB.prepare(
    "SELECT encrypted_key, iv, validation_status FROM user_integrations WHERE user_id = ? AND provider = 'slack'"
  ).bind(userId).first<{ encrypted_key: string; iv: string; validation_status: string }>();
  if (!credential) throw new Error("missing_slack_key");
  if (credential.validation_status !== "valid") throw new Error("slack_bot_not_validated");
  const botToken = await decryptProviderKey(
    credential.encrypted_key, credential.iv, userId, "slack", env.USER_KEYS_ENCRYPTION_KEY
  );
  if (!isSlackBotToken(botToken)) throw new Error("invalid_slack_bot_token");
  const tokenFingerprint = await fingerprint(botToken);
  const channelId = typeof args.channel_id === "string" ? args.channel_id.trim() : "";
  if (!isSlackChannelId(channelId)) throw new Error("invalid_slack_channel_id");
  const messageValidation = validateSlackMessage(args.text);
  if (!messageValidation.ok) throw new Error(messageValidation.error);
  const message = messageValidation.text;
  const summary = (typeof args.summary === "string"
    ? args.summary.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 180)
    : "") || "Slack message proposal";

  const id = crypto.randomUUID();
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
  const payload: ApprovalPayload = { channelId, text: message, slackTokenFingerprint: tokenFingerprint };
  const inserted = await env.DB.prepare(
    "INSERT INTO agent_action_approvals (id, user_id, agent_id, provider, action_type, repository, summary, payload_json, status, created_at, updated_at, expires_at) " +
    "SELECT ?, ?, ?, 'slack', 'send_message', 'Slack', ?, ?, 'pending', ?, ?, ? " +
    "WHERE (SELECT COUNT(*) FROM agent_action_approvals WHERE user_id = ? AND status IN ('pending','executing')) < 20"
  ).bind(id, userId, agentId, summary, JSON.stringify(payload), createdAt, createdAt, expiresAt, userId).run();
  if ((inserted.meta?.changes ?? 0) !== 1) throw new Error("approval_queue_full");

  return {
    approvalId: id,
    status: "pending_approval",
    provider: "slack",
    channelId,
    summary,
    messageLength: message.length,
    expiresAt,
    note: "No Slack message has been sent. The user must approve the exact channel and message first."
  };
}

async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string
): Promise<Record<string, unknown>> {
  if (!isTelegramBotToken(botToken)) throw new Error("telegram_bot_token_invalid");
  let response: Response;
  try {
    response = await fetch("https://api.telegram.org/bot" + botToken + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        link_preview_options: { is_disabled: true }
      }),
      redirect: "error",
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new Error("telegram_send_outcome_unknown");
  }

  let result: Record<string, unknown>;
  try { result = await response.json() as Record<string, unknown>; }
  catch {
    if (response.status === 429) throw new Error("telegram_rate_limited");
    throw new Error("telegram_send_outcome_unknown");
  }
  if (response.status === 429 || result.error_code === 429) throw new Error("telegram_rate_limited");
  if (response.status >= 500) throw new Error("telegram_send_outcome_unknown");
  if (!response.ok || result.ok !== true) throw new Error("telegram_send_rejected");

  const message = result.result as Record<string, unknown> | undefined;
  const chat = message?.chat as Record<string, unknown> | undefined;
  if (!message || message.message_id === undefined) throw new Error("telegram_send_outcome_unknown");
  return {
    provider: "telegram",
    messageId: String(message.message_id),
    chatId: String(chat?.id ?? chatId)
  };
}

async function sendDiscordWebhookMessage(webhookValue: string, content: string): Promise<Record<string, unknown>> {
  const webhook = parseDiscordWebhookUrl(webhookValue);
  if (!webhook) throw new Error("discord_webhook_invalid");

  webhook.searchParams.set("wait", "true");
  let response: Response;
  try {
    response = await fetch(webhook.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      redirect: "error",
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new Error("discord_send_outcome_unknown");
  }
  if (response.status === 429) throw new Error("discord_rate_limited");
  if (response.status >= 500) throw new Error("discord_send_outcome_unknown");
  if (!response.ok) throw new Error("discord_send_rejected_" + response.status);
  try {
    const result = await response.json() as Record<string, unknown>;
    return {
      provider: "discord",
      messageId: String(result.id || ""),
      channelId: String(result.channel_id || ""),
      guildId: String(result.guild_id || "")
    };
  } catch {
    throw new Error("discord_send_outcome_unknown");
  }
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

  if (pathname === "/v1/approvals" && request.method === "DELETE") {
    // Clear the history; anything still waiting for a decision or executing is kept.
    const cleared = await env.DB.prepare("DELETE FROM agent_action_approvals WHERE user_id = ? AND status NOT IN ('pending','executing')").bind(user.id).run();
    return json({ ok: true, deleted: cleared.meta?.changes ?? 0 });
  }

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
          content: ["pending", "failed", "executing", "unknown"].includes(row.status) ? String(file.content || "") : ""
        })) : [],
        messageContent: payload.content || payload.text || "",
        messageTarget: payload.chatId || payload.channelId || "",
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
    "SELECT id, agent_id, provider, action_type, repository, summary, payload_json, status, expires_at, updated_at FROM agent_action_approvals WHERE id = ? AND user_id = ?"
  ).bind(match[1], user.id).first<{
    id: string; agent_id: string; provider: string; action_type: string; repository: string;
    summary: string; payload_json: string; status: string; expires_at: string; updated_at: string;
  }>();
  if (!approval) return json({ error: "Approval request not found" }, 404);
  if (approval.status === "executed" || approval.status === "rejected" || approval.status === "expired" || approval.status === "unknown") {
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

  if (approval.provider !== "github" && approval.provider !== "discord" && approval.provider !== "telegram" && approval.provider !== "slack") {
    return json({ error: "unsupported_approval_provider" }, 422);
  }
  if (
    (approval.provider === "github" && approval.action_type !== "commit_files") ||
    (approval.provider !== "github" && approval.action_type !== "send_message")
  ) return json({ error: "unsupported_approval_action" }, 422);

  const credential = await env.DB.prepare(
    "SELECT encrypted_key, iv, validation_status FROM user_integrations WHERE user_id = ? AND provider = ?"
  ).bind(user.id, approval.provider).first<{ encrypted_key: string; iv: string; validation_status: string }>();
  if (!credential) return json({
    error: "missing_integration_connection",
    message: approval.provider === "github"
      ? "Connect GitHub in API Center before approving repository changes."
      : approval.provider === "discord"
        ? "Connect a Discord webhook in API Center before approving messages."
        : approval.provider === "telegram"
          ? "Connect a Telegram bot token in API Center before approving messages."
          : "Connect a Slack bot token in API Center before approving messages."
  }, 409);
  if (approval.provider !== "github" && credential.validation_status !== "valid") {
    return json({
      error: approval.provider === "discord" ? "discord_webhook_not_validated" : approval.provider === "telegram" ? "telegram_bot_not_validated" : "slack_bot_not_validated",
      message: approval.provider === "discord"
        ? "Validate the Discord webhook in API Center before sending."
        : approval.provider === "telegram"
          ? "Validate the Telegram bot token in API Center before sending."
          : "Validate the Slack bot token in API Center before sending."
    }, 409);
  }

  let payload: ApprovalPayload;
  try {
    payload = JSON.parse(approval.payload_json) as ApprovalPayload;
    if (approval.provider === "github" && (!Array.isArray(payload.files) || payload.files.length < 1 || !payload.commitMessage)) {
      throw new Error("invalid_github_payload");
    }
    if (approval.provider === "discord" && (
      !validateDiscordMessage(payload.content).ok ||
      typeof payload.webhookFingerprint !== "string"
    )) {
      throw new Error("invalid_discord_payload");
    }
    if (approval.provider === "telegram" && (
      !validateTelegramMessage(payload.text).ok ||
      !isTelegramChatId(payload.chatId) ||
      typeof payload.tokenFingerprint !== "string"
    )) {
      throw new Error("invalid_telegram_payload");
    }
    if (approval.provider === "slack" && (
      !validateSlackMessage(payload.text).ok ||
      !isSlackChannelId(payload.channelId) ||
      typeof payload.slackTokenFingerprint !== "string"
    )) {
      throw new Error("invalid_slack_payload");
    }
  } catch {
    await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'failed', result_json = ?, updated_at = ? WHERE id = ? AND user_id = ?"
    ).bind(JSON.stringify({ error: "invalid_approval_payload" }), now, approval.id, user.id).run();
    return json({ error: "Approval payload is invalid" }, 422);
  }

  let discordWebhookUrl: string | null = null;
  let telegramBotToken: string | null = null;
  let slackBotToken: string | null = null;
  if (approval.provider === "discord" || approval.provider === "telegram" || approval.provider === "slack") {
    try {
      const integrationKey = await decryptProviderKey(
        credential.encrypted_key, credential.iv, user.id, approval.provider, env.USER_KEYS_ENCRYPTION_KEY
      );
      if (approval.provider === "discord") {
        discordWebhookUrl = integrationKey;
        if (await fingerprint(integrationKey) !== payload.webhookFingerprint) {
          await env.DB.prepare(
            "UPDATE agent_action_approvals SET status = 'expired', result_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('pending','failed')"
          ).bind(JSON.stringify({ error: "discord_webhook_changed" }), now, approval.id, user.id).run();
          return json({ error: "discord_webhook_changed", message: "The configured Discord webhook changed after this proposal was created. Ask the agent to create a new proposal." }, 409);
        }
      } else if (approval.provider === "telegram") {
        telegramBotToken = integrationKey;
        if (await fingerprint(integrationKey) !== payload.tokenFingerprint) {
          await env.DB.prepare(
            "UPDATE agent_action_approvals SET status = 'expired', result_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('pending','failed')"
          ).bind(JSON.stringify({ error: "telegram_bot_changed" }), now, approval.id, user.id).run();
          return json({ error: "telegram_bot_changed", message: "The configured Telegram bot changed after this proposal was created. Ask the agent to create a new proposal." }, 409);
        }
      } else {
        slackBotToken = integrationKey;
        if (await fingerprint(integrationKey) !== payload.slackTokenFingerprint) {
          await env.DB.prepare(
            "UPDATE agent_action_approvals SET status = 'expired', result_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('pending','failed')"
          ).bind(JSON.stringify({ error: "slack_bot_changed" }), now, approval.id, user.id).run();
          return json({ error: "slack_bot_changed", message: "The configured Slack bot changed after this proposal was created. Ask the agent to create a new proposal." }, 409);
        }
      }
    } catch {
      return json({ error: "integration_credential_unavailable", message: "Could not verify the configured messaging integration." }, 503);
    }
  }

  const staleExecution = approval.status === "executing"
    && Number.isFinite(Date.parse(approval.updated_at))
    && Date.now() - Date.parse(approval.updated_at) > 5 * 60 * 1000;

  // A stale Discord send has an unknowable delivery outcome. Unlike GitHub's
  // idempotent proposal branch, retrying a webhook POST could publish a duplicate.
  // Close it as unknown instead of reclaiming the execution lease.
  if ((approval.provider === "discord" || approval.provider === "telegram" || approval.provider === "slack") && staleExecution) {
    const unknownError = approval.provider + "_send_outcome_unknown";
    const markedUnknown = await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'unknown', result_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'executing' AND updated_at = ?"
    ).bind(
      JSON.stringify({ error: unknownError }),
      now,
      approval.id,
      user.id,
      approval.updated_at
    ).run();
    if ((markedUnknown.meta?.changes ?? 0) !== 1) {
      return json({ error: "Approval state changed; refresh before continuing" }, 409);
    }
    return json({
      error: unknownError,
      status: "unknown",
      message: "The previous message may already have been delivered. Check the destination manually; this request will not be sent again."
    }, 409);
  }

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
    let result: Record<string, unknown>;
    if (approval.provider === "github") {
      const token = await decryptProviderKey(
        credential.encrypted_key, credential.iv, user.id, "github", env.USER_KEYS_ENCRYPTION_KEY
      );
      const [owner, repo] = approval.repository.split("/");
      const committed = await commitApprovedGitHubFiles(
        token, owner, repo, payload.files || [], payload.commitMessage || "", approval.id
      );
      const message = payload.commitMessage || "";
      const pullRequest = await openPullRequest(
        token, owner, repo, committed.branch, message.split("\n")[0],
        message + "\n\nOpened automatically by MY AGENTS after you approved it."
      );
      result = { ...committed, pullRequest };
    } else if (approval.provider === "discord") {
      result = await sendDiscordWebhookMessage(discordWebhookUrl || "", payload.content || "");
    } else if (approval.provider === "telegram") {
      result = await sendTelegramMessage(telegramBotToken || "", payload.chatId || "", payload.text || "");
    } else {
      result = await sendSlackMessage(slackBotToken || "", payload.channelId || "", payload.text || "");
    }
    const completedAt = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = 'executed', result_json = ?, completed_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'executing'"
    ).bind(JSON.stringify(result), completedAt, completedAt, approval.id, user.id).run();
    return json({ ok: true, approvalId: approval.id, status: "executed", result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "approval_execution_failed";
    const uncertainExternalSend = message === "discord_send_outcome_unknown" || message === "telegram_send_outcome_unknown" || message === "slack_send_outcome_unknown";
    const errorCode = message.startsWith("github_") || message.startsWith("discord_") || message.startsWith("telegram_") || message.startsWith("slack_") ? message.split(":")[0] : message.slice(0, 80);
    await env.DB.prepare(
      "UPDATE agent_action_approvals SET status = ?, result_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'executing'"
    ).bind(
      uncertainExternalSend ? "unknown" : "failed",
      JSON.stringify({ error: errorCode }),
      new Date().toISOString(),
      approval.id,
      user.id
    ).run();
    if (message.includes("github_401:") || message.includes("github_403:") || message === "github_write_permission_required") {
      return json({
        error: "github_write_permission_error",
        message: "GitHub denied write access. Check that the connected token can write repository contents and create branches.",
        details: errorCode
      }, 403);
    }
    if (message === "github_approval_branch_conflict") {
      return json({
        error: "github_approval_branch_conflict",
        message: "The approval branch already contains different changes. Review it in GitHub before retrying.",
        details: errorCode
      }, 409);
    }
    if (message.startsWith("github_404:") || message === "github_base_branch_unavailable" || message === "github_approval_branch_unavailable") {
      return json({
        error: "github_repository_or_branch_not_found",
        message: "GitHub could not find the repository or branch using the connected account. Check repository access and the default branch.",
        details: errorCode
      }, 404);
    }
    if (message.startsWith("github_409:") || message.startsWith("github_422:")) {
      return json({
        error: "github_write_conflict",
        message: "GitHub rejected the branch or commit request. Check branch rules, repository settings, and whether the proposal was already applied.",
        details: errorCode
      }, 409);
    }
    if (message.startsWith("github_429:")) {
      return json({
        error: "github_rate_limited",
        message: "GitHub rate-limited this operation. Wait briefly, then retry the same approval.",
        details: errorCode
      }, 429);
    }
    if (message.startsWith("github_5")) {
      return json({
        error: "github_temporary_failure",
        message: "GitHub is temporarily unavailable. The approval can be retried after checking its status.",
        details: errorCode
      }, 502);
    }
    if (message === "discord_send_outcome_unknown" || message === "telegram_send_outcome_unknown" || message === "slack_send_outcome_unknown") {
      return json({ error: message, message: "The messaging service did not confirm delivery. Check the destination before taking any further action; automatic retry is disabled to avoid duplicates." }, 502);
    }
    if (message === "discord_rate_limited" || message === "telegram_rate_limited" || message === "slack_rate_limited") {
      return json({ error: message, message: "The messaging service rate-limited the send. The message was not accepted; wait before retrying." }, 429);
    }
    if (message.startsWith("discord_send_rejected_")) {
      return json({ error: "discord_send_rejected", message: "Discord rejected the message. Check the webhook and message content before retrying." }, 422);
    }
    if (message === "telegram_send_rejected") {
      return json({ error: "telegram_send_rejected", message: "Telegram rejected the message or chat target. Check the chat ID and bot access before retrying." }, 422);
    }
    if (message === "slack_missing_scope") return json({ error: "slack_missing_scope", message: "The Slack bot needs the chat:write scope and must be reinstalled after scope changes." }, 403);
    if (message.startsWith("slack_send_rejected_")) return json({ error: "slack_send_rejected", message: "Slack rejected the message or channel. Check channel access and the bot's chat:write permission." }, 422);
    if (approval.provider === "discord" || approval.provider === "telegram" || approval.provider === "slack") {
      return json({ error: approval.provider + "_approval_execution_failed", message: "The messaging service could not send the approved message." }, 502);
    }
    return json({
      error: "github_approval_execution_failed",
      message: "GitHub could not apply the approved proposal. The default branch was not modified; review the diagnostic code before retrying.",
      details: errorCode
    }, 502);
  }
}
