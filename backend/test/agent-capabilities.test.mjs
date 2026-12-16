import test from "node:test";
import assert from "node:assert/strict";
import { AGENTS } from "../src/agents/registry.ts";

test("all configured agents have unique IDs and known capability names", () => {
  const ids = AGENTS.map((agent) => agent.id);
  assert.equal(new Set(ids).size, ids.length);
  const supported = new Set(["web_search", "github_read", "github_propose_changes", "discord_propose_message", "telegram_propose_message", "slack_propose_message", "operations_read", "task_create", "task_status", "message_agent", "ask_specialist", "generate_image"]);
  for (const agent of AGENTS) {
    for (const tool of agent.allowedTools) assert.ok(supported.has(tool), agent.id + " has unsupported tool " + tool);
  }
});

test("both leadership agents can inspect operational and task status", () => {
  for (const id of ["secretary_sarah", "chief_sayed"]) {
    const agent = AGENTS.find((item) => item.id === id);
    assert.ok(agent?.allowedTools.includes("operations_read"));
    assert.ok(agent?.allowedTools.includes("task_status"));
  }
});

test("leadership agents can hand off real tasks and exchange internal messages", () => {
  const sarah = AGENTS.find((agent) => agent.id === "secretary_sarah");
  const sayed = AGENTS.find((agent) => agent.id === "chief_sayed");
  for (const agent of [sarah, sayed]) {
    assert.ok(agent?.allowedTools.includes("task_create"));
    assert.ok(agent?.allowedTools.includes("message_agent"));
  }
  assert.ok(sayed?.allowedTools.includes("github_read"));
  assert.ok(sayed?.allowedTools.includes("github_propose_changes"));
  assert.ok(sayed?.allowedTools.includes("web_search"));
});

test("write-like tools are proposal tools protected by approval", () => {
  const writeTools = new Set(["github_propose_changes", "discord_propose_message", "telegram_propose_message", "slack_propose_message"]);
  for (const agent of AGENTS) {
    if (agent.allowedTools.some((tool) => writeTools.has(tool))) assert.equal(agent.requiresApproval, true, agent.id);
  }
});

test("the agent registry contains seventy configured agents", () => {
  assert.equal(AGENTS.length, 70);
});


test("protection and security testing agents receive read-only repository access", () => {
  for (const agent of AGENTS.filter((item) => item.group === "protection" || item.group === "security_testing")) {
    assert.deepEqual(agent.allowedTools, ["github_read"], agent.id);
    assert.equal(agent.requiresApproval, true, agent.id);
  }
});
