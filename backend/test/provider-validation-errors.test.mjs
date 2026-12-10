import test from "node:test";
import assert from "node:assert/strict";
import { classifyProviderValidationFailure } from "../src/providers/provider-validation.ts";

test("provider validation identifies saved-key decryption failures", () => {
  const failure = classifyProviderValidationFailure(
    new Error("OperationError"),
    "decrypt"
  );
  assert.equal(failure.code, "credential_decryption_failed");
  assert.equal(failure.status, 500);
  assert.match(failure.message, /Save this provider key again/);
});

test("provider validation identifies invalid server encryption configuration", () => {
  const failure = classifyProviderValidationFailure(
    new Error("USER_KEYS_ENCRYPTION_KEY must decode to exactly 32 bytes"),
    "decrypt"
  );
  assert.equal(failure.code, "encryption_configuration_error");
  assert.equal(failure.status, 503);
});

test("provider validation identifies timeouts separately", () => {
  const failure = classifyProviderValidationFailure(
    Object.assign(new Error("timed out"), { name: "TimeoutError" }),
    "provider_request"
  );
  assert.equal(failure.code, "provider_timeout");
  assert.equal(failure.status, 504);
});

test("provider validation identifies network failures without claiming the key is invalid", () => {
  const failure = classifyProviderValidationFailure(
    new TypeError("fetch failed"),
    "provider_request"
  );
  assert.equal(failure.code, "provider_network_error");
  assert.equal(failure.status, 502);
  assert.match(failure.message, /not been confirmed as invalid/);
});

test("provider validation identifies blocked cross-origin redirects", () => {
  const failure = classifyProviderValidationFailure(
    Object.assign(new Error("redirect blocked"), { name: "ProviderRedirectError" }),
    "provider_request"
  );
  assert.equal(failure.code, "provider_redirect_blocked");
  assert.equal(failure.status, 502);
  assert.match(failure.message, /protect your credential/);
});
