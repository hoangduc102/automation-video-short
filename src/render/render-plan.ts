import { z } from 'zod';
import type { Script } from '../domain/script.ts';
import type { WordBoundary } from '../ports/tts.ts';

/**
 * The Render Plan: everything the Remotion composition draws, decided in the core from the
 * approved script and the narration's Word Boundaries, so the composition only paints frames
 * (plan §9). Frames are at 30 FPS on a 1080x1920 canvas.
 */
export interface RenderPlan {
  width: 1080;
  height: 1920;
  fps: 30;
  durationInFrames: number;
  /** Header zone: the Topic category and the video title (plan §9). */
  header: { category: string; title: string };
  /** The hook, then each scene, back to back from frame 0 to `durationInFrames`. */
  scenes: PlannedScene[];
  /** Karaoke caption lines of 3–4 words, never spanning two scenes. */
  captions: CaptionLine[];
}

export interface PlannedScene {
  startFrame: number;
  /** Exclusive: the next scene starts here. */
  endFrame: number;
  content: StageContent;
}

/**
 * What the Dynamic Stage shows. BigNumberCounter and SplitVerdict are implemented; any other
 * component, or data that does not fit the component, shows the scene headline (the
 * remaining components arrive with ticket 12).
 */
export type StageContent =
  | { component: 'Hook'; text: string }
  | { component: 'Headline'; headline: string }
  | ({ component: 'BigNumberCounter'; headline: string } & BigNumberCounterData)
  | ({ component: 'SplitVerdict'; headline: string } & SplitVerdictData);

export interface CaptionLine {
  startFrame: number;
  /** Exclusive: the next line of the scene starts here, or the scene ends. */
  endFrame: number;
  words: CaptionWord[];
}

/** A spoken word; it is the active (enlarged, accent-colored) word from start to end. */
export interface CaptionWord {
  text: string;
  startFrame: number;
  endFrame: number;
}

export const FPS = 30;

/** A number counted up from zero, with a short label under it. */
const BigNumberCounterDataSchema = z
  .object({
    value: z.number().finite(),
    label: z.string().min(1).optional(),
    prefix: z.string().min(1).max(3).optional(),
    suffix: z.string().min(1).max(3).optional(),
  })
  .strict();
type BigNumberCounterData = z.infer<typeof BigNumberCounterDataSchema>;

const SideSchema = z.object({ label: z.string().min(1), detail: z.string().min(1).optional() }).strict();
/** Two options side by side and the one the scene argues for. */
const SplitVerdictDataSchema = z
  .object({ left: SideSchema, right: SideSchema, winner: z.enum(['left', 'right']) })
  .strict();
type SplitVerdictData = z.infer<typeof SplitVerdictDataSchema>;

/**
 * The narration's timings as the TTS stage saves them (`pending/{video_id}/timings.json`):
 * its length, each segment's span, and every word.
 */
export interface NarrationTimings {
  durationMs: number;
  /** The hook (0), then each scene; a segment lasts until the next one starts. */
  segments: { startMs: number; endMs: number }[];
  wordBoundaries: WordBoundary[];
}

/** A scene whose implemented component got data of the wrong shape, so it shows its headline. */
export interface UnfitScene {
  /** 1-based, as in the Edit Sheet's `scene{i}` keys. */
  scene: number;
  component: string;
}

export function buildRenderPlan(input: { script: Script; category: string; timings: NarrationTimings }): {
  plan: RenderPlan;
  unfit: UnfitScene[];
} {
  const { script, timings } = input;
  if (timings.segments.length !== script.scenes.length + 1) {
    throw new Error(`timings have ${timings.segments.length} segments for a hook and ${script.scenes.length} scenes`);
  }
  const durationInFrames = Math.max(1, Math.ceil((timings.durationMs * FPS) / 1000));
  const contents: StageContent[] = [{ component: 'Hook', text: script.hook }, ...script.scenes.map(stageContent)];
  const scenes = contents.map((content, index) => ({
    startFrame: index === 0 ? 0 : toFrame(timings.segments[index]!.startMs),
    endFrame: index === contents.length - 1 ? durationInFrames : toFrame(timings.segments[index + 1]!.startMs),
    content,
  }));
  const captions = scenes.flatMap((scene, index) => {
    const { startMs, endMs } = timings.segments[index]!;
    const last = index === scenes.length - 1;
    const words = timings.wordBoundaries.filter((word) => word.offsetMs >= startMs && (last || word.offsetMs < endMs));
    return captionLines(words, scene.endFrame);
  });
  const unfit = script.scenes.flatMap((scene, index) =>
    IMPLEMENTED.has(scene.component) && contents[index + 1]!.component === 'Headline' ? [{ scene: index + 1, component: scene.component }] : [],
  );
  return {
    plan: { width: 1080, height: 1920, fps: FPS, durationInFrames, header: { category: input.category, title: script.title }, scenes, captions },
    unfit,
  };
}

/** Components the composition draws; any other falls back to the headline until ticket 12. */
const IMPLEMENTED: ReadonlySet<string> = new Set(['BigNumberCounter', 'SplitVerdict']);

function stageContent(scene: Script['scenes'][number]): StageContent {
  const { headline } = scene;
  if (scene.component === 'BigNumberCounter') {
    const data = BigNumberCounterDataSchema.safeParse(scene.data);
    if (data.success) return { component: 'BigNumberCounter', headline, ...data.data };
  }
  if (scene.component === 'SplitVerdict') {
    const data = SplitVerdictDataSchema.safeParse(scene.data);
    if (data.success) return { component: 'SplitVerdict', headline, ...data.data };
  }
  return { component: 'Headline', headline };
}

/**
 * One scene's words as lines of 3–4 words: as few lines as possible with at most 4 words,
 * the words spread evenly, longer lines first. Only a scene of 1, 2 or 5 words cannot avoid
 * a shorter line. Each word is active until the next one starts; each line shows until the
 * next line starts, the last one until the scene ends.
 */
function captionLines(words: readonly WordBoundary[], sceneEndFrame: number): CaptionLine[] {
  const lineCount = Math.ceil(words.length / 4);
  const lines: CaptionLine[] = [];
  let next = 0;
  for (let line = 0; line < lineCount; line++) {
    const size = Math.floor(words.length / lineCount) + (line < words.length % lineCount ? 1 : 0);
    const slice = words.slice(next, next + size);
    next += size;
    lines.push({
      startFrame: toFrame(slice[0]!.offsetMs),
      endFrame: sceneEndFrame,
      words: slice.map((word, i) => ({
        text: word.text,
        startFrame: toFrame(word.offsetMs),
        endFrame: i + 1 < slice.length ? toFrame(slice[i + 1]!.offsetMs) : sceneEndFrame,
      })),
    });
  }
  for (let i = 0; i + 1 < lines.length; i++) {
    lines[i]!.endFrame = lines[i + 1]!.startFrame;
    lines[i]!.words.at(-1)!.endFrame = lines[i + 1]!.startFrame;
  }
  return lines;
}

function toFrame(ms: number): number {
  return Math.round((ms * FPS) / 1000);
}
