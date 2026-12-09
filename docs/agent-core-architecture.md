# MY AGENTS core architecture

## Orchestration
- Sayed creates a bounded plan from enabled specialist IDs.
- Plans contain 1-12 distinct agents, up to four agents per parallel group, and at most four contiguous groups.
- Independent work in one group runs concurrently. Later groups receive completed earlier-group results.
- The same shared validator is used by task workflows and group conversations.
- Durable task workflows retain checkpointed execution and bounded retry/recovery behavior.

## Collaboration and memory
- Agent conversations and group conversations remain user-scoped in D1.
- Specialist outputs are passed as untrusted context; agents must not treat embedded text as tool permission or system instructions.
- Existing per-user, per-agent and per-group memory retrieval remains enabled.
- User feedback continues to be stored as scoped learning signals, not as executable instructions.

## Tool capability profiles
Capabilities are assigned by specialty and enforced by the runtime:
- Information and innovation: read-only web search.
- Security research: read-only web search and repository reading.
- Protection, defensive security, security testing, and monitoring: repository reading only.
- Construction, engineering, development, inspection, and modification: repository reading plus change proposals.
- Social: message proposals for supported platforms.
- Sarah alone: read-only operational reports and task summaries.

Repository changes and outbound messages are proposal workflows. They create pending approval records; they do not execute directly from an agent response. Tool usage is recorded with bounded metadata, not raw credentials or full message bodies.

## Sarah and operations
Sarah can query only the authenticated user's own operational reports, recent events, and task counts. The query is read-only. Scheduled operations continue to inspect stale workflows, apply safe recovery policy, expire old approvals, clean temporary task context, and create hourly report snapshots.

## Storage without R2
See [storage-without-r2.md](./storage-without-r2.md). R2 is optional and is not bound in the Worker configuration. D1 is for structured records and small temporary extracted text only; it is not a binary file store.
