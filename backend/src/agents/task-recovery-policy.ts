export function isTransientWorkflowFailure(error: { name?: string; message?: string } | undefined): boolean {
  if (!error || error.name === "NonRetryableError") return false;
  const message = String(error.message || "").toLowerCase();
  return /(?:provider_error_)(?:408|425|429|500|502|503|504)\b|\b(?:408|425|429|500|502|503|504)\b|timeout|timed out|temporarily unavailable|overloaded|fetch failed|connection reset|econnreset|etimedout|network error/i.test(message);
}

export function recoveryErrorCode(error: { name?: string; message?: string } | undefined): string {
  if (!error) return "workflow_error_unknown";
  if (error.name === "NonRetryableError") return "non_retryable_workflow_error";
  const message = String(error.message || "").toLowerCase();
  const providerStatus = message.match(/(?:provider_error_)(408|425|429|500|502|503|504)\b/);
  if (providerStatus) return "provider_http_" + providerStatus[1];
  if (/timeout|timed out/.test(message)) return "workflow_timeout";
  if (/fetch failed|network|connection reset|econnreset|etimedout/.test(message)) return "network_error";
  return "workflow_error";
}
