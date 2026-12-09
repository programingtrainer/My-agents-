import test from "node:test";
import assert from "node:assert/strict";
import { isSlackBotToken, isSlackChannelId, validateSlackMessage } from "../src/security/slack.ts";

test("accepts bot tokens and rejects malformed Slack credentials", () => {
  assert.equal(isSlackBotToken("xoxb-" + "A".repeat(40)), true);
  assert.equal(isSlackBotToken("xoxp-" + "A".repeat(40)), false);
  assert.equal(isSlackBotToken("xoxb-short"), false);
  assert.equal(isSlackBotToken("https://slack.com"), false);
});

test("accepts Slack conversation IDs and rejects names or URLs", () => {
  assert.equal(isSlackChannelId("C012AB3CD"), true);
  assert.equal(isSlackChannelId("G012AB3CD"), true);
  assert.equal(isSlackChannelId("D012AB3CD"), true);
  assert.equal(isSlackChannelId("#general"), false);
  assert.equal(isSlackChannelId("https://slack.com/app"), false);
  assert.equal(isSlackChannelId(null), false);
});

test("validates message length and rejects credentials and broadcast mentions", () => {
  assert.deepEqual(validateSlackMessage("  Hello Slack  "), { ok: true, text: "Hello Slack" });
  assert.equal(validateSlackMessage("").ok, false);
  assert.equal(validateSlackMessage("x".repeat(4001)).ok, false);
  assert.equal(validateSlackMessage("xoxb-" + "A".repeat(40)).ok, false);
  assert.equal(validateSlackMessage("<!channel> urgent").ok, false);
  assert.equal(validateSlackMessage("<!here>").ok, false);
  assert.equal(validateSlackMessage("<!everyone>").ok, false);
  assert.equal(validateSlackMessage("Normal update for the team").ok, true);
});
