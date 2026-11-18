import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';

export const SKELETON_COMPOSITION_ID = 'Skeleton';

export type SkeletonProps = {
  title: string;
  hook: string;
  headlines: string[];
  durationInFrames: number;
};

/**
 * The walking-skeleton video (ticket 02): one text scene on a dark background, with the
 * current scene headline changing at equal intervals. The real component library, Auto-Fit
 * Text, captions and backgrounds arrive in tickets 11–12. Everything stays out of the
 * bottom 20% and the right 12% of the 1080x1920 frame (plan §9 dead zones).
 */
export const SkeletonScene = ({ title, hook, headlines }: SkeletonProps) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const index = Math.min(headlines.length - 1, Math.floor((frame / durationInFrames) * headlines.length));
  const headline = headlines[Math.max(0, index)] ?? '';
  const font = 'Segoe UI, Arial, sans-serif';

  return (
    <AbsoluteFill style={{ backgroundColor: '#0f1115', color: '#f4f4f5', fontFamily: font }}>
      <div
        style={{
          position: 'absolute',
          top: '6%',
          left: '6%',
          right: '12%',
          height: '74%',
          display: 'flex',
          flexDirection: 'column',
          gap: 48,
        }}
      >
        <div style={{ fontSize: 44, opacity: 0.7, lineHeight: 1.2 }}>{title}</div>
        <div style={{ fontSize: 72, fontWeight: 700, lineHeight: 1.15 }}>{hook}</div>
        <div style={{ fontSize: 60, color: '#facc15', lineHeight: 1.2 }}>{headline}</div>
      </div>
    </AbsoluteFill>
  );
};
