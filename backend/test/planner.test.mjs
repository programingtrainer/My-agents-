import test from "node:test";
import assert from "node:assert/strict";
import { parseAgentPlanText, validateAgentPlan } from "../src/agents/planner.ts";

const ids = new Set(Array.from({ length: 12 }, (_, index) => "agent_" + index));
const makeSteps = (count, parallelGroup = (index) => Math.floor(index / 4)) => Array.from({ length: count }, (_, index) => ({
  agentId: "agent_" + index,
  objective: "Handle independent workstream " + index,
  parallelGroup: parallelGroup(index)
}));

test("accepts twelve agents across bounded parallel groups", () => {
  const plan = validateAgentPlan({ steps: makeSteps(12) }, ids);
  assert.equal(plan.length, 12);
  assert.deepEqual([...new Set(plan.map((step) => step.parallelGroup))], [0, 1, 2]);
});

test("parses fenced JSON planner output", () => {
  const fenced = "```json\\n" + JSON.stringify({ steps: makeSteps(2, () => 0) }) + "\\n```";
  const plan = parseAgentPlanText(fenced, ids);
  assert.equal(plan.length, 2);
});

test("rejects duplicate agent assignments", () => {
  const steps = makeSteps(2, () => 0);
  steps[1].agentId = steps[0].agentId;
  assert.throws(() => validateAgentPlan({ steps }, ids), /planner_selected_unavailable_agent/);
});

test("rejects more than four agents in one parallel group", () => {
  assert.throws(() => validateAgentPlan({ steps: makeSteps(5, () => 0) }, ids), /planner_parallel_limit_exceeded/);
});

test("rejects unknown agents", () => {
  const steps = makeSteps(1, () => 0);
  steps[0].agentId = "not_allowed";
  assert.throws(() => validateAgentPlan({ steps }, ids), /planner_selected_unavailable_agent/);
});

test("rejects gaps in parallel group ordering", () => {
  const steps = makeSteps(2, (index) => index === 0 ? 0 : 2);
  assert.throws(() => validateAgentPlan({ steps }, ids), /planner_parallel_groups_must_be_contiguous/);
});

test("rejects plans larger than twelve steps", () => {
  const expanded = new Set([...ids, "agent_12"]);
  assert.throws(() => validateAgentPlan({ steps: makeSteps(12).concat([{ agentId: "agent_12", objective: "extra", parallelGroup: 3 }]) }, expanded), /planner_invalid_steps/);
});
