export type Locale = 'bn' | 'en';
export type Route = { locale: Locale; page: 'home' | 'store' | 'notFound'; id?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Paths are deliberately limited: unknown URLs never silently show the home page. */
export function routeFor(pathname: string): Route {
  const parts = pathname.split('/').filter(Boolean);
  const locale: Locale = parts[0] === 'en' ? 'en' : 'bn';
  const path = locale === 'en' ? parts.slice(1) : parts;
  if (path.length === 0) return { locale, page: 'home' };
  // A parameterless store route is the prerendered shell for Pages rewrites.
  if (path[0] === 'store' && path.length === 1) return { locale, page: 'store' };
  if (path[0] === 'store' && path.length === 2 && UUID.test(path[1] ?? '')) {
    return { locale, page: 'store', id: path[1] };
  }
  return { locale, page: 'notFound' };
}

export function homePath(locale: Locale): string { return locale === 'en' ? '/en/' : '/'; }
export function storePath(locale: Locale, id: string): string {
  if (!UUID.test(id)) throw new Error('Invalid store id');
  return `${locale === 'en' ? '/en' : ''}/store/${id}/`;
}
export function languagePath(route: Route): string {
  const target = route.locale === 'bn' ? 'en' : 'bn';
  if (route.page === 'store' && route.id) return storePath(target, route.id);
  return homePath(target);
}
