import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { Env } from "../index";
import { generateAndStoreReply, type ChatReplyParams } from "./chat";
import { runGroupTurn } from "./groups";

/**
 * Produces an agent's chat reply as a durable workflow, so the answer is completed and stored
 * even when the app is closed or the phone loses connection right after sending.
 */
export class ChatReplyWorkflow extends WorkflowEntrypoint<Env, ChatReplyParams> {
  async run(event: WorkflowEvent<ChatReplyParams>, step: WorkflowStep): Promise<void> {
    await step.do("generate-reply", { retries: { limit: 0, delay: "1 second" }, timeout: "10 minutes" }, async () => {
      const p = event.payload;
      if (p.groupId) await runGroupTurn(this.env, p.userId, p.groupId, p.promptText, p.promptText, p.userMessageId);
      else await generateAndStoreReply(this.env, p);
      return { done: true };
    });
  }
}
