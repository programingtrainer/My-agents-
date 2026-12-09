import test from "node:test";
import assert from "node:assert/strict";
import { rankAgentMemoryRows, rankAgentLessonRows } from "../src/agents/memory-ranking.ts";

test("ranks matching memory tags and titles above unrelated high-importance notes", () => {
  const now = Date.parse("2026-12-09T00:00:00.000Z");
  const rows = [
    { id: "a", title: "Python project conventions", content: "Use small functions and tests", tags: "python,testing", importance: 3, updated_at: "2026-12-08T00:00:00.000Z" },
    { id: "b", title: "Travel note", content: "Packing checklist", tags: "travel", importance: 5, updated_at: "2026-12-08T00:00:00.000Z" }
  ];
  const ranked = rankAgentMemoryRows(rows, "Python testing project", now);
  assert.equal(ranked[0].row.id, "a");
});

test("ranks relevant scoped lessons using confidence, recency, and query overlap", () => {
  const now = Date.parse("2026-12-09T00:00:00.000Z");
  const rows = [
    { id: "a", lesson: "For physics explanations, define units before solving", tags: "physics,units", confidence: 0.8, sentiment: "improve", created_at: "2026-12-08T00:00:00.000Z" },
    { id: "b", lesson: "Keep travel answers concise", tags: "travel", confidence: 1, sentiment: "reinforce", created_at: "2026-12-08T00:00:00.000Z" }
  ];
  const ranked = rankAgentLessonRows(rows, "physics units", now);
  assert.equal(ranked[0].row.id, "a");
});
