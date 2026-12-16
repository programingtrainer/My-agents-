import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits, wouldShrinkFile, decodeBase64Utf8 } from "../src/github/safe-edit.ts";

test("applyEdits replaces one unique snippet and keeps the rest", () => {
  assert.equal(applyEdits("a<b>c</b>d", [{ find: "<b>c</b>", replace: "<i>x</i>" }]), "a<i>x</i>d");
});
test("applyEdits rejects missing or ambiguous snippets", () => {
  assert.throws(() => applyEdits("abc", [{ find: "z", replace: "y" }]), /find_not_found/);
  assert.throws(() => applyEdits("aa", [{ find: "a", replace: "b" }]), /find_ambiguous/);
  assert.throws(() => applyEdits("abc", []), /edit_invalid/);
});
test("wouldShrinkFile flags big drops only for sizeable files", () => {
  const big = "x".repeat(10000);
  assert.equal(wouldShrinkFile(big, "x".repeat(3000)), true);
  assert.equal(wouldShrinkFile(big, "x".repeat(9000)), false);
  assert.equal(wouldShrinkFile("tiny", ""), false);
});
test("decodeBase64Utf8 handles Arabic and newlines", () => {
  const b64 = Buffer.from("مرحبا\nworld").toString("base64").replace(/(.{10})/g, "$1\n");
  assert.equal(decodeBase64Utf8(b64), "مرحبا\nworld");
});
