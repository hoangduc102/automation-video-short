import { Composition } from 'remotion';
import { SHORT_COMPOSITION_ID, ShortVideo, type ShortProps } from './ShortVideo.tsx';

/** A preview plan for Remotion Studio; real renders pass the pipeline's Render Plan. */
const defaultProps: ShortProps = {
  plan: {
    width: 1080,
    height: 1920,
    fps: 30,
    durationInFrames: 90,
    header: { category: 'pricing', title: 'Preview' },
    scenes: [
      { startFrame: 0, endFrame: 45, content: { component: 'Hook', text: 'A preview of the Short layout' } },
      { startFrame: 45, endFrame: 90, content: { component: 'BigNumberCounter', headline: 'A big number', value: 42, label: 'preview label' } },
    ],
    captions: [
      {
        startFrame: 0,
        endFrame: 90,
        words: [
          { text: 'A', startFrame: 0, endFrame: 20 },
          { text: 'preview', startFrame: 20, endFrame: 50 },
          { text: 'caption', startFrame: 50, endFrame: 90 },
        ],
      },
    ],
  },
};

export const RemotionRoot = () => (
  <Composition
    id={SHORT_COMPOSITION_ID}
    component={ShortVideo}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={defaultProps.plan.durationInFrames}
    defaultProps={defaultProps}
    calculateMetadata={({ props }) => ({ durationInFrames: props.plan.durationInFrames })}
  />
);
