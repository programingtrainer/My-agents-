# MY AGENTS

MY AGENTS is a native Android multi-agent assistant platform.

## Technology

- Android: Kotlin + Jetpack Compose
- Backend: Cloudflare Workers
- Data: Cloudflare D1
- File storage: Cloudflare R2 (when needed)
- Coordination: Durable Objects (when needed)
- Source control: GitHub

## Architecture

- `android/`: native Android application
- `backend/`: API, authentication, agent orchestration, provider adapters and authorization
- `agents/`: independent agent definitions grouped by center
- `docs/`: architecture, security and setup documentation

## AI providers

The backend will support OpenAI, Google Gemini and Groq through a provider interface. Provider credentials must be configured as server-side secrets. Never place real API keys in this repository, Android resources, app assets, logs, or client-side configuration.

## Security principles

- Keep provider credentials on the backend only.
- Apply least-privilege access to integrations and tools.
- Require user approval before agents perform external or consequential actions.
- Request Android permissions only when a feature needs them, and explain why first.
- Keep cybersecurity features limited to defensive and explicitly authorized environments.

## Project status

Initial repository foundation. Authentication, provider routing, agent execution and Android screens are not yet implemented.
