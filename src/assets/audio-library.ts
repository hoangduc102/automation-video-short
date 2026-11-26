import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { ConfigError } from '../config/config.ts';

/**
 * The bundled music and SFX (plan §8, ADR-0006), read from `assets/LICENSES.md`: the license
 * file is the asset list, so a file without a license row can never be mixed into a video.
 * Every audio file under `assets/audio/` must have a row with its source, author, license,
 * download date and `ai_generated = no`; every row's file must exist.
 */
export interface AudioLibrary {
  /** Background tracks; each video gets one, chosen by its Video ID. */
  music: AudioAsset[];
  /** Played at every scene transition. */
  whoosh: AudioAsset[];
}

export interface AudioAsset {
  /** Relative to the assets directory, with `/`, as written in LICENSES.md. */
  file: string;
  path: string;
}

export const AUDIO_ROLES = ['music', 'whoosh', 'pop', 'cash'] as const;
type AudioRole = (typeof AUDIO_ROLES)[number];

const LICENSES_FILE = 'LICENSES.md';
const AUDIO_DIR = 'audio';
const AUDIO_EXTENSIONS = /\.(wav|mp3|ogg|oga|flac|m4a|aac|opus)$/i;
const COLUMNS = ['file', 'role', 'title', 'author', 'source_url', 'license', 'downloaded_on', 'ai_generated', 'evidence'] as const;
type Row = Record<(typeof COLUMNS)[number], string>;

/** Loads and checks the library; throws ConfigError listing every problem. */
export function loadAudioLibrary(assetsDir: string): AudioLibrary {
  const issues: string[] = [];
  const licensesPath = join(assetsDir, LICENSES_FILE);
  if (!existsSync(licensesPath)) throw new ConfigError([`assets/${LICENSES_FILE} not found in ${assetsDir}`]);
  const rows = audioRows(readFileSync(licensesPath, 'utf8'), issues);
  const library: AudioLibrary = { music: [], whoosh: [] };
  const listed = new Set<string>();

  for (const row of rows) {
    const { file } = row;
    if (!isAudioPath(file)) {
      issues.push(`assets/${LICENSES_FILE}: ${file} must be a file under ${AUDIO_DIR}/ with an audio extension`);
      continue;
    }
    if (listed.has(file)) issues.push(`assets/${LICENSES_FILE}: ${file} is listed twice`);
    listed.add(file);
    for (const column of ['title', 'author', 'source_url', 'license', 'evidence'] as const) {
      if (row[column] === '') issues.push(`assets/${LICENSES_FILE}: ${file} has no ${column === 'license' ? 'license' : column}`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.downloaded_on)) issues.push(`assets/${LICENSES_FILE}: ${file} needs downloaded_on as YYYY-MM-DD`);
    if (row.ai_generated === 'yes') {
      issues.push(`assets/${LICENSES_FILE}: ${file} is marked ai_generated=yes; only human-created audio may be used (ADR-0006)`);
    } else if (row.ai_generated !== 'no') {
      issues.push(`assets/${LICENSES_FILE}: ${file} needs ai_generated = no`);
    }
    if (!(AUDIO_ROLES as readonly string[]).includes(row.role)) {
      issues.push(`assets/${LICENSES_FILE}: ${file} has role "${row.role}"; use one of ${AUDIO_ROLES.join(', ')}`);
    }
    const path = join(assetsDir, ...file.split('/'));
    if (!existsSync(path)) {
      issues.push(`assets/${LICENSES_FILE}: ${file} is listed in assets/${LICENSES_FILE} but missing from the assets directory`);
      continue;
    }
    const role = row.role as AudioRole;
    if (role === 'music' || role === 'whoosh') library[role].push({ file, path });
  }

  for (const file of audioFilesOnDisk(assetsDir)) {
    if (!listed.has(file)) issues.push(`assets/${file} has no row in assets/${LICENSES_FILE}; record its source and license first`);
  }
  if (library.music.length === 0) issues.push(`assets/${LICENSES_FILE} lists no music track (role music) that exists`);
  if (library.whoosh.length === 0) issues.push(`assets/${LICENSES_FILE} lists no transition SFX (role whoosh) that exists`);
  if (issues.length > 0) throw new ConfigError(issues);
  return library;
}

/** The rows of the first Markdown table whose header starts with `| file |`. */
function audioRows(markdown: string, issues: string[]): Row[] {
  const lines = markdown.split(/\r?\n/).map((line) => line.trim());
  const header = lines.findIndex((line) => /^\|\s*file\s*\|/.test(line));
  if (header < 0) {
    issues.push(`assets/${LICENSES_FILE} has no audio table (a header row starting with "| file |")`);
    return [];
  }
  const names = cells(lines[header]!);
  if (names.join(',') !== COLUMNS.join(',')) {
    issues.push(`assets/${LICENSES_FILE}: the audio table columns must be ${COLUMNS.join(' | ')}`);
    return [];
  }
  const rows: Row[] = [];
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break;
    const values = cells(line);
    if (values.length !== COLUMNS.length) {
      issues.push(`assets/${LICENSES_FILE}: the row "${line}" needs ${COLUMNS.length} cells`);
      continue;
    }
    rows.push(Object.fromEntries(COLUMNS.map((column, i) => [column, values[i]!])) as Row);
  }
  return rows;
}

function cells(line: string): string[] {
  return line
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim().replace(/^`(.*)`$/, '$1'));
}

/** `audio/<…>/<name>.<ext>` with no empty, `.` or `..` segment. */
function isAudioPath(file: string): boolean {
  const segments = file.split('/');
  return (
    segments[0] === AUDIO_DIR &&
    segments.length >= 2 &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..' && !segment.includes('\\')) &&
    AUDIO_EXTENSIONS.test(file)
  );
}

function audioFilesOnDisk(assetsDir: string): string[] {
  const root = join(assetsDir, AUDIO_DIR);
  if (!existsSync(root)) return [];
  const files: string[] = [];
  const walk = (directory: string, relative: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const child = posix.join(relative, entry.name);
      if (entry.isDirectory()) walk(join(directory, entry.name), child);
      else if (AUDIO_EXTENSIONS.test(entry.name)) files.push(child);
    }
  };
  walk(root, AUDIO_DIR);
  return files.sort();
}

/** The music of a video: stable for its Video ID, so a re-render keeps the same track. */
export function musicFor(library: AudioLibrary, videoId: string): AudioAsset {
  let hash = 0;
  for (const char of videoId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return library.music[hash % library.music.length]!;
}
