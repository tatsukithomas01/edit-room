#!/usr/bin/env node
// Edit Room server. Zero dependencies: `node room/server.mjs`.
// Binds to 127.0.0.1 by default. EDIT_ROOM_BIND=0.0.0.0 (or a tunnel) for the phone; those need the access key.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as S from './lib/store.mjs';

const PORT = Number(process.env.EDIT_ROOM_PORT || 4747);
const HOST = process.env.EDIT_ROOM_BIND || '127.0.0.1';
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

S.ensureHome();

// Phone access. On this computer the board needs no login. From anywhere else
// (same Wi-Fi, or a tunnel) it needs the access key, given once as ?k=<key>,
// then remembered in a cookie for 30 days.
const TOKEN_FILE = path.join(S.HOME, '.access-key');
if (!fs.existsSync(TOKEN_FILE)) fs.writeFileSync(TOKEN_FILE, crypto.randomBytes(18).toString('base64url'), { mode: 0o600 });
const TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();

const hostName = (h) => String(h || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '::1']);
// "Local" = this computer's own browser: loopback socket, no tunnel headers, and
// addressed as localhost. A tunnel (cloudflared, ngrok, anything else) connects from
// loopback too, but arrives under its own hostname, so it needs the access key. The
// hostname test also stops DNS rebinding (a web page pointing its own domain at 127.0.0.1).
function isLocal(req) {
  const ip = req.socket.remoteAddress || '';
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const forwarded = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.headers['forwarded'];
  return loopback && !forwarded && LOCAL_NAMES.has(hostName(req.headers.host));
}
// Changes must come from the board itself: JSON only (a plain web form can't send that
// without the browser asking first) and, when the browser says where the request came
// from, the same address the board is served on. Stops other sites clicking our buttons.
function sameSite(req) {
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) return false;
  const origin = req.headers.origin;
  if (!origin) return true; // not a browser (curl, tests)
  try { return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase(); } catch { return false; }
}
const safeEqual = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function cookieKey(req) {
  const m = /(?:^|;\s*)er_key=([^;]+)/.exec(req.headers.cookie || '');
  return m ? decodeURIComponent(m[1]) : '';
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.md': 'text/markdown; charset=utf-8',
};

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readBody(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 2e6) throw new Error('body too large');
  }
  return data ? JSON.parse(data) : {};
}

// Stream a file with HTTP range support so <video> can seek.
function serveFile(req, res, file) {
  let stat;
  try {
    stat = fs.statSync(file);
    if (!stat.isFile()) throw new Error();
  } catch {
    return send(res, 404, { error: 'not found' });
  }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) {
      res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, {
      'content-type': type,
      'content-length': end - start + 1,
      'content-range': `bytes ${start}-${end}/${stat.size}`,
      'accept-ranges': 'bytes',
    });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'content-type': type, 'content-length': stat.size, 'accept-ranges': 'bytes' });
  fs.createReadStream(file).pipe(res);
}

// Column on the board, derived so it can never drift out of sync.
function column(ad, busy, failed) {
  if (busy.has(ad.id)) return 'claude';
  if (ad.stage === 'approved') return 'approved';
  if (ad.stage === 'review') return 'review';
  if (ad.stage === 'storyboard' || ad.stage === 'locks') return 'storyboard';
  if (failed.has(ad.id)) return ad.versions.length ? 'review' : ad.scenes.length || ad.locks?.length ? 'storyboard' : 'brief';
  if (ad.stage === 'cut') return ad.versions.length ? 'review' : 'storyboard';
  return 'brief';
}

function summary(ad, busy, failed) {
  const latest = ad.versions[ad.versions.length - 1];
  const thumb =
    latest?.thumb ||
    ad.scenes.flatMap((s) => s.frames || []).find((f) => f.path)?.path ||
    null;
  const openNotes = ad.versions.reduce(
    (n, v) => n + (v.notes || []).filter((x) => x.status === 'open').length,
    0
  );
  return {
    id: ad.id,
    title: ad.title,
    client: ad.client,
    level: ad.level,
    stage: ad.stage,
    column: column(ad, busy, failed),
    versions: ad.versions.length,
    latest: latest ? latest.v : null,
    thumb,
    openNotes,
    failed: failed.has(ad.id),
    quote: ad.quote || null,
    spent: Math.round((ad.spend || []).reduce((n, x) => n + (Number(x.usd) || 0), 0) * 100) / 100,
    signoff: ad.versions.some((v) => v.signoff?.status === 'waiting'),
    updated: ad.updated,
  };
}

function state() {
  const jobs = S.listJobs();
  const busy = S.busyAdIds();
  const failedLatest = new Map();
  for (const j of jobs) failedLatest.set(j.adId, j.status === 'failed');
  const failed = new Set([...failedLatest].filter(([, f]) => f).map(([k]) => k));
  return {
    home: S.HOME,
    ads: S.listAds().map((a) => summary(a, busy, failed)),
    jobs: jobs.slice(-50),
    models: S.getModels(),
    claudeSeen: lastClaudePing(),
  };
}

// The worker touches this file while it waits for jobs, so the board can
// show whether a Claude session is listening.
const PING = path.join(S.HOME, '.claude-listening');
function lastClaudePing() {
  try {
    return fs.statSync(PING).mtime.toISOString();
  } catch {
    return null;
  }
}

// Everything the Rules page shows: per process, the house rules, mine, and what
// other editors submitted that I haven't imported yet.
function rulesState() {
  const cfg = S.getConfig();
  const sharedFile = path.join(S.dirs.rules, '.shared');
  const shared = new Set(S.readText(sharedFile).split('\n'));
  let unshared = 0;
  let unsharedText = '';
  const processes = S.PROCESSES.map(([id, label, desc]) => {
    const mineText = S.readText(S.myRulesFile(id));
    const mine = S.ruleLines(mineText);
    const fresh = mine.filter((l) => !shared.has(S.ruleCore(l)) && !/\[from: /.test(l));
    unshared += fresh.length;
    if (fresh.length) unsharedText += `${label} (${id})\n${fresh.map((l) => l.replace(/\s*\[check\??\]/, '')).join('\n')}\n\n`;
    const have = new Set(mine.map(S.ruleCore));
    const dir = S.teamSubmissionsDir(id);
    const team = (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
      .filter((f) => f.endsWith('.md') && f.replace(/\.md$/, '') !== S.slug(cfg.editor || ''))
      .map((f) => ({
        editor: f.replace(/\.md$/, ''),
        rules: S.ruleLines(S.readText(path.join(dir, f))).map((line) => ({ line, imported: have.has(S.ruleCore(line)) })),
      }))
      .filter((t) => t.rules.length);
    return { id, label, desc, house: S.ruleLines(S.readText(S.houseRulesFile(id))), mineText, mine, team };
  });
  return {
    editor: cfg.editor || '',
    unshared,
    unsharedText,
    processes,
    gold: S.ruleLines(S.readText(path.join(S.dirs.rules, 'gold.md'))),
  };
}

const findVersion = (ad, v) => {
  const ver = ad.versions.find((x) => x.v === Number(v));
  if (!ver) throw new Error('version not found: v' + v);
  return ver;
};
const findLock = (ad, lockId) => {
  const lock = (ad.locks || []).find((l) => l.id === lockId);
  if (!lock) throw new Error('lock not found');
  return lock;
};
const findFrame = (ad, sceneId, frameId) => {
  const scene = ad.scenes.find((s) => s.id === sceneId);
  const frame = scene?.frames.find((f) => f.id === frameId);
  if (!frame) throw new Error('frame not found');
  return { scene, frame };
};

// Every editor action goes through here. Actions that need Claude enqueue a job.
function act(adId, body) {
  const a = body.action;
  let job = null;
  const ad = S.mutateAd(adId, (ad) => {
    switch (a) {
      case 'frame': {
        const { frame } = findFrame(ad, body.sceneId, body.frameId);
        if (body.status) frame.status = body.status; // approved | reroll | pending
        if (body.comment) {
          frame.comments = frame.comments || [];
          frame.comments.push({ at: S.now(), text: body.comment });
          if (!body.status) frame.status = 'reroll';
        }
        break;
      }
      case 'pickAlt': {
        // Swap an alternative candidate into the frame slot (Gasper's "six other shots").
        const { frame } = findFrame(ad, body.sceneId, body.frameId);
        const alt = frame.alternatives?.[body.index];
        if (!alt) throw new Error('alternative not found');
        frame.alternatives[body.index] = { path: frame.path, shot: frame.shot, source: frame.source };
        Object.assign(frame, alt, { status: 'approved' });
        break;
      }
      case 'approveAllFrames':
        ad.scenes.forEach((s) => s.frames.forEach((f) => f.status !== 'reroll' && (f.status = 'approved')));
        break;
      case 'rerollFrames': {
        const targets = ad.scenes.flatMap((s) =>
          s.frames
            .filter((f) => f.status === 'reroll')
            .map((f) => ({ sceneId: s.id, frameId: f.id, comments: f.comments || [] }))
        );
        if (!targets.length) throw new Error('No frames marked for re-roll');
        job = S.enqueue(ad.id, 'reroll_frames', { frames: targets });
        S.log(ad, 'editor', `Sent ${targets.length} frame(s) back for a re-roll`);
        break;
      }
      case 'requestStoryboard':
        job = S.enqueue(ad.id, 'storyboard', { note: body.note || '' });
        S.log(ad, 'editor', 'Asked for a storyboard' + (body.note ? `: ${body.note}` : ''));
        break;
      case 'approveStoryboard': {
        const pending = ad.scenes.flatMap((s) => s.frames).filter((f) => f.status !== 'approved');
        if (pending.length && !body.force)
          throw new Error(`${pending.length} frame(s) not approved yet`);
        if ((ad.locks || []).length && !ad.locksApproved) throw new Error('Approve the locks first (Locks tab)');
        ad.stage = 'cut';
        job = S.enqueue(ad.id, 'build_cut', { level: ad.level });
        S.log(ad, 'editor', 'Approved the storyboard, first cut requested');
        break;
      }
      case 'addNote': {
        const ver = findVersion(ad, body.v);
        ver.notes = ver.notes || [];
        ver.notes.push({
          id: S.id('n-'),
          t: Number(body.t) || 0,
          end: body.end != null ? Number(body.end) : null,
          kind: body.kind || 'cut',
          text: String(body.text || '').trim(),
          status: 'open',
          at: S.now(),
        });
        break;
      }
      case 'deleteNote': {
        const ver = findVersion(ad, body.v);
        ver.notes = (ver.notes || []).filter((n) => n.id !== body.noteId || n.status !== 'open');
        break;
      }
      case 'sendNotes': {
        const ver = findVersion(ad, body.v);
        const open = (ver.notes || []).filter((n) => n.status === 'open');
        if (!open.length && !body.general) throw new Error('No open notes on this version');
        open.forEach((n) => (n.status = 'sent'));
        job = S.enqueue(ad.id, 'revise', {
          v: ver.v,
          notes: open,
          general: body.general || '',
        });
        S.log(ad, 'editor', `Sent ${open.length} note(s) on v${ver.v} to Claude`);
        break;
      }
      case 'variants': {
        const ver = findVersion(ad, body.v);
        const types = body.types || [];
        if (!types.length) throw new Error('Pick at least one variant type');
        job = S.enqueue(ad.id, 'variants', {
          v: ver.v,
          types,
          level: body.level || ad.level,
          hooks: body.hooks || [],
          detail: body.detail || '',
        });
        S.log(ad, 'editor', `Asked for ${types.length} variant(s) off v${ver.v}: ${types.join(', ')}`);
        break;
      }
      case 'approveVersion': {
        const ver = findVersion(ad, body.v);
        ver.status = 'approved';
        ad.stage = 'approved';
        fs.appendFileSync(path.join(S.dirs.rules, 'gold.md'),
          `- [${S.now().slice(0, 10)}] ${ad.id} v${ver.v} (${ad.level}): ${ver.summary || ver.label} -> ads/${ad.id}/${ver.file}\n`);
        job = S.enqueue(ad.id, 'learn', { v: ver.v, reason: 'approved' });
        S.log(ad, 'editor', `Approved v${ver.v}`);
        break;
      }
      case 'pullComments': {
        const ver = findVersion(ad, body.v);
        if (!ver.frameio) throw new Error('v' + ver.v + ' has not been sent for sign-off');
        job = S.enqueue(ad.id, 'pull_comments', { v: ver.v });
        break;
      }
      // ---- locks: look, cast + voices, sets, product. Approved before any frame or clip.
      case 'requestLocks':
        job = S.enqueue(ad.id, 'locks', { note: body.note || '' });
        S.log(ad, 'editor', 'Asked for the locks (look, cast, voices, sets, product)' + (body.note ? `: ${body.note}` : ''));
        break;
      case 'lock': {
        const lock = findLock(ad, body.lockId);
        if (body.status) lock.status = body.status; // approved | reroll | pending
        for (const k of ['text', 'voice']) if (typeof body[k] === 'string') lock[k] = body[k];
        if (body.comment) {
          lock.comments = lock.comments || [];
          lock.comments.push({ at: S.now(), text: body.comment });
          if (!body.status) lock.status = 'reroll';
        }
        break;
      }
      case 'pickLockAlt': {
        const lock = findLock(ad, body.lockId);
        const alt = lock.alternatives?.[body.index];
        if (!alt) throw new Error('alternative not found');
        lock.alternatives[body.index] = lock.image;
        lock.image = alt;
        lock.status = 'approved';
        break;
      }
      case 'approveAllLocks':
        (ad.locks || []).forEach((l) => l.status !== 'reroll' && (l.status = 'approved'));
        break;
      case 'rerollLocks': {
        const targets = (ad.locks || []).filter((l) => l.status === 'reroll').map((l) => ({ lockId: l.id, comments: l.comments || [] }));
        if (!targets.length) throw new Error('Nothing marked to change');
        job = S.enqueue(ad.id, 'reroll_locks', { locks: targets });
        S.log(ad, 'editor', `Sent ${targets.length} lock(s) back for changes`);
        break;
      }
      case 'approveLocks': {
        const pending = (ad.locks || []).filter((l) => l.status !== 'approved');
        if (pending.length && !body.force) throw new Error(`${pending.length} lock(s) not approved yet`);
        ad.locksApproved = S.now();
        ad.stage = 'storyboard';
        if (!ad.scenes.length) job = S.enqueue(ad.id, 'storyboard', {});
        S.log(ad, 'editor', 'Approved the locks' + (job ? ', storyboard requested' : ''));
        break;
      }
      // ---- spend: Claude quotes on Revana, the editor says yes or no here.
      case 'approveQuote':
      case 'declineQuote': {
        if (!ad.quote) throw new Error('Nothing waiting for approval');
        const j = S.getJob(ad.quote.jobId);
        if (j && j.status === 'waiting') {
          j.status = 'queued';
          j.payload = { ...j.payload, spend: a === 'approveQuote' ? { approvedUsd: ad.quote.usd, what: ad.quote.what } : { declined: ad.quote.what } };
          S.saveJob(j);
          job = j;
        }
        S.log(ad, 'editor', `${a === 'approveQuote' ? 'Approved' : 'Declined'} $${ad.quote.usd} for ${ad.quote.what}`);
        ad.quote = null;
        break;
      }
      case 'setModels':
        ad.models = { video: String(body.video ?? ad.models?.video ?? '').slice(0, 60), stills: String(body.stills ?? ad.models?.stills ?? '').slice(0, 60) };
        break;
      case 'setBudget':
        ad.budget = { ...(ad.budget || {}), stills: Math.max(0, Number(body.stills) || 0) };
        break;
      // ---- Frame.io is for sign-off only (client or Tatsuki), not every internal version.
      case 'sendForSignoff': {
        const ver = findVersion(ad, body.v);
        ver.signoff = { status: 'sending', who: String(body.who || '').slice(0, 80), at: S.now() };
        job = S.enqueue(ad.id, 'signoff', { v: ver.v, who: ver.signoff.who });
        S.log(ad, 'editor', `Sent v${ver.v} for sign-off${ver.signoff.who ? ' to ' + ver.signoff.who : ''}`);
        break;
      }
      case 'linkFrameio': {
        const ver = findVersion(ad, body.v);
        if (!/^https:\/\//.test(body.url || '')) throw new Error('Paste the full https:// Frame.io link');
        ver.frameio = body.url;
        ver.signoff = { ...(ver.signoff || {}), status: 'waiting', at: S.now() };
        break;
      }
      case 'signedOff': {
        const ver = findVersion(ad, body.v);
        ver.signoff = { ...(ver.signoff || {}), status: 'signed', at: S.now() };
        S.log(ad, 'editor', `v${ver.v} signed off`);
        break;
      }
      case 'reopen':
        ad.stage = ad.versions.length ? 'review' : 'storyboard';
        S.log(ad, 'editor', 'Reopened');
        break;
      case 'setLevel':
        if (!['ugly', 'standard', 'polished'].includes(body.level)) throw new Error('bad level');
        ad.level = body.level;
        break;
      case 'update':
        for (const k of ['title', 'client', 'brief', 'briefUrl']) if (k in body) ad[k] = body[k];
        break;
      default:
        throw new Error('unknown action: ' + a);
    }
  });
  return { ad, job };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;

    if (!isLocal(req)) {
      const k = url.searchParams.get('k');
      if (k && safeEqual(k, TOKEN)) {
        url.searchParams.delete('k');
        res.writeHead(302, {
          'set-cookie': `er_key=${encodeURIComponent(TOKEN)}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax`,
          location: url.pathname + (url.search || ''),
        });
        return res.end();
      }
      if (!safeEqual(cookieKey(req), TOKEN))
        return send(res, 401, '<h2 style="font-family:sans-serif">Edit Room: open the link with the access key from Claude.</h2>', 'text/html');
    }

    if (req.method !== 'GET' && !sameSite(req)) return send(res, 403, { error: 'forbidden' });

    if (req.method === 'GET' && (p === '/' || p === '/index.html'))
      return serveFile(req, res, path.join(PUBLIC, 'index.html'));

    if (req.method === 'GET' && p === '/api/state') return send(res, 200, state());

    let m;
    if ((m = /^\/api\/ads\/([a-z0-9-]+)$/.exec(p)) && req.method === 'GET') {
      const ad = S.getAd(m[1]);
      if (!ad) return send(res, 404, { error: 'not found' });
      return send(res, 200, { ad, jobs: S.listJobs().filter((j) => j.adId === ad.id) });
    }

    if (p === '/api/ads' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.title) return send(res, 400, { error: 'title required' });
      const ad = S.createAd(b);
      // Default: locks first (look, cast, voices, sets, product), then the storyboard.
      const start = b.start || 'locks';
      if (start === 'locks' || start === 'storyboard') {
        S.enqueue(ad.id, start, {});
        S.mutateAd(ad.id, (x) => {
          x.stage = start;
          S.log(x, 'editor', start === 'locks' ? 'Asked for the locks' : 'Asked for a storyboard (no locks)');
        });
      }
      return send(res, 200, { ad: S.getAd(ad.id) });
    }

    if ((m = /^\/api\/ads\/([a-z0-9-]+)\/action$/.exec(p)) && req.method === 'POST') {
      const b = await readBody(req);
      return send(res, 200, act(m[1], b));
    }

    if ((m = /^\/api\/jobs\/([a-z0-9-]+)\/retry$/.exec(p)) && req.method === 'POST') {
      const job = S.getJob(m[1]);
      if (!job || job.status !== 'failed') return send(res, 400, { error: 'only failed jobs retry' });
      job.status = 'queued';
      job.error = null;
      return send(res, 200, { job: S.saveJob(job) });
    }

    // A job stuck on "working" because the Claude session closed mid-job goes back in the queue.
    if ((m = /^\/api\/jobs\/([a-z0-9-]+)\/requeue$/.exec(p)) && req.method === 'POST') {
      const job = S.getJob(m[1]);
      if (!job || job.status !== 'working') return send(res, 400, { error: 'only a job in progress can be put back' });
      job.status = 'queued';
      return send(res, 200, { job: S.saveJob(job) });
    }

    // "Copy my new rules" on the Rules page: once copied, they count as shared.
    if (p === '/api/rules/shared' && req.method === 'POST') {
      const f = path.join(S.dirs.rules, '.shared');
      const set = new Set(S.readText(f).split('\n').filter(Boolean));
      for (const [id] of S.PROCESSES)
        S.ruleLines(S.readText(S.myRulesFile(id))).filter((l) => !/\[from: /.test(l)).forEach((l) => set.add(S.ruleCore(l)));
      fs.writeFileSync(f, [...set].join('\n') + '\n');
      return send(res, 200, rulesState());
    }

    if (p === '/api/rules' && req.method === 'GET') return send(res, 200, rulesState());

    if ((m = /^\/api\/rules\/([a-z-]+)(?:\/(import|check))?$/.exec(p)) && req.method === 'POST' && m[1] !== 'shared') {
      const proc = S.safeProcess(m[1]);
      const file = S.myRulesFile(proc);
      const b = await readBody(req);
      if (!m[2]) fs.writeFileSync(file, String(b.text ?? ''));
      if (m[2] === 'import') {
        const line = String(b.line || '');
        const mine = S.ruleLines(S.readText(file)).map(S.ruleCore);
        if (!mine.includes(S.ruleCore(line))) {
          const body = line.replace(/^- /, '').replace(/^(\[[^\]]*\]\s*)+/, '');
          fs.appendFileSync(file, `- [${S.now().slice(0, 10)}] [from: ${String(b.from || 'team').replace(/[\]\n]/g, '')}] ${body}\n`);
        }
      }
      if (m[2] === 'check') {
        // Opt-in: a rule becomes a check (Claude must pass it before posting) only when the editor says so.
        const lines = S.readText(file).split('\n');
        const i = lines.indexOf(String(b.line || ''));
        if (i < 0) throw new Error('rule not found, refresh and try again');
        let l = lines[i].replace(/\s*\[check\??\]/g, '');
        if (b.to === 'check') l = l.replace(/^- /, '- [check] ');
        lines[i] = l;
        fs.writeFileSync(file, lines.join('\n'));
      }
      return send(res, 200, rulesState());
    }

    if (p === '/api/config' && req.method === 'POST') {
      const b = await readBody(req);
      const patch = {};
      if (typeof b.editor === 'string') patch.editor = b.editor.trim().slice(0, 40);
      return send(res, 200, S.setConfig(patch));
    }

    if (p === '/api/hooks') {
      const file = path.join(S.HOME, 'hooks.md');
      if (req.method === 'GET') return send(res, 200, { text: fs.readFileSync(file, 'utf8') });
      if (req.method === 'POST') {
        const b = await readBody(req);
        fs.writeFileSync(file, String(b.text ?? ''));
        return send(res, 200, { ok: true });
      }
    }

    // Media from an ad folder only, never outside it.
    if ((m = /^\/media\/([a-z0-9-]+)\/(.+)$/.exec(p)) && req.method === 'GET') {
      const base = path.join(S.dirs.ads, S.safeAdId(m[1]));
      const file = path.resolve(base, decodeURIComponent(m[2]));
      if (!file.startsWith(base + path.sep)) return send(res, 403, { error: 'forbidden' });
      return serveFile(req, res, file);
    }

    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Edit Room running at http://localhost:${PORT}`);
  console.log(`Workspace: ${S.HOME}`);
  if (HOST !== '127.0.0.1' && HOST !== 'localhost') {
    const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
    for (const ip of ips) console.log(`Phone (same Wi-Fi): http://${ip}:${PORT}/?k=${TOKEN}`);
  }
});
