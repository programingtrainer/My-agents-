import { AGENTS } from "./agents/registry";
import { handleAuth, requireUser } from "./auth/routes";
import { handlePasscodes } from "./auth/passcodes";
import { handleGoogleAuth } from "./auth/google";
import { websiteResponse } from "./site";
import { handleUserProviderKeys } from "./providers/user-keys";
import { handleRouter } from "./providers/router";
import { handleAgentRun } from "./agents/run";
import { handleAgentArchive } from "./agents/archive";
import { handleImages } from "./agents/images";
import { handleAgentMemory } from "./agents/memory";
import { handleAgentChat } from "./agents/chat";
import { handleAgentTasks } from "./agents/tasks";
import type { TaskWorkflowParams } from "./agents/workflow";
export { TaskWorkflow } from "./agents/workflow";
import type { ChatReplyParams } from "./agents/chat";
export { ChatReplyWorkflow } from "./agents/chat-workflow";
import { handleAgentGroups } from "./agents/groups";
import { handleGitHubRepositories } from "./github/repositories";
import { handleGitHubApprovals } from "./github/approvals";
import { handleAgentOperations, runScheduledOperations } from "./agents/operations";

export interface Env {
  APP_ENV: string;
  DB?: D1Database;
  USER_KEYS_ENCRYPTION_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  OPENAI_MODEL?: string;
  GEMINI_MODEL?: string;
  GROQ_MODEL?: string;
  DEEPSEEK_MODEL?: string;
  TASK_WORKFLOW?: Workflow<TaskWorkflowParams>;
  CHAT_WORKFLOW?: Workflow<ChatReplyParams>;
}

const json = (data: unknown, status = 200): Response => new Response(JSON.stringify(data), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  }
});

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/" && request.method === "GET") return websiteResponse();

    const googleResponse = await handleGoogleAuth(request, env, url.pathname);
    if (googleResponse) return googleResponse;

    if (url.pathname.startsWith("/v1/boss-passcode")) {
      const passcodeResponse = await handlePasscodes(request, env, url.pathname);
      if (passcodeResponse) return passcodeResponse;
    }

    if (url.pathname.startsWith("/v1/auth/")) {
      const authResponse = await handleAuth(request, env, url.pathname);
      if (authResponse) return authResponse;
    }

    const operationsResponse = await handleAgentOperations(request, env, url.pathname);
    if (operationsResponse) return operationsResponse;

    const memoryResponse = await handleAgentMemory(request, env, url.pathname);
    if (memoryResponse) return memoryResponse;

    const githubResponse = await handleGitHubRepositories(request, env, url.pathname);
    if (githubResponse) return githubResponse;

    const approvalsResponse = await handleGitHubApprovals(request, env, url.pathname);
    if (approvalsResponse) return approvalsResponse;

    const taskResponse = await handleAgentTasks(request, env, url.pathname);
    if (taskResponse) return taskResponse;

    const groupResponse = await handleAgentGroups(request, env, url.pathname);
    if (groupResponse) return groupResponse;

    const imagesResponse = await handleImages(request, env, url.pathname);
    if (imagesResponse) return imagesResponse;

    const archiveResponse = await handleAgentArchive(request, env, url.pathname);
    if (archiveResponse) return archiveResponse;

    const agentChatResponse = await handleAgentChat(request, env, url.pathname);
    if (agentChatResponse) return agentChatResponse;

    const agentRunResponse = await handleAgentRun(request, env, url.pathname);
    if (agentRunResponse) return agentRunResponse;

    const routerResponse = await handleRouter(request, env, url.pathname);
    if (routerResponse) return routerResponse;

    if (url.pathname.startsWith("/v1/providers/keys") || url.pathname.startsWith("/v1/providers/validate/")) {
      const keyResponse = await handleUserProviderKeys(request, env, url.pathname);
      if (keyResponse) return keyResponse;
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "my-agents-api", environment: env.APP_ENV });
    }

    if (request.method === "GET" && url.pathname === "/v1/providers/status") {
      const user = await requireUser(request, env);
      if (!user) return json({ error: "Authentication required" }, 401);
      if (!env.DB) return json({ error: "Database is not configured" }, 503);
      const rows = await env.DB.prepare(
        "SELECT provider, validation_status, validated_at FROM user_integrations WHERE user_id = ?"
      ).bind(user.id).all<{ provider: string; validation_status: string; validated_at: string | null }>();
      const configured = new Set((rows.results || []).map((row) => row.provider));
      const validationByProvider = new Map((rows.results || []).map((row) => [row.provider, {
        status: row.validation_status || "unverified",
        validatedAt: row.validated_at
      }]));
      const providerIds = [
        "openai", "gemini", "groq", "deepseek", "github", "cloudflare", "huggingface",
        "telegram", "discord", "slack", "notion", "supabase", "firebase",
        "tavily", "resend"
      ];
      // A saved credential is not proof that an integration is implemented or
      // that the remote service accepted the credential. Keep these states separate.
      const available = new Set(["openai", "gemini", "groq", "deepseek", "github", "tavily", "discord", "telegram", "slack"]);
      return json({
        providers: Object.fromEntries(providerIds.map((provider) => [provider, configured.has(provider)])),
        credentials: Object.fromEntries(providerIds.map((provider) => [provider, configured.has(provider)])),
        capabilities: Object.fromEntries(providerIds.map((provider) => [provider, {
          available: available.has(provider),
          credentialSaved: configured.has(provider)
        }])),
        validations: Object.fromEntries(providerIds.map((provider) => [provider, validationByProvider.get(provider) || {
          status: "unverified",
          validatedAt: null
        }]))
      });
    }

    if (request.method === "GET" && url.pathname === "/v1/agents") {
      return json({
        count: AGENTS.length,
        agents: AGENTS.map(({ id, name, group, center, provider, requiresApproval, enabled }) => ({
          id, name, group, center, provider, requiresApproval, enabled
        }))
      });
    }

    return json({ error: "Not found" }, 404);
  },
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    const hourly = controller.cron === "0 * * * *";
    ctx.waitUntil(runScheduledOperations(env, controller.scheduledTime, hourly).catch((error) => {
      console.error("Scheduled operations monitor failed", error instanceof Error ? error.message : "unknown_error");
    }));
  }
} satisfies ExportedHandler<Env>;
