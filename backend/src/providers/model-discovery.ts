// Pure helpers for choosing a working chat model from what the user's own key
// can actually access, plus provider error classification. No network here
// except listModels(), which only receives an already-decrypted key.

export type BrainName = "openai" | "gemini" | "groq" | "deepseek";

const EXCLUDE = /(embed|whisper|tts|transcribe|audio|realtime|image|dall-e|moderation|guard|safeguard|vision-preview|search-preview|computer-use|codex|davinci|babbage|instruct|aqa|imagen|veo|learnlm|robotics|gemma-3n|orpheus|playai|distil-whisper|prompt-guard|compound|deep-research|-live|embedding|tuning|-exp-|preview-tts|native-audio|thinking-exp)/i;

// Highest score wins. Earlier patterns are preferred, newer / bigger first.
const PREFERRED: Record<BrainName, RegExp[]> = {
  openai: [/^gpt-4o-mini$/, /^gpt-4\.1-mini$/, /^gpt-4o$/, /^gpt-4\.1$/, /^gpt-5-mini$/, /^gpt-5/, /^gpt-4o-mini-/, /^gpt-4o-/, /^gpt-4/, /^gpt-3\.5-turbo$/, /^o\d-mini$/],
  gemini: [/^gemini-2\.5-flash$/, /^gemini-2\.0-flash$/, /^gemini-flash-latest$/, /^gemini-2\.5-flash-lite$/, /^gemini-2\.0-flash-lite$/, /^gemini-2\.5-pro$/, /^gemini-.*flash/, /^gemini-.*pro/, /^gemini-/],
  groq: [/^llama-3\.3-70b-versatile$/, /^llama-3\.1-70b-versatile$/, /^openai\/gpt-oss-120b$/, /^openai\/gpt-oss-20b$/, /^meta-llama\/llama-4/, /^llama-3\.1-8b-instant$/, /^qwen/, /^moonshotai\//, /^llama/, /^mixtral/, /^gemma/],
  // Pro is the smartest; Flash is the cheaper default. Legacy aliases come last.
  deepseek: [/^deepseek-v4-pro$/, /^deepseek-flash$/, /^deepseek-v4-flash$/, /^deepseek-chat$/, /^deepseek-reasoner$/]
};

export function extractModelIds(provider: BrainName, payload: unknown): string[] {
  const root = (payload ?? {}) as { data?: unknown; models?: unknown };
  const out: string[] = [];
  if (provider === "gemini") {
    const models = Array.isArray(root.models) ? root.models : [];
    for (const item of models as Array<{ name?: unknown; supportedGenerationMethods?: unknown }>) {
      if (typeof item?.name !== "string") continue;
      const methods = Array.isArray(item.supportedGenerationMethods) ? item.supportedGenerationMethods : [];
      if (!methods.includes("generateContent")) continue;
      out.push(item.name.replace(/^models\//, ""));
    }
  } else {
    const data = Array.isArray(root.data) ? root.data : [];
    for (const item of data as Array<{ id?: unknown; active?: unknown }>) {
      if (typeof item?.id !== "string") continue;
      if (item.active === false) continue;
      out.push(item.id);
    }
  }
  return out;
}

/** Ranked chat-capable model ids, best first. Empty if nothing usable. */
export function rankModels(provider: BrainName, ids: string[]): string[] {
  const patterns = PREFERRED[provider];
  const scored = [...new Set(ids)]
    .filter((id) => !EXCLUDE.test(id))
    .map((id) => {
      const index = patterns.findIndex((p) => p.test(id));
      return { id, rank: index === -1 ? patterns.length : index };
    })
    .filter((m) => m.rank < patterns.length)
    .sort((a, b) => a.rank - b.rank || a.id.length - b.id.length || a.id.localeCompare(b.id));
  return scored.map((m) => m.id);
}

export async function listModels(provider: BrainName, key: string): Promise<string[]> {
  const url = provider === "openai" ? "https://api.openai.com/v1/models"
    : provider === "groq" ? "https://api.groq.com/openai/v1/models"
    : provider === "deepseek" ? "https://api.deepseek.com/models"
    : "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200";
  const headers: Record<string, string> = provider === "gemini" ? { "x-goog-api-key": key } : { authorization: "Bearer " + key };
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(provider + "_provider_error_" + response.status + ":models_list_failed");
  return extractModelIds(provider, await response.json());
}

export type ProviderFailure =
  | "invalid_key" | "quota" | "rate_limited" | "model_not_found" | "overloaded" | "bad_request" | "network" | "empty" | "unknown";

/** Classify an error thrown by callBrain ("<provider>_provider_error_<status>:<msg>"). */
export function classifyFailure(message: string): ProviderFailure {
  const m = message.toLowerCase();
  if (m.startsWith("empty_provider_response")) return "empty";
  const status = /_provider_error_(\d{3})/.exec(m)?.[1];
  if (!status) return /fetch|network|timeout|abort|typeerror/.test(m) ? "network" : "unknown";
  if (status === "401" || status === "403") return /quota|billing|permission_denied.*(project|api has not)/.test(m) ? "quota" : "invalid_key";
  if (status === "404") return "model_not_found";
  if (status === "429") return /insufficient_quota|exceeded your current quota|billing|credit|quota exceeded|resource_exhausted.*quota/.test(m) ? "quota" : "rate_limited";
  if (status === "400") return /model|not found|not supported|decommissioned/.test(m) ? "model_not_found" : "bad_request";
  if (Number(status) >= 500) return "overloaded";
  return "unknown";
}

/** Whether trying another model on the same provider may help. */
export function shouldTryNextModel(kind: ProviderFailure): boolean {
  return kind === "model_not_found" || kind === "overloaded" || kind === "rate_limited" || kind === "empty";
}

/** Whether another configured provider should be tried. */
export function shouldFailover(kind: ProviderFailure): boolean {
  return kind !== "bad_request";
}

const MESSAGES: Record<ProviderFailure, string> = {
  invalid_key: "مفتاح المزود مرفوض. حدّثه من API Center.",
  quota: "رصيد/حصة حساب المزود خلصت (Billing أو Credits). اشحن الحساب أو غيّر المزود.",
  rate_limited: "المزود مشغول بسبب كثرة الطلبات. حاول بعد شوية.",
  model_not_found: "المفتاح مفيهوش صلاحية لأي موديل شغال عند المزود.",
  overloaded: "المزود تحت ضغط عالي دلوقتي. حاول تاني بعد شوية.",
  bad_request: "المزود رفض الطلب. راجع إعدادات المزود.",
  network: "مقدرتش أوصل للمزود (شبكة).",
  empty: "المزود رجّع رد فاضي.",
  unknown: "المزود مقدرش يكمل الطلب."
};
export function failureMessage(kind: ProviderFailure): string { return MESSAGES[kind]; }
