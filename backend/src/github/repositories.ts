import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { decryptProviderKey } from "../security/provider-keys";

type GitHubFile = { path: string; content: string };
type GitHubError = { message?: string; errors?: Array<{ message?: string }> };

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }
});

export async function github(token: string, path: string, method = "GET", body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch("https://api.github.com" + path, {
    method,
    headers: {
      authorization: "Bearer " + token,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "MY-AGENTS"
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const raw = await response.text();
  let data: GitHubError & Record<string, unknown> = {};
  try { data = JSON.parse(raw) as typeof data; } catch { /* handled below */ }
  if (!response.ok) {
    const message = data.message || data.errors?.[0]?.message || "GitHub request failed";
    throw new Error("github_" + response.status + ":" + message.slice(0, 180));
  }
  return data;
}

function validRepoName(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/.test(value) && !value.endsWith(".git");
}

export function validateFiles(value: unknown): GitHubFile[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) throw new Error("files must be an array with at most 50 text files");
  let total = 0;
  const paths = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Invalid file entry");
    const file = item as Record<string, unknown>;
    if (typeof file.path !== "string" || typeof file.content !== "string") throw new Error("Each file needs a path and text content");
    const path = file.path.trim().replace(/^\/+/, "");
    if (!path || path.length > 180 || path.split("/").some((part) => !part || part === "." || part === "..") || path.includes("\\") || path.startsWith(".git/")) {
      throw new Error("Invalid repository file path");
    }
    const lowerPath = path.toLowerCase();
    const fileName = lowerPath.split("/").pop() || lowerPath;
    if (fileName === ".env" || fileName.startsWith(".env.") && fileName !== ".env.example"
      || /^(id_rsa|id_ed25519|credentials\.json|service-account.*\.json|secrets?\.)/.test(fileName)
      || /\.(pem|p12|pfx|key|keystore)$/.test(fileName)) {
      throw new Error("Sensitive credential files cannot be committed: " + path);
    }
    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{24,}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16}/.test(file.content)) {
      throw new Error("A possible secret was detected in: " + path);
    }
    if (paths.has(path)) throw new Error("Duplicate file path: " + path);
    paths.add(path);
    total += new TextEncoder().encode(file.content).byteLength;
    if (total > 450_000) throw new Error("Text files exceed the 450 KB upload limit");
    return { path, content: file.content };
  });
}

export async function commitFiles(token: string, owner: string, repo: string, branch: string, files: GitHubFile[], commitMessage = "Add project files from MY AGENTS"): Promise<string | null> {
  if (!files.length) return null;
  const ref = await github(token, `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
  const refObject = ref.object as Record<string, unknown> | undefined;
  const parentSha = String(refObject?.sha || "");
  if (!parentSha) throw new Error("Could not read the repository branch");
  const parent = await github(token, `/repos/${owner}/${repo}/git/commits/${parentSha}`);
  const treeObject = parent.tree as Record<string, unknown> | undefined;
  const baseTree = String(treeObject?.sha || "");
  if (!baseTree) throw new Error("Could not read the base repository tree");

  const blobs = await Promise.all(files.map(async (file) => {
    const blob = await github(token, `/repos/${owner}/${repo}/git/blobs`, "POST", {
      content: file.content,
      encoding: "utf-8"
    });
    return { path: file.path, mode: "100644", type: "blob", sha: String(blob.sha) };
  }));
  const tree = await github(token, `/repos/${owner}/${repo}/git/trees`, "POST", {
    base_tree: baseTree,
    tree: blobs
  });
  const treeSha = String(tree.sha || "");
  if (!treeSha) throw new Error("GitHub did not return the new tree");
  const commit = await github(token, `/repos/${owner}/${repo}/git/commits`, "POST", {
    message: commitMessage,
    tree: treeSha,
    parents: [parentSha]
  });
  const commitSha = String(commit.sha || "");
  if (!commitSha) throw new Error("GitHub did not return the new commit");
  await github(token, `/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, "PATCH", {
    sha: commitSha,
    force: false
  });
  return commitSha;
}

export async function commitApprovedGitHubFiles(
  token: string,
  owner: string,
  repo: string,
  files: GitHubFile[],
  commitMessage: string,
  approvalId: string
): Promise<{ branch: string; commitSha: string; branchUrl: string }> {
  const repository = await github(token, `/repos/${owner}/${repo}`);
  const permissions = repository.permissions as Record<string, unknown> | undefined;
  // GitHub may omit the permissions summary for some valid token types.
  // An explicit denial is useful, but the create-ref request below is the
  // authoritative write-permission check.
  if (permissions?.push === false) throw new Error("github_write_permission_required");
  const defaultBranch = String(repository.default_branch || "main");
  const baseRef = await github(token, `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`);
  const baseObject = baseRef.object as Record<string, unknown> | undefined;
  const baseSha = String(baseObject?.sha || "");
  if (!baseSha) throw new Error("github_base_branch_unavailable");

  const branch = "my-agents-approval-" + approvalId.replace(/-/g, "").slice(0, 12);
  const marker = "MY-AGENTS-APPROVAL:" + approvalId;
  let branchSha = "";
  try {
    const createdRef = await github(token, `/repos/${owner}/${repo}/git/refs`, "POST", {
      ref: "refs/heads/" + branch,
      sha: baseSha
    });
    const object = createdRef.object as Record<string, unknown> | undefined;
    branchSha = String(object?.sha || "");
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!message.startsWith("github_422:")) throw error;
    const existingRef = await github(token, `/repos/${owner}/${repo}/git/ref/heads/${branch}`);
    const object = existingRef.object as Record<string, unknown> | undefined;
    branchSha = String(object?.sha || "");
  }
  if (!branchSha) throw new Error("github_approval_branch_unavailable");

  if (branchSha !== baseSha) {
    const existingCommit = await github(token, `/repos/${owner}/${repo}/git/commits/${branchSha}`);
    if (typeof existingCommit.message === "string" && existingCommit.message.includes(marker)) {
      return {
        branch,
        commitSha: branchSha,
        branchUrl: `https://github.com/${owner}/${repo}/tree/${branch}`
      };
    }
    throw new Error("github_approval_branch_conflict");
  }

  const commitSha = await commitFiles(
    token, owner, repo, branch, files,
    commitMessage.slice(0, 180) + "\n\n" + marker
  );
  if (!commitSha) throw new Error("github_approval_commit_missing");
  return {
    branch,
    commitSha,
    branchUrl: `https://github.com/${owner}/${repo}/tree/${branch}`
  };
}

export async function handleGitHubRepositories(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (!pathname.startsWith("/v1/github/")) return null;
  if (pathname !== "/v1/github/repositories" || (request.method !== "POST" && request.method !== "GET")) return json({ error: "Not found" }, 404);
  if (!env.DB || !env.USER_KEYS_ENCRYPTION_KEY) return json({ error: "Secure integration storage is not configured" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  if (request.method === "GET") {
    const saved = await env.DB.prepare(
      "SELECT encrypted_key, iv FROM user_integrations WHERE user_id = ? AND provider = 'github'"
    ).bind(user.id).first<{ encrypted_key: string; iv: string }>();
    if (!saved) return json({ repositories: [], connected: false });
    try {
      const token = await decryptProviderKey(saved.encrypted_key, saved.iv, user.id, "github", env.USER_KEYS_ENCRYPTION_KEY);
      const list = await github(token, "/user/repos?sort=updated&per_page=40&affiliation=owner") as unknown as Array<Record<string, unknown>>;
      const repositories = (Array.isArray(list) ? list : []).map((repo) => ({
        name: String(repo.name || ""),
        fullName: String(repo.full_name || ""),
        url: String(repo.html_url || ""),
        private: repo.private === true,
        description: typeof repo.description === "string" ? repo.description.slice(0, 200) : "",
        updatedAt: typeof repo.updated_at === "string" ? repo.updated_at : ""
      }));
      return json({ repositories, connected: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "github_error";
      if (message.includes("github_401:") || message.includes("github_403:")) {
        return json({ error: "github_permission_error", message: "GitHub rejected this token. Update it in API Center." }, 422);
      }
      return json({ error: "github_list_failed", message: "Could not load repositories from GitHub." }, 502);
    }
  }

  const contentLength = Number(request.headers.get("content-length") || "0");
  if (contentLength > 600_000) return json({ error: "Request is too large" }, 413);
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return json({ error: "Invalid JSON body" }, 400); }
  if (!validRepoName(body.name)) return json({ error: "Use a valid GitHub repository name" }, 400);
  if (body.description !== undefined && (typeof body.description !== "string" || body.description.length > 300)) {
    return json({ error: "Description must be 300 characters or fewer" }, 400);
  }
  if (body.private !== undefined && typeof body.private !== "boolean") return json({ error: "private must be true or false" }, 400);

  let files: GitHubFile[];
  try { files = validateFiles(body.files); }
  catch (error) { return json({ error: error instanceof Error ? error.message : "Invalid files" }, 400); }

  const credential = await env.DB.prepare(
    "SELECT encrypted_key, iv FROM user_integrations WHERE user_id = ? AND provider = 'github'"
  ).bind(user.id).first<{ encrypted_key: string; iv: string }>();
  if (!credential) return json({ error: "missing_github_connection", message: "Connect GitHub in API Center before creating a repository." }, 409);

  try {
    const token = await decryptProviderKey(credential.encrypted_key, credential.iv, user.id, "github", env.USER_KEYS_ENCRYPTION_KEY);
    const profile = await github(token, "/user");
    const owner = String(profile.login || "");
    if (!owner) throw new Error("github_profile_missing_login");

    const created = await github(token, "/user/repos", "POST", {
      name: body.name,
      description: typeof body.description === "string" ? body.description : "Created by MY AGENTS",
      private: body.private !== false,
      auto_init: true,
      has_issues: true,
      has_wiki: false
    });
    const fullName = String(created.full_name || (owner + "/" + body.name));
    const branch = String(created.default_branch || "main");
    const commitSha = await commitFiles(token, owner, String(created.name || body.name), branch, files);
    return json({
      ok: true,
      repository: {
        name: String(created.name || body.name),
        fullName,
        url: String(created.html_url || ""),
        private: created.private !== false,
        defaultBranch: branch,
        commit: commitSha
      },
      filesCommitted: files.length
    }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "github_error";
    if (message.includes("github_401:") || message.includes("github_403:")) {
      return json({ error: "github_permission_error", message: "GitHub rejected this token. Check that it has permission to create repositories and write repository contents." }, 422);
    }
    if (message.includes("github_422:")) {
      return json({ error: "github_repository_conflict", message: "GitHub could not create this repository. The name may already be taken or the request may be invalid." }, 409);
    }
    console.error("GitHub repository creation failed", { userId: user.id, reason: message.slice(0, 180) });
    return json({ error: "github_repository_failed", message: "GitHub repository creation failed. Check the connection permissions and try again." }, 502);
  }
}


/** Opens a pull request from an approval branch into the repository's default branch. Never throws. */
export async function openPullRequest(
  token: string, owner: string, repo: string, head: string, title: string, body: string
): Promise<{ number: number; url: string } | { error: string }> {
  try {
    const repository = await github(token, `/repos/${owner}/${repo}`);
    const base = String(repository.default_branch || "main");
    const created = await github(token, `/repos/${owner}/${repo}/pulls`, "POST", {
      title: title.slice(0, 200) || "Changes proposed by MY AGENTS",
      head, base, body: body.slice(0, 3000), maintainer_can_modify: true
    });
    return { number: Number(created.number || 0), url: String(created.html_url || "") };
  } catch (error) {
    return { error: (error instanceof Error ? error.message : "pull_request_failed").slice(0, 160) };
  }
}
