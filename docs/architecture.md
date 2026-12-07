# Architecture

## High-level request flow

1. The Android app authenticates with the backend.
2. The user selects an agent and submits a task.
3. The backend checks the user's session, the agent's allowed tools and integration permissions.
4. The orchestrator selects an enabled AI provider through a common provider interface.
5. The backend returns the result to the app.
6. Any external action must be presented for user approval before execution.

## Backend areas

- `auth/`: authentication, sessions and rate limiting
- `api/`: validated HTTP endpoints
- `orchestrator/`: task lifecycle and agent dispatch
- `providers/`: OpenAI, Gemini and Groq adapters
- `permissions/`: per-agent and per-integration authorization
- `integrations/`: external service adapters
- `audit/`: security and action audit events

## Agent definitions

Each agent should have a separate definition containing:

- Stable ID, display name and center
- System instructions
- Provider/model preference
- Allowed tools and integrations
- Permission requirements
- Whether approval is required

Agent definitions are configuration, not independent API credentials or separate deployed services.

## Secret handling

Provider keys belong only in Cloudflare Worker secrets. The Android app must never receive provider keys. Do not commit real keys, print them in logs, or include them in error messages.
