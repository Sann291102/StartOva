/**
 * The page a person was on their way to (`?next=`), or null.
 *
 * The address is typed by whoever made the link, so only a path of this site
 * counts. `//other.site` and `/\other.site` start with a slash and still leave
 * the site in a browser, which is why the result is parsed and compared rather
 * than looked at.
 */
export function nextPath(search: string): string | null {
  const next = new URLSearchParams(search).get('next');
  if (!next?.startsWith('/')) return null;
  const HERE = 'http://here.invalid';
  try {
    const url = new URL(next, HERE);
    // `/.//other.site` is of this site until its dots are resolved; what is left then leaves it.
    return url.origin === HERE && !url.pathname.startsWith('//') ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}
