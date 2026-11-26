/**
 * Colors and fonts. The fonts are bundled from node_modules (`@fontsource/inter` and the
 * Twemoji COLR font `twemoji-colr-font`; see assets/LICENSES.md), never fetched. Chrome does
 * not draw OpenType-SVG color fonts, so the emoji font must be COLR.
 * Category palettes and the four background styles arrive with ticket 12.
 */
export const THEME = {
  background: '#0f1115',
  text: '#f4f4f5',
  muted: '#a1a1aa',
  accent: '#facc15',
  card: '#1c1f26',
  cardBorder: '#2e323c',
  track: '#2a2e37',
} as const;

export const FONT_FAMILY = 'Inter, Twemoji, sans-serif';

/** The weights the composition uses; each is loaded before the first frame is captured. */
export const FONT_WEIGHTS = [500, 700, 800] as const;
