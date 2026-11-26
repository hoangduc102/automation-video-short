import { registerRoot } from 'remotion';
// Bundled fonts (plan §9): webpack copies the font files into the bundle, so a render never
// fetches them. Licenses: assets/LICENSES.md.
import '@fontsource/inter/500.css';
import '@fontsource/inter/700.css';
import '@fontsource/inter/800.css';
import 'twemoji-colr-font/twemoji.css';
import { RemotionRoot } from './Root.tsx';

// Entry point bundled by the Renderer adapter (src/adapters/remotion-renderer.ts).
registerRoot(RemotionRoot);
