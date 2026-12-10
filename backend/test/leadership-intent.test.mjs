import test from "node:test";
import assert from "node:assert/strict";
import {
  detectLeadershipRecipient,
  extractLatestUserRequest,
  isExplicitExecutionRequest
} from "../src/agents/intent.ts";

test("extracts only the latest user message after the actual newline marker", () => {
  const prompt = [
    "Conversation history (oldest first):",
    "User: اعمل صفحة تسجيل دخول",
    "Agent: تمام، هبدأ التنفيذ",
    "",
    "New user message:",
    "يا سيد انت قادر تتواصل مع ساره؟"
  ].join("\n");

  assert.equal(extractLatestUserRequest(prompt), "يا سيد انت قادر تتواصل مع ساره؟");
  assert.equal(isExplicitExecutionRequest(prompt), false);
});

test("supports the legacy escaped-newline marker without reading old history", () => {
  const prompt = "User: اعمل تطبيق\nAgent: حاضر\nNew user message:\\nإنت تقدر تتواصل مع سارة؟";
  assert.equal(extractLatestUserRequest(prompt), "إنت تقدر تتواصل مع سارة؟");
  assert.equal(isExplicitExecutionRequest(prompt), false);
});

test("does not turn capability questions into tasks or leadership messages", () => {
  const prompt = "New user message:\nيا سيد انت قادر تتواصل مع ساره؟";
  assert.equal(isExplicitExecutionRequest(prompt), false);
  assert.equal(detectLeadershipRecipient(prompt, "chief_sayed"), null);
});

test("does not turn ordinary questions into tasks", () => {
  assert.equal(isExplicitExecutionRequest("New user message:\nاعمل ايه دلوقتي؟"), false);
  assert.equal(isExplicitExecutionRequest("New user message:\nهو انت ذكي؟"), false);
  assert.equal(isExplicitExecutionRequest("New user message:\nCan you explain how this works?"), false);
});

test("recognizes explicit Arabic and English execution requests", () => {
  assert.equal(isExplicitExecutionRequest("New user message:\nيا سيد ابنِ صفحة تسجيل دخول"), true);
  assert.equal(isExplicitExecutionRequest("New user message:\nعاوزك تصلح مشكلة تسجيل الدخول"), true);
  assert.equal(isExplicitExecutionRequest("New user message:\nPlease build a login page"), true);
  assert.equal(isExplicitExecutionRequest("New user message:\nCan you debug this code?"), true);
});

test("hands off only on an explicit instruction to contact the other leader", () => {
  assert.equal(detectLeadershipRecipient("New user message:\nيا سيد كلم سارة واسألها عن الجدول", "chief_sayed"), "secretary_sarah");
  assert.equal(detectLeadershipRecipient("New user message:\nعاوزك تتواصل مع سيد وتبلغه بالتحديث", "secretary_sarah"), "chief_sayed");
  assert.equal(detectLeadershipRecipient("New user message:\nيا سيد انت قادر تتواصل مع ساره؟", "chief_sayed"), null);
  assert.equal(detectLeadershipRecipient("New user message:\nI want you to message Sarah about the schedule", "chief_sayed"), "secretary_sarah");
});
