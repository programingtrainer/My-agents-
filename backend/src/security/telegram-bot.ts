export type TelegramMessageValidation =
  | { ok: true; text: string }
  | { ok: false; error: "invalid_telegram_message" | "telegram_message_contains_secret" };

export function isTelegramBotToken(value: string): boolean {
  return /^\d{6,}:[A-Za-z0-9_-]{30,}$/.test(value);
}

export function isTelegramChatId(value: unknown): value is string {
  return typeof value === "string" && /^(?:-?[0-9]{1,20}|@[A-Za-z0-9_]{5,32})$/.test(value);
}

const secretPattern =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|[0-9]{6,}:[A-Za-z0-9_-]{30,}|https:\/\/discord(?:app)?\.com\/api\/webhooks\/[0-9]+\//i;

export function validateTelegramMessage(value: unknown): TelegramMessageValidation {
  if (typeof value !== "string") return { ok: false, error: "invalid_telegram_message" };
  const text = value.trim();
  if (!text || text.length > 4096) return { ok: false, error: "invalid_telegram_message" };
  if (secretPattern.test(text)) return { ok: false, error: "telegram_message_contains_secret" };
  return { ok: true, text };
}
