/** An iPhone or iPad. iPadOS calls itself a Mac; no Mac has a touch screen. */
export function isIos(
  nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = window.navigator,
): boolean {
  return (
    /iPhone|iPad|iPod/.test(nav.userAgent) ||
    (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
  );
}

/** On an iPhone, "Add to Home Screen" makes an app of the site, not a bookmark.
 *
 * Push alerts (0418) need it: Apple gives them only to a home-screen app. The
 * other platforms keep the "browser" manifest, whose sign-in with Discord or
 * Google goes out and back more reliably (index.html). */
export function pointAtIosManifest(): void {
  if (!isIos()) return;
  document.querySelector('link[rel="manifest"]')?.setAttribute('href', '/manifest-ios.webmanifest');
}
