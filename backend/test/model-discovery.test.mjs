import test from "node:test";
import assert from "node:assert/strict";
import { rankModels, extractModelIds, classifyFailure, shouldTryNextModel, shouldFailover } from "../src/providers/model-discovery.ts";

test("groq ranking skips whisper/guard and prefers versatile llama", () => {
  const ids = ["whisper-large-v3", "meta-llama/llama-guard-4-12b", "llama-3.1-8b-instant", "openai/gpt-oss-20b", "playai-tts"];
  const ranked = rankModels("groq", ids);
  assert.equal(ranked[0], "openai/gpt-oss-20b");
  assert.ok(!ranked.includes("whisper-large-v3") && !ranked.includes("playai-tts"));
  assert.ok(!ranked.some((id) => id.includes("guard")));
});

test("openai ranking excludes embeddings/tts and prefers gpt-4o-mini", () => {
  const ranked = rankModels("openai", ["text-embedding-3-small", "gpt-4o", "gpt-4o-mini", "tts-1", "gpt-image-1", "gpt-4o-mini-tts"]);
  assert.deepEqual(ranked, ["gpt-4o-mini", "gpt-4o"]);
});

test("gemini keeps only generateContent models and strips prefix", () => {
  const ids = extractModelIds("gemini", { models: [
    { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
    { name: "models/text-embedding-004", supportedGenerationMethods: ["embedContent"] },
    { name: "models/gemini-2.5-pro", supportedGenerationMethods: ["generateContent"] }
  ] });
  assert.deepEqual(ids, ["gemini-2.5-flash", "gemini-2.5-pro"]);
  assert.deepEqual(rankModels("gemini", ids).slice(0, 2), ["gemini-2.5-pro", "gemini-2.5-flash"]);
  assert.equal(rankModels("gemini", ["gemini-2.5-flash", "gemini-3-pro-preview", "gemini-2.5-pro", "gemini-3-pro-preview-customtools"])[0], "gemini-3-pro-preview");
});

test("openai-style extraction ignores malformed payloads", () => {
  assert.deepEqual(extractModelIds("openai", null), []);
  assert.deepEqual(extractModelIds("groq", { data: [{ id: "a" }, { nope: 1 }, { id: "b", active: false }] }), ["a"]);
});

test("failure classification", () => {
  assert.equal(classifyFailure("groq_provider_error_404:The model `x` does not exist"), "model_not_found");
  assert.equal(classifyFailure("gemini_provider_error_503:high demand"), "overloaded");
  assert.equal(classifyFailure("openai_provider_error_429:You exceeded your current quota, check billing"), "quota");
  assert.equal(classifyFailure("openai_provider_error_429:Rate limit reached"), "rate_limited");
  assert.equal(classifyFailure("openai_provider_error_401:Incorrect API key"), "invalid_key");
  assert.equal(classifyFailure("empty_provider_response"), "empty");
  assert.equal(classifyFailure("TypeError: fetch failed"), "network");
  assert.equal(shouldTryNextModel("overloaded"), true);
  assert.equal(shouldTryNextModel("quota"), false);
  assert.equal(shouldFailover("quota"), true);
  assert.equal(shouldFailover("bad_request"), false);
});
