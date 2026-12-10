import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedOpenAIModel } from "../src/providers/model-catalog.ts";

test("router accepts only the OpenAI models exposed in the app", () => {
  for (const model of [
    "gpt-6-luna",
    "gpt-6.1-terra",
    "gpt-6.2-sol",
    "gpt-6.2-astra",
    "gpt-5.4-mini",
    "gpt-5.5",
    "gpt-5.5-pro"
  ]) assert.equal(isAllowedOpenAIModel(model), true, model);
});

test("router rejects unknown, empty, and non-string model values", () => {
  for (const model of ["gpt-6.2-unknown", "", null, undefined, 42, {}]) {
    assert.equal(isAllowedOpenAIModel(model), false);
  }
});
