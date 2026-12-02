// Read from screenshot: the instructions Claude gets with the pictures, and reading its reply back.
// Claude fills in one of the library templates; the result opens in that library's editor as a
// draft (src/ScreenshotReader.tsx), so the usual validation runs before anything is saved.
import { customClassTemplate } from './customClass.ts';
import { subclassTemplate } from './customSubclass.ts';
import { spellCollectionTemplate } from './customSpells.ts';
import { isObj, type Result } from './validate.ts';

export type ReadKind = 'spells' | 'subclass' | 'class';

export const READ_KINDS: Record<ReadKind, { noun: string; route: string }> = {
  spells: { noun: 'spell collection', route: '/spells' },
  subclass: { noun: 'subclass', route: '/subclasses' },
  class: { noun: 'class', route: '/classes' },
};

const json = (v: unknown) => JSON.stringify(v, null, 2);

/** The system prompt for a read. */
export function readerInstructions(): string {
  const classTemplate = { ...customClassTemplate(''), subclasses: [] };
  return `You turn pictures of D&D 5e rules (pages from books the user owns, or homebrew) into JSON for a character-sheet app.

Work out what the pictures show:
- one or more spells: kind "spells", a spell collection
- a subclass of some class: kind "subclass"
- a whole class (with or without its subclasses): kind "class"

Then fill in the matching template below, following its _instructions (leave the _instructions key out of your answer). The user will review the result in an editor before saving it, so:
- Copy rules text into descriptions as written on the page.
- Use the numbers the pictures show. Where something isn't shown (levels a cut-off page doesn't cover, a value you can't read), leave the template's default rather than guessing.
- A spell collection's name is the book or source if the pictures show one, otherwise something short and descriptive. Tag spells with the classes the page names.
- A subclass's class is the class name as the page gives it, e.g. "Fighter". Leave ruleset out unless the page says which edition it is for.
- If the pictures don't show D&D rules at all, use kind "none" and an empty document.

Reply with a single JSON object and nothing else:
{"kind": "spells" | "subclass" | "class" | "none", "document": { ...the filled-in template... }}

Spell collection template:
${json(spellCollectionTemplate(''))}

Subclass template:
${json(subclassTemplate())}

Class template:
${json(classTemplate)}`;
}

/** Claude's reply → which library it belongs in and the document as pretty JSON. */
export function parseReaderReply(text: string): Result<{ kind: ReadKind; json: string }> {
  // Tolerate a code fence or a sentence around the object.
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  let raw: unknown;
  try {
    raw = start >= 0 && end > start ? JSON.parse(text.slice(start, end + 1)) : null;
  } catch {
    raw = null;
  }
  if (!isObj(raw)) return { ok: false, errors: ['The reader’s answer wasn’t valid JSON. Try again, or with a clearer screenshot.'] };
  if (raw.kind === 'none') return { ok: false, errors: ['The reader didn’t find a spell, subclass or class in these pictures.'] };
  if (raw.kind !== 'spells' && raw.kind !== 'subclass' && raw.kind !== 'class') {
    return { ok: false, errors: ['The reader’s answer didn’t say whether it found spells, a subclass or a class. Try again.'] };
  }
  if (!isObj(raw.document)) return { ok: false, errors: ['The reader’s answer had no document in it. Try again.'] };
  return { ok: true, value: { kind: raw.kind, json: json(raw.document) } };
}
