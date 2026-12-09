import test from "node:test";
import assert from "node:assert/strict";
import {
  isTransientWorkflowFailure,
  recoveryErrorCode
} from "../src/agents/task-recovery-policy.ts";

test("classifies retryable provider and network failures", () => {
  for (const status of [408, 425, 429, 500, 502, 503, 504]) {
    assert.equal(isTransientWorkflowFailure({
      name: "Error",
      message: "openai_provider_error_" + status + ": temporary failure"
    }), true);
  }
  assert.equal(isTransientWorkflowFailure({ name: "Error", message: "fetch failed" }), true);
  assert.equal(isTransientWorkflowFailure({ name: "Error", message: "request timed out" }), true);
});

test("does not automatically retry permanent or non-retryable failures", () => {
  assert.equal(isTransientWorkflowFailure({ name: "Error", message: "provider_error_400: invalid request" }), false);
  assert.equal(isTransientWorkflowFailure({ name: "NonRetryableError", message: "provider_error_503" }), false);
  assert.equal(isTransientWorkflowFailure(undefined), false);
});

test("stores bounded recovery error codes instead of raw provider messages", () => {
  assert.equal(recoveryErrorCode({ name: "Error", message: "openai_provider_error_503: private detail" }), "provider_http_503");
  assert.equal(recoveryErrorCode({ name: "Error", message: "request timed out" }), "workflow_timeout");
  assert.equal(recoveryErrorCode({ name: "Error", message: "fetch failed" }), "network_error");
  assert.equal(recoveryErrorCode({ name: "NonRetryableError", message: "do not retry" }), "non_retryable_workflow_error");
  assert.equal(recoveryErrorCode({ name: "Error", message: "invalid stored plan" }), "workflow_error");
});
