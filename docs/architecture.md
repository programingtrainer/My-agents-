# Architecture

## High-level request flow

1. The Android app authenticates with the Worker (email/password, Google, or Boss passcode) and receives an opaque bearer session.
2. The user selects an agent or group and submits a task (`/v1/tasks`).
3. The Worker verifies the session, the agent's allowed tools and the user's integration permissions.
4. The planner and intent classifier decide how to run the task; long-running work executes in a Cloudflare Workflow (`TaskWorkflow`) with retries and recovery.
5. The provider router picks OpenAI, Gemini, Groq or DeepSeek and calls it with the **user's own decrypted key**.
6. Results, steps, memories and audit events are stored in D1 and returned to the app.
7. Any external or consequential action (GitHub write, Telegram, Discord, Slack) is created as a pending approval and runs only after the user approves it.

## Backend layout (`backend/src/`)

| Directory | Responsibility |
| --- | --- |
| `auth/` | Email/password accounts, Google OAuth, Boss passcodes, sessions |
| `agents/` | Registry (70 agents), planner, intent, runner, workflow, tasks, memory, ranking, learning, groups, chat, operations reports, recovery policy |
| `providers/` | Router, per-user key storage, key validation, safe provider fetch |
| `github/` | Repository access and approval-gated writes |
| `security/` | AES-256-GCM key encryption, Telegram/Discord/Slack safeguards |
| `site.ts` | Account portal served at `/` |
| `index.ts` | Worker entry point: routing and scheduled monitoring (cron every 5 minutes and hourly) |

## Agent definitions

Each agent in `agents/registry.ts` has a stable ID, name, group, center, instructions, provider preference, allowed tools, and `requiresApproval` / `enabled` flags. Agents are configuration, not separate services or credentials.

Centers: `chief_agent` (1), `secretariat` (1), `group_center` (40), `innovation_center` (13), `special_operations` (15).

## Data

Cloudflare D1 holds accounts, sessions, encrypted provider keys, tasks, steps, memories, approvals, group chats, tool audit and operations reports. Schema changes live in `backend/migrations/` (numbered, forward-only). Note that two historical files share the `0006_` prefix; both are already applied and must not be edited.

## Secret handling

Provider keys are stored encrypted per user and never sent to the Android app. Worker secrets (`USER_KEYS_ENCRYPTION_KEY`, `GOOGLE_CLIENT_SECRET`) are managed with Wrangler. Do not commit real keys, print them in logs, or include them in error messages.
