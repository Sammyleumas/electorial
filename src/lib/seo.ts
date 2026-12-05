/**
 * Dynamic SEO metadata helper for public routes, candidate profiles, and announcements.
 */

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string) {
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export function applyPageSeo(input: {
  title: string;
  description: string;
  canonicalPath?: string;
  noIndex?: boolean;
}) {
  document.title = input.title;
  upsertMeta('name', 'description', input.description);
  upsertMeta('property', 'og:title', input.title);
  upsertMeta('property', 'og:description', input.description);
  upsertMeta('property', 'og:site_name', 'DEPT-VOTE');
  upsertMeta('name', 'twitter:title', input.title);
  upsertMeta('name', 'twitter:description', input.description);
  upsertMeta('name', 'robots', input.noIndex ? 'noindex, nofollow' : 'index, follow');

  const url = `${window.location.origin}${input.canonicalPath ?? window.location.pathname}`;
  upsertMeta('property', 'og:url', url);
  upsertCanonical(url);
}
