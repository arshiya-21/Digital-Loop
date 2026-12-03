/*! SandMan Digital Loop Studio — 07i-muller-no-lamp.js
 *  v9.64 — the sand muller drawings without the status-light tower (green / amber / red lamps on a pole).
 *  The running state already shows on the drawing itself (turning wheel, moving sand), so the lamps are not needed.
 *  Both mullers come in all 7 colours (light blue, blue, red, green, grey, orange, steel). */
(() => {
  const LAMP = /<rect x="[\d.]+" y="[\d.]+" width="6" height="18" class="f ol"\/>(?:<rect class="lamp lamp-[rag]"[^>]*\/><rect [^>]*fill="#fff" opacity="\.3"\/>){3}/g;
  ['dl_sand_muller_pan', 'dl_sand_muller_toprotor'].forEach(k => {
    if (typeof SMLIB_SRC !== 'undefined' && SMLIB_SRC[k]) SMLIB_SRC[k] = SMLIB_SRC[k].replace(LAMP, '');
    if (typeof DL_SRC !== 'undefined' && DL_SRC[k]) DL_SRC[k] = DL_SRC[k].replace(LAMP, '');
    if (typeof DL_PAINT !== 'undefined' && DL_PAINT[k]) {
      const P = DL_PAINT[k];
      const ALL = {
        lightblue: '--sm-body:#8fb3cc;--sm-frame:#5b7d96;--sm-motor:#2c4c74',
        blue: '--sm-body:#2f5b8c;--sm-frame:#1f3550;--sm-motor:#2c4c74',
        red: '--sm-body:#9b2a26;--sm-frame:#4b1714;--sm-motor:#3a434c',
        green: '--sm-body:#3e6b48;--sm-frame:#223d28;--sm-motor:#3a434c',
        grey: '--sm-body:#8c959d;--sm-frame:#3f4851;--sm-motor:#545e68',
        orange: '--sm-body:#c56e22;--sm-frame:#5a330f;--sm-motor:#3a434c',
        steel: '--sm-body:#b9c1c9;--sm-frame:#6f7984;--sm-motor:#545e68',
      };
      DL_PAINT[k] = Object.fromEntries(Object.keys(ALL).map(c => [c, P[c] || ALL[c]]));
    }
    if (typeof SMLIB_URL !== 'undefined') Object.keys(SMLIB_URL).forEach(u => u.startsWith(k + ':') && delete SMLIB_URL[u]);
  });
})();
