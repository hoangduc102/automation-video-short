/** `https://<lang>.wikipedia.org/wiki/<Title>`, the only Wikipedia URL form a Topic may declare. */
const WIKIPEDIA_HOST = /^[a-z][a-z-]*\.wikipedia\.org$/;

/** True when the URL is on a Wikipedia host, whether or not it is a well-formed article URL. */
export function isWikipediaHost(url: URL): boolean {
  return WIKIPEDIA_HOST.test(url.hostname);
}

/**
 * The article of a Wikipedia URL: its host (the language edition) and its title with
 * underscores as spaces. Null when the URL is not an article URL (`/wiki/<Title>`).
 */
export function wikipediaArticleOf(raw: string): { host: string; title: string } | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !isWikipediaHost(url) || !url.pathname.startsWith('/wiki/')) return null;
  let title: string;
  try {
    title = spacedTitle(decodeURIComponent(url.pathname.slice('/wiki/'.length)));
  } catch {
    return null;
  }
  return title === '' ? null : { host: url.hostname, title };
}

/**
 * Compares article titles as MediaWiki does: underscores are spaces and the first letter is
 * case-insensitive. Two titles with different keys are different articles, so a fetch that
 * comes back under another key was redirected (the article was renamed).
 */
export function wikipediaTitleKey(title: string): string {
  const spaced = spacedTitle(title);
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function spacedTitle(title: string): string {
  return title.replaceAll('_', ' ').replace(/\s+/g, ' ').trim();
}
