/*
 * OPEN ALARMS ON OPENING (Digital Loop)
 *
 * The Fault alarm list is worked out from the readings (evalAlerts, 02-model.js),
 * so on opening it used to start from what the simulator made up for readings
 * whose plant value had not arrived yet, and then jump when the first real
 * values came (98 → 144). Two fixes:
 *
 *  · A reading linked to the plant, in the publish view, that has not brought
 *    its first value yet is WAITING: its limit, signal-fault and rule alarms are
 *    neither raised nor cleared from simulated values. They stay as they are
 *    until the plant answers.
 *  · The alarms still open in the database (alarm_event, written by
 *    sandman/alarm-history.mjs) are put back at once — same time raised, same
 *    acknowledgement — via window.dlRestoreAlarms. When the reading's first real
 *    value arrives, the normal check takes over: still in alarm → it simply
 *    continues; not in alarm any more → it is dropped quietly (the record is
 *    closed by alarm-history.mjs), not shown as "back to normal".
 */
{
  const KINDS = /^(lim|bad|rule):/;
  const waiting = id => {
    if (typeof PRESENT === 'undefined' || !PRESENT || !id) return false;
    const t = REG[id];
    return !!(t && t.link && t.link.src) && !(VAL[id] && VAL[id].live);
  };
  const isLive = id => !!(id && VAL[id] && VAL[id].live);
  const prev = evalAlerts;
  evalAlerts = function () {
    const before = {};
    for (const k in ALERTS) if (KINDS.test(k) && waiting(ALERTS[k].tagId)) before[k] = Object.assign({}, ALERTS[k]);
    const v0 = ALV,
      s0 = alarmSig();
    const r = prev.apply(this, arguments);
    // nothing raised, changed or cleared from a simulated value of a reading still waiting for the plant
    for (const k in ALERTS) if (KINDS.test(k) && waiting(ALERTS[k].tagId) && !(k in before)) delete ALERTS[k];
    for (const k in before) ALERTS[k] = before[k];
    // a restored alarm, once its reading is live: confirmed (keep) or not (drop quietly)
    for (const k in ALERTS) {
      const a = ALERTS[k];
      if (!a.restored || !isLive(a.tagId)) continue;
      if (a.active) delete a.restored;
      else delete ALERTS[k];
      ALV++;
    }
    /* The alarms of waiting readings are cleared and put back above on every tick; that bumped ALV ~36 times a second
       with nothing changed, and everything keyed on ALV (alarm list, badges, panels) redrew every second. */
    if (ALV !== v0 && alarmSig() === s0) ALV = v0;
    return r;
  };
  function alarmSig() {
    let s = '';
    for (const k of Object.keys(ALERTS).sort()) {
      const a = ALERTS[k];
      s += k + '|' + a.sev + (a.active ? 'a' : '') + (a.acked ? 'k' : '') + (a.restored ? 'r' : '') + '|' + (a.msg || '') + '¦';
    }
    return s;
  }
  /* rows: GET /alarms?active=1 → [{ tag, equipment, severity, message, value, raisedAt, ackedAt }] */
  window.dlRestoreAlarms = function (rows) {
    if (typeof DOC === 'undefined' || !DOC || !Array.isArray(rows)) return 0;
    let n = 0;
    rows.forEach(row => {
      const id = row && row.tag;
      if (!id || !REG[id]) return;
      const key = (/signal fault/i.test(row.message || '') ? 'bad:' : 'lim:') + id;
      if (ALERTS[key]) return;
      const own = typeof tagOwner === 'function' ? tagOwner(id) : null,
        sev = Math.min(3, Math.max(1, +row.severity || 1)),
        t = new Date(row.raisedAt);
      ALERTS[key] = {
        key, sev, t: isNaN(t) ? new Date() : t, acked: !!row.ackedAt, active: true, restored: true,
        tagId: id, blk: own && own.b ? own.b.id : undefined, str: own && own.s ? own.s.id : undefined,
        where: row.equipment || (own && (own.b || own.s) ? (own.b || own.s).name : id),
        msg: row.message || REG[id].desc || id, val: typeof row.value === 'number' ? row.value : null,
      };
      n++;
    });
    if (n) ALV++;
    return n;
  };
}
