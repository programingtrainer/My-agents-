import test from "node:test";
import assert from "node:assert/strict";
import { fetchProviderValidationResponse, ProviderRedirectError } from "../src/providers/provider-fetch.ts";

test("provider validation follows same-origin redirects", async () => {
  const calls = [];
  const fetcher = async (input, init) => {
    calls.push({ url: new URL(String(input)).toString(), init });
    if (calls.length === 1) {
      return new Response(null, { status: 307, headers: { location: "/v1/models/" } });
    }
    return new Response("ok", { status: 200 });
  };
  const response = await fetchProviderValidationResponse(
    "https://api.example.test/v1/models",
    { method: "GET", headers: { authorization: "Bearer test-only" } },
    fetcher
  );
  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.redirect, "manual");
  assert.equal(calls[1].url, "https://api.example.test/v1/models/");
  assert.equal(calls[1].init.headers.authorization, "Bearer test-only");
});

test("provider validation never forwards credentials to a cross-origin redirect", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return new Response(null, {
      status: 302,
      headers: { location: "https://attacker.example/collect" }
    });
  };
  await assert.rejects(
    () => fetchProviderValidationResponse(
      "https://api.example.test/v1/models",
      { method: "GET", headers: { authorization: "Bearer test-only" } },
      fetcher
    ),
    error => error instanceof ProviderRedirectError && error.targetHost === "attacker.example"
  );
  assert.equal(calls, 1);
});

test("provider validation limits same-origin redirect loops", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return new Response(null, { status: 302, headers: { location: "/again" } });
  };
  await assert.rejects(
    () => fetchProviderValidationResponse("https://api.example.test/start", {}, fetcher),
    ProviderRedirectError
  );
  assert.equal(calls, 4);
});

test("provider validation changes POST to GET for 303 redirects", async () => {
  const methods = [];
  const fetcher = async (_input, init) => {
    methods.push(init.method);
    return methods.length === 1
      ? new Response(null, { status: 303, headers: { location: "/auth" } })
      : new Response("ok", { status: 200 });
  };
  const response = await fetchProviderValidationResponse(
    "https://api.example.test/auth.test",
    { method: "POST" },
    fetcher
  );
  assert.equal(response.status, 200);
  assert.deepEqual(methods, ["POST", "GET"]);
});
