import test from "node:test";
import assert from "node:assert/strict";
import { buildTaskFeedbackLesson, sanitizeLearningFeedback } from "../src/agents/learning.ts";

test("redacts credentials and contact details before feedback is stored as a lesson", () => {
  const feedback = sanitizeLearningFeedback(
    "Please check this xoxb-" + "A".repeat(40) + " and contact me at student@example.com; password=hunter2"
  );
  assert.match(feedback, /redacted-slack-token/);
  assert.match(feedback, /redacted-email/);
  assert.match(feedback, /password=\[redacted\]/);
  assert.doesNotMatch(feedback, /xoxb-/);
  assert.doesNotMatch(feedback, /student@example.com/);
});

test("creates an improvement lesson for low and mixed ratings", () => {
  const low = buildTaskFeedbackLesson(1, "Too many unsupported assumptions");
  const mixed = buildTaskFeedbackLesson(3, "Some parts were useful");
  assert.equal(low.sentiment, "improve");
  assert.equal(low.confidence, 0.7);
  assert.match(low.lesson, /rated low/);
  assert.equal(mixed.sentiment, "improve");
  assert.equal(mixed.confidence, 0.4);
  assert.match(mixed.lesson, /rated mixed/);
});

test("reinforces positively rated work and rejects invalid ratings", () => {
  const positive = buildTaskFeedbackLesson(5, "Clear and complete");
  assert.equal(positive.sentiment, "reinforce");
  assert.equal(positive.confidence, 0.7);
  assert.match(positive.tags, /reinforce/);
  assert.throws(() => buildTaskFeedbackLesson(6, ""), /invalid_task_rating/);
});
