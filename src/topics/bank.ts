import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, parseDocument } from 'yaml';
import { z } from 'zod';
import type { SourceKind } from '../db/topics.ts';
import { isWikipediaHost, wikipediaArticleOf } from '../domain/wikipedia-url.ts';

/**
 * The Topic bank in git (plan §6.1, ADR-0016): `topics/*.yaml`, each file a list of Topics,
 * plus one Source Excerpt file per non-Wikipedia source at `topics/sources/<slug>/<n>.md`,
 * where `<n>` is the source's 1-based position in the Topic's `sources` list.
 *
 * ```yaml
 * - slug: decoy-effect
 *   title: Why a third price option sells the second
 *   category: pricing
 *   angle_seed: The decoy as a comparison anchor   # optional
 *   sources:                                      # 1-3
 *     - url: https://en.wikipedia.org/wiki/Decoy_effect
 *     - url: https://example.com/annual-report.pdf  # → topics/sources/decoy-effect/2.md
 * ```
 */
export interface DeclaredTopic {
  slug: string;
  title: string;
  category: string;
  angleSeed: string | null;
  sources: DeclaredSource[];
}

export interface DeclaredSource {
  /** 1-based position in the YAML list; also names the Source Excerpt file. */
  position: number;
  kind: SourceKind;
  url: string;
}

/** The bank cannot be read as a whole; nothing may be synced from it. */
export class TopicBankError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`The Topic bank has ${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join('\n')}`);
    this.name = 'TopicBankError';
    this.problems = problems;
  }
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const nonEmpty = z.string().trim().min(1);

const TopicEntry = z.strictObject({
  slug: z.string().regex(SLUG, 'must be lowercase letters, digits and single hyphens'),
  title: nonEmpty,
  category: nonEmpty,
  angle_seed: nonEmpty.optional(),
  sources: z
    .array(z.strictObject({ url: z.url({ protocol: /^https$/ }) }))
    .min(1)
    .max(3),
});

/**
 * Reads and validates every `*.yaml` / `*.yml` file directly in `dir`. Any structural problem
 * (unparseable file, invalid entry, duplicate slug or URL, malformed Wikipedia URL) is
 * collected and thrown together, so a typo never makes the rest of the bank look deleted.
 */
export function loadTopicBank(dir: string): DeclaredTopic[] {
  if (!existsSync(dir)) throw new TopicBankError([`${dir}: the Topic bank directory does not exist`]);
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const problems: string[] = [];
  const topics: DeclaredTopic[] = [];
  const fileOfSlug = new Map<string, string>();

  for (const file of files) {
    const document = parseDocument(readFileSync(join(dir, file), 'utf8'));
    if (document.errors.length > 0) {
      problems.push(...document.errors.map((error) => `${file}: ${error.message.split('\n')[0]}`));
      continue;
    }
    const entries: unknown = document.toJS();
    if (entries === null || entries === undefined) continue; // an empty file declares nothing
    if (!Array.isArray(entries)) {
      problems.push(`${file}: must be a YAML list of Topics`);
      continue;
    }
    entries.forEach((entry: unknown, index) => {
      const where = `${file}: Topic #${index + 1}${slugHint(entry)}`;
      const parsed = TopicEntry.safeParse(entry);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          problems.push(`${where}: ${issue.path.length > 0 ? `${issue.path.join('.')}: ` : ''}${issue.message}`);
        }
        return;
      }
      const { slug } = parsed.data;
      const earlier = fileOfSlug.get(slug);
      if (earlier !== undefined) {
        problems.push(`${where}: slug "${slug}" is already declared in ${earlier}`);
        return;
      }
      fileOfSlug.set(slug, file);
      const sources: DeclaredSource[] = [];
      parsed.data.sources.forEach(({ url }, sourceIndex) => {
        const kind = isWikipediaHost(new URL(url)) ? 'wikipedia' : 'excerpt';
        if (kind === 'wikipedia' && wikipediaArticleOf(url) === null) {
          problems.push(`${where}: ${url}: a Wikipedia source must be an article URL https://<lang>.wikipedia.org/wiki/<Title>`);
        }
        if (sources.some((source) => source.url === url)) problems.push(`${where}: ${url} is listed twice`);
        sources.push({ position: sourceIndex + 1, kind, url });
      });
      topics.push({ slug, title: parsed.data.title, category: parsed.data.category, angleSeed: parsed.data.angle_seed ?? null, sources });
    });
  }
  if (problems.length > 0) throw new TopicBankError(problems);
  return topics;
}

function slugHint(entry: unknown): string {
  const slug = typeof entry === 'object' && entry !== null ? (entry as { slug?: unknown }).slug : undefined;
  return typeof slug === 'string' ? ` (${slug})` : '';
}

/** Where the Source Excerpt of a source lives, relative to the Topic bank directory. */
export function excerptPath(slug: string, position: number): string {
  return `sources/${slug}/${position}.md`;
}

export interface SourceExcerpt {
  url: string;
  accessedOn: string;
  locator: string;
  text: string;
}

const ExcerptFrontMatter = z.strictObject({
  url: z.string().trim().min(1),
  accessed_on: z.iso.date('must be a date YYYY-MM-DD'),
  locator: nonEmpty,
});

/**
 * Reads a Source Excerpt file (ADR-0016): YAML front matter with the original `url`,
 * `accessed_on` and `locator`, then the pasted passage, which becomes the snapshot text.
 * Line endings are normalized so a checkout with CRLF does not change the content hash.
 *
 * ```markdown
 * ---
 * url: https://example.com/annual-report.pdf
 * accessed_on: 2026-11-18
 * locator: p. 12, "Pricing"
 * ---
 * The passage needed for the claims, copied verbatim.
 * ```
 *
 * Returns the problem as text when the file is missing or invalid.
 */
export function readSourceExcerpt(dir: string, slug: string, source: DeclaredSource): SourceExcerpt | { problem: string } {
  const relative = excerptPath(slug, source.position);
  const file = join(dir, relative);
  if (!existsSync(file)) return { problem: `missing excerpt file topics/${relative}` };
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    return { problem: `cannot read topics/${relative}: ${(error as Error).message}` };
  }
  const content = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/.exec(content);
  if (!match) return { problem: `topics/${relative} must start with front matter (---, url, accessed_on, locator, ---)` };
  let frontMatter: unknown;
  try {
    frontMatter = parse(match[1]!);
  } catch (error) {
    return { problem: `topics/${relative}: front matter is not valid YAML (${(error as Error).message.split('\n')[0]})` };
  }
  const parsed = ExcerptFrontMatter.safeParse(frontMatter);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'front matter'}: ${issue.message}`);
    return { problem: `topics/${relative}: ${issues.join('; ')}` };
  }
  if (parsed.data.url !== source.url) {
    return { problem: `topics/${relative}: url ${parsed.data.url} does not match the YAML source ${source.url}` };
  }
  const text = match[2]!.trim();
  if (text === '') return { problem: `topics/${relative} has no excerpt text after the front matter` };
  return { url: source.url, accessedOn: parsed.data.accessed_on, locator: parsed.data.locator, text };
}
