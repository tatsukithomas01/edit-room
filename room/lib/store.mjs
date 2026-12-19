// Edit Room data store. Plain JSON files on disk so Claude and the UI
// read and write the same thing, and an editor can inspect it by hand.
//
// <home>/
//   ads/<adId>/ad.json        the ad: brief, storyboard, versions, notes
//   ads/<adId>/frames|clips|renders|audio
//   queue/<jobId>.json        jobs for Claude (queued -> working -> done|failed)
//   rules/learned.md          rules Claude learned from this editor's notes
//   hooks.md                  hook bank used for hook-swap variants

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const HOME = path.resolve(
  process.env.EDIT_ROOM_HOME || path.join(os.homedir(), 'EditRoom')
);

export const dirs = {
  ads: path.join(HOME, 'ads'),
  queue: path.join(HOME, 'queue'),
  rules: path.join(HOME, 'rules'),
};

export function ensureHome() {
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  const learned = path.join(dirs.rules, 'learned.md');
  if (!fs.existsSync(learned)) {
    fs.writeFileSync(
      learned,
      '# Learned rules\n\nRules Claude has learned from your notes. One per line, newest last.\n' +
        'Format: `- [date] [ad] rule (because: the note that taught it)`\n\n'
    );
  }
  const hooks = path.join(HOME, 'hooks.md');
  if (!fs.existsSync(hooks)) {
    fs.writeFileSync(
      hooks,
      '# Hook bank\n\nOne hook per line. Proven openings from winning ads go here; ' +
        'hook-swap variants pick from this list.\n\n'
    );
  }
}

export const id = (prefix = '') =>
  prefix + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');

export const now = () => new Date().toISOString();

function readJSON(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

// Atomic write so the UI never reads a half-written file while Claude saves.
function writeJSON(file, data) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

export const slug = (s) =>
  String(s || 'ad')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'ad';

const adFile = (adId) => path.join(dirs.ads, adId, 'ad.json');

export function safeAdId(adId) {
  if (!/^[a-z0-9-]+$/.test(adId || '')) throw new Error('bad ad id');
  return adId;
}

export function listAds() {
  if (!fs.existsSync(dirs.ads)) return [];
  return fs
    .readdirSync(dirs.ads)
    .map((d) => readJSON(path.join(dirs.ads, d, 'ad.json')))
    .filter(Boolean)
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
}

export function getAd(adId) {
  return readJSON(adFile(safeAdId(adId)));
}

export function saveAd(ad) {
  ad.updated = now();
  writeJSON(adFile(safeAdId(ad.id)), ad);
  return ad;
}

export function createAd({ title, client = '', brief = '', briefUrl = '', level = 'standard' }) {
  let adId = slug(title);
  let n = 2;
  while (fs.existsSync(path.join(dirs.ads, adId))) adId = slug(title) + '-' + n++;
  const base = path.join(dirs.ads, adId);
  for (const sub of ['frames', 'clips', 'renders', 'audio']) {
    fs.mkdirSync(path.join(base, sub), { recursive: true });
  }
  const ad = {
    id: adId,
    title,
    client,
    brief,
    briefUrl,
    stage: 'brief', // brief | storyboard | cut | review | approved
    level, // ugly | standard | polished
    scenes: [],
    versions: [],
    hooks: [],
    log: [{ at: now(), who: 'editor', text: 'Ad created' }],
    created: now(),
    updated: now(),
  };
  return saveAd(ad);
}

export function mutateAd(adId, fn) {
  const ad = getAd(adId);
  if (!ad) throw new Error('ad not found: ' + adId);
  const out = fn(ad) ?? ad;
  return saveAd(out);
}

export function log(ad, who, text) {
  ad.log = ad.log || [];
  ad.log.push({ at: now(), who, text });
}

// ---------- queue ----------

export function listJobs() {
  if (!fs.existsSync(dirs.queue)) return [];
  return fs
    .readdirSync(dirs.queue)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readJSON(path.join(dirs.queue, f)))
    .filter(Boolean)
    .sort((a, b) => a.created.localeCompare(b.created));
}

export function getJob(jobId) {
  if (!/^[a-z0-9-]+$/.test(jobId || '')) throw new Error('bad job id');
  return readJSON(path.join(dirs.queue, jobId + '.json'));
}

export function saveJob(job) {
  job.updated = now();
  writeJSON(path.join(dirs.queue, job.id + '.json'), job);
  return job;
}

export function enqueue(adId, type, payload = {}) {
  const job = {
    id: id('job-'),
    adId,
    type,
    payload,
    status: 'queued',
    created: now(),
    updated: now(),
  };
  return saveJob(job);
}

// Claim the oldest queued job. Rename-based lock so two Claude sessions
// never take the same job.
export function claimNext() {
  for (const job of listJobs()) {
    if (job.status !== 'queued') continue;
    const file = path.join(dirs.queue, job.id + '.json');
    const lock = file + '.lock';
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
    } catch {
      continue;
    }
    try {
      const fresh = getJob(job.id);
      if (fresh.status !== 'queued') continue;
      fresh.status = 'working';
      fresh.started = now();
      return saveJob(fresh);
    } finally {
      fs.rmSync(lock, { force: true });
    }
  }
  return null;
}

export const busyAdIds = () =>
  new Set(listJobs().filter((j) => j.status === 'queued' || j.status === 'working').map((j) => j.adId));
