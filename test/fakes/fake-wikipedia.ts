import { WikipediaError, type WikipediaArticle, type WikipediaClient } from '../../src/ports/wikipedia.ts';

/** Serves articles registered by title or URL; anything else is `not_found`. */
export class FakeWikipediaClient implements WikipediaClient {
  readonly requests: string[] = [];
  readonly #articles = new Map<string, WikipediaArticle>();

  add(article: WikipediaArticle): void {
    this.#articles.set(article.title, article);
    this.#articles.set(article.url, article);
  }

  async fetchArticle(titleOrUrl: string): Promise<WikipediaArticle> {
    this.requests.push(titleOrUrl);
    const article = this.#articles.get(titleOrUrl);
    if (!article) throw new WikipediaError('not_found', `No article for ${titleOrUrl}`);
    return article;
  }
}
