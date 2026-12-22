/**
 * Which menu item is the current page: the longest address the page is under, so
 * /bank/reconcile highlights "Reconcile" and not "Bank" too. Tested in tests/nav.test.ts.
 */
export function activeHref(pathname: string | null, hrefs: readonly string[]): string | null {
  if (pathname === null) return null;
  let best: string | null = null;
  for (const href of hrefs) {
    const under = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`) || pathname.startsWith(`${href}?`);
    if (under && (best === null || href.length > best.length)) best = href;
  }
  return best;
}
