import test from "node:test";
import assert from "node:assert/strict";
import { isSlackChannelId, validateSlackMessage } from "../src/security/slack.ts";

test("accepts Slack channel, group, and direct-message IDs only", () => {
  assert.equal(isSlackChannelId("C0123456789"), true);
  assert.equal(isSlackChannelId("G0123456789"), true);
  assert.equal(isSlackChannelId("D0123456789"), true);
  assert.equal(isSlackChannelId("@general"), false);
  assert.equal(isSlackChannelId("https://slack.com/archives/C0123456789"), false);
  assert.equal(isSlackChannelId("C123"), false);
});

test("validates message length, secrets, and mass mentions", () => {
  assert.deepEqual(validateSlackMessage("  Release notes are ready.  "), { ok: true, text: "Release notes are ready." });
  assert.equal(validateSlackMessage("").ok, false);
  assert.equal(validateSlackMessage("x".repeat(4001)).ok, false);
  assert.deepEqual(validateSlackMessage("Hello <!channel>"), {
    ok: false, error: "slack_message_contains_mass_mention"
  });
  assert.deepEqual(validateSlackMessage("Please notify @everyone"), {
    ok: false, error: "slack_message_contains_mass_mention"
  });
  assert.equal(validateSlackMessage("sk-" + "a".repeat(24)).ok, false);
});
