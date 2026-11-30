import type { Action } from 'svelte/action';

/** A 1x1 transparent GIF. `data:` is allowed by the CSP's `img-src`. */
const BLANK_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/*
 * Graceful degradation for remote RA images (badges, game icons, avatars).
 *
 * Real RA data 404s now and then — a deleted badge, a user without an avatar —
 * and a failed <img> otherwise renders as the browser's broken-image glyph.
 * Swapping in a blank pixel keeps the box at the width/height its stylesheet
 * gave it (so nothing shifts), and `data-broken` lets tokens.css paint it as a
 * neutral placeholder tile. Merely removing `src` is not enough: Chromium still
 * draws the broken-image glyph for an <img> that lost its source.
 *
 * A later real load (the `src` prop changing) clears the flag again.
 */
export const imgFallback: Action<HTMLImageElement> = (img) => {
  function markBroken(): void {
    if (img.getAttribute('src') === BLANK_PIXEL) return;
    img.dataset.broken = '';
    img.src = BLANK_PIXEL;
  }

  function handleLoad(): void {
    if (img.getAttribute('src') !== BLANK_PIXEL) delete img.dataset.broken;
  }

  img.addEventListener('error', markBroken);
  img.addEventListener('load', handleLoad);

  // The failure can predate this listener when the response was already cached.
  if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) markBroken();

  return {
    destroy() {
      img.removeEventListener('error', markBroken);
      img.removeEventListener('load', handleLoad);
    },
  };
};
