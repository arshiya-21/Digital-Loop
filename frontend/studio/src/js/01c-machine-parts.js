/*! SandMan Digital Loop Studio — 01c-machine-parts.js (v9.55)
 *  Machine parts: a muller's main motor, gearbox, rotor motor and rotor become their own items, sitting on top of
 *  the muller drawing at the right spot. Each part has its own readings, alarms, maintenance record and QR card,
 *  and follows its machine: it moves, resizes, flips, stops and is deleted together with it.
 *  A part is an ordinary block with props.partOf = <machine id> and props.part = <part key>. */
const PRT_DEF = {
  // regions in the drawing's own units (viewBox 0 0 466 383) — x0, y0, x1, y1
  dl_sand_muller_pan: {
    vb: [466, 383],
    parts: [
      { k: 'MOTOR', type: 'mpMotor', n: 'Main drive motor', r: [72, 328, 158, 374] },
      { k: 'GEARBOX', type: 'mpGear', n: 'Main gearbox', r: [192, 302, 292, 382] },
      { k: 'ROTOR-MOTOR', type: 'mpMotor', n: 'Rotor drive motor', r: [304, 330, 414, 370], tagset: { CUR: { typ: 22, hi: 30, hh: 34 } } },
      { k: 'ROTOR', type: 'mpRotor', n: 'Rotor', r: [246, 178, 314, 248] },
    ],
  },
  // v9.56 — muller with the rotor drive on top of the cover: the rotor motor sits up there, the bottom-right motor is the second drive
  dl_sand_muller_toprotor: {
    vb: [466, 383],
    parts: [
      { k: 'MOTOR', type: 'mpMotor', n: 'Main drive motor', r: [72, 328, 158, 374] },
      { k: 'GEARBOX', type: 'mpGear', n: 'Main gearbox', r: [192, 302, 292, 382] },
      { k: 'MOTOR-2', type: 'mpMotor', n: 'Second drive motor', r: [304, 330, 414, 370], tagset: { CUR: { typ: 30, hi: 40, hh: 45 } } },
      { k: 'ROTOR-MOTOR', type: 'mpMotor', n: 'Rotor drive motor', r: [222, 20, 270, 102], tagset: { CUR: { typ: 22, hi: 30, hh: 34 } } },
      { k: 'ROTOR', type: 'mpRotor', n: 'Rotor', r: [246, 178, 314, 248] },
    ],
  },
};
const PRT_ICON = {
  mpMotor: `<rect x="6" y="9" width="40" height="22" rx="4" fill="#2f5b8c" stroke="#0b0f13" stroke-opacity=".5"/>${[12, 17, 22, 27, 32, 37].map(x => `<path d="M${x} 10v20" stroke="#0b1116" stroke-opacity=".35" stroke-width="1.6"/>`).join('')}<rect x="46" y="11" width="8" height="18" rx="3" fill="#1f3550"/><rect x="-2" y="17" width="9" height="6" fill="#b9c1c9"/><rect x="18" y="4" width="12" height="6" rx="1.5" fill="#2f5b8c"/><path d="M10 31l-3 5h12l-3-5M34 31l-3 5h12l-3-5" fill="#1f3550"/>`,
  mpGear: `<rect x="8" y="10" width="40" height="26" rx="4" fill="#2f5b8c" stroke="#0b0f13" stroke-opacity=".5"/>${[16, 24, 32, 40].map(x => `<path d="M${x} 13v20" stroke="#0b1116" stroke-opacity=".3" stroke-width="2.5"/>`).join('')}<rect x="20" y="1" width="16" height="9" fill="#b9c1c9"/><circle cx="15" cy="28" r="3.5" fill="#d9a21a" stroke="#1d242a"/>`,
  mpRotor: `<g class="spin"><circle cx="28" cy="20" r="16" fill="#5d6670" stroke="#1d242a"/><circle cx="28" cy="20" r="12" fill="none" stroke="#b9c1c9" stroke-width="2"/>${[0, 60, 120].map(a => `<path d="M28 20l${(Math.cos((a * Math.PI) / 180) * 13).toFixed(1)} ${(Math.sin((a * Math.PI) / 180) * 13).toFixed(1)}M28 20l${(-Math.cos((a * Math.PI) / 180) * 13).toFixed(1)} ${(-Math.sin((a * Math.PI) / 180) * 13).toFixed(1)}" stroke="#d4dbe2" stroke-width="2.4"/>`).join('')}<circle cx="28" cy="20" r="3.5" fill="#d4a52c"/></g>`,
};
function prtType(key, n, tags) {
  EQ[key] = {
    type: key,
    cat: 1,
    nolib: 1, // never in the library — parts come with their machine
    n,
    pre: 'P',
    w: 56,
    h: 40,
    noflip: 1,
    noTagShow: 1,
    ports: [],
    props: { hideName: true },
    tags,
    draw: (w, h, s, b) =>
      b && b.props && b.props.partOf
        ? `<rect class="prt-hot" x="0" y="0" width="${w}" height="${h}" rx="5"/>`
        : `<g transform="scale(${(w / 56).toFixed(3)} ${(h / 40).toFixed(3)})">${PRT_ICON[key]}</g>`,
  };
}
prtType('mpMotor', 'Machine motor', [
  ['CUR', 'Motor current', 'A', 45, null, null, 58, 64, 0.8, '', 1],
  ['TEMP', 'Winding temperature', '°C', 72, null, null, 105, 120, 0.5, '', 0],
  ['VIB', 'Vibration', 'mm/s', 2.3, null, null, 4.5, 7.1, 0.15, '', 1],
]);
prtType('mpGear', 'Machine gearbox', [
  ['OILT', 'Oil temperature', '°C', 58, null, null, 80, 90, 0.4, '', 0],
  ['VIB', 'Vibration', 'mm/s', 1.8, null, null, 4.5, 7.1, 0.12, '', 1],
]);
prtType('mpRotor', 'Machine rotor', [
  ['RPM', 'Rotor speed', 'rpm', 640, 500, 560, null, null, 4, '', 0],
  ['WEAR', 'Tool wear', '%', 38, null, null, 75, 90, 0.02, '', 0],
]);
const prtIsPart = b => !!(b && b.props && b.props.partOf);
const prtParts = m => (m ? DOC.blocks.filter(o => o.props && o.props.partOf === m.id) : []);
const prtDefOf = m => m && PRT_DEF[m.type];
/* the machine and its parts — what moves together */
function prtFamily(b) {
  const m = prtIsPart(b) ? B(b.props.partOf) : b;
  if (!m) return [b.id];
  return [m.id, ...prtParts(m).map(o => o.id)];
}
/* place every part on its machine (position, size, flip, rotation, scale) */
function prtSync(m) {
  const D = prtDefOf(m);
  if (!D) return;
  const d = dims(m);
  prtParts(m).forEach(p => {
    const P = D.parts.find(x => x.k === p.props.part);
    if (!P) return;
    const fx = d.w / D.vb[0],
      fy = d.h / D.vb[1],
      a = xf(m, P.r[0] * fx, P.r[1] * fy),
      c = xf(m, P.r[2] * fx, P.r[3] * fy);
    p.x = Math.round((m.x + Math.min(a[0], c[0])) * 10) / 10;
    p.y = Math.round((m.y + Math.min(a[1], c[1])) * 10) / 10;
    p.w = Math.max(6, Math.abs(c[0] - a[0]));
    p.h = Math.max(6, Math.abs(c[1] - a[1]));
    p.sc = 1;
    p.rot = 0;
    p.lock = m.lock;
  });
}
function prtSyncAll() {
  // a part whose machine was removed goes with it
  const gone = DOC.blocks.filter(p => prtIsPart(p) && !B(p.props.partOf));
  gone.forEach(p => delBlock(p.id));
  DOC.blocks.forEach(m => prtDefOf(m) && prtSync(m));
  // keep parts drawn on top of their machine
  const parts = DOC.blocks.filter(prtIsPart);
  if (parts.length) {
    const rest = DOC.blocks.filter(b => !prtIsPart(b));
    const out = [];
    rest.forEach(b => {
      out.push(b);
      parts.filter(p => p.props.partOf === b.id).forEach(p => out.push(p));
    });
    if (out.length === DOC.blocks.length && out.some((b, i) => b !== DOC.blocks[i])) DOC.blocks = out;
  }
}
/* create the missing parts of a machine; returns how many were added */
function prtAttach(m) {
  const D = prtDefOf(m);
  if (!D) return 0;
  let n = 0;
  D.parts.forEach(P => {
    if (prtParts(m).some(p => p.props.part === P.k)) return;
    let name = `${m.name}-${P.k}`;
    for (let i = 2; DOC.blocks.some(o => o.name === name); i++) name = `${m.name}-${P.k}-${i}`;
    const p = addBlock(P.type, m.x, m.y, { name, tagset: P.tagset, props: { partOf: m.id, part: P.k, desc: `${P.n} of ${m.name}`, pn: P.n, hideName: true } });
    p.tags.forEach(t => (t.show = false));
    n++;
  });
  prtSyncAll();
  return n;
}
/* machine renamed → part names and their descriptions follow (tags keep working through renameBlock) */
function prtRenameParts(m, oldName) {
  prtParts(m).forEach(p => {
    const nn = m.name + p.name.slice(oldName.length);
    if (p.name.startsWith(oldName + '-') && !DOC.blocks.some(x => x.name === nn)) p.name = nn;
    p.props.desc = `${p.props.pn || EQ[p.type].n} of ${m.name}`;
  });
}
const prtLabel = p => (p.props && p.props.pn) || EQ[p.type].n;
function prtFirstVal(p) {
  const bt = p.tags[0],
    t = bt && REG[bt.id];
  if (!t) return '—';
  return typeof tagTxt === 'function' ? tagTxt(t.id) : `${val(t.id)} ${t.unit}`;
}

/* ---------------- Properties panel ---------------- */
function prtInspHTML(b, ed) {
  if (prtIsPart(b)) {
    const m = B(b.props.partOf);
    return `<section class="ix-sec prt-sec"><h4>Part of machine</h4>
 <p class="prt-of">${esc(prtLabel(b))} of <b>${esc(m ? m.name : '—')}</b> (${esc(m ? EQ[m.type].n : '')})</p>
 <p class="ix-hint">This part sits on its machine’s drawing and moves, stops and is deleted together with it. Its readings, alarms and maintenance record are its own.</p>
 <div class="ix-acts"><button class="ib" data-mp-open="${m ? m.id : ''}">Open ${esc(m ? m.name : 'machine')}</button></div></section>`;
  }
  const D = prtDefOf(b);
  if (!D) return '';
  const ps = prtParts(b),
    miss = D.parts.filter(P => !ps.some(p => p.props.part === P.k));
  return `<section class="ix-sec prt-sec"><h4>Motors &amp; rotor <span class="ix-sum">${ps.length} of ${D.parts.length} parts</span></h4>
 ${ps.length ? `<div class="prt-list">${D.parts
   .map(P => {
     const p = ps.find(x => x.props.part === P.k);
     if (!p) return '';
     const sev = typeof blkSev === 'function' ? blkSev(p) : 0;
     return `<button type="button" class="prt-row" data-mp-open="${p.id}"><span class="prt-ic"><svg viewBox="-2 0 58 40">${PRT_ICON[p.type]}</svg></span><span class="prt-t"><b>${esc(P.n)}</b><small>${esc(p.name)}</small></span><span class="prt-v sev${sev}">${esc(prtFirstVal(p))}</span></button>`;
   })
   .join('')}</div>` : ''}
 ${miss.length ? `<p class="ix-hint">${ps.length ? 'Missing: ' + miss.map(P => esc(P.n)).join(', ') + '.' : 'Give the main motor, gearbox, rotor motor and rotor of this muller their own readings, alarms and maintenance. They are placed on the drawing for you and move with it.'}</p>
 <div class="ix-acts"><button class="ib pri" id="mpAdd" ${ed}>＋ Add ${ps.length ? 'missing parts' : 'motors, gearbox & rotor'}</button></div>` : '<p class="ix-hint">Click a part here or on the drawing to see its readings and maintenance.</p>'}
</section>`;
}
function prtWire(root, b) {
  root.querySelectorAll('[data-mp-open]').forEach(
    el =>
      (el.onclick = () => {
        const t = B(el.dataset.mpOpen);
        if (t) select({ t: 'b', id: t.id });
      }),
  );
  const add = root.querySelector('#mpAdd');
  if (add)
    add.onclick = () => {
      pushUndo();
      const n = prtAttach(b);
      logEv(`Added ${n} part${n === 1 ? '' : 's'} to ${b.name}`);
      changed();
      renderProps();
      toast(`${n} part${n === 1 ? '' : 's'} added to ${b.name} — click them on the drawing`);
    };
}
