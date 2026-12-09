import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTaskDependencies,
  isActiveTaskStatus,
  canRequestTaskCancellation,
  isTerminalWorkflowStatus,
  areTaskDependenciesComplete
} from "../src/agents/task-coordination.ts";

test("later parallel groups depend on every earlier group, never on peers", () => {
  const dependencies = buildTaskDependencies([
    { parallelGroup: 0 },
    { parallelGroup: 0 },
    { parallelGroup: 1 },
    { parallelGroup: 2 }
  ]);
  assert.deepEqual(dependencies, [
    { sequence: 1, dependsOn: [] },
    { sequence: 2, dependsOn: [] },
    { sequence: 3, dependsOn: [1, 2] },
    { sequence: 4, dependsOn: [1, 2, 3] }
  ]);
});

test("active and cancellable states are deliberately distinct", () => {
  assert.equal(isActiveTaskStatus("cancelling"), true);
  assert.equal(canRequestTaskCancellation("cancelling"), false);
  assert.equal(canRequestTaskCancellation("running"), true);
  assert.equal(isActiveTaskStatus("cancelled"), false);
  assert.equal(isActiveTaskStatus("completed"), false);
});

test("workflow terminal states are recognized", () => {
  assert.equal(isTerminalWorkflowStatus("complete"), true);
  assert.equal(isTerminalWorkflowStatus("errored"), true);
  assert.equal(isTerminalWorkflowStatus("terminated"), true);
  assert.equal(isTerminalWorkflowStatus("running"), false);
});

test("dependencies must all be completed before a step can start", () => {
  assert.equal(areTaskDependenciesComplete([1, 2], new Map([[1, "completed"], [2, "completed"]])), true);
  assert.equal(areTaskDependenciesComplete([1, 2], new Map([[1, "completed"], [2, "running"]])), false);
  assert.equal(areTaskDependenciesComplete([3], new Map()), false);
});
