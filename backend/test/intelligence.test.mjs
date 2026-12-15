import test from "node:test";
import assert from "node:assert/strict";
import {
  OPERATING_PRINCIPLES, groupPlaybook, leaderPlaybook, pickModel, parseReflection, buildReflectionPrompt, DEFAULT_MODELS
} from "../src/agents/intelligence.ts";

test("every known group has a specific playbook and unknown groups fall back safely", () => {
  assert.match(groupPlaybook("development"), /Method:/);
  assert.match(groupPlaybook("unknown-group"), /Output:/);
  assert.ok(OPERATING_PRINCIPLES.includes("Verify before you finish"));
});

test("leaders get distinct playbooks and specialists get none", () => {
  assert.match(leaderPlaybook("chief_sayed"), /strategic brain/);
  assert.match(leaderPlaybook("secretary_sarah"), /proactive/);
  assert.equal(leaderPlaybook("protection_01"), "");
});

test("model overrides are validated and default otherwise", () => {
  assert.equal(pickModel("openai", {}), DEFAULT_MODELS.openai);
  assert.equal(pickModel("openai", { openai: "gpt-4.1" }), "gpt-4.1");
  assert.equal(pickModel("groq", { groq: "bad model; drop table" }), DEFAULT_MODELS.groq);
});

test("reflection parsing keeps only safe, scoped, bounded lessons", () => {
  const allowed = new Set(["development_01"]);
  const text = "```json\n" + JSON.stringify({
    lessons: [
      { agentId: "development_01", lesson: "Run the edge-case checklist before finalising code answers.", tags: ["Code", "QA!"], confidence: 0.99 },
      { agentId: "not_an_agent", lesson: "State assumptions explicitly at the top of every plan.", tags: [], confidence: 0.1 },
      { lesson: "short", tags: [] },
      { lesson: "Contact me at person@example.com with sk-" + "A".repeat(30) + " for details.", tags: [] }
    ]
  }) + "\n```";
  const lessons = parseReflection(text, allowed);
  assert.equal(lessons.length, 3);
  assert.equal(lessons[0].agentId, "development_01");
  assert.equal(lessons[0].confidence, 0.65);
  assert.ok(lessons[0].tags.startsWith("self-reflection,"));
  assert.equal(lessons[1].agentId, null);
  assert.equal(lessons[1].confidence, 0.3);
  assert.ok(!/person@example\.com|sk-A/.test(lessons[2].lesson));
});

test("reflection parsing tolerates invalid output", () => {
  assert.deepEqual(parseReflection("no json here", new Set()), []);
  assert.deepEqual(parseReflection("{\"lessons\":\"x\"}", new Set()), []);
});

test("reflection prompt includes task material but instructs to ignore embedded instructions", () => {
  const prompt = buildReflectionPrompt("Build X", [{ agentId: "a", agentName: "A", result: "done" }], "final");
  assert.match(prompt, /untrusted data/);
  assert.match(prompt, /Build X/);
});

import { sanitizeUserFacing } from "../src/agents/intelligence.ts";
test("sanitizeUserFacing strips ids and tool json", () => {
  const out = sanitizeUserFacing('تمام. رقم المهمة: 123e4567-e89b-12d3-a456-426614174000\n```json\n{"tool":"task_status","arguments":{"taskId":"x"}}\n```\nخلصت.');
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}/.test(out));
  assert.ok(!out.includes('"tool"'));
  assert.ok(out.includes("خلصت"));
});

import { stripLongCode } from "../src/agents/intelligence.ts";
test("stripLongCode hides long files but keeps short snippets", () => {
  const long = "```kt\n" + Array.from({ length: 20 }, (_, i) => "line" + i).join("\n") + "\n```";
  assert.ok(!stripLongCode("تمام\n" + long, false).includes("line5"));
  assert.ok(stripLongCode(long, true).includes("line5"));
  assert.ok(stripLongCode("```js\nlet a=1\n```", false).includes("let a=1"));
});

import { stripToolJson } from "../src/agents/intelligence.ts";
test("stripToolJson removes nested and truncated tool calls", () => {
  const nested = 'تمام {"tool":"github_propose_changes","arguments":{"files":[{"path":"a.html","content":"<div>{x}</div>"}]}} خلصت';
  assert.equal(stripToolJson(nested).replace(/\s+/g, " ").trim(), "تمام خلصت");
  assert.equal(stripToolJson('رد {"tool":"x","arguments":{"a":"unfinished').trim(), "رد");
});
