const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "have", "your", "you", "are",
  "was", "were", "will", "would", "could", "should", "about", "into", "when", "what",
  "where", "which", "then", "than", "also", "just", "على", "من", "في", "عن", "الى",
  "إلى", "ده", "دي", "دا", "هو", "هي", "كان", "مع", "كل", "بعد", "قبل", "ايه",
  "إيه", "ازاي", "كيف", "هذا", "هذه", "ذلك", "التي", "الذي", "هناك", "انا", "أنا"
]);

function terms(value: string): Set<string> {
  return new Set((value.toLocaleLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu) || [])
    .filter((word) => !STOP_WORDS.has(word)).slice(0, 100));
}

export type MemoryCandidate = {
  id: string;
  title: string;
  content: string;
  tags: string;
  importance: number;
  updated_at: string;
};

export type LessonCandidate = {
  id: string;
  scope_type: string;
  scope_id: string;
  lesson: string;
  sentiment: string;
  tags: string;
  confidence: number;
  created_at: string;
};

export function rankAgentMemoryRows<T extends MemoryCandidate>(rows: T[], prompt: string, nowMs = Date.now()): Array<{ row: T; score: number; overlap: number }> {
  const queryTerms = terms(prompt);
  return rows.map((row) => {
    const titleTerms = terms(row.title);
    const contentTerms = terms(row.content);
    const tagTerms = terms(row.tags.replace(/[,;|]/g, " "));
    let overlap = 0;
    let titleOverlap = 0;
    let tagOverlap = 0;
    for (const word of queryTerms) {
      if (contentTerms.has(word) || titleTerms.has(word) || tagTerms.has(word)) overlap++;
      if (titleTerms.has(word)) titleOverlap++;
      if (tagTerms.has(word)) tagOverlap++;
    }
    const updatedAt = Date.parse(row.updated_at);
    const ageDays = Number.isFinite(updatedAt) ? Math.max(0, (nowMs - updatedAt) / 86400000) : 365;
    const recency = ageDays <= 7 ? 1.2 : ageDays <= 30 ? 0.8 : ageDays <= 90 ? 0.35 : 0;
    const score = overlap * 2.2 + titleOverlap * 1.5 + tagOverlap * 2.5 + row.importance * 0.35 + recency;
    return { row, score, overlap };
  }).filter((item) => queryTerms.size === 0 || item.overlap > 0 || item.row.importance >= 4)
    .sort((a, b) => b.score - a.score || b.row.updated_at.localeCompare(a.row.updated_at))
    .slice(0, 5);
}

export function rankAgentLessonRows(rows: LessonCandidate[], prompt: string, nowMs = Date.now()) {
  const queryTerms = terms(prompt);
  return rows.map((row) => {
    const lessonTerms = terms(row.lesson);
    const tagTerms = terms(row.tags.replace(/[,;|]/g, " "));
    let overlap = 0;
    let tagOverlap = 0;
    for (const word of queryTerms) {
      if (lessonTerms.has(word) || tagTerms.has(word)) overlap++;
      if (tagTerms.has(word)) tagOverlap++;
    }
    const createdAt = Date.parse(row.created_at);
    const ageDays = Number.isFinite(createdAt) ? Math.max(0, (nowMs - createdAt) / 86400000) : 365;
    const recency = ageDays <= 14 ? 0.8 : ageDays <= 60 ? 0.4 : 0;
    const score = overlap * 2.5 + tagOverlap * 2 + Math.max(0, Math.min(1, row.confidence)) * 2 + recency;
    return { row, score, overlap };
  }).sort((a, b) => b.score - a.score || b.row.created_at.localeCompare(a.row.created_at))
    .slice(0, 5);
}
