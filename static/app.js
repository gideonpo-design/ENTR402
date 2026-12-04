/* Fairway front end — plain JS + Leaflet. Advisory only. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const api = async (p, body) => { const r = await fetch(p, body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {}); const j = await r.json(); if (!r.ok) throw new Error(j.error||r.status); return j; };
const toast = m => { const t = document.createElement('div'); t.className='toast'; t.textContent=m; document.body.appendChild(t); setTimeout(()=>t.remove(), 2600); };
const COL = {Water:'#1f6fd6', Hold:'#2f8a52', Check:'#c27a06', none:'#8a968e'};
const fmtT = iso => iso ? new Date(iso).toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/Detroit'}) : '—';
const fmtD = iso => new Date(iso).toLocaleString('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'America/Detroit'});
const num = (v,d=0) => v==null ? 'Unknown' : Number(v).toLocaleString('en-US',{maximumFractionDigits:d,minimumFractionDigits:d});

let B = null, COURSE = null, DATE = null, map, L_ = {}, sel = {type:null,id:null}, editMode=false, addKind=null, view='map', traceLayer=null;
const recOf = z => B?.recs.find(r => r.zone_id === z);
const assetById = id => B?.assets.find(a => a.id === id);

/* ---------------- search ---------------- */
async function search(inp, box) {
  const q = inp.value.trim(); const rs = await api('/api/courses?q=' + encodeURIComponent(q));
  box.hidden = false;
  box.innerHTML = rs.map(r => `<div data-id="${r.id}"><b>${esc(r.name)}</b> ${r.flagship?'<span class="badge b-live">Flagship · full demo</span>':''}<small>${esc(r.city)} · ${esc(r.aliases)}</small></div>`).join('')
    + `<div data-new="1"><b>+ Set up a new property</b><small>Not listed? Add it, then add zones & assets</small></div>`;
  box.onclick = e => { const d = e.target.closest('div[data-id],div[data-new]'); if (!d) return; box.hidden = true; inp.value='';
    if (d.dataset.new) return newProperty(q); openCourse(d.dataset.id); };
}
for (const [i,b] of [['#q','#res'],['#q2','#res2']]) { $(i).addEventListener('input', () => search($(i), $(b))); $(i).addEventListener('focus', () => search($(i), $(b))); }
document.addEventListener('click', e => { if (!e.target.closest('.search')) $$('.results').forEach(r => r.hidden = true); });
$('#demo').onclick = () => openCourse('um');
async function newProperty(q) {
  const name = prompt('Course name', q || ''); if (!name) return;
  const city = prompt('City, State', '') || '';
  const ll = (prompt('Course centre "lat, lng" (from the map or scorecard)', '42.28, -83.74') || '').split(',').map(Number);
  if (ll.length < 2 || ll.some(isNaN)) return toast('Need a valid lat, lng');
  const r = await api('/api/courses', {name, city, lat: ll[0], lng: ll[1]}); openCourse(r.id);
}

/* ---------------- load ---------------- */
async function openCourse(id, cause) {
  COURSE = id; $('#splash').hidden = true;
  B = await api(`/api/course/${id}/bundle` + (DATE ? `?date=${DATE}` : '') + (cause ? (DATE?'&':'?') + 'cause=' + encodeURIComponent(cause) : ''));
  DATE = B.date;
  const sc = B.config.scenario;
  $('#scenBadge').innerHTML = sc ? `<span class="badge b-sim" title="${esc(sc.label)}">Demo scenario · ${B.date}</span>` : `<span class="badge b-live">${B.date}</span>`;
  $('#scen').textContent = sc ? sc.label + ' · scenario clock ' + fmtD(B.now) : 'Property setup — add zones and assets from the map';
  $('#scen').hidden = false;
  try { localStorage.setItem('fw-course', id); } catch(e) {}
  drawMap(); renderSide(); renderView(); if (sel.type) select(sel.type, sel.id, true);
}
async function reload(cause) { await openCourse(COURSE, cause); }

/* ---------------- map ---------------- */
function initMap() {
  map = L.map('map', {zoomControl:true, maxZoom:22, zoomSnap:.5, preferCanvas:true});
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {maxZoom:22, maxNativeZoom:19,
    attribution:'Imagery © Esri, Maxar, Earthstar Geographics, USDA FSA, USGS, GIS User Community'});
  let errs = 0; sat.on('tileerror', () => { if (++errs === 6) { toast('Imagery unavailable — schematic mode'); $('#map').style.background = '#dfe8df'; } });
  sat.addTo(map); L_.sat = sat;
  map.on('zoomend moveend', declutter);
  map.on('click', onMapClick);
}
const LAYERS = [['holes','Holes & greens',1],['zones','Zones (by action)',1],['heads','Heads / VIH',1],['mainline','Mainline',1],['laterals','Laterals',0],
  ['control','Comm + 24 VAC wiring',0],['power','120 V supply',0],['devices','Pump, valves, controllers',1],['sensors','Soil sensors',1],['labels','Labels',1],['overlay','Supplied drawing overlay',0]];
const vis = Object.fromEntries(LAYERS.map(l => [l[0], !!l[2]]));
function drawMap() {
  if (!map) initMap();
  Object.entries(L_).forEach(([k,l]) => { if (k !== 'sat') map.removeLayer(l); });
  for (const [k] of LAYERS) L_[k] = L.layerGroup();
  const c = B.course;
  // holes
  for (const h of B.holes) {
    L.polygon(h.green_poly, {color:'#e9ffe9', weight:1.5, fillColor:'#4caf50', fillOpacity:.25}).addTo(L_.holes);
    L.polygon(h.tee_poly, {color:'#e9ffe9', weight:1, fillOpacity:.15}).addTo(L_.holes);
    L.polyline(h.centerline, {color:'#fff', weight:1.5, dashArray:'4 6', opacity:.8}).addTo(L_.holes);
    L.marker(h.green, {opacity:0}).bindTooltip(String(h.number), {permanent:true, direction:'center', className:'lbl hole'}).on('click', () => select('hole', h.number)).addTo(L_.labels);
  }
  for (const z of B.zones) {
    const r = recOf(z.id); const col = COL[r?.action] || COL.none;
    if (z.poly?.length > 2) L.polygon(z.poly, {color:col, weight: sel.id===z.id?4:2, fillColor:col, fillOpacity:.28}).on('click', e => { L.DomEvent.stop(e); select('zone', z.id); }).addTo(L_.zones);
  }
  const lineStyle = {mainline:{color:'#38a3ff',weight:4}, lateral:{color:'#9ad0ff',weight:1.5}, comm_cable:{color:'#ff9b30',weight:2,dashArray:'6 4'},
    control_wire:{color:'#ffe14d',weight:1.5,dashArray:'2 4'}, power_120v:{color:'#ff4d4d',weight:2,dashArray:'8 4'}};
  const grp = {mainline:'mainline', lateral:'laterals', comm_cable:'control', control_wire:'control', power_120v:'power'};
  for (const a of B.assets) {
    if (a.geom.type === 'Line') { if (a.geom.coords.length > 1) L.polyline(a.geom.coords, lineStyle[a.kind]||{color:'#fff'}).on('click', e => { L.DomEvent.stop(e); select('asset', a.id); }).addTo(L_[grp[a.kind]||'mainline']); continue; }
    const isHead = a.kind === 'rotor' || a.kind === 'spray';
    const r = a.zone ? recOf(a.zone) : null;
    const col = isHead ? (a.props.status && a.props.status !== 'ok' ? '#c23b2b' : (COL[r?.action] || '#ddd')) : a.kind === 'soil_sensor' ? '#b388ff' : '#fff';
    const m = L.circleMarker(a.geom.coords, {radius: isHead ? 4 : 6, color: isHead ? '#fff' : '#0f2a1e', weight: isHead?1:2, fillColor: isHead ? col : (a.kind==='soil_sensor'?'#b388ff':'#ffd54d'), fillOpacity:1})
      .on('click', e => { L.DomEvent.stop(e); select('asset', a.id); });
    m.bindTooltip(a.label, {permanent:true, direction:'right', offset:[5,0], className:'lbl'+(isHead?'':' z')});
    m.addTo(L_[isHead ? 'heads' : a.kind === 'soil_sensor' ? 'sensors' : 'devices']);
  }
  drawOverlay();
  for (const [k] of LAYERS) if (vis[k]) L_[k].addTo(map);
  if (!map._fitted || map._fitted !== COURSE) {
    const pts = B.holes.flatMap(h => [h.tee, h.green]);
    pts.length ? map.fitBounds(pts, {padding:[30,30]}) : map.setView([c.lat, c.lng], 16);
    map._fitted = COURSE;
  }
  $('#layers').innerHTML = '<b>Layers</b>' + LAYERS.map(([k,n]) => `<label><input type="checkbox" data-l="${k}" ${vis[k]?'checked':''}>${n}</label>`).join('')
    + `<label style="margin-top:4px"><input type="checkbox" id="satChk" checked>Esri aerial basemap</label>`;
  $('#layers').onchange = e => { const k = e.target.dataset.l; if (e.target.id === 'satChk') return e.target.checked ? L_.sat.addTo(map) : map.removeLayer(L_.sat);
    vis[k] = e.target.checked; vis[k] ? L_[k].addTo(map) : map.removeLayer(L_[k]); declutter(); };
  $('#legend').innerHTML = `<b>Legend</b>
    <div><i class="pt" style="background:${COL.Water}"></i>Water tonight</div><div><i class="pt" style="background:${COL.Hold}"></i>Hold</div>
    <div><i class="pt" style="background:${COL.Check}"></i>Check (missing data)</div><div><i class="pt" style="background:#ffd54d"></i>Pump / valve / controller</div>
    <div><i class="pt" style="background:#b388ff"></i>Soil sensor</div><div><i style="border-color:#38a3ff"></i>Mainline</div><div><i style="border-color:#9ad0ff"></i>Lateral</div>
    <div><i style="border-color:#ff9b30;border-top-style:dashed"></i>Comm cable</div><div><i style="border-color:#ffe14d;border-top-style:dotted"></i>24 VAC</div>
    <div><i style="border-color:#ff4d4d;border-top-style:dashed"></i>120 V</div>
    <div class="prov" style="display:block;margin-top:4px"><b>Simulated network</b> — head/pipe placement pending trace from supplied drawings. Holes approximate.</div>`;
  setTimeout(declutter, 50);
}
function declutter() {
  if (!map || !vis.labels) return;
  const z = map.getZoom(), placed = [];
  const all = [];
  map.eachLayer(l => { if (l.getTooltip && l.getTooltip() && l.getTooltip().options.permanent) all.push(l); });
  // priority: hole numbers, devices, heads
  all.sort((a,b) => (b.getTooltip().options.className.includes('hole')?2:b.getTooltip().options.className.includes(' z')?1:0) - (a.getTooltip().options.className.includes('hole')?2:a.getTooltip().options.className.includes(' z')?1:0));
  for (const l of all) {
    const cls = l.getTooltip().options.className, el = l.getTooltip().getElement(); if (!el) continue;
    const minZ = cls.includes('hole') ? 0 : cls.includes(' z') ? 18 : 19.5;
    if (z < minZ) { el.style.display = 'none'; continue; }
    el.style.display = ''; const r = el.getBoundingClientRect();
    const hit = placed.some(p => !(r.right < p.left || r.left > p.right || r.bottom < p.top || r.top > p.bottom));
    if (hit) el.style.display = 'none'; else placed.push(r);
  }
}

/* ---------------- side list ---------------- */
let holeSel = null;
function renderSide() {
  const u = B.usage, counts = {Water:0, Hold:0, Check:0}; B.recs.forEach(r => counts[r.action]++);
  const holeAct = n => { const rs = B.recs.filter(r => r.holes.some(h => h.hole === n)); return rs.some(r=>r.action==='Check')?'Check':rs.some(r=>r.action==='Water')?'Water':'Hold'; };
  const zs = holeSel == null ? B.recs : B.recs.filter(r => holeSel === 'PG' ? r.zone_id === 'PG' : r.holes.some(h => h.hole === holeSel));
  $('#side').innerHTML = `
  <div class="sec"><div style="font-weight:700;font-size:15px">${esc(B.course.name)}</div><div class="sub">${esc(B.course.city)} · ${B.zones.length} zones · ${B.assets.filter(a=>a.kind==='rotor').length} heads</div></div>
  <div class="sec"><h3>Tonight · ${B.date}</h3><div class="kpis">
    <div class="kpi"><b style="color:${COL.Water}">${counts.Water}</b><span>Water</span></div><div class="kpi"><b style="color:${COL.Hold}">${counts.Hold}</b><span>Hold</span></div>
    <div class="kpi"><b style="color:${COL.Check}">${counts.Check}</b><span>Check</span></div><div class="kpi"><b>${num(u.course)}</b><span>gal projected</span></div>
    <div class="kpi"><b>${B.plan.unscheduled.length}</b><span>Unscheduled</span></div><div class="kpi"><b>${B.alerts.length}</b><span>Alerts</span></div></div></div>
  <div class="sec"><h3>Holes</h3><div class="holes">${B.holes.map(h => `<button class="${holeSel===h.number?'on':''}" data-h="${h.number}">${h.number}<span class="dot" style="background:${COL[holeAct(h.number)]}"></span></button>`).join('')}
    <button class="${holeSel==='PG'?'on':''}" data-h="PG">PG</button><button data-h="all">All</button></div></div>
  <div class="sec"><h3>${holeSel==null?'All zones':holeSel==='PG'?'Practice green':'Hole '+holeSel+' zones'}</h3>
    ${zs.slice().sort((a,b)=>({Check:0,Water:1,Hold:2}[a.action]-{Check:0,Water:1,Hold:2}[b.action])).map(r => `<div class="zl ${sel.id===r.zone_id?'sel':''}" data-z="${r.zone_id}">
      <span class="badge ${r.action}">${r.action}</span><div class="nm"><b>${esc(r.zone)}</b> <span class="sub">${r.zone_id}</span><small>${esc(r.reason)}</small></div>
      <span class="sub">${r.runtime_min?Math.round(r.runtime_min)+'m':''}</span></div>`).join('')}</div>`;
  $('#side').onclick = e => {
    const h = e.target.closest('[data-h]'); if (h) { const v = h.dataset.h; holeSel = v==='all'?null:v==='PG'?'PG':+v; if (holeSel!=null) select(holeSel==='PG'?'zone':'hole', holeSel==='PG'?'PG':holeSel); else renderSide(); return; }
    const z = e.target.closest('[data-z]'); if (z) select('zone', z.dataset.z);
  };
}

/* ---------------- selection + drawer ---------------- */
function select(type, id, keepView) {
  sel = {type, id}; $('#v-map').classList.remove('nodrawer');
  if (traceLayer) { map.removeLayer(traceLayer); traceLayer = null; }
  if (type === 'hole') { holeSel = id; const h = B.holes.find(h => h.number === id); if (!keepView) map.fitBounds([h.tee, h.green], {padding:[60,60], maxZoom:19}); drawerHole(h); }
  if (type === 'zone') { const z = B.zones.find(z => z.id === id); if (!keepView && z.poly?.length) map.fitBounds(z.poly, {padding:[80,80], maxZoom:19.5}); drawerZone(z); }
  if (type === 'asset') { const a = assetById(id); if (!a) return; if (!keepView) a.geom.type==='Point' ? map.setView(a.geom.coords, Math.max(map.getZoom(), 19.5)) : map.fitBounds(a.geom.coords, {padding:[60,60]}); drawerAsset(a); }
  renderSide(); setTimeout(() => map.invalidateSize(), 10);
}
const closeBtn = '<button class="sm close" onclick="closeDrawer()">✕</button>';
function closeDrawer() { $('#v-map').classList.add('nodrawer'); sel = {}; if (traceLayer) map.removeLayer(traceLayer); setTimeout(()=>map.invalidateSize(),10); }
function gauge(r) {
  if (r.frac == null) return '<div class="note">Stored water: Unknown</div>';
  const p = v => Math.max(0, Math.min(100, v*100));
  return `<div class="gauge"><div class="fill" style="width:${p(r.frac)}%;background:${COL[r.action]}"></div>
    ${r.lo!=null && (r.hi-r.lo)>.01 ? `<div class="band" style="left:${p(r.lo)}%;width:${p(r.hi)-p(r.lo)}%"></div>`:''}
    <div class="mk t" style="left:${p(r.trigger)}%"><span>trigger ${p(r.trigger)}%</span></div><div class="mk" style="left:${p(r.refill)}%"><span>refill ${p(r.refill)}%</span></div></div>
    <div class="sub">Stored ${Math.round(r.frac*100)}% of ${r.taw_in} in available water${r.lo!=null&&(r.hi-r.lo)>.01?` · uncertainty ${Math.round(r.lo*100)}–${Math.round(r.hi*100)}%`:''}</div>`;
}
function recCard(r) {
  const pl = B.plan.placements.find(p => p.zone_id === r.zone_id), un = B.plan.unscheduled.find(p => p.zone_id === r.zone_id);
  return `<div class="card" style="margin:10px 0">
   <div class="row"><span class="badge ${r.action}" style="font-size:15px;padding:4px 12px">${r.action}</span><span class="sub">confidence ${r.confidence}</span>${r.override?'<span class="badge b-adv">Overridden</span>':''}</div>
   <p style="margin:8px 0">${esc(r.reason)}</p>${r.reasons.map(x=>`<div class="note">• ${esc(x)}</div>`).join('')}
   ${gauge(r)}
   ${r.action==='Water' || r.gross_in!=null ? `<table class="kv">
     <tr><td>Net root-zone target</td><td>${num(r.net_in,2)} in</td></tr><tr><td>Gross applied (÷ ${B.zones.find(z=>z.id===r.zone_id).efficiency} efficiency)</td><td><b>${num(r.gross_in,2)} in</b>${r.capped?' (capped)':''}</td></tr>
     <tr><td>Runtime = 60 × gross ÷ ${num(B.zones.find(z=>z.id===r.zone_id).precip_rate_in_hr,2)} in/hr</td><td><b>${r.runtime_min!=null?num(r.runtime_min,1)+' min':'Missing — needs application rate'}</b></td></tr>
     <tr><td>Cycle / soak</td><td>${r.cycles?r.cycles.length+' × '+r.cycles[0]+' min, '+r.soak_min+' min soak':'—'} ${r.runoff_factor&&r.runoff_factor<1?`<div class="note">shortened for slope/runoff ×${r.runoff_factor}</div>`:''}</td></tr>
     <tr><td>Estimated gallons</td><td><b>${num(r.gallons)}</b><div class="note">${esc(r.method||'')}${r.alt_gallons!=null?` · area method ${num(r.alt_gallons)} (${r.discrepancy_pct>0?'+':''}${r.discrepancy_pct}%)`:''}</div></td></tr>
     <tr><td>Proposed window</td><td>${pl ? pl.cycles.map(c=>fmtT(c.start)+'–'+fmtT(c.end)).join(', ') : un ? `<span class="badge Unscheduled">Unscheduled</span><div class="note">${esc(un.constraint)}</div>` : '—'}</td></tr>
     <tr><td>Rate source</td><td>${esc(r.rate_source||'Unknown')}</td></tr></table>` : ''}
   ${r.missing.length?`<div class="warn" style="margin-top:8px"><b>Missing / degraded inputs</b>${r.missing.map(m=>`<div>• ${esc(m)}</div>`).join('')}</div>`:''}
   <div class="note" style="margin-top:6px">Sources: ${r.sources.map(esc).join(' · ')} · computed ${fmtD(r.computed_at)}</div>
  </div>`;
}
function drawerHole(h) {
  const rs = B.recs.filter(r => r.holes.some(x => x.hole === h.number));
  $('#drawer').innerHTML = closeBtn + `<div class="sec"><h2>Hole ${h.number} · Par ${h.par}</h2><div class="sub">${esc(h.placement)}</div>
   <div class="kpis" style="margin-top:8px"><div class="kpi"><b>${rs.length}</b><span>zones</span></div><div class="kpi"><b>${num(B.usage.by_hole[h.number]||0)}</b><span>gal projected (shared zones split by area)</span></div></div></div>
   <div class="sec"><h3>Zones today</h3>${rs.map(r => `<div class="zl" data-z="${r.zone_id}"><span class="badge ${r.action}">${r.action}</span><div class="nm"><b>${esc(r.zone)}</b><small>${esc(r.reason)}</small></div><span class="sub">${r.gross_in!=null&&r.action==='Water'?r.gross_in+'″':''}</span></div>`).join('')}</div>`;
  $('#drawer').onclick = e => { const z = e.target.closest('[data-z]'); if (z) select('zone', z.dataset.z); };
}
function drawerZone(z) {
  const r = recOf(z.id); const heads = B.assets.filter(a => a.zone === z.id);
  $('#drawer').innerHTML = closeBtn + `<div class="sec"><h2>${esc(z.name)}</h2><div class="sub">${z.id} · ${z.kind} · ${esc(z.turf)} · ${heads.length} heads · ${num(z.area_sqft)} sq ft
    ${z.holes.length>1?'<br><b>Shared zone</b>: '+z.holes.map(h=>'hole '+h.hole+' ('+h.share*100+'%)').join(', '):''}</div>
   ${recCard(r)}
   <div class="tabs"><button class="sm on" data-t="bal">Water balance</button><button class="sm" data-t="ovr">Override</button><button class="sm" data-t="log">Log data</button><button class="sm" data-t="set">Settings</button><button class="sm" data-t="hist">History</button></div>
   <div id="ztab"></div></div>
   <div class="sec"><h3>Heads</h3>${heads.map(a=>`<span class="chip" style="cursor:pointer" data-a="${a.id}">${a.id}</span>`).join('')||'<span class="note">None mapped</span>'}</div>`;
  const tabs = {
    bal: () => `<table><tr><th>Day</th><th>ETc</th><th>Rain (src)</th><th>Net irr.</th><th>Stored</th></tr>${(r.trail||[]).map(t=>`<tr><td>${t.date.slice(5)}</td><td>${t.et_c??'?'}</td><td>${t.rain??'Unknown'} ${t.rain_src?`<span class="note">${t.rain_src}</span>`:''}</td><td>${t.net_irr??'<b style="color:var(--check)">Unknown</b>'}</td><td>${Math.round(t.frac*100)}%</td></tr>`).join('')}</table>
      <div class="note">Anchor: ${esc(z.anchor?.source||'none')} (${z.anchor?Math.round(z.anchor.frac*100)+'%':''}). Forecast (timing only, never credited): ${r.forecast?`${r.forecast.rain_in} in @ ${Math.round(r.forecast.prob*100)}%`:'none'}.</div>`,
    ovr: () => `<form class="f" id="ovf"><label>Gross depth (in)</label><input name="gross_in" type="number" step="0.01" placeholder="${r.gross_in??''}"><label>or Runtime (min)</label><input name="runtime_min" type="number" step="0.5" placeholder="${r.runtime_min??''}">
      <label>Why (required)</label><input name="why" required placeholder="e.g. wilt seen on back-left; hand-watered at 2pm"><label>Who</label><input name="who" value="superintendent"><p><button class="pri">Save override & recalculate</button></p></form>`,
    log: () => `<form class="f" id="logf"><label>Type</label><select name="type"><option value="moisture">Moisture reading (handheld VWC)</option><option value="rain">Observed rain</option><option value="irrigation">Actual irrigation run</option><option value="no_water">Explicit no-watering</option></select>
      <label>Date (day the event happened)</label><input name="date" type="date" value="${prevDay(B.date)}"><label>Value — VWC % / rain in / gross in</label><input name="value" type="number" step="0.01">
      <label>Note</label><input name="why"><p><button class="pri">Save & recalculate</button></p><div class="note">Moisture readings are timestamped at the scenario clock and treated as calibrated handheld TDR (wp 6%, fc 24% for sand greens).</div></form>`,
    set: () => `<form class="f" id="setf">${[['precip_rate_in_hr','Calibrated precip rate (in/hr)'],['efficiency','Application efficiency (0–1)'],['trigger','Moisture trigger (fraction)'],['refill','Refill target (fraction)'],['root_depth_in','Effective root depth (in)'],['awc_in_per_in','Available water (in/in)'],['kc','Turf coefficient Kc'],['max_daily_gross_in','Max daily gross (in)'],['soak_min','Soak (min)'],['slope_pct','Slope %'],['gpm','Calibrated zone GPM']].map(([k,l])=>`<label>${l}</label><input name="${k}" type="number" step="any" value="${z[k]??''}">`).join('')}
      <label>Slope source</label><input name="slope_source" value="${esc(z.slope_source||'')}"><p><button class="pri">Save settings & recalculate</button></p></form>`,
    hist: () => `<table><tr><th>When</th><th>Result</th><th>Cause / why changed</th></tr>${(r.history||[]).slice().reverse().map(h=>`<tr><td>${fmtD(h.at)}</td><td><span class="badge ${h.action}">${h.action}</span> ${h.gross_in??''}</td><td>${esc(h.cause)}<div class="note">${h.why.map(esc).join('; ')}</div></td></tr>`).join('')}</table>
      <h3 style="margin-top:10px">Audit</h3>${B.overrides.filter(o=>o.zone_id===z.id).map(o=>`<div class="note">${fmtD(o.at)} · ${esc(o.who)}: ${esc(o.why)} ${o.gross_in!=null?'gross→'+o.gross_in:''}${o.runtime_min!=null?' runtime→'+o.runtime_min:''}</div>`).join('')||'<span class="note">No overrides</span>'}`,
  };
  const show = t => { $('#ztab').innerHTML = tabs[t](); $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t===t)); bindZoneForms(z, r); };
  $('#drawer').onclick = e => { const t = e.target.closest('[data-t]'); if (t) show(t.dataset.t); const a = e.target.closest('[data-a]'); if (a) select('asset', a.dataset.a); };
  show('bal');
}
const prevDay = d => { const x = new Date(d+'T12:00:00'); x.setDate(x.getDate()-1); return x.toISOString().slice(0,10); };
function bindZoneForms(z, r) {
  const f = $('#ovf'); if (f) f.onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(f));
    await api(`/api/course/${COURSE}/override`, {...d, zone_id:z.id, date:B.date, before:{gross_in:r.gross_in, runtime_min:r.runtime_min}}); toast('Override saved — recalculated'); reload('Override: ' + d.why); };
  const g = $('#logf'); if (g) g.onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(g)); const v = parseFloat(d.value);
    const ev = {type:d.type, zone_id: d.type==='rain' ? 'all' : z.id, date:d.date, why:d.why, source:'manual'};
    if (d.type==='moisture') Object.assign(ev, {vwc:v/100, depth_in:3, ts:B.now, wp:0.06, fc:0.24, calibrated:true, device:'handheld TDR'});
    if (d.type==='rain') ev.inches = v; if (d.type==='irrigation') ev.gross_in = v;
    if (d.type!=='no_water' && isNaN(v)) return toast('Enter a value');
    await api(`/api/course/${COURSE}/event`, ev); toast('Saved — recalculated'); reload(`Logged ${d.type}`); };
  const s = $('#setf'); if (s) s.onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(s)); const o = {id:z.id};
    for (const [k,v] of Object.entries(d)) o[k] = k==='slope_source' ? v : (v===''?null:parseFloat(v));
    if (o.precip_rate_in_hr) o.rate_source = 'manual entry ' + new Date().toISOString().slice(0,10);
    await api(`/api/course/${COURSE}/zone`, o); toast('Settings saved'); reload('Zone settings edited'); };
}
function hydraulicTrace(a) {
  const chain = []; let cur = a, guard = 0;
  while (cur && guard++ < 20) { chain.push(cur); let up = cur.upstream; if (cur.zone && (cur.kind==='rotor'||cur.kind==='spray')) up = 'LAT-' + cur.zone; cur = up ? assetById(up) : null; }
  return chain;
}
function controlTrace(a) {
  const out = []; const sat = a.props?.controller ? assetById(a.props.controller) : (a.kind==='controller'?a:null);
  if (!sat) return out; const n = sat.id.replace('SAT-','');
  [assetById('W24-'+n), sat, assetById('COMM-'+n), assetById('CTRL'), assetById('PWR-'+n)].forEach(x => x && out.push(x)); return out;
}
function drawerAsset(a) {
  const hy = hydraulicTrace(a), ct = controlTrace(a);
  traceLayer = L.layerGroup().addTo(map);
  hy.concat(ct).forEach((x,i) => { if (x.geom.type==='Line' && x.geom.coords.length>1) L.polyline(x.geom.coords, {color: ct.includes(x)?'#ff9b30':'#00e5ff', weight:6, opacity:.85}).addTo(traceLayer);
    else if (x.geom.type==='Point') L.circleMarker(x.geom.coords, {radius:9, color:'#00e5ff', weight:3, fill:false}).addTo(traceLayer); });
  const shut = hy.find(x => x.kind === 'isolation_valve');
  const rows = ['manufacturer','model','type','nozzle','arc','radius_ft','rated_gpm','rated_psi','controller','station','status','size','material','spec','wiring','supply','rated_gpm','type','note'];
  const props = [...new Set(rows)].filter(k => k in a.props).map(k => `<tr><td>${k.replace('_',' ')}</td><td>${esc(a.props[k] ?? 'Unknown')}</td></tr>`).join('');
  const last = (a.service||[]).slice(-1)[0];
  $('#drawer').innerHTML = closeBtn + `<div class="sec"><h2>${esc(a.label)}</h2><div class="sub">${a.kind.replace('_',' ')} · ${a.id}${a.zone?' · zone '+a.zone:''}</div>
   <div class="prov" style="margin:6px 0">Source: <b>${esc(a.source)}</b> · verification: ${esc(a.verification)}</div>
   ${shut?`<div class="card" style="margin:8px 0"><b>Upstream shutoff:</b> <a href="#" data-a="${shut.id}">${shut.id}</a> · ${esc(shut.props.type)}<div class="note">Last repair: ${last?fmtD(last.at)+' — '+esc(last.action):'none on record'}</div></div>`:''}
   <table class="kv">${props}</table></div>
   <div class="sec"><h3>Hydraulic trace (water → ${a.kind==='rotor'?'head':'asset'})</h3>${hy.slice().reverse().map(x=>`<div class="zl" data-a="${x.id}"><span class="chip">${x.kind.replace('_',' ')}</span><span class="nm">${esc(x.label)}</span></div>`).join('')}
   ${ct.length?`<h3 style="margin-top:10px">Control trace (independent)</h3>${ct.map(x=>`<div class="zl" data-a="${x.id}"><span class="chip">${x.kind.replace('_',' ')}</span><span class="nm">${esc(x.label)}<small>${esc(x.props.spec||x.props.wiring||'')}</small></span></div>`).join('')}`:''}</div>
   <div class="sec"><h3>Service history</h3>${(a.service||[]).map(s=>`<div class="note">${fmtD(s.at)} · ${esc(s.who)} · ${esc(s.action)} ${s.status?'→ '+esc(s.status):''} ${esc(s.notes||'')} ${s.photo?`<a href="${s.photo}" target="_blank">photo</a>`:''}</div>`).join('')||'<div class="note">No service records</div>'}
   ${serviceForm(a.id)}</div>
   <div class="sec"><h3>Edit history</h3>${(a.history||[]).map(h=>`<div class="note">${fmtD(h.at)} · ${esc(h.who)}: ${esc(h.what)}</div>`).join('')||'<div class="note">Unchanged since seed</div>'}</div>`;
  $('#drawer').onclick = e => { const x = e.target.closest('[data-a]'); if (x) { e.preventDefault(); select('asset', x.dataset.a); } };
  bindService($('#drawer'), a.id);
  if (editMode && a.geom.type === 'Point') makeDraggable(a);
}
function serviceForm(id) {
  return `<form class="f svc" data-id="${id}"><label>Action</label><select name="action"><option>Inspected</option><option>Replaced nozzle</option><option>Replaced head</option><option>Repaired lateral leak</option><option>Raised / levelled</option><option>Cleared debris</option></select>
   <label>Status after</label><select name="status"><option value="ok">ok</option><option value="needs repair">needs repair</option><option value="out of service">out of service</option></select>
   <label>Notes</label><input name="notes"><label>Field photo</label><input type="file" name="photo" accept="image/*" capture="environment">
   <label><input type="checkbox" name="gps" style="width:auto"> Correct location from this phone's GPS</label><p><button class="pri">Save service record</button></p></form>`;
}
function bindService(root, id) {
  const f = root.querySelector('form.svc'); if (!f) return;
  f.onsubmit = async e => { e.preventDefault(); const fd = new FormData(f); const b = {asset_id:id, action:fd.get('action'), status:fd.get('status'), notes:fd.get('notes'), who:'technician'};
    const file = fd.get('photo'); if (file && file.size) b.photo = await new Promise(r => { const rd = new FileReader(); rd.onload = () => r(rd.result); rd.readAsDataURL(file); });
    if (fd.get('gps')) { try { const p = await new Promise((r,j) => navigator.geolocation.getCurrentPosition(r, j, {enableHighAccuracy:true, timeout:8000})); b.gps = [p.coords.latitude, p.coords.longitude]; } catch(err) { toast('GPS unavailable — saved without location'); } }
    await api(`/api/course/${COURSE}/service`, b); toast('Service record saved'); reload(); };
}

/* ---------------- edit / add ---------------- */
let dragM = null;
function makeDraggable(a) {
  if (dragM) map.removeLayer(dragM);
  dragM = L.marker(a.geom.coords, {draggable:true, zIndexOffset:1000}).addTo(map).bindTooltip('Drag to reposition', {direction:'top'});
  dragM.on('dragend', async () => { let ll = dragM.getLatLng(); ll = snap(ll, a.id);
    await api(`/api/course/${COURSE}/asset`, {id:a.id, geom:{type:'Point', coords:[+ll.lat.toFixed(7), +ll.lng.toFixed(7)]}, verification:'moved-in-editor', what:'repositioned in map editor'});
    toast(`${a.id} moved & saved`); map.removeLayer(dragM); dragM = null; reload(); });
}
function snap(ll, skip) { // snap to nearest line vertex within 4 m
  let best = null, bd = 4;
  for (const a of B.assets) if (a.geom.type==='Line') for (const c of a.geom.coords) { const d = map.distance(ll, c); if (d < bd) { bd = d; best = c; } }
  if (best) toast('Snapped to line vertex'); return best ? L.latLng(best) : ll;
}
$('#editBtn').onclick = () => { editMode = !editMode; $('#editBtn').classList.toggle('on', editMode); toast(editMode ? 'Edit mode: select a point asset, then drag it' : 'Edit mode off'); if (editMode && sel.type==='asset') { const a = assetById(sel.id); a && a.geom.type==='Point' && makeDraggable(a); } if (!editMode && dragM) { map.removeLayer(dragM); dragM=null; } };
$('#addBtn').onclick = () => { const k = prompt('Asset type: rotor, spray, quick_coupler, isolation_valve, zone_valve, soil_sensor, flow_meter, pressure_sensor, drip_line_point', 'rotor'); if (!k) return; addKind = k; toast('Click the map to place the ' + k); };
async function onMapClick(e) {
  if (gcpMode === 'map') return gcpMapClick(e);
  if (!addKind) return;
  const ll = snap(e.latlng); const id = prompt('Asset / station ID (any format, e.g. 12-23, 104-7, IV-21)', ''); if (!id) { addKind = null; return; }
  const zone = prompt('Zone ID (optional, e.g. G07)', sel.type==='zone' ? sel.id : '') || null;
  await api(`/api/course/${COURSE}/asset`, {id, kind:addKind, label:id, zone, upstream: zone, geom:{type:'Point', coords:[ll.lat, ll.lng]},
    props:{manufacturer:'Unknown', model:'Unknown', nozzle:'Unknown', arc:'Unknown', radius_ft:'Unknown', rated_gpm:'Unknown', status:'ok'}});
  addKind = null; toast(id + ' added & saved'); await reload(); select('asset', id);
}
$('#assetq').addEventListener('keydown', e => { if (e.key !== 'Enter') return; const q = e.target.value.trim().toLowerCase(); if (!q) return;
  const z = B.zones.find(z => z.id.toLowerCase() === q || z.name.toLowerCase() === q); if (z) return select('zone', z.id);
  const a = B.assets.find(a => a.id.toLowerCase() === q) || B.assets.find(a => a.label.toLowerCase().includes(q)); if (a) return select('asset', a.id);
  if (/^\d+$/.test(q) && +q>=1 && +q<=18) return select('hole', +q); toast('No asset, zone or hole “' + q + '”'); });

/* ---------------- drawing overlay (affine, ≥3 GCPs) ---------------- */
const DRAWINGS = [{id:'asbuilt-1992', name:'Irrigation As-Built, Sprinkler Services Co. 1992 (scale 1″=100′)', src:'/private/um-irrigation-asbuilt-1992.jpg', w:1500, h:2000},
                  {id:'clute-1995', name:'Irrigation plan, Paul Clute & Associates (job 39)', src:'/private/um-irrigation-clute-1995.jpg', w:1500, h:2000}];
let gcpMode = null, gcpPend = null, ovState = {};
const SM = L.Projection.SphericalMercator;
function ovGet(id) { return B.overlays.find(o => o.id === id) || ovState[id]; }
function defaultAffine(d) { const c = SM.project(L.latLng(B.course.lat, B.course.lng)); const s = 1100 / d.h / Math.cos(B.course.lat*Math.PI/180); return [s, 0, c.x - s*d.w/2, 0, -s, c.y + s*d.h/2]; }
function solveAffine(pts) { // least squares X = a u + b v + c ; Y = d u + e v + f
  const A = [[0,0,0],[0,0,0],[0,0,0]], bx=[0,0,0], by=[0,0,0];
  for (const p of pts) { const r = [p.u, p.v, 1], m = SM.project(L.latLng(p.lat, p.lng)); for (let i=0;i<3;i++){ for(let j=0;j<3;j++) A[i][j]+=r[i]*r[j]; bx[i]+=r[i]*m.x; by[i]+=r[i]*m.y; } }
  const sol = b => { const M = A.map((r,i)=>[...r,b[i]]); for (let i=0;i<3;i++){ let p=i; for(let k=i+1;k<3;k++) if(Math.abs(M[k][i])>Math.abs(M[p][i])) p=k; [M[i],M[p]]=[M[p],M[i]]; if (Math.abs(M[i][i])<1e-9) return null; for(let k=0;k<3;k++) if(k!==i){ const f=M[k][i]/M[i][i]; for(let j=i;j<4;j++) M[k][j]-=f*M[i][j]; } } return M.map((r,i)=>r[3]/r[i]); };
  const x = sol(bx), y = sol(by); return x && y ? [x[0], x[1], x[2], y[0], y[1], y[2]] : null;
}
function resid(aff, p) { const X = aff[0]*p.u + aff[1]*p.v + aff[2], Y = aff[3]*p.u + aff[4]*p.v + aff[5]; return map.distance(SM.unproject(L.point(X,Y)), L.latLng(p.lat,p.lng)); }
const AffineOverlay = L.Layer.extend({
  initialize(d, o) { this.d = d; this.o = o; },
  onAdd(m) { this.img = L.DomUtil.create('img', '', m.getPane('overlayPane')); this.img.src = this.d.src; Object.assign(this.img.style, {position:'absolute', left:0, top:0, transformOrigin:'0 0', opacity:this.o.opacity ?? .6, pointerEvents:'none', width:this.d.w+'px', height:this.d.h+'px'}); m.on('zoomend viewreset', this.upd, this); this.upd(); },
  onRemove(m) { this.img.remove(); m.off('zoomend viewreset', this.upd, this); },
  upd() { const a = this.o.affine, P = (u,v) => this._map.latLngToLayerPoint(SM.unproject(L.point(a[0]*u+a[1]*v+a[2], a[3]*u+a[4]*v+a[5])));
    const p0 = P(0,0), p1 = P(this.d.w,0), p2 = P(0,this.d.h), W = this.d.w, H = this.d.h;
    this.img.style.transform = `matrix(${(p1.x-p0.x)/W},${(p1.y-p0.y)/W},${(p2.x-p0.x)/H},${(p2.y-p0.y)/H},${p0.x},${p0.y})`; }
});
function drawOverlay() {
  if (COURSE !== 'um') return;
  const id = ovState.active || 'asbuilt-1992', d = DRAWINGS.find(x => x.id === id), o = ovGet(id) || {id, affine: defaultAffine(d), opacity:.6, gcps:[], status:'default fit — NOT georeferenced'};
  ovState[id] = o; new AffineOverlay(d, o).addTo(L_.overlay);
}
$('#ovBtn').onclick = () => { if (COURSE !== 'um') return toast('No drawings supplied for this property — upload support pending'); vis.overlay = true; drawMap(); overlayDrawer(); };
function overlayDrawer() {
  sel = {type:'overlay'}; $('#v-map').classList.remove('nodrawer');
  const id = ovState.active || 'asbuilt-1992', d = DRAWINGS.find(x => x.id === id), o = ovState[id];
  const ctl = o.gcps.filter(p => !p.check), chk = o.gcps.filter(p => p.check);
  const rms = o.affine && ctl.length >= 3 ? Math.sqrt(ctl.reduce((s,p)=>s+resid(o.affine,p)**2,0)/ctl.length) : null;
  $('#drawer').innerHTML = closeBtn + `<div class="sec"><h2>Supplied drawings</h2><div class="sub">Private — served from this machine only, excluded from version control.</div>
   <label class="note">Sheet</label><select id="ovSel" style="width:100%">${DRAWINGS.map(x=>`<option value="${x.id}" ${x.id===id?'selected':''}>${esc(x.name)}</option>`).join('')}</select>
   <div class="row" style="margin:8px 0"><span class="note">Opacity</span><input type="range" id="ovOp" min="0" max="1" step=".05" value="${o.opacity}" class="grow"></div>
   <div class="${o.gcps.length>=3?'card':'warn'}"><b>Status:</b> ${esc(o.status)}${rms!=null?`<br>Registration RMS ${rms.toFixed(1)} m over ${ctl.length} control points`:''}
   ${chk.map(p=>`<br>Check point #${o.gcps.indexOf(p)+1}: independent error ${resid(o.affine,p).toFixed(1)} m`).join('')}</div>
   <p class="note">Click a recognisable feature on the drawing below, then the same feature on the aerial. Use ≥3 well-spread, non-collinear control points (affine in Web Mercator metres); tick “check” to hold a point out as an independent check.</p>
   <div class="imgview" id="imgv"><img src="${d.src}" id="ovImg">${o.gcps.map((p,i)=>`<div class="gcp" style="left:${p.u/d.w*100}%;top:${p.v/d.h*100}%">${i+1}</div>`).join('')}</div>
   <div class="row" style="margin-top:8px"><button class="sm ${gcpMode?'on':''}" id="gcpGo">${gcpMode==='map'?'Now click the aerial…':gcpMode==='img'?'Click the drawing…':'Add control point'}</button><button class="sm" id="gcpClr">Clear points</button><button class="sm pri" id="ovSave">Save alignment</button></div>
   <table style="margin-top:8px"><tr><th>#</th><th>Drawing px</th><th>Lat, lng</th><th>Resid.</th><th>Check</th></tr>${o.gcps.map((p,i)=>`<tr><td>${i+1}</td><td>${Math.round(p.u)}, ${Math.round(p.v)}</td><td>${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}</td><td>${o.gcps.length>=3?resid(o.affine,p).toFixed(1)+' m':''}</td><td><input type="checkbox" data-ck="${i}" ${p.check?'checked':''}></td></tr>`).join('')}</table>
   <h3 style="margin-top:12px">Reconciliation (sheet-by-sheet)</h3><table><tr><th>Sheet</th><th>Mapped</th><th>Ambiguous</th><th>Unreviewed</th></tr>
   <tr><td>As-built 1992</td><td>Legend: 5 head models, satellites, coupler, wiring specs</td><td>Head stations (e.g. 12-23) — photo resolution</td><td>All head & pipe positions</td></tr>
   <tr><td>Clute plan</td><td>Hole numbering, Stadium Blvd / S Main St edges</td><td>Revision date</td><td>All routes</td></tr></table>
   <div class="note">Head & pipe positions shown on the map are a labelled simulated network. Full inventory needs the original scans/PDFs (not phone photos), tracing, then field GPS verification.</div></div>`;
  $('#ovSel').onchange = e => { ovState.active = e.target.value; drawMap(); overlayDrawer(); };
  $('#ovOp').oninput = e => { o.opacity = +e.target.value; const im = $('.leaflet-overlay-pane img'); if (im) im.style.opacity = o.opacity; };
  $('#gcpGo').onclick = () => { gcpMode = 'img'; overlayDrawer(); };
  $('#gcpClr').onclick = () => { o.gcps = []; o.affine = defaultAffine(d); o.status = 'default fit — NOT georeferenced'; drawMap(); overlayDrawer(); };
  $('#ovSave').onclick = async () => { await api(`/api/course/${COURSE}/overlay`, o); toast('Alignment saved'); reload(); };
  $('#imgv').onclick = e => { if (gcpMode !== 'img') return; const im = $('#ovImg').getBoundingClientRect(); gcpPend = {u:(e.clientX-im.left)/im.width*d.w, v:(e.clientY-im.top)/im.height*d.h}; gcpMode = 'map'; overlayDrawer(); toast('Now click the same feature on the aerial'); };
  $$('[data-ck]').forEach(c => c.onchange = () => { o.gcps[+c.dataset.ck].check = c.checked; refit(o, d); });
}
function gcpMapClick(e) {
  const id = ovState.active || 'asbuilt-1992', d = DRAWINGS.find(x => x.id === id), o = ovState[id];
  o.gcps.push({...gcpPend, lat:e.latlng.lat, lng:e.latlng.lng, check:false}); gcpMode = null; gcpPend = null; refit(o, d);
}
function refit(o, d) {
  const ctl = o.gcps.filter(p => !p.check);
  if (ctl.length >= 3) { const [a,b,c] = ctl; const area = Math.abs((b.u-a.u)*(c.v-a.v)-(c.u-a.u)*(b.v-a.v));
    const aff = area > 1000 ? solveAffine(ctl) : null; if (aff) { o.affine = aff; o.status = `affine fit from ${ctl.length} GCPs (EPSG:3857)`; } else o.status = 'control points are collinear — add a better-spread point'; }
  else o.status = `${ctl.length}/3 control points — default fit, NOT georeferenced`;
  drawMap(); overlayDrawer();
}

/* ---------------- views ---------------- */
$('#nav').onclick = e => { const b = e.target.closest('button'); if (!b) return; view = b.dataset.v; $$('#nav button').forEach(x => x.classList.toggle('on', x===b)); renderView(); };
function renderView() {
  $$('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + view));
  if (!B) return;
  if (view === 'map') setTimeout(() => map.invalidateSize(), 20);
  ({plan:renderPlan, cal:renderCal, sensors:renderSensors, alerts:renderAlerts, imports:renderImports, field:renderField, about:renderAbout}[view] || (()=>{}))();
}
function renderPlan() {
  const p = B.plan, u = B.usage, w0 = new Date(p.window.start).getTime(), span = p.window.minutes * 60000;
  const pct = t => Math.max(0, Math.min(100, (new Date(t).getTime() - w0) / span * 100));
  const hrs = []; for (let m = 0; m <= p.window.minutes; m += 60) hrs.push(`<span style="left:${m/p.window.minutes*100}%">${fmtT(new Date(w0 + m*60000).toISOString())}</span>`);
  const bk = p.blackouts.map(b => `<div class="bk" style="left:${pct(b.start)}%;width:${pct(b.end)-pct(b.start)}%" title="${esc(b.reason)}"></div>`).join('');
  const zmap = Object.fromEntries(B.zones.map(z => [z.id, z]));
  const base = Object.fromEntries(u.baseline_rows.map(r => [r.zone_id, r]));
  const v = $('#v-plan');
  v.innerHTML = `<div class="row"><div class="grow"><h1>Watering plan · night of ${p.date}</h1><div class="sub">Allowed ${fmtT(p.window.start)}–${fmtT(p.window.end)} (${p.tz}) · pump ${p.pump_gpm} GPM, ≤${B.config.max_concurrent} concurrent zones${B.config.pump_note?' · '+esc(B.config.pump_note):''}</div></div>
     <button id="exp">Export CSV</button><button class="pri" id="apr">${p.approved?'Re-approve':'Approve plan'}</button></div>
   ${p.approved?`<div class="card" style="margin:10px 0">Approved by ${esc(p.approved.who)} ${fmtD(p.approved.at)} — ${esc(p.approved.note)}</div>`:''}
   ${p.status==='needs_confirmation'?`<div class="warn" style="margin:10px 0"><b>Tee-time coverage missing</b> for ${p.missing_tee_coverage.join(', ')}. Start times are provisional until you confirm. <button class="sm" id="cov">Confirm no play / coverage complete</button></div>`:''}
   <div class="grid3" style="margin:12px 0"><div class="card"><div class="sub">Projected gallons (scheduled)</div><div class="big">${num(u.scheduled_gallons)}</div><div class="note">of ${num(u.course)} recommended · ${u.unknown_zones.length} unknown volumes</div></div>
     <div class="card"><div class="sub">Peak planned GPM / pump</div><div class="big">${p.peak_gpm} / ${p.pump_gpm}</div><div class="note">${p.peak_utilization_pct}% peak · ${p.utilization_pct}% of window capacity</div></div>
     <div class="card"><div class="sub">vs existing Program A (baseline)</div><div class="big">${u.projected_savings!=null?num(u.projected_savings):'Unknown'}</div><div class="note">Projected savings, gal · baseline ${num(u.baseline_gallons)} · logged last night ${num(u.logged_prev_night)} · metered ${num(u.metered_prev_night)}</div></div></div>
   <div class="gantt"><div class="hdr">${hrs.join('')}</div>
     ${p.placements.map(pl => `<div class="ln"><b>${pl.zone_id}</b><div class="tr">${bk}${pl.cycles.map(c=>`<div class="cy" style="left:${pct(c.start)}%;width:${pct(c.end)-pct(c.start)}%" title="${fmtT(c.start)}–${fmtT(c.end)}"></div>`).join('')}</div></div>`).join('')}
     ${p.unscheduled.map(x => `<div class="ln"><b style="color:var(--bad)">${x.zone_id}</b><div class="tr">${bk}<span class="badge Unscheduled" style="position:absolute;left:8px;top:2px">Unscheduled — ${esc(x.constraint)}</span></div></div>`).join('')}
   </div>
   <div class="note" style="margin:6px 0">Hatched = blocked: ${p.blackouts.map(b=>`${esc(b.reason)} (${fmtT(b.start)}–${fmtT(b.end)})`).join(' · ')}</div>
   <h3 style="margin-top:16px">Existing program vs proposed</h3>
   <table><tr><th>Zone</th><th>Existing</th><th>Proposed</th><th>Depth existing → proposed</th><th>Gallons existing → proposed</th><th>Conflict</th></tr>
   ${B.recs.filter(r => r.action==='Water' || base[r.zone_id]).sort((a,b)=>a.action.localeCompare(b.action)).slice(0,80).map(r => { const b = base[r.zone_id]||{}; const pl = p.placements.find(x=>x.zone_id===r.zone_id); const un = p.unscheduled.find(x=>x.zone_id===r.zone_id);
     const bStart = b.start ? new Date(p.date+'T'+b.start+':00-04:00') : null; const conflict = bStart && p.blackouts.some(x => new Date(x.start) <= bStart && bStart < new Date(x.end));
     return `<tr><td>${r.zone_id} <span class="badge ${r.action}">${r.action}</span></td><td>${b.start||'—'} · ${b.minutes??'—'} min</td><td>${pl?fmtT(pl.cycles[0].start)+' · '+r.runtime_min+' min ('+pl.cycles.length+' cycles)':un?'<span class="badge Unscheduled">Unscheduled</span>':r.action==='Water'?'—':'Hold — 0'}</td>
     <td>${b.depth_in??'?'} → ${r.action==='Water'?r.gross_in:0} in</td><td>${num(b.gallons)} → ${r.action==='Water'?num(r.gallons):0}</td><td>${conflict?'<span class="badge Unscheduled">Existing start overlaps play</span>':''}</td></tr>`; }).join('')}</table>
   <h3 style="margin-top:16px">Gallons by hole (shared zones split by area share — no double counting)</h3><div>${Object.entries(u.by_hole).map(([h,g])=>`<span class="chip">Hole ${h}: ${num(g)}</span>`).join('')} <span class="chip"><b>Σ holes ${num(Object.values(u.by_hole).reduce((a,b)=>a+b,0))}</b></span> ${u.by_zone.PG?`<span class="chip">PG (no hole): ${num(u.by_zone.PG)}</span>`:''} <span class="chip"><b>Course ${num(u.course)}</b></span></div>`;
  $('#apr').onclick = async () => { await api(`/api/course/${COURSE}/approve`, {date:p.date, plan:p.placements}); toast('Plan approved for review/export — no equipment command issued'); reload('Plan approved'); };
  $('#exp').onclick = () => { const rows = [['zone','cycle','start','end','gpm']]; p.placements.forEach(pl => pl.cycles.forEach((c,i) => rows.push([pl.zone_id, i+1, c.start, c.end, pl.gpm]))); p.unscheduled.forEach(x => rows.push([x.zone_id,'UNSCHEDULED',x.constraint,'',''])); dl(`fairway-plan-${p.date}.csv`, rows.map(r=>r.map(x=>`"${String(x).replace(/"/g,'""')}"`).join(',')).join('\n')); };
  const cv = $('#cov'); if (cv) cv.onclick = async () => { await api(`/api/course/${COURSE}/coverage`, {date:p.date}); reload('Coverage confirmed'); };
}
const dl = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type:'text/csv'})); a.download = name; a.click(); };
let calMode = 'week';
function renderCal() {
  const center = new Date(B.date + 'T12:00:00'); const days = calMode==='day'?1:calMode==='week'?7:35;
  const start = new Date(center); if (calMode==='week') start.setDate(center.getDate()-3); if (calMode==='month') { start.setDate(1); start.setDate(1 - start.getDay()); }
  const cells = [];
  for (let i = 0; i < days; i++) { const d = new Date(start); d.setDate(start.getDate()+i); const ds = d.toISOString().slice(0,10);
    const wo = B.weather.find(w => w.date===ds && w.kind==='observed'), wf = B.weather.find(w => w.date===ds && w.kind==='forecast');
    const ev = B.events.filter(e => e.date===ds); const irr = ev.filter(e=>e.type==='irrigation'); const gal = irr.reduce((s,e)=>s+(e.gpm||0)*(e.minutes||0),0);
    const man = ev.filter(e => e.source==='manual'); const ovr = B.overrides.filter(o => o.date===ds);
    const counts = ds===B.date ? ['Water','Hold','Check'].map(a=>`<span class="badge ${a}">${B.recs.filter(r=>r.action===a).length} ${a}</span>`).join(' ') : '';
    cells.push(`<div class="d ${ds===B.date?'today':''}"><h4>${d.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}</h4>
      ${wo?`<div class="ev" style="background:#eef6ff">Obs ET₀ ${wo.et0}″ · rain ${wo.rain_in}″</div>`:''}${wf?`<div class="ev" style="background:#f4efff">Fcst rain ${wf.rain_in}″ @${Math.round(wf.prob*100)}% (timing only)</div>`:''}
      ${irr.length?`<div class="ev" style="background:#e3eefc">Actual: ${irr.length} runs · ${num(gal)} gal (logged)</div>`:''}${man.map(m=>`<div class="ev" style="background:#fff3d6">Manual ${m.type} ${m.inches??m.gross_in??''}</div>`).join('')}
      ${ovr.length?`<div class="ev" style="background:#fdf0d8">${ovr.length} override(s)</div>`:''}${counts}
      ${ds===B.date?`<div class="ev" style="background:#e2f3e8">Proposed ${B.plan.placements.length} zones · ${num(B.usage.scheduled_gallons)} gal${B.plan.approved?' · approved':''}</div><div class="ev">Existing Program A ${num(B.usage.baseline_gallons)} gal</div>`:''}
      ${!wo&&!wf&&!irr.length?'<div class="note">No data</div>':''}</div>`); }
  $('#v-cal').innerHTML = `<div class="row"><h1 class="grow">Calendar</h1>${['day','week','month'].map(m=>`<button class="${calMode===m?'on':''}" data-m="${m}">${m}</button>`).join('')}</div>
   <p class="note">Observed vs forecast are kept separate; actual runs are controller logs (simulated). Click a day’s Today cell for the plan.</p><div class="cal" style="${calMode==='day'?'grid-template-columns:1fr':''}">${cells.join('')}</div>`;
  $('#v-cal').onclick = e => { const m = e.target.closest('[data-m]'); if (m) { calMode = m.dataset.m; renderCal(); } };
}
const spark = (vals) => { if (!vals?.length) return ''; const mn = Math.min(...vals), mx = Math.max(...vals), w = 80, h = 22;
  return `<svg class="spark" width="${w}" height="${h}"><polyline fill="none" stroke="#2f8a52" stroke-width="2" points="${vals.map((v,i)=>`${i/(vals.length-1)*w},${h-2-(mx===mn?h/2:(v-mn)/(mx-mn)*(h-4))}`).join(' ')}"/></svg>`; };
function renderSensors() {
  const now = new Date(B.now);
  const rows = B.readings.map(r => { const age = (now - new Date(r.ts))/3.6e6; const st = age > 12 ? 'stale' : 'fresh';
    return `<tr><td><b>${r.id}</b></td><td>${r.zone_id}</td><td>${fmtD(r.ts)} <span class="note">(${age.toFixed(0)} h)</span></td><td><span class="badge ${st==='fresh'?'Hold':'Check'}">${st}</span></td><td>${(r.vwc*100).toFixed(1)}% @ ${r.depth_in} in</td><td>${spark(r.trend)}</td><td>${r.battery_pct}%</td><td>${r.calibrated?'site-calibrated':'uncalibrated'}</td><td><span class="badge b-sim">${r.label}</span></td></tr>`; }).join('');
  const wx = B.weather.filter(w => w.kind==='observed');
  const zs = B.zones.filter(z => z.slope_source && z.slope_source !== 'manual');
  $('#v-sensors').innerHTML = `<h1>Weather, soil & terrain</h1><p class="note">Precedence: fresh, quality-checked local data → identified provider fallback. Unknown is a real state.</p>
   <div class="grid2"><div class="card"><h3>Soil moisture probes</h3><table><tr><th>Device</th><th>Zone</th><th>Last seen</th><th>State</th><th>VWC</th><th>Trend</th><th>Battery</th><th>Calibration</th><th></th></tr>${rows}</table>
     <p class="note">CSV ingestion fields: timestamp, units, device, zone, depth, calibration, quality. Handheld surveys: log from any zone drawer.</p></div>
    <div class="card"><h3>On-site station <span class="badge b-sim">simulated</span></h3><table><tr><th>Date</th><th>ET₀</th><th>Rain</th><th>T max</th><th>RH min</th><th>Wind</th><th>Solar</th></tr>${wx.map(w=>`<tr><td>${w.date}</td><td>${w.et0}″</td><td>${w.rain_in}″</td><td>${w.temp_max_f}°F</td><td>${w.rh_min}%</td><td>${w.wind_mph} mph</td><td>${w.solar_mj} MJ</td></tr>`).join('')}</table>
     <h3 style="margin-top:12px">Live conditions — Ann Arbor <span class="badge b-live">Open-Meteo</span></h3><div id="live" class="note">Loading live provider data… (not used in the demo scenario)</div></div>
    <div class="card"><h3>Terrain & runoff</h3><table><tr><th>Zone</th><th>Slope</th><th>Source</th><th>Effect</th></tr>${B.zones.filter(z=>z.slope_pct>4).slice(0,12).map(z=>`<tr><td>${z.id}</td><td>${z.slope_pct}%</td><td>${esc(z.slope_source)}</td><td>cycle depth ×${z.slope_pct>8?0.5:0.75}</td></tr>`).join('')}</table>
     <p class="note">Real terrain: USGS 3DEP 1 m DEM (LiDAR-derived) sampled per zone polygon → slope + flow accumulation. Not yet fetched in this build; values above are manual or labelled simulated samples. Validate thresholds with the superintendent before operational use.</p></div></div>`;
  fetch('https://api.open-meteo.com/v1/forecast?latitude=42.26&longitude=-83.74&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation&daily=et0_fao_evapotranspiration,precipitation_sum&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FDetroit&forecast_days=3')
    .then(r => r.json()).then(j => { $('#live').innerHTML = `Now ${j.current.temperature_2m}°F · RH ${j.current.relative_humidity_2m}% · wind ${j.current.wind_speed_10m} mph · precip ${j.current.precipitation}″<br>ET₀ next 3 d: ${j.daily.et0_fao_evapotranspiration.join(', ')}″ · rain fcst ${j.daily.precipitation_sum.join(', ')}″ <span class="note">(${j.current.time})</span>`; })
    .catch(() => { $('#live').textContent = 'Live provider unreachable — offline. Demo scenario unaffected.'; });
}
function renderAlerts() {
  $('#v-alerts').innerHTML = `<h1>Alerts</h1><p class="note">Telemetry compared against controller intent (active zones) and site baseline. Schedule intent, controller acknowledgment and measured delivery are separate. All hardware signals here are <b>simulated</b>.</p>
   ${B.alerts.map(a => `<div class="card" style="margin:10px 0;border-left:5px solid ${a.severity==='high'?'#c23b2b':a.severity==='medium'?'#c27a06':'#8a968e'}">
     <div class="row"><b class="grow">${esc(a.type)}</b><span class="badge ${a.severity==='high'?'Unscheduled':a.severity==='medium'?'Check':'Hold'}">${a.severity}</span><span class="sub">${fmtD(a.time)}</span></div>
     <p>${esc(a.symptom)}</p><div><b>Inspect:</b> ${esc(a.action)}</div><div class="note">Affected: ${a.affected.map(x=>`<a href="#" data-go="${x}">${x}</a>`).join(', ')} · evidence: ${esc(a.evidence)}</div></div>`).join('')}
   <div class="card note">Future (vendor/field validation needed): controller write-back, acoustic leak localisation (MICRA), automatic failure prediction.</div>`;
  $('#v-alerts').onclick = e => { const g = e.target.closest('[data-go]'); if (!g) return; e.preventDefault(); view = 'map'; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v==='map')); renderView();
    const id = g.dataset.go; B.zones.find(z=>z.id===id) ? select('zone', id) : select('asset', id); };
}
/* imports */
const IMP = {schedules:{kind:'schedules', title:'Controller schedule', fields:['controller','station','date','start','minutes','recurrence','program'], req:['station','date','start','minutes'], sample:'/samples/schedule_sample.csv'},
             teetimes:{kind:'teetimes', title:'Tee times', fields:['date','time','players','type'], req:['date','time'], sample:'/samples/teetimes_sample.csv'}};
const impState = {};
function parseCSV(t) { const rows = []; let r = [], f = '', q = false; for (let i = 0; i < t.length; i++) { const c = t[i];
  if (q) { if (c === '"' && t[i+1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
  else if (c === '"') q = true; else if (c === ',') { r.push(f); f = ''; } else if (c === '\n' || c === '\r') { if (c==='\r' && t[i+1]==='\n') i++; r.push(f); f=''; if (r.some(x=>x.trim())) rows.push(r); r = []; } else f += c; }
  r.push(f); if (r.some(x=>x.trim())) rows.push(r); return rows; }
const SYN = {station:['station','zone','sta','station id'], controller:['controller','satellite','sat','clock'], date:['date','day'], start:['start','start time','time'], time:['time','tee time','start'],
  minutes:['minutes','duration','run time','runtime','mins'], recurrence:['recurrence','repeat','days'], program:['program','prog'], players:['players','size','golfers'], type:['type','format']};
function renderImports() {
  $('#v-imports').innerHTML = `<h1>Imports</h1><p class="note">Header mapping → preview → row-level validation → commit. Duplicates are skipped; unmapped stations are never guessed.</p>
   <div class="grid2">${Object.values(IMP).map(m => `<div class="card" id="imp-${m.kind}"><div class="row"><h3 class="grow" style="margin:0">${m.title} CSV</h3><a href="${m.sample}" download>template / sample</a></div>
     <div class="row" style="margin:8px 0"><input type="file" accept=".csv,text/csv" data-file="${m.kind}"><button class="sm" data-sample="${m.kind}">Load sample</button></div><div data-body="${m.kind}"></div></div>`).join('')}</div>
   <div class="card" style="margin-top:14px"><h3>Station aliases</h3><div class="row"><input id="alA" placeholder="alias e.g. SAT-7/3"><input id="alZ" placeholder="zone id e.g. G07"><button class="sm" id="alS">Add alias</button></div></div>
   <div class="card" style="margin-top:14px"><h3>GeoJSON</h3><div class="row"><a href="/api/course/${COURSE}/geojson" download="fairway-assets.geojson"><button class="sm">Export assets</button></a><input type="file" accept=".geojson,.json" id="gj"><span class="note">Import adds/updates point & line assets</span></div></div>
   <div class="card" style="margin-top:14px"><h3>Saved imports</h3>${B.imports.map(i=>`<div class="note">${fmtD(i.at)} · ${i.kind}: ${i.imported}/${i.rows} imported, ${i.errors} errors, ${i.duplicates} duplicates</div>`).join('')||'<span class="note">None yet</span>'}</div>`;
  const v = $('#v-imports');
  v.onchange = async e => { const k = e.target.dataset.file; if (k) { const t = await e.target.files[0].text(); loadCSV(k, t); }
    if (e.target.id === 'gj') { const j = JSON.parse(await e.target.files[0].text()); const r = await api(`/api/course/${COURSE}/geojson`, j); toast(r.imported + ' features imported'); reload(); }
    const mp = e.target.dataset.map; if (mp) { impState[mp].map[e.target.dataset.f] = e.target.value; drawImp(mp); } };
  v.onclick = async e => { const s = e.target.dataset.sample; if (s) { const t = await (await fetch(IMP[s].sample)).text(); loadCSV(s, t); }
    const go = e.target.dataset.go2; if (go) runImport(go, e.target.dataset.commit === '1');
    if (e.target.id === 'alS') { await api(`/api/course/${COURSE}/alias`, {alias:$('#alA').value, zone_id:$('#alZ').value}); toast('Alias saved'); } };
  for (const k in impState) drawImp(k);
}
function loadCSV(k, text) { const rows = parseCSV(text); const hdr = rows[0].map(h => h.trim()); const map_ = {};
  for (const f of IMP[k].fields) { const i = hdr.findIndex(h => (SYN[f]||[f]).includes(h.toLowerCase())); map_[f] = i >= 0 ? hdr[i] : ''; }
  impState[k] = {hdr, rows: rows.slice(1), map: map_, result: null}; drawImp(k); }
function drawImp(k) { const s = impState[k], m = IMP[k]; const el = document.querySelector(`[data-body="${k}"]`); if (!el || !s) return;
  el.innerHTML = `<table><tr><th>Field</th><th>CSV column</th></tr>${m.fields.map(f=>`<tr><td>${f}${m.req.includes(f)?' *':''}</td><td><select data-map="${k}" data-f="${f}"><option value="">— not mapped —</option>${s.hdr.map(h=>`<option ${s.map[f]===h?'selected':''}>${esc(h)}</option>`).join('')}</select></td></tr>`).join('')}</table>
   <div class="note">${s.rows.length} rows · preview:</div><table>${[s.hdr, ...s.rows.slice(0,4)].map((r,i)=>`<tr>${r.map(c=>i?`<td>${esc(c)}</td>`:`<th>${esc(c)}</th>`).join('')}</tr>`).join('')}</table>
   <div class="row" style="margin-top:8px"><button class="sm" data-go2="${k}">Validate</button><button class="sm pri" data-go2="${k}" data-commit="1">Import</button></div>
   ${s.result?`<div class="${s.result.errors.length?'warn':'card'}" style="margin-top:8px">${s.result.committed?'Imported':'Valid'}: ${s.result.valid} · duplicates skipped: ${s.result.duplicates} · errors: ${s.result.errors.length}
     ${s.result.errors.map(e=>`<div>Row ${e.row}: ${esc(e.error)}</div>`).join('')}</div>`:''}`; }
async function runImport(k, commit) { const s = impState[k], m = IMP[k];
  const miss = m.req.filter(f => !s.map[f]); if (miss.length) return toast('Map required fields: ' + miss.join(', '));
  const rows = s.rows.map(r => Object.fromEntries(m.fields.filter(f => s.map[f]).map(f => [f, r[s.hdr.indexOf(s.map[f])] ?? ''])));
  s.result = await api(`/api/course/${COURSE}/import/${k}`, {rows, commit}); drawImp(k);
  if (commit) { toast(`${s.result.valid} rows imported — plan recalculated`); await reload(`${m.title} import`); renderImports(); } }
/* field (phone) */
function renderField() {
  const zs = B.zones.map(z => `<option value="${z.id}">${z.id} · ${esc(z.name)}</option>`).join('');
  $('#v-field').innerHTML = `<div style="max-width:560px;margin:0 auto"><h1>Field service</h1><p class="note">Phone-friendly. Find a buried valve/head, its upstream shutoff, last repair; log service with photo and GPS.</p>
   <div class="card"><div class="row"><input id="fq" class="grow" placeholder="Head or valve ID, e.g. 7-3, IV-07, 104-2"><button class="pri" id="fgo">Find</button></div><div id="fres"></div></div>
   <div class="card" style="margin-top:14px"><h3>Catch-can calibration</h3><form class="f" id="calf"><label>Zone</label><select name="zone_id">${zs}</select>
     <div class="grid2"><div><label>Nozzle</label><input name="nozzle" placeholder="e.g. #33"></div><div><label>Arc (°)</label><input name="arc" type="number"></div></div>
     <label>Test runtime (min)</label><input name="runtime_min" type="number" step="0.5" value="15" required>
     <label>Catch-can depths (in), comma-separated</label><input name="cans" placeholder="0.12, 0.15, 0.10, 0.14, 0.13, 0.11, 0.16, 0.12" required>
     <p><button class="pri">Compute & save rate</button></p><div id="calres"></div></form></div></div>`;
  $('#fgo').onclick = () => { const q = $('#fq').value.trim().toLowerCase(); const a = B.assets.find(a => a.id.toLowerCase() === q); const el = $('#fres');
    if (!a) return el.innerHTML = '<p class="note">Not found</p>'; const hy = hydraulicTrace(a); const shut = hy.find(x => x.kind==='isolation_valve'); const last = (a.service||[]).slice(-1)[0];
    el.innerHTML = `<h3 style="margin-top:10px">${esc(a.label)} <span class="sub">${a.kind}</span></h3><table class="kv"><tr><td>Location</td><td>${a.geom.coords.map(x=>(+x).toFixed(6)).join(', ')} <span class="note">(${esc(a.verification)})</span></td></tr>
     <tr><td>Upstream shutoff</td><td><b>${shut?shut.id:'Unknown'}</b></td></tr><tr><td>Controller / station</td><td>${esc(a.props.controller||'Unknown')} / ${esc(a.props.station??'Unknown')}</td></tr>
     <tr><td>Model</td><td>${esc(a.props.model||'Unknown')}</td></tr><tr><td>Status</td><td>${esc(a.props.status||'Unknown')}</td></tr><tr><td>Last repair</td><td>${last?fmtD(last.at)+' — '+esc(last.action):'None on record'}</td></tr></table>
     <button class="sm" id="fmap">Show on map</button>${serviceForm(a.id)}`;
    bindService(el, a.id); $('#fmap').onclick = () => { view='map'; $$('#nav button').forEach(x=>x.classList.toggle('on',x.dataset.v==='map')); renderView(); select('asset', a.id); }; };
  $('#calf').onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); const r = await api(`/api/course/${COURSE}/calibration`, {...d, cans: d.cans.split(','), date: B.date, who:'technician'});
    $('#calres').innerHTML = `<div class="card">Precip rate <b>${r.rate} in/hr</b> · mean ${r.mean_in.toFixed(3)} in · DU(lq) ${r.du?.toFixed(2)} — saved to ${d.zone_id}; recommendations recalculated.</div>`; reload('Catch-can calibration'); };
}
function renderAbout() {
  $('#v-about').innerHTML = `<div style="max-width:820px"><h1>Methods & data provenance</h1>
  <h3>What is live vs simulated</h3><ul><li><b>Live:</b> course search, local database & persistence, recommendation engine, scheduler, imports, map editing, Esri aerial basemap (attributed), Open-Meteo current conditions (Sensors tab).</li>
  <li><b>Simulated & labelled:</b> the summer scenario (weather station, probes, controller logs, flow/pressure telemetry), head/pipe/wire placement, hole placement (approximate).</li>
  <li><b>From supplied drawings:</b> equipment legend (Toro 674/654/658/655/634 VIH rotors, 474 quick couplers, Network 8000 central & satellites, 24 VAC #14/#12 wiring, 120 V supply, Paige armored comm cable, PVC 160), satellite-station naming (e.g. 12-23), practice green.</li></ul>
  <h3>Agronomic model</h3><p>Daily bounded root-zone balance: S = clamp(S − ET₀·Kc + observed rain + gross·efficiency, 0, TAW). TAW = root depth × available water. Efficiency is applied once (gross → net). Forecast rain is a timing/hold input only and never enters the balance. Each rain day is credited once (manual > station > provider). Missing irrigation is Unknown, not zero: missing inputs widen a lo/hi band, and if that band straddles the trigger the answer is <b>Check</b>. Fresh (≤12 h), calibrated, in-root-zone probes reset the modelled state; stale probes add ±12 pts uncertainty.</p>
  <p>Decision: stored &gt; trigger → <b>Hold</b> (94% vs 60% holds even with positive ET). Below trigger: Hold for rain if forecast ≥ deficit at ≥60% probability unless below the critical floor; else <b>Water</b> to the refill target, capped at max daily depth. Runtime = 60 × gross ÷ calibrated in/hr (Check if missing). Cycle depth shortens on slope &gt;4% / &gt;8% and observed ponding.</p>
  <h3>Scheduling</h3><p>Allowed window (21:00–06:00 America/Detroit, computed in UTC minutes so midnight and DST are exact) minus play (first tee − buffer → last tee + 4.5 h + buffer; shotguns included), manual blackouts, wind and freeze hours. Cycles are packed greens → tees → fairways → rough under pump GPM and concurrency limits. If no window fits: Unscheduled + binding constraint.</p>
  <h3>Gallons</h3><p>Calibrated zone GPM × minutes, else gross in × sq ft × 0.623; both shown when available. Shared zones are split by area share so hole totals sum to the course total. Projected, logged and metered volumes are kept distinct.</p>
  <h3>Limits</h3><p>Advisory only — no equipment commands. Thresholds need validation with the superintendent. Hole placements need an authoritative course reference; network positions need tracing from original drawings and field GPS.</p></div>`;
}

$('#reset').onclick = async () => { if (!confirm('Reset the demo database to the seeded scenario?')) return; await api('/api/reset', {}); DATE = null; sel = {}; toast('Demo reset'); if (COURSE) reload(); };
$('#v-map').classList.add('nodrawer');
initMap();
