import type { CSSProperties } from 'react';
import { FONT_FAMILY } from './theme.ts';

let canvas: HTMLCanvasElement | undefined;

/**
 * The largest font size from `maxSize` down to `minSize` at which `text`, wrapped at word
 * boundaries, fits `width` x `height`. Measured with the bundled fonts on a canvas, so the
 * fonts must be loaded first (ShortVideo waits for them). A word wider than the box at a
 * size rules that size out.
 */
export function fitFontSize(input: {
  text: string;
  width: number;
  height: number;
  maxSize: number;
  minSize: number;
  weight: number;
  lineHeight: number;
  maxLines?: number;
}): number {
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  const words = input.text.split(/\s+/).filter(Boolean);
  for (let size = input.maxSize; size > input.minSize; size -= 2) {
    context.font = `${input.weight} ${size}px ${FONT_FAMILY}`;
    const lines = wrappedLineCount(context, words, input.width);
    if (lines !== null && lines <= (input.maxLines ?? Infinity) && lines * size * input.lineHeight <= input.height) return size;
  }
  return input.minSize;
}

function wrappedLineCount(context: CanvasRenderingContext2D, words: readonly string[], width: number): number | null {
  const space = context.measureText(' ').width;
  let lines = 1;
  let lineWidth = 0;
  for (const word of words) {
    const wordWidth = context.measureText(word).width;
    if (wordWidth > width) return null;
    if (lineWidth === 0) lineWidth = wordWidth;
    else if (lineWidth + space + wordWidth <= width) lineWidth += space + wordWidth;
    else {
      lines++;
      lineWidth = wordWidth;
    }
  }
  return lines;
}

/** The width of `text` on one line at `size`, for single-line layouts such as captions. */
export function textWidth(text: string, size: number, weight: number): number {
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  context.font = `${weight} ${size}px ${FONT_FAMILY}`;
  return context.measureText(text).width;
}

/**
 * Auto-Fit Text (plan §9): `text` at the largest size that fits its box, never overflowing
 * it; at `minSize` the text is clipped rather than spilling into a dead zone.
 */
export const FitText = ({
  text,
  width,
  height,
  maxSize,
  minSize = 28,
  weight = 700,
  lineHeight = 1.15,
  maxLines,
  align = 'left',
  style,
}: {
  text: string;
  width: number;
  height: number;
  maxSize: number;
  minSize?: number;
  weight?: number;
  lineHeight?: number;
  maxLines?: number;
  align?: 'left' | 'center';
  style?: CSSProperties;
}) => {
  const fontSize = fitFontSize({ text, width, height, maxSize, minSize, weight, lineHeight, ...(maxLines ? { maxLines } : {}) });
  return (
    <div
      style={{
        width,
        height,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        textAlign: align,
        fontSize,
        fontWeight: weight,
        lineHeight,
        ...style,
      }}
    >
      <span style={{ maxWidth: width }}>{text}</span>
    </div>
  );
};
