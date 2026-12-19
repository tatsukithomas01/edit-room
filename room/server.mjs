#!/usr/bin/env node
// Edit Room server. Zero dependencies: `node room/server.mjs`.
// Binds to 127.0.0.1 only; the board is for the editor on this machine.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from './lib/store.mjs';

const PORT = Number(process.env.EDIT_ROOM_PORT || 4747);
const HOST = process.env.EDIT_ROOM_BIND || '127.0.0.1';
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

S.ensureHome();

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
  if (ad.stage === 'storyboard') return 'storyboard';
  if (failed.has(ad.id)) return ad.versions.length ? 'review' : ad.scenes.length ? 'storyboard' : 'brief';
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

const findVersion = (ad, v) => {
  const ver = ad.versions.find((x) => x.v === Number(v));
  if (!ver) throw new Error('version not found: v' + v);
  return ver;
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
        job = S.enqueue(ad.id, 'learn', { v: ver.v, reason: 'approved' });
        S.log(ad, 'editor', `Approved v${ver.v}`);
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
      if (b.startStoryboard !== false) {
        S.enqueue(ad.id, 'storyboard', {});
        S.mutateAd(ad.id, (x) => S.log(x, 'editor', 'Asked for a storyboard'));
      }
      return send(res, 200, { ad });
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

    if (p === '/api/rules' || p === '/api/hooks') {
      const file = p === '/api/rules' ? path.join(S.dirs.rules, 'learned.md') : path.join(S.HOME, 'hooks.md');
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
});
