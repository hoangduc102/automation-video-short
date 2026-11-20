import { flattenData, type Script } from '../domain/script.ts';
import { editSheetLines, SHORTENED_NOTE } from './edit-sheet.ts';

/**
 * Reading the operator's reply to an Edit Sheet (ADR-0010 §2) and applying it to the script.
 * Only keys of the current script's Edit Sheet are accepted; the result of `applyEdits` still
 * has to pass Zod, the Layer 1 Check and Layer 2 before it replaces the script.
 */

/** A field the operator's reply changes, with the reply line its key is on (1-based). */
export interface EditLine {
  key: string;
  value: string;
  line: number;
}

/** One reason an edit is refused, at a reply line and Edit Sheet key when known. */
export interface EditError {
  line: number | null;
  key: string | null;
  message: string;
}

export type ParsedEdit = { ok: true; edits: EditLine[] } | { ok: false; errors: EditError[] };

/**
 * `key: value` at the start of a line; a key starts with a lowercase letter or `_`. A URL
 * (`https://…`) is never a key.
 */
const KEY_LINE = /^\s*([a-z_][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*)\s*:(?!\/\/)(.*)$/;
const SCENE_KEY = /^(?:scene|headline|data)(\d+)(?:\.|$)/;
/** Names that can only be meant as an Edit Sheet key, never as text. */
const SHEET_NAMES = /^(?:title|hook|closing_question|description|tags|claims?)(?:$|[._\d])/;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
/** Keys whose value may be emptied. */
const OPTIONAL_KEYS = new Set(['description', 'tags']);
const NUMBER = /^-?\d+(?:\.\d+)?$/;

interface Entry {
  key: string;
  parts: string[];
  line: number;
}

/**
 * Parses the operator's reply against the current script: only keys of its Edit Sheet, each
 * at most once; a line that does not start with a key continues the value above it (joined
 * by a space, by a comma in `tags`, or by a line break in `description`). Inside the
 * multi-line `description`, a `word:` line is text unless the word can only be an Edit Sheet
 * key, so a description copied back from the sheet parses as it was. Unknown keys, prototype
 * paths, raw JSON, scenes that do not exist (the scene count is fixed in v1) and a non-number
 * for a numeric data leaf are refused. Values are kept as typed, apart from trimming.
 */
export function parseEditReply(text: string, script: Script): ParsedEdit {
  if (/^\s*[{[]/.test(text)) {
    return { ok: false, errors: [{ line: 1, key: null, message: 'raw JSON is not accepted; send key: value lines from the Edit Sheet' }] };
  }
  const sheet = sheetMap(script);
  const numericLeaves = new Set(
    script.scenes.flatMap((scene, i) =>
      flattenData(scene.data)
        .filter((leaf) => typeof leaf.value === 'number')
        .map((leaf) => `data${i + 1}.${leaf.path}`),
    ),
  );
  const errors: EditError[] = [];
  const entries: Entry[] = [];
  let current: Entry | null = null;
  // After a refused key line, its continuation lines are not reported again.
  let skipping = false;

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const match = KEY_LINE.exec(raw);
    const key = match?.[1];
    const refusal =
      key === undefined
        ? null
        : entries.some((entry) => entry.key === key)
          ? `${key} is given twice; send each key once`
          : keyRefusal(key, sheet, script.scenes.length);
    const descriptionText = current?.key === 'description' && key !== undefined && refusal !== null && !looksLikeSheetKey(key);
    if (match && key !== undefined && !descriptionText) {
      if (refusal !== null) {
        errors.push({ line, key, message: refusal });
        current = null;
        skipping = true;
        return;
      }
      current = { key, parts: [match[2]!], line };
      entries.push(current);
      skipping = false;
      return;
    }
    if (current === null) {
      if (!skipping && raw.trim() !== '') {
        errors.push({ line, key: null, message: 'the line does not start with a key such as "title:"; copy the line from the Edit Sheet' });
      }
      return;
    }
    if (raw.trim() === '' && current.key !== 'description') return;
    current.parts.push(raw);
  });

  const edits: EditLine[] = [];
  for (const entry of entries) {
    const value =
      entry.key === 'description'
        ? entry.parts.map((part) => part.trimEnd()).join('\n').trim()
        : entry.parts
            .map((part) => part.trim())
            .filter((part) => part !== '')
            .join(entry.key === 'tags' ? ', ' : ' ');
    if (value === '' && !OPTIONAL_KEYS.has(entry.key)) {
      errors.push({ line: entry.line, key: entry.key, message: `the value of ${entry.key} is empty; fields and scenes cannot be removed` });
    } else if (value.includes(SHORTENED_NOTE)) {
      errors.push({
        line: entry.line,
        key: entry.key,
        message: 'the Edit Sheet shortened this value; send the full new value without the note',
      });
    } else if (entry.key.startsWith('data') && /^[{[]/.test(value)) {
      errors.push({ line: entry.line, key: entry.key, message: 'raw JSON is not accepted; give one value per data line' });
    } else if (numericLeaves.has(entry.key) && !NUMBER.test(value)) {
      errors.push({ line: entry.line, key: entry.key, message: `${entry.key} takes a number, such as 16 or 2.5` });
    } else {
      edits.push({ key: entry.key, value, line: entry.line });
    }
  }
  if (errors.length > 0) return { ok: false, errors: errors.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)) };
  if (edits.length === 0) return { ok: false, errors: [{ line: null, key: null, message: 'the reply has no key: value line to change' }] };
  return { ok: true, edits };
}

/** Why a key-shaped line is refused, or null when the key is on the Edit Sheet. */
function keyRefusal(key: string, sheet: ReadonlyMap<string, string>, sceneCount: number): string | null {
  if (key.split('.').some((segment) => FORBIDDEN_SEGMENTS.has(segment))) return `the path ${key} is not allowed`;
  if (sheet.has(key)) return null;
  const scene = SCENE_KEY.exec(key);
  if (scene && (Number(scene[1]) < 1 || Number(scene[1]) > sceneCount)) {
    return `scene ${scene[1]} does not exist; the script has ${sceneCount} scenes, and scenes cannot be added or removed`;
  }
  if (/^claims?(?:\d|\.|_|$)/.test(key)) return 'claims cannot be edited; if a claim is wrong, press Loại (Reject)';
  return `unknown key ${key}; use only the keys on the Edit Sheet (to continue the line above, do not start a line with "word:")`;
}

/** A key no description text would start with: a sheet field, a scene key or a prototype path. */
function looksLikeSheetKey(key: string): boolean {
  return SHEET_NAMES.test(key) || SCENE_KEY.test(key) || key.split('.').some((segment) => FORBIDDEN_SEGMENTS.has(segment));
}

function sheetMap(script: Script): Map<string, string> {
  return new Map(editSheetLines(script).map((line) => [line.key, line.value]));
}

/**
 * The edits that really change the script, compared with `same` (normalized comparison). Each
 * edit is applied and read back as the sheet shows it, so `16.0` for the number 16, or tags
 * spaced differently, are no change.
 */
export function changedEdits(script: Script, edits: readonly EditLine[], same: (a: string, b: string) => boolean): EditLine[] {
  const sheet = sheetMap(script);
  return edits.filter((edit) => !same(sheet.get(edit.key)!, sheetMap(applyEdits(script, [edit])).get(edit.key)!));
}

/** The current value of each key, as the Edit Sheet shows it. */
export function sheetValues(script: Script, keys: readonly string[]): Record<string, string> {
  const sheet = sheetMap(script);
  return Object.fromEntries(keys.map((key) => [key, sheet.get(key)!]));
}

/** A copy of the script with the edits applied; it still has to pass Zod and verification. */
export function applyEdits(script: Script, edits: readonly EditLine[]): Script {
  const next = structuredClone(script);
  for (const { key, value } of edits) {
    const scene = /^(scene|headline)(\d+)$/.exec(key);
    const data = /^data(\d+)\.(.+)$/.exec(key);
    if (key === 'title' || key === 'hook' || key === 'closing_question' || key === 'description') next[key] = value;
    else if (key === 'tags') {
      next.tags = value
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => tag !== '');
    } else if (scene) {
      const target = next.scenes[Number(scene[2]) - 1]!;
      if (scene[1] === 'scene') target.narration = value;
      else target.headline = value;
    } else if (data) setLeaf(next.scenes[Number(data[1]) - 1]!.data, data[2]!.split('.'), value);
    else throw new Error(`applyEdits: ${key} is not an Edit Sheet key`);
  }
  return next;
}

/** Sets an existing leaf (whitelisted by the parser), keeping a number a number. */
function setLeaf(root: Record<string, unknown>, segments: readonly string[], value: string): void {
  let node: unknown = root;
  for (const segment of segments.slice(0, -1)) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, segment)) throw new Error(`no data at ${segments.join('.')}`);
    node = (node as Record<string, unknown>)[segment];
  }
  const last = segments.at(-1)!;
  if (typeof node !== 'object' || node === null || !Object.hasOwn(node, last)) throw new Error(`no data at ${segments.join('.')}`);
  const holder = node as Record<string, unknown>;
  holder[last] = typeof holder[last] === 'number' ? Number(value) : value;
}

/**
 * The Edit Sheet key of a script path as Zod and verification report it (zero-based scenes):
 * `scenes.1.headline` → `headline2`, `scenes.0.data.bars.0.label` → `data1.bars.0.label`.
 * Null for a path the sheet does not show (claims, the whole script).
 */
export function editKeyOf(path: readonly (string | number)[]): string | null {
  const [head, index, field, ...rest] = path;
  if (head === 'title' || head === 'hook' || head === 'closing_question' || head === 'description' || head === 'tags') return head;
  if (head !== 'scenes' || typeof index !== 'number') return null;
  const n = index + 1;
  if (field === 'narration') return `scene${n}`;
  if (field === 'headline') return `headline${n}`;
  if (field === 'data') return rest.length === 0 ? `data${n}` : `data${n}.${rest.join('.')}`;
  return null;
}
