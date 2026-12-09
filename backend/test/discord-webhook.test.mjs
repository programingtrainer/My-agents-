import test from "node:test";
import assert from "node:assert/strict";
import { parseDiscordWebhookUrl, validateDiscordMessage } from "../src/security/discord-webhook.ts";

test("accepts canonical Discord webhook URLs", () => {
  assert.ok(parseDiscordWebhookUrl("https://discord.com/api/webhooks/123456789012345678/AbCd_ef-123.token"));
  assert.ok(parseDiscordWebhookUrl("https://discordapp.com/api/webhooks/123456789012345678/AbCd_ef-123.token"));
});

test("rejects non-HTTPS and non-Discord hosts", () => {
  assert.equal(parseDiscordWebhookUrl("http://discord.com/api/webhooks/123/token"), null);
  assert.equal(parseDiscordWebhookUrl("https://discord.com.evil.test/api/webhooks/123/token"), null);
  assert.equal(parseDiscordWebhookUrl("https://evil.discord.com/api/webhooks/123/token"), null);
  assert.equal(parseDiscordWebhookUrl("https://example.com/api/webhooks/123/token"), null);
});

test("rejects URL credentials, custom ports, query strings and fragments", () => {
  assert.equal(parseDiscordWebhookUrl("https://user:pass@discord.com/api/webhooks/123/token"), null);
  assert.equal(parseDiscordWebhookUrl("https://discord.com:8443/api/webhooks/123/token"), null);
  assert.equal(parseDiscordWebhookUrl("https://discord.com/api/webhooks/123/token?x=1"), null);
  assert.equal(parseDiscordWebhookUrl("https://discord.com/api/webhooks/123/token#fragment"), null);
});

test("rejects malformed webhook paths and oversized values", () => {
  assert.equal(parseDiscordWebhookUrl("https://discord.com/api/webhooks/not-a-number/token"), null);
  assert.equal(parseDiscordWebhookUrl("https://discord.com/api/webhooks/123/token/extra"), null);
  assert.equal(parseDiscordWebhookUrl("x".repeat(513)), null);
  assert.equal(parseDiscordWebhookUrl(""), null);
});

test("trims valid message content and permits ordinary mentions as inert text", () => {
  assert.deepEqual(validateDiscordMessage("  Hello @everyone  "), { ok: true, content: "Hello @everyone" });
});

test("rejects empty, non-string and over-limit messages", () => {
  assert.deepEqual(validateDiscordMessage("   "), { ok: false, error: "invalid_discord_message" });
  assert.deepEqual(validateDiscordMessage(null), { ok: false, error: "invalid_discord_message" });
  assert.deepEqual(validateDiscordMessage("x".repeat(2001)), { ok: false, error: "invalid_discord_message" });
  assert.deepEqual(validateDiscordMessage("x".repeat(2000)), { ok: true, content: "x".repeat(2000) });
});

test("rejects common credential patterns and Discord webhook URLs in message text", () => {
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
    assert.deepEqual(validateDiscordMessage(secret), {
      ok: false,
      error: "discord_message_contains_secret"
    });
  }
});
