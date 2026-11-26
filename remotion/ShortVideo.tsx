import { useEffect, useState } from 'react';
import { AbsoluteFill, Sequence, continueRender, delayRender, useCurrentFrame } from 'remotion';
import type { CaptionLine, RenderPlan } from '../src/render/render-plan.ts';
import { FitText, textWidth } from './FitText.tsx';
import { ZONES } from './layout.ts';
import { StageScene } from './StageScenes.tsx';
import { FONT_FAMILY, FONT_WEIGHTS, THEME } from './theme.ts';

export const SHORT_COMPOSITION_ID = 'Short';

export type ShortProps = { plan: RenderPlan };

/** Captions: the active word is enlarged to 115% and turns the accent color (plan §9). */
const ACTIVE_SCALE = 1.15;
const CAPTION_MAX_SIZE = 72;
const CAPTION_WEIGHT = 800;
const WORD_GAP_EM = 0.28;

/**
 * The Short: header (category, title, progress), the Dynamic Stage with one component per
 * scene, and karaoke captions, on the 3-zone grid of layout.ts. Nothing is drawn in the
 * bottom 20% or the right 12% of the frame. Frames are held until the bundled fonts are
 * loaded for every character the plan shows, so Auto-Fit measures the real glyphs.
 */
export const ShortVideo = ({ plan }: ShortProps) => {
  const fontsReady = useBundledFonts(plan);
  return (
    <AbsoluteFill style={{ backgroundColor: THEME.background, color: THEME.text, fontFamily: FONT_FAMILY }}>
      {fontsReady ? (
        <>
          <Header plan={plan} />
          {plan.scenes.map((scene, index) => (
            <Sequence key={index} from={scene.startFrame} durationInFrames={Math.max(1, scene.endFrame - scene.startFrame)} layout="none">
              <div style={{ position: 'absolute', ...ZONES.stage, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                <StageScene content={scene.content} />
              </div>
            </Sequence>
          ))}
          <Captions lines={plan.captions} />
        </>
      ) : null}
    </AbsoluteFill>
  );
};

const Header = ({ plan }: ShortProps) => {
  const frame = useCurrentFrame();
  const { header } = ZONES;
  const progress = Math.min(1, (frame + 1) / plan.durationInFrames);
  return (
    <div style={{ position: 'absolute', ...header, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, height: 48 }}>
        <div style={{ width: 20, height: 20, borderRadius: 10, background: THEME.accent }} />
        <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: 3, textTransform: 'uppercase', color: THEME.accent }}>
          {plan.header.category.replace(/-/g, ' ')}
        </div>
      </div>
      <FitText text={plan.header.title} width={header.width} height={header.height - 48 - 16 - 16 - 12} maxSize={56} minSize={26} weight={700} style={{ color: THEME.muted }} />
      <div style={{ height: 12, borderRadius: 6, background: THEME.track, overflow: 'hidden' }}>
        <div style={{ width: `${progress * 100}%`, height: '100%', background: THEME.accent }} />
      </div>
    </div>
  );
};

const Captions = ({ lines }: { lines: readonly CaptionLine[] }) => {
  const frame = useCurrentFrame();
  const line = lines.find((candidate) => candidate.startFrame <= frame && frame < candidate.endFrame);
  if (line === undefined) return null;
  const { caption } = ZONES;
  // One line, never wrapped. Each word gets the room it needs when enlarged, so the active
  // word never covers its neighbours and the line never shifts; shrink until the line fits.
  const widths = line.words.map((word) => textWidth(word.text, CAPTION_MAX_SIZE, CAPTION_WEIGHT) * ACTIVE_SCALE);
  const width = widths.reduce((sum, w) => sum + w, 0) + CAPTION_MAX_SIZE * WORD_GAP_EM * (line.words.length - 1);
  const scale = Math.min(1, caption.width / width);
  const fontSize = Math.floor(CAPTION_MAX_SIZE * scale);
  return (
    <div
      style={{
        position: 'absolute',
        ...caption,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <div style={{ display: 'flex', gap: `${WORD_GAP_EM}em`, fontSize, fontWeight: CAPTION_WEIGHT, whiteSpace: 'nowrap' }}>
        {line.words.map((word, index) => {
          const active = word.startFrame <= frame && frame < word.endFrame;
          return (
            <span
              key={index}
              style={{
                display: 'inline-block',
                width: Math.ceil(widths[index]! * scale),
                textAlign: 'center',
                transform: `scale(${active ? ACTIVE_SCALE : 1})`,
                color: active ? THEME.accent : THEME.text,
              }}
            >
              {word.text}
            </span>
          );
        })}
      </div>
    </div>
  );
};

/**
 * Loads every bundled font face the plan's text needs (each weight, plus emoji), holding the
 * render until they are ready. `document.fonts.load` with the text loads exactly the
 * unicode-range subsets that text uses; a face that fails to load fails the render.
 */
function useBundledFonts(plan: RenderPlan): boolean {
  const [handle] = useState(() => delayRender('Loading the bundled fonts'));
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const text = planText(plan);
    Promise.all(FONT_WEIGHTS.map((weight) => document.fonts.load(`${weight} 40px ${FONT_FAMILY}`, text)))
      .then(() => {
        setReady(true);
        continueRender(handle);
      })
      .catch((error: unknown) => {
        throw new Error(`could not load the bundled fonts: ${String(error)}`);
      });
  }, [handle, plan]);
  return ready;
}

function planText(plan: RenderPlan): string {
  const parts: string[] = [plan.header.category, plan.header.title, '0123456789.,%$'];
  for (const { content } of plan.scenes) {
    if (content.component === 'Hook') parts.push(content.text);
    else parts.push(content.headline);
    if (content.component === 'BigNumberCounter') parts.push(content.label ?? '', content.prefix ?? '', content.suffix ?? '');
    if (content.component === 'SplitVerdict') parts.push(content.left.label, content.left.detail ?? '', content.right.label, content.right.detail ?? '');
  }
  for (const line of plan.captions) parts.push(...line.words.map((word) => word.text));
  return parts.join(' ');
}
