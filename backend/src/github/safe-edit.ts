// Pure helpers that keep agent proposals from destroying existing files.
export type TextEdit = { find: string; replace: string };

export function applyEdits(existing: string, edits: TextEdit[]): string {
  if (!Array.isArray(edits) || edits.length < 1 || edits.length > 40) throw new Error("approval_edit_invalid");
  let text = existing;
  for (const edit of edits) {
    if (!edit || typeof edit.find !== "string" || typeof edit.replace !== "string" || !edit.find) throw new Error("approval_edit_invalid");
    const first = text.indexOf(edit.find);
    if (first === -1) throw new Error("approval_edit_find_not_found");
    if (text.indexOf(edit.find, first + edit.find.length) !== -1) throw new Error("approval_edit_find_ambiguous");
    text = text.slice(0, first) + edit.replace + text.slice(first + edit.find.length);
  }
  return text;
}

const bytes = (s: string) => new TextEncoder().encode(s).byteLength;

/** True when replacing `existing` with `next` would throw away most of the file. */
export function wouldShrinkFile(existing: string, next: string): boolean {
  const before = bytes(existing);
  return before >= 1500 && bytes(next) < before * 0.6;
}

export function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}
