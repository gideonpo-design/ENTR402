/* Fairway: the Plan tab (run sheet for chosen zones, pump load, night chart, gallons by hole) and the Calendar tab
   (a night-by-night calendar of the 21:00–06:00 watering window). Loaded after app.js; uses its globals. */

/* ---------------- time helpers: course-local wall clock read straight from the ISO strings ---------------- */
const wallMin = iso => { const m = String(iso).match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)(?::(\d\d))?/);
  return Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) / 60000; };
const dayMin = ds => Date.UTC(+ds.slice(0, 4), ds.slice(5, 7) - 1, +ds.slice(8, 10)) / 60000;
const addDays = (ds, n) => new Date((dayMin(ds) + n * 1440) * 60000).toISOString().slice(0, 10);
const dow = ds => new Date(dayMin(ds) * 60000).getUTCDay();
const hm = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(m / 60 | 0).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const hms = sec => { sec = Math.round(sec); const d = ((sec % 86400) + 86400) % 86400; const h = d / 3600 | 0, mi = (d % 3600) / 60 | 0, s = d % 60;
  return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0') + (s ? ':' + String(s).padStart(2, '0') : ''); };
const dur = min => { const s = Math.round(min * 60), m = Math.floor(s / 60), r = s % 60; return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min${r ? ' ' + r + ' s' : ''}` : `${m} min${r ? ' ' + r + ' s' : ''}`; };
const hhmmToMin = t => { const [h, m] = String(t || '00:00').split(':').map(Number); return h * 60 + (m || 0); };
const dayLabel = (ds, o) => new Date(dayMin(ds) * 60000).toLocaleDateString('en-US', {timeZone: 'UTC', ...o});
const goView = v => { view = v; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v === v)); renderView(); };

/* turf type of a zone, for colour (fixed order: greens, tees, fairways, everything else) */
const TURF = [['green', 'Greens', '#257de0'], ['tee', 'Tees', '#f47230'], ['fairway', 'Fairways', '#00b894'], ['other', 'Rough & other', '#f2a600']];
const turfOf = z => ['green', 'tee', 'fairway'].includes(z?.kind) ? z.kind : 'other';

/* ================================== PLAN ================================== */
let PLAN_SEL = null, PLAN_SEL_FOR = null;   // zone ids chosen for the run sheet (per course + night)
const zoneById = id => B.zones.find(z => z.id === id);
const holesOfZone = z => (z?.holes || []).map(h => h.hole);

function runOf(id) {  // everything the superintendent needs to run one zone tonight
  const r = recOf(id), z = zoneById(id), pl = B.plan.placements.find(p => p.zone_id === id), un = B.plan.unscheduled.find(u => u.zone_id === id);
  const out = {id, z, r, action: r?.action || 'Check', pl, un, cycles: []};
  if (r?.action === 'Water' && r.cycles?.length) {
    out.cycles = r.cycles.map((m, i) => { const c = pl?.cycles[i], s = c ? wallMin(c.start) : null; return {i, min: m, start: s, end: s == null ? null : s + m}; });
    out.total = r.cycles.reduce((a, b) => a + b, 0);
  }
  return out;
}

function renderPlan() {
  const p = B.plan, u = B.usage, v = $('#v-plan');
  const key = COURSE + '|' + p.date;
  if (PLAN_SEL_FOR !== key) { PLAN_SEL = new Set(p.placements.map(x => x.zone_id).concat(p.unscheduled.map(x => x.zone_id))); PLAN_SEL_FOR = key; }
  const base = Object.fromEntries(u.baseline_rows.map(r => [r.zone_id, r]));
  const hrs = []; const w0 = new Date(p.window.start).getTime(), span = p.window.minutes * 60000;
  const pct = t => Math.max(0, Math.min(100, (new Date(t).getTime() - w0) / span * 100));
  for (let m = 0; m <= p.window.minutes; m += 60) hrs.push(`<span style="left:${m / p.window.minutes * 100}%">${fmtT(new Date(w0 + m * 60000).toISOString())}</span>`);
  const bk = p.blackouts.map(b => `<div class="bk" style="left:${pct(b.start)}%;width:${pct(b.end) - pct(b.start)}%" title="${esc(b.reason)}"></div>`).join('');
  v.innerHTML = `<div class="row"><div class="grow"><h1>Watering plan · night of ${dayLabel(p.date, {weekday: 'long', month: 'long', day: 'numeric'})}</h1>
     <div class="sub">Allowed ${fmtT(p.window.start)}–${fmtT(p.window.end)} (${p.tz}) · pump ${p.pump_gpm} GPM, ≤${B.config.max_concurrent} zones at once${B.config.pump_note ? ' · ' + esc(B.config.pump_note) : ''} · advisory: nothing is sent to the controller</div></div>
     <button id="exp">Export whole plan (CSV)</button><button class="pri" id="apr">${p.approved ? 'Re-approve' : 'Approve plan'}</button></div>
   ${p.approved ? `<div class="card" style="margin:10px 0">Approved by ${esc(p.approved.who)} ${fmtD(p.approved.at)} — ${esc(p.approved.note)}</div>` : ''}
   ${p.status === 'needs_confirmation' ? `<div class="warn" style="margin:10px 0"><b>Tee-time coverage missing</b> for ${p.missing_tee_coverage.join(', ')}. Start times are provisional until you confirm. <button class="sm" id="cov">Confirm no play / coverage complete</button></div>` : ''}
   <div class="grid3" style="margin:12px 0"><div class="card"><div class="sub">Projected gallons tonight</div><div class="big">${num(u.scheduled_gallons)}</div><div class="note">of ${num(u.course)} recommended · ${u.unknown_zones.length} unknown volumes</div></div>
     <div class="card"><div class="sub">Peak planned GPM / pump</div><div class="big">${p.peak_gpm} / ${p.pump_gpm}</div><div class="note">${p.peak_utilization_pct}% peak · ${p.utilization_pct}% of window capacity</div></div>
     <div class="card"><div class="sub">vs existing Program A</div><div class="big">${u.projected_savings != null ? num(u.projected_savings) : 'Unknown'}</div><div class="note">gallons saved · Program A ${num(u.baseline_gallons)} · logged last night ${num(u.logged_prev_night)} · metered ${num(u.metered_prev_night)}</div></div></div>
   <div class="card rs" id="rs"></div>
   <div class="card" style="margin-top:14px">${pumpChart(p)}
   <div class="gantt" style="margin-top:8px"><div class="hdr">${hrs.join('')}</div>
     ${p.placements.map(pl => `<div class="ln${PLAN_SEL.has(pl.zone_id) ? ' sel' : ''}"><b><a href="#" data-rsz="${pl.zone_id}">${pl.zone_id}</a></b><div class="tr">${bk}${pl.cycles.map((c, i) => `<div class="cy" style="left:${pct(c.start)}%;width:${pct(c.end) - pct(c.start)}%" title="${pl.zone_id} cycle ${i + 1}: ${fmtT(c.start)}–${fmtT(c.end)}"></div>`).join('')}</div></div>`).join('')}
     ${p.unscheduled.map(x => `<div class="ln"><b style="color:var(--bad)">${x.zone_id}</b><div class="tr">${bk}<span class="badge Unscheduled" style="position:absolute;left:8px;top:2px">Unscheduled — ${esc(x.constraint)}</span></div></div>`).join('')}
   </div><div class="note" style="margin:6px 0">Hatched = blocked: ${p.blackouts.map(b => `${esc(b.reason)} (${fmtT(b.start)}–${fmtT(b.end)})`).join(' · ')}. Highlighted rows are in the run sheet; click a zone to add or remove it.</div></div>
   <div class="card" style="margin-top:14px" id="gbh"></div>
   <details class="card" style="margin-top:14px"><summary><b>Existing program vs proposed, zone by zone</b></summary>
   <table style="margin-top:8px"><tr><th>Zone</th><th>Existing</th><th>Proposed</th><th>Depth existing → proposed</th><th>Gallons existing → proposed</th><th>Conflict</th></tr>
   ${B.recs.filter(r => r.action === 'Water' || base[r.zone_id]).sort((a, b) => a.action.localeCompare(b.action)).slice(0, 80).map(r => { const b = base[r.zone_id] || {}; const pl = p.placements.find(x => x.zone_id === r.zone_id); const un = p.unscheduled.find(x => x.zone_id === r.zone_id);
     const bStart = b.start ? new Date(p.date + 'T' + b.start + ':00-04:00') : null; const conflict = bStart && p.blackouts.some(x => new Date(x.start) <= bStart && bStart < new Date(x.end));
     return `<tr><td>${r.zone_id} <span class="badge ${r.action}">${r.action}</span></td><td>${b.start || '—'} · ${b.minutes ?? '—'} min</td><td>${pl ? fmtT(pl.cycles[0].start) + ' · ' + dur(r.runtime_min) + ' (' + pl.cycles.length + ' cycles)' : un ? '<span class="badge Unscheduled">Unscheduled</span>' : r.action === 'Water' ? '—' : 'Hold — 0'}</td>
     <td>${b.depth_in ?? '?'} → ${r.action === 'Water' ? r.gross_in : 0} in</td><td>${num(b.gallons)} → ${r.action === 'Water' ? num(r.gallons) : 0}</td><td>${conflict ? '<span class="badge Unscheduled">Existing start overlaps play</span>' : ''}</td></tr>`; }).join('')}</table></details>`;
  renderRunSheet(); renderGallonsByHole();
  $('#apr').onclick = async () => { await api(`/api/course/${COURSE}/approve`, {date: p.date, plan: p.placements}); toast('Plan approved for review/export — no equipment command issued'); reload('Plan approved'); };
  $('#exp').onclick = () => { const rows = [['zone', 'cycle', 'start', 'end', 'gpm']]; p.placements.forEach(pl => pl.cycles.forEach((c, i) => rows.push([pl.zone_id, i + 1, c.start, c.end, pl.gpm]))); p.unscheduled.forEach(x => rows.push([x.zone_id, 'UNSCHEDULED', x.constraint, '', ''])); dl(`fairway-plan-${p.date}.csv`, rows.map(r => r.map(x => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n')); };
  const cv = $('#cov'); if (cv) cv.onclick = async () => { await api(`/api/course/${COURSE}/coverage`, {date: p.date}); reload('Coverage confirmed'); };
  v.onclick = e => { const a = e.target.closest('[data-rsz]'); if (!a) return; e.preventDefault(); const id = a.dataset.rsz;
    PLAN_SEL.has(id) ? PLAN_SEL.delete(id) : PLAN_SEL.add(id); renderRunSheet(); a.closest('.ln')?.classList.toggle('sel', PLAN_SEL.has(id)); };
}

/* ---- the run sheet: pick zones, get exact run times ---- */
function renderRunSheet() {
  const el = $('#rs'); if (!el) return;
  const p = B.plan, byHole = {};
  for (const z of B.zones) { const hs = holesOfZone(z); (hs.length ? hs : ['—']).forEach(h => (byHole[h] ||= []).push(z)); }
  const holes = Object.keys(byHole).filter(h => h !== '—').map(Number).sort((a, b) => a - b);
  const runs = [...PLAN_SEL].map(runOf).sort((a, b) => (a.cycles[0]?.start ?? 1e12) - (b.cycles[0]?.start ?? 1e12) || a.id.localeCompare(b.id));
  const water = runs.filter(r => r.cycles.length), rest = runs.filter(r => !r.cycles.length);
  const totMin = water.reduce((s, r) => s + r.total, 0), gal = water.reduce((s, r) => s + (r.r.gallons || 0), 0);
  const starts = water.flatMap(r => r.cycles.filter(c => c.start != null)), first = starts.length ? Math.min(...starts.map(c => c.start)) : null, last = starts.length ? Math.max(...starts.map(c => c.end)) : null;
  const all = ids => ids.length && ids.every(id => PLAN_SEL.has(id));
  const quick = [['tonight', `Tonight's watering (${p.placements.length + p.unscheduled.length})`, p.placements.map(x => x.zone_id).concat(p.unscheduled.map(x => x.zone_id))],
    ['green', 'All greens', B.zones.filter(z => z.kind === 'green').map(z => z.id)], ['tee', 'All tees', B.zones.filter(z => z.kind === 'tee').map(z => z.id)],
    ['fairway', 'All fairways', B.zones.filter(z => z.kind === 'fairway').map(z => z.id)], ['every', 'Every zone', B.zones.map(z => z.id)]];
  const cyc = (r, c) => `<span class="rs-cy"><small>Cycle ${c.i + 1}${c.start != null ? ' · ' + hm(c.start) + ' → ' + hms(c.end * 60) : ''}</small><b>${dur(c.min)}</b></span>`;
  const soak = (a, b) => b.start != null && a.end != null ? `<span class="rs-soak">soak ${dur(b.start - a.end)}</span>` : '<span class="rs-soak">soak</span>';
  const card = r => { const z = r.z || {}, rr = r.r;
    return `<div class="rs-z"><div class="rs-h"><span class="sw" style="background:${TURF.find(t => t[0] === turfOf(z))[2]}"></span><b>${esc(z.name || r.id)}</b> <span class="note">${r.id}${holesOfZone(z).length ? ' · hole ' + holesOfZone(z).join(', ') : ''}</span>
        ${rr?.override ? '<span class="badge Check">overridden</span>' : ''}<span class="grow"></span><span class="rs-tot"><small>Total run time</small>${dur(r.total)}</span><button class="sm" data-unsel="${r.id}" title="Remove from the run sheet">✕</button></div>
      <div class="rs-seq">${r.cycles.map((c, i) => (i ? soak(r.cycles[i - 1], c) : '') + cyc(r, c)).join('')}${r.un ? `<span class="badge Unscheduled">No time slot tonight: ${esc(r.un.constraint)}</span>` : ''}</div>
      <div class="note">${rr.gross_in} in applied (${rr.net_in} in the soil needs ÷ ${Math.round((z.efficiency || 0.75) * 100)}% efficiency) · ${num(rr.gallons)} gal · ${rr.zone_gpm ?? z.gpm ?? '?'} GPM ·
        split into ${r.cycles.length} cycle${r.cycles.length > 1 ? 's' : ''} of at most ${dur(rr.max_cycle_min)} so it soaks in instead of running off, ${rr.soak_min} min soak minimum${rr.capped ? ' · capped at the daily maximum' : ''}</div></div>`; };
  const other = r => `<div class="rs-o"><span class="badge ${r.action}">${r.action === 'Hold' ? 'Hold' : r.action}</span> <b>${esc(r.z?.name || r.id)}</b> <span class="note">${r.id}</span> —
      ${r.action === 'Hold' ? '<b>don\'t run tonight</b> · ' + esc(r.r?.reason || '') : r.action === 'Check' ? '<b>no run time yet</b> · ' + esc((r.r?.missing || []).join('; ') || r.r?.reason || 'missing data') : esc(r.r?.reason || '')}
      <button class="sm" data-unsel="${r.id}">✕</button></div>`;
  el.innerHTML = `<div class="print-only"><img src="brand/lockup.svg" alt="Fairway"><span class="grow"></span><b>Run sheet · night of ${dayLabel(p.date, {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'})}</b> · ${esc(B.course.name)}</div>
    <div class="row"><h3 class="grow" style="margin:0">Run times · choose zones</h3><button class="sm" id="rsCsv">Export selection (CSV)</button><button class="sm" id="rsPrint">Print</button></div>
    <div class="rs-pick">${quick.map(([k, l, ids]) => `<button class="sm ${all(ids) ? 'on' : ''}" data-q="${k}">${l}</button>`).join('')}<button class="sm" data-q="none">Clear</button></div>
    <div class="rs-pick"><span class="note">Holes:</span>${holes.map(h => `<button class="sm hb ${all(byHole[h].map(z => z.id)) ? 'on' : ''}" data-hole="${h}">${h}</button>`).join('')}
      <select id="rsAdd"><option value="">+ Add one zone…</option>${B.zones.filter(z => !PLAN_SEL.has(z.id)).map(z => `<option value="${z.id}">${esc(z.id)} · ${esc(z.name)} (${recOf(z.id)?.action || '?'})</option>`).join('')}</select></div>
    ${runs.length ? `<div class="rs-sum"><div><small>Zones</small><b>${runs.length}</b>${rest.length ? `<span class="note">${water.length} to run · ${rest.length} not tonight</span>` : ''}</div>
      <div><small>Watering time, all cycles</small><b>${dur(totMin)}</b></div><div><small>Gallons</small><b>${num(gal)}</b></div>
      <div><small>First start → last finish</small><b>${first != null ? hm(first) + ' → ' + hms(last * 60) : '—'}</b></div></div>
      ${water.map(card).join('')}${rest.length ? `<div class="rs-rest">${rest.map(other).join('')}</div>` : ''}
      <p class="note">Times are to the second as calculated. A controller that only takes whole minutes rounds each cycle to the nearest minute; the plan reserves that rounded slot on the pump. Starts come from tonight's plan (pump limit, play and wind blackouts).</p>`
    : '<p class="note" style="margin:14px 0">Choose a group, a hole, or add a zone to see exactly how long to run it tonight.</p>'}`;
  const set = ids => { ids.forEach(id => PLAN_SEL.add(id)); };
  el.onclick = e => { const q = e.target.closest('[data-q]'), h = e.target.closest('[data-hole]'), x = e.target.closest('[data-unsel]');
    if (q) { const k = q.dataset.q; if (k === 'none') PLAN_SEL.clear(); else { const ids = quick.find(a => a[0] === k)[2]; if (all(ids)) ids.forEach(id => PLAN_SEL.delete(id)); else set(ids); } }
    else if (h) { const ids = byHole[h.dataset.hole].map(z => z.id); if (all(ids)) ids.forEach(id => PLAN_SEL.delete(id)); else set(ids); }
    else if (x) PLAN_SEL.delete(x.dataset.unsel); else return;
    refreshPlanSel(); };
  $('#rsAdd').onchange = e => { if (e.target.value) { PLAN_SEL.add(e.target.value); refreshPlanSel(); } };
  $('#rsPrint').onclick = () => { document.body.classList.add('print-rs'); window.print(); setTimeout(() => document.body.classList.remove('print-rs'), 500); };
  $('#rsCsv').onclick = () => { const rows = [['zone', 'name', 'action', 'cycle', 'start', 'end', 'run_time_mm:ss', 'run_seconds', 'gross_in', 'gallons_zone']];
    for (const r of runs) { if (!r.cycles.length) rows.push([r.id, r.z?.name, r.action, '', '', '', '', '', '', '']);
      r.cycles.forEach(c => rows.push([r.id, r.z?.name, r.action, c.i + 1, c.start != null ? hm(c.start) : '', c.end != null ? hms(c.end * 60) : '', `${Math.floor(c.min)}:${String(Math.round(c.min * 60) % 60).padStart(2, '0')}`, Math.round(c.min * 60), r.r.gross_in, r.r.gallons])); }
    dl(`fairway-runtimes-${B.plan.date}.csv`, rows.map(r => r.map(x => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n')); };
}
function refreshPlanSel() { renderRunSheet(); $$('#v-plan .gantt .ln').forEach(l => { const a = l.querySelector('[data-rsz]'); if (a) l.classList.toggle('sel', PLAN_SEL.has(a.dataset.rsz)); }); }
function openRunSheet(ids) { if (B.plan) { const key = COURSE + '|' + B.plan.date; if (PLAN_SEL_FOR !== key) { PLAN_SEL_FOR = key; } PLAN_SEL = new Set(ids); } goView('plan'); setTimeout(() => $('#rs')?.scrollIntoView({behavior: 'smooth', block: 'start'}), 50); }

/* ---- gallons by hole: horizontal stacked bars by turf type, existing program as a tick ---- */
function renderGallonsByHole() {
  const el = $('#gbh'); if (!el) return;
  const u = B.usage, rows = {}, row = h => rows[h] ||= {h, t: {green: 0, tee: 0, fairway: 0, other: 0}, total: 0, base: 0, zones: []};
  for (const [zid, g] of Object.entries(u.by_zone)) { const z = zoneById(zid), hs = z?.holes?.length ? z.holes : [{hole: 'none', share: 1}];
    for (const {hole, share} of hs) { const r = row(hole); r.t[turfOf(z)] += g * share; r.total += g * share; r.zones.push(zid); } }
  for (const b of u.baseline_rows) { const z = zoneById(b.zone_id), hs = z?.holes?.length ? z.holes : [{hole: 'none', share: 1}]; for (const {hole, share} of hs) row(hole).base += (b.gallons || 0) * share; }
  for (let h = 1; h <= 18; h++) row(h);
  const list = Object.values(rows).sort((a, b) => (a.h === 'none') - (b.h === 'none') || a.h - b.h);
  const max = Math.max(1, ...list.map(r => Math.max(r.total, r.base)));
  const W = 900, L = 70, R = 110, RH = 26, BH = 14, top = 8, H = top + list.length * RH + 30, X = v => L + v / max * (W - L - R);
  const ticks = []; const step = Math.pow(10, Math.floor(Math.log10(max / 4))) * ([1, 2, 5].find(m => max / 4 / Math.pow(10, Math.floor(Math.log10(max / 4))) <= m) || 10);
  for (let t = 0; t <= max; t += step) ticks.push(t);
  const bars = list.map((r, i) => { const y = top + i * RH; let x = L, segs = '';
    for (const [k, , col] of TURF) { const w = X(r.t[k]) - L; if (w <= 0) continue; segs += `<rect x="${x}" y="${y + (RH - BH) / 2}" width="${Math.max(1, w - 2)}" height="${BH}" rx="3" fill="${col}"/>`; x += w; }
    const lab = r.h === 'none' ? 'Practice' : 'Hole ' + r.h;
    return `<g class="gbh-row" data-i="${i}"><rect x="0" y="${y}" width="${W}" height="${RH}" fill="transparent"/>
      <text x="${L - 8}" y="${y + RH / 2 + 4}" text-anchor="end" font-size="12" fill="#14201a">${lab}</text>${segs}
      ${r.base ? `<line x1="${X(r.base)}" x2="${X(r.base)}" y1="${y + 3}" y2="${y + RH - 3}" stroke="#14201a" stroke-width="2"/>` : ''}
      <text x="${Math.max(X(r.total), X(r.base)) + 8}" y="${y + RH / 2 + 4}" font-size="12" fill="${r.total ? '#14201a' : '#5b6b62'}">${r.total ? num(r.total) : 'none · holding'}</text></g>`; }).join('');
  const sum = list.reduce((s, r) => s + r.total, 0), bsum = list.reduce((s, r) => s + r.base, 0);
  el.innerHTML = `<div class="row"><h3 class="grow" style="margin:0">Gallons by hole tonight</h3><span class="note">${num(sum)} gal proposed vs ${num(bsum)} on Program A · click a hole to put its zones in the run sheet</span></div>
    <div class="gbh-leg">${TURF.map(([, l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}<span><i class="tick"></i>Existing Program A</span></div>
    <div class="cwrap" style="max-width:980px"><svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" id="gbhSvg">
      ${ticks.map(t => `<line x1="${X(t)}" x2="${X(t)}" y1="${top}" y2="${H - 24}" stroke="#eef1ee"/><text x="${X(t)}" y="${H - 8}" font-size="11" fill="#5b6b62" text-anchor="middle">${num(t)}</text>`).join('')}
      ${bars}<text x="${W - R + 8}" y="${H - 8}" font-size="11" fill="#5b6b62">gallons</text></svg><div class="ctip gtip" hidden></div></div>
    <p class="note">A zone shared by two holes is split by its area share, so nothing is counted twice. Program A = the controller's existing nightly program for the same zones.</p>
    <details><summary class="note">Table</summary><table><tr><th>Hole</th>${TURF.map(t => `<th>${t[1]}</th>`).join('')}<th>Total</th><th>Program A</th><th>Difference</th></tr>
      ${list.map(r => `<tr><td>${r.h === 'none' ? 'Practice' : r.h}</td>${TURF.map(t => `<td>${num(r.t[t[0]])}</td>`).join('')}<td><b>${num(r.total)}</b></td><td>${num(r.base)}</td><td>${num(r.total - r.base)}</td></tr>`).join('')}</table></details>`;
  const svg = $('#gbhSvg'), tip = el.querySelector(".gtip");
  svg.onmousemove = e => { const g = e.target.closest('.gbh-row'); if (!g) { tip.hidden = true; return; } const r = list[g.dataset.i];
    tip.innerHTML = `<b>${r.h === 'none' ? 'Practice' : 'Hole ' + r.h}</b>${TURF.filter(t => r.t[t[0]]).map(([k, l, c]) => `<div><i style="background:${c}"></i>${l}: ${num(r.t[k])} gal</div>`).join('') || '<div>Nothing to water tonight</div>'}
      <div style="border-top:1px solid #e6ebe7;margin-top:4px;padding-top:4px">Total ${num(r.total)} · Program A ${num(r.base)}</div><div class="note">${r.total - r.base <= 0 ? num(r.base - r.total) + ' gal saved' : num(r.total - r.base) + ' gal more'}</div>`;
    tip.hidden = false; const bx = el.querySelector('.cwrap').getBoundingClientRect(); tip.style.left = Math.min(e.clientX - bx.left + 14, bx.width - 200) + 'px'; tip.style.top = (e.clientY - bx.top + 10) + 'px'; };
  svg.onmouseleave = () => { tip.hidden = true; };
  svg.onclick = e => { const g = e.target.closest('.gbh-row'); if (!g) return; const r = list[g.dataset.i];
    const ids = B.zones.filter(z => r.h === 'none' ? !z.holes?.length : holesOfZone(z).includes(r.h)).map(z => z.id); PLAN_SEL = new Set(ids); refreshPlanSel();
    $('#rs').scrollIntoView({behavior: 'smooth', block: 'start'}); };
}

/* ================================== CALENDAR ================================== */
const CAL = {mode: 'week', anchor: null, course: null, show: {plan: true, log: true, prog: false, block: true}};
const CAL_H0 = 20, CAL_HOURS = 11;  // the grid runs 20:00 → 07:00 next morning; the watering window is shaded white
const CAL_SRC = {plan: ['Proposed plan', '#257de0'], log: ['Controller log (actual)', '#6a4ce2'], prog: ['Existing Program A', '#f47230'], block: ['Blocked: play, mowing, wind', '#9aa39d']};

function nightEvents(n) {  // everything on the night that starts on date n
  const ev = [], t0 = dayMin(n) + CAL_H0 * 60;
  if (CAL.show.log) for (const e of B.events) if (e.type === 'irrigation' && e.date === n && e.start)
    ev.push({src: 'log', zone: e.zone_id, s: wallMin(e.start) - t0, e: wallMin(e.end || e.start) - t0, min: e.minutes, info: e});
  if (CAL.show.plan && n === B.plan.date) for (const pl of B.plan.placements) pl.cycles.forEach((c, i) => {
    const r = recOf(pl.zone_id), s = wallMin(c.start) - t0; ev.push({src: 'plan', zone: pl.zone_id, s, e: s + (r?.cycles?.[i] ?? (wallMin(c.end) - wallMin(c.start))), cyc: i, n: pl.cycles.length, min: r?.cycles?.[i]}); });
  if (CAL.show.prog && n >= B.date) for (const s of B.schedules) { if (s.recurrence !== 'daily' && s.date !== n) continue;
    let m = hhmmToMin(s.start); if (m < 12 * 60) m += 1440; ev.push({src: 'prog', zone: s.zone_id, s: m - CAL_H0 * 60, e: m - CAL_H0 * 60 + (s.minutes || 0), min: s.minutes, info: s}); }
  const blocks = CAL.show.block ? B.plan.blackouts.map(b => ({s: wallMin(b.start) - t0, e: wallMin(b.end) - t0, reason: b.reason})).filter(b => b.e > 0 && b.s < CAL_HOURS * 60) : [];
  if (CAL.mode !== 'day') {  // a week of 70-zone nights is unreadable zone by zone: group each night's runs by hole
    const cur = {}, out = [];  // runs on the same hole within 20 min of each other become one block
    for (const x of ev.slice().sort((a, b) => a.s - b.s)) { const h = zoneById(x.zone)?.holes?.[0]?.hole ?? 'P', k = x.src + '|' + h;
      let o = cur[k]; if (!o || x.s > o.e + 20) { o = cur[k] = {src: x.src, hole: h, s: x.s, e: x.e, items: []}; out.push(o); }
      o.e = Math.max(o.e, x.e); o.items.push(x); }
    ev.length = 0; ev.push(...out);
  }
  // lanes, the way a calendar packs overlapping events side by side
  ev.sort((a, b) => a.s - b.s || b.e - a.e);
  let cluster = [], end = -1e9; const lanesEnd = [], de = x => Math.max(x.e, x.s + (CAL.minMin || 0));  // shown length: at least one readable line
  const flush = () => { const k = Math.max(1, ...cluster.map(x => x.lane + 1)); cluster.forEach(x => x.of = k); cluster = []; lanesEnd.length = 0; };
  for (const x of ev) { if (x.s >= end && cluster.length) flush();
    let l = lanesEnd.findIndex(t => t <= x.s); if (l < 0) { l = lanesEnd.length; lanesEnd.push(0); } lanesEnd[l] = de(x); x.lane = l; cluster.push(x); end = Math.max(end, de(x)); }
  if (cluster.length) flush();
  return {ev, blocks};
}
function nightWeather(n) {
  const o = B.weather.find(w => w.date === n && w.kind === 'observed'), f = B.weather.find(w => w.date === n && w.kind === 'forecast');
  if (o) return `<span title="Observed on site (simulated station)">${o.rain_in > 0 ? '🌧 ' + o.rain_in + '″' : '☀'} · ET₀ ${o.et0}″</span>`;
  if (f) return `<span title="Forecast: rain timing only, never credited to stored water">${f.rain_in > 0 ? '🌦 ' + f.rain_in + '″ ' + Math.round(f.prob * 100) + '%' : '☀ fcst'}</span>`;
  return '';
}
function renderCal() {
  if (CAL.course !== COURSE) { CAL.anchor = B.date; CAL.course = COURSE; }
  const a = CAL.anchor, mode = CAL.mode;
  const first = mode === 'day' ? a : mode === 'week' ? addDays(a, -dow(a)) : null;
  const nights = mode === 'day' ? [a] : mode === 'week' ? [...Array(7)].map((_, i) => addDays(first, i)) : [];
  const title = mode === 'month' ? dayLabel(a, {month: 'long', year: 'numeric'})
    : mode === 'day' ? `Night of ${dayLabel(a, {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'})}`
    : `${dayLabel(nights[0], {month: 'short', day: 'numeric'})} – ${nights[0].slice(5, 7) === nights[6].slice(5, 7) ? +nights[6].slice(8) : dayLabel(nights[6], {month: 'short', day: 'numeric'})}, ${nights[6].slice(0, 4)}`;
  const ws = hhmmToMin(B.config.allowed_start || '21:00') - CAL_H0 * 60, we = hhmmToMin(B.config.allowed_end || '06:00') + 1440 - CAL_H0 * 60;
  const PX = mode === 'day' ? 110 : 48, H = CAL_HOURS * PX, y = m => m / 60 * PX; CAL.minMin = (mode === 'day' ? 17 : 15) / PX * 60;
  const gutter = [...Array(CAL_HOURS + 1)].map((_, i) => `<span style="top:${i * PX}px">${hm((CAL_H0 + i) * 60)}</span>`).join('');
  const nowM = wallMin(B.now);
  const col = n => { const {ev, blocks} = nightEvents(n), t0 = dayMin(n) + CAL_H0 * 60, z = zid => zoneById(zid);
    return `<div class="gc-col" style="height:${H}px;background-size:100% ${PX}px">
      <div class="gc-off" style="top:0;height:${y(ws)}px"></div><div class="gc-off" style="top:${y(we)}px;bottom:0"></div>
      ${blocks.map(b => `<div class="gc-bk" style="top:${y(Math.max(0, b.s))}px;height:${y(Math.min(CAL_HOURS * 60, b.e) - Math.max(0, b.s))}px" data-bk="${esc(b.reason)}" title="${esc(b.reason)}"><span>${esc(b.reason.split(':')[0])}</span></div>`).join('')}
      ${ev.map((x, i) => { const h = Math.max(y(x.e - x.s), mode === 'day' ? 17 : 15), w = 100 / x.of, small = h < 30;
        return `<div class="gc-ev s-${x.src}" style="top:${y(x.s)}px;height:${h - 1}px;left:calc(${x.lane * w}% + 1px);width:calc(${w}% - 3px)" data-n="${n}" data-i="${i}" title="${x.items ? (x.hole === 'P' ? 'Practice' : 'Hole ' + x.hole) + ' · ' + x.items.length + ' run(s) ' + hm(x.s + CAL_H0 * 60) + '–' + hm(x.e + CAL_H0 * 60) : esc(x.zone) + ' ' + hm(x.s + CAL_H0 * 60) + '–' + hms((x.e + CAL_H0 * 60) * 60)} · click for details">
          ${x.items ? `<b>${x.hole === 'P' ? (x.of > 3 ? 'P' : 'Practice') : (x.of > 3 ? x.hole : 'Hole ' + x.hole)}</b>${small || x.of > 3 ? '' : `<span>${x.items.length} run${x.items.length > 1 ? 's' : ''} · ${hm(x.s + CAL_H0 * 60)}–${hm(x.e + CAL_H0 * 60)}</span>`}` : `<b>${esc(x.zone)}</b> ${esc(z(x.zone)?.name || '')}`}${x.items || small ? '' : `<span>${hm(x.s + CAL_H0 * 60)}–${hms((x.e + CAL_H0 * 60) * 60)}${x.min ? ' · ' + dur(x.min) : ''}${x.src === 'plan' && x.n > 1 ? ` · cycle ${x.cyc + 1}/${x.n}` : ''}</span>`}</div>`; }).join('')}
      ${nowM > t0 && nowM < t0 + CAL_HOURS * 60 ? `<div class="gc-now" style="top:${y(nowM - t0)}px"></div>` : ''}</div>`; };
  const head = n => { const isPlan = n === B.plan.date; return `<div class="gc-dh ${isPlan ? 'tonight' : ''}" data-day="${n}"><small>${dayLabel(n, {weekday: 'short'}).toUpperCase()}</small><b>${+n.slice(8)}</b>
      <div class="gc-wx">${isPlan ? '<em>Tonight</em> ' : ''}${nightWeather(n)}</div></div>`; };
  // month grid: one cell per night with summaries
  const month = () => { const m0 = a.slice(0, 8) + '01', start = addDays(m0, -dow(m0)), cells = [];
    for (let i = 0; i < 42; i++) { const n = addDays(start, i); if (i >= 35 && n.slice(5, 7) !== a.slice(5, 7)) break;
      const irr = B.events.filter(e => e.type === 'irrigation' && e.date === n), wx = nightWeather(n);
      const chips = [];
      if (CAL.show.log && irr.length) chips.push(`<div class="gc-chip s-log">${irr.length} runs logged · ${num(irr.reduce((s, e) => s + (e.gpm || 0) * (e.minutes || 0), 0))} gal</div>`);
      if (CAL.show.plan && n === B.plan.date) chips.push(`<div class="gc-chip s-plan">Plan: ${B.plan.placements.length} zones · ${num(B.usage.scheduled_gallons)} gal</div>`);
      if (CAL.show.prog && n >= B.date) chips.push(`<div class="gc-chip s-prog">Program A · ${num(B.usage.baseline_gallons)} gal</div>`);
      B.overrides.filter(o => o.date === n).length && chips.push(`<div class="gc-chip">${B.overrides.filter(o => o.date === n).length} override(s)</div>`);
      cells.push(`<div class="gc-mc ${n.slice(5, 7) !== a.slice(5, 7) ? 'out' : ''} ${n === B.plan.date ? 'tonight' : ''}" data-day="${n}"><div class="gc-mh"><b>${+n.slice(8)}</b>${wx}</div>${chips.join('')}</div>`); }
    return `<div class="gc-month">${['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map(d => `<div class="gc-mw">${d}</div>`).join('')}${cells.join('')}</div>`; };
  // mini month in the side panel
  const mini = () => { const m0 = a.slice(0, 8) + '01', start = addDays(m0, -dow(m0)); let h = '';
    for (let i = 0; i < 42; i++) { const n = addDays(start, i); if (i >= 35 && n.slice(5, 7) !== a.slice(5, 7)) break;
      const has = n === B.plan.date || B.events.some(e => e.type === 'irrigation' && e.date === n);
      h += `<button class="${n.slice(5, 7) !== a.slice(5, 7) ? 'out' : ''} ${n === B.plan.date ? 'tonight' : ''} ${nights.includes(n) ? 'inview' : ''}" data-day="${n}">${+n.slice(8)}${has ? '<i></i>' : ''}</button>`; }
    return `<div class="gc-mini"><div class="row"><b class="grow">${dayLabel(a, {month: 'long', year: 'numeric'})}</b><button class="sm" data-mm="-1">‹</button><button class="sm" data-mm="1">›</button></div>
      <div class="gc-mini-g">${'SMTWTFS'.split('').map(d => `<span>${d}</span>`).join('')}${h}</div></div>`; };
  $('#v-cal').innerHTML = `<div class="gc">
    <aside class="gc-side">${mini()}
      <div class="gc-cals"><h4>Show</h4>${Object.entries(CAL_SRC).map(([k, [l, c]]) => `<label><input type="checkbox" data-src="${k}" ${CAL.show[k] ? 'checked' : ''} style="accent-color:${c}"> ${l}</label>`).join('')}</div>
      <div class="gc-cals"><h4>Watering window</h4><p class="note">${esc(B.config.allowed_start || '21:00')}–${esc(B.config.allowed_end || '06:00')}: white on the grid; grey hours are outside it. Each column is one night, from the evening of its date into the next morning.</p>
      <p class="note">Logged runs are controller logs (simulated). Forecast rain shows timing only; it is never credited to stored water.</p></div></aside>
    <div class="gc-main"><div class="gc-bar"><button id="gcToday">Tonight</button><button class="ic" data-nav="-1" title="Previous">‹</button><button class="ic" data-nav="1" title="Next">›</button><h2>${title}</h2><span class="grow"></span>
      <div class="seg">${['day', 'week', 'month'].map(m => `<button class="${mode === m ? 'on' : ''}" data-m="${m}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div></div>
      ${mode === 'month' ? month() : `<div class="gc-grid" style="grid-template-columns:56px repeat(${nights.length},minmax(0,1fr))"><div></div>${nights.map(head).join('')}
        <div class="gc-gut" style="height:${H}px">${gutter}</div>${nights.map(col).join('')}</div>`}
      <div class="gc-pop" hidden></div></div></div>`;
  const v = $('#v-cal'), pop = v.querySelector('.gc-pop');
  v.onclick = e => {
    const t = e.target, m = t.closest('[data-m]'), nav = t.closest('[data-nav]'), mm = t.closest('[data-mm]'), d = t.closest('[data-day]'), evd = t.closest('.gc-ev');
    if (t.closest('.gc-pop')) { const cd = t.closest('[data-cday]'); if (cd) { CAL.anchor = cd.dataset.cday; CAL.mode = 'day'; return renderCal(); }
      const go = t.closest('[data-go]'); const [k, id] = go ? go.dataset.go.split(':') : [];
      if (go) { if (k === 'rs') openRunSheet(id.split(',')); else if (k === 'map') { goMap(); select('zone', id); } } return; }
    pop.hidden = true;
    if (m) { CAL.mode = m.dataset.m; return renderCal(); }
    if (t.id === 'gcToday') { CAL.anchor = B.date; return renderCal(); }
    if (nav) { const k = +nav.dataset.nav; CAL.anchor = mode === 'month' ? addDays(a.slice(0, 8) + '15', k * 30).slice(0, 8) + '01' : addDays(a, k * (mode === 'week' ? 7 : 1)); return renderCal(); }
    if (mm) { CAL.anchor = addDays(a.slice(0, 8) + '15', +mm.dataset.mm * 30).slice(0, 8) + '01'; return renderCal(); }
    if (evd && nightEvents(evd.dataset.n).ev[+evd.dataset.i].items) { const x = nightEvents(evd.dataset.n).ev[+evd.dataset.i], c = CAL_SRC[x.src], ids = [...new Set(x.items.map(i => i.zone))];
      pop.innerHTML = `<div class="row"><i class="sw" style="background:${c[1]}"></i><b class="grow">${x.hole === 'P' ? 'Practice area' : 'Hole ' + x.hole} · ${ids.length} zone${ids.length > 1 ? 's' : ''}</b><button class="sm" onclick="this.closest('.gc-pop').hidden=true">✕</button></div>
        <div>${dayLabel(evd.dataset.n, {weekday: 'long', month: 'short', day: 'numeric'})} · <b>${hm(x.s + CAL_H0 * 60)} – ${hms((x.e + CAL_H0 * 60) * 60)}</b> <span class="note">${c[0]}</span></div>
        <table style="margin:6px 0">${x.items.sort((a, b) => a.s - b.s).map(i => `<tr><td><b>${esc(i.zone)}</b> <span class="note">${esc(zoneById(i.zone)?.name || '')}${i.n > 1 ? ' · cycle ' + (i.cyc + 1) + '/' + i.n : ''}</span></td><td>${hm(i.s + CAL_H0 * 60)}</td><td><b>${i.min ? dur(i.min) : ''}</b></td></tr>`).join('')}</table>
        <div class="row" style="gap:6px">${x.src === 'plan' ? `<button class="sm pri" data-go="rs:${ids.join(',')}">Run sheet for these zones</button>` : ''}<button class="sm" data-cday="${evd.dataset.n}">Open the night</button></div>`;
      const box = v.querySelector('.gc-main').getBoundingClientRect(), r2 = evd.getBoundingClientRect();
      pop.style.left = Math.max(4, Math.min(r2.right - box.left + 8, box.width - 330)) + 'px'; pop.style.top = Math.max(0, Math.min(r2.top - box.top, box.height - 340)) + 'px'; pop.hidden = false; return; }
    if (evd) { const {ev} = nightEvents(evd.dataset.n), x = ev[+evd.dataset.i], z = zoneById(x.zone), r = recOf(x.zone), c = CAL_SRC[x.src];
      const s = hm(x.s + CAL_H0 * 60), en = hms((x.e + CAL_H0 * 60) * 60);
      pop.innerHTML = `<div class="row"><i class="sw" style="background:${c[1]}"></i><b class="grow">${esc(z?.name || x.zone)} <span class="note">${esc(x.zone)}</span></b><button class="sm" onclick="this.closest('.gc-pop').hidden=true">✕</button></div>
        <div>${dayLabel(evd.dataset.n, {weekday: 'long', month: 'short', day: 'numeric'})} · <b>${s} – ${en}</b></div>
        <div class="note">${c[0]}${x.src === 'plan' ? ` · cycle ${x.cyc + 1} of ${x.n}` : ''}</div>
        ${x.min ? `<div style="margin:6px 0">Run <b>${dur(x.min)}</b>${x.src === 'plan' && r ? ` · whole zone tonight: <b>${dur(r.runtime_min)}</b> in ${r.cycles.length} cycle${r.cycles.length > 1 ? 's' : ''}, ${num(r.gallons)} gal` : ''}${x.src === 'log' ? ` · ${x.info.gross_in} in · ${x.info.gpm} GPM` : ''}</div>` : ''}
        ${x.src === 'prog' ? `<div class="note">${esc(x.info.program)} · ${x.info.minutes} min ${esc(x.info.recurrence)} at ${esc(x.info.start)}</div>` : ''}
        <div class="row" style="gap:6px;margin-top:6px">${x.src === 'plan' || n_isPlan(evd.dataset.n) ? `<button class="sm pri" data-go="rs:${x.zone}">Run sheet</button>` : ''}<button class="sm" data-go="map:${x.zone}">Show on map</button></div>`;
      const box = v.querySelector('.gc-main').getBoundingClientRect(), r2 = evd.getBoundingClientRect();
      pop.style.left = Math.min(r2.right - box.left + 8, box.width - 330) + 'px'; pop.style.top = Math.max(0, r2.top - box.top) + 'px'; pop.hidden = false; return; }
    if (d) { CAL.anchor = d.dataset.day; if (mode !== 'day' && !t.closest('.gc-mini')) CAL.mode = 'day'; return renderCal(); }
  };
  v.onchange = e => { const s = e.target.closest('[data-src]'); if (s) { CAL.show[s.dataset.src] = s.checked; renderCal(); } };
}
const n_isPlan = n => n === B.plan.date;
