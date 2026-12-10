export const OPENAI_MODELS = [
  "gpt-6-luna",
  "gpt-6.1-terra",
  "gpt-6.2-sol",
  "gpt-6.2-astra",
  "gpt-5.4-mini",
  "gpt-5.5",
  "gpt-5.5-pro"
] as const;

export const isAllowedOpenAIModel = (
  model: unknown
): model is typeof OPENAI_MODELS[number] =>
  typeof model === "string" && (OPENAI_MODELS as readonly string[]).includes(model);
