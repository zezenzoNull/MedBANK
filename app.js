(function(){
'use strict';
const BANK = window.BANK || {meta:{taxonomy:{}},items:[]};
const SUBJ = ['Medicine','Surgery','OBG','Paediatrics','ENT','Ophthalmology'];
const KEY = 'mbbs-mcq-v1';
const $ = s => document.querySelector(s);
// every dynamic value passes through esc() before joining markup; frag() parses the escaped template
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const frag = html => document.createRange().createContextualFragment(html);
const put = (el, html) => el.replaceChildren(frag(html));
const add = (el, html) => el.append(frag(html));
const today = () => { const d = new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); };
const addDays = (s, n) => { const d = new Date(s+'T00:00:00'); d.setDate(d.getDate()+n); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); };
const daysBetween = (a, b) => Math.round((new Date(b+'T00:00:00') - new Date(a+'T00:00:00'))/864e5);

const ALL = BANK.items;
const scored = x => (x.v === 'keyed' || x.v === 'draft' || x.v === 'checked') && !(x.flags||[]).includes('exclude') && typeof x.a === 'number';
const POOL = ALL.filter(scored);
const BYID = Object.fromEntries(ALL.map(x => [x.id, x]));
const cleanOpt = s => String(s).replace(/^\s*\(?[a-eA-E][\.\)]\s+/, '');
const noShuffle = x => x.o.some(o => /all of the above|none of the above|\bboth\b|neither|\b[a-d] and [a-d]\b|^\s*[a-d]\s*,|\bi+\s*,|above/i.test(cleanOpt(o)));

const blank = () => ({v:1, settings:{daily:60, exam:'2027-01-15', subjects:SUBJ.slice(), types:['real','adapted','generated']}, q:{}, bm:{}, notes:{}, round:{cur:1, hist:{}}, log:{}});
let S = blank();
try { const raw = localStorage.getItem(KEY); if (raw) S = Object.assign(blank(), JSON.parse(raw)); } catch(e) {}
let dbDoc = null, saveT = null, syncNote = 'Saved on this device';
function save(){
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e) {}
  if (dbDoc) { clearTimeout(saveT); saveT = setTimeout(() => dbDoc.set({json: JSON.stringify(S), at: Date.now()}).then(()=>{syncNote='Synced to your Claude account';}).catch(()=>{syncNote='Sync failed; saved on this device';}), 1500); }
}
(async function initSync(){
  try {
    if (!window.claude || !claude.use) return;
    const db = await claude.use('db'), user = await claude.use('user');
    if (!db || !user) return;
    const id = await user.id(); if (!id) return;
    dbDoc = db.doc('data/users/'+id+'/state/main');
    const snap = await Promise.race([dbDoc.get(), new Promise((_,r)=>setTimeout(()=>r('timeout'),10000))]);
    const remote = snap && (typeof snap.data === 'function' ? snap.data() : (snap.data || snap));
    if (remote && remote.json) {
      const R = JSON.parse(remote.json);
      if (Object.keys(R.q||{}).length >= Object.keys(S.q).length) { S = Object.assign(blank(), R); try{localStorage.setItem(KEY, JSON.stringify(S));}catch(e){} }
      else save();
    } else if (Object.keys(S.q).length) save();
    syncNote = 'Synced to your Claude account'; if (view !== 'quiz') render();
  } catch(e) { /* stay local */ }
})();

const inScope = x => S.settings.subjects.includes(x.s) && S.settings.types.includes(x.ty);
const pool = () => POOL.filter(inScope);
function hash(s){ let h = 2166136261; for (let i=0;i<s.length;i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h>>>0; }
let nonce = 1; const rnd = s => hash(s + ':' + (nonce++));

function roundOrder(k){
  const by = {}; pool().forEach(x => (by[x.s] = by[x.s] || []).push(x));
  Object.values(by).forEach(a => a.sort((p,q) => (k===1 ? (p.uni==='BFUHS'?0:1)-(q.uni==='BFUHS'?0:1) : 0) || (hash(p.id+k) - hash(q.id+k))));
  const out = []; let more = true, i = 0;
  while (more) { more = false; for (const s of SUBJ) { const a = by[s]; if (a && i < a.length) { out.push(a[i]); more = true; } } i++; }
  return out;
}
function roundState(k){ return S.round.hist[k] || (S.round.hist[k] = {done:{}, ok:0, n:0, started: today()}); }
function nextRoundItems(n){
  const k = S.round.cur, R = roundState(k), out = [];
  for (const x of roundOrder(k)) {
    if (out.length >= n) break;
    if (R.done[x.id] !== undefined) continue;
    let pick = x;
    if (k >= 2 && x.c) {
      const twin = POOL.find(y => y.id !== x.id && inScope(y) && (y.var === x.c || (x.var && (y.c === x.var || y.var === x.var))) && !S.q[y.id]);
      if (twin) pick = twin;
    }
    out.push({item: pick, roundFor: x.id});
  }
  return out;
}
function roundProgress(k){ const R = roundState(k); return {done: Object.keys(R.done).length, total: pool().length, ok: R.ok, att: R.n}; }

function grade(x, ok){
  const t = today(); const q = S.q[x.id] || (S.q[x.id] = {n:0, c:0, r:0, e:2.3, i:0, due:t});
  q.n++; if (ok) q.c++; q.last = t; q.lastOk = ok;
  if (ok) { q.r++; q.i = q.r === 1 ? 3 : q.r === 2 ? 7 : Math.round(Math.max(q.i,1) * q.e); q.e = Math.min(2.8, q.e + 0.05); }
  else { q.r = 0; q.i = 1; q.e = Math.max(1.3, q.e - 0.2); }
  q.due = addDays(t, q.i);
  const L = S.log[t] || (S.log[t] = {n:0, c:0}); L.n++; if (ok) L.c++;
}
const dueItems = () => pool().filter(x => S.q[x.id] && S.q[x.id].due <= today());

let SESS = null, view = 'home';
function startSession(list, label, opts){
  opts = opts || {};
  if (!list.length) { toast('Nothing to practise with these settings.'); return; }
  if (S.resume) return ask('Start a new session? Your unfinished session will be discarded.', 'Start', () => { delete S.resume; startSession(list, label, opts); });
  SESS = {label, list: list.map(e => e.item ? e : {item: e}), i: 0, ok: 0, done: 0, wrongs: [], isRound: !!opts.isRound, answered: null, order: null};
  saveResume();
  view = 'quiz'; render();
}
function saveResume(){
  const s = SESS;
  S.resume = {label: s.label, isRound: s.isRound, i: s.i + (s.answered !== null ? 1 : 0), ok: s.ok, done: s.done, list: s.list.map(e => ({id: e.item.id, roundFor: e.roundFor, review: e.review, again: e.again})), wrongs: s.wrongs.map(e => e.item.id), savedAt: Date.now()};
  save();
}
function saveAndExit(){ saveResume(); toast('Saved — resume from Today or Practice'); view = 'home'; render(); }
function resumeSession(){
  const r = S.resume; if (!r) return;
  const list = r.list.filter(e => BYID[e.id]), i = r.list.slice(0, r.i).filter(e => BYID[e.id]).length;
  if (!list.length) { delete S.resume; save(); return render(); }
  SESS = {label: r.label, list: list.map(e => ({item: BYID[e.id], roundFor: e.roundFor, review: e.review, again: e.again})), i, ok: r.ok, done: r.done, wrongs: r.wrongs.filter(id => BYID[id]).map(id => ({item: BYID[id], again: true})), isRound: r.isRound, answered: null, order: null};
  if (SESS.i >= SESS.list.length && SESS.wrongs.length) { SESS.list.push(...SESS.wrongs); SESS.wrongs = []; }
  saveResume();
  view = 'quiz'; render();
}
function resumeCard(){
  const r = S.resume;
  return r ? `<div class="card"><b>Unfinished session: ${esc(r.label)} — question ${esc(Math.min(r.i+1, r.list.length))} of ${esc(r.list.length)}</b><div class="row"><button class="btn pri" id="resume">Resume</button><button class="btn" id="discard">Discard</button></div></div>` : '';
}
function bindResume(){
  const b = $('#resume'); if (!b) return;
  b.onclick = resumeSession;
  $('#discard').onclick = () => ask('Discard your unfinished session?', 'Discard', () => { delete S.resume; save(); render(); });
}
function dailyQueue(){
  const due = dueItems().sort((a,b) => (S.q[a.id].due < S.q[b.id].due ? -1 : 1));
  const cap = S.settings.daily, rev = due.slice(0, Math.ceil(cap * 0.5));
  return [...rev.map(x => ({item: x, review: true})), ...nextRoundItems(Math.max(0, cap - rev.length))];
}

const VIEWS = [['home','Today'],['practice','Practice'],['stats','Progress'],['settings','Settings']];
function nav(){ put($('#nav'), VIEWS.map(([k,l]) => `<button class="${view===k || (view==='quiz'&&k==='practice') || (view==='browse'&&k==='practice')?'on':''}" data-v="${k}">${l}</button>`).join('')); }
function render(){ nav(); $('#bar').classList.add('hide'); ({home, practice, stats, settings, quiz, browse}[view] || home)(); window.scrollTo(0,0); }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-v]'); if (!b || b.closest('.modal')) return;
  const go = () => { view = b.dataset.v; render(); };
  if (view==='quiz' && SESS && SESS.i < SESS.list.length) ask('Leave this session? Your progress is saved; resume from Today or Practice.', 'Leave', go); else go();
});
function toast(m){ const d = document.createElement('div'); d.textContent = m; d.className = 'toast'; document.body.appendChild(d); setTimeout(()=>d.remove(), 2200); }
// in-page dialogs (the claude.ai viewer blocks confirm/prompt)
function modal(html){ const m = document.createElement('div'); m.className = 'modal'; put(m, `<div class="mbox">${html}</div>`); document.body.appendChild(m); return m; }
function ask(msg, yes, onYes){ const m = modal(`<p>${esc(msg)}</p><div class="row"><button class="btn" data-x="no">Cancel</button><button class="btn pri" data-x="yes">${esc(yes)}</button></div>`);
  m.addEventListener('click', e => { const x = e.target.closest('[data-x]'); if (!x) return; m.remove(); if (x.dataset.x === 'yes') onYes(); }); }
function noteBox(cur, onSave){ const m = modal(`<label for="nb">What looks wrong with this question or answer?</label><textarea id="nb" rows="4"></textarea><div class="row"><button class="btn" data-x="no">Cancel</button><button class="btn pri" data-x="yes">Save note</button></div>`);
  const t = m.querySelector('#nb'); t.value = cur || ''; t.focus();
  m.addEventListener('click', e => { const x = e.target.closest('[data-x]'); if (!x) return; if (x.dataset.x === 'yes') onSave(t.value); m.remove(); }); }

function home(){
  const P = pool(), k = S.round.cur, rp = roundProgress(k), t = today();
  const due = dueItems().length, left = daysBetween(t, S.settings.exam), L = S.log[t] || {n:0,c:0};
  const remaining = rp.total - rp.done, perDay = left > 7 ? Math.ceil(remaining / (left - 7)) : remaining;
  const counts = {real:0, adapted:0, generated:0}; P.forEach(x => counts[x.ty]++);
  const pending = ALL.filter(x => x.v === 'unanswered').length;
  put($('#main'), `
  ${resumeCard()}
  <div class="card"><div class="grid">
    <div class="stat"><b>${left}</b><span>days to sendups (${esc(S.settings.exam)})</span></div>
    <div class="stat"><b>${L.n}</b><span>answered today${L.n?` · ${Math.round(100*L.c/L.n)}%`:''}</span></div>
    <div class="stat"><b>${due}</b><span>reviews due</span></div>
    <div class="stat"><b>${rp.done}/${rp.total}</b><span>Round ${k} covered${rp.att?` · ${Math.round(100*rp.ok/rp.att)}% right`:''}</span></div>
  </div>
  <div class="bar" style="margin-top:12px"><i style="width:${rp.total?100*rp.done/rp.total:0}%"></i></div>
  <p class="small">To finish Round ${k} a week before sendups: about <b>${perDay}</b> new questions a day.</p>
  <div class="row"><button class="btn pri" id="go">Start today's session (${Math.min(S.settings.daily, due + remaining)})</button>
  ${remaining === 0 && rp.total ? `<button class="btn" id="nextr">Start Round ${k+1}</button>` : ''}</div></div>
  <div class="card"><b>Bank</b><p class="small">${P.length} scored questions in your filter: ${counts.real} real past-paper, ${counts.adapted} adapted from BFUHS written questions, ${counts.generated} generated practice.${pending?` ${pending} more real MCQs are waiting for answer keys and are not shown yet.`:''}</p>
  <p class="small"><span class="chip real">Real PYQ</span> printed in a university paper (answer key written for this app, not an official key) · <span class="chip adapted">Adapted</span> MCQ written from a BFUHS long/short question · <span class="chip generated">Generated</span> new practice question.</p>
  <p class="small">${esc(syncNote)}. Export a backup from Settings now and then.</p></div>
  ${roundHistoryCard()}`);
  bindResume();
  $('#go').onclick = () => startSession(dailyQueue(), "Today's session", {isRound:true});
  const nr = $('#nextr'); if (nr) nr.onclick = () => { S.round.cur++; roundState(S.round.cur); save(); render(); };
}
function roundHistoryCard(){
  const ks = Object.keys(S.round.hist).map(Number).sort((a,b)=>a-b);
  if (!ks.length) return '';
  return `<div class="card"><b>Rounds</b><p class="small">Each round covers every question once (first try counts). Round 2+ shuffles options and swaps in variant twins where they exist, so you are tested on understanding rather than on remembered positions.</p>${ks.map(k => { const R = S.round.hist[k], n = Object.keys(R.done).length; return `<div class="trow"><span>Round ${k}${k===S.round.cur?' (current)':''}</span><span class="small">${n} done</span><span>${R.n?Math.round(100*R.ok/R.n)+'% right':'–'}</span></div>`; }).join('')}</div>`;
}

function weakTopics(){
  const agg = {}; for (const [id,q] of Object.entries(S.q)) { const x = BYID[id]; if (!x) continue; const k = x.s+'|'+x.t; const a = agg[k] || (agg[k] = {n:0,c:0}); a.n += q.n; a.c += q.c; }
  return new Set(Object.entries(agg).filter(([k,a]) => a.n >= 5 && a.c/a.n < 0.6).map(([k]) => k));
}
function practice(){
  const tax = BANK.meta.taxonomy || {};
  const unis = [...new Set(POOL.map(x => x.uni).filter(Boolean))].sort();
  put($('#main'), `
  ${resumeCard()}
  <div class="card"><b>Custom session</b>
  <div class="row" style="margin-top:10px">
    <label>Subject <select id="fs"><option value="">All</option>${SUBJ.map(s=>`<option>${s}</option>`).join('')}</select></label>
    <label>Topic <select id="ft"><option value="">All</option></select></label></div>
  <div class="row" style="margin-top:10px">
    <label>Type <select id="fty"><option value="">All</option><option value="real">Real PYQ</option><option value="adapted">Adapted (BFUHS)</option><option value="generated">Generated</option></select></label>
    <label>Source <select id="fu"><option value="">Any</option>${unis.map(u=>`<option>${esc(u)}</option>`).join('')}</select></label></div>
  <div class="row" style="margin-top:10px">
    <label>Which <select id="fm"><option value="unseen">Not yet attempted</option><option value="wrong">Got wrong last time</option><option value="weak">Weak topics (&lt;60%)</option><option value="bm">Bookmarked</option><option value="due">Due for review</option><option value="hy">High-yield</option><option value="sim">Other states, similar to BFUHS</option><option value="all">Everything</option></select></label>
    <label>How many <input id="fn" type="number" min="5" max="300" value="25" style="width:80px"></label></div>
  <div class="row" style="margin-top:12px"><button class="btn pri" id="go">Start</button><span class="small" id="cnt"></span></div></div>
  <div class="card"><b>Quick drills</b><div class="row" style="margin-top:8px">
    <button class="btn" data-q="wrong">All my mistakes</button><button class="btn" data-q="weak">Weak topics</button><button class="btn" data-q="mixed">Mixed 50</button><button class="btn" data-q="bm">Bookmarks</button></div></div>
  <div class="card"><b>Browse</b><p class="small">Items kept out of scored practice (ambiguous, image-dependent, or waiting for an answer key) and your error reports.</p><button class="btn" id="br">Open</button></div>`);
  bindResume();
  const fs = $('#fs'), ft = $('#ft');
  const sel = () => {
    const m = $('#fm').value, weak = weakTopics();
    return POOL.filter(x => (!fs.value || x.s === fs.value) && (!ft.value || x.t === ft.value) && (!$('#fty').value || x.ty === $('#fty').value) && (!$('#fu').value || x.uni === $('#fu').value) && S.settings.subjects.includes(x.s))
      .filter(x => { const q = S.q[x.id];
        return m==='unseen' ? !q : m==='wrong' ? (q && !q.lastOk) : m==='bm' ? S.bm[x.id] : m==='due' ? (q && q.due <= today()) : m==='hy' ? x.hy : m==='weak' ? weak.has(x.s+'|'+x.t) : m==='sim' ? (x.simBF||0) >= 0.35 : true; });
  };
  const cnt = () => { $('#cnt').textContent = sel().length + ' match'; };
  const upd = () => { put(ft, '<option value="">All</option>' + (fs.value ? (tax[fs.value]||[]).map(t=>`<option>${esc(t)}</option>`).join('') : '')); cnt(); };
  fs.onchange = upd; ['#ft','#fty','#fu','#fm'].forEach(s => $(s).onchange = cnt); upd();
  $('#go').onclick = () => { const L = sel().sort((a,b)=>rnd(a.id)-rnd(b.id)); startSession(L.slice(0, +$('#fn').value || 25), 'Custom session'); };
  document.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
    const k = b.dataset.q, weak = weakTopics(), P = pool();
    const L = k==='wrong' ? P.filter(x => S.q[x.id] && !S.q[x.id].lastOk) : k==='weak' ? P.filter(x => weak.has(x.s+'|'+x.t)) : k==='bm' ? P.filter(x => S.bm[x.id]) : P.slice();
    L.sort((a,b) => rnd(a.id) - rnd(b.id));
    startSession(L.slice(0, k==='mixed'?50:100), b.textContent);
  });
  $('#br').onclick = () => { view = 'browse'; render(); };
}

function quiz(){
  const s = SESS; if (!s) { view = 'home'; return render(); }
  if (s.i >= s.list.length) return summary();
  const e = s.list[s.i], x = e.item;
  if (!s.order) { const idx = [...Array(x.o.length).keys()]; s.order = ((S.round.cur >= 2 || !e.roundFor) && !noShuffle(x)) ? idx.sort((a,b) => rnd(x.id+a) - rnd(x.id+b)) : idx; }
  const typeLbl = {real:'Real PYQ', adapted:'Adapted · BFUHS', generated:'Generated practice'}[x.ty];
  const flags = x.flags || [];
  put($('#main'), `<div class="prog">${esc(s.label)} · ${s.i+1}/${s.list.length} · ${s.ok}/${s.done} right${e.review?' · review':''}${e.again?' · retry':''}</div>
  <div class="card">
    <div><span class="chip ${x.ty}">${typeLbl}</span><span class="chip">${esc(x.s)}</span>${x.t?`<span class="chip">${esc(x.t)}</span>`:''}${x.ty==='real'&&x.uni?`<span class="chip">${esc(x.uni)} ${esc(x.held||'')}</span>`:''}${flags.includes('ambiguous')?'<span class="chip warn">original wording ambiguous</span>':''}</div>
    <div class="stem">${esc(x.st)}</div>
    <div id="opts">${s.order.map((oi,j) => `<button class="opt" data-o="${oi}"><span class="k">${'ABCDE'[j]}</span>${esc(cleanOpt(x.o[oi]))}</button>`).join('')}</div>
    <div id="exp"></div></div>`);
  document.querySelectorAll('.opt').forEach(b => b.onclick = () => answer(+b.dataset.o));
  bar(`<button class="btn" id="bmk">${S.bm[x.id]?'★ Saved':'☆ Bookmark'}</button><button class="btn" id="skip">Skip</button><button class="btn" id="save-exit">Save &amp; exit</button>`);
  $('#bmk').onclick = toggleBm; $('#skip').onclick = next; $('#save-exit').onclick = saveAndExit;
}
function bar(html){ const b = $('#bar'); put(b, html); b.classList.remove('hide'); }
function toggleBm(){ const x = SESS.list[SESS.i].item; if (S.bm[x.id]) delete S.bm[x.id]; else S.bm[x.id] = 1; save(); $('#bmk').textContent = S.bm[x.id]?'★ Saved':'☆ Bookmark'; }
function answer(oi){
  const s = SESS, e = s.list[s.i], x = e.item; if (s.answered !== null) return;
  const ok = oi === x.a; s.answered = oi; s.done++; if (ok) s.ok++;
  grade(x, ok);
  if ((s.isRound || e.roundFor) && !e.again) { const R = roundState(S.round.cur), rid = e.roundFor || x.id; if (R.done[rid] === undefined) { R.done[rid] = ok ? 1 : 0; R.n++; if (ok) R.ok++; } }
  if (!ok && !e.again) s.wrongs.push({item: x, again: true});
  saveResume();
  document.querySelectorAll('.opt').forEach(b => { const o = +b.dataset.o; b.disabled = true; if (o === x.a) b.classList.add('ok'); else if (o === oi) b.classList.add('bad');
    const w = x.ww && x.ww[o]; if (w && o !== x.a) add(b, `<span class="why">${esc(w)}</span>`); });
  put($('#exp'), explain(x, ok));
  $('.prog').textContent = `${s.label} · ${s.i+1}/${s.list.length} · ${s.ok}/${s.done} right`;
  bar(`<button class="btn" id="bmk">${S.bm[x.id]?'★ Saved':'☆ Bookmark'}</button><button class="btn" id="rep">Report error</button><button class="btn pri" id="nx">Next</button><button class="btn" id="save-exit">Save &amp; exit</button>`);
  $('#bmk').onclick = toggleBm; $('#nx').onclick = next; $('#save-exit').onclick = saveAndExit;
  $('#rep').onclick = () => noteBox(S.notes[x.id], n => { if (n.trim()) S.notes[x.id] = n.trim(); else delete S.notes[x.id]; save(); toast('Note saved — it is included in your backup'); });
}
function next(){ const s = SESS; s.i++; s.answered = null; s.order = null; if (s.i >= s.list.length && s.wrongs.length) { s.list.push(...s.wrongs); s.wrongs = []; toast('Retrying the ones you missed'); } saveResume(); render(); }
function explain(x, ok){
  let h = `<div class="exp"><b class="${ok?'okt':'badt'}">${ok?'Correct':'Not quite'}</b> — answer: ${esc(cleanOpt(x.o[x.a]))}<p>${esc(x.ex||'')}</p>`;
  if (x.lab && x.lab.length) h += `<h4>Lab values</h4><table><tr><th>Test</th><th>Value</th><th>Reference interval</th><th>Note</th></tr>${x.lab.map(l=>`<tr><td>${esc(l.test)}</td><td>${esc(l.value)} ${esc(l.unit)}</td><td>${esc(l.reference_interval)}</td><td>${esc(l.note)}</td></tr>`).join('')}</table>`;
  if (x.tb && x.tb.rows) h += `<h4>${esc(x.tb.title||'Table')}</h4><table><tr>${(x.tb.headers||[]).map(c=>`<th>${esc(c)}</th>`).join('')}</tr>${x.tb.rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
  if (x.fl && x.fl.length) h += `<h4>Flow</h4><ol class="flow">${x.fl.map(f=>`<li>${esc(f)}</li>`).join('')}</ol>`;
  if (x.ref && x.ref.length) h += `<h4>Reference</h4><div class="small">${x.ref.map(esc).join('<br>')}</div>`;
  const status = x.v==='draft' ? 'Drafted from the BFUHS question; not yet independently re-checked — tap “Report error” if anything looks off.' : x.v==='checked' ? 'Written from the BFUHS question and re-checked on a second review (answer key and key facts). Tap “Report error” if anything looks off.' : x.v==='keyed' ? 'Answer key written for this app (not an official university key).' : '';
  h += `<h4>Source</h4><div class="small">${x.ty==='generated' ? 'Generated practice question — not from a past paper.' : esc(x.src)}${x.also&&x.also.length?`<br>Also asked: ${x.also.map(esc).join('; ')}`:''}${(x.simBF||0)>=0.35?`<br>Similar to BFUHS content (word overlap ${esc(x.simBF)}).`:''}${status?'<br>'+status:''}${x.xi?`<br>Text note: ${esc(x.xi)}`:''}</div>`;
  const q = S.q[x.id]; if (q) h += `<p class="small">You: ${q.c}/${q.n} correct · next review ${esc(q.due)}</p>`;
  return h + '</div>';
}
function summary(){
  const s = SESS;
  delete S.resume; save();
  put($('#main'), `<div class="card"><b>${esc(s.label)} — done</b><p class="big">${s.ok}/${s.done}</p><p class="small">${s.done?Math.round(100*s.ok/s.done):0}% right. Missed questions were retried once at the end (retries don't count toward round scores).</p><div class="row"><button class="btn pri" data-v="home">Back to Today</button><button class="btn" data-v="stats">See progress</button></div></div>`);
  SESS = null;
}

function stats(){
  const agg = {}, tagg = {};
  for (const [id,q] of Object.entries(S.q)) { const x = BYID[id]; if (!x) continue; const a = agg[x.s] || (agg[x.s] = {n:0,c:0,seen:0}); a.n += q.n; a.c += q.c; a.seen++; const k = x.s+'|'+(x.t||'—'); const b = tagg[k] || (tagg[k] = {n:0,c:0}); b.n += q.n; b.c += q.c; }
  const tot = {}; pool().forEach(x => tot[x.s] = (tot[x.s]||0)+1);
  const days = Object.keys(S.log).sort().slice(-14);
  const weak = Object.entries(tagg).filter(([k,a]) => a.n >= 3).sort((a,b) => a[1].c/a[1].n - b[1].c/b[1].n).slice(0, 10);
  put($('#main'), `<div class="card"><b>By subject</b>${SUBJ.map(s => { const a = agg[s] || {n:0,c:0,seen:0}; return `<div class="trow"><span>${s}<div class="bar"><i style="width:${tot[s]?100*a.seen/tot[s]:0}%"></i></div></span><span class="small">${a.seen}/${tot[s]||0}</span><span>${a.n?Math.round(100*a.c/a.n)+'% right':'–'}</span></div>`; }).join('')}<p class="small">Bar = share of that subject's questions you have attempted.</p></div>
  <div class="card"><b>Weakest topics</b>${weak.length ? weak.map(([k,a]) => `<div class="trow"><span>${esc(k.replace('|',' · '))}</span><span class="small">${a.n} tries</span><span>${Math.round(100*a.c/a.n)}%</span></div>`).join('') : '<p class="small">Answer a few more questions to see weak topics.</p>'}</div>
  <div class="card"><b>Last 14 days</b>${days.length ? days.map(d => `<div class="trow"><span>${d}</span><span class="small">${S.log[d].n} Qs</span><span>${Math.round(100*S.log[d].c/S.log[d].n)}%</span></div>`).join('') : '<p class="small">No sessions yet.</p>'}</div>
  ${roundHistoryCard()}`);
}

function settings(){
  const st = S.settings;
  put($('#main'), `<div class="card"><b>Plan</b><div class="row" style="margin-top:10px">
    <label>Questions per day <input id="sd" type="number" min="10" max="300" value="${esc(st.daily)}" style="width:80px"></label>
    <label>Sendups start <input id="se" type="date" value="${esc(st.exam)}"></label></div>
    <p class="small">About 60–80 questions fit in an hour once you get going; reviews take at most half of the daily number.</p></div>
  <div class="card"><b>Include</b><div style="margin-top:8px">${SUBJ.map(s => `<label class="cb"><input type="checkbox" class="ss" value="${s}" ${st.subjects.includes(s)?'checked':''}> ${s}</label>`).join('')}</div>
  <div>${[['real','Real PYQ'],['adapted','Adapted'],['generated','Generated']].map(([v,l]) => `<label class="cb"><input type="checkbox" class="st" value="${v}" ${st.types.includes(v)?'checked':''}> ${l}</label>`).join('')}</div></div>
  <div class="card"><b>Backup</b><p class="small">${esc(syncNote)}. Export saves all progress, bookmarks and error reports as a file you can import on another device.</p>
    <div class="row"><button class="btn" id="inst">Install as app</button><button class="btn" id="ex">Export backup</button><label class="btn">Import backup<input id="im" type="file" accept=".json,application/json" class="hide"></label><button class="btn" id="rs">Reset progress</button></div></div>
  <div class="card small">Bank built ${esc(BANK.meta.built||'')} · ${ALL.length} items · ${POOL.length} scored. Questions live in bank/bank.js, separate from the app, so corrections and new papers can be added without losing progress.</div>`);
  $('#sd').onchange = e => { st.daily = Math.max(10, +e.target.value || 60); save(); };
  $('#se').onchange = e => { st.exam = e.target.value || st.exam; save(); };
  document.querySelectorAll('.ss').forEach(c => c.onchange = () => { st.subjects = [...document.querySelectorAll('.ss:checked')].map(c=>c.value); save(); });
  document.querySelectorAll('.st').forEach(c => c.onchange = () => { st.types = [...document.querySelectorAll('.st:checked')].map(c=>c.value); save(); });
  $('#ex').onclick = exportBackup;
  $('#im').onchange = e => { const f = e.target.files[0]; if (!f) return; f.text().then(t => { const R = JSON.parse(t); if (!R.q) throw 0; S = Object.assign(blank(), R); save(); toast('Backup imported'); render(); }).catch(() => toast('That file is not a backup from this app')); };
  $('#rs').onclick = () => ask('Erase all progress, bookmarks and notes? Export a backup first if unsure.', 'Erase', () => { S = blank(); save(); render(); });
}
async function exportBackup(){
  const data = JSON.stringify(S), name = 'mbbs-mcq-backup-' + today() + '.json';
  try { const d = window.claude && claude.use ? await claude.use('downloads') : null; if (d) { await d.save({filename: name, data}); return; } } catch(e) {}
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], {type:'application/json'})); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

function browse(){
  const ex = ALL.filter(x => !scored(x) && x.v !== 'unanswered'), un = ALL.filter(x => x.v === 'unanswered');
  const notes = Object.entries(S.notes), by = {};
  un.forEach(x => by[x.uni+' · '+x.s] = (by[x.uni+' · '+x.s]||0)+1);
  put($('#main'), `<div class="card"><b>Your error reports (${notes.length})</b>${notes.map(([id,n]) => { const x = BYID[id]; return x ? `<p class="small"><b>${esc(x.st.slice(0,140))}</b><br>${esc(n)}</p>` : ''; }).join('') || '<p class="small">None yet.</p>'}</div>
  <div class="card"><b>Kept out of scoring (${ex.length})</b><p class="small">Ambiguous or image-dependent originals, with notes.</p>${ex.slice(0,200).map(x => `<p class="small"><b>${esc(x.st)}</b><br>${esc((x.flags||[]).join(', '))} — ${esc(x.ex||'')}<br><i>${esc(x.src)}</i></p>`).join('')}</div>
  <div class="card"><b>Real MCQs waiting for answer keys (${un.length})</b>${Object.entries(by).sort().map(([k,n]) => `<div class="trow"><span>${esc(k)}</span><span></span><span class="small">${n}</span></div>`).join('')}</div>`);
}

document.addEventListener('keydown', e => {
  if (view !== 'quiz' || !SESS || e.target.closest('input,textarea,select') || document.querySelector('.modal')) return;
  if (SESS.answered === null && /^[1-5a-eA-E]$/.test(e.key)) { const j = /\d/.test(e.key) ? +e.key - 1 : 'abcde'.indexOf(e.key.toLowerCase()); const b = document.querySelectorAll('.opt')[j]; if (b) b.click(); }
  else if (SESS.answered !== null && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); next(); }
});
render();

// Installable app + durable local storage (GitHub Pages / any https host)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch(e) {}
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (view === 'settings') render(); });
document.addEventListener('click', e => {
  if (!e.target.closest('#inst')) return;
  if (installEvt) { installEvt.prompt(); installEvt = null; } else toast('Use your browser menu: “Add to Home screen” / “Install app”.');
});
window.MEDBANK_canInstall = () => !!installEvt;
})();
