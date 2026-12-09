import test from "node:test";
import assert from "node:assert/strict";
import {
  isTelegramBotToken,
  isTelegramChatId,
  validateTelegramMessage
} from "../src/security/telegram-bot.ts";

test("accepts Telegram bot token shape and rejects malformed values", () => {
  assert.equal(isTelegramBotToken("123456789:" + "A".repeat(36)), true);
  assert.equal(isTelegramBotToken("12345:" + "A".repeat(36)), false);
  assert.equal(isTelegramBotToken("123456789:short"), false);
  assert.equal(isTelegramBotToken("https://api.telegram.org/bot123456789:token"), false);
});

test("accepts numeric chat IDs and public channel usernames only", () => {
  assert.equal(isTelegramChatId("-1001234567890"), true);
  assert.equal(isTelegramChatId("123456789"), true);
  assert.equal(isTelegramChatId("@my_public_channel"), true);
  assert.equal(isTelegramChatId("@abc"), false);
  assert.equal(isTelegramChatId("https://t.me/mychannel"), false);
  assert.equal(isTelegramChatId("../other-user"), false);
  assert.equal(isTelegramChatId(null), false);
});

test("trims valid message text and enforces Telegram message length", () => {
  assert.deepEqual(validateTelegramMessage("  Hello Telegram  "), { ok: true, text: "Hello Telegram" });
  assert.deepEqual(validateTelegramMessage(""), { ok: false, error: "invalid_telegram_message" });
  assert.deepEqual(validateTelegramMessage("x".repeat(4097)), { ok: false, error: "invalid_telegram_message" });
  assert.deepEqual(validateTelegramMessage("x".repeat(4096)), { ok: true, text: "x".repeat(4096) });
  assert.deepEqual(validateTelegramMessage(42), { ok: false, error: "invalid_telegram_message" });
});

test("rejects common credentials, private keys, and Discord webhook URLs", () => {
  const secrets = [
    "sk-" + "a".repeat(24),
    "AIza" + "a".repeat(24),
    "ghp_" + "a".repeat(24),
    "xoxb-" + "a".repeat(24),
    "123456789:" + "a".repeat(36),
    "-----BEGIN PRIVATE KEY-----",
    "https://discord.com/api/webhooks/123/secret-token"
  ];
  for (const secret of secrets) {
    assert.deepEqual(validateTelegramMessage(secret), {
      ok: false,
      error: "telegram_message_contains_secret"
    });
  }
});
