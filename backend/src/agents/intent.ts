export type LeadershipRecipient = "chief_sayed" | "secretary_sarah";

/**
 * The chat endpoint appends the latest message after this marker. Accept both
 * the real newline and the legacy escaped-newline representation so history
 * can never be mistaken for the current request.
 */
export function extractLatestUserRequest(prompt: string): string {
  const markers = ["New user message:\n", "New user message:\\n"];
  let markerIndex = -1;
  let markerLength = 0;
  for (const marker of markers) {
    const index = prompt.lastIndexOf(marker);
    if (index > markerIndex) {
      markerIndex = index;
      markerLength = marker.length;
    }
  }
  return (markerIndex >= 0 ? prompt.slice(markerIndex + markerLength) : prompt).trim();
}

function isCapabilityQuestion(request: string): boolean {
  const value = request.trim().toLowerCase();
  return (
    /^(?:يا\s*)?(?:سيد|سارة)?\s*[،,]?\s*(?:(?:انت|إنت)\s*)?(?:قادر|قادرة|تقدر|تستطيع)(?:\s|[؟?]|$)/i.test(value) ||
    /^(?:هل\s+)?(?:(?:انت|إنت)\s+)?(?:تقدر|تستطيع|قادر|قادرة)\s+(?:تتواصل|تكلم|تبعث|تراسل|تساعد|تنفذ)/i.test(value) ||
    /^(?:are you able to|can you communicate|can you contact|can you talk to|do you have the ability to)\b/i.test(value)
  );
}

/**
 * Conservative action detection: only clear imperative or explicit "I want
 * you to..." requests create durable tasks. Questions and conversational
 * references stay in the normal LLM chat path.
 */
export function isExplicitExecutionRequest(prompt: string): boolean {
  const request = extractLatestUserRequest(prompt);
  const value = request.toLowerCase().trim();
  if (!value || isCapabilityQuestion(value)) return false;
  if (/^(?:اعمل|أعمل)\\s+(?:ايه|إيه|ماذا|ازاي|إزاي)(?:\\s|[؟?]|$)/i.test(value)) return false;

  const englishAction = "(?:build|implement|fix|debug|develop|create|write|update|refactor|test|prepare|research|investigate|review|inspect|audit)";
  const arabicAction = "(?:نفذ|اعمل|صلح|ظبط|ابني|ابنِ|أنشئ|انشئ|طور|اكتب|جهز|راجع|حلل|افحص|اختبر|ابحث)";
  const arabicInfinitive = "(?:تنفذ|تعمل|تصلح|تظبط|تبني|تنشئ|تطور|تكتب|تجهز|تراجع|تحلل|تختبر|تبحث|تفحص)";

  if (new RegExp("^(?:please\\s+)?" + englishAction + "\\b", "i").test(value)) return true;
  if (new RegExp("\\b(?:i need you to|please|could you|can you|would you)\\s+" + englishAction + "\\b", "i").test(value)) return true;
  if (new RegExp("^(?:(?:يا\\s*)?(?:سيد|سارة)[،,\\s]*)?(?:من فضلك\\s*)?" + arabicAction + "(?:\\s|$)", "i").test(value)) return true;
  if (new RegExp("^(?:عاوزك|عايزك|محتاجك)\\s*(?:أن|ان)?\\s*" + arabicInfinitive + "(?:\\s|$)", "i").test(value)) return true;
  return false;
}

/**
 * A mention or capability question is not a handoff. Require an explicit
 * imperative or an explicit "I want you to..." instruction.
 */
export function detectLeadershipRecipient(prompt: string, senderId: string): LeadershipRecipient | null {
  const request = extractLatestUserRequest(prompt);
  const value = request.trim().toLowerCase();
  if (!value || isCapabilityQuestion(value)) return null;

  const arabicCommand = /^(?:(?:يا\s*)?(?:سيد|سارة)[،,\s]*)?(?:من فضلك\s*)?(?:كلم|كلّم|بلغ|قول|ابعث|ابعت|ابعتي|ارسلي|راسل|تواصل مع)\s+/i;
  const arabicExplicit = /^(?:عاوزك|عايزك|محتاجك)\s+(?:تكلم|تكلمي|تبلغ|تقول|تبعت|تبعتي|ترسل|تتواصل مع|تراسل)\s+/i;
  const englishCommand = /^(?:(?:please|i want you to|i need you to)\s+)?(?:message|tell|ask|contact|notify|send|talk to)\b/i;
  if (!arabicCommand.test(value) && !arabicExplicit.test(value) && !englishCommand.test(value)) return null;

  if (senderId === "chief_sayed" && /\bsarah\b|سارة/i.test(request)) return "secretary_sarah";
  if (senderId === "secretary_sarah" && /\bsayed\b|\bchief_sayed\b|سيد/i.test(request)) return "chief_sayed";
  return null;
}
