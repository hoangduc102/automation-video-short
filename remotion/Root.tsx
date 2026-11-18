import { Composition } from 'remotion';
import { SKELETON_COMPOSITION_ID, SkeletonScene, type SkeletonProps } from './SkeletonScene.tsx';

const defaultProps: SkeletonProps = {
  title: 'Preview',
  hook: 'Walking skeleton preview',
  headlines: ['One text scene'],
  durationInFrames: 90,
};

export const RemotionRoot = () => (
  <Composition
    id={SKELETON_COMPOSITION_ID}
    component={SkeletonScene}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={defaultProps.durationInFrames}
    defaultProps={defaultProps}
    calculateMetadata={({ props }) => ({ durationInFrames: props.durationInFrames })}
  />
);
