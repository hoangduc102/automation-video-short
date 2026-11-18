import { z } from 'zod';

/**
 * Minimal v1 shapes of the Originality Brief and the script (plan §7.1, §7.3). Ticket 05
 * deepens these (strict JSON Schema, word-count bounds, component rules); the walking
 * skeleton only needs them to be well-formed. Zod proves shape, never truth.
 */
export const BriefSchema = z.object({
  thesis: z.string().min(1),
  mechanism: z.string().min(1),
  boundary_condition: z.string().min(1),
  counterexample: z.string().min(1),
  angle_type: z.string().min(1),
});
export type Brief = z.infer<typeof BriefSchema>;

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
  headline: z.string().min(1).max(35),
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
  title: youtubeText().min(1).max(70),
  hook: z.string().min(1),
  closing_question: z.string().min(1),
  description: youtubeText(),
  tags: z.array(youtubeText()).max(8),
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
