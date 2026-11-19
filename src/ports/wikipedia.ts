export interface WikipediaArticle {
  /** Canonical article URL. */
  url: string;
  title: string;
  revisionId: string;
  /** Plain article text, the basis of a Source Snapshot. */
  text: string;
}

/**
 * Wikipedia's official API with a proper User-Agent (plan §6.2, ADR-0016): the article's plain
 * text and current revision, following redirects to the canonical title. Rejects with
 * WikipediaError.
 */
export interface WikipediaClient {
  fetchArticle(titleOrUrl: string): Promise<WikipediaArticle>;
}

export type WikipediaErrorKind = 'not_found' | 'network' | 'other';

export class WikipediaError extends Error {
  readonly kind: WikipediaErrorKind;

  constructor(kind: WikipediaErrorKind, message: string) {
    super(message);
    this.name = 'WikipediaError';
    this.kind = kind;
  }
}
