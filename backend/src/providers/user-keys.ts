import type { Env } from "../index";
import { requireUser } from "../auth/routes";
import { decryptProviderKey, encryptProviderKey, type ProviderId } from "../security/provider-keys";
import { parseDiscordWebhookUrl } from "../security/discord-webhook";
import { isTelegramBotToken } from "../security/telegram-bot";
import { isSlackBotToken } from "../security/slack";

export type ProviderValidationPhase = "decrypt" | "provider_request";

export function classifyProviderValidationFailure(
  error: unknown,
  phase: ProviderValidationPhase
): { code: string; message: string; status: number } {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  const errorMessage = error instanceof Error ? error.message : "";

  if (phase === "decrypt") {
    if (errorMessage.includes("USER_KEYS_ENCRYPTION_KEY")) {
      return {
        code: "encryption_configuration_error",
        message: "The server's secure integration storage configuration is invalid. Contact the app administrator.",
        status: 503
      };
    }
    return {
      code: "credential_decryption_failed",
      message: "The saved credential could not be decrypted. Save this provider key again, then retry validation.",
      status: 500
    };
  }

  if (errorName === "TimeoutError" || errorName === "AbortError") {
    return {
      code: "provider_timeout",
      message: "The provider did not respond before the validation timeout. Retry in a moment.",
      status: 504
    };
  }

  return {
    code: "provider_network_error",
    message: "The Worker could not establish a connection to the provider. The credential has not been confirmed as invalid.",
    status: 502
  };
}

const providers = new Set<ProviderId>([
  "openai", "gemini", "groq", "github", "cloudflare", "huggingface",
  "telegram", "discord", "slack", "notion", "supabase", "firebase",
  "tavily", "resend"
]);

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    }
  });
}

export async function handleUserProviderKeys(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  if (!pathname.startsWith("/v1/providers/keys") && !pathname.startsWith("/v1/providers/validate/")) return null;
  if (!env.DB) return json({ error: "Database is not configured" }, 503);

  const user = await requireUser(request, env);
  if (!user) return json({ error: "Authentication required" }, 401);

  const validateMatch = /^\/v1\/providers\/validate\/([a-z0-9_-]+)$/.exec(pathname);
  if (request.method === "POST" && validateMatch) {
    const provider = validateMatch[1] as ProviderId;
    const supported = new Set<ProviderId>(["openai", "gemini", "groq", "github", "discord", "telegram", "slack"]);
    if (!supported.has(provider)) {
      return json({ error: "Credential validation is not available for this integration" }, 422);
    }
    if (!env.USER_KEYS_ENCRYPTION_KEY) return json({ error: "Secure integration storage is not configured" }, 503);
    const credential = await env.DB.prepare(
      "SELECT encrypted_key, iv FROM user_integrations WHERE user_id = ? AND provider = ?"
    ).bind(user.id, provider).first<{ encrypted_key: string; iv: string }>();
    if (!credential) return json({ error: "No saved credential exists for this integration" }, 404);
    const persistValidation = async (status: "valid" | "rejected" | "rate_limited" | "unavailable") => {
      try {
        await env.DB!.prepare(
          "UPDATE user_integrations SET validation_status = ?, validated_at = ? WHERE user_id = ? AND provider = ?"
        ).bind(status, new Date().toISOString(), user.id, provider).run();
      } catch (error) {
        console.warn("Could not persist provider validation status", error instanceof Error ? error.message : "unknown_error");
      }
    };

    let validationPhase: "decrypt" | "provider_request" = "decrypt";
    try {
      const key = await decryptProviderKey(
        credential.encrypted_key, credential.iv, user.id, provider, env.USER_KEYS_ENCRYPTION_KEY
      );
      let endpoint: string;
      let headers: Record<string, string>;
      if (provider === "openai") {
        endpoint = "https://api.openai.com/v1/models";
        headers = { authorization: "Bearer " + key };
      } else if (provider === "groq") {
        endpoint = "https://api.groq.com/openai/v1/models";
        headers = { authorization: "Bearer " + key };
      } else if (provider === "github") {
        endpoint = "https://api.github.com/user";
        headers = {
          authorization: "Bearer " + key,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "MY-AGENTS-Credential-Validator"
        };
      } else if (provider === "telegram") {
        if (!isTelegramBotToken(key)) {
          await persistValidation("rejected");
          return json({ ok: false, provider, validation: "rejected", message: "Use a valid Telegram bot token." }, 422);
        }
        endpoint = "https://api.telegram.org/bot" + key + "/getMe";
        headers = {};
      } else if (provider === "slack") {
        if (!isSlackBotToken(key)) {
          await persistValidation("rejected");
          return json({ ok: false, provider, validation: "rejected", message: "Use a valid Slack bot token beginning with xoxb-." }, 422);
        }
        endpoint = "https://slack.com/api/auth.test";
        headers = { authorization: "Bearer " + key, "content-type": "application/x-www-form-urlencoded" };
      } else if (provider === "discord") {
        const webhook = parseDiscordWebhookUrl(key);
        if (!webhook) {
          await persistValidation("rejected");
          return json({ ok: false, provider, validation: "rejected", message: "Use a valid Discord webhook URL." }, 422);
        }
        endpoint = webhook.toString();
        headers = {};
      } else {
        endpoint = "https://generativelanguage.googleapis.com/v1beta/models";
        headers = { "x-goog-api-key": key };
      }

      validationPhase = "provider_request";
      const response = await fetch(endpoint, {
        method: provider === "slack" ? "POST" : "GET",
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(8000)
      });
      if (provider === "slack") {
        let slackResult: Record<string, unknown>;
        try { slackResult = await response.json() as Record<string, unknown>; }
        catch {
          await persistValidation("unavailable");
          return json({ ok: false, provider, validation: "unavailable", message: "Slack returned an unreadable validation response." }, 502);
        }
        if (response.status === 429 || slackResult.error === "ratelimited") {
          await persistValidation("rate_limited");
          return json({ ok: false, provider, validation: "rate_limited", message: "Slack rate-limited credential validation." }, 429);
        }
        if (response.status >= 500 || slackResult.error === "service_unavailable") {
          await persistValidation("unavailable");
          return json({ ok: false, provider, validation: "unavailable", message: "Slack is temporarily unavailable; credential validity could not be confirmed." }, 502);
        }
        if (response.ok && slackResult.ok === true) {
          await persistValidation("valid");
          return json({ ok: true, provider, validation: "valid", validatedAt: new Date().toISOString(), message: "Slack bot identity verified. Posting also requires chat:write and access to the selected channel." });
        }
        await persistValidation("rejected");
        return json({ ok: false, provider, validation: "rejected", message: "Slack rejected this bot token. Check that it is an active xoxb bot token." }, 422);
      }
      if (provider === "telegram") {
        let telegramResult: Record<string, unknown>;
        try { telegramResult = await response.json() as Record<string, unknown>; }
        catch {
          await persistValidation("unavailable");
          return json({ ok: false, provider, validation: "unavailable", message: "Telegram returned an unreadable validation response." }, 502);
        }
        if (response.ok && telegramResult.ok === true) {
          await persistValidation("valid");
          return json({
            ok: true,
            provider,
            validation: "valid",
            validatedAt: new Date().toISOString(),
            message: "Telegram accepted the bot token. This does not verify permissions in every chat."
          });
        }
        if (response.status === 429 || telegramResult.error_code === 429) {
          await persistValidation("rate_limited");
          return json({ ok: false, provider, validation: "rate_limited", message: "Telegram rate-limited the validation request." }, 429);
        }
        await persistValidation("rejected");
        return json({ ok: false, provider, validation: "rejected", message: "Telegram rejected this bot token." }, 422);
      }
      if (response.ok) {
        await persistValidation("valid");
        return json({
          ok: true,
          provider,
          validation: "valid",
          validatedAt: new Date().toISOString(),
          message: "Credential accepted by provider. This does not verify every optional permission or feature."
        });
      }
      if (response.status === 401 || response.status === 403 || (provider === "discord" && response.status === 404)) {
        await persistValidation("rejected");
        return json({
          ok: false,
          provider,
          validation: "rejected",
          validatedAt: new Date().toISOString(),
          message: "Provider rejected this credential or its required access."
        }, 422);
      }
      if (response.status === 429) {
        await persistValidation("rate_limited");
        return json({
          ok: false,
          provider,
          validation: "rate_limited",
          validatedAt: new Date().toISOString(),
          message: "Provider rate-limited the validation request. Credential validity could not be confirmed."
        }, 429);
      }
      await persistValidation("unavailable");
      return json({
        ok: false,
        provider,
        validation: "unavailable",
        validatedAt: new Date().toISOString(),
        message: "Provider returned an unexpected response. Credential validity could not be confirmed."
      }, 502);
    } catch (error) {
      await persistValidation("unavailable");
      const failure = classifyProviderValidationFailure(error, validationPhase);
      // Never log or return the credential, request headers, or provider response body.
      console.warn("Provider credential validation failed", {
        provider,
        phase: validationPhase,
        code: failure.code,
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
      return json({
        ok: false,
        provider,
        validation: "unavailable",
        errorCode: failure.code,
        details: "phase=" + validationPhase,
        validatedAt: new Date().toISOString(),
        message: failure.message
      }, failure.status);
    }
  }

  if (request.method === "POST" && pathname === "/v1/providers/keys") {
    if (!env.USER_KEYS_ENCRYPTION_KEY) {
      return json({ error: "Secure integration storage is not configured" }, 503);
    }
    const contentLength = Number(request.headers.get("content-length") || "0");
    if (contentLength > 8192) return json({ error: "Request is too large" }, 413);

    let body: Record<string, unknown>;
    try { body = await request.json() as Record<string, unknown>; }
    catch { return json({ error: "Invalid JSON body" }, 400); }

    if (typeof body.provider !== "string" || !providers.has(body.provider as ProviderId)) {
      return json({ error: "Unsupported integration" }, 400);
    }
    if (typeof body.apiKey !== "string" || body.apiKey.trim().length < 8 || body.apiKey.length > 4096) {
      return json({ error: "Invalid integration credential" }, 400);
    }

    const provider = body.provider as ProviderId;
    try {
      const encrypted = await encryptProviderKey(body.apiKey, user.id, provider, env.USER_KEYS_ENCRYPTION_KEY);
      const now = new Date().toISOString();
      await env.DB.prepare(
        "INSERT INTO user_integrations (user_id, provider, encrypted_key, iv, key_version, updated_at, validation_status, validated_at) VALUES (?, ?, ?, ?, ?, ?, 'unverified', NULL) ON CONFLICT(user_id, provider) DO UPDATE SET encrypted_key = excluded.encrypted_key, iv = excluded.iv, key_version = excluded.key_version, updated_at = excluded.updated_at, validation_status = 'unverified', validated_at = NULL"
      ).bind(user.id, provider, encrypted.ciphertext, encrypted.iv, encrypted.keyVersion, now).run();
      return json({ ok: true, provider, configured: true });
    } catch {
      return json({ error: "Integration credential could not be saved securely" }, 500);
    }
  }

  const match = /^\/v1\/providers\/keys\/([a-z0-9_-]+)$/.exec(pathname);
  if (request.method === "DELETE" && match && providers.has(match[1] as ProviderId)) {
    const provider = match[1] as ProviderId;
    await env.DB.prepare("DELETE FROM user_integrations WHERE user_id = ? AND provider = ?")
      .bind(user.id, provider).run();
    return json({ ok: true, provider, configured: false });
  }

  return json({ error: "Method not allowed" }, 405);
}
