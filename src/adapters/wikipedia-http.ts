import { wikipediaArticleOf } from '../domain/wikipedia-url.ts';
import { WikipediaError, type WikipediaArticle, type WikipediaClient } from '../ports/wikipedia.ts';

/**
 * A descriptive User-Agent, as the Wikimedia User-Agent policy asks of API clients (plan
 * §6.2). It names the tool only; no operator contact details are sent.
 */
export const WIKIPEDIA_USER_AGENT = 'auto-generate-short-video/0.1 (YouTube Shorts topic bank; Source Snapshot capture)';
const TIMEOUT_MS = 30_000;

export interface HttpWikipediaClientOptions {
  userAgent?: string;
  fetch?: typeof fetch;
}

/**
 * Fetches an article's plain text and current revision ID in one request to the MediaWiki
 * Action API of its language edition (`action=query`, TextExtracts `explaintext` plus
 * `revisions`). ADR-0016's "Wikipedia REST API" is read as Wikipedia's official API: the REST
 * endpoints return only HTML or a summary, while Layer 1 needs clean full text (operator
 * decision, 19/11/2026). Redirects are followed and the canonical title returned, so the
 * caller can tell a renamed article from the one it asked for.
 */
export class HttpWikipediaClient implements WikipediaClient {
  readonly #userAgent: string;
  readonly #fetch: typeof fetch;

  constructor(options: HttpWikipediaClientOptions = {}) {
    this.#userAgent = options.userAgent ?? WIKIPEDIA_USER_AGENT;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  async fetchArticle(titleOrUrl: string): Promise<WikipediaArticle> {
    const target = /^https?:\/\//i.test(titleOrUrl)
      ? wikipediaArticleOf(titleOrUrl)
      : { host: 'en.wikipedia.org', title: titleOrUrl.trim() };
    if (target === null || target.title === '') throw new WikipediaError('not_found', `${titleOrUrl} is not a Wikipedia article URL`);

    const query = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      redirects: '1',
      prop: 'extracts|revisions|info',
      explaintext: '1',
      exsectionformat: 'plain',
      rvprop: 'ids',
      inprop: 'url',
      titles: target.title,
    });
    const url = `https://${target.host}/w/api.php?${query}`;
    let response: Response;
    try {
      response = await this.#fetch(url, {
        headers: { 'User-Agent': this.#userAgent, 'Api-User-Agent': this.#userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new WikipediaError('network', `request to ${target.host} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (response.status === 429 || response.status >= 500) {
      throw new WikipediaError('network', `${target.host} answered HTTP ${response.status}`);
    }
    if (!response.ok) throw new WikipediaError('other', `${target.host} answered HTTP ${response.status}`);

    let body: QueryResponse;
    try {
      body = (await response.json()) as QueryResponse;
    } catch {
      throw new WikipediaError('other', `${target.host} returned a response that is not JSON`);
    }
    if (body.error) throw new WikipediaError('other', `API error ${body.error.code ?? ''}: ${body.error.info ?? ''}`.trim());
    const page = body.query?.pages?.[0];
    if (!page || page.missing || page.invalid) throw new WikipediaError('not_found', `no article "${target.title}" on ${target.host}`);
    const revisionId = page.revisions?.[0]?.revid;
    if (typeof page.title !== 'string' || typeof revisionId !== 'number') {
      throw new WikipediaError('other', `${target.host} returned no title or revision for "${target.title}"`);
    }
    return {
      url: page.canonicalurl ?? `https://${target.host}/wiki/${encodeURIComponent(page.title.replaceAll(' ', '_'))}`,
      title: page.title,
      revisionId: String(revisionId),
      text: page.extract ?? '',
    };
  }
}

interface QueryResponse {
  error?: { code?: string; info?: string };
  query?: {
    pages?: {
      title?: string;
      missing?: boolean;
      invalid?: boolean;
      extract?: string;
      canonicalurl?: string;
      revisions?: { revid?: number }[];
    }[];
  };
}
