export type SlackMessageValidation =
  | { ok: true; text: string }
  | { ok: false; error: "invalid_slack_message" | "slack_message_contains_secret" | "slack_message_contains_broadcast_mention" };

export function isSlackBotToken(value: string): boolean {
  return /^xoxb-[A-Za-z0-9-]{20,}$/.test(value.trim());
}

export function isSlackChannelId(value: unknown): value is string {
  return typeof value === "string" && /^[CGD][A-Z0-9]{8,31}$/.test(value.trim());
}

const secretPattern =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|[0-9]{6,}:[A-Za-z0-9_-]{30,}|https:\/\/discord(?:app)?\.com\/api\/webhooks\/[0-9]+\//i;
const broadcastMentionPattern = /<!(?:channel|here|everyone)(?:\|[^>]*)?>/i;

export function validateSlackMessage(value: unknown): SlackMessageValidation {
  if (typeof value !== "string") return { ok: false, error: "invalid_slack_message" };
  const text = value.trim();
  if (!text || text.length > 4000) return { ok: false, error: "invalid_slack_message" };
  if (secretPattern.test(text)) return { ok: false, error: "slack_message_contains_secret" };
  if (broadcastMentionPattern.test(text)) return { ok: false, error: "slack_message_contains_broadcast_mention" };
  return { ok: true, text };
}

export async function sendSlackMessage(
  botToken: string,
  channelId: string,
  text: string
): Promise<Record<string, unknown>> {
  if (!isSlackBotToken(botToken)) throw new Error("slack_bot_token_invalid");
  if (!isSlackChannelId(channelId)) throw new Error("invalid_slack_channel_id");
  const validation = validateSlackMessage(text);
  if (!validation.ok) throw new Error(validation.error);

  let response: Response;
  try {
    response = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        authorization: "Bearer " + botToken,
        "content-type": "application/json; charset=utf-8"
      },
      body: JSON.stringify({
        channel: channelId,
        text: validation.text,
        mrkdwn: false,
        link_names: false,
        parse: "none",
        unfurl_links: false,
        unfurl_media: false
      }),
      redirect: "error",
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw new Error("slack_send_outcome_unknown");
  }

  let result: Record<string, unknown>;
  try { result = await response.json() as Record<string, unknown>; }
  catch {
    if (response.status === 429) throw new Error("slack_rate_limited");
    throw new Error("slack_send_outcome_unknown");
  }
  if (response.status === 429 || result.error === "ratelimited") throw new Error("slack_rate_limited");
  if (response.status >= 500 || result.error === "service_unavailable") throw new Error("slack_send_outcome_unknown");
  if (!response.ok || result.ok !== true) {
    const code = typeof result.error === "string" ? result.error : "rejected";
    if (code === "missing_scope") throw new Error("slack_missing_scope");
    throw new Error("slack_send_rejected_" + code);
  }
  if (typeof result.ts !== "string" || typeof result.channel !== "string") {
    throw new Error("slack_send_outcome_unknown");
  }
  return { provider: "slack", messageId: result.ts, channelId: result.channel };
}
