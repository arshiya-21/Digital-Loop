/*! SandMan Digital Loop Studio — 07j-level-contrast.js
 *  The fill level must be seen in every vessel window.
 *  The return sand silo, the return sand hopper and the coal dust bin draw their contents almost black (#2f2b28,
 *  #161514) behind a window whose empty part is a dark mesh (#23282d). The level did follow the plant (19b-level-fill.js),
 *  but full and empty looked the same, so a silo at 97 % and one at 5 % showed the same black window. Their contents
 *  are drawn here in a lighter used-sand / coal tone (the grain on top stays), so the sand stands out from the mesh. */
(() => {
  const TONE = { dl_return_sand_silo: '#7a6c5b', dl_return_sand_hopper: '#7a6c5b', dl_coal_dust_bin: '#57534e' };
  // the first shape inside the level clip is the contents: <g clip-path="url(#sm-…-lv6)"><path d="…" fill="#2f2b28"/>
  const FILL = /(clip-path="url\(#sm-[^)"]*-lv\d+\)"><path d="[^"]*" fill=")(#2f2b28|#161514)(")/g;
  Object.keys(TONE).forEach(k => {
    const fix = s => (s ? s.replace(FILL, (m, a, c, z) => a + TONE[k] + z) : s);
    if (typeof SMLIB_SRC !== 'undefined' && SMLIB_SRC[k]) SMLIB_SRC[k] = fix(SMLIB_SRC[k]);
    if (typeof DL_SRC !== 'undefined' && DL_SRC[k]) DL_SRC[k] = fix(DL_SRC[k]);
    if (typeof SMLIB_URL !== 'undefined') Object.keys(SMLIB_URL).forEach(u => u.startsWith(k + ':') && delete SMLIB_URL[u]);
    if (typeof LV_HAS !== 'undefined' && LV_HAS) delete LV_HAS[k];
  });
})();
