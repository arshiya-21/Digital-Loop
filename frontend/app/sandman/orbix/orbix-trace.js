/* Ported from MyOrbix assets/orbix-trace.js by frontend/studio/port-trace.mjs — do not edit by hand; edit the port script and run it again. */
/*! MyOrbix — component traceability on the loop
 *  A small blinking marker sits on the traced machines (moulding line, pouring, shakeout, return sand / cooler, muller).
 *  Clicking it shows which component is there now, worked out from Production Booking (Total Mould Made):
 *  the mould at a stage = moulds made so far − that stage's box position; Production Booking says whose mould it is.
 *  Booking, settings and marker look come from the open loop on Digital Loop's server (sandman/trace.mjs). */
(function () {
  if (typeof tagSev !== 'function') return;
  const DEF = {
    loops: [{ id: "L1", name: "Sand loop · Mixer MX-1", lines: ["DISA-1", "DISA-2", "DISA-3"], level: "line", cycle: 1500 }],
    cfg: {"DISA-1": {"cycle": 300, "pour": 18, "cool": 0, "coolU": "moulds", "shake": 0, "ret": 0, "mix": 0}, "DISA-2": {"cycle": 300, "pour": 18, "cool": 0, "coolU": "moulds", "shake": 0, "ret": 0, "mix": 0}, "DISA-3": {"cycle": 300, "pour": 18, "cool": 0, "coolU": "moulds", "shake": 0, "ret": 0, "mix": 0}},
    pb: [["DISA-1", "142764-A", 371, 371, 1], ["DISA-1", "142764-A", 412, 688, 371], ["DISA-1", "142764-A", 722, 860, 189], ["DISA-2", "525228-A", 384, 384, 1], ["DISA-2", "525228-A", 411, 487, 109], ["DISA-2", "528007-A", 495, 510, 30], ["DISA-2", "528007-A", 537, 573, 44], ["DISA-2", "528007-A", 585, 636, 77], ["DISA-2", "528007-A", 647, 691, 82], ["DISA-2", "528007-A", 721, 767, 79], ["DISA-2", "528007-A", 782, 804, 29], ["DISA-2", "528868-A", 833, 851, 29], ["DISA-3", "509961-A", 353, 353, 1], ["DISA-3", "509961-A", 480, 632, 192], ["DISA-3", "142762-A", 634, 677, 87], ["DISA-3", "142762-A", 691, 692, 4], ["DISA-3", "142762-A", 715, 861, 286]]
  };
  const CNAME = {"142764-A": "5-1/4\" CENTURION HYDRANT SEAT RING CASTING", "525228-A": "3/4\" ANGLE METER BALL VALVE BODY CASTING", "528007-A": "SPUD CASTING", "528868-A": "6\" SADDLE AC150 J979", "509961-A": "1\" BALL VALVE BODY CASTING", "142762-A": "2-1/2\" HOSE NOZZLE"};
  const COL = ['#5F7B17', '#1f6feb', '#c2410c', '#7c3aed', '#0f766e', '#be185d', '#a16207', '#475569', '#0891b2', '#dc2626', '#65a30d', '#9333ea', '#ea580c', '#2563eb', '#db2777', '#15803d'];
  const STAGES = [['mould', 'Moulding line'], ['pour', 'Pouring line'], ['shake', 'Shakeout'], ['mull', 'Mixer area']];
  // which loop machine is which stage of which booking line (Line 1 = DISA-1 on this loop)
  // which machines are traced comes from the drawing itself: every moulding line, the pouring station and
  // shakeout with the same number, and the mixer(s); nothing is fixed to DISA-1..3
  const num = n => +((/(\d+)\s*$/.exec(n || '') || [0, 0])[1]);
  function MAP_() {
    const B = (DOC && DOC.blocks) || [], by = re => B.filter(b => re.test(b.type || '') && !/motor|drive/i.test(b.type || '')).sort((a, b) => num(a.name) - num(b.name));
    const ml = by(/moulding_line/i), po = by(/pouring/i), so = by(/shakeout/i), mx = by(/muller_pan|sand_muller|intensive_mixer|mixer/i), out = [];
    ml.forEach((b, i) => { out.push([b, 'mould', b.name]); const p = po.find(x => num(x.name) === num(b.name)) || po[i]; if (p) out.push([p, 'pour', b.name]);
      const s = so.find(x => num(x.name) === num(b.name)) || so[i]; if (s) out.push([s, 'shake', b.name]); });
    if (FIFO()) { by(/cooler/i).forEach(b => out.push([b, 'cool', '*cool'])); by(/return_sand/i).forEach(b => out.push([b, 'ret', '*ret'])); }
    mx.forEach(b => out.push([b, 'mull', '*']));
    return out;
  }
  /* 9 Dec: booking data from the customer file Consumptionbooking_08-Dec-2026_TO_09-Dec-2026_KW.xlsx
     was replaced at the user's request by the latest file only:
     Consumptionbooking_08-Dec-2026_TO_09-Dec-2026_SAVELLI.xlsx (8 Dec 08:13 to 9 Dec 10:25) = first moulding line ('@1').
     Rows with 0 moulds are left out. Replaces saved data once (version 'sav08'). */
  const KW = { v: 'sav09', day0: '2026-12-09T00:00:00', pb: [["@1", "51030590", 5, 74, 71.0, "CNH Hsg Final Drive 7704 (SGI) 51030590"], ["@1", "53031300", 74, 135, 63.0, "JD SUPPORT DRIVE MOUNT CLASS III 50 HP NETHERLAD [SGI] 53031300"], ["@1", "53031310010", 135, 151, 15.0, "JD UPRIGHT BOTTOM LH (SGI) 53031310010"], ["@1", "53030900", 151, 289, 122.0, "JD SUPPORT DRIVE MOUNT CLAS III (SGI) 53030900"], ["@1", "53031320010", 289, 304, 16.0, "JD UPRIGHT BOTTOM RH (SGI) 53031320010"], ["@1", "53030900", 304, 440, 128.0, "JD SUPPORT DRIVE MOUNT CLAS III (SGI) 53030900"], ["@1", "51012530", 440, 479, 38.0, "JD Clutch Hsg Reg ( Single Cavity) #51012530"], ["@1", "51012530", 480, 562, 81.0, "JD Clutch Hsg Reg ( Single Cavity) #51012530"], ["@1", "51017150010", 562, 626, 54.0, "ESCORTS CT EPI NEW TOOLING 51017150010"], ["@1", "51010620020", 626, 634, 10.0, "ITL TRANS HSG MST NEW 10040513BA 51010620020"], ["@1", "51017150010", 634, 684, 61.0, "ESCORTS CT EPI NEW TOOLING 51017150010"], ["@1", "51017940020", 684, 709, 26.0, "ESCORTS HT Single CL 1000 RPM 51017940020"], ["@1", "53031310010", 709, 758, 42.0, "JD UPRIGHT BOTTOM LH (SGI) 53031310010"], ["@1", "51010290010", 758, 835, 55.0, "CNH A C 1235 NEW 1690 [1235] ECN 51010290010"], ["@1", "51012880020", 835, 903, 42.0, "CNH GEAR BOX HSG.1388 \\ 4672 51012880020"], ["@1", "51014920", 903, 959, 31.0, "CARRARO G.B. HSG 470665 (12301) 51014920"], ["@1", "51014920", 960, 984, 13.0, "CARRARO G.B. HSG 470665 (12301) 51014920"], ["@1", "53010971", 984, 993, 8.0, "JD REAR AXLE HOUSING (PELICAN) 53010971"], ["@1", "51014920", 993, 1004, 14.0, "CARRARO G.B. HSG 470665 (12301) 51014920"], ["@1", "51016490", 1004, 1031, 30.0, "CARRARO INTERMEDIATE HSG 406638 51016490"], ["@1", "51011560020", 1031, 1046, 17.0, "CARRARO REAR HSG 465973 (550880) 51011560020"], ["@1", "51010300010", 1046, 1105, 71.0, "CNH 4237 NEW / CNH 286 51010300010"], ["@1", "51011660020", 1105, 1151, 54.0, "CNH MCH 6320 (6699)NEW 51011660020"], ["@1", "51010007", 1151, 1176, 30.0, "JD ILC CLUTCH HOUSING 24X8 HILO 51010007"], ["@1", "51011490010", 1176, 1217, 45.0, "POWER BUILD K10 SPEED REDUCER 51011490010"], ["@1", "51015030010", 1217, 1258, 46.0, "CARRARO REAR HSG 12192 51015030010"], ["@1", "51010290010", 1258, 1312, 45.0, "CNH A C 1235 NEW 1690 [1235] ECN 51010290010"], ["@1", "51012530", 1312, 1394, 110.0, "JD Clutch Hsg Reg ( Single Cavity) #51012530"], ["@1", "51011080010", 1394, 1437, 45.0, "TAFE CENTER HSG HITCH 51011080010"], ["@1", "51011080010", 1440, 1442, 3.0, "TAFE CENTER HSG HITCH 51011080010"], ["@1", "51011080010", 1442, 1460, 23.0, "TAFE CENTER HSG HITCH 51011080010"], ["@1", "53010002", 1460, 1502, 54.0, "JD (MANNHEIM) REAR AXLE HSG LH TWIN 53010002"], ["@1", "51012750010", 1502, 1547, 52.0, "ESCORT KUBOTA CT ECN 51012750010"], ["@1", "51011910", 1547, 1579, 37.0, "MONTANARI HOUSING MGV 34 S/M SMALL 51011910"], ["@1", "51018142", 1579, 1639, 50.0, "ESCORTS 3 CYL BLOCK EURO 5051018142"], ["@1", "51011370020", 1639, 1730, 110.0, "ITL TRANS. HSG. (MST) NEW 51011370020"], ["@1", "51011410010", 1730, 1746, 17.0, "MONTANARI HOUSING MGV 34 ML/L BIG 51011410010"], ["@1", "53011090", 1746, 1806, 60.0, "MONTANARI CARTER M76 / M77 53011090"], ["@1", "51011490010", 1806, 1867, 63.0, "POWER BUILD K10 SPEED REDUCER 51011490010"], ["@1", "51012530", 1867, 1919, 59.0, "JD Clutch Hsg Reg ( Single Cavity) #51012530"], ["@1", "51012530", 1920, 1971, 58.0, "JD Clutch Hsg Reg ( Single Cavity) #51012530"], ["@1", "51015030010", 1971, 1988, 19.0, "CARRARO REAR HSG 12192 51015030010"]] }; /* 10 Dec: same file as trace.html (Consumptionbooking_09-Dec-2026_TO_10-Dec-2026_SAVELLI.xlsx) */
  function S() {
    // (names of components from an uploaded booking are picked up below)
    const D = window.__dlTrace;
    if (D && !D.demo()) return { loops: [{ id: 'L1', lines: [], cycle: 1500 }], cfg: {}, pb: [] };
    const s = JSON.parse(JSON.stringify(DEF));
    s.pb = KW.pb.map(r => r.slice()); s.day0 = KW.day0;
    s.loops = s.loops && s.loops.length ? s.loops : [{}];
    Object.assign(s.loops[0], { fifo: true, coolGap: { value: 60, unit: 'moulds' }, retGap: { value: 200, unit: 'moulds' } });
    s.sand = {"51010007":1100.0,"51010290010":1065.0,"51010300010":1135.0,"51010620020":1070.0,"51011080010":1100.0,"51011370020":1070.0,"51011410010":1040.0,"51011490010":1090.0,"51011560020":1100.0,"51011660020":1070.0,"51011910":1010.0,"51012530":950.0,"51012750010":1080.0,"51012880020":1030.0,"51014920":1065.0,"51015030010":1120.0,"51016490":1020.0,"51017150010":1120.0,"51017940020":1010.0,"51018142":1010.0,"51030590":1185.0,"53010002":1050.0,"53010971":1050.0,"53011090":1170.0,"53030900":1210.0,"53031300":1100.0,"53031310010":1100.0,"53031320010":1100.0};
    s.pb.forEach(r => { if (r[5]) CNAME[r[1]] = r[5]; });
    return s;
  }
  let st = S(), stT = 0, stRaw = null;
  const comps = () => [...new Set(st.pb.map(r => r[1]))];
  const col = c => COL[comps().indexOf(c) % COL.length];
  let RC = {}, RCst = null;
  const runs = l => { if (RCst !== st) { RC = {}; RCst = st; } return RC[l] || (RC[l] = runs0(l)); };
  const lineOf = n => /^@\d+$/.test(n) ? (LINES()[+n.slice(1) - 1] || n) : n; // '@1' = the first moulding line on the drawing (file without a line column)
  const runs0 = l => st.pb.filter(r => lineOf(r[0]) === l && r[4] > 0 && r[3] > r[2]).map(r => ({ c: r[1], a: r[2], b: r[3], rate: r[4] / (r[3] - r[2]) })).sort((x, y) => x.a - y.a);
  function boxesAt(l, t) { let n = 0; for (const r of runs(l)) { if (t <= r.a) break; n += (Math.min(t, r.b) - r.a) * r.rate; } return n; }
  function boxInfo(l, n) { let c0 = 0; for (const r of runs(l)) { const tot = (r.b - r.a) * r.rate; if (n <= c0 + tot) return { c: r.c, t: r.a + (n - c0) / r.rate, i: Math.ceil(n - c0), tot: Math.round(tot) }; c0 += tot; } return null; }
  // pouring → shakeout gap: either a number of moulds (moves with the line) or minutes (clock time)
  const cfgOf = l => st.cfg[l] || st.cfg[Object.keys(st.cfg)[0]] || { pour: 18 };
  const shakeGap = l => { const c = cfgOf(l); return { v: Math.max(0, +c.cool || 0), min: c.coolU ? c.coolU === 'min' : true /* saved before 9 Dec: the gap was in minutes */ }; };
  function offs(l) {
    const c = cfgOf(l), cy = +c.cycle || LCY(), pr = Math.min(+c.pour >= 0 ? +c.pour : 18, cy), g = shakeGap(l);
    return { mould: 0, pour: pr, shake: pr + (g.min ? 0 : g.v), mull: cy };
  }
  const LINES = () => { const ml = ((DOC && DOC.blocks) || []).filter(b => /moulding_line/i.test(b.type || '')).map(b => b.name); const L = ml.length ? ml : ((st.loops && st.loops[0] && st.loops[0].lines) || Object.keys(st.cfg)); return L; };
  const LCY = () => +((st.loops && st.loops[0] && st.loops[0].cycle) || 1500);
  const combinedAt = t => LINES().reduce((a, l) => a + boxesAt(l, t), 0);
  const TC = new Map(); let TCst = null;
  function timeAtCombined(n) { if (TCst !== st) { TC.clear(); TCst = st; } const k = Math.round(n * 10); if (!TC.has(k)) TC.set(k, timeAtCombined0(n)); return TC.get(k); }
  function timeAtCombined0(n) { const t0 = Math.min(...st.pb.map(r => r[2])); let lo = t0, hi = Math.max(...st.pb.map(r => r[3])) + 600; if (n <= 0) return t0; if (combinedAt(hi) < n) return null; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (combinedAt(m) < n) lo = m; else hi = m; } return hi; }
  // one cycle = Total Mould Made of all lines together: the sand entering the mixer now was moulded when the combined count was one cycle lower
  function mixAt(t) { const n = combinedAt(t) - LCY(), tm = n < 0 || !st.pb.length ? null : timeAtCombined(n); /* n = 0: exactly one cycle → the start of the first run */ const rows = LINES().map(l => { if (tm == null) return { l, b: null, r: 0 }; const r = runs(l).find(r => tm >= r.a && tm <= r.b); return { l, b: r ? { c: r.c, t: tm } : null, r: r ? r.rate : 0 }; }); const tot = rows.reduce((a, x) => a + x.r, 0) || 1; return rows.map(x => Object.assign(x, { s: x.r / tot })); }
  /* FIFO loop: after shakeout the sand of all lines moves through the cooler drum and return sand in order,
     so what is there now is the sand that left the shakeouts one gap earlier. A gap in moulds counts the moulds
     of all lines added together; a gap in minutes is clock time. FIFO off: these two stages are not traced. */
  const LOOP = () => (st.loops && st.loops[0]) || {};
  const FIFO = () => !!LOOP().fifo;
  const gapOf = k => { const g = LOOP()[k + 'Gap'] || {}; return { v: Math.max(0, +g.value || 0), unit: ['min', 't'].includes(g.unit) ? g.unit : 'moulds' }; };
  /* 10 Dec: step back from moment tm by v moulds / v tonnes of sand / v minutes (null = before the data) */
  function backBy(tm, v, unit) {
    if (!v) return tm; if (unit === 'min') return tm - v;
    let n = combinedAt(tm);
    if (unit === 't') { let rem = v * 1000, it = 0; while (rem > 0 && n > 0 && it++ < 20000) { const t2 = timeAtCombined(n); if (t2 == null) return null; const mix = compAt(t2); rem -= mix.length ? mix.reduce((s, x) => s + x.s * sandKg(x.c), 0) : (+LP().sandKg || 1100); n -= 1; } }
    else n -= v;
    return n < 0 || !st.pb.length ? null : timeAtCombined(n);
  }
  function poolAt(k, t) {
    let tm = t;
    /* 10 Dec: return sand starts at the cooler drum OUTLET: step back over the return gap, then over the cooler drum's own content, then the shakeout gap */
    for (const s of (k === 'ret' ? ['ret', 'coolCap', 'cool'] : ['cool'])) {
      const g = s === 'coolCap' ? { v: +LOOP().coolCap || 10, unit: LOOP().coolCapU || 't' } : gapOf(s);
      tm = backBy(tm, g.v, g.unit);
      if (tm == null) break;
    }
    const rows = LINES().map(l => { const b = tm == null ? null : at(l, 'shake', tm); if (!b) return { l, b: null, r: 0 }; const r = runs(l).find(r => b.t >= r.a && b.t <= r.b); return { l, b: { c: b.c, t: b.t }, r: r ? r.rate : 0 }; });
    const tot = rows.reduce((a, x) => a + x.r, 0) || 1; return rows.map(x => Object.assign(x, { s: x.r / tot }));
  }
  const shareAt = (l, t) => l === '*cool' ? poolAt('cool', t) : l === '*ret' ? poolAt('ret', t) : mixAt(t);
  function at(l, k, t) { if (k === 'shake' && shakeGap(l).min) t -= shakeGap(l).v; const n = boxesAt(l, t) - offs(l)[k]; if (n < 1) return null; const b = boxInfo(l, n); return b ? Object.assign(b, { n: Math.floor(n) }) : null; }
  function nextChange(l, k, t) {
    const o = offs(l)[k];
    let c0 = 0;
    for (const r of runs(l)) { // first box of each run reaching stage k
      const n1 = c0 + 1; c0 += (r.b - r.a) * r.rate;
      const n = n1 + o; // moulds made when that box is at stage k
      const tt = timeAtCount(l, n);
      if (tt != null && tt > t) return { c: r.c, t: tt };
    }
    return null;
  }
  function timeAtCount(l, n) { let c0 = 0; for (const r of runs(l)) { const tot = (r.b - r.a) * r.rate; if (n <= c0 + tot) return r.a + (n - c0) / r.rate; c0 += tot; } return null; }
  // plant time: replays the booking day in step with the clock (booking starts 08:00)
  const API = () => { try { return window.__dlTrace ? window.__dlTrace.api() : ''; } catch (e) { return ''; } };
  const ZONE = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } }; // this screen's timezone: the plant clock
  const get = u => fetch(u, { credentials: 'same-origin', headers: { 'x-requested-with': 'digital-loop' } }).then(r => (r.ok ? r.json() : null));
  // LOOPKEY: which loop the data is for · ON: the booking is connected · CAN: may move and style them
  // HIDE: the loop's markers are hidden (Hide traceability on canvas, in Component traceability)
  let LIVE = false, D0 = 0, LOOPKEY = null, ON = false, CAN = false, HIDE = false;
  async function loadLive() {
    const D = window.__dlTrace, key = D ? D.key() : 'demo';
    if (key !== LOOPKEY) {
      LOOPKEY = key; LIVE = false; st = S(); ON = !D || D.demo(); CAN = ON; HIDE = false;
      closePop(); POS = {}; DCFG = dcfg0(); LCFG = {};
      const lay = document.getElementById('Ltrc'); if (lay) lay.innerHTML = '';
      const kept = cacheGet(key); if (kept) use(kept);
      if (D) D.look().then(x => { if (LOOPKEY !== key || !x) return; HIDE = !!x.hidden; POS = x.pos || {}; LCFG = x.layers || {}; if (x.dots) DCFG = Object.assign(dcfg0(), x.dots); CAN = !!x.canChange; }).catch(() => {});
    }
    const a = API(); if (!a) return;
    try {
      const [bk, se, so, lk] = await Promise.all([get(a + '/booking?tz=' + encodeURIComponent(ZONE())), get(a + '/settings'), get(a + '/source'), get(a + '/look')]);
      if (LOOPKEY !== key) return;
      if (so) ON = !!so.connected; if (lk) HIDE = !!lk.hidden;
      // a failed read keeps what is shown: the cached booking, or the last good one
      if (!bk || !se || (bk.error && !(bk.rows || []).length)) return;
      const got = { bk: { rows: bk.rows || [] }, se, on: ON, hide: HIDE };
      use(got); cachePut(key, got);
    } catch (e) {}
  }
  const cacheKey = key => 'dlTraceCache:' + key;
  function cacheGet(key) { if (key === 'demo') return null; try { return JSON.parse(localStorage.getItem(cacheKey(key))); } catch (e) { return null; } }
  function cachePut(key, x) { if (key === 'demo') return; try { localStorage.setItem(cacheKey(key), JSON.stringify(x)); } catch (e) {} }
  // booking rows and settings → what the markers count from
  function use(x) {
    try { const bk = x.bk, se = x.se; if (x.on != null) ON = !!x.on; if (x.hide != null) HIDE = !!x.hide;
      const rows = (bk && bk.rows) || [];
      const d = new Date(rows.length ? Math.min(...rows.map(r => r.start)) : Date.now()); d.setHours(0, 0, 0, 0); D0 = +d;
      const sl = ((se && se.loops) || [])[0] || {};
      st = { day0: new Date(D0), loops: [{ id: sl.id || 'L1', lines: sl.lines || [], cycle: sl.cycle || 1500, fifo: !!sl.fifo, coolGap: sl.coolGap || {}, retGap: sl.retGap || {},
          coolCap: sl.coolCap, coolCapU: sl.coolCapU, retCap: sl.retCap, retCapU: sl.retCapU, retCaps: sl.retCaps, retMode: sl.retMode, sandSrc: sl.sandSrc, sandKg: sl.sandKg }],
        sand: (se && se.sand) || {},
        cfg: Object.fromEntries(Object.entries(sl.pourGap || {}).map(([k, v]) => { const g = (sl.shakeGap || {})[k] || {}; return [k, { pour: v, cool: +g.value || 0, coolU: g.unit === 'min' ? 'min' : 'moulds' }]; })),
        pb: rows.map(r => [r.line, r.componentId, (r.start - D0) / 60000, (r.end - D0) / 60000, r.moulds]) };
      rows.forEach(r => { if (r.componentName) CNAME[r.componentId] = r.componentName; });
      LIVE = true;
    } catch (e) {}
  }
  function now() {
    if (LIVE) return (Date.now() - D0) / 60000;
    // demo replay: the booking file is one past day, so the clock is mapped onto the part of it where every stage,
    // the muller included, already has traced sand. With live Production Booking this becomes the real clock.
    const d = new Date(), m = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
    const ends = Math.max(...st.pb.map(r => r[3])) + 60;
    const f1 = timeAtCombined(LCY() + 1);
    const a = f1 == null ? Math.min(...st.pb.map(r => r[2])) : f1, span = Math.max(30, ends - a);
    return a + (m % span);
  }
  const fmt = m => { m = ((m % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.floor(m % 60)).padStart(2, '0'); };
  const day = m => { const d = st && st.day0 ? new Date(st.day0) : new Date(2026, 11, 5); d.setDate(d.getDate() + Math.floor(m / 1440)); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const css = document.createElement('style');
  css.textContent = `
  .trc-m{cursor:pointer}
  .trc-m.drg{cursor:grabbing}
  .trc-m .dot{stroke:#fff;stroke-width:2.5;animation:trcB 1.1s steps(2) infinite}
  .trc-m .halo{fill:none;stroke-width:3;opacity:.35}
  .trc-m .nm rect{fill:#fff;stroke-width:1.5}
  .trc-m .nm text{font-family:'IBM Plex Mono',ui-monospace,monospace;font-weight:700;fill:#0B1320}
  .trc-m:hover .dot,.trc-m.still .dot{animation:none}
  #trcCfg{position:fixed;z-index:99999;width:270px;background:#fff;border:1px solid #c9ced6;border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.18);font:12px/1.4 Inter,system-ui,sans-serif;color:#3a414a}
  #trcCfg .t{display:flex;align-items:center;padding:6px 10px;background:#2b3138;color:#fff;font-weight:600}#trcCfg .t button{all:unset;margin-left:auto;cursor:pointer;color:#aeb6c0}
  #trcCfg .r{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid #edf0f2}#trcCfg .r>span{width:56px;color:#6b7480;flex:none}#trcCfg label{white-space:nowrap;display:inline-flex;align-items:center;gap:4px}
  #trcCfg input[type=range]{flex:1;accent-color:#5F7B17}#trcCfg .sw{display:flex;gap:5px;flex-wrap:wrap;flex:1}
  #trcCfg .sw button{all:unset;cursor:pointer;width:18px;height:18px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px #c9ced6}#trcCfg .sw button.on{box-shadow:0 0 0 2px #14161a}
  #trcCfg .sw .auto{width:auto;border-radius:9px;padding:0 7px;font-size:10.5px;line-height:18px;background:#f4f6f8}
  .trc-l{pointer-events:all;cursor:pointer}.trc-l.adj{cursor:default}.trc-l .lbx{fill:none}.trc-l.adj .lbx{stroke:#5F7B17;stroke-width:2;stroke-dasharray:6 4;fill:rgba(0,0,0,0);cursor:move}
  .trc-l .lh{fill:#fff;stroke:#5F7B17;stroke-width:2;display:none}.trc-l.adj .lh{display:block}.trc-l .lh.tl,.trc-l .lh.br{cursor:nwse-resize}.trc-l .lh.tr,.trc-l .lh.bl{cursor:nesw-resize}
  .trc-l text{font-family:'IBM Plex Mono',ui-monospace,monospace;font-weight:600;letter-spacing:.02em;fill:#fff;paint-order:stroke;stroke:rgba(0,0,0,.3);stroke-width:1px;stroke-linejoin:round}
  #trcCfg .seg{display:flex;border:1px solid #c9ced6;border-radius:5px;overflow:hidden;flex:1}#trcCfg .seg button{all:unset;cursor:pointer;flex:1;text-align:center;padding:3px 4px;font-weight:600}#trcCfg .seg button+button{border-left:1px solid #c9ced6}#trcCfg .seg button.on{background:#5F7B17;color:#fff}
  #trcCfg .lh2{padding:6px 10px;background:#f4f7ec;font-weight:700;color:#5F7B17;border-bottom:1px solid #edf0f2}
  #trcPop .trc-set{margin-left:auto!important;font-size:14px;opacity:.75}#trcPop .trc-set+button{margin-left:8px!important}#trcPop .trc-set:hover{opacity:1}
  #trcCfg .f{display:flex;gap:6px;padding:7px 10px;background:#f4f6f8}#trcCfg .f button{all:unset;cursor:pointer;padding:4px 9px;border:1px solid #c9ced6;border-radius:4px;background:#fff;font-weight:600}
  @keyframes trcB{50%{opacity:.25}}
  #trcPop{position:fixed;z-index:99999;min-width:170px;max-width:300px;background:#fff;color:#14161a;border:1px solid #dfe3d8;border-radius:12px;box-shadow:0 18px 50px rgba(0,0,0,.22);font:13px/1.45 Inter,system-ui,sans-serif;overflow:hidden}
  #trcPop .h{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#f4f7ec;border-bottom:1px solid #e3e6df;font-weight:700;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#5F7B17}
  #trcPop .h button{all:unset;margin-left:auto;cursor:pointer;color:#646b74;font-size:16px;line-height:1}
  #trcPop .c{display:flex;align-items:center;gap:8px;font:700 19px "IBM Plex Mono",ui-monospace,monospace;padding:10px 12px}
  #trcPop .c i{width:12px;height:12px;border-radius:3px}


  #trcPop.mx{width:268px;max-width:268px;border-radius:6px;border-color:#c9ced6;box-shadow:0 6px 18px rgba(0,0,0,.18)}
  #trcPop .hm-h{display:flex;align-items:center;gap:8px;padding:6px 10px;background:#2b3138;color:#fff;font:600 12px Inter,sans-serif}
  #trcPop .hm-h b{font:700 12px 'IBM Plex Mono',ui-monospace,monospace;letter-spacing:.02em}
  #trcPop .hm-h span{color:#fff;font-size:12px;font-weight:600}
  body:not(.present) #trcPop .hm-ed{cursor:text;border-radius:3px;padding:0 2px;margin:0 -2px}body:not(.present) #trcPop .hm-ed:hover{background:rgba(127,127,127,.18)}#trcPop .hm-ed[contenteditable=true]{outline:2px solid #9CC22F;background:#fff;color:#14161a!important;cursor:text}
  #trcPop .hm-h button{all:unset;margin-left:auto;cursor:pointer;color:#aeb6c0;font-size:14px;line-height:1}
  #trcPop .hm-bar{display:flex;height:6px;margin:8px 10px 2px;border:1px solid #c9ced6;border-radius:1px;overflow:hidden}
  #trcPop .hm-bar span{border-right:1px solid #fff}#trcPop .hm-bar span:last-child{border-right:0}
  #trcPop .hm-t{width:calc(100% - 20px);margin:4px 10px 2px;border-collapse:collapse;font-size:12px}
  #trcPop .hm-t th{text-align:left;font:600 10.5px Inter,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:#6b7480;background:#f4f6f8;padding:5px 8px;border:1px solid #e3e7eb}
  #trcPop .hm-t th:last-child{text-align:right}
  #trcPop .hm-t td{padding:5px 8px;border:1px solid #e3e7eb;color:#3a414a}
  #trcPop .hm-t tr:last-child td{border-bottom:0}
  #trcPop .hm-t td:first-child{color:#6b7480;width:92px}
  #trcPop .hm-t td:nth-child(2){font:600 12.5px 'IBM Plex Mono',ui-monospace,monospace;color:#14161a}
  #trcPop .hm-t td:nth-child(2) i{display:inline-block;width:8px;height:8px;margin-right:6px;vertical-align:0}
  #trcPop .hm-t td:last-child{text-align:right;font:600 12px 'IBM Plex Mono',ui-monospace,monospace;color:#14161a}
  #trcPop .hm-t tr.top td:nth-child(2),#trcPop .hm-t tr.top td:last-child{font-weight:700;color:#000}
  #trcPop .hm-t tr.off td{color:#a3aab3!important}
  #trcPop .hm-f{display:flex;justify-content:space-between;padding:5px 10px;background:#f4f6f8;border-top:1px solid #e3e7eb;font-size:10.5px;color:#6b7480}
  #trcPop .hm-w{padding:10px;font-size:12px;color:#3a414a}
  #trcPop .live{width:8px;height:8px;border-radius:50%;background:#e5484d;box-shadow:0 0 0 0 rgba(229,72,77,.6);animation:trcLive 1.4s infinite}
  @keyframes trcLive{0%{box-shadow:0 0 0 0 rgba(229,72,77,.6)}100%{box-shadow:0 0 0 8px rgba(229,72,77,0)}}
  #trcPop .mx-hero{padding:12px 14px 6px}
  #trcPop .mx-k{font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#646b74}
  #trcPop .mx-c{display:flex;align-items:center;gap:9px;font:700 26px 'IBM Plex Mono',ui-monospace,monospace;line-height:1.15;margin-top:2px}
  #trcPop .mx-c i{width:14px;height:14px;border-radius:4px}
  #trcPop .mx-c em{margin-left:auto;font:700 18px Inter,sans-serif;font-style:normal;color:#5F7B17}
  #trcPop .mx-n{font-size:12px;color:#646b74;margin-top:2px}
  #trcPop .mx-flow{position:relative;margin:8px 14px 10px;height:26px;border-radius:8px;overflow:hidden;background:var(--g)}
  #trcPop .mx-flow span{position:absolute;inset:0;background:repeating-linear-gradient(115deg,rgba(255,255,255,.0) 0 10px,rgba(255,255,255,.35) 10px 14px);background-size:200% 100%;animation:trcFlow 1.2s linear infinite}
  @keyframes trcFlow{from{background-position:0 0}to{background-position:-30px 0}}
  #trcPop .mx-flow b{position:absolute;right:8px;top:50%;transform:translateY(-50%);font:700 11px Inter,sans-serif;color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.4);letter-spacing:.04em}
  #trcPop .mx-r{display:flex;align-items:center;gap:9px;padding:8px 14px;border-top:1px solid #eef0ea}
  #trcPop .mx-r.off{opacity:.55}
  #trcPop .mx-r .ln{width:78px;font-size:11px;font-weight:700;color:#646b74;white-space:nowrap}
  #trcPop .mx-r i{width:10px;height:10px;border-radius:3px;flex:none}
  #trcPop .mx-r .cc{flex:1;min-width:0}
  #trcPop .mx-r .cc b{display:block;font:700 14px 'IBM Plex Mono',ui-monospace,monospace}
  #trcPop .mx-r .cc small{display:block;font-size:11px;color:#646b74;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #trcPop .mx-r .pc{width:52px;text-align:right}
  #trcPop .mx-r .pc em{font-style:normal;font-weight:700;font-size:13px}
  #trcPop .mx-r .pc u{display:block;height:4px;background:#eef0ea;border-radius:3px;margin-top:3px;text-decoration:none;overflow:hidden}
  #trcPop .mx-r .pc s{display:block;height:100%;text-decoration:none}
  #trcPop .mx-f{padding:8px 14px;font-size:11px;color:#646b74;background:#fafbf7;border-top:1px solid #eef0ea}
  #trcPop .mx-wait{padding:14px;font-weight:600}#trcPop .mx-wait small{font-weight:400;color:#646b74}
  #trcPop .c3{display:flex;align-items:center;gap:8px;padding:7px 12px;border-top:1px solid #eef0ea}#trcPop .c3:first-of-type{border-top:0}
  #trcPop .c3 span{width:84px;white-space:nowrap;font-size:11px;font-weight:700;color:#646b74}#trcPop .c3 i{width:10px;height:10px;border-radius:3px}#trcPop .c3 b{font:700 15px 'IBM Plex Mono',ui-monospace,monospace}#trcPop .c3 em{margin-left:auto;font-style:normal;font-weight:700;color:#5F7B17;font-size:12px}
  #trcStrip{position:absolute;left:12px;bottom:12px;z-index:5;display:flex;align-items:stretch;background:rgba(20,22,26,.93);backdrop-filter:blur(6px);border-radius:12px;overflow:hidden;box-shadow:0 10px 26px rgba(0,0,0,.3);font-family:Inter,system-ui,sans-serif;max-width:calc(100% - 200px);user-select:none}
  #trcStrip .lb{display:flex;align-items:center;gap:6px;padding:0 12px;font:700 10.5px Inter;letter-spacing:.12em;text-transform:uppercase;color:#9CC22F;border-right:1px solid rgba(255,255,255,.12);white-space:nowrap;cursor:pointer}
  #trcStrip .s{display:flex;align-items:center;gap:9px;padding:8px 16px 8px 12px;position:relative;cursor:pointer}
  #trcStrip .s+.s::before{content:"›";position:absolute;left:-5px;color:#6b7280;font-size:18px}
  #trcStrip .s:hover{background:rgba(255,255,255,.06)}
  #trcStrip small{display:block;font:600 9.5px Inter;color:#9aa3ad;text-transform:uppercase;letter-spacing:.08em;white-space:nowrap}
  #trcStrip b{font:700 14px "IBM Plex Mono",ui-monospace,monospace;color:#fff;white-space:nowrap}
  #trcStrip i{width:8px;height:28px;border-radius:3px;flex:none}
  #trcStrip .s.key{background:rgba(156,194,47,.16)}
  #trcStrip .x{all:unset;cursor:pointer;color:#9aa3ad;padding:0 10px;font-size:14px}
  #trcStrip.min .s{display:none}
  #trcFull{position:fixed;inset:24px;z-index:99999;background:#fff;border-radius:14px;box-shadow:0 30px 80px rgba(0,0,0,.35);overflow:hidden;display:flex;flex-direction:column}
  #trcFull .t{display:flex;align-items:center;padding:8px 12px;border-bottom:1px solid #e3e6df;font:600 13px Inter,sans-serif}
  #trcFull .t button{all:unset;margin-left:auto;cursor:pointer;font-size:18px;padding:0 6px}
  #trcFull iframe{flex:1;border:0;width:100%}`;
  document.head.appendChild(css);

  const NS = 'http://www.w3.org/2000/svg';
  // where each blink dot sits, relative to its machine's top-left (drawing units); dragged positions are remembered
  let POS = {};
  // look of the dots: size, colour (empty = component colour), blink — for all dots, with optional per-dot overrides
  const dcfg0 = () => ({ r: 6, color: '', blink: true, name: true, per: {} });
  let DCFG = dcfg0(), lookT = 0;
  const saveLook = () => { clearTimeout(lookT); lookT = setTimeout(() => { try { if (window.__dlTrace && CAN) window.__dlTrace.saveLook({ pos: POS, dots: DCFG, layers: LCFG }); } catch (e) {} }, 600); };
  const saveD = saveLook;
  /* layer view (FIFO): cooler drum as horizontal layers (inlet → outlet), return sand as vertical layers (top → bottom).
     Each layer is the mix of components being moulded at one moment; newest at the inlet / top. Settings per machine
     kept with the loop's marker look: show (dot | h | v), flow (rl | lr), nums, op (see-through), box (fractions of the drawing) */
  let LCFG = {};
  const saveL = saveLook;
  const LDEF = { cool: { show: 'h', fx: .205, fy: .436, fw: .535, fh: .335 }, ret: { show: 'v', fx: .21, fy: .24, fw: .42, fh: .42 } };
  const lc = (id, k) => Object.assign({ show: LDEF[k].show, flow: 'rl', nums: true, op: .85, box: null }, LCFG[id] || {});
  const setL = (id, key, val) => { LCFG[id] = LCFG[id] || {}; if (val === undefined) delete LCFG[id][key]; else LCFG[id][key] = val; saveL(); };
  function compAt(tm) {
    const rows = LINES().map(l => { const r = runs(l).find(r => tm >= r.a && tm <= r.b); return r ? { c: r.c, r: r.rate } : null; }).filter(Boolean);
    const tot = rows.reduce((a, x) => a + x.r, 0); if (!tot) return [];
    const m = {}; rows.forEach(x => { m[x.c] = (m[x.c] || 0) + x.r / tot; });
    return Object.entries(m).map(([c, s]) => ({ c, s })).sort((a, b) => b.s - a.s);
  }
  const mouldT = rows => { const on = rows.filter(x => x.b && x.r), t = on.reduce((a, x) => a + x.r, 0); return t ? on.reduce((a, x) => a + x.b.t * x.r, 0) / t : null; };
  /* 10 Dec: vessel content by capacity. From the inlet, count back mould by mould and add each mould's sand weight
     until the capacity (t) is reached. Sand per mould: Component Master (Sand Weight, kg) or one fixed value;
     a component missing from the master uses the fixed value. Settings in st.loops[0]: coolCap, retCap, sandSrc, sandKg; master in st.sand. */
  const LP = () => (st.loops && st.loops[0]) || {};
  const sandKg = c => { const L = LP(), fx = +L.sandKg || 1100; if ((L.sandSrc || 'master') === 'fixed') return fx; const m = st.sand && st.sand[c]; return +m > 0 ? +m : fx; };
  const VN = {};
  window.oxTraceVesselN = k => { try { const a = mouldT(poolAt(k, now())); if (a == null) return null; vesselEnd(a, k); return VN[k] || null; } catch (e) { return null; } };
  function vesselEnd(a, k) {
    const rc = LP().retCaps, rSum = rc ? Object.values(rc).reduce((a, b) => a + (+b || 0), 0) : 0;
    const capV = +(k === 'cool' ? LP().coolCap : (rSum || LP().retCap)) || (k === 'cool' ? 10 : 30), capU = k === 'ret' && rSum ? 't' : (LP()[k + 'CapU'] || 't');
    if (capU !== 't') { /* capacity in moulds or minutes: the oldest sand is that many moulds / minutes before the inlet */
      const b2 = capU === 'min' ? a - capV : timeAtCombined(Math.max(0, combinedAt(a) - capV));
      let kg = 0, n2 = combinedAt(a), n0 = b2 == null ? 0 : combinedAt(b2), c2 = 0; for (let n = n2; n > n0 && c2 < 20000; n--, c2++) { const tm = timeAtCombined(n); const mix = tm == null ? [] : compAt(tm); kg += mix.length ? mix.reduce((s, x) => s + x.s * sandKg(x.c), 0) : (+LP().sandKg || 1100); }
      VN[k] = { moulds: Math.round(n2 - n0), kg: Math.round(kg), capT: kg / 1000 }; return b2 == null ? Math.min(...st.pb.map(r => r[2])) : b2; }
    const cap = capV * 1000;
    let n = combinedAt(a), rem = cap, it = 0, cnt = 0;
    while (rem > 0 && n > 0 && it++ < 5000) { const tm = timeAtCombined(n); if (tm == null) break; const mix = compAt(tm); const w = mix.length ? mix.reduce((s, x) => s + x.s * sandKg(x.c), 0) : (+LP().sandKg || 1100); rem -= w; n -= 1; cnt++; }
    VN[k] = { moulds: cnt, kg: Math.round(cap - Math.max(rem, 0)), capT: cap / 1000 }; /* estimated moulds (boxes) in the vessel now */
    return n > 0 ? timeAtCombined(n) : Math.min(...st.pb.map(r => r[2]));
  }
  window.oxTraceVessel = (k, T) => { try { const a = mouldT(poolAt(k, T == null ? now() : T)); if (a == null) return null; return { from: a, to: vesselEnd(a, k) }; } catch (e) { return null; } };
  function layersOf(k, T, N) {
    // a = moulding time of the newest sand (inlet / top), b = of the oldest (outlet / bottom), found from the vessel's capacity
    let a, b;
    a = mouldT(poolAt(k, T));
    if (a != null) b = vesselEnd(a, k);
    if (a == null) return [];
    if (b == null || b > a) b = a;
    const out = []; for (let i = 0; i < N; i++) out.push(compAt(a - (a - b) * (i + .5) / N)); return out;
  }
  // the layers joined into bands of one component; index 0 = newest (inlet / top)
  function bandsOf(k, T, N) { const L = layersOf(k, T, N), out = []; for (let i = 0; i < N; i++) { const c = (L[i] && L[i][0]) ? L[i][0].c : null, lb = out[out.length - 1]; if (lb && lb.c === c) lb.n++; else out.push({ c, i, n: 1 }); } return out; }

  /* 10 Dec: return sand silos used in turn (retMode 'alt'). Sand from the cooler fills SILO-1 to its capacity, then SILO-2, then SILO-1 again.
     While one fills, the full one empties to the mixer, oldest sand first (FIFO), at the same rate. Settings: retMode ('pool' | 'alt'),
     retCaps {siloName: t}. Each silo shows its own layers; the emptying one is marked "to mixer". */
  let CW = null, CWst = null;
  function cumW() { // per combined mould n (1..N): cumulative sand kg and the main component
    if (CWst === st && CW) return CW; CWst = st;
    const N = Math.floor(combinedAt(Math.max(...st.pb.map(r => r[3])) + 1)), kg = new Float64Array(N + 1), comp = new Array(N + 1);
    for (let n = 1; n <= N; n++) { const tm = timeAtCombined(n - .5); const mix = tm == null ? [] : compAt(tm); comp[n] = mix[0] ? mix[0].c : null; kg[n] = kg[n - 1] + (mix.length ? mix.reduce((a, x) => a + x.s * sandKg(x.c), 0) : (+LP().sandKg || 1100)); }
    return (CW = { N, kg, comp });
  }
  const retSilos = () => ((DOC && DOC.blocks) || []).filter(b => /return_sand/i.test(b.type || '')).sort((a, b) => num(a.name) - num(b.name));
  function mixOf(w0, w1) { // components of the sand between cumulative kg w0..w1, newest first
    const C = cumW(), out = []; if (w1 <= w0) return out;
    let n = 1; { let lo = 1, hi = C.N; while (lo < hi) { const m = (lo + hi) >> 1; if (C.kg[m] < w0) lo = m + 1; else hi = m; } n = lo; }
    const by = {}; for (; n <= C.N && C.kg[n - 1] < w1; n++) { const c = C.comp[n] || '?', a = Math.max(w0, C.kg[n - 1]), b2 = Math.min(w1, C.kg[n]); if (!by[c]) { by[c] = { c, kg: 0, n: 0, last: n }; out.push(by[c]); } by[c].kg += b2 - a; by[c].n += (b2 - a) / (C.kg[n] - C.kg[n - 1]); by[c].last = n; }
    return out.sort((x, y) => y.last - x.last);
  }
  function siloState(T) {
    const S2 = retSilos(); if (!S2.length) return null;
    const L = LP(), caps = S2.map(b => Math.max(.1, +((L.retCaps || {})[b.name]) || (+L.retCap || 30) / S2.length) * 1000), tot = caps.reduce((a, b) => a + b, 0);
    const a = mouldT(poolAt('ret', T)); if (a == null) return { silos: S2.map((b, i) => ({ b, cap: caps[i], state: 'empty', mix: [], kg: 0 })) };
    const C = cumW(), nIn = Math.min(C.N, Math.max(0, combinedAt(a))), fl = Math.floor(nIn), Win = C.kg[fl] + (fl < C.N ? (nIn - fl) * (C.kg[fl + 1] - C.kg[fl]) : 0);
    const cyc = Math.floor(Win / tot), p = Win - cyc * tot; let k = 0, off = 0; while (k < caps.length - 1 && p >= off + caps[k]) { off += caps[k]; k++; }
    const filled = p - off, frac = filled / caps[k], out = S2.map((b, i) => ({ b, cap: caps[i], state: 'waiting', mix: [], kg: 0 }));
    const fS = Win - filled; out[k] = { b: S2[k], cap: caps[k], state: 'filling', kg: filled, mix: mixOf(fS, Win) };
    // the other silos hold earlier batches; the oldest one empties (FIFO), the rest wait full
    let end = fS; for (let j = 1; j < S2.length; j++) { const i = (k - j + S2.length * 2) % S2.length, st0 = end - caps[i];
      if (j === S2.length - 1) { const gone = caps[i] * Math.min(1, frac), w0 = Math.max(0, st0 + gone); out[i] = { b: S2[i], cap: caps[i], state: 'emptying', kg: Math.max(0, end - w0), mix: mixOf(w0, end) }; }
      else out[i] = { b: S2[i], cap: caps[i], state: 'full', kg: Math.max(0, end - Math.max(0, st0)), mix: mixOf(Math.max(0, st0), end) };
      end = st0; }
    if (S2.length === 1) out[0].state = 'filling';
    return { silos: out };
  }
  window.oxTraceSilos = T => { try { return siloState(T == null ? now() : T); } catch (e) { return null; } };
  function drawSilo(b, T, lay2) {
    let g = lay2.querySelector('[data-l="' + b.id + '"]'); const v = lc(b.id, 'ret'), bg = document.getElementById('bk_' + b.id);
    if (!bg) { if (g) g.remove(); return; }
    if (!g) { g = document.createElementNS(NS, 'g'); g.setAttribute('class', 'trc-l'); g.setAttribute('data-l', b.id); lay2.appendChild(g); wireL(g, b, 'ret', '*ret'); }
    g.setAttribute('transform', bg.getAttribute('transform') || ''); let bb; try { bb = bg.getBBox(); } catch (e) { return; }
    const f = v.box || LDEF.ret, x = bb.x + f.fx * bb.width, y = bb.y + f.fy * bb.height, w = f.fw * bb.width, h = f.fh * bb.height;
    const S3 = siloState(T), me = S3 && S3.silos.find(q => q.b.id === b.id); if (!me) return;
    const lvl = Math.min(1, me.kg / me.cap), top = y + h * (1 - lvl); let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#9aa19a" opacity=".12"/>`, yy = top;
    for (const m of me.mix) { const hh = h * lvl * (m.kg / Math.max(1, me.kg)); if (hh <= 0) continue; s += `<rect x="${x}" y="${yy}" width="${w}" height="${hh}" fill="${col(m.c)}" opacity="${v.op}"/><line x1="${x}" y1="${yy}" x2="${x + w}" y2="${yy}" stroke="rgba(255,255,255,.7)" stroke-width="1.2"/>`;
      const fs = Math.min(w * .14, hh * .6, 14); if (fs >= 5) s += `<text x="${x + w / 2}" y="${yy + hh / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="central">${esc(String(m.c))}</text>`; yy += hh; }
    const tag = me.state === 'filling' ? 'filling' : me.state === 'emptying' ? '→ to mixer' : me.state === 'full' ? 'full · waiting' : 'empty';
    const fs2 = Math.max(8, Math.min(13, w / 9)); s += `<text class="trc-vn" x="${x + w / 2}" y="${y - fs2 * .6}" font-size="${fs2}" text-anchor="middle" style="fill:${me.state === 'emptying' ? '#5F7B17' : '#14161a'};stroke:#fff;stroke-width:3px;paint-order:stroke;font-family:Inter,sans-serif;font-weight:700">${esc(b.name)} · ${tag} · ${(me.kg / 1000).toFixed(1)} t</text>`;
    s += `<rect class="lbx" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
    if (g.__h !== s) { g.innerHTML = s; g.__h = s; }
  }
  let ADJ = null, LDRAG = null;
  function drawLayers(b, k, T, lay2, l) {
    let g = lay2.querySelector('[data-l="' + b.id + '"]');
    const v = lc(b.id, k), bg = document.getElementById('bk_' + b.id);
    if (v.show === 'dot' || !bg) { if (g) g.remove(); return; }
    if (!g) { g = document.createElementNS(NS, 'g'); g.setAttribute('class', 'trc-l'); g.setAttribute('data-l', b.id); lay2.appendChild(g); wireL(g, b, k, l); }
    g.setAttribute('transform', bg.getAttribute('transform') || '');
    g.classList.toggle('adj', ADJ === b.id && !PUB());
    let bb; try { bb = bg.getBBox(); } catch (e) { return; }
    const f = v.box || LDEF[k], x = bb.x + f.fx * bb.width, y = bb.y + f.fy * bb.height, w = f.fw * bb.width, h = f.fh * bb.height;
    const H = v.show === 'h', N = H ? 6 : 5, L = layersOf(k, T, N);
    // one solid colour per layer (the main component in it); touching layers of the same component join into one band
    const bands = [];
    for (let i = 0; i < N; i++) { const c = (L[i] && L[i][0]) ? L[i][0].c : null, lb = bands[bands.length - 1]; if (lb && lb.c === c) lb.n++; else bands.push({ c, i, n: 1 }); }
    let s = '';
    for (const bd of bands) {
      const sx = H ? (v.flow === 'lr' ? x + bd.i * w / N : x + w - (bd.i + bd.n) * w / N) : x, sy = H ? y : y + bd.i * h / N, sw = H ? bd.n * w / N : w, sh = H ? h : bd.n * h / N;
      s += `<rect x="${sx}" y="${sy}" width="${sw}" height="${sh}" fill="${bd.c ? col(bd.c) : '#9aa19a'}" opacity="${bd.c ? v.op : .3}"/>`;
      s += H ? `<line x1="${sx}" y1="${sy}" x2="${sx}" y2="${sy + sh}" stroke="rgba(255,255,255,.7)" stroke-width="1.2"/>` : `<line x1="${sx}" y1="${sy}" x2="${sx + sw}" y2="${sy}" stroke="rgba(255,255,255,.7)" stroke-width="1.2"/>`;
      const lab = v.label || (v.nums === false ? 'off' : 'id');
      if (lab !== 'off' && bd.c) {
        let t = lab === 'name' ? String(CNAME[bd.c] || bd.c) : String(bd.c);
        const fit = (wd, ht, n) => Math.min(ht * .6, wd * .88 / (n * .62), 13);
        let fs = fit(sw, sh, t.length);
        const fsV = fit(sh, sw, t.length), rot = fs < 8 && fsV > fs;
        if (rot) fs = fsV;
        if (fs < 7) { const room = (rot ? sh : sw) * .88, n = Math.max(3, Math.floor(room / (.62 * 7)) - 1); if (n < t.length) { t = t.slice(0, n) + '…'; fs = rot ? fit(sh, sw, t.length) : fit(sw, sh, t.length); } }
        if (fs >= 5) s += `<text x="${sx + sw / 2}" y="${sy + sh / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="central"${rot ? ` transform="rotate(-90 ${sx + sw / 2} ${sy + sh / 2})"` : ''}>${esc(t)}</text>`;
      }
    }
    { const vn = VN[k]; if (vn && vn.moulds) { const fs2 = Math.max(8, Math.min(13, w / 14)); s += `<text class="trc-vn" x="${x + w / 2}" y="${y - fs2 * .6}" font-size="${fs2}" text-anchor="middle" style="fill:#14161a;stroke:#fff;stroke-width:3px;paint-order:stroke;font-family:Inter,sans-serif;font-weight:600">≈ ${vn.moulds} moulds in ${esc(b.name)}</text>`; } }
    const hs = Math.max(6, Math.min(w, h) * .08);
    s += `<rect class="lbx" x="${x}" y="${y}" width="${w}" height="${h}"/>` + [['tl', x, y], ['tr', x + w, y], ['bl', x, y + h], ['br', x + w, y + h]].map(([c, px, py]) => `<rect class="lh ${c}" data-h="${c}" x="${px - hs / 2}" y="${py - hs / 2}" width="${hs}" height="${hs}" rx="2"/>`).join('');
    if (ADJ === b.id && !PUB()) { const fs = Math.max(8, Math.min(12, w / 18)); s += `<text x="${x}" y="${y - fs * .8}" font-size="${fs}" style="fill:#3F5410;stroke:#fff;stroke-width:3px;paint-order:stroke;font-family:Inter,sans-serif;font-weight:600">Drag to move · corners to resize · click outside when done</text>`; }
    if (g.__h !== s) { g.innerHTML = s; g.__h = s; }
  }
  // move / resize the layer box (Design and Simulate, after "Adjust box")
  function wireL(g, b, k, l) {
    const loc = e => { const p = g.ownerSVGElement.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(g.getScreenCTM().inverse()); };
    g.addEventListener('pointerdown', e => {
      if (ADJ !== b.id || PUB()) return; e.stopPropagation(); e.preventDefault();
      const bb = document.getElementById('bk_' + b.id).getBBox(), f = Object.assign({}, lc(b.id, k).box || LDEF[k]);
      LDRAG = { id: b.id, p: loc(e), f, bb, m: e.target.dataset.h || 'move' }; try { g.setPointerCapture(e.pointerId); } catch (er) {}
    });
    g.addEventListener('pointermove', e => {
      if (!LDRAG || LDRAG.id !== b.id) return; e.stopPropagation();
      const q = loc(e), dx = (q.x - LDRAG.p.x) / LDRAG.bb.width, dy = (q.y - LDRAG.p.y) / LDRAG.bb.height, f = Object.assign({}, LDRAG.f), m = LDRAG.m;
      if (m === 'move') { f.fx += dx; f.fy += dy; } else { if (m.includes('r')) f.fw += dx; if (m.includes('b')) f.fh += dy; if (m.includes('l')) { f.fx += dx; f.fw -= dx; } if (m.includes('t')) { f.fy += dy; f.fh -= dy; } }
      f.fw = Math.max(.05, f.fw); f.fh = Math.max(.05, f.fh);
      setL(b.id, 'box', { fx: f.fx, fy: f.fy, fw: f.fw, fh: f.fh }); drawLayers(b, k, now(), g.parentNode);
    });
    g.addEventListener('pointerup', e => { if (LDRAG && LDRAG.id === b.id) { e.stopPropagation(); LDRAG = null; return; } if (ADJ !== b.id) { e.stopPropagation(); openPop(b, k, l, g); } });
    g.addEventListener('pointerdown', e => { if (ADJ !== b.id) { e.stopPropagation(); } });
    g.addEventListener('contextmenu', e => { e.stopPropagation(); e.preventDefault(); if (!PUB()) openCfg(b, g); });
    ['mousedown', 'click'].forEach(ev => g.addEventListener(ev, e => { if (ADJ === b.id) { e.stopPropagation(); e.preventDefault(); } }));
  }
  const dc = id => Object.assign({ r: DCFG.r, color: DCFG.color, blink: DCFG.blink, name: DCFG.name !== false }, DCFG.per[id] || {});
  const savePos = saveLook;
  function targets() {
    const out = [];
    for (const [b, k, l] of MAP_()) out.push({ b, k, l });
    return out;
  }
  function svgPt(e) {
    const vp = document.getElementById('vp'), sv = vp.ownerSVGElement, pt = sv.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    return pt.matrixTransform(vp.getScreenCTM().inverse());
  }
  // Publish view: the markers only open the component table; moving, size and colour are for Design and Simulate
  const PUB = () => document.body.classList.contains('present') || !CAN;
  function makeDot(b, k, l, lay) {
    const m = document.createElementNS(NS, 'g');
    m.setAttribute('class', 'trc-m');
    m.setAttribute('data-b', b.id);
    m.innerHTML = '<title>Component traceability · click: component · drag: move · right-click: size and colour</title><circle class="halo"></circle><circle class="dot"></circle><g class="nm"><rect rx="4"></rect><text></text></g>';
    let drag = null;
    m.addEventListener('pointerenter', () => { const t = m.querySelector('title'); if (t) t.textContent = PUB() ? 'Click to see the component' : 'Component traceability · click: component · drag: move · right-click: size and colour'; });
    m.addEventListener('pointerdown', e => {
      e.stopPropagation(); e.preventDefault();
      if (e.button !== 0) return;
      const p0 = svgPt(e), o = POS[b.id] || defPos(b);
      drag = { x: p0.x, y: p0.y, ox: o.dx, oy: o.dy, moved: false };
      try { m.setPointerCapture(e.pointerId); } catch (er) {}
    });
    m.addEventListener('pointermove', e => {
      if (!drag) return;
      e.stopPropagation();
      if (PUB()) return;
      const p = svgPt(e), dx = p.x - drag.x, dy = p.y - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      if (drag.moved) { m.classList.add('drg'); POS[b.id] = { dx: drag.ox + dx, dy: drag.oy + dy }; place(m, b); }
    });
    m.addEventListener('pointerup', e => {
      if (!drag) return;
      e.stopPropagation();
      const moved = drag.moved; drag = null; m.classList.remove('drg');
      if (moved) savePos(); else openPop(b, k, l, m);
    });
    ['mousedown', 'click', 'dblclick'].forEach(ev => m.addEventListener(ev, e => { e.stopPropagation(); e.preventDefault(); }));
    m.addEventListener('contextmenu', e => { e.stopPropagation(); e.preventDefault(); if (!PUB()) openCfg(b, m); });
    lay.appendChild(m);
    return m;
  }
  function defPos(b) { return { dx: -22, dy: -22 }; } // just outside the machine's top-left corner, never on it
  function place(m, b) {
    const g = document.getElementById('bk_' + b.id);
    const t = (g && g.getAttribute('transform')) || '', mm = /translate\(\s*([-\d.]+)[ ,]+([-\d.]+)/.exec(t);
    const x = mm ? +mm[1] : b.x || 0, y = mm ? +mm[2] : b.y || 0, o = POS[b.id] || defPos(b);
    sa(m, 'transform', `translate(${x + o.dx},${y + o.dy})`);
  }
  /* the markers are refreshed every second: write an attribute only when it changed, so a refresh with nothing new
     does not make the browser lay out and redraw the whole canvas */
  function sa(el, k, v) { v = String(v); if (el.getAttribute(k) !== v) el.setAttribute(k, v); }
  /* 10 Dec: visibility on the canvas (set in trace.html; kept with the loop on the server).
     Disconnected → no traceability at all. Hidden → markers and layers off; data and oxTraceComp keep working. */
  const VIS = () => ({ conn: ON, hide: HIDE });
  function paint() {
    if ((window.__dlTrace ? window.__dlTrace.key() : 'demo') !== LOOPKEY) loadLive();
    { const v = VIS(), off = !v.conn || v.hide;
      ['Ltrc', 'Ltrl'].forEach(id => { const g = document.getElementById(id); if (g) g.style.display = off ? 'none' : ''; });
      if (off) { closePop(); const c = document.getElementById('trcCfg'); if (c) c.remove(); return; } }
    const T = now(), vp = document.getElementById('vp');
    if (!vp) return;
    let lay = document.getElementById('Ltrc');
    if (!lay) { lay = document.createElementNS(NS, 'g'); lay.id = 'Ltrc'; }
    if (lay.parentNode !== vp || vp.lastElementChild !== lay) vp.appendChild(lay);
    let lay2 = document.getElementById('Ltrl');
    if (!lay2) { lay2 = document.createElementNS(NS, 'g'); lay2.id = 'Ltrl'; }
    if (lay2.nextSibling !== lay) vp.insertBefore(lay2, lay);
    const TG = targets(), keep = new Set(TG.map(x => x.b.id));
    lay2.querySelectorAll('.trc-l').forEach(g => { const t = TG.find(x => x.b.id === g.getAttribute('data-l')); if (!t || (t.k !== 'cool' && t.k !== 'ret')) g.remove(); });
    // markers of machines no longer traced (FIFO switched off, machine deleted) go away
    lay.querySelectorAll('.trc-m').forEach(m => { if (!keep.has(m.getAttribute('data-b'))) { if (POP && POP.id === m.getAttribute('data-b')) closePop(); m.remove(); } });
    for (const { b, k, l } of TG) {
      if (!document.getElementById('bk_' + b.id)) continue;
      let cur;
      if (l[0] === '*') { const mx = shareAt(l, T).filter(x => x.b).sort((a, b) => b.s - a.s); cur = mx[0] ? mx[0].b : null; } else cur = at(l, k, T);
      const m = lay.querySelector('[data-b="' + b.id + '"]') || makeDot(b, k, l, lay);
      place(m, b);
      const d = dc(b.id), c = d.color || (cur ? col(cur.c) : '#9aa19a');
      sa(m.children[1], 'r', d.r * 1.7); sa(m.children[2], 'r', d.r);
      m.children[2].style.strokeWidth = Math.max(1, d.r / 4);
      sa(m.children[1], 'stroke', c);
      sa(m.children[2], 'fill', c);
      m.classList.toggle('still', !d.blink);
      // component number beside the dot (mixer: the biggest share, "+n" for the other lines)
      const nm = m.querySelector('.nm');
      let lab = '';
      if (d.name && cur) { lab = cur.c; if (l[0] === '*') { const n = new Set(shareAt(l, T).filter(x => x.b && x.b.c !== cur.c).map(x => x.b.c)).size; if (n) lab += ' +' + n; } }
      nm.style.display = lab ? '' : 'none';
      if (lab) {
        const t = nm.lastChild, fs = Math.max(9, Math.min(13, d.r * 1.6));
        if (t.textContent !== lab) t.textContent = lab;
        sa(t, 'x', d.r + 9); sa(t, 'y', fs * 0.36); sa(t, 'font-size', fs);
        const w = lab.length * fs * 0.62 + 10;
        const rc = nm.firstChild; sa(rc, 'x', d.r + 4); sa(rc, 'y', -fs * 0.8); sa(rc, 'width', w); sa(rc, 'height', fs * 1.6); sa(rc, 'stroke', c);
      }
      const LY = (k === 'cool' || k === 'ret') && lc(b.id, k).show !== 'dot';
      m.style.display = LY ? 'none' : '';
      if (k === 'ret' && LP().retMode === 'alt' && retSilos().length > 1 && lc(b.id, k).show !== 'dot') drawSilo(b, T, lay2); else if (k === 'cool' || k === 'ret') drawLayers(b, k, T, lay2, l);
      if (POP && POP.id === b.id) fillPop();
    }
    const old = document.getElementById('trcStrip'); if (old) old.remove();
  }
  let POP = null;
  function closePop() { const p = document.getElementById('trcPop'); if (p) p.remove(); POP = null; }
  function openPop(b, k, l, m) {
    closePop();
    POP = { id: b.id, b, k, l, m };
    const p = document.createElement('div');
    p.id = 'trcPop';
    document.body.appendChild(p);
    fillPop();
    const R = m.getBoundingClientRect();
    let x = R.right + 8, y = R.top - 8;
    if (x + p.offsetWidth + 10 > innerWidth) x = R.left - p.offsetWidth - 8;
    if (y + p.offsetHeight > innerHeight - 10) y = innerHeight - p.offsetHeight - 10;
    p.style.left = Math.max(8, x) + 'px'; p.style.top = Math.max(8, y) + 'px';
  }
  /* table headings and title of the mixer popup: click one to rename it (Design and Simulate; fixed in Publish) */
  const HDEF = { title: 'Mixer component mix', titleCool: 'Cooler drum component mix', titleRet: 'Return sand component mix', line: 'Line', comp: 'Component', share: 'Share' };
  const TK = l => l === '*cool' ? 'titleCool' : l === '*ret' ? 'titleRet' : 'title';
  const HT = k => (DCFG.hdr && DCFG.hdr[k]) || HDEF[k];
  const HE = k => `<span class="hm-ed" data-hk="${k}"${PUB() ? '' : ' title="Click to rename"'}>${esc(HT(k))}</span>`;
  function fillPop() {
    const p = document.getElementById('trcPop');
    if (!p || !POP) return;
    if (p.querySelector('[contenteditable="true"]')) return; // keep the heading being renamed
    const { b, k, l } = POP, T = now();
    let body;
    const LKp = l === '*cool' ? 'cool' : l === '*ret' ? 'ret' : null, LV = LKp ? lc(b.id, LKp) : null;
    if (LV && LV.show !== 'dot') {
      const H = LV.show === 'h', N = H ? 6 : 5, B = bandsOf(LKp, T, N), first = LKp === 'cool' ? 'Inlet' : 'Top', last = LKp === 'cool' ? 'Outlet' : 'Bottom, to mixer';
      const bar = H ? `<div class="hm-bar">${(LV.flow === 'lr' ? B : B.slice().reverse()).map(x => `<span style="flex:${x.n};background:${x.c ? col(x.c) : '#c9ced6'}"></span>`).join('')}</div>` : `<div class="hm-bar">${B.map(x => `<span style="flex:${x.n};background:${x.c ? col(x.c) : '#c9ced6'}"></span>`).join('')}</div>`;
      body = bar + `<table class="hm-t"><thead><tr><th>Layer</th><th>${HE('comp')}</th><th>${HE('share')}</th></tr></thead><tbody>${B.map((x, j) => `<tr class="${x.c ? '' : 'off'}" title="${x.c ? esc(CNAME[x.c] || '') : ''}"><td>Layer ${j + 1}</td><td>${x.c ? `<i style="background:${col(x.c)}"></i>${esc(x.c)}` : '—'}</td><td>${Math.round(x.n / N * 100)} %</td></tr>`).join('')}</tbody></table>`;
      if (!B.some(x => x.c)) body = `<div class="hm-w">No traced sand here yet</div>`;
    }
    else if (l[0] === '*') {
      const mx = shareAt(l, T), on = mx.filter(x => x.b), top = on.slice().sort((a, b) => b.s - a.s)[0];
      if (!top) body = l === '*' ? `<div class="hm-w">Cycle not complete · ${Math.floor(combinedAt(T)).toLocaleString()} / ${LCY().toLocaleString()} moulds</div>` : `<div class="hm-w">No traced sand here yet</div>`;
      else body = `<div class="hm-bar">${on.map(x => `<span style="flex:${x.s};background:${col(x.b.c)}"></span>`).join('')}</div>
        <table class="hm-t"><thead><tr><th>${HE('line')}</th><th>${HE('comp')}</th><th>${HE('share')}</th></tr></thead><tbody>${mx.map(x => `<tr class="${x === top ? 'top' : ''}${x.b ? '' : ' off'}" title="${x.b ? esc(CNAME[x.b.c] || '') : ''}"><td>${esc(x.l)}</td><td>${x.b ? `<i style="background:${col(x.b.c)}"></i>${esc(x.b.c)}` : '—'}</td><td>${x.b ? Math.round(x.s * 100) : 0} %</td></tr>`).join('')}</tbody></table>`;
    }
    else { // same table as the mixer, one row: this machine's line
      const cur = at(l, k, T);
      body = `${cur ? `<div class="hm-bar"><span style="flex:1;background:${col(cur.c)}"></span></div>` : ''}<table class="hm-t"><thead><tr><th>${HE('line')}</th><th>${HE('comp')}</th><th>${HE('share')}</th></tr></thead><tbody><tr class="${cur ? 'top' : 'off'}" title="${cur ? esc(CNAME[cur.c] || '') : ''}"><td>${esc(l)}</td><td>${cur ? `<i style="background:${col(cur.c)}"></i>${esc(cur.c)}` : '—'}</td><td>${cur ? 100 : 0} %</td></tr></tbody></table>`; }
    const gear = PUB() ? '' : `<button class="trc-set" aria-label="Marker and layer settings" title="Marker and layer settings">⚙</button>`;
    const ttl = LV && LV.show !== 'dot' ? esc(b.name) + ' · layers' : (l[0] === '*' ? HE(TK(l)) : esc(b.name));
    const h = `<div class="hm-h">${ttl}${gear}<button aria-label="Close">×</button></div>` + body;
    p.classList.add('mx');
    if (p.__h === h) return;
    p.innerHTML = h; p.__h = h;
    const cb = p.querySelector('.h button[aria-label=Close],.hm-h button[aria-label=Close]'); if (cb) cb.onclick = closePop;
    const sb = p.querySelector('.trc-set'); if (sb) sb.onclick = ev => { ev.stopPropagation(); const mk = document.querySelector('#Ltrl .trc-l[data-l="' + b.id + '"]') || document.querySelector('#Ltrc .trc-m[data-b="' + b.id + '"]'); if (mk) openCfg(b, mk); };
    if (!PUB()) p.querySelectorAll('.hm-ed').forEach(e => {
      e.onclick = ev => { ev.stopPropagation(); if (e.isContentEditable) return; e.contentEditable = 'true'; e.focus(); const r = document.createRange(); r.selectNodeContents(e); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); };
      const done = keep => { if (!e.isContentEditable) return; e.contentEditable = 'false'; const k = e.dataset.hk, v = e.textContent.replace(/\s+/g, ' ').trim().slice(0, 40); DCFG.hdr = DCFG.hdr || {}; if (keep && v && v !== HDEF[k]) DCFG.hdr[k] = v; else if (keep) delete DCFG.hdr[k]; saveD(); p.__h = ''; fillPop(); };
      ['keyup', 'keypress'].forEach(t => e.addEventListener(t, ev => ev.stopPropagation()));
      e.onkeydown = ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); done(true); } else if (ev.key === 'Escape') { ev.preventDefault(); e.textContent = HT(e.dataset.hk); done(false); } };
      e.onblur = () => done(true);
    });
  }
  function openFull() {
    closePop();
    if (document.getElementById('trcFull')) return;
    const d = document.createElement('div');
    d.id = 'trcFull';
    d.innerHTML = '<div class="t">Component traceability<button aria-label="Close">×</button></div><iframe src="' + (window.__dlTrace ? window.__dlTrace.pageUrl() : 'trace.html') + '" title="Component traceability"></iframe>';
    d.querySelector('button').onclick = () => d.remove();
    document.body.appendChild(d);
  }
  function openCfg(b, m) {
    closePop(); const old = document.getElementById('trcCfg'); if (old) old.remove();
    const d = document.createElement('div'); d.id = 'trcCfg'; document.body.appendChild(d);
    const COLS = ['', '#e5484d', '#f59e0b', '#9CC22F', '#16a34a', '#1f6feb', '#7c3aed', '#14161a'];
    let all = !DCFG.per[b.id];
    const LK = FIFO() ? (/cooler/i.test(b.type || '') ? 'cool' : /return_sand/i.test(b.type || '') ? 'ret' : null) : null;
    function draw() {
      const v = dc(b.id);
      d.innerHTML = `<div class="t">Dot · ${esc(b.name)}<button aria-label="Close">×</button></div>
        <div class="r"><span>Size</span><input type="range" min="3" max="14" step="1" value="${v.r}"><b>${v.r}</b></div>
        <div class="r"><span>Colour</span><div class="sw">${COLS.map(c => c ? `<button data-c="${c}" class="${v.color === c ? 'on' : ''}" style="background:${c}" title="${c}"></button>` : `<button data-c="" class="auto ${!v.color ? 'on' : ''}" title="Colour of the component">Component</button>`).join('')}</div></div>
        <div class="r"><span>Name</span><label><input type="checkbox" data-nm ${v.name ? 'checked' : ''}> Show component</label></div>
        <div class="r"><span>Blink</span><label><input type="checkbox" data-bl ${v.blink ? 'checked' : ''}> Blinking</label></div>
        <div class="r"><span>Apply to</span><label><input type="radio" name="trcAp" value="all" ${all ? 'checked' : ''}> All dots</label><label><input type="radio" name="trcAp" value="one" ${all ? '' : 'checked'}> This one</label></div>
        ${LK ? (() => { const L = lc(b.id, LK), sg = (attr, opts, cur) => `<div class="seg" ${attr}>${opts.map(([vv, t]) => `<button data-v="${vv}" class="${cur === vv ? 'on' : ''}">${t}</button>`).join('')}</div>`;
          return `<div class="lh2">Layers</div>
          <div class="r"><span>Show as</span>${sg('data-ls', [['dot', 'Dot only'], ['h', 'Horizontal'], ['v', 'Vertical']], L.show)}</div>
          ${L.show === 'h' ? `<div class="r"><span>Flow</span>${sg('data-lf', [['rl', 'Right → left'], ['lr', 'Left → right']], L.flow)}</div>` : ''}
          ${L.show !== 'dot' ? `<div class="r"><span>On layer</span>${sg('data-lb', [['id', 'Number'], ['name', 'Name'], ['off', 'Nothing']], L.label || (L.nums === false ? 'off' : 'id'))}</div>
          <div class="r"><span>See-through</span><input type="range" data-lo min="30" max="100" step="5" value="${Math.round(L.op * 100)}"></div>
          <div class="r"><span>Layer box</span><div class="seg"><button data-la class="${ADJ === b.id ? 'on' : ''}">${ADJ === b.id ? 'Done' : 'Adjust'}</button><button data-lfit>Fit</button></div></div>` : ''}`; })() : ''}
        <div class="f"><button data-a="reset">Reset</button><button data-a="pos">Reset position</button></div>`;
      const set = (k, val) => { if (all) { DCFG[k] = val; delete (DCFG.per[b.id] || {})[k]; } else { DCFG.per[b.id] = DCFG.per[b.id] || {}; DCFG.per[b.id][k] = val; } saveD(); paint(); draw(); };
      d.querySelector('.t button').onclick = () => d.remove();
      d.querySelector('input[type=range]').oninput = e => set('r', +e.target.value);
      d.querySelectorAll('.sw button').forEach(x => x.onclick = () => set('color', x.dataset.c));
      d.querySelector('[data-bl]').onchange = e => set('blink', e.target.checked);
      d.querySelector('[data-nm]').onchange = e => set('name', e.target.checked);
      d.querySelectorAll('input[name=trcAp]').forEach(x => x.onchange = () => { all = x.value === 'all'; if (all) delete DCFG.per[b.id]; saveD(); paint(); draw(); });
      d.querySelector('[data-a=reset]').onclick = () => { if (all) { DCFG.r = 6; DCFG.color = ''; DCFG.blink = true; DCFG.name = true; DCFG.per = {}; } else delete DCFG.per[b.id]; saveD(); paint(); draw(); };
      d.querySelector('[data-a=pos]').onclick = () => { delete POS[b.id]; savePos(); paint(); };
      if (LK) {
        const re = () => { paint(); draw(); };
        d.querySelectorAll('[data-ls] button').forEach(x => x.onclick = () => { setL(b.id, 'show', x.dataset.v); if (x.dataset.v === 'dot') ADJ = null; re(); });
        d.querySelectorAll('[data-lf] button').forEach(x => x.onclick = () => { setL(b.id, 'flow', x.dataset.v); re(); });
        d.querySelectorAll('[data-lb] button').forEach(x => x.onclick = () => { setL(b.id, 'label', x.dataset.v); re(); });
        const lo = d.querySelector('[data-lo]'); if (lo) lo.oninput = e => { setL(b.id, 'op', +e.target.value / 100); paint(); };
        const la = d.querySelector('[data-la]'); if (la) la.onclick = () => { ADJ = ADJ === b.id ? null : b.id; d.remove(); paint(); };
        const lf = d.querySelector('[data-lfit]'); if (lf) lf.onclick = () => { setL(b.id, 'box'); re(); };
      }
    }
    draw();
    const R = m.getBoundingClientRect();
    let x = R.right + 8, y = R.top - 8;
    if (x + 240 > innerWidth) x = R.left - 240;
    if (y + d.offsetHeight > innerHeight - 10) y = innerHeight - d.offsetHeight - 10;
    d.style.left = Math.max(8, x) + 'px'; d.style.top = Math.max(8, y) + 'px';
  }
  // equipment per stage, for the traceability settings page (it cannot read DOC itself)
  window.oxLoopEquip = function () {
    const B = (DOC && DOC.blocks) || [], by = re => B.filter(b => re.test(b.type || '') && !/motor|drive/i.test(b.type || '')).map(b => b.name || b.id).sort((a, b) => num(a) - num(b));
    return { mould: by(/moulding_line/i), pour: by(/pouring/i), shake: by(/shakeout/i), cool: by(/cooler/i), ret: by(/return_sand/i), mix: by(/muller_pan|sand_muller|intensive_mixer|mixer/i) };
  };
  // the connections already set up in Data › Data sources (and the customer's default database), for the traceability page
  window.oxDataSources = function () {
    const out = [];
    try { (typeof sources === 'function' ? sources() : DOC.sources || []).forEach(s => out.push({ id: s.id, name: s.name, type: s.type, host: s.host, port: s.port, db: s.db, user: s.user, cred: s.cred || '' })); } catch (e) {}
    return out;
  };
  // browse a data source the same way Data › Data sources does: databases → tables → columns
  // (simulated catalogue until the gateway answers; the production booking table is part of the sample)
  window.oxCatalog = function (id) {
    try {
      const src = (typeof SRC === 'function' ? SRC(id) : null); if (!src || typeof catalog !== 'function') return [];
      return catalog(src).map(d => ({ name: d.name, tables: (d.tables || []).map(t => ({ name: t.name, cols: (t.cols || []).map(c => ({ n: c.n, t: c.t })) })) }));
    } catch (e) { return []; }
  };
  /* ---------- Shift configuration (Administration › MyOrbix Engine) ----------
   * One table of shifts for the whole plant: shift-wise reports use it, and the production day starts at the first
   * shift's start (plant data and component traceability). Kept in the reports' shift list, so nothing is typed twice. */
  const hm = v => { const m = /^(\d{1,2}):(\d{2})/.exec(String(v || '')); return m ? +m[1] * 60 + +m[2] : null; };
  const hhmm = n => String(Math.floor(n / 60) % 24).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  function shiftList() {
    try {
      const R = rptDoc();
      if (!DOC.shiftCfg) { // not set yet: start from the production day the app uses now (8-hour shifts)
        if (typeof SHIFTS !== 'undefined' && Array.isArray(SHIFTS) && SHIFTS.length) return SHIFTS.map((s, i) => ({ name: 'Shift ' + s[0], from: hhmm(Math.round(s[1] * 60)), to: hhmm(Math.round(SHIFTS[(i + 1) % SHIFTS.length][1] * 60)) }));
        const h = typeof SHIFT_H0 !== 'undefined' ? SHIFT_H0 : 8;
        return ['A', 'B', 'C'].map((L, i) => ({ name: 'Shift ' + L, from: hhmm(((h + i * 8) % 24) * 60), to: hhmm(((h + (i + 1) * 8) % 24) * 60) }));
      }
      return R.shifts.map(s => ({ name: s.name, from: s.from, to: s.to }));
    } catch (e) { return [{ name: 'Shift A', from: '08:00', to: '16:00' }, { name: 'Shift B', from: '16:00', to: '00:00' }, { name: 'Shift C', from: '00:00', to: '08:00' }]; }
  }
  // start of the production day = first shift's start, "HH:MM"
  window.oxShiftStart = function () { try { const l = shiftList(); return l.length ? l[0].from : null; } catch (e) { return null; } };
  window.oxShiftForm = function () {
    let L = shiftList();
    const esc2 = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const dur = s => { const a = hm(s.from), b = hm(s.to); return a == null || b == null ? 0 : ((b - a) + 1440) % 1440 || 1440; };
    function draw(msg) {
      const tot = L.reduce((x, s) => x + dur(s), 0);
      openModal(`<div style="max-width:760px">
      <h3 style="margin:0 0 4px">Shift configuration</h3>
      <div class="note" style="margin-bottom:14px">One set of shifts for the whole plant. ${DOC.shiftCfg ? '' : '<b>Not saved yet:</b> these are the times MyOrbix uses now — check them and save.'}</div>
      <table class="tr-t" style="width:100%"><thead><tr><th style="width:34px">#</th><th>Shift</th><th>Start</th><th>End</th><th>Hours</th><th></th></tr></thead><tbody>
      ${L.map((s, i) => `<tr><td>${i + 1}</td><td><input class="rq-in" data-shn="${i}" value="${esc2(s.name)}" aria-label="Shift name" style="width:100%"></td><td><input class="rq-in t" type="time" data-shf="${i}" value="${esc2(s.from)}" aria-label="Start"></td><td><input class="rq-in t" type="time" data-sht="${i}" value="${esc2(s.to)}" aria-label="End"></td><td>${(dur(s) / 60).toFixed(1)} h</td><td>${L.length > 1 ? `<button class="ib" data-shx="${i}" aria-label="Remove ${esc2(s.name)}">✕</button>` : ''}</td></tr>`).join('')}
      </tbody></table>
      <div style="margin-top:8px"><button class="ib" id="shAdd">+ Add shift</button></div>
      <div class="note" style="margin-top:14px;line-height:1.6">Production day starts <b>${esc2(L[0] ? L[0].from : '—')}</b> (start of ${esc2(L[0] ? L[0].name : 'the first shift')}). Booking times before it — a night shift after midnight — belong to the next calendar day.
        <br>Used by: shift-wise reports, plant data, and Component traceability. Total ${(tot / 60).toFixed(1)} h${Math.abs(tot - 1440) > 1 ? ' — <b style="color:#B42318">the shifts should add up to 24 h</b>' : ''}.</div>
      <div class="note" id="shMsg" style="color:#B42318;margin-top:6px">${msg || ''}</div>
      <div class="mact"><button class="ib pri" id="shSave">Save shifts</button></div></div>`, 'xl');
      const rd = () => { document.querySelectorAll('#mbox [data-shn]').forEach(x => { L[+x.dataset.shn].name = x.value; }); document.querySelectorAll('#mbox [data-shf]').forEach(x => { L[+x.dataset.shf].from = x.value; }); document.querySelectorAll('#mbox [data-sht]').forEach(x => { L[+x.dataset.sht].to = x.value; }); };
      document.querySelectorAll('#mbox [data-shf],#mbox [data-sht]').forEach(x => x.onchange = () => { rd(); draw(); });
      document.querySelectorAll('#mbox [data-shx]').forEach(x => x.onclick = () => { rd(); L.splice(+x.dataset.shx, 1); draw(); });
      document.getElementById('shAdd').onclick = () => { rd(); const last = L[L.length - 1]; L.push({ name: 'Shift ' + String.fromCharCode(65 + L.length), from: last ? last.to : '08:00', to: last ? last.to : '16:00' }); draw(); };
      document.getElementById('shSave').onclick = () => {
        rd();
        if (L.some(s => !s.name.trim())) return draw('Give every shift a name.');
        if (new Set(L.map(s => s.name.trim().toLowerCase())).size !== L.length) return draw('Two shifts have the same name.');
        if (L.some(s => hm(s.from) == null || hm(s.to) == null)) return draw('Give every shift a start and an end time.');
        const R = rptDoc(); R.shifts = L.map(s => ({ name: s.name.trim(), from: s.from, to: s.to }));
        DOC.shiftCfg = true;
        const h = Math.floor(hm(L[0].from) / 60);
        DOC.plant = Object.assign({}, DOC.plant || {}, { shiftStart: h });
        try { if (typeof PLANT !== 'undefined' && PLANT) PLANT.shiftStart = h; } catch (e) {}
        try { if (typeof setShiftStart === 'function') setShiftStart(h); } catch (e) {}
        try { save(); } catch (e) {}
        try { toast('Shifts saved · production day starts ' + L[0].from); } catch (e) {}
        closeModal();
      };
    }
    draw();
  };
  window.oxOpenDataSources = function () { try { if (typeof window.oxOpenSourcesFromTrace === 'function') window.oxOpenSourcesFromTrace(); } catch (e) {} };
  /* which component is at this machine now (moulding line, pouring line; mixer = the biggest share).
     Component spec limits use it to switch the machine's tag alerts to that component's group limits. */
  window.oxTraceComp = function (id) {
    if (!VIS().conn) return null; /* disconnected: no running component from traceability */
    try { const T = now(); for (const [b, k, l] of MAP_()) { if (b.id !== id) continue;
      if (l[0] === '*') { const mx = shareAt(l, T).filter(x => x.b).sort((a, c) => c.s - a.s); return mx[0] ? String(mx[0].b.c) : null; }
      const cur = at(l, k, T); return cur ? String(cur.c) : null; } } catch (e) {}
    return null;
  };
  window.oxTraceOpen = openFull;
  window.oxTraceResetDots = () => { POS = {}; savePos(); paint(); };
  document.addEventListener('pointerdown', e => { if (e.target.closest && (e.target.closest('#trcPop') || e.target.closest('#trcCfg') || e.target.closest('.trc-m') || e.target.closest('.trc-l'))) return; closePop(); const c = document.getElementById('trcCfg'); if (c) c.remove(); if (ADJ && !(e.target.closest && e.target.closest('.trc-l.adj'))) { ADJ = null; paint(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closePop(); const f = document.getElementById('trcFull'); if (f) f.remove(); } });
  setInterval(() => { if (!document.hidden) paint(); }, 1000);
  window.oxTraceReload = () => { LOOPKEY = null; loadLive(); };
  window.oxTraceCompName = id => CNAME[id] || '';
  loadLive(); setInterval(loadLive, 60000);
  setTimeout(paint, 800);
})();
