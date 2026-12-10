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

  if (errorName === "ProviderRedirectError") {
    return {
      code: "provider_redirect_blocked",
      message: "The provider redirected the validation request to a different host. The app blocked the redirect to protect your credential.",
      status: 502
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

