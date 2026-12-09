# Storage strategy without paid R2

MY AGENTS must remain usable without a paid Cloudflare object-storage service.

## Current supported mode

- D1 remains the source of truth for task metadata, workflow checkpoints, memory, feedback, approvals, and operational events.
- The existing `agent_task_context` table stores **small extracted text context only**. The task API enforces an 8,000-character limit for this field.
- Text context is attached to a task, read by the Durable Workflow, and removed after terminal completion/failure or by the scheduled 24-hour cleanup.
- This mode does not require an R2 bucket, an R2 binding, or a billing-enabled object-storage account.

## Explicit limitations

This is not a general binary-file store. Do not put base64-encoded PDFs, images, audio, video, archives, or arbitrary binary payloads into D1 task context. That would inflate database rows, consume D1 storage/egress, and make workflow payload handling unreliable.

Until a storage provider is available, the product should:
1. Accept only bounded text extracted on the client from supported text documents.
2. Tell the user clearly when a file type cannot be processed in the no-R2 mode.
3. Keep the original file on the user's device; send only the extracted text needed for the task.
4. Keep task context temporary and user-scoped, as the current workflow does.

## Future-compatible design

If object storage becomes available later, introduce an optional storage adapter behind a capability check. R2 must remain optional: deployments without the binding should continue to run in text-only attachment mode. Never make app startup or task execution depend on R2 being configured.
