import { ConfigError, readDataDir } from '../config/config.ts';
import type { Env } from '../config/env-reader.ts';
import { databaseFile, openDatabase } from '../db/database.ts';
import type { Clock } from '../ports/clock.ts';
import type { WikipediaClient } from '../ports/wikipedia.ts';
import { ExitCode } from '../process/exit-codes.ts';
import { loadTopicBank, TopicBankError } from './bank.ts';
import { syncTopicBank, type TopicReport, type TopicsReport, type TopicsScope } from './sync.ts';

export type TopicsCommand = TopicsScope;

export interface TopicsDeps {
  env: Env;
  /** The Topic bank directory, `topics/` at the project root. */
  topicsDir: string;
  command: TopicsCommand;
  ports: { wikipedia: WikipediaClient; clock: Clock };
  /** Receives the human-readable report, one line at a time. */
  output: { write(line: string): void };
}

export interface TopicsOutcome {
  exitCode: ExitCode;
  /** Null when nothing was synced (invalid bank, unknown slug, configuration error). */
  report: TopicsReport | null;
}

/**
 * The `topics sync` and `topics refresh <slug>` commands (plan §6.2): reads the Topic bank,
 * syncs it into the shared database and reports every Topic and every broken source. Exit
 * code OK when every synced Topic has all its sources; TOPICS_INVALID when the bank cannot be
 * read (nothing is written) or any source is broken.
 */
export async function runTopics(deps: TopicsDeps): Promise<TopicsOutcome> {
  const { output, command } = deps;
  let dataDir: string;
  try {
    dataDir = readDataDir(deps.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    output.write(error.message);
    return { exitCode: ExitCode.CONFIG_INVALID, report: null };
  }

  let bank;
  try {
    bank = loadTopicBank(deps.topicsDir);
  } catch (error) {
    if (!(error instanceof TopicBankError)) throw error;
    output.write(`${error.message}\nNothing was synced; fix the Topic bank and run the command again.`);
    return { exitCode: ExitCode.TOPICS_INVALID, report: null };
  }
  if (command.kind === 'refresh' && !bank.some((topic) => topic.slug === command.slug)) {
    output.write(`No Topic with slug "${command.slug}" in ${deps.topicsDir}/*.yaml`);
    return { exitCode: ExitCode.USAGE, report: null };
  }

  const db = openDatabase(databaseFile(dataDir));
  try {
    const report = await syncTopicBank({ db, topicsDir: deps.topicsDir, ...deps.ports }, bank, command);
    for (const line of formatReport(command, report)) output.write(line);
    const broken = report.topics.some((topic) => topic.sources.some((source) => source.outcome === 'broken'));
    return { exitCode: broken ? ExitCode.TOPICS_INVALID : ExitCode.OK, report };
  } finally {
    db.close();
  }
}

function formatReport(command: TopicsCommand, report: TopicsReport): string[] {
  const declared = report.topics.filter((topic) => topic.removed === undefined);
  const ready = declared.filter((topic) => topic.sourcesReady).length;
  const brokenSources = declared.flatMap((topic) => topic.sources).filter((source) => source.outcome === 'broken').length;
  const name = command.kind === 'sync' ? 'topics sync' : `topics refresh ${command.slug}`;
  const lines = [`${name}: ${declared.length} Topic(s), ${ready} with every source captured, ${brokenSources} broken source(s)`];
  for (const topic of report.topics) lines.push(...formatTopic(topic));
  return lines;
}

function formatTopic(topic: TopicReport): string[] {
  if (topic.removed === 'deleted') return [`${topic.slug}: deleted (no longer in YAML, no video referenced it)`];
  if (topic.removed === 'retired') return [`${topic.slug}: retired (no longer in YAML; kept because videos reference it, never picked again)`];
  const head = topic.sourcesReady
    ? `${topic.slug}: every source has a snapshot (status ${topic.status})`
    : `${topic.slug}: NOT READY, a source has no snapshot (status ${topic.status})`;
  return [
    head,
    ...topic.sources.map((source) => {
      const revision = source.revision === undefined ? '' : ` (revision ${source.revision})`;
      const detail = source.outcome === 'broken' ? `BROKEN: ${source.problem}` : `${source.outcome}${revision}`;
      return `  ${source.url}: ${detail}${source.note === undefined ? '' : `; note: ${source.note}`}`;
    }),
  ];
}
