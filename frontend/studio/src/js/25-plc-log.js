/*! SandMan Digital Loop Studio — 25-plc-log.js
 *  v9.63 — PLC address log on the existing loop.
 *  Reads a PLC address log (columns mmid, source, entered, address, string1 = signal name, string2 = value — e.g. the
 *  Mueller SandSystem export), links each PLC address to equipment that is ALREADY on the loop (by name: belt P-1 → P-1,
 *  cooler signals → the cooler, …), adds the equipment that is missing (only when asked), writes the values into the
 *  equipment's readings and replays the log on the loop: belts / elevator / screen / cooler run while their speed
 *  pulse changes and stop when it does not.
 *  Analog values come raw from the PLC (Siemens full scale 27648). The file has no engineering ranges, so a value is
 *  shown as % of span until a range (low, high, unit) is entered in the mapping dialog. */

const PL_FULL = 27648, // Siemens analog full scale
  PL_PULSE_S = 20; // a speed pulse that has not changed for this many seconds = stopped
let PLOG = null; // { name, rows, t0, t1, sig:{addr:{addr,desc,kind,ser:[[t,v]]}}, T, play, speed, on }

/* ---------- parsing ---------- */
function plogCsv(text) {
  const rows = [];
  let row = [],
    f = '',
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        f += '"';
        i++;
      } else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(f);
      f = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f);
      f = '';
      if (row.some(x => x !== '')) rows.push(row);
      row = [];
    } else f += c;
  }
  row.push(f);
  if (row.some(x => x !== '')) rows.push(row);
  return rows;
}
const plogTime = s => {
  const m = String(s).match(/(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d):(\d\d)/);
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN;
};
/* what a signal is: 'ana' raw analog, 'pulse' speed pulse (equipment running), 'bool' on/off, 'sys' PLC system bit
 * (clocks, first-scan …: not a plant reading), 'unk' no name in the file */
function plogKind(addr, desc, vals) {
  if (/^Clock|^Util_/i.test(desc) || /^MB\d+$/.test(addr)) return 'sys';
  if (!desc || desc === addr || /^Tag_\d+$/i.test(desc)) return 'unk';
  const isBool = vals.every(v => /^(TRUE|FALSE)$/i.test(v));
  if (!isBool) return 'ana';
  if (/speed|rotation speed|speed signal/i.test(desc) && /^I/.test(addr)) return 'pulse';
  return 'bool';
}
function plogParse(text, name) {
  const R = plogCsv(text);
  if (!R.length) return null;
  const h = R[0].map(x => x.trim().toLowerCase());
  const ia = h.indexOf('address'),
    it = h.indexOf('entered'),
    id = h.indexOf('string1'),
    iv = h.indexOf('string2'),
    is = h.indexOf('source');
  if (ia < 0 || it < 0 || iv < 0) return null;
  const sig = {},
    src = new Set();
  let n = 0;
  R.slice(1).forEach(r => {
    const t = plogTime(r[it]),
      a = (r[ia] || '').trim();
    if (!a || isNaN(t)) return;
    n++;
    if (is >= 0 && r[is]) src.add(r[is]);
    const S = (sig[a] = sig[a] || { addr: a, desc: (r[id] || '').trim(), raw: [] });
    S.raw.push([t, (r[iv] || '').trim()]);
  });
  if (!n) return null;
  let t0 = Infinity,
    t1 = -Infinity;
  Object.values(sig).forEach(S => {
    S.raw.sort((x, y) => x[0] - y[0]);
    S.kind = plogKind(S.addr, S.desc, S.raw.map(x => x[1]));
    S.ser = S.raw.map(([t, v]) => [t, /^TRUE$/i.test(v) ? 1 : /^FALSE$/i.test(v) ? 0 : +v]);
    t0 = Math.min(t0, S.ser[0][0]);
    t1 = Math.max(t1, S.ser[S.ser.length - 1][0]);
  });
  return { name, n, src: [...src].join(', ') || '—', sig, t0, t1, T: t0, play: false, speed: 1, on: false };
}

/* ---------- default links to the loop (by the names on the loop) ---------- */
const PL_SHORT = {
  IW708: 'Main motor current',
  IW710: 'Blower current',
  IW140: 'Fan damper position',
  IW148: 'Feed temperature',
  IW152: 'Outlet temperature',
  IW154: 'Sand moisture',
  IW144: 'Water flow',
  IW146: 'Water valve position',
  IW150: 'Ambient temperature',
  IW700: 'Sand scale weight',
  IW702: 'Additive scale weight',
  IW704: 'Mixing water pressure',
  IW706: 'Sender tank pressure',
  IW718: '2# middle sand bucket level',
  IW800: '150T additive bin level',
  'I102.6': 'Cooler speed signal',
  'I108.4': 'Screen speed signal',
  'Q1.2': 'Cooling system open command',
  'Q1.3': 'Cooling system control',
  'Q10.2': 'Cooling fan 2 start',
  'I14.5': 'Cooling fan 2 run feedback',
  'I103.7': '2# cooling fan temperature switch',
  'Q0.3': 'Heavy failure indicator',
};
const PL_SHOW = ['IW708', 'IW148', 'IW152', 'IW700', 'IW702', 'IW718', 'IW800', 'Q0.3'];
const plShort = S => PL_SHORT[S.addr] || (S.kind === 'pulse' ? (/bucket/i.test(S.desc) ? 'Tail wheel speed signal' : 'Belt speed signal') : S.desc);
const plBlk = name => DOC.blocks.find(b => b.name === name && !EQ[b.type].widget && b.type !== 'label');
/* the equipment a signal belongs to, by its name in the file: { name, add } — add = type to add when it is not on the loop */
function plogGuess(S) {
  const d = S.desc;
  if (S.kind === 'sys' || S.kind === 'unk') return null;
  let m = d.match(/\bP-(\d+)\b/);
  if (m) return { name: 'P-' + m[1], add: 'belt' };
  m = d.match(/\bT-(\d+)\b/);
  if (m) return m[1] === '1' ? { name: plBlk('T-1') ? 'T-1' : 'BE-1', add: 'dl_bucket_elevator_flipped' } : { name: 'T-' + m[1], add: 'dl_bucket_elevator_flipped' };
  if (/octagon|polygon/i.test(d)) return { name: 'PS-1' };
  if (/cool|ambient/i.test(d) || ['IW140', 'IW144', 'IW146'].includes(S.addr)) return { name: 'CD-1' };
  if (/^IW70[0246]$/.test(S.addr) || /sand mixed|sander|sandomer|sending tank/i.test(d)) return { name: 'MX-1' };
  if (/2#\s*middle sand/i.test(d)) return { name: 'SILO-2' };
  if (/150T|auxiliary ingredient/i.test(d)) return { name: 'BEN-BIN' };
  if (/failure|fault|alarm/i.test(d)) return { name: 'SCADA-1' };
  return null;
}
/* the saved links (DOC.plog.map[addr] = equipment name, '' = not connected) win over the guess */
function plogLinkOf(S) {
  const map = (DOC.plog && DOC.plog.map) || {};
  if (S.addr in map) return map[S.addr] ? { name: map[S.addr] } : null;
  return plogGuess(S);
}
const plRange = addr => ((DOC.plog && DOC.plog.eng) || {})[addr] || null;
function plogPlan() {
  const out = { link: [], add: [], sys: [], unk: [] };
  Object.values(PLOG.sig).forEach(S => {
    if (S.kind === 'sys') return out.sys.push(S);
    const L = plogLinkOf(S);
    if (!L) return out.unk.push(S);
    if (plBlk(L.name)) out.link.push([S, L.name]);
    else out.add.push([S, L.name, L.add || 'belt']);
  });
  return out;
}

/* ---------- values at the replay time ---------- */
function plAt(S, T) {
  const s = S.ser;
  if (T <= s[0][0]) return s[0][1];
  let lo = 0,
    hi = s.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (s[m][0] <= T) lo = m;
    else hi = m - 1;
  }
  return s[lo][1];
}
/* a speed pulse runs when its value changes within ±20 s of the replay time */
function plPulse(S, T) {
  const w = PL_PULSE_S * 1000,
    s = S.ser;
  for (let i = 1; i < s.length; i++) if (s[i][1] !== s[i - 1][1] && Math.abs(s[i][0] - T) <= w) return true;
  return false;
}
function plEng(S, raw) {
  const r = plRange(S.addr);
  if (r && r.hi != null && r.lo != null && r.hi !== r.lo) return +r.lo + (raw / PL_FULL) * (r.hi - r.lo);
  return (raw / PL_FULL) * 100;
}
const plTid = (bname, addr) => `${bname}.${addr}`;
const PLRUN = {}; // block id → running from its speed pulse (true / false)

/* ---------- connect: readings on the equipment ---------- */
function plogConnect(addMissing) {
  const P = plogPlan();
  if (addMissing && P.add.length) {
    const made = {};
    let x = 640;
    const y = Math.max(...DOC.blocks.map(b => b.y + (dims(b).h || 80))) + 120;
    P.add.forEach(([S, nm, type]) => {
      if (made[nm] || plBlk(nm) || !EQ[type]) return;
      const o = { name: nm, bind: [] }; // no simulated readings — only the PLC's
      if (type === 'belt') o.w = 180;
      made[nm] = addBlock(type, x, y, o);
      x += type === 'belt' ? 240 : 200;
    });
    const nn = Object.keys(made);
    if (nn.length) logEv(`Added from the PLC log: ${nn.join(', ')} — below the loop, move them into place`);
  }
  const Q = plogPlan();
  DOC.plog = DOC.plog || { map: {}, eng: {} };
  Q.link.forEach(([S, nm]) => {
    const b = plBlk(nm),
      tid = plTid(nm, S.addr),
      r = plRange(S.addr);
    const base = { desc: `${plShort(S)} — PLC ${S.addr}`, src: 'SandSystem PLC log', addr: S.addr, short: S.addr, noise: 0, plc: S.addr, plDesc: S.desc };
    if (S.kind === 'ana') Object.assign(base, { unit: r && r.unit != null ? r.unit : '% span', d: 1, typ: 0, lo: null, hi: null, ll: null, hh: null });
    else if (S.kind === 'pulse') Object.assign(base, { unit: '', d: 0, typ: 1, states: { 1: 'RUNNING', 0: 'STOPPED' } });
    else if (S.addr === 'Q0.3') Object.assign(base, { unit: '', d: 0, typ: 0, hh: 0.5, states: { 1: 'ACTIVE', 0: 'OK' } });
    else Object.assign(base, { unit: '', d: 0, typ: 0, states: { 1: 'ON', 0: 'OFF' } });
    if (!REG[tid]) mkTag(tid, base);
    else Object.assign(REG[tid], base);
    if (!b.tags.some(t => t.id === tid)) b.tags.push({ id: tid, show: S.kind === 'pulse' || PL_SHOW.includes(S.addr) });
  });
  // readings of signals that are no longer linked to this equipment go away
  DOC.blocks.forEach(b => {
    b.tags = b.tags.filter(t => {
      const T = REG[t.id];
      if (!T || !T.plc) return true;
      const keep = Q.link.some(([S, nm]) => nm === b.name && S.addr === T.plc);
      if (!keep) delete REG[t.id];
      return keep;
    });
  });
  PLOG.on = true;
  plogApply();
  renderAll();
  plogBar();
  return Q;
}
function plogApply() {
  if (!PLOG || !PLOG.on) return;
  const T = PLOG.T;
  for (const k in PLRUN) delete PLRUN[k];
  DOC.blocks.forEach(b =>
    b.tags.forEach(t => {
      const R = REG[t.id];
      if (!R || !R.plc) return;
      const S = PLOG.sig[R.plc];
      if (!S) return;
      let v;
      if (S.kind === 'pulse') {
        v = plPulse(S, T) ? 1 : 0;
        PLRUN[b.id] = PLRUN[b.id] || !!v;
      } else {
        const raw = plAt(S, T);
        R.raw = raw;
        v = S.kind === 'ana' ? plEng(S, raw) : raw;
      }
      R.hold = v;
      ensureVal(t.id);
      const V = VAL[t.id];
      V.x = V.v = v;
      V.dft = 0;
    }),
  );
}
function plogStop() {
  if (!PLOG) return;
  PLOG.on = PLOG.play = false;
  for (const k in PLRUN) delete PLRUN[k];
  $('#plogBar')?.remove();
  renderAll();
}
const plogOn = () => !!(PLOG && PLOG.on);

/* running state from the speed pulses: no pulse = stopped */
{
  const _eff = effRun,
    _isRun = isRun,
    _bState = bState;
  const plStop = b => plogOn() && PLRUN[b.id] === false;
  effRun = function (b, depth) {
    if (b && plStop(b)) return false;
    return _eff(b, depth);
  };
  isRun = function (b) {
    if (b && plStop(b)) return false;
    return _isRun(b);
  };
  bState = function (b) {
    const s = _bState(b);
    if (s && s !== 'FAULT' && plStop(b)) return 'STOPPED';
    return s;
  };
}

/* ---------- replay bar ---------- */
const plClock = t => {
  const d = new Date(t);
  return `${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} ${hms(d)}`;
};
function plogBar() {
  if (!plogOn()) return $('#plogBar')?.remove();
  let el = $('#plogBar');
  if (!el) {
    el = document.createElement('div');
    el.id = 'plogBar';
    ($('#cwrap') || document.body).appendChild(el);
  }
  const span = Math.max(1, PLOG.t1 - PLOG.t0);
  el.innerHTML = `<span class="pl-dot" title="Values on the loop come from the PLC log"></span><b>PLC log</b><span class="pl-nm" title="${esc(PLOG.name)}">${esc(PLOG.name)}</span>
<button class="ib" id="plogPlay" title="Play / pause the log">${PLOG.play ? '❚❚ Pause' : '▶ Play'}</button>
<input type="range" id="plogSeek" min="0" max="${span}" step="1000" value="${PLOG.T - PLOG.t0}" aria-label="Replay time">
<span class="pl-t mono" id="plogTime">${plClock(PLOG.T)}</span>
<select id="plogSpd" title="Replay speed">${[1, 2, 5].map(s => `<option value="${s}" ${PLOG.speed === s ? 'selected' : ''}>${s}×</option>`).join('')}</select>
<button class="ib" id="plogMap" title="Which PLC address goes to which equipment">Links…</button>
<button class="ib" id="plogOff" title="Stop using the PLC log — back to the simulation">✕</button>`;
  $('#plogPlay').onclick = () => {
    if (PLOG.T >= PLOG.t1) PLOG.T = PLOG.t0;
    PLOG.play = !PLOG.play;
    plogBar();
  };
  $('#plogSeek').oninput = e => {
    PLOG.T = PLOG.t0 + +e.target.value;
    PLOG.play = false;
    plogApply();
    plogBarTime();
    liveCanvas();
  };
  $('#plogSpd').onchange = e => (PLOG.speed = +e.target.value);
  $('#plogMap').onclick = () => plogDialog();
  $('#plogOff').onclick = () => {
    plogStop();
    toast('PLC log closed — the loop shows the simulation again');
  };
}
function plogBarTime() {
  const t = $('#plogTime'),
    s = $('#plogSeek');
  if (t) t.textContent = plClock(PLOG.T);
  if (s) s.value = PLOG.T - PLOG.t0;
}
setInterval(() => {
  if (!plogOn()) return;
  if (PLOG.play) {
    PLOG.T += 1000 * PLOG.speed;
    if (PLOG.T > PLOG.t1) PLOG.T = PLOG.t0; // the log repeats
  }
  plogApply();
  plogBarTime();
}, 1000);

/* ---------- the dialog ---------- */
async function plogLoadFile(f) {
  const text = await f.text();
  const P = plogParse(text, f.name);
  if (!P) {
    toast(`${f.name}: no PLC address log found (needs the columns entered, address, string1, string2)`);
    return false;
  }
  if (PLOG && PLOG.on) plogStop();
  PLOG = P;
  return true;
}
function plogDialog() {
  if (!PLOG) PLOG = plogParse(PLOG_SAMPLE.text, PLOG_SAMPLE.name);
  const P = plogPlan();
  const blocks = DOC.blocks.filter(b => !EQ[b.type].widget && b.type !== 'junction' && b.type !== 'label').sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const last = S => {
    const v = S.ser[S.ser.length - 1][1];
    return S.kind === 'ana' ? v.toLocaleString() : v ? 'TRUE' : 'FALSE';
  };
  const sel = (S, cur, extra = '') =>
    `<select data-plmap="${esc(S.addr)}" aria-label="Equipment for ${esc(S.addr)}">${extra}<option value="" ${cur || extra ? '' : 'selected'}>— not connected —</option>${blocks.map(b => `<option ${b.name === cur ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`;
  const rng = S => {
    if (S.kind !== 'ana') return '<span class="note">on / off</span>';
    const r = plRange(S.addr) || {};
    return `<span class="pl-rg"><input type="number" data-plrg="${esc(S.addr)}" data-k="lo" value="${r.lo ?? ''}" placeholder="low" aria-label="Low end of the range"><input type="number" data-plrg="${esc(S.addr)}" data-k="hi" value="${r.hi ?? ''}" placeholder="high" aria-label="High end of the range"><input data-plrg="${esc(S.addr)}" data-k="unit" value="${esc(r.unit ?? '')}" placeholder="unit" aria-label="Unit"></span>`;
  };
  const kindTxt = { ana: 'analog (raw)', pulse: 'speed pulse', bool: 'on / off' };
  const row = (S, cur, extra) => `<tr><td class="mono"><b>${esc(S.addr)}</b></td><td>${esc(S.desc)}<small class="note"> · ${kindTxt[S.kind] || ''}</small></td><td class="mono">${S.ser.length} · ${esc(last(S))}</td><td>${sel(S, cur, extra)}</td><td>${rng(S)}</td></tr>`;
  const head = '<thead><tr><th>PLC address</th><th>Name in the file</th><th>Values · last</th><th>Equipment on the loop</th><th>Range (low · high · unit)</th></tr></thead>';
  const byAddr = (a, b) => a[0].addr.localeCompare(b[0].addr, 'en', { numeric: true });
  const linkRows = P.link.sort(byAddr).map(([S, nm]) => row(S, nm)).join('');
  const addRows = P.add.sort(byAddr).map(([S, nm]) => row(S, '', `<option value="${esc(nm)}" selected>${esc(nm)} — add (not on the loop)</option>`)).join('');
  const unkRows = P.unk.map(S => row(S, '')).join('');
  const addN = [...new Set(P.add.map(x => x[1]))];
  const N = Object.keys(PLOG.sig).length;
  openModal(
    `<div class="pl-d plg"><h3>PLC log on this loop</h3>
<p class="note">The PLC log's values go into the readings of the equipment that is already on <b>${esc(DOC.name || 'this loop')}</b>. Each PLC address is linked by the equipment name in the file (belt P-9 → P-9, cooler signals → CD-1, …). Change a link with its list. Belts, the elevator, the screen and the cooler <b>run while their speed pulse changes</b> and stop when it does not for ${PL_PULSE_S} s.</p>
<div class="pl-st on"><b>${esc(PLOG.name)}</b><span>${PLOG.n} rows · source ${esc(PLOG.src)} · ${plClock(PLOG.t0)} → ${hms(new Date(PLOG.t1))} · ${N} PLC addresses</span></div>
<div class="pl-load"><label class="ib pl-file">Load another log…<input type="file" id="plgFile" accept=".csv,.txt" hidden></label><span class="note">Analog values are raw (full scale ${PL_FULL.toLocaleString()}). The file has no ranges, so they show as <b>% of span</b> until you enter a range.</span></div>
<section class="tr-card"><h4>Linked to equipment on the loop <small class="note">· ${P.link.length} addresses</small></h4><div class="tbl-wrap"><table class="tr-t pl-t">${head}<tbody>${linkRows || '<tr><td colspan="5" class="note">None</td></tr>'}</tbody></table></div></section>
${P.add.length ? `<section class="tr-card"><h4>Equipment not on the loop yet <small class="note">· ${addN.join(', ')}</small></h4><div class="tbl-wrap"><table class="tr-t pl-t">${head}<tbody>${addRows}</tbody></table></div><label class="pl-ck"><input type="checkbox" id="plgAdd" checked> Add ${addN.join(', ')} below the loop (you move and connect them)</label></section>` : ''}
${P.unk.length ? `<details class="pl-more" open><summary>No name in the file (${P.unk.length}) — not connected until you pick equipment</summary><div class="tbl-wrap"><table class="tr-t pl-t">${head}<tbody>${unkRows}</tbody></table></div></details>` : ''}
${P.sys.length ? `<details class="pl-more"><summary>PLC system bits, not plant readings (${P.sys.length})</summary><p class="note mono">${P.sys.map(S => `${esc(S.addr)} ${esc(S.desc)}`).join(' · ')}</p></details>` : ''}
<div class="mact">${plogOn() ? '<button class="ib" id="plgOff">Stop using the log</button>' : ''}<button class="ib" id="plgCancel">Cancel</button><button class="ib pri" id="plgGo">${plogOn() ? 'Apply' : 'Connect and play'}</button></div></div>`,
    'xxl',
  );
  $('#plgFile').onchange = async e => {
    const f = e.target.files[0];
    if (f && (await plogLoadFile(f))) plogDialog();
  };
  $('#plgCancel').onclick = closeModal;
  if ($('#plgOff'))
    $('#plgOff').onclick = () => {
      plogStop();
      closeModal();
    };
  $('#plgGo').onclick = () => {
    DOC.plog = DOC.plog || { map: {}, eng: {} };
    DOC.plog.map = DOC.plog.map || {};
    DOC.plog.eng = DOC.plog.eng || {};
    $$('#mbox [data-plmap]').forEach(s => {
      const S = PLOG.sig[s.dataset.plmap],
        g = plogGuess(S);
      if ((g && g.name === s.value) || (!g && !s.value)) delete DOC.plog.map[S.addr]; // the default link
      else DOC.plog.map[S.addr] = s.value;
    });
    const eng = {};
    $$('#mbox [data-plrg]').forEach(i => {
      const a = i.dataset.plrg,
        k = i.dataset.k,
        v = i.value.trim();
      if (v === '') return;
      (eng[a] = eng[a] || {})[k] = k === 'unit' ? v : +v;
    });
    Object.keys(eng).forEach(a => {
      if (eng[a].lo == null || eng[a].hi == null) delete eng[a].lo, delete eng[a].hi;
    });
    DOC.plog.eng = eng;
    const add = $('#plgAdd') ? $('#plgAdd').checked : false;
    if (typeof snap === 'function') snap();
    const wasOn = plogOn();
    const Q = plogConnect(add);
    if (!wasOn) {
      PLOG.T = PLOG.t0;
      PLOG.play = true;
      plogBar();
    }
    closeModal();
    const nB = new Set(Q.link.map(x => x[1])).size;
    toast(`PLC log on the loop — ${Q.link.length} addresses on ${nB} equipment${Q.add.length ? ` · ${new Set(Q.add.map(x => x[1])).size} not on the loop` : ''}`);
  };
}

/* ---------- ribbon button: Home ▸ Live data ▸ PLC log ---------- */
(() => {
  const ref = document.getElementById('hLabelAll');
  if (!ref || document.getElementById('hPlcLog')) return;
  ref.insertAdjacentHTML(
    'afterend',
    `<button class="ib rbig xb" id="hPlcLog" title="Put a PLC address log (e.g. the SandSystem export) on this loop and replay it"><svg class="dt" viewBox="0 0 24 24" style="--c:#2f8f46" aria-hidden="true"><path class="f" d="M4 5h16v10H4z"/><path class="s" d="M4 5h16v10H4z"/><path class="s" d="M7 12l2.5-3 2.5 2 2.5-4L17 10"/><path class="s" d="M8 19h8M12 15v4"/></svg><span class="rl">PLC log</span></button>`,
  );
  document.getElementById('hPlcLog').addEventListener('click', () => plogDialog());
  // Simulate tab ▸ Analyse, next to Sand balance (the loop opens in Simulate)
  const mb = document.getElementById('bMB');
  if (mb && !document.getElementById('bPlcLog')) {
    mb.insertAdjacentHTML(
      'afterend',
      `<button class="ib rbig" id="bPlcLog" title="Put a PLC address log (e.g. the SandSystem export) on this loop and replay it"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v10H4zM7 12l2.5-3 2.5 2 2.5-4L17 10M8 19h8M12 15v4"/></svg><span class="rl">PLC log</span></button>`,
    );
    document.getElementById('bPlcLog').addEventListener('click', () => plogDialog());
  }
  // Publish view bottom bar, after Traceability
  const pt = document.getElementById('pTrace');
  if (pt && !document.getElementById('pPlcLog')) {
    pt.insertAdjacentHTML('afterend', '<button class="p8 p-plog" id="pPlcLog" title="Replay a PLC address log on this loop">PLC log</button>');
    document.getElementById('pPlcLog').addEventListener('click', () => plogDialog());
  }
})();
