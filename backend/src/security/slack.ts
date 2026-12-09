export type SlackMessageValidation =
  | { ok: true; text: string }
  | { ok: false; error: "invalid_slack_channel_id" | "invalid_slack_message" | "slack_message_contains_secret" | "slack_message_contains_mass_mention" };

export function isSlackChannelId(value: unknown): value is string {
  return typeof value === "string" && /^[CGD][A-Z0-9]{8,31}$/.test(value);
}

const secretPattern =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|[0-9]{6,}:[A-Za-z0-9_-]{30,}|https:\/\/discord(?:app)?\.com\/api\/webhooks\/[0-9]+\//i;
const massMentionPattern = /<!\s*(?:channel|here|everyone)(?:\|[^>]*)?>|@(?:channel|here|everyone)\b/i;

export function validateSlackMessage(value: unknown): SlackMessageValidation {
  if (typeof value !== "string") return { ok: false, error: "invalid_slack_message" };
  const text = value.trim();
  if (!text || text.length > 4000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) {
    return { ok: false, error: "invalid_slack_message" };
  }
  if (secretPattern.test(text)) return { ok: false, error: "slack_message_contains_secret" };
  if (massMentionPattern.test(text)) return { ok: false, error: "slack_message_contains_mass_mention" };
  return { ok: true, text };
}
