/* Fairway accounts: sign-in, my courses, account & privacy, course teams, and the irrigation CSV upload.
   Loaded after app.js and shares its globals (api, toast, esc, openCourse, map, B, COURSE ...). */

/* ---------------- sign in / create account ---------------- */
function showAuth(msg) {
  $('#auth').hidden = false; $('#account').hidden = true;
  const er = $('#authErr'); er.hidden = !msg; er.textContent = msg || '';
  setTimeout(() => $('#fIn [name=username]')?.focus(), 50);
}
const authTab = t => { $$('#auth .tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t)); $('#fIn').hidden = t !== 'in'; $('#fUp').hidden = t !== 'up'; $('#authErr').hidden = true; };
$('#auth .tabs').onclick = e => { const b = e.target.closest('[data-t]'); if (b) authTab(b.dataset.t); };
const authSubmit = (form, path) => async e => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(form)), btn = form.querySelector('button'); btn.disabled = true;
  try { await api(path, d); location.reload(); }  // a fresh page, so nothing from a previous account stays in memory
  catch (err) { showAuth(err.message); form.querySelector('[name=password]').value = ''; }
  finally { btn.disabled = false; }
};
$('#fIn').onsubmit = authSubmit($('#fIn'), '/api/auth/login');
$('#fUp').onsubmit = authSubmit($('#fUp'), '/api/auth/signup');
async function signOut() { try { await api('/api/auth/logout', {}); } catch (e) {} location.href = location.pathname; }

/* ---------------- my courses (the start page) ---------------- */
async function loadMe() {
  const r = await api('/api/auth/me');
  USER = r.user; MYCOURSES = r.courses; ME = USER.name;
  $('#acctBtn').textContent = '👤 ' + USER.name.split(' ')[0];
  renderHome(); return r;
}
function renderHome() {
  $('#hello').innerHTML = `Signed in as <b>${esc(USER.name)}</b>. ${MYCOURSES.length ? 'Pick a course:' : 'You are not on any course yet: find yours below, or set up a new property.'}`;
  $('#mycourses').innerHTML = MYCOURSES.map(c => `<button data-c="${esc(c.id)}"><b>${esc(c.name)}</b><small>${esc(c.city)} · ${c.role === 'technician' ? '🔧 Technician' : '👤 Superintendent'}${c.flagship ? ' · full demo' : ''}</small></button>`).join('');
}
$('#mycourses').onclick = e => { const b = e.target.closest('[data-c]'); if (b) openCourse(b.dataset.c); };
$('#home').onclick = () => { $('#account').hidden = true; goHome(); };

async function boot() {
  try { await loadMe(); } catch (e) { return showAuth(); }
  $('#auth').hidden = true;
  const last = (() => { try { return localStorage.getItem('fw-course:' + USER.username); } catch (e) {} })();
  const start = MYCOURSES.find(c => c.id === last) || (MYCOURSES.length === 1 ? MYCOURSES[0] : null);
  if (!start) return goHome();
  await openCourse(start.id);
  if (ROLE === 'tech') { view = 'wo'; $$('#nav button').forEach(x => x.classList.toggle('on', x.dataset.v === 'wo')); renderView(); }
  const id = new URLSearchParams(location.search).get('wo'); if (id && woById(id)) { goMap(); select('wo', id); }
}

/* ---------------- account, privacy, team ---------------- */
$('#acctBtn').onclick = () => { if (!USER) return showAuth(); const a = $('#account'); a.hidden = !a.hidden; if (!a.hidden) renderAccount(); };
async function renderAccount() {
  const a = $('#account');
  const sup = MYCOURSES.filter(c => c.role === 'superintendent');
  const teams = await Promise.all(sup.map(c => api(`/api/course/${c.id}/team`).then(t => [c, t]).catch(() => [c, null])));
  const pv = USER.privacy;
  a.innerHTML = `<div class="wrap">
   <div class="row"><h2 class="grow">Account</h2><button class="sm" id="acClose">✕ Close</button></div>
   <div class="card"><h3>Profile</h3><form id="acName"><label>Name (shown on work orders you update)<input name="name" value="${esc(USER.name)}" required></label>
     <p class="note">Username <b>${esc(USER.username)}</b> · member since ${esc((USER.created || '').slice(0, 10))}</p><button class="sm">Save name</button></form></div>
   <div class="card"><h3>Privacy</h3>
     <form id="acPriv">
      <label class="tog"><input type="checkbox" name="show_name" ${pv.show_name ? 'checked' : ''}><span><b>Show my name on updates.</b> Off: work-order updates and service records say only "Superintendent" or "Technician".</span></label>
      <label class="tog"><input type="checkbox" name="attach_gps" ${pv.attach_gps ? 'checked' : ''}><span><b>Attach my phone's location to updates I save.</b> Off: Fairway never stores where you were, even if you tap "use my GPS".</span></label>
     </form>
     <p class="note">What Fairway keeps private: a course and everything on it (irrigation map, work orders, photos, readings) can be opened only by people on that course's team. Your password is stored only as a salted hash. Your sign-in lasts 14 days, in a cookie page scripts cannot read; 5 wrong passwords lock an account for 10 minutes.</p>
     <button class="sm" id="acAll">Sign out of all other devices</button></div>
   <div class="card"><h3>Password</h3><form id="acPw"><label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
     <label>New password<input name="new" type="password" autocomplete="new-password" minlength="8" required></label><p class="note">At least 8 characters, with a capital letter and a number. Other devices are signed out.</p><button class="sm">Change password</button></form></div>
   <div class="card"><h3>My courses</h3>
     <table><tr><th>Course</th><th>Your role</th><th></th></tr>${MYCOURSES.map(c => `<tr><td><b>${esc(c.name)}</b><br><span class="note">${esc(c.city)}</span></td><td>${c.role === 'technician' ? 'Technician' : 'Superintendent'}</td>
       <td style="text-align:right"><button class="sm" data-open="${esc(c.id)}">Open</button> <button class="sm" data-leave="${esc(c.id)}">Leave</button></td></tr>`).join('') || '<tr><td colspan="3" class="note">None yet.</td></tr>'}</table>
     <p class="note">To manage another course too, search for it on the start page and add it, or ask its superintendent to add you to its team.</p></div>
   ${teams.map(([c, t]) => t ? `<div class="card" data-team="${esc(c.id)}"><h3>Team · ${esc(c.name)}</h3>
     <table><tr><th>Name</th><th>Username</th><th>Role</th><th></th></tr>${t.team.map(m => `<tr><td>${esc(m.name)}</td><td>${esc(m.username)}</td>
       <td><select data-role="${esc(m.user_id)}"><option value="superintendent" ${m.role === 'superintendent' ? 'selected' : ''}>Superintendent</option><option value="technician" ${m.role === 'technician' ? 'selected' : ''}>Technician</option></select></td>
       <td style="text-align:right">${m.username === USER.username ? '<span class="note">you</span>' : `<button class="sm" data-rm="${esc(m.user_id)}">Remove</button>`}</td></tr>`).join('')}</table>
     <form class="addm" style="margin-top:10px"><b>Add someone</b>
       <label>Their username<input name="username" required pattern="[A-Za-z0-9_.\\-]{3,32}"></label>
       <label>Role<select name="role"><option value="technician">Technician: sees the map and work orders, updates orders</option><option value="superintendent">Superintendent: full access, manages the team</option></select></label>
       <details><summary class="note">They don't have an account yet? Make their login here</summary>
         <label>Their name<input name="name"></label><label>Starting password (tell them in person)<input name="new_password" type="password" autocomplete="new-password"></label></details>
       <button class="sm pri">Add to team</button></form>
     <label style="margin-top:10px;display:block">Technicians on this course see
       <select data-techsees><option value="all" ${t.privacy.tech_sees === 'all' ? 'selected' : ''}>every work order</option><option value="assigned" ${t.privacy.tech_sees === 'assigned' ? 'selected' : ''}>only orders assigned to them by name</option></select></label>
     <p class="err" hidden></p></div>` : '').join('')}
   <div class="card"><h3>Sign out</h3><button class="sm" id="acOut">Sign out</button></div>
   <div class="card danger"><h3>Delete account</h3><p class="note">Removes your login and your place on every team. Course data stays with the course.</p>
     <form id="acDel"><label>Password<input name="password" type="password" autocomplete="current-password" required></label><button class="sm">Delete my account</button></form></div>
   <p class="err" id="acErr" hidden></p></div>`;
  a.hidden = false;
  const fail = (m, where) => { const e = where || $('#acErr'); e.textContent = m; e.hidden = false; };
  const form = f => Object.fromEntries(new FormData(f));
  $('#acClose').onclick = () => { a.hidden = true; };
  $('#acOut').onclick = signOut;
  $('#acAll').onclick = async () => { await api('/api/account/signout_all', {}); toast('Other devices signed out'); };
  $('#acName').onsubmit = async e => { e.preventDefault(); try { await api('/api/account/profile', form(e.target)); await loadMe(); toast('Name saved'); renderAccount(); } catch (err) { fail(err.message); } };
  $('#acPriv').onchange = async e => { try { USER.privacy = await api('/api/account/privacy', {[e.target.name]: e.target.checked}); toast('Privacy setting saved'); } catch (err) { fail(err.message); } };
  $('#acPw').onsubmit = async e => { e.preventDefault(); try { await api('/api/account/password', form(e.target)); e.target.reset(); toast('Password changed'); } catch (err) { fail(err.message); } };
  $('#acDel').onsubmit = async e => { e.preventDefault(); if (!confirm('Delete your Fairway account? This cannot be undone.')) return;
    try { await api('/api/account/delete', form(e.target)); location.href = location.pathname; } catch (err) { fail(err.message); } };
  a.onclick = async e => {
    const o = e.target.closest('[data-open]'); if (o) { a.hidden = true; return openCourse(o.dataset.open); }
    const l = e.target.closest('[data-leave]');
    if (l) { if (!confirm('Leave this course? You will lose access until someone adds you again.')) return;
      try { await api('/api/account/leave', {course_id: l.dataset.leave}); if (COURSE === l.dataset.leave) { B = null; COURSE = null; goHome(); } await loadMe(); renderAccount(); } catch (err) { fail(err.message); } return; }
    const rm = e.target.closest('[data-rm]');
    if (rm) { const card = rm.closest('[data-team]'); try { await api(`/api/course/${card.dataset.team}/team`, {op: 'remove', user_id: rm.dataset.rm}); renderAccount(); } catch (err) { fail(err.message, card.querySelector('.err')); } }
  };
  a.onchange = async e => {
    const card = e.target.closest('[data-team]'); if (!card) return;
    try {
      if (e.target.dataset.role) { await api(`/api/course/${card.dataset.team}/team`, {op: 'role', user_id: e.target.dataset.role, role: e.target.value}); toast('Role changed'); await loadMe(); }
      if ('techsees' in e.target.dataset) { await api(`/api/course/${card.dataset.team}/privacy`, {tech_sees: e.target.value}); toast('Saved'); }
    } catch (err) { fail(err.message, card.querySelector('.err')); renderAccount(); }
  };
  $$('#account .addm').forEach(f => f.onsubmit = async e => { e.preventDefault(); const card = f.closest('[data-team]');
    try { await api(`/api/course/${card.dataset.team}/team`, {op: 'add', ...form(f)}); toast('Added to the team'); renderAccount(); } catch (err) { fail(err.message, card.querySelector('.err')); } });
}

/* ---------------- irrigation map upload (superintendents) ---------------- */
let UPLOAD = null, upLayer = null;
$('#mapUpload').onclick = e => { e.stopPropagation(); if (COURSE_ROLE !== 'superintendent') return toast('Only the superintendent can upload the irrigation map'); showUpload(); };
function upClear() { if (upLayer) { map.removeLayer(upLayer); upLayer = null; } }
function showUpload(res) {
  sel = {type: 'upload', id: null}; $('#v-map').classList.remove('nodrawer'); setTimeout(() => map.invalidateSize(), 10);
  const k = res && Object.entries(res.kinds).map(([a, n]) => `${n} ${a.replace('_', ' ')}${n > 1 ? 's' : ''}`).join(', ');
  const prev = B.assets.filter(a => a.source === 'CSV upload').length;
  $('#drawer').innerHTML = closeBtn + `<div class="sec" id="upPanel"><h2>Upload irrigation map</h2>
   <p class="sub">A CSV with one row per head, valve, controller or meter, in decimal-degree <b>lat</b>/<b>lng</b> (from GPS, as-builts or your central control export). Pipes and wires are several rows sharing a <b>line_id</b>, ordered by <b>seq</b>. Rows with a new <b>zone</b> id create that zone.</p>
   <p><a href="samples/irrigation_template.csv" download>Template CSV</a> · <a href="samples/irrigation_sample_huron_hills.csv" download>Huron Hills example (simulated)</a></p>
   <button class="pri" id="upPick">${res ? 'Choose another file' : 'Choose CSV file…'}</button>
   ${COURSE === 'huron-hills' ? '<button id="upSample">Try the Huron Hills example</button>' : ''}
   ${res ? `<div class="card" style="margin-top:12px"><b>${esc(UPLOAD.name)}</b>: ${res.points} items and ${res.lines} pipe/wire runs${k ? ` (${esc(k)})` : ''}.
     ${res.new_zones.length ? `<div class="note">New zones: ${res.new_zones.map(z => `${esc(z.id)} (${esc(z.kind)}, ${z.heads} heads)`).join(', ')}. Zone type is guessed from where the heads sit; change it in zone settings.</div>` : ''}
     ${res.error_count ? `<p class="err">${res.error_count} row${res.error_count > 1 ? 's' : ''} need fixing before anything is saved:</p><div class="errs">${res.errors.map(e => `Row ${e.row}: ${esc(e.error)}`).join('<br>')}</div>`
       : `<p class="feat-ok">All rows check out. Shown on the map in orange: nothing is saved yet.</p>
          ${prev ? `<label class="tog"><input type="checkbox" id="upReplace" checked> Replace my earlier upload (${prev} items)</label>` : ''}
          <button class="pri" id="upSave">Add to the map</button>`}</div>` : ''}
   <p class="note">Uploaded items are marked "uploaded — field-verify" until a technician confirms them. Only this course's team can see them.</p></div>`;
  $('#upPick').onclick = () => { $('#csvFile').value = ''; $('#csvFile').click(); };
  const ex = $('#upSample'); if (ex) ex.onclick = async () => useCSV('irrigation_sample_huron_hills.csv (simulated)', await (await fetch('samples/irrigation_sample_huron_hills.csv')).text());
  const sv = $('#upSave'); if (sv) sv.onclick = async () => { sv.disabled = true;
    try { const r = await api(`/api/course/${COURSE}/irrigation_csv`, {rows: UPLOAD.rows, commit: true, replace: !!$('#upReplace')?.checked});
      if (!r.committed) { sv.disabled = false; return showUpload(r); }
      const pts = r.features.flatMap(f => f.geom.type === 'Point' ? [f.geom.coords] : f.geom.coords);
      upClear(); UPLOAD = null; toast(`Added ${r.points + r.lines} items to the map`); await reload('Irrigation map uploaded');
      closeDrawer(); if (pts.length) map.fitBounds(pts, {padding: [40, 40], maxZoom: 18});
    } catch (err) { sv.disabled = false; toast(err.message); } };
}
$('#csvFile').onchange = async () => { const f = $('#csvFile').files[0]; if (f) useCSV(f.name, await f.text()); };
async function useCSV(name, text) {
  const rows = parseCSV(text).filter(r => r.some(c => String(c).trim()));
  if (rows.length < 2) return toast('That file has no rows under its header');
  const hdr = rows[0].map(h => h.trim());
  UPLOAD = {name, rows: rows.slice(1).map(r => Object.fromEntries(hdr.map((h, i) => [h, r[i] ?? ''])))};
  try {
    const res = await api(`/api/course/${COURSE}/irrigation_csv`, {rows: UPLOAD.rows, replace: true});  // an earlier upload is replaced unless unticked
    upClear(); upLayer = L.layerGroup().addTo(map);
    for (const ft of res.features) (ft.geom.type === 'Point' ? L.circleMarker(ft.geom.coords, {radius: 5, color: '#fff', weight: 1.5, fillColor: '#ff8a1f', fillOpacity: 1}).bindTooltip(`${ft.id} · ${ft.kind}`)
      : L.polyline(ft.geom.coords, {color: '#ff8a1f', weight: ft.kind === 'mainline' ? 5 : 3, dashArray: '6 5'}).bindTooltip(`${ft.id} · ${ft.kind}`)).addTo(upLayer);
    const pts = res.features.flatMap(ft => ft.geom.type === 'Point' ? [ft.geom.coords] : ft.geom.coords);
    if (pts.length) map.fitBounds(pts, {padding: [40, 40], maxZoom: 18});
    showUpload(res);
  } catch (err) { toast(err.message); }
}
const _closeDrawer = closeDrawer;
closeDrawer = function () { upClear(); return _closeDrawer(); };

boot();
