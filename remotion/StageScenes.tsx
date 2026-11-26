import { Easing, interpolate, useCurrentFrame } from 'remotion';
import type { StageContent } from '../src/render/render-plan.ts';
import { FitText, fitFontSize } from './FitText.tsx';
import { ZONES } from './layout.ts';
import { THEME } from './theme.ts';

const STAGE = ZONES.stage;
const HEADLINE_HEIGHT = 190;
const GAP = 40;
/** The component area under the headline. */
const BODY = { width: STAGE.width, height: STAGE.height - HEADLINE_HEIGHT - GAP };

/** One scene's Dynamic Stage; `frame` 0 is the scene's first frame. */
export const StageScene = ({ content }: { content: StageContent }) => {
  const frame = useCurrentFrame();
  const enter = interpolate(frame, [0, 8], [0, 1], { extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const style = { opacity: enter, transform: `translateY(${(1 - enter) * 40}px)` };
  switch (content.component) {
    case 'Hook':
      return (
        <div style={style}>
          <FitText text={content.text} width={STAGE.width} height={STAGE.height} maxSize={120} weight={800} lineHeight={1.1} />
        </div>
      );
    case 'Headline':
      return (
        <div style={style}>
          <FitText text={content.headline} width={STAGE.width} height={STAGE.height} maxSize={110} weight={800} lineHeight={1.1} style={{ color: THEME.text }} />
        </div>
      );
    case 'BigNumberCounter':
      return (
        <div style={style}>
          <Headline text={content.headline} />
          <BigNumberCounter {...content} />
        </div>
      );
    case 'SplitVerdict':
      return (
        <div style={style}>
          <Headline text={content.headline} />
          <SplitVerdict {...content} />
        </div>
      );
  }
};

const Headline = ({ text }: { text: string }) => (
  <div style={{ marginBottom: GAP }}>
    <FitText text={text} width={STAGE.width} height={HEADLINE_HEIGHT} maxSize={84} weight={800} lineHeight={1.1} />
  </div>
);

/** Counts up from zero to the value over the first second of the scene. */
const BigNumberCounter = ({ value, label, prefix, suffix }: Extract<StageContent, { component: 'BigNumberCounter' }>) => {
  const frame = useCurrentFrame();
  const progress = interpolate(frame, [4, 34], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const decimals = Number.isInteger(value) ? 0 : Math.min(2, String(value).split('.')[1]?.length ?? 0);
  const format = (n: number) =>
    `${prefix ?? ''}${n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${suffix ?? ''}`;
  const labelHeight = label ? 160 : 0;
  const numberHeight = BODY.height - labelHeight;
  // Sized for the final value, so the number does not grow while it counts.
  const fontSize = fitFontSize({ text: format(value), width: BODY.width, height: numberHeight, maxSize: 300, minSize: 60, weight: 800, lineHeight: 1, maxLines: 1 });
  return (
    <div style={{ width: BODY.width, height: BODY.height, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
      <div
        style={{
          height: numberHeight,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize,
          fontWeight: 800,
          lineHeight: 1,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          color: THEME.accent,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {format(value * progress)}
      </div>
      {label ? (
        <FitText text={label} width={BODY.width} height={labelHeight} maxSize={64} weight={500} align="center" style={{ color: THEME.muted }} />
      ) : null}
    </div>
  );
};

/** Two options side by side; the winner lights up in the accent color halfway through. */
const SplitVerdict = ({ left, right, winner }: Extract<StageContent, { component: 'SplitVerdict' }>) => {
  const frame = useCurrentFrame();
  const reveal = interpolate(frame, [18, 30], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const cardWidth = Math.floor((BODY.width - GAP) / 2);
  const side = (option: { label: string; detail?: string | undefined }, isWinner: boolean, index: number) => {
    const slide = interpolate(frame, [index * 4, index * 4 + 12], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
    const highlight = isWinner ? reveal : 0;
    const dim = isWinner ? 1 : 1 - 0.45 * reveal;
    return (
      <div
        style={{
          width: cardWidth,
          height: BODY.height,
          boxSizing: 'border-box',
          padding: 36,
          borderRadius: 36,
          background: THEME.card,
          border: `6px solid ${highlight > 0 ? THEME.accent : THEME.cardBorder}`,
          opacity: dim,
          transform: `translateY(${slide * 80}px)`,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 24,
        }}
      >
        <FitText text={option.label} width={cardWidth - 84} height={option.detail ? 220 : 360} maxSize={96} weight={800} align="center" />
        {option.detail ? (
          <FitText text={option.detail} width={cardWidth - 84} height={160} maxSize={52} weight={500} align="center" style={{ color: THEME.muted }} />
        ) : null}
        <CheckMark visible={highlight} />
      </div>
    );
  };
  return (
    <div style={{ display: 'flex', gap: GAP, width: BODY.width, height: BODY.height }}>
      {side(left, winner === 'left', 0)}
      {side(right, winner === 'right', 1)}
    </div>
  );
};

const CheckMark = ({ visible }: { visible: number }) => (
  <svg width={96} height={96} viewBox="0 0 24 24" style={{ alignSelf: 'center', opacity: visible }}>
    <circle cx="12" cy="12" r="11" fill={THEME.accent} />
    <path d="M6.5 12.5l3.5 3.5 7.5-8" fill="none" stroke={THEME.background} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
