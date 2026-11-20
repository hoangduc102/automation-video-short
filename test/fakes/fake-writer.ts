import { cannedBrief, cannedScript } from '../../src/dev/fixture.ts';
import { scriptBounds } from '../../src/domain/duration-bucket.ts';
import { toGeneratedScript, type Script } from '../../src/domain/script.ts';
import { readPromptMarker } from '../../src/llm/prompt-markers.ts';
import type { LlmRequest } from '../../src/ports/llm.ts';
import type { FakeLlmClient } from './fake-llm.ts';

const COMPONENTS = ['BigNumberCounter', 'PriceDecoyCards', 'SplitVerdict', 'MythVsFact', 'TimelineSteps', 'FlowDiagramNodes'];

/** A prompt marker the writer needs; a prompt without it is a bug in the prompt. */
export function marker(prompt: string, name: string): string {
  const value = readPromptMarker(prompt, name);
  if (value === undefined) throw new Error(`fake writer: the prompt has no [${name}:…] marker`);
  return value;
}

/**
 * Makes the fake LLM a well-behaved scriptwriter for any number of videos: the brief takes
 * the first Angle Type the prompt allows, and the script cites the prompt's first snapshot,
 * fits its Duration Bucket (at the default WPM_BASE and PAUSE_MS), follows the assigned
 * Structure Template and Angle Type, and uses a component order no earlier video used.
 * Layer 2 passes by default. Returns the scripts it wrote, in order.
 */
export function writeEveryVideo(llm: FakeLlmClient): Script[] {
  const written: Script[] = [];
  llm.answerAlways('brief', (request: LlmRequest<unknown>) => ({
    ...cannedBrief(),
    angle_type: marker(request.user, 'angle_types').split(',')[0],
  }));
  llm.answerAlways('script', (request: LlmRequest<unknown>) => {
    const script = fittingScript(
      Number(marker(request.user, 'snapshot')),
      Number(marker(request.user, 'target_seconds')),
      written.length,
    );
    script.angle_type = marker(request.user, 'angle_type');
    script.structure_id = marker(request.user, 'structure_id');
    written.push(script);
    return toGeneratedScript(script);
  });
  return written;
}

/** The fixture script stretched to the bucket's scene and word bounds, with component order `variant`. */
export function fittingScript(snapshotId: number, targetSeconds: number, variant = 0): Script {
  const bounds = scriptBounds(targetSeconds, { wpmBase: 2.6, pauseMs: 250 });
  const script = cannedScript(snapshotId, targetSeconds);
  const base = script.scenes[3]!;
  const scenes = bounds.minScenes;
  script.scenes = Array.from({ length: scenes }, (_, i) => ({ ...(script.scenes[i] ?? base), id: i + 1 }));
  // Spoken words: the 10-word hook plus every narration, at the middle of the bounds.
  const narrationWords = Math.round((bounds.minWords + bounds.maxWords) / 2) - 10;
  script.scenes.forEach((scene, i) => {
    const count = Math.floor(narrationWords / scenes) + (i < narrationWords % scenes ? 1 : 0);
    const words = Array.from({ length: count }, (_, w) => (w === 0 ? 'Shoppers' : 'compare'));
    scene.narration = `${words.join(' ')}.`;
    scene.component = COMPONENTS[(i + variant) % COMPONENTS.length]!;
  });
  return script;
}
