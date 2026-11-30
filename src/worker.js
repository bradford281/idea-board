// Community Idea Board — Cloudflare Worker API.
// Static files in /public are served by Workers Assets; this handles /api/*.

const SESSION_COOKIE = 'ib_session';
const SESSION_DAYS = 30;
const LOGIN_TOKEN_MINUTES = 20;
const MAX_IDEAS_PER_DAY = 5;

const STATUSES = ['open', 'under_review', 'brought_to_council', 'done', 'declined'];
const MODERATION = ['pending', 'approved', 'hidden'];
const CATEGORIES = ['Transportation', 'Parks & Environment', 'Safety', 'Housing', 'Community Services', 'Other'];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    }
    try {
      // Basic CSRF protection: state-changing requests must be JSON from same-origin JS.
      if (request.method === 'POST' && !(request.headers.get('content-type') || '').includes('application/json')) {
        return json({ error: 'Expected application/json' }, 415);
      }
      return await route(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      console.error(err);
      return json({ error: 'Something went wrong' }, 500);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function route(request, env, url) {
  const { pathname } = url;
  const method = request.method;
  const me = await currentVoter(request, env);

  // ---- Auth ----
  if (method === 'POST' && pathname === '/api/auth/request') return requestLogin(request, env, url);
  if (method === 'GET' && pathname === '/api/auth/verify') return verifyLogin(env, url);
  if (method === 'POST' && pathname === '/api/auth/logout') return logout(request, env);
  if (method === 'GET' && pathname === '/api/me') {
    return json({
      voter: me ? { email: me.email, isAdmin: isAdmin(env, me.email) } : null,
      categories: CATEGORIES,
      turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
    });
  }

  // ---- Public ideas ----
  if (method === 'GET' && pathname === '/api/ideas') return listIdeas(env, url, me);
  if (method === 'GET' && pathname === '/api/ideas/similar') return similarIdeas(env, url);
  if (method === 'POST' && pathname === '/api/ideas') return createIdea(request, env, requireVoter(me));
  let m = pathname.match(/^\/api\/ideas\/(\d+)\/vote$/);
  if (method === 'POST' && m) return toggleVote(env, Number(m[1]), requireVoter(me));

  // ---- Moderator ----
  if (pathname.startsWith('/api/admin/')) {
    requireAdmin(env, me);
    if (method === 'GET' && pathname === '/api/admin/ideas') return adminList(env, url);
    m = pathname.match(/^\/api\/admin\/ideas\/(\d+)$/);
    if (method === 'POST' && m) return adminUpdate(request, env, Number(m[1]));
    if (method === 'POST' && pathname === '/api/admin/merge') return adminMerge(request, env);
  }

  throw new HttpError(404, 'Not found');
}

// ---------------- Auth ----------------

async function requestLogin(request, env, url) {
  const { email, turnstileToken } = await body(request);
  const clean = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.length > 254) {
    throw new HttpError(400, 'Please enter a valid email address.');
  }
  await verifyTurnstile(env, request, turnstileToken);
  const token = randomToken();
  await env.DB.prepare('INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), clean, Date.now() + LOGIN_TOKEN_MINUTES * 60_000).run();

  const link = `${url.origin}/api/auth/verify?token=${token}`;
  if (env.DEV_MODE === 'true') {
    // Prototype only: show the link instead of emailing it.
    return json({ ok: true, devLink: link });
  }
  await sendLoginEmail(env, clean, link);
  return json({ ok: true });
}

// Bot check on sign-in. Off when TURNSTILE_SITE_KEY is empty.
async function verifyTurnstile(env, request, token) {
  if (!env.TURNSTILE_SITE_KEY) return;
  if (!env.TURNSTILE_SECRET_KEY) throw new HttpError(500, 'Bot check is not configured.');
  if (!token) throw new HttpError(400, 'Please complete the verification check.');
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET_KEY);
  form.append('response', String(token));
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.append('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const outcome = await res.json().catch(() => ({}));
  if (!outcome.success) throw new HttpError(400, 'Verification failed. Please try the check again.');
}

async function sendLoginEmail(env, to, link) {
  if (!env.RESEND_API_KEY) throw new HttpError(500, 'Email sending is not configured.');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to,
      subject: 'Your sign-in link for the Community Idea Board',
      text: `Click to sign in (expires in ${LOGIN_TOKEN_MINUTES} minutes):\n\n${link}\n\nIf you didn't request this, ignore this email.`,
    }),
  });
  if (!res.ok) throw new HttpError(502, 'Could not send the sign-in email. Please try again.');
}

async function verifyLogin(env, url) {
  const token = url.searchParams.get('token') || '';
  const hash = await sha256(token);
  const row = await env.DB.prepare('SELECT email, expires_at, used FROM login_tokens WHERE token_hash = ?').bind(hash).first();
  if (!row || row.used || row.expires_at < Date.now()) {
    return Response.redirect(`${url.origin}/?login=expired`, 302);
  }
  await env.DB.prepare('UPDATE login_tokens SET used = 1 WHERE token_hash = ?').bind(hash).run();
  await env.DB.prepare('INSERT OR IGNORE INTO voters (email) VALUES (?)').bind(row.email).run();
  const voter = await env.DB.prepare('SELECT id FROM voters WHERE email = ?').bind(row.email).first();

  const sessionId = randomToken();
  await env.DB.prepare('INSERT INTO sessions (id_hash, voter_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(sessionId), voter.id, Date.now() + SESSION_DAYS * 86_400_000).run();

  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return new Response(null, {
    status: 302,
    headers: {
      Location: `${url.origin}/`,
      'Set-Cookie': `${SESSION_COOKIE}=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`,
    },
  });
}

async function logout(request, env) {
  const sid = getCookie(request, SESSION_COOKIE);
  if (sid) await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await sha256(sid)).run();
  return json({ ok: true }, 200, { 'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });
}

async function currentVoter(request, env) {
  const sid = getCookie(request, SESSION_COOKIE);
  if (!sid) return null;
  return env.DB.prepare(
    `SELECT v.id, v.email FROM sessions s JOIN voters v ON v.id = s.voter_id
     WHERE s.id_hash = ? AND s.expires_at > ?`
  ).bind(await sha256(sid), Date.now()).first();
}

function isAdmin(env, email) {
  return (env.ADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean).includes(email);
}
function requireVoter(me) {
  if (!me) throw new HttpError(401, 'Please sign in first.');
  return me;
}
function requireAdmin(env, me) {
  if (!me || !isAdmin(env, me.email)) throw new HttpError(403, 'Moderators only.');
}

// ---------------- Ideas ----------------

const IDEA_COLUMNS = `
  i.id, i.title, i.body, i.category, i.status, i.moderation, i.merged_into_id, i.created_at,
  (SELECT COUNT(*) FROM votes WHERE idea_id = i.id) AS votes`;

async function listIdeas(env, url, me) {
  const sort = url.searchParams.get('sort') === 'new' ? 'i.created_at DESC, i.id DESC' : 'votes DESC, i.created_at DESC';
  const q = (url.searchParams.get('q') || '').trim();
  const category = url.searchParams.get('category') || '';
  const status = url.searchParams.get('status') || '';

  const where = [`i.moderation = 'approved'`, 'i.merged_into_id IS NULL'];
  const params = [];
  if (q) { where.push('(i.title LIKE ? OR i.body LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (CATEGORIES.includes(category)) { where.push('i.category = ?'); params.push(category); }
  if (STATUSES.includes(status)) { where.push('i.status = ?'); params.push(status); }

  const votedExpr = me ? ', EXISTS(SELECT 1 FROM votes WHERE idea_id = i.id AND voter_id = ?) AS voted' : ', 0 AS voted';
  const allParams = me ? [me.id, ...params] : params;
  const { results } = await env.DB.prepare(
    `SELECT ${IDEA_COLUMNS} ${votedExpr} FROM ideas i WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT 200`
  ).bind(...allParams).all();

  let myPending = [];
  if (me) {
    ({ results: myPending } = await env.DB.prepare(
      `SELECT ${IDEA_COLUMNS} FROM ideas i WHERE i.author_id = ? AND i.moderation = 'pending' ORDER BY i.created_at DESC`
    ).bind(me.id).all());
  }
  return json({ ideas: results.map(shapeIdea), myPending: myPending.map(shapeIdea) });
}

// Used while someone is typing a new idea, to surface likely duplicates.
async function similarIdeas(env, url) {
  const words = (url.searchParams.get('q') || '')
    .toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !STOPWORDS.has(w)).slice(0, 6);
  if (!words.length) return json({ ideas: [] });
  const score = words.map(() => '(CASE WHEN lower(i.title) LIKE ? OR lower(i.body) LIKE ? THEN 1 ELSE 0 END)').join(' + ');
  const params = words.flatMap((w) => [`%${w}%`, `%${w}%`]);
  const { results } = await env.DB.prepare(
    `SELECT ${IDEA_COLUMNS}, (${score}) AS score FROM ideas i
     WHERE i.moderation = 'approved' AND i.merged_into_id IS NULL AND (${score}) > 0
     ORDER BY score DESC, votes DESC LIMIT 5`
  ).bind(...params, ...params).all();
  return json({ ideas: results.map(shapeIdea) });
}

async function createIdea(request, env, me) {
  const data = await body(request);
  const title = String(data.title || '').trim();
  const text = String(data.body || '').trim();
  const category = CATEGORIES.includes(data.category) ? data.category : 'Other';
  if (title.length < 5 || title.length > 120) throw new HttpError(400, 'Title must be 5–120 characters.');
  if (text.length > 2000) throw new HttpError(400, 'Description must be under 2000 characters.');

  const recent = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM ideas WHERE author_id = ? AND created_at > datetime('now', '-1 day')`
  ).bind(me.id).first();
  if (recent.n >= MAX_IDEAS_PER_DAY) throw new HttpError(429, `You can submit up to ${MAX_IDEAS_PER_DAY} ideas per day.`);

  const res = await env.DB.prepare('INSERT INTO ideas (title, body, category, author_id) VALUES (?, ?, ?, ?)')
    .bind(title, text, category, me.id).run();
  // Authors automatically support their own idea.
  await env.DB.prepare('INSERT OR IGNORE INTO votes (idea_id, voter_id) VALUES (?, ?)').bind(res.meta.last_row_id, me.id).run();
  return json({ ok: true, id: res.meta.last_row_id, message: 'Thanks! A moderator will review your idea before it appears publicly.' }, 201);
}

async function toggleVote(env, ideaId, me) {
  const idea = await env.DB.prepare(
    `SELECT id FROM ideas WHERE id = ? AND moderation = 'approved' AND merged_into_id IS NULL`
  ).bind(ideaId).first();
  if (!idea) throw new HttpError(404, 'Idea not found.');
  const del = await env.DB.prepare('DELETE FROM votes WHERE idea_id = ? AND voter_id = ?').bind(ideaId, me.id).run();
  let voted = false;
  if (del.meta.changes === 0) {
    await env.DB.prepare('INSERT OR IGNORE INTO votes (idea_id, voter_id) VALUES (?, ?)').bind(ideaId, me.id).run();
    voted = true;
  }
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE idea_id = ?').bind(ideaId).first();
  return json({ voted, votes: n });
}

// ---------------- Moderator ----------------

async function adminList(env, url) {
  const state = url.searchParams.get('state') || 'pending';
  const where = state === 'merged' ? 'i.merged_into_id IS NOT NULL'
    : MODERATION.includes(state) ? `i.moderation = '${state}' AND i.merged_into_id IS NULL`
    : '1=1';
  const { results } = await env.DB.prepare(
    `SELECT ${IDEA_COLUMNS}, v.email AS author_email FROM ideas i LEFT JOIN voters v ON v.id = i.author_id
     WHERE ${where} ORDER BY i.created_at DESC LIMIT 500`
  ).all();
  const counts = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN moderation='pending'  AND merged_into_id IS NULL THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN moderation='approved' AND merged_into_id IS NULL THEN 1 ELSE 0 END) AS approved,
       SUM(CASE WHEN moderation='hidden'   AND merged_into_id IS NULL THEN 1 ELSE 0 END) AS hidden,
       SUM(CASE WHEN merged_into_id IS NOT NULL THEN 1 ELSE 0 END) AS merged
     FROM ideas`
  ).first();
  return json({ ideas: results.map((r) => ({ ...shapeIdea(r), authorEmail: r.author_email })), counts });
}

async function adminUpdate(request, env, id) {
  const data = await body(request);
  const sets = [];
  const params = [];
  if (data.moderation !== undefined) {
    if (!MODERATION.includes(data.moderation)) throw new HttpError(400, 'Bad moderation value.');
    sets.push('moderation = ?'); params.push(data.moderation);
  }
  if (data.status !== undefined) {
    if (!STATUSES.includes(data.status)) throw new HttpError(400, 'Bad status value.');
    sets.push('status = ?'); params.push(data.status);
  }
  for (const field of ['title', 'body']) {
    if (data[field] !== undefined) {
      const v = String(data[field]).trim();
      if (field === 'title' && (v.length < 5 || v.length > 120)) throw new HttpError(400, 'Title must be 5–120 characters.');
      sets.push(`${field} = ?`); params.push(v);
    }
  }
  if (!sets.length) throw new HttpError(400, 'Nothing to update.');
  const res = await env.DB.prepare(`UPDATE ideas SET ${sets.join(', ')} WHERE id = ?`).bind(...params, id).run();
  if (!res.meta.changes) throw new HttpError(404, 'Idea not found.');
  return json({ ok: true });
}

// Merge a duplicate into a kept idea. Votes move over; anyone who voted for both counts once.
async function adminMerge(request, env) {
  const { fromId, intoId } = await body(request);
  const from = Number(fromId), into = Number(intoId);
  if (!from || !into || from === into) throw new HttpError(400, 'Pick two different ideas.');
  const target = await env.DB.prepare('SELECT id, merged_into_id FROM ideas WHERE id = ?').bind(into).first();
  const source = await env.DB.prepare('SELECT id, merged_into_id FROM ideas WHERE id = ?').bind(from).first();
  if (!target || !source) throw new HttpError(404, 'Idea not found.');
  if (target.merged_into_id) throw new HttpError(400, 'The idea you are merging into was itself merged. Pick the kept idea.');
  if (source.merged_into_id) throw new HttpError(400, 'That idea was already merged.');

  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO votes (idea_id, voter_id, created_at) SELECT ?, voter_id, created_at FROM votes WHERE idea_id = ?').bind(into, from),
    env.DB.prepare('DELETE FROM votes WHERE idea_id = ?').bind(from),
    env.DB.prepare('UPDATE ideas SET merged_into_id = ? WHERE id = ?').bind(into, from),
    // Anything previously merged into the source now points at the kept idea.
    env.DB.prepare('UPDATE ideas SET merged_into_id = ? WHERE merged_into_id = ?').bind(into, from),
  ]);
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM votes WHERE idea_id = ?').bind(into).first();
  return json({ ok: true, votes: n });
}

// ---------------- Helpers ----------------

function shapeIdea(r) {
  return {
    id: r.id, title: r.title, body: r.body, category: r.category, status: r.status,
    moderation: r.moderation, mergedIntoId: r.merged_into_id, createdAt: r.created_at,
    votes: r.votes, voted: !!r.voted,
  };
}

const STOPWORDS = new Set(['that', 'this', 'with', 'from', 'have', 'need', 'more', 'should', 'would', 'could', 'there', 'their', 'about', 'please', 'make', 'want', 'city']);

async function body(request) {
  try { return await request.json(); } catch { throw new HttpError(400, 'Invalid JSON body.'); }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
