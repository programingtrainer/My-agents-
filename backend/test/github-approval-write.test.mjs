import test from "node:test";
import assert from "node:assert/strict";
import { commitApprovedGitHubFiles } from "../src/github/repositories.ts";

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

test("approved GitHub write works when GitHub omits repository permissions summary", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method || "GET";
    calls.push({ url, method });
    if (url.endsWith("/repos/example/project") && method === "GET") {
      return response({ full_name: "example/project", default_branch: "main" });
    }
    if (url.endsWith("/git/ref/heads/main") && method === "GET") {
      return response({ object: { sha: "base-sha" } });
    }
    if (url.endsWith("/git/refs") && method === "POST") {
      return response({ object: { sha: "base-sha" } }, 201);
    }
    if (url.includes("/git/ref/heads/my-agents-approval-") && method === "GET") {
      return response({ object: { sha: "base-sha" } });
    }
    if (url.endsWith("/git/commits/base-sha") && method === "GET") {
      return response({ tree: { sha: "base-tree" } });
    }
    if (url.endsWith("/git/blobs") && method === "POST") {
      return response({ sha: "blob-sha" }, 201);
    }
    if (url.endsWith("/git/trees") && method === "POST") {
      return response({ sha: "new-tree" }, 201);
    }
    if (url.endsWith("/git/commits") && method === "POST") {
      return response({ sha: "new-commit" }, 201);
    }
    if (url.includes("/git/refs/heads/my-agents-approval-") && method === "PATCH") {
      return response({ object: { sha: "new-commit" } });
    }
    return response({ message: "Unexpected mocked GitHub request: " + method + " " + url }, 500);
  };

  try {
    const result = await commitApprovedGitHubFiles(
      "test-token", "example", "project",
      [{ path: "README.md", content: "# Test project" }],
      "Add README", "12345678-1234-1234-1234-123456789abc"
    );
    assert.equal(result.commitSha, "new-commit");
    assert.match(result.branch, /^my-agents-approval-/);
    assert.ok(calls.some((call) => call.method === "POST" && call.url.endsWith("/git/refs")));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("approved GitHub write stops when GitHub explicitly denies push permission", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return response({ permissions: { push: false }, default_branch: "main" });
  };
  try {
    await assert.rejects(
      () => commitApprovedGitHubFiles(
        "test-token", "example", "project",
        [{ path: "README.md", content: "# Test project" }],
        "Add README", "12345678-1234-1234-1234-123456789abc"
      ),
      /github_write_permission_required/
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
