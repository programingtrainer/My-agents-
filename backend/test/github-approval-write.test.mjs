import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/github/repositories.ts", import.meta.url), "utf8");
const approvals = await readFile(new URL("../src/github/approvals.ts", import.meta.url), "utf8");

test("GitHub approval does not treat an omitted push permission summary as denial", () => {
  assert.match(source, /permissions\?\.push\s*===\s*false/);
  assert.doesNotMatch(source, /permissions\?\.push\s*!==\s*true/);
});

test("GitHub approval keeps explicit push denial protection", () => {
  assert.match(source, /github_write_permission_required/);
});

test("GitHub approval returns actionable diagnostics for common API failures", () => {
  for (const code of [
    "github_repository_or_branch_not_found",
    "github_write_conflict",
    "github_rate_limited",
    "github_temporary_failure",
    "github_approval_execution_failed"
  ]) {
    assert.ok(approvals.includes(code), `Missing diagnostic: ${code}`);
  }
});

test("GitHub approval errors do not expose raw provider messages", () => {
  assert.match(approvals, /details:\s*errorCode/);
  assert.doesNotMatch(approvals, /details:\s*message\s*[,}]/);
});
