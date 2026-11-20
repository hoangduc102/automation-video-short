import { z } from 'zod';
import { ANGLE_TYPES } from './anti-repetition.ts';

/**
 * v1 shapes of the Originality Brief and the stored script (plan §7.1, §7.3; `schema_version`
 * per ADR-0010). Word and scene bounds per Duration Bucket live in duration-bucket.ts;
 * component rules arrive with ticket 12. Zod proves shape, never truth.
 */
export const BriefSchema = z.object({
  thesis: z.string().min(1),
  mechanism: z.string().min(1),
  boundary_condition: z.string().min(1),
  counterexample: z.string().min(1),
  angle_type: z.enum(ANGLE_TYPES),
});
export type Brief = z.infer<typeof BriefSchema>;

/**
 * Length limits of plan §7.3. Zod enforces the title, headline and tag limits; the Layer 1
 * Check (src/verification) the rest. Comparison-card content limits arrive with ticket 12.
 */
export const SCRIPT_LIMITS = {
  titleChars: 70,
  headlineChars: 35,
  tags: 8,
  hookWords: 14,
  /** A chart label in a scene's `data` (any leaf named `label`). */
  labelChars: 15,
} as const;

export const ClaimSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['numeric', 'qualitative']),
  text: z.string().min(1),
  value: z.number().nullable(),
  unit: z.string().nullable(),
  metric: z.string().nullable(),
  period: z.string().nullable(),
  /** `source_snapshots.id` of a snapshot in the video's Source Pack (ADR-0002). */
  snapshot_id: z.number().int().positive(),
  source_quote: z.string().min(1),
});
export type Claim = z.infer<typeof ClaimSchema>;

export const SceneSchema = z.object({
  id: z.number().int().positive(),
  narration: z.string().min(1),
  headline: z.string().min(1).max(SCRIPT_LIMITS.headlineChars),
  component: z.string().min(1),
  data: z.record(z.string(), z.unknown()),
  claim_ids: z.array(z.string()),
});
export type Scene = z.infer<typeof SceneSchema>;

/** YouTube refuses `<` and `>` in a video's title, description and tags. */
const NO_ANGLE_BRACKETS = /^[^<>]*$/;
const youtubeText = () => z.string().regex(NO_ANGLE_BRACKETS, 'must not contain < or > (YouTube refuses them)');

export const ScriptSchema = z.object({
  schema_version: z.literal(1),
  title: youtubeText().min(1).max(SCRIPT_LIMITS.titleChars),
  hook: z.string().min(1),
  closing_question: z.string().min(1),
  description: youtubeText(),
  tags: z.array(youtubeText()).max(SCRIPT_LIMITS.tags),
  angle_type: z.string().min(1),
  structure_id: z.string().min(1),
  target_seconds: z.number().int().positive(),
  scenes: z.array(SceneSchema).min(1),
  claims: z.array(ClaimSchema),
});
export type Script = z.infer<typeof ScriptSchema>;

/** The words spoken, in order: the hook, then each scene (the hook is never repeated). */
export function narrationOf(script: Script): string[] {
  return [script.hook, ...script.scenes.map((scene) => scene.narration)];
}

/**
 * One leaf of a scene's `data`, as the model returns it: a dot path such as `bars.0.label`
 * (the same paths as the Edit Sheet's `data{i}.*` lines, ADR-0010) and its value. Strict
 * structured output cannot describe a free-form object, so `data` travels as a list of leaves.
 */
const DataLeafSchema = z.object({ path: z.string().min(1), value: z.union([z.string(), z.number()]) });
export type DataLeaf = z.infer<typeof DataLeafSchema>;

const GeneratedSceneSchema = SceneSchema.extend({ data: z.array(DataLeafSchema) });

/**
 * What the scriptwriter model returns (strict JSON Schema, plan §7.2): the script with each
 * scene's `data` as leaves. Parsing rebuilds `data` and checks the result against ScriptSchema.
 */
export const GeneratedScriptSchema = ScriptSchema.extend({ scenes: z.array(GeneratedSceneSchema).min(1) })
  .transform((generated, ctx) => {
    const scenes: Scene[] = [];
    for (const [index, scene] of generated.scenes.entries()) {
      try {
        scenes.push({ ...scene, data: unflattenData(scene.data) });
      } catch (error) {
        ctx.addIssue({ code: 'custom', path: ['scenes', index, 'data'], message: (error as Error).message });
        return z.NEVER;
      }
    }
    return { ...generated, scenes };
  })
  .pipe(ScriptSchema);
export type GeneratedScript = z.input<typeof GeneratedScriptSchema>;

/** The answer a model would give for `script`, e.g. for canned and fake LLM clients. */
export function toGeneratedScript(script: Script): GeneratedScript {
  return { ...script, scenes: script.scenes.map((scene) => ({ ...scene, data: flattenData(scene.data) })) };
}

const SEGMENT = /^(?:[A-Za-z_][A-Za-z0-9_]*|\d+)$/;
/** No scene component shows this many items; a larger index is a malformed answer. */
const MAX_DATA_INDEX = 50;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/** Rebuilds a scene's `data` from leaves; numeric segments are array indexes (dense, from 0). */
export function unflattenData(leaves: readonly DataLeaf[]): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const { path, value } of leaves) {
    const segments = path.split('.');
    for (const segment of segments) {
      if (!SEGMENT.test(segment) || FORBIDDEN_SEGMENTS.has(segment)) throw new Error(`data path "${path}" has an invalid segment "${segment}"`);
    }
    if (/^\d+$/.test(segments[0]!)) throw new Error(`data path "${path}" must start with a name, not an index`);
    if (segments.some((segment) => /^\d+$/.test(segment) && Number(segment) >= MAX_DATA_INDEX)) {
      throw new Error(`data path "${path}" has an index of ${MAX_DATA_INDEX} or more`);
    }
    let node: Record<string, unknown> | unknown[] = root;
    for (const [i, segment] of segments.entries()) {
      const key = Array.isArray(node) ? Number(segment) : segment;
      const last = i === segments.length - 1;
      // Own properties only, so a key such as `toString` is not mistaken for an existing one.
      const existing = Object.hasOwn(node, key) ? (node as Record<string | number, unknown>)[key] : undefined;
      if (last) {
        if (existing !== undefined) throw new Error(`data path "${path}" is given twice or conflicts with another path`);
        (node as Record<string | number, unknown>)[key] = value;
        break;
      }
      const wantsArray = /^\d+$/.test(segments[i + 1]!);
      if (existing === undefined) {
        const child = wantsArray ? [] : {};
        (node as Record<string | number, unknown>)[key] = child;
        node = child;
      } else if (typeof existing === 'object' && existing !== null && Array.isArray(existing) === wantsArray) {
        node = existing as Record<string, unknown> | unknown[];
      } else {
        throw new Error(`data path "${path}" conflicts with another path`);
      }
    }
  }
  assertDense(root, '');
  return root;
}

function assertDense(node: unknown, path: string): void {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      if (!(i in node)) throw new Error(`data path "${path}" skips index ${i}`);
      assertDense(node[i], `${path}.${i}`);
    }
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, child] of Object.entries(node)) assertDense(child, path === '' ? key : `${path}.${key}`);
  }
}

/**
 * The leaves of a scene's `data`; the inverse of unflattenData. Throws for what leaves cannot
 * carry (booleans, null, a nested empty array or object) rather than dropping it silently.
 */
export function flattenData(data: Record<string, unknown>): DataLeaf[] {
  const leaves: DataLeaf[] = [];
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'string' || typeof value === 'number') leaves.push({ path, value });
    else if (typeof value === 'object' && value !== null) {
      const entries = Object.entries(value);
      if (entries.length === 0 && path !== '') throw new Error(`data at "${path}" is empty; leaves cannot express an empty container`);
      for (const [key, child] of entries) walk(child, path === '' ? key : `${path}.${key}`);
    } else throw new Error(`data at "${path}" is ${String(value)}; only strings and numbers are allowed`);
  };
  walk(data, '');
  return leaves;
}
