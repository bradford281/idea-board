// Community Idea Board — front end (no framework, no build step).

const STATUS_LABELS = {
  open: 'Open', under_review: 'Under review', brought_to_council: 'Brought to council', done: 'Done', declined: 'Declined',
};

const state = { me: null, categories: [], sort: 'top', adminState: 'pending', ideas: [] };
const $ = (sel) => document.querySelector(sel);

// ---------- API ----------
async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : {},
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status });
  return data;
}

// ---------- Helpers ----------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtDate(sqlDate) {
  const d = new Date(sqlDate.replace(' ', 'T') + 'Z');
  return isNaN(d) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
let toastTimer;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}
function votesText(n) { return `${n} vote${n === 1 ? '' : 's'}`; }
function statusBadge(s) { return `<span class="status ${esc(s)}">${esc(STATUS_LABELS[s] || s)}</span>`; }

// ---------- Account ----------
async function loadMe() {
  const data = await api('/api/me');
  state.me = data.voter;
  state.categories = data.categories;
  state.turnstileSiteKey = data.turnstileSiteKey;
  renderAccount();
  fillCategorySelects();
  $('#tab-admin').hidden = !state.me?.isAdmin;
  $('#submit-signin').hidden = !!state.me;
  $('#submit-form').hidden = !state.me;
}

function renderAccount() {
  const el = $('#account');
  if (state.me) {
    el.innerHTML = `<span class="email" title="${esc(state.me.email)}">${esc(state.me.email)}</span>
      ${state.me.isAdmin ? '<span class="chip">Moderator</span>' : ''}
      <button class="link" data-action="signout">Sign out</button>`;
  } else {
    el.innerHTML = '<button class="primary" data-action="signin">Sign in to vote</button>';
  }
}

function fillCategorySelects() {
  const opts = state.categories.map((c) => `<option>${esc(c)}</option>`).join('');
  $('#f-category').innerHTML = '<option value="">All categories</option>' + opts;
  $('#s-category').innerHTML = opts;
  $('#s-category').value = 'Other';
}

// ---------- Turnstile (bot check on sign-in) ----------
let turnstileLoad = null;
let turnstileWidget = null;
let turnstileToken = null;

function loadTurnstile() {
  turnstileLoad ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = resolve;
    s.onerror = () => { turnstileLoad = null; reject(new Error('Could not load the verification check. Please reload the page.')); };
    document.head.appendChild(s);
  });
  return turnstileLoad;
}

async function showTurnstile() {
  if (!state.turnstileSiteKey) return;
  turnstileToken = null;
  try {
    await loadTurnstile();
    if (turnstileWidget === null) {
      turnstileWidget = window.turnstile.render('#turnstile-box', {
        sitekey: state.turnstileSiteKey,
        theme: 'auto',
        callback: (t) => { turnstileToken = t; },
        'expired-callback': () => { turnstileToken = null; },
        'error-callback': () => { turnstileToken = null; },
      });
    } else {
      window.turnstile.reset(turnstileWidget);
    }
  } catch (err) {
    const msg = $('#signin-msg'); msg.className = 'msg error'; msg.textContent = err.message;
  }
}

function openSignin() {
  $('#signin-msg').innerHTML = '';
  $('#signin-dialog').showModal();
  $('#signin-email').focus();
  showTurnstile();
}

$('#signin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#signin-msg');
  if (state.turnstileSiteKey && !turnstileToken) {
    msg.className = 'msg error'; msg.textContent = 'Please complete the verification check first.';
    return;
  }
  msg.className = 'msg'; msg.textContent = 'Sending…';
  const token = turnstileToken;
  // Tokens are single-use, so get a fresh one for any retry.
  if (state.turnstileSiteKey) { turnstileToken = null; window.turnstile?.reset(turnstileWidget); }
  try {
    const data = await api('/api/auth/request', { method: 'POST', body: { email: $('#signin-email').value, turnstileToken: token } });
    if (data.devLink) {
      msg.innerHTML = `<p><strong>Prototype mode:</strong> instead of emailing, here is your sign-in link.</p>
        <p class="devlink"><a href="${esc(data.devLink)}">Click to sign in</a></p>`;
    } else {
      msg.textContent = 'Check your email for a sign-in link. It expires in 20 minutes.';
    }
  } catch (err) {
    msg.className = 'msg error'; msg.textContent = err.message;
  }
});

// ---------- Tabs ----------
function showTab(name) {
  for (const t of ['ideas', 'submit', 'admin']) {
    $(`#tab-${t}`).setAttribute('aria-selected', String(t === name));
    $(`#panel-${t}`).hidden = t !== name;
  }
  if (name === 'admin') loadAdmin();
  if (name === 'ideas') loadIdeas();
}

$('.tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('[role="tab"]');
  if (btn) showTab(btn.id.replace('tab-', ''));
});

// ---------- Browse ----------
async function loadIdeas() {
  const params = new URLSearchParams({ sort: state.sort });
  const q = $('#q').value.trim(); if (q) params.set('q', q);
  if ($('#f-category').value) params.set('category', $('#f-category').value);
  if ($('#f-status').value) params.set('status', $('#f-status').value);
  const data = await api('/api/ideas?' + params);
  state.ideas = data.ideas;
  renderIdeas();
  renderMyPending(data.myPending);
}

function ideaCard(i) {
  return `<li class="idea" data-id="${i.id}">
    <button class="vote" data-action="vote" data-id="${i.id}" aria-pressed="${i.voted}"
      aria-label="${i.voted ? 'Remove your vote for' : 'Vote for'} “${esc(i.title)}”, ${i.votes} vote${i.votes === 1 ? '' : 's'}">
      <span class="arrow" aria-hidden="true">▲</span>
      <span class="count">${i.votes}</span>
      <span class="label">${i.voted ? 'Voted' : 'Vote'}</span>
    </button>
    <div>
      <h3>${esc(i.title)}</h3>
      <div class="meta">${statusBadge(i.status)}<span class="chip">${esc(i.category)}</span><span class="muted">${fmtDate(i.createdAt)}</span></div>
      ${i.body ? `<p>${esc(i.body)}</p>` : ''}
    </div>
  </li>`;
}

function renderIdeas() {
  const list = $('#idea-list');
  list.innerHTML = state.ideas.length
    ? state.ideas.map(ideaCard).join('')
    : '<li class="empty">No ideas match. Be the first to suggest one!</li>';
}

function renderMyPending(items) {
  const el = $('#my-pending');
  if (!items?.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="card pending-box"><h2>Your ideas waiting for review</h2>
    <ul>${items.map((i) => `<li>${esc(i.title)}</li>`).join('')}</ul></div>`;
}

async function vote(id) {
  if (!state.me) { openSignin(); return; }
  try {
    const data = await api(`/api/ideas/${id}/vote`, { method: 'POST', body: {} });
    const idea = state.ideas.find((i) => i.id === id);
    if (idea) { idea.voted = data.voted; idea.votes = data.votes; renderIdeas(); }
    toast(data.voted ? 'Vote added' : 'Vote removed');
    // Keep focus on the same button after re-render.
    document.querySelector(`.vote[data-id="${id}"]`)?.focus();
  } catch (err) { toast(err.message); }
}

const reloadIdeas = debounce(loadIdeas, 250);
$('#q').addEventListener('input', reloadIdeas);
$('#f-category').addEventListener('change', loadIdeas);
$('#f-status').addEventListener('change', loadIdeas);
$('#filters .seg').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sort]'); if (!b) return;
  state.sort = b.dataset.sort;
  for (const x of document.querySelectorAll('#filters [data-sort]')) x.setAttribute('aria-pressed', String(x === b));
  loadIdeas();
});

// ---------- Submit ----------
const checkSimilar = debounce(async () => {
  const title = $('#s-title').value.trim();
  const box = $('#similar');
  if (title.length < 5) { box.hidden = true; return; }
  const { ideas } = await api('/api/ideas/similar?q=' + encodeURIComponent(title));
  if (!ideas.length) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<h4>Similar ideas already exist. Would you rather vote for one of these?</h4>
    <ul>${ideas.map((i) => `<li><span>${esc(i.title)} <span class="muted small">(${votesText(i.votes)})</span></span>
      <button type="button" data-action="vote-similar" data-id="${i.id}" aria-pressed="${i.voted}">${i.voted ? 'Voted' : 'Vote'}</button></li>`).join('')}</ul>`;
}, 350);
$('#s-title').addEventListener('input', checkSimilar);

$('#submit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('#submit-msg');
  msg.className = 'msg'; msg.textContent = 'Submitting…';
  try {
    const data = await api('/api/ideas', {
      method: 'POST',
      body: { title: $('#s-title').value, body: $('#s-body').value, category: $('#s-category').value },
    });
    e.target.reset(); $('#s-category').value = 'Other'; $('#similar').hidden = true;
    msg.textContent = data.message;
  } catch (err) {
    msg.className = 'msg error'; msg.textContent = err.message;
  }
});

// ---------- Moderate ----------
async function loadAdmin() {
  const data = await api('/api/admin/ideas?state=' + state.adminState);
  for (const [k, v] of Object.entries(data.counts)) {
    const el = document.querySelector(`[data-count="${k}"]`); if (el) el.textContent = `(${v || 0})`;
  }
  updatePendingBadge(data.counts.pending);
  const list = $('#admin-list');
  if (!data.ideas.length) { list.innerHTML = '<li class="empty">Nothing here.</li>'; return; }
  list.innerHTML = data.ideas.map(adminItem).join('');
}

function updatePendingBadge(n) {
  const b = $('#pending-badge'); b.textContent = n || ''; b.hidden = !n;
}

function adminItem(i) {
  const merged = i.mergedIntoId != null;
  const statusOpts = Object.entries(STATUS_LABELS)
    .map(([v, l]) => `<option value="${v}" ${v === i.status ? 'selected' : ''}>${l}</option>`).join('');
  return `<li class="admin-item" data-id="${i.id}">
    <h3>#${i.id} · ${esc(i.title)}</h3>
    <div class="meta">${statusBadge(i.status)}<span class="chip">${esc(i.category)}</span>
      <span class="muted">${votesText(i.votes)} ·${fmtDate(i.createdAt)} · ${esc(i.authorEmail || 'unknown')}</span></div>
    ${i.body ? `<p>${esc(i.body)}</p>` : ''}
    ${merged ? `<p class="small">Merged into #${i.mergedIntoId}</p>` : `<div class="row">
      ${i.moderation !== 'approved' ? `<button class="primary" data-action="approve" data-id="${i.id}">Approve</button>` : ''}
      ${i.moderation !== 'hidden' ? `<button class="danger" data-action="hide" data-id="${i.id}">Hide</button>` : ''}
      <button data-action="merge" data-id="${i.id}" data-title="${esc(i.title)}">Merge into…</button>
      <label class="row small">Status
        <select data-action="status" data-id="${i.id}" aria-label="Status for #${i.id}">${statusOpts}</select></label>
    </div>`}
  </li>`;
}

async function moderate(id, patch) {
  try { await api(`/api/admin/ideas/${id}`, { method: 'POST', body: patch }); toast('Updated'); loadAdmin(); }
  catch (err) { toast(err.message); }
}

let mergeFromId = null;
async function openMerge(id, title) {
  mergeFromId = id;
  $('#merge-from-title').textContent = `#${id} “${title}”`;
  $('#merge-msg').textContent = '';
  const { ideas } = await api('/api/admin/ideas?state=approved');
  $('#merge-into').innerHTML = ideas.filter((i) => i.id !== id)
    .map((i) => `<option value="${i.id}">#${i.id} · ${esc(i.title)} (${votesText(i.votes)})</option>`).join('');
  $('#merge-dialog').showModal();
}

$('#merge-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const data = await api('/api/admin/merge', { method: 'POST', body: { fromId: mergeFromId, intoId: Number($('#merge-into').value) } });
    $('#merge-dialog').close();
    toast(`Merged. The kept idea now has ${data.votes} votes.`);
    loadAdmin();
  } catch (err) {
    const m = $('#merge-msg'); m.className = 'msg error'; m.textContent = err.message;
  }
});

$('.admin-filter').addEventListener('click', (e) => {
  const b = e.target.closest('[data-state]'); if (!b) return;
  state.adminState = b.dataset.state;
  for (const x of document.querySelectorAll('.admin-filter [data-state]')) x.setAttribute('aria-pressed', String(x === b));
  loadAdmin();
});

// ---------- Global actions ----------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]'); if (!el || el.tagName === 'SELECT') return;
  const id = Number(el.dataset.id);
  switch (el.dataset.action) {
    case 'signin': openSignin(); break;
    case 'signout': await api('/api/auth/logout', { method: 'POST', body: {} }); location.href = '/'; break;
    case 'close': el.closest('dialog').close(); break;
    case 'vote': vote(id); break;
    case 'vote-similar': await vote(id); checkSimilar(); break;
    case 'approve': moderate(id, { moderation: 'approved' }); break;
    case 'hide': moderate(id, { moderation: 'hidden' }); break;
    case 'merge': openMerge(id, el.dataset.title); break;
  }
});
document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset?.action === 'status') moderate(Number(el.dataset.id), { status: el.value });
});

// ---------- Boot ----------
(async () => {
  if (new URLSearchParams(location.search).get('login') === 'expired') {
    toast('That sign-in link expired or was already used. Please request a new one.');
    history.replaceState(null, '', '/');
  }
  await loadMe();
  await loadIdeas();
  if (state.me?.isAdmin) {
    const { counts } = await api('/api/admin/ideas?state=pending');
    updatePendingBadge(counts.pending);
  }
})();
