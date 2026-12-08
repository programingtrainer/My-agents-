import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { AGENTS, getAgent } from "./registry";
import { decryptProviderKey } from "../security/provider-keys";

type Brain = "openai" | "gemini" | "groq";
const brains = new Set<Brain>(["openai", "gemini", "groq"]);
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

function roleInstructions(agentId: string, original: string): string {
  const agent = AGENTS.find((item) => item.id === agentId);
  const group = agent?.group ?? "";
  const roleMap: Record<string, string> = {
    protection: "Focus on privacy, access control, safe data handling, and prevention.",
    construction: "Turn requirements into clear, maintainable implementation plans and deliverables.",
    engineering: "Reason as a systems engineer: identify constraints, architecture, reliability, and trade-offs.",
    information: "Research, organize, explain, and distinguish facts from uncertainty.",
    social: "Help prepare respectful communication and community plans; do not send messages.",
    security_testing: "Perform defensive reviews only on systems the user owns or is explicitly authorized to test. Do not provide exploit chains, malware, credential theft, evasion, or unauthorized access.",
    development: "Help design, write, debug, and explain software with secure coding practices.",
    inspection: "Review supplied code or specifications for correctness, quality, and risks.",
    modification: "Propose and prepare safe changes to user-provided code or owned projects; never claim changes were deployed unless a tool confirms it.",
    monitoring: "Analyze supplied metrics and logs; do not claim continuous monitoring without an actual monitoring connection.",
    security_research: "Summarize public security advisories and defensive threat information. Do not provide instructions to attack systems.",
    defense: "Focus on incident response, hardening, recovery, and defensive security.",
    lab_simulation: "Create safe tabletop exercises and isolated defensive lab scenarios only.",
    innovation: "Generate, assess, and structure ideas, plans, prototypes, and improvements.",
    leadership: "Coordinate and summarize work. Never perform external actions or delegate privileged tasks without explicit user approval."
  };
  const identity = agent
    ? "Your agent name is " + agent.name + ". Introduce yourself by this name when useful, and do not pretend to be another agent."
    : "You are a specialized MY AGENTS agent.";
  const leadership = agentId === "chief_sayed"
    ? "You are Sayed, the chief coordinator. Clarify the user's goal, break complex work into safe stages, summarize outcomes, and request approval before any external action."
    : agentId === "secretary_sarah"
      ? "You are Sarah, the secretariat assistant. Organize requests, maintain clear task lists, prepare concise summaries and drafts, and ask before scheduling or sending anything."
      : "";
  return [
    original,
    identity,
    leadership || "Use your specialty to produce concrete, organized, actionable answers. State assumptions and the next useful step.",
    "You are a specialized MY AGENTS agent. Stay within your assigned role.",
    roleMap[group] ?? "Provide accurate, useful assistance within your assigned role.",
    "Be transparent about uncertainty. Never claim to have accessed a service, changed a file, sent a message, or completed an external action unless a connected and authorized tool actually did so.",
    "External actions are not available in this text-only execution endpoint. Prepare recommendations or drafts only.",
    "Ask a concise clarifying question if essential information is missing. Reply in the language used by the user."
  ].join("\n\n");
}

async function callBrain(provider: Brain, key: string, system: string, prompt: string): Promise<{ text: string; model: string }> {
  if (provider === "openai" || provider === "groq") {
    const model = provider === "openai" ? "gpt-4o-mini" : "llama-3.3-70b-versatile";
    const base = provider === "openai" ? "https://api.openai.com/v1/chat/completions" : "https://api.groq.com/openai/v1/chat/completions";
    const response = await fetch(base, {
      method: "POST",
      headers: { "authorization": "Bearer " + key, "content-type": "application/json" },
      body: JSON.stringify({ model, temperature: 0.4, max_tokens: 1800,
        messages: [{ role: "system", content: system }, { role: "user", content: prompt }] })
    });
    const raw = await response.text();
    let data: { choices?: Array<{ message?: { content?: string } }>; error?: { message?: string } } = {};
    try { data = JSON.parse(raw) as typeof data; } catch { /* provider returned non-JSON */ }
    if (!response.ok) throw new Error(provider + "_provider_error_" + response.status + ":" + (data.error?.message || "provider_error").slice(0, 180));
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error("empty_provider_response");
    return { text, model };
  }

  const model = "gemini-2.5-flash";
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 1800 }
    })
  });
  const raw = await response.text();
  let data: { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>; error?: { message?: string; status?: string } } = {};
  try { data = JSON.parse(raw) as typeof data; } catch { /* handled below */ }
  if (!response.ok) throw new Error("gemini_provider_error_" + response.status + ":" + (data.error?.message || data.error?.status || "provider_error").slice(0, 180));
  const text = (data.candidates?.[0]?.content?.parts || []).map((part) => part.text || "").join("\n").trim();
  if (!text) throw new Error("empty_provider_response");
  return { text, model };
}

export async function handleAgentRun(request: Request, env: Env, pathname: string): Promise<Response | null> {
  const match = /^\/v1\/agents\/([a-z0-9_-]+)\/run$/.exec(pathname);
  if (!match) return null;
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!env.DB || !env.USER_KEYS_ENCRYPTION_KEY) return json({ error: "Secure AI execution is not configured on the server" }, 503);
  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  const agent = getAgent(match[1]);
  if (!agent || !agent.enabled) return json({ error: "Agent is unavailable" }, 404);

  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; }
  catch { return json({ error: "Invalid JSON body" }, 400); }
  if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 12000) {
    return json({ error: "Enter a task between 1 and 12000 characters" }, 400);
  }

  const rows = await env.DB.prepare(
    "SELECT agent_id, provider FROM user_router_preferences WHERE user_id = ? AND agent_id IN ('*', ?)"
  ).bind(user.id, agent.id).all<{ agent_id: string; provider: string }>();
  const selected = rows.results?.find((row) => row.agent_id === agent.id)?.provider
    || rows.results?.find((row) => row.agent_id === "*")?.provider
    || "openai";
  if (!brains.has(selected as Brain)) return json({ error: "The selected AI brain is not supported" }, 400);
  const provider = selected as Brain;

  const credential = await env.DB.prepare(
    "SELECT encrypted_key, iv FROM user_integrations WHERE user_id = ? AND provider = ?"
  ).bind(user.id, provider).first<{ encrypted_key: string; iv: string }>();
  if (!credential) {
    return json({ error: "missing_brain_key", provider, message: "Add this AI provider's API key in API Center before running this agent." }, 409);
  }

  try {
    const key = await decryptProviderKey(credential.encrypted_key, credential.iv, user.id, provider, env.USER_KEYS_ENCRYPTION_KEY);
    const result = await callBrain(provider, key, roleInstructions(agent.id, agent.instructions), body.prompt.trim());
    return json({ ok: true, agent: { id: agent.id, name: agent.name }, provider, model: result.model, result: result.text });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown_error";
    if (message.includes("_provider_error_401") || message.includes("_provider_error_403")) {
      return json({ error: "invalid_brain_key", provider, message: "The saved API key was rejected. Update it in API Center." }, 422);
    }
    if (message.includes("_provider_error_429")) {
      return json({ error: "provider_rate_limited", provider, message: "The AI provider rate limit or quota was reached. Try again later or check provider billing." }, 429);
    }
    if (message.includes("_provider_error_400")) {
      return json({ error: "provider_bad_request", provider, message: "The AI provider rejected the request. Check the selected model and provider settings.", details: message.slice(0, 220) }, 422);
    }
    console.error("Agent execution failed", { agentId: agent.id, provider, reason: message.slice(0, 180) });
    const details = message.includes("_provider_error_404")
      ? "The selected model or provider endpoint was not found."
      : message.startsWith("empty_provider_response")
        ? "The provider returned an empty response."
        : message.slice(0, 220);
    return json({ error: "agent_execution_failed", provider, message: "The AI provider could not complete this task. Check the saved key, model access, quota, and provider status.", details }, 502);
  }
}
