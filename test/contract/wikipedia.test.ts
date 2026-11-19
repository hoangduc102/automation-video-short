import { describe, expect, it } from 'vitest';
import { HttpWikipediaClient } from '../../src/adapters/wikipedia-http.ts';
import { WikipediaError } from '../../src/ports/wikipedia.ts';
import { MIN_WIKIPEDIA_CHARS } from '../../src/topics/sync.ts';

/**
 * Adapter contract test against the real Wikipedia API (spec: secondary suites). Opt-in:
 * runs only with CONTRACT_WIKIPEDIA=1, e.g. `CONTRACT_WIKIPEDIA=1 npx vitest run test/contract`.
 */
describe.skipIf(process.env.CONTRACT_WIKIPEDIA !== '1')('Wikipedia API contract', () => {
  const client = new HttpWikipediaClient();

  it('returns plain text and a numeric revision ID for an article URL', async () => {
    const article = await client.fetchArticle('https://en.wikipedia.org/wiki/Decoy_effect');

    expect(article.title).toBe('Decoy effect');
    expect(article.url).toBe('https://en.wikipedia.org/wiki/Decoy_effect');
    expect(article.revisionId).toMatch(/^\d+$/);
    expect(article.text.length).toBeGreaterThan(MIN_WIKIPEDIA_CHARS);
    expect(article.text).toMatch(/decoy/i);
    // Plain text, not wikitext or HTML.
    expect(article.text).not.toMatch(/<\/?[a-z][^>]*>|\[\[|\{\{|^==/m);
  });

  it('follows a redirect and reports the canonical title', async () => {
    const article = await client.fetchArticle('https://en.wikipedia.org/wiki/Asymmetric_dominance_effect');

    expect(article.title).toBe('Decoy effect');
  });

  it('rejects a missing article as not_found', async () => {
    const failure = await client.fetchArticle('https://en.wikipedia.org/wiki/Zz_no_such_article_4f8e2c').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(WikipediaError);
    expect((failure as WikipediaError).kind).toBe('not_found');
  });
});
