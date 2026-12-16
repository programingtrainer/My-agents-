import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { AGENTS } from "./registry";
import { AGENT_PROFILES, GROUP_INFO } from "./profiles";

/** GET /v1/agents/archive: every agent's file, grouped, with ranks (group leader first). */
export async function handleAgentArchive(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (pathname !== "/v1/agents/archive") return null;
  if (request.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405 });
  const user = await requireUser(request, env);
  if (!user) return Response.json({ error: "Authentication required" }, { status: 401 });
  const groups = new Map<string, Array<Record<string, unknown>>>();
  for (const agent of AGENTS) {
    if (!agent.enabled) continue;
    const profile = AGENT_PROFILES[agent.id];
    const list = groups.get(agent.group) ?? [];
    list.push({
      id: agent.id, name: agent.name, nameAr: profile?.nameAr ?? agent.name, title: profile?.title ?? "",
      rank: profile?.rank ?? "عضو", duty: profile?.duty ?? "", order: profile?.order ?? list.length + 1,
      tools: agent.allowedTools, requiresApproval: agent.requiresApproval
    });
    groups.set(agent.group, list);
  }
  const order = ["leadership", ...Object.keys(GROUP_INFO).filter((g) => g !== "leadership")];
  return Response.json({
    total: AGENTS.filter((a) => a.enabled).length,
    groups: order.filter((g) => groups.has(g)).map((g) => ({
      id: g, label: GROUP_INFO[g]?.label ?? g, mission: GROUP_INFO[g]?.mission ?? "",
      leaderId: String((groups.get(g)![0] as { id: string }).id), members: groups.get(g)
    }))
  });
}
