// Edit Room data store. Plain JSON files on disk so Claude and the UI
// read and write the same thing, and an editor can inspect it by hand.
//
// <home>/
//   ads/<adId>/ad.json        the ad: brief, storyboard, versions, notes
//   ads/<adId>/frames|clips|renders|audio
//   queue/<jobId>.json        jobs for Claude (queued -> working -> done|failed)
//   rules/<process>.md        this editor's rules, one file per process (see PROCESSES)
//   rules/gold.md             approved versions, kept as examples of "right"
//   team/                     a git clone of the shared Edit Room repo (for sharing rules)
//   config.json               { editor, teamRepo }
//   hooks.md                  hook bank used for hook-swap variants

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const HOME = path.resolve(
  process.env.EDIT_ROOM_HOME || path.join(os.homedir(), 'EditRoom')
);

export const dirs = {
  ads: path.join(HOME, 'ads'),
  queue: path.join(HOME, 'queue'),
  rules: path.join(HOME, 'rules'),
};

// The plugin's own folder (two up from room/lib). House rules ship in learnings/.
export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TEAM_DIR = path.join(HOME, 'team');

// Every rule belongs to one step of making an ad. Claude reads only the
// processes a job touches, and editors import team rules process by process.
export const PROCESSES = [
  ['brief', 'Brief & script', 'Reading the brief, script edits, what never changes'],
  ['cast-look', 'Look & cast', 'The film look, characters, product sheet'],
  ['voices', 'Voices', 'Voice sentences, delivery, language'],
  ['continuity', 'Sets & continuity', 'Locked sets, wardrobe, props, mirror scenes'],
  ['storyboard', 'Storyboard', 'Scenes, shots, pacing on paper'],
  ['clips', 'Clips', 'Video prompts, models, re-rolls, speech checks'],
  ['assembly', 'Assembly', 'Joining clips, sync, format, naming'],
  ['captions-text', 'Captions & text', 'Captions, inserts, on-screen type'],
  ['music-sound', 'Music & sound', 'Music, SFX, mix, loudness'],
  ['hooks-variants', 'Hooks & variants', 'Hook swaps, cutdowns, edit levels'],
  ['end-card', 'End card & proof', 'Offer, reviews, proof, CTA'],
  ['qa', 'QA', 'Checks before any version is posted'],
  ['delivery', 'Delivery', 'Exports, Frame.io sign-off, file handover'],
];
export const PROCESS_IDS = PROCESSES.map((p) => p[0]);

export function safeProcess(p) {
  if (!PROCESS_IDS.includes(p)) throw new Error(`unknown process "${p}". Use one of: ${PROCESS_IDS.join(', ')}`);
  return p;
}
export const myRulesFile = (p) => path.join(dirs.rules, safeProcess(p) + '.md');
export const houseRulesFile = (p) => path.join(PLUGIN_ROOT, 'learnings', safeProcess(p), 'house.md');

// Team submissions: from the team clone if the editor has one, else from the
// copy that shipped with the plugin.
export function teamSubmissionsDir(p) {
  const fromTeam = path.join(TEAM_DIR, 'learnings', safeProcess(p), 'submitted');
  return fs.existsSync(path.join(TEAM_DIR, '.git')) ? fromTeam : path.join(PLUGIN_ROOT, 'learnings', p, 'submitted');
}

export const ruleLines = (text) => String(text || '').split('\n').filter((l) => /^- /.test(l));
// The words of a rule without its date, ad, tags or reason, for comparing.
export const ruleCore = (line) =>
  line
    .replace(/^- /, '')
    .replace(/\[[^\]]*\]\s*/g, '')
    .replace(/\s*\(because:.*\)\s*$/, '')
    .trim()
    .toLowerCase();
export const readText = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

export function getConfig() {
  const team = readJSON(path.join(PLUGIN_ROOT, 'team.json'), {}) || {};
  return { teamRepo: team.repo || '', ...(readJSON(path.join(HOME, 'config.json'), {}) || {}) };
}
export function setConfig(patch) {
  const c = { ...getConfig(), ...patch };
  writeJSON(path.join(HOME, 'config.json'), c);
  return c;
}

export function ensureHome() {
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  for (const [p, label] of PROCESSES) {
    const f = myRulesFile(p);
    if (!fs.existsSync(f))
      fs.writeFileSync(
        f,
        `# ${label}: my rules\n\nRules learned from your notes, plus team rules you chose to import. ` +
          'Newest last.\n`[check]` = Claude must pass this before posting any version.\n\n'
      );
  }
  const gold = path.join(dirs.rules, 'gold.md');
  if (!fs.existsSync(gold))
    fs.writeFileSync(gold, '# Gold examples\n\nVersions you approved. Claude looks at these to see what "right" looks like.\n\n');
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

export function createAd({ title, client = '', brief = '', briefUrl = '', level = 'standard', stillsBudget = 3 }) {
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
    stage: 'brief', // brief | locks | storyboard | cut | review | approved
    level, // ugly | standard | polished
    locks: [], // look, characters (with voice), sets, product: approved before any frame or clip
    scenes: [],
    versions: [],
    budget: { stills: Number(stillsBudget) || 3 }, // USD Claude may spend on stills without asking
    spend: [], // { usd, what, at }
    quote: null, // { jobId, usd, what, at }: Claude is waiting for the editor to OK this spend
    hooks: [],
    log: [{ at: now(), who: 'editor', text: 'Ad created' }],
    created: now(),
    updated: now(),
  };
  return saveAd(ad);
}

// The board and Claude both change ad.json. Read-change-write happens under a lock
// file so a note added on the board is never lost to Claude saving at the same moment.
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function mutateAd(adId, fn) {
  const lock = adFile(safeAdId(adId)) + '.lock';
  for (let i = 0; ; i++) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      held = lock;
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw new Error('ad not found: ' + adId);
      // A lock older than 10 s is left over from a crash.
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.rmSync(lock, { force: true }); } catch {}
      if (i > 400) throw new Error('ad is busy, try again');
      pause(25);
    }
  }
  try {
    const ad = getAd(adId);
    if (!ad) throw new Error('ad not found: ' + adId);
    const out = fn(ad) ?? ad;
    return saveAd(out);
  } finally {
    fs.rmSync(lock, { force: true });
    held = null;
  }
}
// If the process exits mid-change (er's die()), don't leave the lock behind.
let held = null;
process.on('exit', () => held && fs.rmSync(held, { force: true }));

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

// queued | working | waiting (Claude asked the editor to approve a spend) | done | failed
// "learn" runs after approval and changes nothing on the ad, so it doesn't hold the card.
export const busyAdIds = () =>
  new Set(listJobs().filter((j) => (j.status === 'queued' || j.status === 'working') && j.type !== 'learn').map((j) => j.adId));
