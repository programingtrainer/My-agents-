import test from "node:test";
import assert from "node:assert/strict";
import {
  isSlackBotToken,
  isSlackChannelId,
  validateSlackMessage,
  sendSlackMessage
} from "../src/security/slack.ts";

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

test("posts only the approved plain-text payload to the selected channel", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init, body: JSON.parse(String(init.body)) };
    return new Response(JSON.stringify({ ok: true, channel: "C012AB3CD", ts: "1700000000.000001" }), { status: 200 });
  };
  try {
    const result = await sendSlackMessage("xoxb-" + "A".repeat(40), "C012AB3CD", "Approved update");
    assert.equal(captured.url, "https://slack.com/api/chat.postMessage");
    assert.equal(captured.init.method, "POST");
    assert.equal(captured.init.headers.authorization, "Bearer " + "xoxb-" + "A".repeat(40));
    assert.deepEqual(captured.body, {
      channel: "C012AB3CD",
      text: "Approved update",
      mrkdwn: false,
      link_names: false,
      parse: "none",
      unfurl_links: false,
      unfurl_media: false
    });
    assert.deepEqual(result, { provider: "slack", messageId: "1700000000.000001", channelId: "C012AB3CD" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("does not send to invalid channels and marks uncertain outcomes", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response("upstream error", { status: 503 });
  };
  try {
    await assert.rejects(
      sendSlackMessage("xoxb-" + "A".repeat(40), "#general", "Hello"),
      /invalid_slack_channel_id/
    );
    assert.equal(calls, 0);
    await assert.rejects(
      sendSlackMessage("xoxb-" + "A".repeat(40), "C012AB3CD", "Hello"),
      /slack_send_outcome_unknown/
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("surfaces missing Slack posting scope without retrying the send", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, error: "missing_scope" }), { status: 200 });
  try {
    await assert.rejects(
      sendSlackMessage("xoxb-" + "A".repeat(40), "C012AB3CD", "Hello"),
      /slack_missing_scope/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
