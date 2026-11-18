import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root.tsx';

// Entry point bundled by the Renderer adapter (src/adapters/remotion-renderer.ts).
registerRoot(RemotionRoot);
