<div align="center">

# MY AGENTS

**A native Android multi-agent assistant platform powered by Cloudflare Workers.**

[![Backend Typecheck](https://github.com/programingtrainer/my-agents-/actions/workflows/backend-typecheck.yml/badge.svg)](https://github.com/programingtrainer/my-agents-/actions/workflows/backend-typecheck.yml)
[![Deploy Worker](https://github.com/programingtrainer/my-agents-/actions/workflows/deploy-worker.yml/badge.svg)](https://github.com/programingtrainer/my-agents-/actions/workflows/deploy-worker.yml)
[![Android APK](https://github.com/programingtrainer/my-agents-/actions/workflows/android-apk.yml/badge.svg)](https://github.com/programingtrainer/my-agents-/actions/workflows/android-apk.yml)

</div>

MY AGENTS lets a user ("the Boss") delegate work to a team of 70 specialised AI agents through a native Android app. Every consequential or external action goes through an explicit approval step and is audited. Provider credentials never leave the backend.

## Highlights

- **70 agents in 15 groups**, organised into command centers (chief agent, secretariat, group centers, innovation center, special operations).
- **Multi-provider routing** across OpenAI, Google Gemini and Groq using each user's own, encrypted keys.
- **Approval-first actions**: GitHub writes, Telegram, Discord and Slack actions require explicit user approval.
- **Durable task execution** with Cloudflare Workflows, retries, recovery policy and scheduled monitoring.
- **Agent memory and continuous learning**: scoped memories, user-rated lessons, and automatic self-reflection after every task so agents improve over time.
- **Expert playbooks**: shared operating principles (understand, plan, use tools, verify) plus a specialised playbook per agent group and for the two leaders.
- **Group chat** between agents and operations reports.
- **Account portal** (email/password and Google sign-in) served directly by the Worker.

## Architecture

```
┌──────────────────┐   HTTPS + bearer session   ┌─────────────────────────────┐
│  Android app     │ ─────────────────────────▶ │  Cloudflare Worker (API)    │
│  Kotlin/Compose  │                            │  auth · agents · approvals  │
└──────────────────┘                            │  providers · memory · cron  │
                                                └───────┬───────────┬─────────┘
                                                        │           │
                                             ┌──────────▼───┐  ┌────▼─────────────┐
                                             │ Cloudflare D1│  │ Cloudflare       │
                                             │ (SQL, 23     │  │ Workflows        │
                                             │ migrations)  │  │ (task execution) │
                                             └──────────────┘  └──────────────────┘
                                                        │
                                       OpenAI · Gemini · Groq · GitHub · Telegram · Discord · Slack
```

| Path | Purpose |
| --- | --- |
| `android/` | Native Android app (Kotlin, Jetpack Compose, Arabic/English with RTL, Android Keystore session storage) |
| `backend/src/auth/` | Email/password, Google OAuth and Boss passcode flows |
| `backend/src/agents/` | Agent registry, planner, runner, workflow, memory, learning, groups, operations |
| `backend/src/providers/` | Provider router, per-user keys, validation, safe fetch |
| `backend/src/github/` | Repository access and approval-gated GitHub writes |
| `backend/src/security/` | Key encryption (AES-256-GCM), Telegram/Discord/Slack safeguards |
| `backend/migrations/` | D1 schema migrations |
| `backend/test/` | Unit tests (Node test runner) |
| `docs/` | Architecture, authentication, security and status documentation |

See [docs/architecture.md](docs/architecture.md) for the detailed request flow.

## Getting started

### Prerequisites

- Node.js 22+
- A Cloudflare account with D1 enabled
- JDK 17 and Android Studio (only for the Android app)

### Backend

```bash
cd backend
npm install
cp .dev.vars.example .dev.vars   # fill in local secrets
npm run typecheck
npm test
npm run dev                      # starts wrangler dev
```

Create your own D1 database and update `database_id` in `backend/wrangler.toml`, then apply migrations:

```bash
npx wrangler d1 create my-agents-db
npx wrangler d1 migrations apply my-agents-db --local
```

### Required configuration

| Name | Type | Description |
| --- | --- | --- |
| `USER_KEYS_ENCRYPTION_KEY` | secret | Key used to encrypt per-user provider credentials (AES-256-GCM) |
| `GOOGLE_CLIENT_ID` | var | Google OAuth web client ID |
| `GOOGLE_CLIENT_SECRET` | secret | Google OAuth client secret |
| `GOOGLE_REDIRECT_URI` | var | Exact callback URL, `https://<worker-host>/v1/auth/google/callback` |
| `APP_ENV` | var | `production` or `preview` |
| `OPENAI_MODEL`, `GEMINI_MODEL`, `GROQ_MODEL` | var (optional) | Override the default model per provider, e.g. a stronger model for better answers |

Set secrets with `npx wrangler secret put <NAME>`. Never commit real values.

### Android

```bash
gradle :android:app:assembleDebug -PAPI_BASE_URL=https://<your-worker-host>
```

The APK is also built by the **Android APK** workflow and uploaded as an artifact.

## API overview

| Area | Endpoints |
| --- | --- |
| Health | `GET /health` |
| Auth | `/v1/auth/register`, `/login`, `/logout`, `/me`, `/google/start`, `/google/callback` |
| Boss passcode | `/v1/boss-passcode`, `/status`, `/login` |
| Providers | `/v1/providers/status`, `/keys`, `/validate/:provider`, `/v1/router` |
| Agents | `/v1/agents`, `/v1/agents/tool-runs` |
| Tasks & groups | `/v1/tasks`, `/v1/groups` |
| Memory | `/v1/memory`, `/v1/memory/lessons` |
| Approvals | `/v1/approvals` |
| GitHub | `/v1/github/repositories` |
| Operations | `/v1/operations/reports`, `/reports/latest` |

All endpoints except `/health`, the portal and the auth entry points require an authenticated session.

## Security

- Provider keys are encrypted with AES-256-GCM and are never returned to clients.
- Passwords use salted PBKDF2-HMAC-SHA-256; only hashes of session tokens are stored.
- The account ID comes only from the verified session, never from client input.
- All SQL uses prepared statements with bound parameters.
- External actions require approval and are audited.

Read [SECURITY.md](SECURITY.md) and [docs/provider-key-security.md](docs/provider-key-security.md). To report a vulnerability, follow the process in `SECURITY.md`.

## CI/CD

| Workflow | Trigger | What it does |
| --- | --- | --- |
| Backend Typecheck | push / PR on `backend/**` | TypeScript typecheck and unit tests |
| Deploy Worker | push to `main` on `backend/**` | Applies D1 migrations and deploys the Worker |
| Android APK | push / PR on Android or backend | Builds the debug APK |

Deployment needs the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Documentation

- [Architecture](docs/architecture.md)
- [Agent core architecture](docs/agent-core-architecture.md)
- [Authentication](docs/authentication.md)
- [Provider key security](docs/provider-key-security.md)
- [Storage without R2](docs/storage-without-r2.md)
- [Implementation status](docs/implementation-status.md)
- [Roadmap](docs/development-roadmap.md)
- [Contributing](CONTRIBUTING.md)

## Responsible use

Security-related agents are limited to defensive work on resources the user owns or is explicitly authorised to test.

---

<div dir="rtl">

## نبذة بالعربي

**MY AGENTS** منصة مساعدين أذكياء (70 وكيل) من خلال تطبيق أندرويد أصلي، والباكند شغال على Cloudflare Workers. أي إجراء خارجي بيحتاج موافقة صريحة من المستخدم وبيتسجل في سجل التدقيق، ومفاتيح مزودي الذكاء الاصطناعي بتتخزن مشفرة على السيرفر فقط ولا توصل للتطبيق أبدًا.

</div>
