/*! SandMan Digital Loop Studio — 21-machine-cards.js
 *  v9.51 — Machine cards with QR codes (live machine information on the shop floor)
 *  · Every machine gets a phone page: <loop address>#card=<equipment tag> — live readings with limits and a small
 *    trend, the machine's active alarms, and the SOP steps of its process area. It refreshes every second.
 *  · "Machine QR" (View ribbon) / "▦ QR cards" (Publish bar) prints one QR sticker per machine; scanning the sticker on
 *    the real equipment opens its card. The address the phones open is set in the sticker sheet and can be saved with
 *    the loop (DOC.plant.cardBase) — it must be an address the phones can reach (the published SandMan address).
 *  qrcode-generator 1.4.4 (MIT) is bundled in src/vendor/. */

const MC_SKIP = new Set(['areaBox', 'label', 'title', 'legend', 'notice', 'junction']);
function mcEquip() {
  return DOC.blocks.filter(b => EQ[b.type] && !EQ[b.type].widget && !MC_SKIP.has(b.type));
}

/* ================= Machine cards (AR on the shop floor via QR) ================= */
/* v9.53 — with the Fountrix server behind the studio, a sticker opens a page of its own: <address>/m/<token>.
 * The token is minted when the machine is drawn (so the QR exists immediately), confirmed by the server when the loop
 * is saved, and never changes. Without a server (a standalone file) the old #card=<tag> address still works. */
function mcWantsCard(type) {
  return !!(EQ[type] && !EQ[type].widget && !MC_SKIP.has(type));
}
function mcNewToken() {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/* every machine has exactly one token, and no two machines share one (pasted or imported copies get their own) */
function mcEnsureTokens() {
  const seen = new Set();
  mcEquip().forEach(b => {
    if (!b.qr || seen.has(b.qr) || !/^[A-Za-z0-9_-]{16,64}$/.test(b.qr)) b.qr = mcNewToken();
    seen.add(b.qr);
  });
}
function mcSyncPayload() {
  mcEnsureTokens();
  return mcEquip().map(b => ({ key: b.id, name: b.name, type: b.type, desc: b.props.desc || (EQ[b.type] || {}).n || '', token: b.qr }));
}
/* the server's tokens are the real ones — take them (a token it replaced is no longer the one to print) */
function mcApplyTokens(cards) {
  (cards || []).forEach(c => {
    const b = DOC.blocks.find(x => String(x.id) === String(c.key));
    if (b && !c.retired && b.qr !== c.token) b.qr = c.token;
  });
}
function mcRoot(s) {
  return String(s || '')
    .split('#')[0]
    .split('?')[0]
    .replace(/index\.html$/i, '')
    .replace(/\/+$/, '');
}
function mcBase() {
  if (window.DL_CARD_BASE) {
    const c = DOC.plant && DOC.plant.cardBase;
    return /^https?:\/\//i.test(c || '') ? mcRoot(c) : window.DL_CARD_BASE;
  }
  return (DOC.plant && DOC.plant.cardBase) || location.href.split('#')[0];
}
function mcUrl(b, base) {
  if (window.DL_CARD_BASE) {
    mcEnsureTokens();
    // the machine's identity rides along (?i=…) so the phone shows it even before the server answers
    return mcRoot(base || mcBase()) + '/m/' + b.qr + mcInfoParam(b).replace('&i=', '?i=');
  }
  return (base || mcBase()) + '#card=' + encodeURIComponent(b.name) + mcInfoParam(b);
}
/* v9.52 — the machine's identity travels inside the QR (&i=…), so any phone shows it even before it can reach the
 * plant data. Live readings come from the loop data when the phone can open it. */
function mcInfoOf(b) {
  const o = { d: b.props.desc || (EQ[b.type] || {}).n || '' };
  Object.keys(o).forEach(k => !o[k] && delete o[k]);
  return o;
}
function mcInfoParam(b) {
  const o = mcInfoOf(b);
  if (Object.keys(o).length <= 1) return '';
  try {
    return '&i=' + btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch (e) {
    return '';
  }
}
function mcInfoDecode(t) {
  try {
    t = t.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(t + '==='.slice((t.length + 3) % 4)))));
  } catch (e) {
    return null;
  }
}
function mcInfoHtml(o) {
  if (!o) return '';
  const row = (l, v) => (v ? `<div><span>${l}</span><b>${esc(v)}</b></div>` : '');
  const crit = { A: 'A — stops the whole line', B: 'B — stops one line', C: 'C — no production loss' };
  const h = [row('Make / model', o.m), row('Serial no.', o.s), row('Installed', o.y), row('Power', o.p && o.p + ' kW'), row('Criticality', o.c && (crit[o.c] || o.c)), row('Location', o.l), row('Service contact', [o.v, o.t].filter(Boolean).join(' · '))].join('');
  // v9.55 — these details travel inside the QR link itself, so say where they came from
  return h ? `<div class="mc-sec">Machine information <small class="note">(from the sticker — not checked against plant records)</small></div><div class="mc-info">${h}${o.t ? `<a class="x3-b mc-call" href="tel:${esc(String(o.t).replace(/[^\d+]/g, ''))}">📞 Call service</a>` : ''}</div>` : '';
}
function mcArea(b) {
  return (DOC.cps || []).find(c => (c.blocks || []).includes(b.id));
}
function mcSpark(id) {
  const h = (VAL[id] && VAL[id].h) || [];
  const v = h.slice(-40).map(x => (typeof x === 'number' ? x : x && x.v)).filter(x => x != null);
  if (v.length < 2) return '';
  const lo = Math.min(...v),
    hi = Math.max(...v),
    r = hi - lo || 1;
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * 100).toFixed(1)},${(28 - ((y - lo) / r) * 24).toFixed(1)}`).join(' ');
  return `<svg class="mc-sp" viewBox="0 0 100 30" preserveAspectRatio="none"><polyline points="${pts}"/></svg>`;
}
function mcBody(b, compact) {
  const E = EQ[b.type] || {};
  const run = typeof effRun === 'function' ? effRun(b) : true;
  const tags = b.tags.filter(t => REG[t.id]);
  const lim = t => {
    const a = [t.lo, t.hi].some(x => x != null) ? `${t.lo ?? '—'} – ${t.hi ?? '—'}` : '';
    return a ? `<span class="mc-lim">Limits ${a}${t.hh != null || t.ll != null ? ` · alarm ${t.ll ?? '—'} / ${t.hh ?? '—'}` : ''} ${esc(t.unit || '')}</span>` : '<span class="mc-lim">No limits set</span>';
  };
  const rows = tags
    .map(bt => {
      const t = REG[bt.id],
        s = tagSev(bt.id);
      return `<div class="mc-r mcs${s}"><div class="mc-r1"><b>${esc(t.desc || bt.id)}</b><span class="mc-v">${esc(tagTxt(bt.id))}</span></div><div class="mc-r2">${lim(t)}${compact ? '' : mcSpark(bt.id)}</div><div class="mc-id mono">${esc(bt.id)}${t.link ? ' · linked' : ' · demo value'}</div></div>`;
    })
    .join('');
  const al = (typeof mpAlarmList === 'function' ? mpAlarmList() : []).filter(a => a.blk === b.id && a.active);
  const area = mcArea(b);
  const sop = area && area.sop && area.sop.steps ? area.sop.steps.slice(0, compact ? 4 : 12) : [];
  return `<div class="mc-h"><span class="mc-dot ${run ? 'on' : ''}"></span><div><div class="mc-n">${esc(b.name)}</div><div class="mc-t">${esc(b.props.desc || E.n || '')}</div></div><span class="mc-st ${run ? 'on' : ''}">${run ? 'RUNNING' : 'STOPPED'}</span></div>
 ${al.length ? `<div class="mc-al">${al.map(a => `<div><b>${a.sev >= 3 ? 'ALARM' : 'WARNING'}</b> ${esc(a.msg || a.text || '')}</div>`).join('')}</div>` : ''}
 ${compact ? '' : mcInfoHtml(Object.assign({}, MC_INFO || {}, mcInfoOf(b)))}
 <div class="mc-sec">Live readings</div>${rows || '<div class="mc-none">No readings on this machine yet.</div>'}
 ${sop.length ? `<div class="mc-sec">SOP · ${esc(area.sop.no || '')} ${esc(area.name || '')}</div><ol class="mc-sop">${sop.map(s => `<li>${esc(s.t)}${s.key ? ` <span>${esc(s.key)}</span>` : ''}</li>`).join('')}</ol>` : ''}`;
}
/* phone page: <loop address>#card=<equipment tag> */
let MC_INFO = null,
  MC = null,
  MC_PAUSE = false;
function mcOpen(name, info) {
  MC_INFO = info || null;
  const b = DOC.blocks.find(x => x.name === name);
  let ov = $('#mcard');
  if (!ov) {
    ov = document.createElement('div');
    ov.id = 'mcard';
    document.body.appendChild(ov);
  }
  document.body.classList.add('mc-on');
  if (MODE !== 'monitor' && typeof setMode === 'function') setMode('monitor', true);
  const draw = () => {
    if (MC_PAUSE) return;
    const bb = DOC.blocks.find(x => x.name === name);
    ov.innerHTML = bb
      ? `<div class="mc-wrap">${mcBody(bb, false)}<div class="mc-acts"><button class="x3-b" id="mcLoop">Open the whole loop</button></div><div class="mc-foot">MyOrbix Digital Loop · ${esc(DOC.name || '')} · updated ${new Date().toLocaleTimeString()}</div></div>`
      : MC_INFO
        ? `<div class="mc-wrap"><div class="mc-h"><span class="mc-dot"></span><div><div class="mc-n">${esc(name)}</div><div class="mc-t">${esc(MC_INFO.d || '')}</div></div></div>${mcInfoHtml(MC_INFO)}<p class="mc-none">Live readings appear when this phone can open the plant's MyOrbix loop.</p><div class="mc-acts"><button class="x3-b" id="mcLoop">Open the whole loop</button></div></div>`
        : `<div class="mc-wrap"><div class="mc-n">Machine “${esc(name)}” not found</div><p class="mc-none">This loop has no equipment with that tag. Check the QR sticker or open the whole loop.</p><div class="mc-acts"><button class="x3-b" id="mcLoop">Open the whole loop</button></div></div>`;
    const lp = $('#mcLoop');
    if (lp) lp.onclick = mcClose;
  };
  draw();
  clearInterval(MC);
  MC = setInterval(draw, 1000);
  if (!b) clearInterval(MC);
  if (!b && MC_INFO) MC = null;
}
function mcClose() {
  clearInterval(MC);
  MC_PAUSE = false;
  MC = null;
  document.body.classList.remove('mc-on');
  const ov = $('#mcard');
  if (ov) ov.remove();
  if (location.hash.startsWith('#card=')) history.replaceState(null, '', location.href.split('#')[0]);
}
function mcRoute() {
  const m = location.hash.match(/^#card=([^&]+)(?:&i=([^&]+))?/);
  if (m) mcOpen(decodeURIComponent(m[1]), m[2] ? mcInfoDecode(m[2]) : null);
}
/* printable QR sticker sheet */
function mcQr(text, px) {
  if (typeof qrcode !== 'function') return '';
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: px || 4, margin: 2, scalable: true });
}
function mcQrSheet() {
  const eq = mcEquip();
  const base = mcBase();
  const render = () => {
    const b0 = $('#mcBase').value.trim() || base;
    // v9.55 — warn when the stickers would send phones to another site than this Studio
    let foreign = false;
    try {
      foreign = !/^https?:$/.test(new URL(b0).protocol) || (location.protocol !== 'file:' && new URL(b0).origin !== location.origin);
    } catch (e) {
      foreign = true;
    }
    const wn = $('#mcWarn');
    if (wn) wn.hidden = !foreign;
    $('#mcGrid').innerHTML = eq
      .map(b => {
        const u = mcUrl(b, b0);
        return `<div class="mc-q"><div class="mc-qr">${mcQr(u, 4)}</div><div class="mc-qn">${esc(b.name)}</div><div class="mc-qd">${esc(b.props.desc || EQ[b.type].n)}</div><div class="mc-qs">Scan: live readings · alarms · SOP</div></div>`;
      })
      .join('');
  };
  openModal(
    `<h3>Machine QR stickers</h3><div class="note">One sticker per machine (${eq.length}). Stick it on the real equipment — scanning it with a phone opens that machine's live card: readings, limits, alarms and the SOP steps. The phones must be able to open the loop's address, so use the published SandMan address, not a file on this computer.</div>
 <div class="fld" style="margin-top:10px"><label>Address the phones open</label><input id="mcBase" class="mono" value="${esc(base)}" spellcheck="false"><div id="mcWarn" class="note tx3" hidden>This address is not this Studio's own site. Check it before printing — phones that scan the stickers will open it.</div></div>
 <div class="mc-grid" id="mcGrid"></div>
 <div class="mact"><button class="ib" id="mcCancel">Close</button><button class="ib" id="mcSave">Save address with the loop</button><button class="ib pri" id="mcPrint">Print stickers</button></div>`,
    'xl',
  );
  render();
  $('#mcBase').oninput = render;
  $('#mcCancel').onclick = closeModal;
  $('#mcSave').onclick = () => {
    DOC.plant = DOC.plant || {};
    DOC.plant.cardBase = $('#mcBase').value.trim();
    save();
    toast('Address saved with the loop');
  };
  $('#mcPrint').onclick = () => mcPrintStickers(eq, $('#mcBase').value.trim() || base);
}
/* printable stickers (one or many): QR + tag + description */
function mcPrintStickers(list, base) {
  const b0 = base || mcBase();
  const st = list
    .filter(Boolean)
    .map(b => `<div class="s"><div class="h"><span class="n">${esc(b.name)}</span></div><div class="q">${mcQr(mcUrl(b, b0), 4)}</div><div class="d">${esc(b.props.desc || EQ[b.type].n)}</div><div class="k">Scan: live readings · alarms · SOP</div><div class="f">Fountrix · ${esc(DOC.name || '')}</div></div>`)
    .join('');
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to print the stickers');
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Machine QR stickers — ${esc(DOC.name || '')}</title><style>@page{size:A4;margin:10mm}body{font-family:Inter,Segoe UI,Arial,sans-serif;margin:0}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}
  .s{border:2px solid #0e2d5c;border-radius:4mm;padding:4mm;text-align:center;break-inside:avoid}.h{display:flex;justify-content:center;align-items:center;gap:6px}.n{font-weight:800;font-size:18pt;color:#0e2d5c}
  .q svg{width:44mm;height:44mm}.d{font-size:9.5pt;color:#334155}.k{font-size:8pt;color:#1f6feb;margin-top:1.5mm;font-weight:600}.f{font-size:7pt;color:#94a3b8;margin-top:1mm}</style><div class="g">${st}</div><script>setTimeout(()=>print(),300)<\/script>`);
  w.document.close();
}

/* ---------- wiring ---------- */
(() => {
  // Publish bar: QR cards
  const lp = $('#pMon') || $('#pAlarm');
  if (lp && !$('#pQR')) {
    lp.insertAdjacentHTML('afterend', '<button class="p10" id="pQR" title="Print one QR sticker per machine — scanning it opens the machine\'s live card" aria-label="QR cards">▦<span class="p10t"> QR cards</span></button>');
    $('#pQR').onclick = mcQrSheet;
  }
  // View ribbon: Shop floor group
  const vp = document.querySelector('.rpanel[data-rp="view"]');
  if (vp && !$('#vQR')) {
    vp.insertAdjacentHTML(
      'beforeend',
      `<div class="grp" role="group" aria-label="Shop floor"><div class="gi"><button class="ib rbig" id="vQR" title="Print one QR sticker per machine — scanning it opens the machine's live card"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/></svg><span class="rl">Machine QR</span></button></div><span class="gl">Shop floor</span></div>`,
    );
    $('#vQR').onclick = mcQrSheet;
  }
  window.addEventListener('hashchange', mcRoute);
  setTimeout(mcRoute, 300);
})();
