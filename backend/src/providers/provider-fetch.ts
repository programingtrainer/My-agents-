export class ProviderRedirectError extends Error {
  readonly targetHost?: string;

  constructor(message: string, targetHost?: string) {
    super(message);
    this.name = "ProviderRedirectError";
    this.targetHost = targetHost;
  }
}

type ProviderFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Follow redirects only while the destination remains on the provider's original
 * origin. Provider credentials must never be forwarded to a different host.
 */
export async function fetchProviderValidationResponse(
  endpoint: string,
  init: RequestInit,
  fetcher: ProviderFetch = fetch
): Promise<Response> {
  const originalUrl = new URL(endpoint);
  let currentUrl = originalUrl;
  let currentInit: RequestInit = { ...init, redirect: "manual" };

  for (let hop = 0; hop <= 3; hop += 1) {
    const response = await fetcher(currentUrl, currentInit);
    if (!REDIRECT_STATUSES.has(response.status)) return response;

    const location = response.headers.get("location");
    if (!location) {
      await response.body?.cancel();
      throw new ProviderRedirectError("Provider returned a redirect without a destination.");
    }

    const nextUrl = new URL(location, currentUrl);
    await response.body?.cancel();

    if (nextUrl.origin !== originalUrl.origin) {
      throw new ProviderRedirectError(
        "Provider redirected to a different host; credentials were not forwarded.",
        nextUrl.hostname
      );
    }

    if (hop === 3) {
      throw new ProviderRedirectError("Provider exceeded the allowed redirect limit.");
    }

    const method = String(currentInit.method || "GET").toUpperCase();
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
      currentInit = { ...currentInit, method: "GET", body: undefined };
    }
    currentUrl = nextUrl;
  }

  throw new ProviderRedirectError("Provider exceeded the allowed redirect limit.");
}
