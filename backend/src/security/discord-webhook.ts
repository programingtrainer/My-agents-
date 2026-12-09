export type DiscordMessageValidation =
  | { ok: true; content: string }
  | { ok: false; error: "invalid_discord_message" | "discord_message_contains_secret" };

export function parseDiscordWebhookUrl(value: string): URL | null {
  if (!value || value.length > 512) return null;
  let webhook: URL;
  try {
    webhook = new URL(value);
  } catch {
    return null;
  }
  if (
    webhook.protocol !== "https:" ||
    !["discord.com", "discordapp.com"].includes(webhook.hostname) ||
    !/^\/api\/webhooks\/[0-9]+\/[A-Za-z0-9._-]+$/.test(webhook.pathname) ||
    webhook.username ||
    webhook.password ||
    webhook.port ||
    webhook.search ||
    webhook.hash
  ) return null;
  return webhook;
}

const secretPattern =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|[0-9]{6,}:[A-Za-z0-9_-]{30,}|https:\/\/discord(?:app)?\.com\/api\/webhooks\/[0-9]+\//i;

export function validateDiscordMessage(value: unknown): DiscordMessageValidation {
  if (typeof value !== "string") return { ok: false, error: "invalid_discord_message" };
  const content = value.trim();
  if (!content || content.length > 2000) return { ok: false, error: "invalid_discord_message" };
  if (secretPattern.test(content)) return { ok: false, error: "discord_message_contains_secret" };
  return { ok: true, content };
}
