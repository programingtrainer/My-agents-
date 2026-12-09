export type AgentPlanStep = { agentId: string; objective: string; parallelGroup: number };

export type AgentPlanLimits = { maxSteps?: number; maxGroups?: number; maxPerGroup?: number };

export function extractPlanJson(text: string): unknown {
  const cleaned = text.trim().replace(/^\x60{3}(?:json)?\s*/i, "").replace(/\s*\x60{3}$/i, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("planner_invalid_json");
  return JSON.parse(cleaned.slice(start, end + 1)) as unknown;
}

export function validateAgentPlan(
  value: unknown,
  allowedAgentIds: ReadonlySet<string>,
  limits: AgentPlanLimits = {}
): AgentPlanStep[] {
  const maxSteps = limits.maxSteps ?? 12;
  const maxGroups = limits.maxGroups ?? 4;
  const maxPerGroup = limits.maxPerGroup ?? 4;
  if (!value || typeof value !== "object") throw new Error("planner_invalid_plan");
  const steps = (value as { steps?: unknown }).steps;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > maxSteps) throw new Error("planner_invalid_steps");
  const seen = new Set<string>();
  const parsed = steps.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("planner_invalid_step");
    const item = raw as Record<string, unknown>;
    const agentId = typeof item.agentId === "string" ? item.agentId : "";
    const objective = typeof item.objective === "string" ? item.objective.trim() : "";
    const parallelGroup = item.parallelGroup === undefined ? Math.floor(index / maxPerGroup) : item.parallelGroup;
    if (!allowedAgentIds.has(agentId) || seen.has(agentId)) throw new Error("planner_selected_unavailable_agent");
    if (!objective || objective.length > 1200) throw new Error("planner_invalid_objective");
    if (!Number.isInteger(parallelGroup) || (parallelGroup as number) < 0 || (parallelGroup as number) >= maxGroups) {
      throw new Error("planner_invalid_parallel_group");
    }
    seen.add(agentId);
    return { agentId, objective, parallelGroup: parallelGroup as number };
  });
  const sizes = new Map<number, number>();
  const order: number[] = [];
  for (const item of parsed) {
    sizes.set(item.parallelGroup, (sizes.get(item.parallelGroup) || 0) + 1);
    if (order[order.length - 1] !== item.parallelGroup) order.push(item.parallelGroup);
  }
  if (order.length && order[0] !== 0) throw new Error("planner_parallel_groups_must_start_at_zero");
  if (order.some((group, index) => index > 0 && group !== order[index - 1] + 1)) {
    throw new Error("planner_parallel_groups_must_be_contiguous");
  }
  if ([...sizes.values()].some((size) => size > maxPerGroup)) throw new Error("planner_parallel_limit_exceeded");
  return parsed;
}

export function parseAgentPlanText(
  text: string,
  allowedAgentIds: ReadonlySet<string>,
  limits: AgentPlanLimits = {}
): AgentPlanStep[] {
  return validateAgentPlan(extractPlanJson(text), allowedAgentIds, limits);
}
