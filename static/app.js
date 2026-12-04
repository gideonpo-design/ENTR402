/* Fairway front end — plain JS + Leaflet. Advisory only. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const api = async (p, body) => { const r = await fetch(p, body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), credentials:'same-origin'} : {credentials:'same-origin'}); const j = await r.json(); if (r.status === 401 && !p.startsWith('/api/auth/') && window.showAuth) showAuth(); if (!r.ok) throw new Error(j.error||r.status); return j; };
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
  box.innerHTML = rs.map(r => `<div data-id="${r.id}" data-role="${r.role || ''}" data-managed="${r.managed ? 1 : ''}"><b>${esc(r.name)}</b> ${r.role ? `<span class="badge b-live">${r.role === 'technician' ? 'Technician' : 'Superintendent'}</span>` : r.managed ? '<span class="badge b-adv">Managed by its team</span>' : '<span class="badge b-sim">+ Add to my courses</span>'}<small>${esc(r.city)} · ${esc(r.aliases)}</small></div>`).join('')
    + `<div data-new="1"><b>+ Set up a new property</b><small>Not listed? Add it, then upload your irrigation map</small></div>`;
  box.onclick = async e => { const d = e.target.closest('div[data-id],div[data-new]'); if (!d) return; box.hidden = true; inp.value='';
    if (d.dataset.new) return newProperty(q);
    if (!d.dataset.role) { if (d.dataset.managed) return toast('That course already has a superintendent on Fairway. Ask them to add you from Account → Team.');
      try { await api('/api/account/courses', {course_id: d.dataset.id}); await loadMe(); toast('Added to your courses — you are its superintendent'); } catch (err) { return toast(err.message); } }
    openCourse(d.dataset.id); };
}
for (const [i,b] of [['#q','#res'],['#q2','#res2']]) { $(i).addEventListener('input', () => search($(i), $(b))); $(i).addEventListener('focus', () => search($(i), $(b))); }
document.addEventListener('click', e => { if (!e.target.closest('.search')) $$('.results').forEach(r => r.hidden = true); });
// the logo always leads back to the start page, whichever role or property is open
const goHome = () => { $('#splash').hidden = false; $$('.results').forEach(r => r.hidden = true); $('#q2').value = ''; };
$('#home').onclick = goHome;
async function newProperty(q) {
  const name = prompt('Course name', q || ''); if (!name) return;
  const city = prompt('City, State', '') || '';
  const ll = (prompt('Course centre "lat, lng" (from the map or scorecard)', '42.28, -83.74') || '').split(',').map(Number);
  if (ll.length < 2 || ll.some(isNaN)) return toast('Need a valid lat, lng');
  const r = await api('/api/courses', {name, city, lat: ll[0], lng: ll[1]}); await loadMe(); openCourse(r.id);
}

/* ---------------- load ---------------- */
async function openCourse(id, cause) {
  $('#splash').hidden = true; $('#account').hidden = true;
  let nb;
  try { nb = await api(`/api/course/${id}/bundle` + (DATE ? `?date=${DATE}` : '') + (cause ? (DATE?'&':'?') + 'cause=' + encodeURIComponent(cause) : '')); }
  catch (e) { toast('Could not open that property: ' + e.message); if (!B) goHome(); return; }
  if (id !== COURSE) { DATE = null; if (map) closeDrawer(); else sel = {};
    if (COURSE) { view = 'map'; document.querySelectorAll('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v === 'map')); } }
  COURSE = id; B = nb;
  DATE = B.date;
  COURSE_ROLE = B.course.role; ROLE = COURSE_ROLE === 'technician' ? 'tech' : (PREVIEW_TECH ? 'tech' : 'super'); applyRole();
  try { localStorage.setItem('fw-course:' + (USER?.username || ''), id); } catch(e) {}
  const sc = B.config.scenario;
  $('#scenBadge').innerHTML = sc ? `<span class="badge b-sim" title="${esc(sc.label)}">Demo scenario · ${B.date}</span>` : `<span class="badge b-live">${B.date}</span>`;
  $('#scen').textContent = sc ? sc.label + ' · scenario clock ' + fmtD(B.now) : (B.assets.length ? 'Your irrigation map · ' + B.assets.length + ' items' : 'Property setup — upload your irrigation CSV from the map (⬆ Upload CSV)');
  $('#scen').hidden = false;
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
  map.on('zoomend', applyZoom); map.on('zoomend moveend', declutter);
  map.on('click', onMapClick);
}
const LAYERS = [['holes','Holes & greens',1],['zones','Zones (by action)',1],['focus','Heads of selected zone',1],['cover','Head throw radius',1],['mainline','Mainline',1],
  ['control','Comm + 24 VAC wiring',0],['power','120 V supply',0],['devices','Pump, valves, controllers',1],['sensors','Soil sensors',1],['labels','Labels',1],['zonemeters','Field-valve flow sensors',0],['wo','Work orders',1],['overlay','Supplied drawing overlay',0]];
const vis = Object.fromEntries(LAYERS.map(l => [l[0], !!l[2]]));
function drawMap() {
  if (!map) initMap();
  Object.entries(L_).forEach(([k,l]) => { if (k !== 'sat') map.removeLayer(l); });
  for (const [k] of LAYERS) L_[k] = L.layerGroup();
  const c = B.course;
  // holes
  for (const h of B.holes) {
    L.polygon(h.green_poly, {color:'#e9ffe9', weight:1, opacity:.45, fillColor:'#4caf50', fillOpacity:.06, interactive:false}).addTo(L_.holes);
    L.polygon(h.tee_poly, {color:'#e9ffe9', weight:1, opacity:.35, fillOpacity:.04, interactive:false}).addTo(L_.holes);
    L.polyline(h.centerline, {color:'#fff', weight:1, dashArray:'4 6', opacity:.4, interactive:false}).addTo(L_.holes);
    L.marker(h.green, {opacity:0}).bindTooltip(String(h.number), {permanent:true, direction:'center', className:'lbl hole'}).on('click', () => select('hole', h.number)).addTo(L_.labels);
  }
  ZPOLY = {}; HBZ = {}; LBZ = {};
  for (const z of B.zones) {
    const r = recOf(z.id); const col = COL[r?.action] || COL.none;
    if (z.poly?.length > 2) ZPOLY[z.id] = L.polygon(z.poly, {color:col, weight:1.5, opacity:.55, fillColor:col, fillOpacity:.08}).on('click', e => { L.DomEvent.stop(e); if (reportMode) return onMapClick(e); select('zone', z.id); }).addTo(L_.zones);
  }
  const lineStyle = {comm_cable:{color:'#ff9b30',weight:2,dashArray:'6 4'}, control_wire:{color:'#ffe14d',weight:1.5,dashArray:'2 4'}, power_120v:{color:'#ff4d4d',weight:2,dashArray:'8 4'}};
  const grp = {mainline:'mainline', lateral:'laterals', comm_cable:'control', control_wire:'control', power_120v:'power'};
  const pick = a => e => { L.DomEvent.stop(e); if (reportMode) { reportMode = false; $('#map').classList.remove('picking'); return startReport(a.geom.type === 'Point' ? a.geom.coords : [+e.latlng.lat.toFixed(7), +e.latlng.lng.toFixed(7)], a.id); } select('asset', a.id); };
  for (const a of B.assets) {
    if (a.geom.type === 'Line') {
      if (a.geom.coords.length < 2) continue;
      if (a.kind === 'mainline') { // casing + core, width by pipe diameter, flow arrows
        const w = {8:6, 6:4.5, 4:3.5}[a.props.diameter_in] || 4;
        L.polyline(a.geom.coords, {color:'#06223d', weight:w+4, opacity:.85, lineCap:'round', lineJoin:'round'}).on('click', pick(a)).addTo(L_.mainline);
        L.polyline(a.geom.coords, {color:'#3fb0ff', weight:w, opacity:1, lineCap:'round', lineJoin:'round'}).on('click', pick(a)).addTo(L_.mainline);
        flowArrows(a.geom.coords).forEach(m => m.addTo(L_.mainline));
        continue;
      }
      if (a.kind === 'lateral') { if (a.zone) (LBZ[a.zone] = LBZ[a.zone] || []).push(a); continue; }  // drawn only for the focused zone
      L.polyline(a.geom.coords, lineStyle[a.kind]||{color:'#fff'}).on('click', pick(a)).addTo(L_[grp[a.kind]||'mainline']); continue;
    }
    const isHead = a.kind === 'rotor' || a.kind === 'spray';
    if (isHead && a.zone && B.zones.some(z => z.id === a.zone)) { (HBZ[a.zone] = HBZ[a.zone] || []).push(a); continue; }  // shown only when their zone is selected
    const r = a.zone ? recOf(a.zone) : null;
    const col = isHead ? (a.props.status && a.props.status !== 'ok' ? '#c23b2b' : (COL[r?.action] || '#ddd')) : a.kind === 'soil_sensor' ? '#b388ff' : '#ffd54d';
    const m = L.circleMarker(a.geom.coords, {radius: isHead ? 4 : 6.5, color: isHead ? '#ffffff' : '#0f2a1e', weight: isHead?1.5:2, fillColor: col, fillOpacity:1}).on('click', pick(a));
    m._fwHead = isHead;
    m.bindTooltip(a.label, {permanent:true, direction:'right', offset:[5,0], className:'lbl'+(isHead?'':' z')});
    m.addTo(L_[isHead ? 'devices' : a.kind === 'soil_sensor' ? 'sensors' : a.props.role === 'zone' ? 'zonemeters' : 'devices']);
  }
  drawWOPins(); updateWOBadge();
  drawOverlay();
  for (const [k] of LAYERS) if (vis[k]) L_[k].addTo(map);
  if (!map._fitted || map._fitted !== COURSE) {
    const pts = B.holes.flatMap(h => [h.tee, h.green]);
    pts.length ? map.fitBounds(pts, {padding:[30,30]}) : map.setView([c.lat, c.lng], 16);
    map._fitted = COURSE;
  }
  $('#layers').innerHTML = '<details><summary><b>Layers</b></summary>' + LAYERS.map(([k,n]) => `<label><input type="checkbox" data-l="${k}" ${vis[k]?'checked':''}>${n}</label>`).join('')
    + `<label style="margin-top:4px"><input type="checkbox" id="satChk" checked>Esri aerial basemap</label></details>`;
  $('#layers').onchange = e => { const k = e.target.dataset.l; if (e.target.id === 'satChk') return e.target.checked ? L_.sat.addTo(map) : map.removeLayer(L_.sat);
    vis[k] = e.target.checked; vis[k] ? L_[k].addTo(map) : map.removeLayer(L_[k]); declutter(); };
  $('#legend').innerHTML = `<details ${innerWidth>1100?'open':''}><summary><b>Legend</b></summary>
    <div class="lg-h">Zone status tonight</div>
    <div><i class="pt" style="background:${COL.Water}"></i>Water</div><div><i class="pt" style="background:${COL.Hold}"></i>Hold</div><div><i class="pt" style="background:${COL.Check}"></i>Check (missing data)</div>
    <div class="lg-h">Pipe</div>
    <div><i class="ln" style="height:6px;background:#3fb0ff;box-shadow:0 0 0 2px #06223d"></i>Mainline 8″</div><div><i class="ln" style="height:3px;background:#3fb0ff;box-shadow:0 0 0 2px #06223d"></i>Mainline 4″ <span class="note">› = flow</span></div>
    <div><i class="ln" style="height:2px;background:${COL.Water}"></i>Lateral (selected zone)</div>
    <div class="lg-h">Sprinkler heads (select a zone)</div><div>${headIcon(360, COL.Water, 0)}Full-circle head</div><div>${headIcon(180, COL.Water, -90)}Part-circle (arc faces turf)</div><div>${headIcon(360, "#c23b2b", 0)}Needs repair</div>
    <div class="lg-h">Control</div>
    <div><i style="border-color:#ff9b30;border-top-style:dashed"></i>Comm cable</div><div><i style="border-color:#ffe14d;border-top-style:dotted"></i>24 VAC</div><div><i style="border-color:#ff4d4d;border-top-style:dashed"></i>120 V</div>
    <div class="lg-h">Devices</div>
    <div><i class="pt" style="background:#ffd54d"></i>Pump / valve / controller</div><div><i class="pt" style="background:#b388ff"></i>Soil sensor</div>
    <div class="prov" style="display:block;margin-top:6px"><b>Holes & turf: OpenStreetMap</b> (ODbL). ${COURSE === 'um' ? '<b>Pipes, heads, wiring: simulated</b> until traced from the supplied drawings.' : B.assets.some(a => a.source === "CSV upload") ? '<b>Pipes, heads, wiring:</b> from your uploaded CSV, field-verify.' : '<b>Irrigation:</b> none yet. Upload your CSV.'}</div></details>`;
  applyZoom(); showFocus(focusZone, focusHead); setTimeout(declutter, 50);
}
let ZPOLY = {}, HBZ = {}, LBZ = {}, focusZone = null, focusHead = null;
function applyZoom() {
  if (!map || !B) return;
  const hint = $('#zhint'); if (hint) { hint.hidden = !!focusZone || view !== 'map'; hint.textContent = 'Click a zone (or a hole, then a zone) to see its sprinkler heads'; }
  const z = map.getZoom(); $('#map').classList.toggle('hd-small', z < 17.5); $('#map').classList.toggle('hd-nolbl', z < 18);
}
function headIcon(arc, col, rot, extra = '') { // disc in zone colour, lighter wedge = spray arc, dark centre = head
  const R = 10, wedge = arc >= 360 ? `<circle cx="12" cy="12" r="${R-2}" fill="#fff" opacity=".45"/>`
    : (() => { const a0 = -arc / 2 * Math.PI / 180, a1 = arc / 2 * Math.PI / 180, r = R - 2;
        return `<path d="M12 12 L${12 + r*Math.cos(a0)} ${12 + r*Math.sin(a0)} A${r} ${r} 0 ${arc > 180 ? 1 : 0} 1 ${12 + r*Math.cos(a1)} ${12 + r*Math.sin(a1)} Z" fill="#fff" opacity=".55" transform="rotate(${rot} 12 12)"/>`; })();
  return `<svg class="hico" width="24" height="24" viewBox="0 0 24 24" ${extra}><circle cx="12" cy="12" r="${R}" fill="${col}" stroke="#fff" stroke-width="2"/>${wedge}<circle cx="12" cy="12" r="2.4" fill="#06223d"/></svg>`;
}
function showFocus(zsel, hid) { // heads, laterals and throw circles of one zone (zone view) or every zone on a hole (hole view)
  focusZone = zsel || null; focusHead = hid || null;
  if (L_.focus) { L_.focus.clearLayers(); L_.cover.clearLayers(); } else return;
  const ids = !zsel ? [] : Array.isArray(zsel) ? zsel : [zsel];
  for (const [id, pg] of Object.entries(ZPOLY)) pg.setStyle(ids.length ? (ids.includes(id) ? {weight: ids.length > 1 ? 2 : 3, fillOpacity:.1, opacity:.95} : {weight:1, fillOpacity:.03, opacity:.25}) : {weight:1.5, fillOpacity:.08, opacity:.55});
  applyZoom();
  ids.forEach((zid, zi) => focusZoneLayers(zid, hid, zi * 8));
}
function focusZoneLayers(zid, hid, delay0) {
  const z = B.zones.find(z => z.id === zid), r = recOf(zid), col = COL[r?.action] || COL.none;
  for (const l of LBZ[zid] || []) if (l.geom.coords.length > 1) {
    L.polyline(l.geom.coords, {color:'#06223d', weight:6, opacity:.7, lineCap:'round', lineJoin:'round'}).addTo(L_.focus);
    L.polyline(l.geom.coords, {color:col, weight:3, opacity:1, lineCap:'round', lineJoin:'round'}).on('click', e => { L.DomEvent.stop(e); select('asset', l.id); }).addTo(L_.focus);
  }
  const heads = HBZ[zid] || [], c = z?.poly?.length ? L.polygon(z.poly).getBounds().getCenter() : null;
  heads.forEach((a, i) => {
    const bad = a.props.status && a.props.status !== 'ok', hc = bad ? '#c23b2b' : col, arc = +a.props.arc || 360;
    const rot = c ? Math.atan2(-(c.lat - a.geom.coords[0]), (c.lng - a.geom.coords[1]) * Math.cos(c.lat * Math.PI / 180)) * 180 / Math.PI : 0;
    if (a.props.radius_ft > 0) L.circle(a.geom.coords, {radius: a.props.radius_ft * 0.3048, color: hc, weight: 1, opacity: .5, fillColor: hc, fillOpacity: .07, interactive: false}).addTo(L_.cover);
    const lbl = a.props.station != null ? a.id : a.label;
    const m = L.marker(a.geom.coords, {zIndexOffset: a.id === hid ? 1000 : 500, riseOnHover: true, icon: L.divIcon({className: 'hd' + (a.id === hid ? ' on' : '') + (bad ? ' bad' : ''),
      html: `<div class="hd-pop" style="animation-delay:${(delay0 + Math.min(i, 30)) * 22}ms" data-hd="${a.id}">${headIcon(arc, hc, rot)}<span class="hd-l">${esc(lbl)}</span></div>`, iconSize: [24, 24], iconAnchor: [12, 12]})});
    m.bindTooltip(`<b>${esc(a.id)}</b> · ${esc(a.props.manufacturer||'')} ${esc(a.props.model||'Unknown')}<br>${arc}° arc · ${a.props.radius_ft ?? '?'} ft · ${a.props.rated_gpm ?? '?'} GPM @ ${a.props.rated_psi ?? '?'} psi<br>${esc(a.props.controller||'')} station ${a.props.station ?? '?'} · <b>${esc(a.props.status||'Unknown')}</b>`, {direction:'top', offset:[0,-12], className:'hd-tip'});
    m.on('click', e => { L.DomEvent.stop(e); if (reportMode) { reportMode = false; $('#map').classList.remove('picking'); return startReport(a.geom.coords, a.id); } select('asset', a.id); }).addTo(L_.focus);
  });
}
function flowArrows(coords) { // one chevron per pipe leg longer than 60 m, pointing downstream
  const out = [];
  for (let i = 0; i < coords.length - 1; i++) { const a = L.latLng(coords[i]), b = L.latLng(coords[i+1]); if (map.distance(a, b) < 60) continue;
    const mid = L.latLng((a.lat+b.lat)/2, (a.lng+b.lng)/2);
    const ang = Math.atan2(-(b.lat-a.lat), (b.lng-a.lng)*Math.cos(a.lat*Math.PI/180)) * 180 / Math.PI;
    out.push(L.marker(mid, {interactive:false, keyboard:false, icon:L.divIcon({className:'flow', html:`<i style="transform:rotate(${ang}deg)">&#x203A;</i>`, iconSize:[14,14], iconAnchor:[7,7]})})); }
  return out;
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
  sel = {type, id}; $('#v-map').classList.remove('nodrawer'); map.invalidateSize(); $('#legend details')?.removeAttribute('open');
  if (traceLayer) { map.removeLayer(traceLayer); traceLayer = null; }
  if (type !== 'wo') woClear(); if (type !== 'report' && reportPin) { map.removeLayer(reportPin); reportPin = null; }
  if (type === 'hole') { holeSel = id; const h = B.holes.find(h => h.number === id); const zids = holeZones(id); showFocus(zids);
    if (!keepView) map.fitBounds([h.green, ...h.green_poly, ...(h.tee_polys||[h.tee_poly]).flat(), ...h.centerline, ...zids.flatMap(z => (HBZ[z]||[]).map(a => a.geom.coords))], {padding:[30,30], maxZoom:19}); drawerHole(h); }
  if (type === 'zone') { const z = B.zones.find(z => z.id === id); showFocus(id); if (!keepView && z.poly?.length) map.fitBounds([...z.poly, ...(HBZ[id]||[]).map(a => a.geom.coords)], {padding:[70,70], maxZoom:19.5}); drawerZone(z); }
  if (type === 'wo') { const w = woById(id); if (!w) return; const a = w.asset_id && assetById(w.asset_id); showFocus(a?.zone && (a.kind==='rotor'||a.kind==='spray') ? a.zone : null, a?.id);
    if (!keepView) map.setView(w.coords, 19); woPulse(w); drawerWO(w); }
  if (type === 'asset') { const a = assetById(id); if (!a) return; showFocus(a.zone && (a.kind==='rotor'||a.kind==='spray'||a.kind==='lateral'||a.kind==='soil_sensor') ? a.zone : null, a.id); if (!keepView) a.geom.type==='Point' ? map.setView(a.geom.coords, Math.max(map.getZoom(), 19.5)) : map.fitBounds(a.geom.coords, {padding:[60,60]}); drawerAsset(a); }
  renderSide(); setTimeout(() => map.invalidateSize(), 10);
}
const closeBtn = '<button class="sm close" onclick="closeDrawer()">✕</button>';
function closeDrawer() { $('#v-map').classList.add('nodrawer'); sel = {}; woClear(); showFocus(null); if (traceLayer) map.removeLayer(traceLayer); setTimeout(()=>map.invalidateSize(),10); }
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
     <tr><td>Cycle / soak</td><td>${r.cycles?r.cycles.length+' × '+r.cycles[0]+' min, '+r.soak_min+' min soak':'—'} ${r.runoff_factor&&r.runoff_factor<1?`<div class="note">cycle depth ×${r.runoff_factor} for runoff risk: ${(r.runoff_notes||[]).map(esc).join('; ')}</div>`:''}</td></tr>
     <tr><td>Estimated gallons</td><td><b>${num(r.gallons)}</b><div class="note">${esc(r.method||'')}${r.alt_gallons!=null?` · area method ${num(r.alt_gallons)} (${r.discrepancy_pct>0?'+':''}${r.discrepancy_pct}%)`:''}</div></td></tr>
     <tr><td>Proposed window</td><td>${pl ? pl.cycles.map(c=>fmtT(c.start)+'–'+fmtT(c.end)).join(', ') : un ? `<span class="badge Unscheduled">Unscheduled</span><div class="note">${esc(un.constraint)}</div>` : '—'}</td></tr>
     <tr><td>Rate source</td><td>${esc(r.rate_source||'Unknown')}</td></tr>
     ${r.pressure ? `<tr><td>Operating pressure</td><td>${r.pressure.operating_psi} psi (${esc(r.pressure.source)}) vs ${r.pressure.reference_psi} psi reference → flow ×${r.pressure.flow_factor}${r.pressure.notes.map(n=>`<div class="note" style="color:var(--check)">${esc(n)}</div>`).join('')}</td></tr>` : ''}</table>` : ''}
   ${r.missing.length?`<div class="warn" style="margin-top:8px"><b>Missing / degraded inputs</b>${r.missing.map(m=>`<div>• ${esc(m)}</div>`).join('')}</div>`:''}
   <div class="note" style="margin-top:6px">Sources: ${r.sources.map(esc).join(' · ')} · computed ${fmtD(r.computed_at)}</div>
  </div>`;
}
const holeZones = n => B.zones.filter(z => z.holes.some(x => x.hole === n)).map(z => z.id);
function drawerHole(h) {
  const rs = B.recs.filter(r => r.holes.some(x => x.hole === h.number));
  const zids = holeZones(h.number), nHeads = zids.reduce((s, z) => s + (HBZ[z]||[]).length, 0), nLat = zids.reduce((s, z) => s + (LBZ[z]||[]).length, 0);
  $('#drawer').innerHTML = closeBtn + `<div class="sec"><h2>Hole ${h.number} · Par ${h.par}</h2><div class="sub">${esc(h.placement)}</div>
   <div class="kpis" style="margin-top:8px"><div class="kpi"><b>${rs.length}</b><span>zones</span></div><div class="kpi"><b>${num(B.usage.by_hole[h.number]||0)}</b><span>gal projected (shared zones split by area)</span></div>
   <div class="kpi"><b>${nHeads}</b><span>heads shown</span></div><div class="kpi"><b>${nLat}</b><span>laterals shown</span></div></div>
   <div class="note" style="margin-top:6px">Every lateral and head on this hole is on the map, coloured by its zone's call tonight. Tap a head for its model, arc, throw and station; tap a zone to see only that zone.</div></div>
   <div class="sec"><h3>Zones today</h3>${rs.map(r => `<div class="zl" data-z="${r.zone_id}"><span class="badge ${r.action}">${r.action}</span><div class="nm"><b>${esc(r.zone)}</b><small>${esc(r.reason)}</small></div><span class="sub">${r.gross_in!=null&&r.action==='Water'?r.gross_in+'″':''}</span></div>`).join('')}</div>`;
  $('#drawer').onclick = e => { const z = e.target.closest('[data-z]'); if (z) select('zone', z.dataset.z); };
}
function drawerZone(z) {
  const r = recOf(z.id); const heads = B.assets.filter(a => a.zone === z.id && (a.kind==='rotor'||a.kind==='spray'));
  $('#drawer').innerHTML = closeBtn + `<div class="sec"><h2>${esc(z.name)}</h2><div class="sub">${z.id} · ${z.kind} · ${esc(z.turf)} · ${heads.length} heads · ${num(z.area_sqft)} sq ft
    ${z.holes.length>1?'<br><b>Shared zone</b>: '+z.holes.map(h=>'hole '+h.hole+' ('+h.share*100+'%)').join(', '):''}</div>
    ${(fz => fz ? `<div class="card" style="margin-top:8px;border-left:5px solid ${fz.state === 'ok' ? '#2f8a52' : fz.state === 'high' ? '#c23b2b' : '#c27a06'}"><b>Flow at the field valve (${esc(fz.meter)})</b>: ${fz.measured_gpm} GPM measured vs ${fz.expected_gpm} expected from its heads (${fz.pct > 0 ? '+' : ''}${fz.pct}%). ${fz.state === 'high' ? '<b>Likely leak inside this zone</b>: broken head, swing joint or lateral.' : fz.state === 'low' ? '<b>Low flow</b>: plugged nozzle, head not popping up, valve not fully open or low pressure.' : 'Normal.'} <a href="#" data-goleak="1">Leak check</a></div>` : '')((B.flow_balance?.zones || []).find(x => x.zone === z.id))}
   ${recCard(r)}
   <div class="tabs"><button class="sm on" data-t="bal">Water balance</button><button class="sm" data-t="ovr">Override</button><button class="sm" data-t="log">Log data</button><button class="sm" data-t="set">Settings</button><button class="sm" data-t="hist">History</button></div>
   <div id="ztab"></div></div>
   <div class="sec"><h3>Sprinkler heads · ${heads.length}</h3>${heads.length ? `<div class="note" style="margin-bottom:6px">Shown on the map with their spray arc and throw radius. Hover a row to find it; click to open it.</div>
     <table class="htab"><tr><th>Head</th><th>Model</th><th>Arc</th><th>Throw</th><th>GPM</th><th>Status</th></tr>${heads.map(a=>`<tr data-a="${a.id}" data-hl="${a.id}"><td><b>${esc(a.id)}</b></td><td>${esc(a.props.model||'Unknown')}</td><td>${a.props.arc??'?'}°</td><td>${a.props.radius_ft??'?'} ft</td><td>${a.props.rated_gpm??'?'}</td><td><span class="badge ${a.props.status==='ok'?'Hold':'Unscheduled'}">${esc(a.props.status||'Unknown')}</span></td></tr>`).join('')}</table>
     <div class="note">${heads.reduce((s,a)=>s+(+a.props.rated_gpm||0),0).toFixed(1)} GPM rated if all ran together · ${esc(z.gpm_source||'')}</div>` : '<span class="note">None mapped</span>'}</div>`;
  $('#drawer').onmouseover = e => { const t = e.target.closest('[data-hl]'); document.querySelectorAll('.hd-pop.hl').forEach(x => x.classList.remove('hl')); if (t) document.querySelector(`.hd-pop[data-hd="${CSS.escape(t.dataset.hl)}"]`)?.classList.add('hl'); };
  const tabs = {
    bal: () => balanceChart(z, r) + `<details class="ctable"><summary>Daily table</summary><table><tr><th>Day</th><th>ETc</th><th>Rain (src)</th><th>Net irr.</th><th>Stored</th></tr>${(r.trail||[]).map(t=>`<tr><td>${t.date.slice(5)}</td><td>${t.et_c??'?'}</td><td>${t.rain??'Unknown'} ${t.rain_src?`<span class="note">${t.rain_src}</span>`:''}</td><td>${t.net_irr??'<b style="color:var(--check)">Unknown</b>'}</td><td>${Math.round(t.frac*100)}%</td></tr>`).join('')}</table></details>
      <div class="note">Anchor: ${esc(z.anchor?.source||'none')} (${z.anchor?Math.round(z.anchor.frac*100)+'%':''}). Forecast (timing only, never credited): ${r.forecast?`${r.forecast.rain_in} in @ ${Math.round(r.forecast.prob*100)}%`:'none'}.</div>`,
    ovr: () => `<form class="f" id="ovf"><label>Gross depth (in)</label><input name="gross_in" type="number" step="0.01" placeholder="${r.gross_in??''}"><label>or Runtime (min)</label><input name="runtime_min" type="number" step="0.5" placeholder="${r.runtime_min??''}">
      <label>Why (required)</label><input name="why" required placeholder="e.g. wilt seen on back-left; hand-watered at 2pm"><label>Who</label><input name="who" value="superintendent"><p><button class="pri">Save override & recalculate</button></p></form>`,
    log: () => `<form class="f" id="logf"><label>Type</label><select name="type"><option value="moisture">Moisture reading (handheld VWC)</option><option value="rain">Observed rain</option><option value="irrigation">Actual irrigation run</option><option value="no_water">Explicit no-watering</option></select>
      <label>Date (day the event happened)</label><input name="date" type="date" value="${prevDay(B.date)}"><label>Value — VWC % / rain in / gross in</label><input name="value" type="number" step="0.01">
      <label>Note</label><input name="why"><p><button class="pri">Save & recalculate</button></p><div class="note">Moisture readings are timestamped at the scenario clock and treated as calibrated handheld TDR (wp 6%, fc 24% for sand greens).</div></form>`,
    set: () => `<form class="f" id="setf">${[['precip_rate_in_hr','Calibrated precip rate (in/hr)'],['efficiency','Application efficiency (0–1)'],['trigger','Moisture trigger (fraction)'],['refill','Refill target (fraction)'],['root_depth_in','Effective root depth (in)'],['awc_in_per_in','Available water (in/in)'],['kc','Turf coefficient Kc'],['max_daily_gross_in','Max daily gross (in)'],['soak_min','Soak (min)'],['slope_pct','Slope %'],['gpm','Calibrated zone GPM'],['operating_psi','Operating pressure at heads (psi; blank = course default)']].map(([k,l])=>`<label>${l}</label><input name="${k}" type="number" step="any" value="${z[k]??''}">`).join('')}
      <label>Slope source</label><input name="slope_source" value="${esc(z.slope_source||'')}"><p><button class="pri">Save settings & recalculate</button></p></form>`,
    hist: () => `<table><tr><th>When</th><th>Result</th><th>Cause / why changed</th></tr>${(r.history||[]).slice().reverse().map(h=>`<tr><td>${fmtD(h.at)}</td><td><span class="badge ${h.action}">${h.action}</span> ${h.gross_in??''}</td><td>${esc(h.cause)}<div class="note">${h.why.map(esc).join('; ')}</div></td></tr>`).join('')}</table>
      <h3 style="margin-top:10px">Audit</h3>${B.overrides.filter(o=>o.zone_id===z.id).map(o=>`<div class="note">${fmtD(o.at)} · ${esc(o.who)}: ${esc(o.why)} ${o.gross_in!=null?'gross→'+o.gross_in:''}${o.runtime_min!=null?' runtime→'+o.runtime_min:''}</div>`).join('')||'<span class="note">No overrides</span>'}`,
  };
  const show = t => { $('#ztab').innerHTML = tabs[t](); $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.t===t)); bindZoneForms(z, r); };
  $('#drawer').onclick = e => { const t = e.target.closest('[data-t]'); if (t) show(t.dataset.t); const a = e.target.closest('[data-a]'); if (a) select('asset', a.dataset.a); };
  show('bal');
}

const dayMs = d => new Date(d + 'T12:00:00').getTime();
const fmtDay = ms => new Date(ms).toLocaleDateString('en-US', {month:'short', day:'numeric'});
function balanceChart(z, r) {
  if (r.frac == null) return '<p class="note">Stored water Unknown — no chart.</p>';
  const tr = r.trail || [], pts = [], rng = [];
  if (z.anchor) { pts.push([dayMs(z.anchor.date), z.anchor.frac * 100]); rng.push([dayMs(z.anchor.date), z.anchor.frac*100, z.anchor.frac*100]); }
  for (const t of tr) { pts.push([dayMs(t.date), t.frac * 100]); rng.push([dayMs(t.date), (t.lo ?? t.frac) * 100, (t.hi ?? t.frac) * 100]); }
  const now = dayMs(B.date); pts.push([now, r.frac * 100]); rng.push([now, (r.lo ?? r.frac) * 100, (r.hi ?? r.frac) * 100]);
  const series = [{name:'Stored water', color:'#1f6fd6', pts, dots:true}];
  if (r.action === 'Water' && r.gross_in) { const after = Math.min(100, (r.frac + r.gross_in * z.efficiency / r.taw_in) * 100);
    series.push({name:'After tonight (projected)', color:'#1f6fd6', dash:'4 4', pts:[[now, r.frac*100], [now + 864e5, after]], dots:true}); }
  const refs = [{y: r.trigger*100, label:`trigger ${Math.round(r.trigger*100)}%`}, {y: r.refill*100, label:`refill ${Math.round(r.refill*100)}%`}];
  if (z.critical) refs.push({y: z.critical*100, label:`critical ${Math.round(z.critical*100)}%`});
  const wide = rng.some(p => p[2] - p[1] > 1);
  return lineChart({title:`${z.name} — stored water, % of ${r.taw_in} in available`, series, refs, range: wide ? {pts: rng, color:'#c27a06', label:'possible range from missing data'} : null,
    ymin:0, ymax:100, yticks:[0,25,50,75,100], yfmt: v => Math.round(v) + '%', xfmt: fmtDay, xticks: [...new Set(series.flatMap(s=>s.pts.map(p=>p[0])))], w:420, h:190, mr:70,
    tipExtra: x => { const t = tr.find(t => dayMs(t.date) === x); return t ? `<div class="note">ETc −${t.et_c ?? '?'}″ · rain +${t.rain ?? '?'}″ · irrigation +${t.net_irr ?? 'Unknown'}″</div>` : (x === now ? `<div class="note">${esc(r.sources?.[0]||'')}</div>` : ''); } })
    + (wide ? '<div class="note"><span class="swatch" style="background:#c27a0640"></span> shaded = range the missing inputs allow</div>' : '') + budgetBars(tr);
}
function budgetBars(tr) { // daily water in (+) vs out (−), inches — one axis
  if (!tr.length) return '';
  const W = 420, H = 120, m = {l:44, r:10, t:10, b:22}, mx = Math.max(0.1, ...tr.map(t => Math.max(t.et_c||0, (t.rain||0) + (t.net_irr||0)))) * 1.15;
  const Y = v => m.t + (mx - v) / (2*mx) * (H - m.t - m.b), bw = Math.min(36, (W - m.l - m.r) / tr.length / 2.2);
  let g = [mx, mx/2, 0, -mx/2, -mx].map(v => `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(v)}" y2="${Y(v)}" class="${v===0?'ca':'cg'}"/><text x="${m.l-6}" y="${Y(v)+4}" text-anchor="end" class="ct">${v>0?'+':''}${v.toFixed(2)}</text>`).join('');
  tr.forEach((t, i) => { const cx = m.l + (i + .5) * (W - m.l - m.r) / tr.length;
    const r_ = t.rain || 0, ir = t.net_irr; let y = Y(0);
    const seg = (v, col, lbl) => { if (!v) return ''; const h = Y(0) - Y(v); y -= h; return `<rect x="${cx-bw-1}" y="${y+1}" width="${bw}" height="${Math.max(0,h-2)}" rx="3" fill="${col}"><title>${lbl} +${v}″</title></rect>`; };
    g += seg(r_, '#7b61c9', 'Rain (' + (t.rain_src||'') + ')') + (ir == null ? `<rect x="${cx-bw-1}" y="${Y(0)-18}" width="${bw}" height="18" fill="url(#hatch)" stroke="#c27a06"><title>Irrigation unknown — not assumed zero</title></rect><text x="${cx-bw/2-1}" y="${Y(0)-22}" text-anchor="middle" class="cl">?</text>` : seg(ir, '#1f6fd6', 'Net irrigation'));
    if (t.et_c != null) g += `<rect x="${cx+1}" y="${Y(0)+1}" width="${bw}" height="${Math.max(0, Y(-t.et_c)-Y(0)-1)}" rx="3" fill="#c0563a"><title>Turf ET −${t.et_c}″</title></rect>`;
    g += `<text x="${cx}" y="${H-6}" text-anchor="middle" class="ct">${fmtDay(dayMs(t.date))}</text>`; });
  return `<figure class="chart"><figcaption>Daily water budget, inches (in above the line, out below)</figcaption>
    <div class="clg"><span><i class="sq" style="background:#7b61c9"></i>Observed rain</span><span><i class="sq" style="background:#1f6fd6"></i>Net irrigation</span><span><i class="sq" style="background:#c0563a"></i>Turf ET (ET₀ × Kc)</span><span><i class="hb"></i>Unknown</span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="daily water budget">${g}</svg></figure>`;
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
  const rows = ['manufacturer','model','type','nozzle','arc','radius_ft','rated_gpm','rated_psi','controller','station','status','size','material','spec','wiring','supply','rated_gpm','type','note','location','size_in','max_gpm','k_factor','baseline_psi','low_alert_psi','high_alert_psi'];
  const props = [...new Set(rows)].filter(k => k in a.props).map(k => `<tr><td>${k.replaceAll('_',' ')}</td><td>${esc(a.props[k] ?? 'Unknown')}</td></tr>`).join('');
  const last = (a.service||[]).slice(-1)[0];
  $('#drawer').innerHTML = closeBtn + `<div class="sec"><h2>${esc(a.label)}</h2><div class="sub">${a.kind.replace('_',' ')} · ${a.id}${a.zone?' · zone '+a.zone:''}</div>
   <div class="prov" style="margin:6px 0">Source: <b>${esc(a.source)}</b> · verification: ${esc(a.verification)}</div>
   ${(fz => fz ? `<div class="card" style="margin:8px 0;border-left:5px solid ${fz.state === 'ok' ? '#2f8a52' : fz.state === 'high' ? '#c23b2b' : '#c27a06'}"><b>Last run ${fmtT(fz.from)}–${fmtT(fz.to)}</b>: ${fz.measured_gpm} GPM vs ${fz.expected_gpm} its heads should draw (${fz.pct > 0 ? '+' : ''}${fz.pct}%) · ${fz.state === 'ok' ? 'normal' : fz.state === 'high' ? 'likely leak in the zone' : 'low flow'}. <a href="#" data-goleak="1">Leak check</a></div>` : '')(a.props.role === 'zone' && (B.flow_balance?.zones || []).find(x => x.meter === a.id))}
   ${shut?`<div class="card" style="margin:8px 0"><b>Upstream shutoff:</b> <a href="#" data-a="${shut.id}">${shut.id}</a> · ${esc(shut.props.type)}<div class="note">Last repair: ${last?fmtD(last.at)+' — '+esc(last.action):'none on record'}</div></div>`:''}
   <table class="kv">${props}</table></div>
   <div class="sec"><h3>Hydraulic trace (water → ${a.kind==='rotor'?'head':'asset'})</h3>${hy.slice().reverse().map(x=>`<div class="zl" data-a="${x.id}"><span class="chip">${x.kind.replace('_',' ')}</span><span class="nm">${esc(x.label)}</span></div>`).join('')}
   ${ct.length?`<h3 style="margin-top:10px">Control trace (independent)</h3>${ct.map(x=>`<div class="zl" data-a="${x.id}"><span class="chip">${x.kind.replace('_',' ')}</span><span class="nm">${esc(x.label)}<small>${esc(x.props.spec||x.props.wiring||'')}</small></span></div>`).join('')}`:''}</div>
   <div class="sec"><h3>Service history</h3>${(a.service||[]).map(s=>`<div class="note">${fmtD(s.at)} · ${esc(s.who)} · ${esc(s.action)} ${s.status?'→ '+esc(s.status):''} ${esc(s.notes||'')} ${s.photo?`<a href="${s.photo}" target="_blank">photo</a>`:''}</div>`).join('')||'<div class="note">No service records</div>'}
   ${ROLE === 'super' ? `<p><button class="pri" data-report="${a.id}">⚠ Report a problem with ${esc(a.id)}</button></p>` : ''}
   ${woOf(a.id).map(w => `<div class="card wo-mini" data-wo="${w.id}"><span class="badge ${WO_ST[w.status][1]}">${WO_ST[w.status][0]}</span> <b>${w.id}</b> ${esc(w.title)}</div>`).join('')}
   ${serviceForm(a.id)}</div>
   <div class="sec"><h3>Edit history</h3>${(a.history||[]).map(h=>`<div class="note">${fmtD(h.at)} · ${esc(h.who)}: ${esc(h.what)}</div>`).join('')||'<div class="note">Unchanged since seed</div>'}</div>`;
  $('#drawer').onclick = e => { const r = e.target.closest('[data-report]'); if (r) return startReport(a.geom.type === 'Point' ? a.geom.coords : null, a.id);
    const w = e.target.closest('[data-wo]'); if (w) return select('wo', w.dataset.wo);
    const x = e.target.closest('[data-a]'); if (x) { e.preventDefault(); select('asset', x.dataset.a); } };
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
  if (reportMode) { reportMode = false; $('#map').classList.remove('picking'); return startReport([+e.latlng.lat.toFixed(7), +e.latlng.lng.toFixed(7)], null); }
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
   <div class="imgview" id="imgv"><img src="${d.src}" id="ovImg" onerror="this.parentNode.innerHTML='<div class=warn>Drawing file not found. Copy the supplied scans into <code>private/</code> on this machine (they are kept out of version control): <code>um-irrigation-asbuilt-1992.jpg</code>, <code>um-irrigation-clute-1995.jpg</code>.</div>'">${o.gcps.map((p,i)=>`<div class="gcp" style="left:${p.u/d.w*100}%;top:${p.v/d.h*100}%">${i+1}</div>`).join('')}</div>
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

/* ---------------- charts (SVG, one y-axis each, hover crosshair + tooltip) ---------------- */
const CHARTS = {};
let chartSeq = 0;
function niceTicks(min, max, n = 4) {
  const span = max - min || 1, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => span / s <= n) || step0;
  const out = []; for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(6)); return out;
}
function lineChart(o) {
  const id = 'ch' + (++chartSeq), W = o.w || 560, H = o.h || 200, m = {l: 44, r: o.mr ?? 16, t: 12, b: 26};
  const xs = o.series.flatMap(s => s.pts.map(p => p[0])), ys = o.series.flatMap(s => s.pts.map(p => p[1])).filter(v => v != null);
  const x0 = o.xmin ?? Math.min(...xs), x1 = o.xmax ?? Math.max(...xs);
  const y0 = o.ymin ?? Math.min(0, ...ys, ...(o.refs||[]).map(r => r.y)), y1 = o.ymax ?? Math.max(...ys, ...(o.refs||[]).map(r => r.y)) * 1.08;
  const X = v => m.l + (v - x0) / ((x1 - x0) || 1) * (W - m.l - m.r), Y = v => H - m.b - (v - y0) / ((y1 - y0) || 1) * (H - m.t - m.b);
  const yt = o.yticks || niceTicks(y0, y1), xt = o.xticks || niceTicks(x0, x1, 5);
  let g = '';
  for (const b of o.bands || []) g += `<rect x="${X(Math.max(b.x0,x0))}" y="${m.t}" width="${Math.max(0, X(Math.min(b.x1,x1)) - X(Math.max(b.x0,x0)))}" height="${H-m.t-m.b}" fill="${b.fill||'url(#hatch)'}"><title>${esc(b.label||'')}</title></rect>`
    + (b.label && b.show ? `<text x="${X(Math.max(b.x0,x0))+4}" y="${m.t+11}" class="cl">${esc(b.label)}</text>` : '');
  for (const v of yt) g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(v)}" y2="${Y(v)}" class="cg"/><text x="${m.l-6}" y="${Y(v)+4}" text-anchor="end" class="ct">${o.yfmt ? o.yfmt(v) : v}</text>`;
  for (const v of xt) g += `<text x="${X(v)}" y="${H-8}" text-anchor="middle" class="ct">${o.xfmt ? o.xfmt(v) : v}</text>`;
  g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(y0)}" y2="${Y(y0)}" class="ca"/>`;
  for (const r of o.refs || []) g += `<line x1="${m.l}" x2="${W-m.r}" y1="${Y(r.y)}" y2="${Y(r.y)}" class="cr" ${r.dash===false?'':'stroke-dasharray="5 4"'}/><text x="${W-m.r-4}" y="${Y(r.y)-4}" text-anchor="end" class="cl">${esc(r.label)}</text>`;
  if (o.range && o.range.pts.length > 1) { const rp = o.range.pts; g += `<path d="M${rp.map(p=>`${X(p[0])},${Y(p[2])}`).join('L')}L${rp.slice().reverse().map(p=>`${X(p[0])},${Y(p[1])}`).join('L')}Z" fill="${o.range.color}" opacity=".16"><title>${esc(o.range.label||'range')}</title></path>`; }
  if (o.yband) g += `<line x1="${X(o.yband.x)}" x2="${X(o.yband.x)}" y1="${Y(o.yband.lo)}" y2="${Y(o.yband.hi)}" stroke="${o.yband.color}" stroke-width="8" stroke-linecap="round" opacity=".25"><title>uncertainty</title></line>`;
  for (const s of o.series) {
    const pts = s.pts.filter(p => p[1] != null); if (!pts.length) continue;
    let d = ''; pts.forEach((p, i) => { d += i ? (s.step ? `H${X(p[0])}V${Y(p[1])}` : `L${X(p[0])},${Y(p[1])}`) : `M${X(p[0])},${Y(p[1])}`; });
    if (s.area) g += `<path d="${d}V${Y(y0)}H${X(pts[0][0])}Z" fill="${s.color}" opacity=".14"/>`;
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" ${s.dash?`stroke-dasharray="${s.dash}"`:''} stroke-linejoin="round"/>`;
    if (s.dots) for (const p of pts) g += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="4" fill="${s.color}" stroke="#fff" stroke-width="2"/>`;
    if (s.label) { const p = pts[pts.length-1]; g += `<text x="${Math.min(X(p[0])+6, W-m.r-2)}" y="${Y(p[1])-6}" class="cl" ${X(p[0])+6>W-m.r-60?'text-anchor="end"':''}>${esc(s.name)}</text>`; }
  }
  CHARTS[id] = {o, X, Y, m, W, H, x0, x1};
  const legend = o.series.length > 1 ? `<div class="clg">${o.series.map(s => `<span><i style="border-top:2px ${s.dash?'dashed':'solid'} ${s.color}"></i>${esc(s.name)}</span>`).join('')}${(o.bands||[]).length&&o.bandLegend?`<span><i class="hb"></i>${esc(o.bandLegend)}</span>`:''}</div>` : (o.bandLegend ? `<div class="clg"><span><i class="hb"></i>${esc(o.bandLegend)}</span></div>` : '');
  return `<figure class="chart">${o.title?`<figcaption>${esc(o.title)}</figcaption>`:''}${legend}
    <div class="cwrap"><svg viewBox="0 0 ${W} ${H}" data-chart="${id}" role="img" aria-label="${esc(o.title||'chart')}"><defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#eef1ee"/><line x1="0" y1="0" x2="0" y2="6" stroke="#c9d1cb" stroke-width="2"/></pattern></defs>${g}
    <line class="xh" y1="${m.t}" y2="${H-m.b}" x1="0" x2="0" visibility="hidden"/><rect x="${m.l}" y="${m.t}" width="${W-m.l-m.r}" height="${H-m.t-m.b}" fill="transparent" class="hit"/></svg><div class="ctip" hidden></div></div>
    ${o.table ? `<details class="ctable"><summary>Table view</summary>${o.table}</details>` : ''}</figure>`;
}
document.addEventListener('mousemove', e => {
  const svg = e.target.closest && e.target.closest('svg[data-chart]'); document.querySelectorAll('.ctip:not(.gtip)').forEach(t => { if (!svg || !svg.parentNode.contains(t)) t.hidden = true; });
  if (!svg) return; const c = CHARTS[svg.dataset.chart]; if (!c) return;
  const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * c.W;
  if (px < c.m.l || px > c.W - c.m.r) return;
  const xv = c.x0 + (px - c.m.l) / (c.W - c.m.l - c.m.r) * (c.x1 - c.x0);
  const all = [...new Set(c.o.series.flatMap(s => s.pts.map(p => p[0])))].sort((a,b)=>a-b);
  const near = all.reduce((b, v) => Math.abs(v - xv) < Math.abs(b - xv) ? v : b, all[0]);
  const xh = svg.querySelector('.xh'); xh.setAttribute('visibility', 'visible'); xh.setAttribute('x1', c.X(near)); xh.setAttribute('x2', c.X(near));
  const val = s => { if (s.step) { let v = null; for (const p of s.pts) if (p[0] <= near) v = p[1]; return v; } const p = s.pts.find(p => p[0] === near); return p ? p[1] : null; };
  const rows = c.o.series.map(s => [s, val(s)]).filter(([, v]) => v != null);
  const band = (c.o.bands||[]).find(b => near >= b.x0 && near < b.x1);
  const tip = svg.parentNode.querySelector('.ctip'); tip.hidden = false;
  tip.innerHTML = `<b>${c.o.xfmt ? c.o.xfmt(near) : near}</b>${rows.map(([s, v]) => `<div><i style="background:${s.color}"></i>${esc(s.name)} <b>${c.o.yfmt ? c.o.yfmt(v) : v}</b></div>`).join('')}${band?`<div class="note">${esc(band.label)}</div>`:''}${c.o.tipExtra?c.o.tipExtra(near):''}`;
  const left = c.X(near) / c.W * r.width; tip.style.left = Math.min(left + 12, r.width - tip.offsetWidth - 4) + 'px';
});
const tbl = (head, rows) => `<table><tr>${head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
const hhmm = ms => fmtT(new Date(ms).toISOString());

/* ---------------- views ---------------- */
$('#nav').onclick = e => { const b = e.target.closest('button'); if (!b) return; view = b.dataset.v; $$('#nav button').forEach(x => x.classList.toggle('on', x===b)); renderView(); };
function renderView() {
  $$('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + view));
  if (!B) return;
  if (view === 'map') setTimeout(() => map.invalidateSize(), 20);
  ({plan:renderPlan, cal:renderCal, sensors:renderSensors, hyd:renderHyd, wo:renderWO, alerts:renderAlerts, imports:renderImports, field:renderField, about:renderAbout}[view] || (()=>{}))();
}
function pumpChart(p) { // planned GPM through the night vs pump limit, blocked windows hatched
  const t0 = new Date(p.window.start).getTime(), t1 = new Date(p.window.end).getTime(), step = 5 * 60000, pts = [];
  const cyc = p.placements.flatMap(pl => pl.cycles.map(c => [new Date(c.start).getTime(), new Date(c.end).getTime(), pl.gpm || 0, pl.zone_id]));
  for (let t = t0; t <= t1; t += step) pts.push([t, Math.round(cyc.filter(c => c[0] <= t && t < c[1]).reduce((s, c) => s + c[2], 0))]);
  const bands = p.blackouts.map(b => ({x0: new Date(b.start).getTime(), x1: new Date(b.end).getTime(), label: b.reason}));
  const hours = []; for (let t = t0; t <= t1; t += 3600000) hours.push(t);
  return lineChart({title:'Planned pump load through the night (GPM)', series:[{name:'Planned flow', color:'#1f6fd6', step:true, area:true, pts}],
    refs:[{y:p.pump_gpm, label:`pump limit ${p.pump_gpm} GPM`, dash:false}], bands, bandLegend:'Blocked (play, mowing, wind)', ymin:0, ymax: Math.max(p.pump_gpm * 1.15, ...pts.map(q=>q[1])),
    xfmt: hhmm, xticks: hours, yfmt: v => Math.round(v), w: 1000, h: 190,
    tipExtra: x => { const on = cyc.filter(c => c[0] <= x && x < c[1]).map(c => c[3]); return on.length ? `<div class="note">Running: ${on.join(', ')}</div>` : ''; },
    table: tbl(['Time','Planned GPM'], pts.filter((q,i)=>i%6===0).map(q=>[hhmm(q[0]), q[1]])) });
}
function flowCharts() { // telemetry vs controller intent, alert windows marked
  const tel = B.telemetry.filter(t => t.expected_gpm != null).sort((a,b) => a.ts.localeCompare(b.ts)); if (!tel.length) return '';
  const tol = (HYD().flow_tolerance_pct || 25) / 100;
  const T = t => new Date(t.ts).getTime(), bands = [];
  const add = (cond, label, fill) => { let st = null; tel.forEach((t, i) => { const on = cond(t); if (on && st == null) st = T(t); if ((!on || i === tel.length-1) && st != null) { bands.push({x0: st, x1: on ? T(t) + 3e5 : T(t), label, fill, show:true}); st = null; } }); };
  add(t => t.expected_gpm === 0 && t.gpm > 5, 'Off-cycle flow', '#c23b2b22');
  add(t => t.expected_gpm > 0 && Math.abs(t.gpm - t.expected_gpm) / t.expected_gpm > tol, 'Abnormal flow', '#c27a0626');
  const hours = []; for (let t = Math.ceil(T(tel[0]) / 36e5) * 36e5; t <= T(tel[tel.length-1]); t += 2 * 36e5) hours.push(t);
  const flow = lineChart({title:'FM-1 flow vs controller intent (GPM) — night 14→15 Jul', series:[
      {name:'Measured', color:'#1f6fd6', pts: tel.map(t => [T(t), t.gpm]), label:true},
      {name:'Expected from active zones', color:'#5b6b62', dash:'5 4', pts: tel.map(t => [T(t), t.expected_gpm])}],
    bands, ymin:0, xfmt: hhmm, xticks: hours, yfmt: v => Math.round(v), w: 1000, h: 210, mr: 80,
    table: tbl(['Time','Measured GPM','Expected GPM','PSI'], tel.filter((t,i)=>i%3===0).map(t=>[hhmm(T(t)), t.gpm, t.expected_gpm, t.psi])) });
  const pl = psiLimits(assetById('PT-1')?.props || {});
  const psi = lineChart({title:'PT-1 pressure (psi)', series:[{name:'Pressure', color:'#5b3fa0', pts: tel.map(t => [T(t), t.psi])}],
    refs:[{y:pl.base, label:`baseline ${pl.base} psi`}, {y:pl.lo, label:`alert below ${pl.lo} psi`}, ...(pl.hi && pl.hi <= 90 ? [{y:pl.hi, label:`alert above ${pl.hi} psi`}] : [])], bands: bands.map(b => ({...b, show:false})), ymin:40, ymax:90, xfmt: hhmm, xticks: hours, w: 1000, h: 150, mr: 80 });
  return `<div class="card" style="margin:10px 0">${flow}${psi}<div class="note">Shaded: red = flow with no zone scheduled (after the ${HYD().drain_down_min}-min drain-down allowance); amber = measured differs from intent by more than ${HYD().flow_tolerance_pct}%. Limits are set on the Hydraulics tab. Simulated telemetry.</div></div>`;
}
const dl = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], {type:'text/csv'})); a.download = name; a.click(); };
const spark = (vals) => { if (!vals?.length) return ''; const mn = Math.min(...vals), mx = Math.max(...vals), w = 80, h = 22;
  return `<svg class="spark" width="${w}" height="${h}"><polyline fill="none" stroke="#2f8a52" stroke-width="2" points="${vals.map((v,i)=>`${i/(vals.length-1)*w},${h-2-(mx===mn?h/2:(v-mn)/(mx-mn)*(h-4))}`).join(' ')}"/></svg>`; };
function renderSensors() {
  const now = new Date(B.now);
  const rows = B.readings.map(r => { const age = (now - new Date(r.ts))/3.6e6; const st = age > 12 ? 'stale' : 'fresh';
    return `<tr><td><b>${r.id}</b></td><td>${r.zone_id}</td><td>${fmtD(r.ts)} <span class="note">(${age.toFixed(0)} h)</span></td><td><span class="badge ${st==='fresh'?'Hold':'Check'}">${st}</span></td><td>${(r.vwc*100).toFixed(1)}% @ ${r.depth_in} in</td><td>${spark(r.trend)}</td><td>${r.battery_pct}%</td><td>${r.calibrated?'site-calibrated':'uncalibrated'}</td><td><span class="badge b-sim">${r.label}</span></td></tr>`; }).join('');
  const wx = B.weather.filter(w => w.kind==='observed' || w.kind==='sample');
  const zs = B.zones.filter(z => z.slope_source && z.slope_source !== 'manual');
  $('#v-sensors').innerHTML = `<h1>Weather, soil & terrain</h1><p class="note">Precedence: fresh, quality-checked local data → identified provider fallback. Unknown is a real state.</p>
   <div class="grid2"><div class="card"><h3>Soil moisture probes</h3><table><tr><th>Device</th><th>Zone</th><th>Last seen</th><th>State</th><th>VWC</th><th>Trend</th><th>Battery</th><th>Calibration</th><th></th></tr>${rows}</table>
     <p class="note">CSV ingestion fields: timestamp, units, device, zone, depth, calibration, quality. Handheld surveys: log from any zone drawer.</p></div>
    <div class="card">${wxLinkCard()}<h3 style="margin-top:12px">On-site station records</h3><table><tr><th>Date</th><th>From</th><th>ET₀</th><th>Rain</th><th>T max</th><th>RH min</th><th>Wind</th><th>Solar</th></tr>${wx.map(w=>{ const n = (v,u) => v==null ? '<span class="note">—</span>' : v+u;
      const src = w.kind==='sample' ? '<span class="badge b-sim">sample · not used</span>' : /cloud/.test(w.label||'') ? '<span class="badge b-live">WeatherLink</span>' : '<span class="badge b-sim">simulated</span>';
      return `<tr><td>${w.date}</td><td>${src}</td><td>${n(w.et0,'″')}</td><td>${n(w.rain_in,'″')}</td><td>${n(w.temp_max_f,'°F')}</td><td>${n(w.rh_min,'%')}</td><td>${n(w.wind_mph,' mph')}</td><td>${w.solar_wm2!=null?w.solar_wm2+' W/m²':n(w.solar_mj,' MJ')}</td></tr>`; }).join('')}</table>
     <p class="note">A dash means the station didn't send that value. Fairway then uses the provider or a manual entry for it, never zero.</p>
     <h3 style="margin-top:12px">Live conditions — Ann Arbor <span class="badge b-live">Open-Meteo</span></h3><div id="live" class="note">Loading live provider data… (not used in the demo scenario)</div></div>
    <div class="card"><h3>Terrain & runoff <span class="badge b-live">USGS 3DEP</span></h3>${terrainTable()}
     <p class="note">Source: USGS 3DEP 1 m LiDAR-derived DEM (acquired 2017) via the EPQS point service. Per zone: elevations sampled on a 6–40 m grid inside the zone polygon, a least-squares plane gives mean grade and downhill aspect; <b>low spot</b> = zone ≥3 ft below its 120 m neighbourhood (collects run-on). Values are <b>derived</b>; edits in Settings are marked manual. Cycle depth: ×0.75 above 4%, ×0.5 above 8%, ×0.75 more in a low spot, ×0.85 when precip rate exceeds soil infiltration. Validate thresholds with the superintendent before operational use.</p></div></div>`;
  wireWxLink();
  fetch('https://api.open-meteo.com/v1/forecast?latitude=42.26&longitude=-83.74&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation&daily=et0_fao_evapotranspiration,precipitation_sum&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FDetroit&forecast_days=3')
    .then(r => r.json()).then(j => { $('#live').innerHTML = `Now ${j.current.temperature_2m}°F · RH ${j.current.relative_humidity_2m}% · wind ${j.current.wind_speed_10m} mph · precip ${j.current.precipitation}″<br>ET₀ next 3 d: ${j.daily.et0_fao_evapotranspiration.join(', ')}″ · rain fcst ${j.daily.precipitation_sum.join(', ')}″ <span class="note">(${j.current.time})</span>`; })
    .catch(() => { $('#live').textContent = 'Live provider unreachable — offline. Demo scenario unaffected.'; });
}
const WX_LABELS = {temp_f:['Temperature','°F'], rh_pct:['Humidity','%'], wind_mph:['Wind','mph'], rain_day_in:['Rain today','″'], rain_rate_in_hr:['Rain rate','″/h'], et_day_in:['ET today','″'], solar_wm2:['Solar','W/m²'], temp_hi_f:['High today','°F'], temp_lo_f:['Low today','°F']};
function wxObsHtml(o, sample) {
  const v = o.values || {}, got = Object.keys(WX_LABELS).filter(k => v[k] != null);
  return `<div class="note" style="margin:6px 0">Reading at ${o.ts ? fmtD(o.ts) : 'unknown time'}${sample ? ' <span class="badge b-sim">sample data</span>' : ''} · ${o.sensors} sensor block${o.sensors===1?'':'s'}</div>
   <table><tr><th>Fairway reads</th><th>Value</th><th>Station field</th></tr>${got.map(k => `<tr><td>${WX_LABELS[k][0]}</td><td>${v[k]} ${WX_LABELS[k][1]}</td><td class="note"><code>${esc(o.used[k])}</code></td></tr>`).join('')}</table>
   ${o.missing && o.missing.length ? `<p class="note">Not sent by this station: <b>${o.missing.map(esc).join(', ')}</b>.${o.missing.includes('ET today') ? ' Fairway keeps using provider ET for the water balance.' : ''}</p>` : ''}`;
}
function wxLinkCard() {
  const L = B.wxlink, sup = ROLE === 'super';
  const head = `<h3>Weather station cloud link <span class="badge b-adv">no hardware</span></h3>
   <p class="note">Many stations already upload to their maker's cloud. Fairway can read that cloud directly: nothing to install on the course. Davis stations (Vantage Pro2, Vantage Vue, WeatherLink Live, EnviroMonitor) use <b>WeatherLink</b>.</p>`;
  if (L) {
    const sample = L.provider === 'sample', ok = L.status === 'ok';
    return head + `<div style="border-left:6px solid ${ok ? '#2f8a52' : '#c23b2b'};padding-left:10px">
      <b>${sample ? 'Sample station (try-out)' : 'WeatherLink · ' + esc(L.station_name || 'station ' + L.station_id)}</b>
      <span class="badge ${ok ? 'b-live' : 'Check'}">${ok ? 'connected' : 'not reading'}</span>
      <div class="note">${sample ? 'Sample readings are shown here but never used in watering plans.' : `Station ${esc(L.station_id)} · key ${esc(L.key_hint || '')} · secret stored on the Fairway server only`}<br>
       Checks every ${L.every_min} min · last good reading ${L.last_sync ? fmtD(L.last_sync) : 'never'}${L.connected_by ? ' · set up by ' + esc(L.connected_by) : ''}</div>
      ${!ok && L.error ? `<p class="note" style="color:#c23b2b">${esc(L.error)}</p>` : ''}
      ${L.last_obs ? wxObsHtml(L.last_obs, sample) : ''}
      ${sup ? `<p><button class="pri" id="wx-sync">Check now</button> <button id="wx-remove">Disconnect</button></p>` : ''}</div>`;
  }
  if (!sup) return head + '<p class="note">Not connected. The superintendent can link the course station here.</p>';
  return head + `<form class="f" id="wxf" autocomplete="off">
    <label>Service</label><select name="provider"><option value="weatherlink">Davis WeatherLink (v2 API)</option><option value="sample">Try it with sample data</option></select>
    <div id="wx-cred"><p class="note">On <b>weatherlink.com</b>: Account → <b>Generate v2 key</b>. Copy the API key and API secret below. The secret stays on the Fairway server and is never shown again.</p>
     <div class="grid2"><div><label>API key</label><input name="api_key" spellcheck="false"></div><div><label>API secret</label><input name="api_secret" type="password" spellcheck="false"></div></div>
     <label>Station</label><div style="display:flex;gap:6px"><select name="station_id" style="flex:1"><option value="">Press “Find my stations”…</option></select><button type="button" id="wx-find">Find my stations</button></div></div>
    <p><button type="button" id="wx-test">Test reading</button> <button class="pri">Connect</button></p>
    <div id="wx-out"></div></form>`;
}
function wireWxLink() {
  const f = $('#wxf');
  const s = $('#wx-sync'); if (s) s.onclick = async () => { s.disabled = true; try { await api(`/api/course/${COURSE}/wxlink`, {op:'sync'}); toast('New reading saved'); } catch (e) { toast(e.message); } reload('weather link'); };
  const r = $('#wx-remove'); if (r) r.onclick = async () => { if (!confirm('Disconnect the weather station link? Past readings stay.')) return; await api(`/api/course/${COURSE}/wxlink`, {op:'remove'}); toast('Weather link removed'); reload('weather link'); };
  if (!f) return;
  const body = op => { const d = Object.fromEntries(new FormData(f)); const o = f.station_id.selectedOptions[0];
    return {op, provider: d.provider, api_key: d.api_key, api_secret: d.api_secret, station_id: d.station_id, station_name: o && o.value ? o.dataset.name : null}; };
  const out = $('#wx-out'), busy = (b, t) => { f.querySelectorAll('button').forEach(x => x.disabled = b); if (t) out.innerHTML = `<p class="note">${t}</p>`; };
  const fail = e => { busy(false); out.innerHTML = `<p class="note" style="color:#c23b2b">${esc(e.message)}</p>`; };
  f.provider.onchange = () => { $('#wx-cred').style.display = f.provider.value === 'sample' ? 'none' : ''; out.innerHTML = ''; };
  $('#wx-find').onclick = async () => { busy(true, 'Asking WeatherLink for your stations…');
    try { const j = await api(`/api/course/${COURSE}/wxlink`, body('stations')); busy(false);
      if (!j.stations.length) return out.innerHTML = '<p class="note">This key has no stations. Check the station is registered to the same weatherlink.com account.</p>';
      f.station_id.innerHTML = j.stations.map(s => `<option value="${esc(String(s.station_id))}" data-name="${esc(s.name)}">${esc(s.name)}${s.city ? ' · ' + esc(s.city) : ''} (${esc(String(s.station_id))})</option>`).join('');
      out.innerHTML = `<p class="note">Found ${j.stations.length} station${j.stations.length===1?'':'s'}. Pick one, then Test.</p>`; } catch (e) { fail(e); } };
  $('#wx-test').onclick = async () => { busy(true, 'Reading the station…');
    try { const j = await api(`/api/course/${COURSE}/wxlink`, body('test')); busy(false); out.innerHTML = wxObsHtml(j.obs, f.provider.value === 'sample') + '<p class="note">Looks right? Press Connect.</p>'; } catch (e) { fail(e); } };
  f.onsubmit = async ev => { ev.preventDefault(); busy(true, 'Connecting…');
    try { await api(`/api/course/${COURSE}/wxlink`, body('save')); toast('Weather station linked'); reload('weather link'); } catch (e) { fail(e); } };
}
function terrainTable() {
  const zs = B.zones.filter(z => z.terrain).sort((a,b) => b.slope_pct - a.slope_pct);
  const dir = d => ['N','NE','E','SE','S','SW','W','NW'][Math.round(d/45)%8];
  if (!zs.length) return '<p class="note">No DEM samples loaded — slopes are manual entries.</p>';
  const lows = zs.filter(z => z.terrain.low_spot);
  return `<div class="note" style="margin-bottom:6px">${zs.length} zones sampled · ${zs.filter(z=>z.slope_pct>8).length} steeper than 8% · ${lows.length} low spots (${lows.map(z=>z.id).join(', ')})</div>
   <div class="scroll"><table><tr><th>Zone</th><th>Grade</th><th>Faces</th><th>Elev.</th><th>Relief</th><th>vs. area</th><th>Cycle depth</th></tr>${zs.map(z => { const t = z.terrain, f = (z.slope_pct>8?0.5:z.slope_pct>4?0.75:1)*(t.low_spot?0.75:1);
     return `<tr><td><a href="#" data-goz="${z.id}">${z.id}</a></td><td><span class="bar" style="width:${Math.min(60, z.slope_pct*4)}px"></span> ${z.slope_pct}%</td><td>${dir(t.aspect_deg)}</td><td>${t.elev_ft} ft</td><td>${t.relief_ft} ft</td><td>${t.tpi_ft>0?'+':''}${t.tpi_ft} ft${t.low_spot?' <span class="badge Check">low spot</span>':''}</td><td>${f<1?'×'+f.toFixed(2):'—'}</td></tr>`; }).join('')}</table></div>`;
}
const HYD = () => ({pump_setpoint_psi:85, baseline_psi:78, head_psi:null, low_alert_pct:80, high_alert_psi:100, flow_tolerance_pct:25, drain_down_min:15, ...(B.config.hydraulics||{})});
function psiLimits(p) { const h = HYD(), base = +(p.baseline_psi || h.baseline_psi);
  return {base, lo: Math.round((p.low_alert_psi != null && p.low_alert_psi !== '' ? +p.low_alert_psi : base * h.low_alert_pct / 100) * 10) / 10,
          hi: p.high_alert_psi != null && p.high_alert_psi !== '' ? +p.high_alert_psi : h.high_alert_psi}; }
function zoneRatedPsi(zid) { const v = (HBZ[zid]||B.assets.filter(a => a.zone===zid && (a.kind==='rotor'||a.kind==='spray'))).map(a => +a.props.rated_psi).filter(Boolean).sort((a,b)=>a-b); return v.length ? v[v.length>>1] : null; }
const meterLoc = m => m.props.loc || (m.upstream?.startsWith('ML-') ? 'h' + parseInt(m.upstream.slice(3)) : 'pump');
const METER_KINDS = {flow_meter:'Flow meter', pressure_sensor:'Pressure sensor'};
function leakPanel() {
  const fb = B.flow_balance || {zones: [], findings: [], series: []}, bc = fb.settings || {};
  if (!fb.zone_meters) return `<div class="card" style="margin-bottom:14px"><h3>Leak check · flow balance</h3><p class="note">Add a flow meter <b>before each field valve</b> (Location → "Before the field valve of …") and tick <b>master meter</b> on the one at the main valve. Fairway then compares each zone's meter with what its heads should draw, and the master with all the field-valve meters together, to find leaks.</p></div>`;
  const S = fb.series, W = 1200, H = 190, pad = 34;
  const t0 = S.length ? new Date(S[0].ts).getTime() : 0, t1 = S.length ? new Date(S.at(-1).ts).getTime() : 1, ymax = Math.max(50, ...S.map(r => r.master)) * 1.08;
  const X = ts => pad + (new Date(ts).getTime() - t0) / Math.max(1, t1 - t0) * (W - pad - 8), Y = v => H - 20 - v / ymax * (H - 30);
  const line = k => S.map((r, i) => (i ? 'L' : 'M') + X(r.ts).toFixed(1) + ' ' + Y(r[k]).toFixed(1)).join(' ');
  const gaps = fb.findings.filter(f => f.type === 'mainline').map(f => `<rect x="${X(f.from) - 3}" y="8" width="${X(f.to) - X(f.from) + 6}" height="${H - 28}" fill="#c23b2b" opacity=".12"/><text x="${X(f.from)}" y="20" font-size="11" fill="#c23b2b">mainline ${f.gpm} GPM unaccounted</text>`).join('');
  const ticks = [0, .25, .5, .75, 1].map(f => { const t = new Date(t0 + f * (t1 - t0)); return `<text x="${pad + f * (W - pad - 8)}" y="${H - 4}" font-size="10" text-anchor="${f === 0 ? 'start' : f === 1 ? 'end' : 'middle'}" fill="#5b6b62">${fmtT(t.toISOString())}</text>`; }).join('');
  const gapArea = S.length ? `<path d="${line('master')} ${S.slice().reverse().map(r => 'L' + X(r.ts).toFixed(1) + ' ' + Y(r.zones).toFixed(1)).join(' ')} Z" fill="#c23b2b" opacity=".45"/>` : '';
  const chart = S.length ? `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto">${gaps}<text x="4" y="${Y(ymax / 1.08) + 4}" font-size="10" fill="#5b6b62">${Math.round(ymax / 1.08)}</text><text x="4" y="${Y(0)}" font-size="10" fill="#5b6b62">0</text>
     ${gapArea}<path d="${line('master')}" fill="none" stroke="#1f6fd6" stroke-width="2"/><path d="${line('zones')}" fill="none" stroke="#2f8a52" stroke-width="2" stroke-dasharray="5 4"/>${ticks}</svg>
     <div class="note"><span style="color:#1f6fd6">━</span> master meter ${esc(fb.master || '')} · <span style="color:#2f8a52">╌</span> sum of the field-valve meters of the zones running · <span style="color:#c23b2b">red</span>: master above the field-valve meters, water lost on the mainline</div>` : '';
  const bad = fb.zones.filter(z => z.state !== 'ok'), ok = fb.zones.filter(z => z.state === 'ok');
  const row = z => `<tr><td><a href="#" data-goz="${z.zone}">${esc(z.zone)}</a> <span class="note">${esc(z.name)}</span></td><td>${esc(z.meter)}</td><td>${z.expected_gpm}</td><td>${z.measured_gpm}</td><td>${z.diff_gpm > 0 ? '+' : ''}${z.diff_gpm}</td><td><span class="badge ${z.state === 'ok' ? 'Hold' : z.state === 'high' ? 'Unscheduled' : 'Check'}">${z.state === 'ok' ? 'normal' : z.state === 'high' ? 'leak? ' : 'low '}${z.pct > 0 ? '+' : ''}${z.pct}%</span></td><td class="note">${fmtT(z.from)}–${fmtT(z.to)}</td></tr>`;
  const finding = f => f.type === 'mainline'
    ? `<div class="card" style="border-left:6px solid #c23b2b"><b>Mainline leak: ${f.gpm} GPM unaccounted</b> (${f.pct}% of master flow), ${fmtT(f.from)}–${fmtT(f.to)}, ${f.readings} readings in a row. The master meter read more than every open field valve's meter added together, so water is leaving <b>between the master valve and the field valves</b>. Bracket it by closing isolation valves one at a time during a run and watching the gap.</div>`
    : `<div class="card" style="border-left:6px solid ${f.type === 'zone_high' ? '#c23b2b' : '#c27a06'}"><b>${f.type === 'zone_high' ? 'Leak inside' : 'Low flow in'} <a href="#" data-goz="${f.zone}">${esc(f.name)}</a></b>: ${esc(f.meter)} read ${f.measured_gpm} GPM, its heads should draw ${f.expected_gpm} (${f.pct > 0 ? '+' : ''}${f.pct}%). ${f.type === 'zone_high' ? 'Water is escaping after the field valve: broken or stuck-open head, swing joint or lateral.' : 'Plugged nozzle or filter, a head not popping up, a valve not fully open, or low pressure.'}</div>`;
  return `<div class="card" style="margin-bottom:14px"><h3>Leak check · flow balance</h3>
    <p class="note">Two comparisons, every reading. <b>Inside each zone</b>: the meter before its field valve vs what its heads should draw at their pressure. <b>On the mainline</b>: the master meter vs all open field-valve meters added together. Simulated readings for the 14→15 Jul night.</p>
    ${fb.findings.length ? fb.findings.map(finding).join('') : '<p class="note">No leaks: every zone and the mainline balance.</p>'}
    ${chart}
    <table style="margin-top:10px"><tr><th>Zone</th><th>Meter</th><th>Expected GPM</th><th>Measured</th><th>Diff</th><th></th><th>Ran</th></tr>${bad.map(row).join('')}</table>
    <details><summary class="note">${ok.length} zones balance normally</summary><table>${ok.map(row).join('')}</table></details>
    <form class="f" id="balf" style="margin-top:10px"><div class="grid2">
      <div><label>Zone alert when off by more than (%)</label><input name="zone_tolerance_pct" type="number" step="any" value="${bc.zone_tolerance_pct}"></div>
      <div><label>Mainline alert when unaccounted is over (% of master)</label><input name="main_tolerance_pct" type="number" step="any" value="${bc.main_tolerance_pct}"></div>
      <div><label>Ignore differences under (GPM, meter accuracy)</label><input name="min_gpm" type="number" step="any" value="${bc.min_gpm}"></div>
      <div><label>Readings in a row before a mainline alert</label><input name="min_readings" type="number" step="1" value="${bc.min_readings}"></div></div>
      <p><button class="pri">Save & recheck</button></p></form></div>`;
}
function renderHyd() {
  const h = HYD(), meters = B.assets.filter(a => METER_KINDS[a.kind] && a.props.role !== 'zone'), allMeters = B.assets.filter(a => METER_KINDS[a.kind]);
  const reads = id => B.telemetry.filter(t => t.meter === id || (id === 'PT-1' && t.pt === 'PT-1')).sort((a,b) => a.ts.localeCompare(b.ts));
  const status = m => { const rd = reads(m.id), last = rd[rd.length-1]; if (!last) return ['—', 'No readings', 'Check'];
    if (m.kind === 'flow_meter') { const over = m.props.max_gpm && last.gpm > +m.props.max_gpm; return [`${last.gpm} GPM`, fmtD(last.ts) + (last.source==='manual'?' · manual':' · simulated'), over ? 'Unscheduled' : 'Hold']; }
    const L = psiLimits(m.props), bad = last.psi < L.lo || (L.hi && last.psi > L.hi); return [`${last.psi} psi`, fmtD(last.ts) + (last.source==='manual'?' · manual':' · simulated'), bad ? 'Unscheduled' : 'Hold']; };
  const lim = m => m.kind === 'flow_meter' ? `${m.props.size_in ? m.props.size_in + '″ · ' : ''}max ${m.props.max_gpm ?? '—'} GPM${m.props.k_factor ? ' · K ' + m.props.k_factor : ''}`
    : (L => `baseline ${L.base} · alert &lt;${L.lo}${L.hi ? ' / &gt;' + L.hi : ''} psi`)(psiLimits(m.props));
  const holes = B.holes.map(x => `<option value="h${x.number}">Mainline at hole ${x.number}</option>`).join('');
  const zrows = B.zones.slice().sort((a,b) => a.id.localeCompare(b.id, undefined, {numeric:true})).map(z => { const r = recOf(z.id), rp = zoneRatedPsi(z.id), p = r?.pressure;
    return `<tr><td><a href="#" data-goz="${z.id}">${z.id}</a></td><td>${z.kind}</td><td>${rp ?? '—'}</td><td><input class="opsi" data-z="${z.id}" type="number" step="any" min="10" max="150" value="${z.operating_psi ?? ''}" placeholder="${h.head_psi ?? 'rated'}" style="width:70px"></td>
      <td>${p ? '×' + p.flow_factor : '—'}</td><td>${p?.precip_rate_in_hr ?? z.precip_rate_in_hr ?? '—'}</td><td>${p?.gpm ?? z.gpm ?? '—'}</td><td>${p?.notes.length ? '<span class="badge Check">' + (p.operating_psi < p.rated_psi ? 'low' : 'high') + '</span>' : ''}</td></tr>`; }).join('');
  const man = B.telemetry.filter(t => t.source === 'manual').sort((a,b) => b.ts.localeCompare(a.ts));
  const nowLocal = B.now.slice(0, 16), off = B.now.slice(-6);
  $('#v-hyd').innerHTML = `<h1>Hydraulics · meters & pressure</h1><p class="note">Enter the meters on your system and the pressure your heads actually run at. Flow through a nozzle scales with the square root of pressure (Q = Q<sub>ref</sub> × √(P ÷ P<sub>ref</sub>)), so runtimes, gallons and pump loading are recalculated from what you enter. Alerts use the limits set here.</p>
   ${leakPanel()}
   <div class="grid2">
    <div class="card"><h3>Operating pressure</h3><form class="f" id="hydf">
      <div class="grid2"><div><label>Pump discharge setpoint (psi)</label><input name="pump_setpoint_psi" type="number" step="any" value="${h.pump_setpoint_psi ?? ''}"></div>
      <div><label>Normal system pressure (psi)</label><input name="baseline_psi" type="number" step="any" value="${h.baseline_psi ?? ''}"></div>
      <div><label>Pressure at the heads, course default (psi)</label><input name="head_psi" type="number" step="any" value="${h.head_psi ?? ''}" placeholder="blank = heads' rated psi"></div>
      <div><label>Low-pressure alert (% of normal)</label><input name="low_alert_pct" type="number" step="any" value="${h.low_alert_pct}"></div>
      <div><label>High-pressure alert (psi)</label><input name="high_alert_psi" type="number" step="any" value="${h.high_alert_psi ?? ''}"></div>
      <div><label>Flow tolerance vs. schedule (%)</label><input name="flow_tolerance_pct" type="number" step="any" value="${h.flow_tolerance_pct}"></div>
      <div><label>Drain-down allowance (min)</label><input name="drain_down_min" type="number" step="any" value="${h.drain_down_min}"></div></div>
      <p><button class="pri">Save & recalculate</button></p>
      <div class="note">Pressure at the heads is usually 5–15 psi below pump discharge after friction and elevation. Set it per zone below where you have gauge readings.</div></form></div>
    <div class="card"><h3>Meters & sensors · ${meters.length}${allMeters.length > meters.length ? ` <span class="note">+ ${allMeters.length - meters.length} field-valve sensors (Leak check)</span>` : ''}</h3><table><tr><th>ID</th><th>Type</th><th>Location</th><th>Limits</th><th>Last reading</th><th></th></tr>
      ${meters.map(m => { const [v, when, b] = status(m); return `<tr><td><a href="#" data-meter="${m.id}">${esc(m.id)}</a></td><td>${METER_KINDS[m.kind]}</td><td>${esc(m.props.location || '—')}</td><td>${lim(m)}</td><td><span class="badge ${b}">${v}</span><div class="note">${when}</div></td><td><button class="sm" data-edit="${m.id}">Edit</button></td></tr>`; }).join('')}</table>
      <h3 style="margin-top:12px" id="mfh">Add a meter</h3><form class="f" id="mf"><input type="hidden" name="existing">
       <div class="grid2"><div><label>Type</label><select name="kind"><option value="flow_meter">Flow meter</option><option value="pressure_sensor">Pressure sensor / gauge</option></select></div>
       <div><label>ID</label><input name="id" required placeholder="e.g. FM-2 or PT-7"></div>
       <div><label>Location</label><select name="loc"><option value="pump">Pump station / main valve</option>${holes}<optgroup label="Before a field valve">${B.zones.map(z => `<option value="z${esc(z.id)}">Before the field valve of ${esc(z.name)}</option>`).join('')}</optgroup></select></div>
       <div class="fm"><label><input type="checkbox" name="master" style="width:auto"> Master meter: all water passes it</label></div>
       <div><label>Make / model</label><input name="model" placeholder="Unknown"></div>
       <div class="fm"><label>Pipe size (in)</label><input name="size_in" type="number" step="any"></div><div class="fm"><label>Max flow (GPM)</label><input name="max_gpm" type="number" step="any"></div>
       <div class="fm"><label>K-factor (pulses/gal)</label><input name="k_factor" type="number" step="any"></div>
       <div class="ps"><label>Normal pressure (psi)</label><input name="baseline_psi" type="number" step="any" placeholder="${h.baseline_psi}"></div>
       <div class="ps"><label>Alert below (psi)</label><input name="low_alert_psi" type="number" step="any" placeholder="${h.low_alert_pct}% of normal"></div>
       <div class="ps"><label>Alert above (psi)</label><input name="high_alert_psi" type="number" step="any" placeholder="${h.high_alert_psi ?? ''}"></div></div>
       <p><button class="pri" id="mfb">Add meter</button> <button type="button" class="sm" id="mfc" hidden>Cancel edit</button></p></form></div>
   </div>
   <div class="grid2" style="margin-top:14px">
    <div class="card"><h3>Log a reading</h3><form class="f" id="rf"><div class="grid2">
      <div><label>Meter</label><select name="meter">${allMeters.map(m => `<option value="${m.id}">${esc(m.id)} · ${m.kind==='flow_meter'?'GPM':'psi'}</option>`).join('')}</select></div>
      <div><label>Reading</label><input name="value" type="number" step="any" required placeholder="GPM or psi"></div>
      <div><label>When</label><input name="ts" type="datetime-local" value="${nowLocal}"></div><div><label>Note</label><input name="note" placeholder="e.g. gauge at hole 9 QC"></div></div>
      <p><button class="pri">Save reading</button></p></form>
      <table><tr><th>When</th><th>Meter</th><th>Reading</th><th>By</th><th>Note</th></tr>${man.map(t => `<tr><td>${fmtD(t.ts)}</td><td>${esc(t.meter)}</td><td>${t.gpm != null ? t.gpm + ' GPM' : t.psi + ' psi'}</td><td>${esc(t.who||'')}</td><td>${esc(t.note||'')}</td></tr>`).join('') || '<tr><td colspan="5" class="note">No manual readings yet</td></tr>'}</table></div>
    <div class="card"><h3>Operating pressure by zone</h3><div class="note" style="margin-bottom:6px">Blank uses the course default (${h.head_psi ? h.head_psi + ' psi' : "the heads' rated pressure, so no change"}). Flow factor, precip rate and GPM show the values tonight's plan uses.</div>
      <div class="scroll" style="max-height:420px"><table><tr><th>Zone</th><th>Type</th><th>Rated psi</th><th>Operating psi</th><th>Flow</th><th>in/hr</th><th>GPM</th><th></th></tr>${zrows}</table></div>
      <p><button class="pri" id="opsave">Save zone pressures & recalculate</button></p></div>
   </div>`;
  const mf = $('#mf'), F = mf.elements, kindVis = () => { const fm = F.kind.value === 'flow_meter'; mf.querySelectorAll('.fm').forEach(x => x.hidden = !fm); mf.querySelectorAll('.ps').forEach(x => x.hidden = fm); };
  F.kind.onchange = kindVis; kindVis();
  const edit = id => { const m = assetById(id); mf.reset(); F.existing.value = id; F.kind.value = m.kind; F.id.value = id; F.id.readOnly = true; F.kind.disabled = true;
    F.loc.value = meterLoc(m);
    for (const k of ['model','size_in','max_gpm','k_factor','baseline_psi','low_alert_psi','high_alert_psi']) if (F[k]) F[k].value = m.props[k] ?? (k === 'model' ? '' : '');
    if (F.model.value === 'Unknown') F.model.value = ''; kindVis(); $('#mfh').textContent = 'Edit ' + id; $('#mfb').textContent = 'Save changes'; $('#mfc').hidden = false; mf.scrollIntoView({behavior:'smooth', block:'center'}); };
  $('#mfc').onclick = () => renderHyd();
  $('#v-hyd').onclick = e => { const b = e.target.closest('[data-edit]'); if (b) return edit(b.dataset.edit);
    const g = e.target.closest('[data-meter]'); if (g) { e.preventDefault(); view = 'map'; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v==='map')); renderView(); select('asset', g.dataset.meter); } };
  mf.onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(mf)); const ex = d.existing ? assetById(d.existing) : null;
    const kind = ex ? ex.kind : d.kind, id = (ex ? ex.id : d.id.trim().toUpperCase());
    if (!ex && assetById(id)) return toast(id + ' already exists — use Edit');
    const n = (k) => d[k] === undefined || d[k] === '' ? null : parseFloat(d[k]);
    const props = kind === 'flow_meter' ? {size_in: n('size_in'), max_gpm: n('max_gpm'), k_factor: n('k_factor')} : {baseline_psi: n('baseline_psi'), low_alert_psi: n('low_alert_psi'), high_alert_psi: n('high_alert_psi')};
    props.model = d.model || 'Unknown'; props.loc = d.loc;
    if (kind === 'flow_meter') { props.role = d.loc.startsWith('z') ? 'zone' : d.master ? 'master' : null; props.zone = d.loc.startsWith('z') ? d.loc.slice(1) : null; }
    let geom = ex?.geom, upstream = ex?.upstream || 'FM-1';
    if (!ex || meterLoc(ex) !== d.loc) { const k = meters.length + 1;
      if (d.loc.startsWith('z')) { const zid = d.loc.slice(1), z = B.zones.find(x => x.id === zid), lat = B.assets.find(a => a.kind === 'lateral' && a.zone === zid), hs = B.assets.filter(a => a.zone === zid && a.geom.type === 'Point');
        geom = {type:'Point', coords: lat ? lat.geom.coords[0] : hs.length ? [hs.reduce((s, a) => s + a.geom.coords[0], 0) / hs.length, hs.reduce((s, a) => s + a.geom.coords[1], 0) / hs.length] : (z.poly?.[0] || [B.course.lat, B.course.lng])};
        upstream = lat?.upstream || null; props.location = 'Before the field valve of ' + (z?.name || zid); }
      else if (d.loc === 'pump') { const src = assetById('FM-1') || B.assets.find(a => ['pump_station', 'water_source', 'main_valve'].includes(a.kind));
        const f = src ? src.geom.coords : [B.course.lat, B.course.lng]; geom = {type:'Point', coords:[f[0] - 0.00006 * k, f[1] + 0.00008]}; upstream = src?.id || null; props.location = 'Pump station / main valve'; }
      else { const ml = assetById('ML-' + d.loc.slice(1).padStart(2, '0')); const c = ml.geom.coords[Math.floor(ml.geom.coords.length / 2)]; geom = {type:'Point', coords:c}; upstream = ml.id; props.location = 'Mainline at hole ' + d.loc.slice(1); } }
    await api(`/api/course/${COURSE}/asset`, {id, kind, label: (METER_KINDS[kind]) + ' ' + id, geom, props, upstream, what: ex ? 'meter settings edited' : 'meter added'});
    toast(ex ? 'Meter updated' : 'Meter added — on the map'); reload(ex ? 'Meter ' + id + ' edited' : 'Meter ' + id + ' added'); };
  $('#hydf').onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); const o = {};
    for (const [k, v] of Object.entries(d)) o[k] = v === '' ? null : parseFloat(v);
    if (o.head_psi != null && (o.head_psi < 10 || o.head_psi > 150)) return toast('Head pressure must be 10–150 psi');
    await api(`/api/course/${COURSE}/config`, {hydraulics: o}); toast('Pressure settings saved — recalculated'); reload('Operating pressure changed'); };
  if ($('#balf')) $('#balf').onsubmit = async e => { e.preventDefault(); const o = {};
    for (const [k, v] of Object.entries(Object.fromEntries(new FormData(e.target)))) { const n = parseFloat(v); if (!(n >= 0)) return toast('Leak check settings must be numbers ≥ 0'); o[k] = n; }
    if (o.zone_tolerance_pct > 100 || o.main_tolerance_pct > 100) return toast('Percentages must be 0–100');
    o.min_readings = Math.max(1, Math.round(o.min_readings));
    await api(`/api/course/${COURSE}/config`, {balance: o}); toast('Leak check settings saved — rechecked'); reload('Leak check settings changed'); };
  $('#rf').onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target));
    try { await api(`/api/course/${COURSE}/reading`, {meter: d.meter, value: parseFloat(d.value), ts: d.ts ? d.ts + ':00' + off : null, note: d.note}); }
    catch (err) { return toast('Not saved: ' + err.message); }
    toast('Reading saved'); reload('Reading logged on ' + d.meter); };
  $('#opsave').onclick = async () => { const ch = [...$$('.opsi')].filter(i => String(B.zones.find(z => z.id === i.dataset.z).operating_psi ?? '') !== i.value);
    if (!ch.length) return toast('No changes');
    for (const i of ch) await api(`/api/course/${COURSE}/zone`, {id: i.dataset.z, operating_psi: i.value === '' ? null : parseFloat(i.value)});
    toast(`${ch.length} zone pressure${ch.length>1?'s':''} saved — recalculated`); reload('Zone operating pressure changed'); };
}
function renderAlerts() {
  $('#v-alerts').innerHTML = `<h1>Alerts</h1><p class="note">Telemetry compared against controller intent (active zones) and site baseline. Schedule intent, controller acknowledgment and measured delivery are separate. All hardware signals here are <b>simulated</b>.</p>
   ${flowCharts()}
   ${B.alerts.map(a => `<div class="card" style="margin:10px 0;border-left:5px solid ${a.severity==='high'?'#c23b2b':a.severity==='medium'?'#c27a06':'#8a968e'}">
     <div class="row"><b class="grow">${esc(a.type)}</b><span class="badge ${a.severity==='high'?'Unscheduled':a.severity==='medium'?'Check':'Hold'}">${a.severity}</span><span class="sub">${fmtD(a.time)}</span></div>
     <p>${esc(a.symptom)}</p><div><b>Inspect:</b> ${esc(a.action)}</div><div class="note">Affected: ${a.affected.map(x=>`<a href="#" data-go="${x}">${x}</a>`).join(', ')} · evidence: ${esc(a.evidence)}</div>
     ${(w => w ? `<div style="margin-top:6px"><a href="#" data-gowo="${w.id}">${w.id}</a> · <span class="badge ${WO_ST[w.status][1]}">${WO_ST[w.status][0]}</span> ${esc(w.assigned_to||'unassigned')}</div>` : `<p><button class="sm" data-woal="${a.id}">⚠ Create work order</button></p>`)(B.workorders.find(w => w.alert_id === a.id && w.status !== 'closed'))}</div>`).join('')}
   <div class="card note">Future (vendor/field validation needed): controller write-back, acoustic leak localisation (MICRA), automatic failure prediction.</div>`;
  $('#v-alerts').onclick = e => { const gw = e.target.closest('[data-gowo]'); if (gw) { e.preventDefault(); goMap(); return select('wo', gw.dataset.gowo); }
    const wa = e.target.closest('[data-woal]'); if (wa) { const al = B.alerts.find(x => x.id === wa.dataset.woal), it = al.affected.map(assetById).find(x => x && x.geom);
      goMap(); return startReport(it ? (it.geom.type === 'Point' ? it.geom.coords : it.geom.coords[it.geom.coords.length >> 1]) : null, it?.id, {title: al.type + ': ' + (it?.id || al.affected[0]), note: al.symptom + '\nSuggested: ' + al.action, alert_id: al.id, priority: al.severity === 'high' ? 'urgent' : 'high'}); }
    const g = e.target.closest('[data-go]'); if (!g) return; e.preventDefault(); view = 'map'; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v==='map')); renderView();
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
     <div class="grid2"><div><label>Test runtime (min)</label><input name="runtime_min" type="number" step="0.5" value="15" required></div><div><label>Pressure at heads during test (psi)</label><input name="psi" type="number" step="any" placeholder="optional"></div></div>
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
  $('#v-about').innerHTML = `<div style="max-width:820px"><img src="brand/lockup.svg" alt="Fairway — irrigation, hole by hole" style="width:240px;margin:4px 0 6px"><h1>Methods & data provenance</h1>
  <h3>What is live vs simulated</h3><ul><li><b>Live / real data:</b> course search, local database & persistence, recommendation engine, scheduler, imports, map editing, Esri aerial basemap (attributed), Open-Meteo current conditions (Sensors tab).</li>
  <li><b>Real geometry:</b> hole routing 1–18, greens, tees, fairways, bunkers and practice greens from OpenStreetMap (© OpenStreetMap contributors, ODbL). Per-zone slope, aspect and low spots from the USGS 3DEP 1 m LiDAR DEM (2017) via EPQS.</li>
  <li><b>Operating pressure:</b> nozzle flow follows the orifice law, Q = Q<sub>ref</sub> × √(P ÷ P<sub>ref</sub>). P<sub>ref</sub> is the pressure of the zone's catch-can test, else the heads' rated pressure. Precip rate and zone GPM are scaled by that factor before runtime, cycles, gallons and pump loading are computed. Heads more than 15% below rated, or 20% above, are flagged (rule of thumb; confirm against the nozzle chart). Meters, alert limits and manual readings are entered on the Hydraulics tab.</li>
  <li><b>Simulated & labelled:</b> the summer scenario (weather station, probes, controller logs, flow/pressure telemetry), head, pipe, valve and wire positions (laid out on the real routing, not traced).</li>
  <li><b>From supplied drawings:</b> equipment legend (Toro 674/654/658/655/634 VIH rotors, 474 quick couplers, Network 8000 central & satellites, 24 VAC #14/#12 wiring, 120 V supply, Paige armored comm cable, PVC 160), satellite-station naming (e.g. 12-23), practice green.</li></ul>
  <h3>Agronomic model</h3><p>Daily bounded root-zone balance: S = clamp(S − ET₀·Kc + observed rain + gross·efficiency, 0, TAW). TAW = root depth × available water. Efficiency is applied once (gross → net). Forecast rain is a timing/hold input only and never enters the balance. Each rain day is credited once (manual > station > provider). Missing irrigation is Unknown, not zero: missing inputs widen a lo/hi band, and if that band straddles the trigger the answer is <b>Check</b>. Fresh (≤12 h), calibrated, in-root-zone probes reset the modelled state; stale probes add ±12 pts uncertainty.</p>
  <p>Decision: stored &gt; trigger → <b>Hold</b> (94% vs 60% holds even with positive ET). Below trigger: Hold for rain if forecast ≥ deficit at ≥60% probability unless below the critical floor; else <b>Water</b> to the refill target, capped at max daily depth. Runtime = 60 × gross ÷ calibrated in/hr (Check if missing). Cycle depth shortens on slope &gt;4% (×0.75) / &gt;8% (×0.5), in DEM low spots (×0.75), when precipitation rate exceeds soil infiltration (×0.85) and with observed ponding; rotors never cycle under 10 min. Soak = time for one cycle's water to infiltrate ×1.5, between 15 min and the zone's configured soak.</p>
  <h3>Scheduling</h3><p>Allowed window (21:00–06:00 America/Detroit, computed in UTC minutes so midnight and DST are exact) minus play (first tee − buffer → last tee + 4.5 h + buffer; shotguns included), manual blackouts, wind and freeze hours. Cycles are packed greens → tees → fairways → rough under pump GPM and concurrency limits. If no window fits: Unscheduled + binding constraint.</p>
  <h3>Gallons</h3><p>Calibrated zone GPM × minutes, else gross in × sq ft × 0.623; both shown when available, with the discrepancy. Valve-in-head fairway and rough zones run heads in rotation, so their GPM is the peak pump draw only and their volume is area × depth. Irrigated area = the heads' coverage (head hull plus a quarter of throw radius), not just the turf polygon. Shared zones are split by area share so hole totals sum to the course total. Projected, logged and metered volumes are kept distinct.</p>
  <h3>Limits</h3><p>Advisory only — no equipment commands. Thresholds need validation with the superintendent. OSM routing should be checked against the course scorecard; network positions need tracing from the original drawings and field GPS. The DEM is sampled, not a full raster: flow accumulation is approximated by the low-spot index.</p></div>`;
}

$('#v-map').classList.add('nodrawer');
initMap();
const fitHeader = () => { const h = $('header').offsetHeight + 'px'; $('main').style.top = h; $('#splash').style.top = h; if (map) map.invalidateSize(); };
new ResizeObserver(fitHeader).observe($('header')); addEventListener('resize', fitHeader); fitHeader();
/* ---------------- work orders: superintendent reports, technician fixes ---------------- */
const WO_ST = {open:['Open','Check'], in_progress:['In progress','Water'], fixed:['Fixed, awaiting check','Hold'], cant_fix:["Can't fix yet",'Unscheduled'], closed:['Closed','b-adv']};
const WO_PRI = {urgent:['Urgent','#c23b2b',0], high:['High','#c27a06',1], normal:['Normal','#5b6b62',2]};
const WO_TYPES = ['Broken head','Head adjustment','Lateral break / stuck valve','Mainline leak','Valve won’t close','Wiring / decoder fault','Wet spot / drainage','Sensor fault','Other'];
const urlRole = new URLSearchParams(location.search).get('role') || (location.hash === '#tech' ? 'tech' : null);
let USER = null, MYCOURSES = [], COURSE_ROLE = null, PREVIEW_TECH = urlRole === 'tech';
let ROLE = 'super', ME = '';
let reportMode = false, reportPin = null, woLayer = null, gpsWatch = null, gpsLayer = null, myPos = null;
const woById = id => (B.workorders||[]).find(w => w.id === id);
const woOf = aid => (B.workorders||[]).filter(w => w.asset_id === aid && w.status !== 'closed');
const goMap = () => { view = 'map'; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v === 'map')); renderView(); };
const fileData = f => f && f.size ? new Promise(r => { const rd = new FileReader(); rd.onload = () => r(rd.result); rd.readAsDataURL(f); }) : Promise.resolve(null);
function compass(from, to) { const y = to[0] - from[0], x = (to[1] - from[1]) * Math.cos(from[0] * Math.PI / 180);
  return ['N','NE','E','SE','S','SW','W','NW'][Math.round(((Math.atan2(x, y) * 180 / Math.PI + 360) % 360) / 45) % 8]; }
function pip2(pt, poly) { let ins = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [yi, xi] = poly[i], [yj, xj] = poly[j];
  if ((yi > pt[0]) !== (yj > pt[0]) && pt[1] < (xj - xi) * (pt[0] - yi) / (yj - yi) + xi) ins = !ins; } return ins; }
function placeOf(coords, aid) { // hole, zone and nearest landmark, in words
  const a = aid && assetById(aid); let z = a?.zone ? B.zones.find(z => z.id === a.zone) : B.zones.find(z => z.poly?.length > 2 && pip2(coords, z.poly));
  let hole = a?.hole || z?.holes?.[0]?.hole;
  if (!hole) { let best = 1e9; for (const h of B.holes) for (const c of h.centerline) { const d = map.distance(c, coords); if (d < best) { best = d; hole = h.number; } } }
  const h = B.holes.find(h => h.number === hole), toGreen = h ? Math.round(map.distance(h.green, coords) * 1.0936) : null;
  const iv = B.assets.filter(x => x.kind === 'isolation_valve').map(x => [x, map.distance(x.geom.coords, coords)]).sort((p, q) => p[1] - q[1])[0];
  return {hole, zone: z, text: `Hole ${hole}${z ? ' · ' + z.name : ''}${toGreen != null ? ` · ${toGreen} yd from the centre of green ${hole}` : ''}`, nearIV: iv};
}
function nearbyAssets(coords, max = 25) {
  return B.assets.filter(a => a.geom.type === 'Point' && a.kind !== 'controller').map(a => [a, map.distance(a.geom.coords, coords)]).filter(p => p[1] <= max).sort((p, q) => p[1] - q[1]).slice(0, 6);
}
function woIcon(w, big) { const c = WO_PRI[w.priority]?.[1] || '#c23b2b', done = w.status === 'fixed';
  return L.divIcon({className: 'wo-pin' + (big ? ' big' : ''), iconSize: [30, 38], iconAnchor: [15, 36],
    html: `<svg width="30" height="38" viewBox="0 0 30 38"><path d="M15 37 C15 37 2 22 2 14 A13 13 0 0 1 28 14 C28 22 15 37 15 37Z" fill="${done ? '#2e7d4f' : c}" stroke="#fff" stroke-width="2.5"/><text x="15" y="19" text-anchor="middle" font-size="15" font-weight="800" fill="#fff">${done ? '✓' : '!'}</text></svg><span class="wo-l">${esc(w.id)}</span>`}); }
function drawWOPins() {
  for (const w of B.workorders || []) { if (w.status === 'closed') continue;
    L.marker(w.coords, {icon: woIcon(w), zIndexOffset: 2000, riseOnHover: true}).bindTooltip(`<b>${esc(w.id)}</b> · ${esc(w.title)}<br>${WO_ST[w.status][0]} · ${WO_PRI[w.priority][0]}`, {direction: 'top', offset: [0, -34], className: 'hd-tip'})
      .on('click', e => { L.DomEvent.stop(e); select('wo', w.id); }).addTo(L_.wo); }
}
function woClear() { if (woLayer) { map.removeLayer(woLayer); woLayer = null; } }
function woPulse(w) { woClear(); woLayer = L.layerGroup().addTo(map);
  L.marker(w.coords, {interactive: false, zIndexOffset: 3000, icon: L.divIcon({className: 'wo-ring', iconSize: [70, 70], iconAnchor: [35, 35], html: '<i></i><i></i>'})}).addTo(woLayer);
  if (myPos) gpsLine(w); }
function gpsLine(w) { if (!gpsLayer || !myPos) return; gpsLayer.eachLayer(l => l._woLine && gpsLayer.removeLayer(l));
  const ln = L.polyline([myPos, w.coords], {color: '#1f6fd6', weight: 3, dashArray: '6 6'}); ln._woLine = true; ln.addTo(gpsLayer);
  const d = map.distance(myPos, w.coords), el = $('#wo-dist'); if (el) el.innerHTML = `<b>${d < 1000 ? Math.round(d * 1.0936) + ' yd' : (d / 1609).toFixed(2) + ' mi'}</b> ${compass(myPos, w.coords)} of you · ±${Math.round(myPos.acc)} m GPS`; }
function startGPS(w) {
  if (!navigator.geolocation) return toast('This browser has no GPS access');
  if (!window.isSecureContext) toast('Phone GPS needs an https link. Use the Directions button instead.');
  if (gpsWatch != null) navigator.geolocation.clearWatch(gpsWatch);
  if (!gpsLayer) gpsLayer = L.layerGroup().addTo(map);
  gpsWatch = navigator.geolocation.watchPosition(p => { myPos = [p.coords.latitude, p.coords.longitude]; myPos.acc = p.coords.accuracy;
      gpsLayer.eachLayer(l => !l._woLine && gpsLayer.removeLayer(l));
      L.circle(myPos, {radius: p.coords.accuracy, color: '#1f6fd6', weight: 1, fillOpacity: .1, interactive: false}).addTo(gpsLayer);
      L.circleMarker(myPos, {radius: 7, color: '#fff', weight: 3, fillColor: '#1f6fd6', fillOpacity: 1}).bindTooltip('You').addTo(gpsLayer);
      const cur = sel.type === 'wo' && woById(sel.id); if (cur) { gpsLine(cur); if (!gpsLayer._fit) { map.fitBounds([myPos, cur.coords], {padding: [50, 50], maxZoom: 20}); gpsLayer._fit = 1; } } },
    err => { const el = $('#wo-dist'); if (el) el.textContent = 'Location unavailable (' + err.message + '). Use Directions.'; }, {enableHighAccuracy: true, maximumAge: 5000, timeout: 15000});
}

/* superintendent: drop a pin, describe the problem */
function startReport(coords, aid, pre = {}) {
  if (!coords) { reportMode = true; $('#map').classList.add('picking'); $('#v-map').classList.add('nodrawer'); map.invalidateSize(); return toast('Tap the exact spot on the map'); }
  sel = {type: 'report', id: null}; $('#v-map').classList.remove('nodrawer'); map.invalidateSize();
  if (reportPin) map.removeLayer(reportPin);
  reportPin = L.marker(coords, {draggable: true, zIndexOffset: 4000, icon: woIcon({id: 'New', priority: pre.priority || 'urgent', status: 'open'}, true)}).addTo(map);
  reportPin.bindTooltip('Drag to the exact spot', {direction: 'right', offset: [12, -20], permanent: true});
  map.setView(coords, Math.max(map.getZoom(), 19.5));
  const a0 = aid && assetById(aid);
  if (a0?.zone && (a0.kind === 'rotor' || a0.kind === 'spray')) showFocus(a0.zone, a0.id);
  const draw = (c, chosen) => { const near = nearbyAssets(c); if (!chosen && near[0] && near[0][1] <= 8) chosen = near[0][0].id; const pl = placeOf(c, chosen);
    $('#rp-loc').innerHTML = `${esc(pl.text)}<div class="note">${c[0].toFixed(6)}, ${c[1].toFixed(6)}</div>`;
    $('#rp-asset').innerHTML = `<option value="">No specific item (spot on the ground)</option>` + [...(chosen && !near.some(p => p[0].id === chosen) ? [[assetById(chosen), map.distance(assetById(chosen).geom.coords?.[0]?.length ? assetById(chosen).geom.coords[0] : assetById(chosen).geom.coords, c)]] : []), ...near]
      .map(([a, d]) => `<option value="${a.id}" ${a.id === chosen ? 'selected' : ''}>${esc(a.id)} · ${a.kind.replace('_', ' ')} · ${Math.round(d)} m away</option>`).join(''); };
  $('#drawer').innerHTML = closeBtn + `<div class="sec"><h2>Report a problem</h2><div class="sub">The technician sees this pin, your note and the item on their phone.</div>
   <form class="f" id="rpf"><label>Where</label><div id="rp-loc" class="card" style="padding:8px"></div><div class="note">Drag the pin to the exact spot (wet area, broken head, leak).</div>
    <label>Item to fix</label><select name="asset_id" id="rp-asset"></select>
    <div class="grid2"><div><label>Problem</label><select name="type">${WO_TYPES.map(t => `<option ${t === pre.type ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
     <div><label>Priority</label><select name="priority">${Object.entries(WO_PRI).map(([k, v]) => `<option value="${k}" ${k === (pre.priority || 'high') ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div></div>
    <label>Short title</label><input name="title" required value="${esc(pre.title || (aid ? 'Problem at ' + aid : ''))}" placeholder="e.g. Head 12-4 geysering">
    <label>Notes for the technician</label><textarea name="note" rows="4" placeholder="What you saw, when, and what to check first">${esc(pre.note || '')}</textarea>
    <label>Assign to</label><input name="assigned_to" list="techs" placeholder="Technician name (optional)"><datalist id="techs">${[...new Set((B.workorders||[]).map(w => w.assigned_to).filter(Boolean))].map(n => `<option>${esc(n)}</option>`).join('')}</datalist>
    <label><input type="checkbox" name="mark_asset" checked style="width:auto"> Mark the item as “needs repair” on the map</label>
    <p><button class="pri">Send to technicians</button></p></form></div>`;
  draw(coords, aid);
  if (COURSE_ROLE === 'superintendent') api(`/api/course/${COURSE}/team`).then(t => { const dl = $('#techs'); if (!dl) return;
    dl.innerHTML = t.team.filter(m => m.role === 'technician').map(m => `<option value="${esc(m.username)}">${esc(m.name)} (technician)</option>`).join('') + dl.innerHTML;
    const inp = $('#rpf [name=assigned_to]'); if (inp) inp.placeholder = t.privacy?.tech_sees === 'assigned' ? 'Technician username: they only see orders assigned to them' : 'Technician (optional): every technician sees every order'; }).catch(() => {});
  reportPin.on('dragend', () => { const ll = reportPin.getLatLng(); draw([+ll.lat.toFixed(7), +ll.lng.toFixed(7)], $('#rp-asset').value || null); });
  $('#rpf').onsubmit = async e => { e.preventDefault(); const d = Object.fromEntries(new FormData(e.target)); const ll = reportPin.getLatLng();
    const w = await api(`/api/course/${COURSE}/workorder`, {...d, mark_asset: !!d.mark_asset, coords: [+ll.lat.toFixed(7), +ll.lng.toFixed(7)], alert_id: pre.alert_id, who: ME || 'superintendent'});
    map.removeLayer(reportPin); reportPin = null; toast(w.id + ' sent to technicians'); sel = {type: 'wo', id: w.id}; await reload('Work order ' + w.id + ' created'); };
}

/* the work order itself: what technicians open on their phone */
function drawerWO(w) {
  const a = w.asset_id && assetById(w.asset_id), pl = placeOf(w.coords, w.asset_id);
  const shut = a ? hydraulicTrace(a).find(x => x.kind === 'isolation_valve') : null, iv = shut || pl.nearIV?.[0];
  const ctl = a?.props?.controller, P = a?.props || {};
  const spec = a ? [['Model', [P.manufacturer, P.model].filter(x => x && x !== 'Unknown').join(' ') || 'Unknown'], ['Nozzle', P.nozzle], ['Arc', P.arc != null ? P.arc + '°' : null], ['Throw', P.radius_ft ? P.radius_ft + ' ft' : null],
    ['Controller / station', ctl ? ctl + ' / ' + (P.station ?? '?') : null], ['Pipe', P.size || P.diameter_in && P.diameter_in + '″'], ['Status on map', P.status]].filter(r => r[1] != null && r[1] !== '') : [];
  const gm = `https://www.google.com/maps/dir/?api=1&destination=${w.coords[0]},${w.coords[1]}&travelmode=walking`, am = `https://maps.apple.com/?daddr=${w.coords[0]},${w.coords[1]}&dirflg=w&t=k`;
  const tech = ROLE === 'tech', st = w.status;
  const act = tech ? (st === 'closed' ? '' : `<form class="f" id="wof"><h3>Update</h3>
     <div class="wo-acts">${st === 'open' || st === 'cant_fix' ? `<label class="wo-b"><input type="radio" name="status" value="in_progress" checked><span>▶ Start work</span></label>` : ''}
      <label class="wo-b"><input type="radio" name="status" value="fixed" ${st === 'in_progress' ? 'checked' : ''}><span>✓ Fixed</span></label>
      <label class="wo-b"><input type="radio" name="status" value="cant_fix"><span>✕ Can't fix yet</span></label>
      <label class="wo-b"><input type="radio" name="status" value="${st}"><span>Note only</span></label></div>
     <label>What you found / did</label><textarea name="note" rows="3" placeholder="e.g. Replaced cracked swing joint; tested 5 min, no leak"></textarea>
     <label>Photo</label><input type="file" name="photo" accept="image/*" capture="environment">
     <label><input type="checkbox" name="gps" style="width:auto"> Attach my GPS position</label>
     <p><button class="pri big">Save update</button></p></form>`)
    : `<form class="f" id="wof"><h3>Manage</h3><div class="grid2"><div><label>Assign to</label><input name="assigned_to" value="${esc(w.assigned_to || '')}" placeholder="Technician name"></div>
      <div><label>Priority</label><select name="priority">${Object.entries(WO_PRI).map(([k, v]) => `<option value="${k}" ${k === w.priority ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div></div>
      <label>Status</label><select name="status">${Object.entries(WO_ST).map(([k, v]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${v[0]}${k === 'closed' ? ' (checked, done)' : ''}</option>`).join('')}</select>
      <label>Note</label><textarea name="note" rows="2" placeholder="Extra detail for the technician"></textarea><p><button class="pri">Save</button></p></form>`;
  $('#drawer').innerHTML = closeBtn + `<div class="sec wo-d">
   <div class="row"><span class="badge" style="background:${WO_PRI[w.priority][1]};color:#fff">${WO_PRI[w.priority][0]}</span><span class="badge ${WO_ST[st][1]}">${WO_ST[st][0]}</span><span class="sub">${esc(w.id)}${w.label ? ' · ' + esc(w.label) : ''}</span></div>
   <h2 style="margin:6px 0 2px">${esc(w.title)}</h2><div class="sub">${esc(w.type)} · reported by ${esc(w.created_by)} ${fmtD(w.created_at)}${w.assigned_to ? ' · assigned to <b>' + esc(w.assigned_to) + '</b>' : ' · unassigned'}</div>
   <div class="wo-note"><b>Superintendent's note</b><p>${esc(w.note || '(no note)').replace(/\n/g, '<br>')}</p></div>
   <div class="card wo-where"><b>📍 ${esc(pl.text)}</b><div class="note">${w.coords[0].toFixed(6)}, ${w.coords[1].toFixed(6)} · pin on the aerial above${a ? ' marks ' + esc(a.id) : ''}</div>
    <div id="wo-dist" class="note"></div>
    <div class="wo-nav"><a class="btn pri" href="${gm}" target="_blank" rel="noopener">Directions (Google)</a><a class="btn" href="${am}" target="_blank" rel="noopener">Apple Maps</a><button class="sm" id="wo-gps">Show me on the map</button><button class="sm" id="wo-zoom">Zoom to pin</button></div></div>
   ${a ? `<div class="card"><b>Item: <a href="#" data-a="${a.id}">${esc(a.id)}</a></b> <span class="sub">${a.kind.replace('_', ' ')}${a.zone ? ' · zone ' + a.zone : ''}</span><table class="kv">${spec.map(([k, v]) => `<tr><td>${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>
     ${(a.service || []).length ? `<div class="note">Last service: ${fmtD(a.service.at(-1).at)} — ${esc(a.service.at(-1).action)}</div>` : ''}</div>` : ''}
   ${iv ? `<div class="card wo-shut"><b>🔧 Shut off first: <a href="#" data-iv="${iv.id}">${esc(iv.id)}</a></b><div class="note">${shut ? 'Upstream gate valve on this item’s supply' : 'Nearest gate valve (' + Math.round(pl.nearIV[1]) + ' m)'}${ctl ? ` · or turn off ${esc(ctl)} station ${esc(P.station)} at the satellite` : ''}. Tap to see it on the map.</div></div>` : ''}
   <h3>Updates</h3>${w.updates.length ? w.updates.slice().reverse().map(u => `<div class="wo-u"><span class="badge ${WO_ST[u.status]?.[1] || ''}">${WO_ST[u.status]?.[0] || esc(u.status)}</span> <b>${esc(u.who)}</b> <span class="note">${fmtD(u.at)}</span>
     ${u.note ? `<div>${esc(u.note)}</div>` : ''}${(u.changes || []).map(c => `<div class="note">${esc(c)}</div>`).join('')}${u.photo ? `<a href="${u.photo}" target="_blank"><img src="${u.photo}" class="wo-ph"></a>` : ''}${u.gps ? `<div class="note">GPS ${u.gps.map(x => (+x).toFixed(6)).join(', ')}</div>` : ''}</div>`).join('') : '<div class="note">None yet</div>'}
   ${act}</div>`;
  $('#drawer').onclick = e => { const x = e.target.closest('[data-a]'); if (x) { e.preventDefault(); return select('asset', x.dataset.a); }
    const v = e.target.closest('[data-iv]'); if (v) { e.preventDefault(); const ivA = assetById(v.dataset.iv); map.fitBounds([w.coords, ivA.geom.coords], {padding: [60, 60], maxZoom: 20});
      if (traceLayer) map.removeLayer(traceLayer); traceLayer = L.layerGroup([L.circleMarker(ivA.geom.coords, {radius: 14, color: '#00e5ff', weight: 4, fill: false})]).addTo(map); } };
  $('#wo-gps').onclick = () => { if (gpsLayer) gpsLayer._fit = 0; startGPS(w); };
  $('#wo-zoom').onclick = () => map.setView(w.coords, 20.5);
  if (myPos) gpsLine(w);
  const f = $('#wof'); if (f) f.onsubmit = async e => { e.preventDefault(); const fd = new FormData(f); const b = {id: w.id, status: fd.get('status'), note: fd.get('note'), who: ME || (tech ? 'technician' : 'superintendent')};
    if (!tech) { b.assigned_to = fd.get('assigned_to'); b.priority = fd.get('priority'); }
    if (tech && b.status === 'fixed' && !b.note.trim()) return toast('Say what you fixed');
    b.photo = await fileData(fd.get('photo'));
    if (fd.get('gps')) { try { const p = await new Promise((r, j) => navigator.geolocation.getCurrentPosition(r, j, {enableHighAccuracy: true, timeout: 8000})); b.gps = [p.coords.latitude, p.coords.longitude]; } catch (err) { toast('GPS unavailable — saved without it'); } }
    await api(`/api/course/${COURSE}/workorder`, b); toast(w.id + ' updated'); reload(`${w.id} → ${b.status}`); };
}

/* list view: technician's phone queue / superintendent's tracker */
let woFilter = 'active';
/* live work orders: every open screen checks for new and changed orders every 15 s and when the phone comes back to the app */
let WO_CHECKED = null;
const woSig = w => [w.id, w.status, w.updates?.length || 0, w.assigned_to || '', w.priority, w.title].join(':');
async function syncWO() {
  if (!B || !COURSE || document.hidden || !USER) return;
  const cid = COURSE; let r; try { r = await api(`/api/course/${cid}/workorders`); } catch (e) { return; }
  if (cid !== COURSE || !B) return;
  WO_CHECKED = new Date(); const stamp = $('#wo-stamp'); if (stamp) stamp.textContent = WO_CHECKED.toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false});
  const before = Object.fromEntries((B.workorders || []).map(w => [w.id, w]));
  if (r.workorders.length === Object.keys(before).length && r.workorders.every(w => before[w.id] && woSig(before[w.id]) === woSig(w))) return;
  const fresh = r.workorders.filter(w => !before[w.id]), moved = r.workorders.filter(w => before[w.id] && before[w.id].status !== w.status);
  B.workorders = r.workorders;
  if (map && L_.wo) { L_.wo.clearLayers(); drawWOPins(); }
  const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && document.activeElement.closest('#drawer, #v-wo');
  if (view === 'wo' && !typing) renderWO();
  if (sel?.type === 'wo' && !typing && woById(sel.id)) select('wo', sel.id, true);
  updateWOBadge();
  for (const w of fresh) { toast(`New work order ${w.id}: ${w.title}`); if (ROLE === 'tech') navigator.vibrate?.([150, 80, 150]); }
  for (const w of moved) if (!fresh.includes(w)) toast(`${w.id} is now ${WO_ST[w.status][0]}`);
}
function updateWOBadge() {
  const b = $('#nav [data-v=wo]'); if (!b || !B) return;
  const n = (B.workorders || []).filter(w => w.status !== 'closed' && (ROLE !== 'tech' || w.status !== 'fixed')).length;
  b.innerHTML = 'Work orders' + (n ? ` <span class="navc">${n}</span>` : '');
}
setInterval(syncWO, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) syncWO(); });
window.addEventListener('focus', () => syncWO());

function renderWO() {
  const all = (B.workorders || []).slice(), tech = ROLE === 'tech';
  const active = w => w.status !== 'closed' && (!tech || w.status !== 'fixed');
  const list = all.filter(w => woFilter === 'all' ? true : woFilter === 'mine' ? active(w) && ME && [ME.toLowerCase(), (USER?.username || '').toLowerCase()].includes((w.assigned_to || '').toLowerCase()) : woFilter === 'done' ? !active(w) : active(w))
    .sort((a, b) => WO_PRI[a.priority][2] - WO_PRI[b.priority][2] || (myPos ? map.distance(myPos, a.coords) - map.distance(myPos, b.coords) : b.created_at.localeCompare(a.created_at)));
  const n = k => all.filter(w => w.status === k).length;
  $('#v-wo').innerHTML = `<div class="wo-page"><h1>${tech ? 'My work orders' : 'Work orders'}</h1>
   <p class="note">${tech ? 'Problems the superintendent pinned on the course. Tap one to see exactly where it is, the item, and which valve to shut off.' : 'Report a problem from the map (⚠ Report problem, then tap the spot), from any head, valve or pipe, or from an alert. Technicians see it on their phone with your note and the exact pin.'}</p>
   <div class="kpis wo-k"><div class="kpi"><b style="color:var(--check)">${n('open')}</b><span>Open</span></div><div class="kpi"><b style="color:var(--water)">${n('in_progress')}</b><span>In progress</span></div><div class="kpi"><b style="color:var(--hold)">${n('fixed')}</b><span>Fixed, to check</span></div><div class="kpi"><b>${n('closed')}</b><span>Closed</span></div></div>
   <div class="row wo-f">${[['active', 'To do'], ...(tech ? [['mine', 'Assigned to me']] : []), ['done', tech ? 'Done' : 'Fixed & closed'], ['all', 'All']].map(([k, l]) => `<button class="sm ${woFilter === k ? 'on' : ''}" data-f="${k}">${l}</button>`).join('')}
    ${tech ? `<span class="grow"></span><button class="sm" id="wo-near">📍 Sort by distance</button>` : `<span class="grow"></span><button class="pri sm" id="wo-new">⚠ Report problem</button>`}</div>
   <p class="note" style="margin:6px 0">Live: new and updated orders appear on their own (checked every 15 s, last <span id="wo-stamp">${WO_CHECKED ? WO_CHECKED.toLocaleTimeString('en-US', {hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false}) : 'just now'}</span>) <button class="sm" id="wo-sync">↻ Check now</button></p>
   ${tech ? `<p class="note" style="margin:6px 0">Signed in as <b>${esc(ME)}</b>${B.course.privacy?.tech_sees === 'assigned' && COURSE_ROLE === 'technician' ? ' · you see the orders assigned to you' : ''}</p>` : ''}
   ${list.map(w => { const pl = placeOf(w.coords, w.asset_id), d = myPos ? map.distance(myPos, w.coords) : null;
     return `<div class="card wo-c" data-wo="${w.id}" style="border-left:6px solid ${WO_PRI[w.priority][1]}"><div class="row"><b class="grow">${esc(w.title)}</b><span class="badge ${WO_ST[w.status][1]}">${WO_ST[w.status][0]}</span></div>
      <div class="sub">${esc(w.id)} · ${WO_PRI[w.priority][0]} · ${esc(w.type)}${w.asset_id ? ' · item <b>' + esc(w.asset_id) + '</b>' : ''}</div>
      <div class="note">📍 ${esc(pl.text)}${d != null ? ` · <b>${Math.round(d * 1.0936)} yd ${compass(myPos, w.coords)}</b>` : ''}</div>
      <div class="wo-snip">${esc((w.note || '').slice(0, 140))}${(w.note || '').length > 140 ? '…' : ''}</div>
      <div class="note">${w.assigned_to ? 'Assigned to ' + esc(w.assigned_to) : 'Unassigned'} · ${fmtD((w.updates.at(-1) || w).at || w.created_at)}</div></div>`; }).join('') || '<p class="note">Nothing here.</p>'}</div>`;
  updateWOBadge();
  $('#v-wo').onclick = e => { const f = e.target.closest('[data-f]'); if (f) { woFilter = f.dataset.f; return renderWO(); }
    if (e.target.id === 'wo-sync') { e.target.disabled = true; return syncWO().then(() => { toast('Work orders up to date'); renderWO(); }); }
    if (e.target.id === 'wo-new') { goMap(); return startReport(null); }
    if (e.target.id === 'wo-near') { if (!window.isSecureContext) toast('Phone GPS needs an https link'); return navigator.geolocation?.getCurrentPosition(p => { myPos = [p.coords.latitude, p.coords.longitude]; myPos.acc = p.coords.accuracy; renderWO(); }, err => toast('Location unavailable: ' + err.message), {enableHighAccuracy: true, timeout: 10000}); }
    const c = e.target.closest('[data-wo]'); if (c) { goMap(); select('wo', c.dataset.wo); } };
}

/* roles: a technician link opens straight into the work-order queue */
function applyRole() {
  document.body.classList.toggle('tech', ROLE === 'tech');
  document.body.classList.toggle('techonly', COURSE_ROLE === 'technician');
  $('#roleBtn').textContent = COURSE_ROLE === 'technician' ? '🔧 Technician' : ROLE === 'tech' ? '👁 Technician preview' : '👤 Superintendent';
  $('#roleBtn').title = COURSE_ROLE === 'technician' ? 'Your role on this course' : 'Preview what your technicians see';
  $('#reset').hidden = !(COURSE === 'um' && COURSE_ROLE === 'superintendent');
  if (ROLE === 'tech' && !['map', 'wo', 'field'].includes(view)) { view = 'wo'; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v === 'wo')); renderView(); }
}
$('#roleBtn').onclick = () => { if (COURSE_ROLE !== 'superintendent') return; PREVIEW_TECH = !PREVIEW_TECH; ROLE = PREVIEW_TECH ? 'tech' : 'super'; applyRole(); if (B) { renderView(); if (sel.type) select(sel.type, sel.id, true); } };
$('#mapReport').onclick = e => { e.stopPropagation(); startReport(null); };
['#maptools', '#layers', '#legend'].forEach(q => L.DomEvent.disableClickPropagation($(q)));
// start-up (sign-in, my courses, reopening the last course) is in account.js

document.addEventListener('click', e => { if (e.target.closest('[data-goleak]')) { e.preventDefault(); view = 'hyd'; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v === 'hyd')); renderView(); } });
document.addEventListener('click', e => { const g = e.target.closest('[data-goz]'); if (!g) return; e.preventDefault(); view = 'map'; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v==='map')); renderView(); select('zone', g.dataset.goz); });
$('#reset').onclick = async () => { if (!confirm('Put the U-M demo back to its seeded scenario? Other courses and accounts are kept.')) return; await api('/api/reset', {}); DATE = null; sel = {}; toast('Demo reset'); if (COURSE) reload(); };

