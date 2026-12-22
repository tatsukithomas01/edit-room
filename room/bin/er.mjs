#!/usr/bin/env node
// er: the command line Claude uses to work the Edit Room queue.
//
//   er next [--wait 540]                      claim the next job (blocks up to N seconds)
//   er ad <adId>                              print ad.json and the ad folder path
//   er client <adId>                          the client's folder: end card, offer, hard words, caption style
//   er storyboard <adId> <scenes.json>        replace the storyboard (stage -> storyboard)
//   er frame <adId> <sceneId> <frameId> --path frames/x.png [--shot "..."] [--alts a.png,b.png]
//   er version <adId> --file renders/v2.mp4 --summary "what changed" [--label ..] [--parent 1]
//              [--kind cut|revision|variant] [--variant hook_swap]
//   er reply <adId> <v> <noteId> "what I did"  answer a note (marks it done)
//   er log <adId> "text"
//   er version ... --qa renders/v2.qa.json    attach the QA report (room/tools/qa.py final)
//   er locks <adId> <locks.json>              post the locks (look, cast + voices, sets, product)
//   er lock <adId> <lockId> [--image p] [--alts a.png,b.png] [--text ..] [--voice ..]
//   er quote <adId> <jobId> --usd 12.40 --what "21 clips on <model>"      ask the editor to OK a spend
//   er spend <adId> --usd 0.36 --what "9 stills, Nano Banana Pro"         record money spent
//   er rules <process> [<process> ...]        house + my rules for the processes a job touches
//   er checks                                 every rule the editor made a check
//   er learn "rule" --process clips --ad <adId> --because "the note" [--check]
//   er note <adId> <v> "text" --t 3.2 [--kind cut] [--author "Tatsuki"] [--ref <frameio-comment-id>]
//   er frameio <adId> <v> <url>              link a version sent for sign-off to its Frame.io review
//   er models <models.json>                   save Revana's current model list for the board's pickers
//   er config [--editor "Maven"]
//   er phone                                  print phone links (Wi-Fi and tunnel)
//   er jobs                                   jobs not finished (run at session start)
//   er requeue <jobId>                        put a job left "working" by a closed session back in the queue
//   er done <jobId> [--message "..."]
//   er fail <jobId> --error "..."
//
// Paths passed to storyboard/frame/version/locks are relative to the ad folder.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as S from '../lib/store.mjs';

S.ensureHome();
// Errors read as one line for Claude and the editor, not a stack trace.
process.on('uncaughtException', (e) => { console.error('er: ' + e.message); process.exit(1); });

const argv = process.argv.slice(2);
const cmd = argv.shift();
const flags = {};
const pos = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) {
    const k = argv[i].slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    flags[k] = v;
  } else pos.push(argv[i]);
}

const out = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));
const die = (msg) => {
  console.error('er: ' + msg);
  process.exit(1);
};
const adDir = (adId) => path.join(S.dirs.ads, S.safeAdId(adId));
const rel = (adId, p) => {
  const abs = path.resolve(adDir(adId), p);
  if (!abs.startsWith(adDir(adId) + path.sep)) die(`${p} is outside the ad folder`);
  if (!fs.existsSync(abs)) die(`file not found: ${abs}`);
  return path.relative(adDir(adId), abs);
};
const PING = path.join(S.HOME, '.claude-listening');
const ping = () => fs.writeFileSync(PING, new Date().toISOString());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
ping(); // every command is a sign of life: the board uses it to spot a session that died mid-job

function thumbFor(adId, file) {
  const thumb = file.replace(/\.[^.]+$/, '') + '.thumb.jpg';
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1', '-i', path.join(adDir(adId), file),
      '-frames:v', '1', '-vf', 'scale=270:-2', path.join(adDir(adId), thumb)]);
    return thumb;
  } catch {
    return null;
  }
}

function qaSummary(adId) {
  if (typeof flags.qa !== 'string') {
    console.error('er: no --qa report attached. Run room/tools/qa.py final on the render first.');
    return null;
  }
  const r = JSON.parse(fs.readFileSync(path.join(adDir(adId), rel(adId, flags.qa)), 'utf8'));
  return {
    status: r.status,
    failed: (r.checks || []).filter((c) => c.status === 'fail').map((c) => `${c.name}: ${c.detail}`),
    skipped: (r.checks || []).filter((c) => c.status === 'skip').map((c) => c.name),
    report: rel(adId, flags.qa),
  };
}

function probeDuration(adId, file) {
  try {
    return Number(
      execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0',
        path.join(adDir(adId), file)]).toString().trim()
    );
  } catch {
    return null;
  }
}

// Which processes' rules a job needs. Claude runs `er rules <these>` before the job.
const JOB_PROCESSES = {
  locks: ['brief', 'cast-look', 'voices', 'continuity'],
  reroll_locks: ['cast-look', 'voices', 'continuity'],
  storyboard: ['brief', 'storyboard', 'continuity', 'cast-look'],
  reroll_frames: ['storyboard', 'continuity', 'cast-look'],
  build_cut: ['clips', 'voices', 'continuity', 'assembly', 'captions-text', 'music-sound', 'end-card', 'qa'],
  revise: ['clips', 'assembly', 'captions-text', 'music-sound', 'end-card', 'qa'],
  variants: ['hooks-variants', 'clips', 'assembly', 'captions-text', 'music-sound', 'end-card', 'qa'],
  learn: S.PROCESS_IDS,
  signoff: ['delivery', 'qa'],
  pull_comments: ['delivery'],
};

const LOCK_KINDS = ['look', 'character', 'set', 'product'];

switch (cmd) {
  case 'next': {
    const wait = Number(flags.wait || 0) * 1000;
    const until = Date.now() + wait;
    let job = null;
    for (;;) {
      ping();
      job = S.claimNext();
      if (job || Date.now() >= until) break;
      await sleep(2000);
    }
    if (!job) {
      out({ job: null, message: 'No jobs waiting.' });
      process.exit(3);
    }
    if (!job.adId) { out({ job }); break; }
    const ad = S.getAd(job.adId);
    out({ job, adDir: adDir(job.adId), adTitle: ad?.title, stage: ad?.stage, models: ad?.models,
      read: `er rules ${(JOB_PROCESSES[job.type] || []).join(' ')}` });
    break;
  }

  case 'ad': {
    const ad = S.getAd(pos[0]) || die('ad not found');
    out({ adDir: adDir(ad.id), ad });
    break;
  }

  case 'storyboard': {
    const [adId, file] = pos;
    const scenes = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(scenes)) die('scenes.json must be an array');
    S.mutateAd(adId, (ad) => {
      ad.scenes = scenes.map((s, i) => ({
        id: s.id || S.id('s-'),
        n: i + 1,
        title: s.title || `Scene ${i + 1}`,
        beat: s.beat || '',
        dialogue: s.dialogue || '',
        location: s.location || '',
        frames: (s.frames || []).map((f) => ({
          id: f.id || S.id('f-'),
          path: f.path ? rel(adId, f.path) : null,
          shot: f.shot || '',
          seconds: f.seconds || null,
          status: f.status || 'pending',
          comments: f.comments || [],
          alternatives: (f.alternatives || []).map((a) => ({
            path: a.path ? rel(adId, a.path) : null,
            shot: a.shot || '',
          })),
        })),
      }));
      ad.stage = 'storyboard';
      S.log(ad, 'claude', `Storyboard ready: ${ad.scenes.length} scenes, ${ad.scenes.reduce((n, s) => n + s.frames.length, 0)} frames`);
    });
    out('ok');
    break;
  }

  case 'frame': {
    const [adId, sceneId, frameId] = pos;
    S.mutateAd(adId, (ad) => {
      const frame = ad.scenes.find((s) => s.id === sceneId)?.frames.find((f) => f.id === frameId);
      if (!frame) die('frame not found');
      if (flags.path) {
        frame.history = frame.history || [];
        if (frame.path) frame.history.push({ path: frame.path, shot: frame.shot });
        frame.path = rel(adId, flags.path);
      }
      if (typeof flags.shot === 'string') frame.shot = flags.shot;
      if (typeof flags.alts === 'string')
        frame.alternatives = flags.alts.split(',').map((p) => ({ path: rel(adId, p.trim()), shot: '' }));
      frame.status = 'pending';
      (frame.comments || []).forEach((c) => (c.resolved = true));
    });
    out('ok');
    break;
  }

  case 'version': {
    const adId = pos[0];
    if (!flags.file) die('--file required');
    const file = rel(adId, flags.file);
    let v;
    S.mutateAd(adId, (ad) => {
      v = (ad.versions.at(-1)?.v || 0) + 1;
      ad.versions.push({
        v,
        file,
        thumb: thumbFor(adId, file),
        duration: probeDuration(adId, file),
        label: typeof flags.label === 'string' ? flags.label : `v${v}`,
        kind: flags.kind || (ad.versions.length ? 'revision' : 'cut'),
        variant: typeof flags.variant === 'string' ? flags.variant : null,
        parent: flags.parent ? Number(flags.parent) : ad.versions.at(-1)?.v ?? null,
        summary: typeof flags.summary === 'string' ? flags.summary : '',
        qa: qaSummary(adId),
        status: 'review',
        notes: [],
        created: S.now(),
      });
      ad.stage = 'review';
      S.log(ad, 'claude', `Posted v${v}${flags.summary ? ': ' + flags.summary : ''}`);
    });
    out({ v });
    break;
  }

  case 'reply': {
    const [adId, v, noteId, ...text] = pos;
    S.mutateAd(adId, (ad) => {
      const note = ad.versions.find((x) => x.v === Number(v))?.notes.find((n) => n.id === noteId);
      if (!note) die('note not found');
      note.reply = text.join(' ');
      note.status = flags.status || 'done';
    });
    out('ok');
    break;
  }

  case 'note': {
    const [adId, v, ...text] = pos;
    let added = false;
    S.mutateAd(adId, (ad) => {
      const ver = ad.versions.find((x) => x.v === Number(v)) || die('version not found');
      ver.notes = ver.notes || [];
      if (flags.ref && ver.notes.some((n) => n.ref === flags.ref)) return; // already pulled
      ver.notes.push({
        id: S.id('n-'), t: Number(flags.t) || 0, end: null, kind: typeof flags.kind === 'string' ? flags.kind : 'other',
        text: text.join(' '), status: 'open', at: S.now(),
        author: typeof flags.author === 'string' ? flags.author : null,
        ref: typeof flags.ref === 'string' ? flags.ref : null,
      });
      added = true;
    });
    out(added ? 'added' : 'skipped (already there)');
    break;
  }

  case 'frameio': {
    const [adId, v, url] = pos;
    if (!/^https:\/\//.test(url || '')) die('url must start with https://');
    S.mutateAd(adId, (ad) => {
      const ver = ad.versions.find((x) => x.v === Number(v)) || die('version not found');
      ver.frameio = url;
      ver.signoff = { ...(ver.signoff || {}), status: 'waiting', at: S.now() };
      S.log(ad, 'claude', `v${ver.v} is on Frame.io for sign-off`);
    });
    out('ok');
    break;
  }

  case 'models': {
    const list = JSON.parse(fs.readFileSync(pos[0], 'utf8'));
    if (!Array.isArray(list)) die('models.json must be an array of { id, name, kind: "video"|"image", price }');
    S.setModels(list.filter((m) => m && m.id).map((m) => ({ id: String(m.id), name: String(m.name || m.id), kind: m.kind === 'image' ? 'image' : 'video', price: String(m.price || '') })));
    out('ok');
    break;
  }

  case 'phone': {
    const key = fs.readFileSync(path.join(S.HOME, '.access-key'), 'utf8').trim();
    out([
      `Access key: ${key}`,
      'Same Wi-Fi: restart the board with EDIT_ROOM_BIND=0.0.0.0, it prints the phone link.',
      `Anywhere: cloudflared tunnel --url http://localhost:${process.env.EDIT_ROOM_PORT || 4747}`,
      `  then open https://<the-trycloudflare-address>/?k=${key} on the phone.`,
    ].join('\n'));
    break;
  }

  case 'locks': {
    const [adId, file] = pos;
    const locks = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(locks)) die('locks.json must be an array');
    S.mutateAd(adId, (ad) => {
      const old = new Map((ad.locks || []).map((l) => [l.id, l]));
      ad.locks = locks.map((l) => {
        if (!LOCK_KINDS.includes(l.kind)) die(`lock kind must be one of ${LOCK_KINDS.join(', ')}`);
        const prev = old.get(l.id);
        return {
          id: l.id || S.slug(l.kind + '-' + (l.name || '')),
          kind: l.kind,
          name: l.name || l.kind,
          text: l.text || '', // the exact paragraph pasted into every prompt
          voice: l.kind === 'character' ? l.voice || '' : undefined,
          image: l.image ? rel(adId, l.image) : null,
          angles: (l.angles || []).map((a) => ({ path: rel(adId, a.path || a), label: a.label || '' })),
          alternatives: (l.alternatives || []).map((a) => rel(adId, a)),
          status: prev?.status === 'approved' && !l.changed ? 'approved' : 'pending',
          comments: prev?.comments || [],
        };
      });
      if (ad.stage === 'brief') ad.stage = 'locks';
      S.log(ad, 'claude', `Locks ready: ${ad.locks.map((l) => l.name).join(', ')}`);
    });
    out('ok');
    break;
  }

  case 'lock': {
    const [adId, lockId] = pos;
    S.mutateAd(adId, (ad) => {
      const lock = (ad.locks || []).find((l) => l.id === lockId) || die('lock not found');
      if (typeof flags.image === 'string') {
        lock.history = lock.history || [];
        if (lock.image) lock.history.push(lock.image);
        lock.image = rel(adId, flags.image);
      }
      if (typeof flags.alts === 'string') lock.alternatives = flags.alts.split(',').map((x) => rel(adId, x.trim()));
      if (typeof flags.angles === 'string')
        lock.angles = flags.angles.split(',').map((x) => ({ path: rel(adId, x.trim()), label: '' }));
      if (typeof flags.text === 'string') lock.text = flags.text;
      if (typeof flags.voice === 'string') lock.voice = flags.voice;
      lock.status = 'pending';
      (lock.comments || []).forEach((c) => (c.resolved = true));
    });
    out('ok');
    break;
  }

  case 'quote': {
    const [adId, jobId] = pos;
    const usd = Number(flags.usd);
    if (!(usd >= 0)) die('--usd required');
    if (typeof flags.what !== 'string') die('--what required');
    const job = S.getJob(jobId) || die('job not found');
    const open = S.getAd(adId)?.quote;
    if (open && open.jobId !== jobId) die(`this ad is already waiting on an approval ($${open.usd}: ${open.what}). Wait for the editor.`);
    job.status = 'waiting';
    S.saveJob(job);
    S.mutateAd(adId, (ad) => {
      ad.quote = { jobId, usd: Math.round(usd * 100) / 100, what: flags.what, at: S.now() };
      S.log(ad, 'claude', `Needs your OK to spend $${ad.quote.usd}: ${flags.what}`);
    });
    out('Waiting for the editor to approve on the board. Stop work on this job and go back to listening.');
    break;
  }

  case 'spend': {
    const [adId] = pos;
    const usd = Number(flags.usd);
    if (!(usd >= 0)) die('--usd required');
    let total;
    S.mutateAd(adId, (ad) => {
      ad.spend = ad.spend || [];
      ad.spend.push({ usd, what: typeof flags.what === 'string' ? flags.what : '', at: S.now() });
      total = ad.spend.reduce((n, x) => n + x.usd, 0);
    });
    out({ spentOnThisAd: Math.round(total * 100) / 100 });
    break;
  }

  case 'client': {
    // What is fixed once per client and reused on every ad, so it cannot drift between ads.
    const ad = S.getAd(pos[0]) || die('ad not found');
    const name = (ad.client || '').trim() || die('this ad has no client set');
    const dir = path.join(S.HOME, 'clients', S.slug(name));
    fs.mkdirSync(dir, { recursive: true });
    const has = (f) => (fs.existsSync(path.join(dir, f)) ? path.join(dir, f) : null);
    out({
      client: name,
      clientDir: dir,
      endCard: has('end-card.mp4') || has('end-card.png'),
      offer: has('offer.txt') ? fs.readFileSync(path.join(dir, 'offer.txt'), 'utf8').trim() : null,
      hardWords: has('hard-words.txt'),
      captionStyle: has('captions.json'),
    });
    break;
  }

  case 'rules': {
    const procs = pos.length ? pos : S.PROCESS_IDS;
    const parts = [];
    for (const p of procs) {
      S.safeProcess(p);
      const house = S.ruleLines(S.readText(S.houseRulesFile(p)));
      const mine = S.ruleLines(S.readText(S.myRulesFile(p)));
      if (!house.length && !mine.length) continue;
      parts.push(`## ${p}\n### house\n${house.join('\n') || '(none)'}\n### mine (wins over house)\n${mine.join('\n') || '(none)'}`);
    }
    out(parts.join('\n\n') || '(no rules yet)');
    break;
  }

  case 'checks': {
    const lines = S.PROCESS_IDS.flatMap((p) =>
      S.ruleLines(S.readText(S.myRulesFile(p))).filter((l) => /\[check\]/.test(l)).map((l) => `[${p}] ${l.replace(/^- /, '')}`)
    );
    out(lines.join('\n') || '(no checks)');
    break;
  }

  case 'config': {
    const patch = {};
    if (typeof flags.editor === 'string') patch.editor = flags.editor;
    out(S.setConfig(patch));
    break;
  }

  case 'jobs': {
    out(S.listJobs().filter((j) => !['done', 'failed'].includes(j.status))
      .map((j) => ({ id: j.id, ad: j.adId, type: j.type, status: j.status, started: j.started || null })));
    break;
  }

  case 'requeue': {
    const job = S.getJob(pos[0]) || die('job not found');
    if (job.status !== 'working') die('only a job marked working can be requeued');
    job.status = 'queued';
    S.saveJob(job);
    out('ok');
    break;
  }

  case 'log': {
    const [adId, ...text] = pos;
    S.mutateAd(adId, (ad) => S.log(ad, 'claude', text.join(' ')));
    out('ok');
    break;
  }

  case 'learn': {
    const rule = pos.join(' ').trim();
    if (!rule) die('rule text required');
    if (typeof flags.process !== 'string') die(`--process required: one of ${S.PROCESS_IDS.join(', ')}`);
    const file = S.myRulesFile(S.safeProcess(flags.process));
    // Proposed checks ([check?]) only become checks when the editor flips them on the Rules page.
    const line = `- [${new Date().toISOString().slice(0, 10)}] [${flags.ad || 'general'}]${flags.check ? ' [check?]' : ''} ${rule}` +
      (typeof flags.because === 'string' ? ` (because: ${flags.because})` : '') + '\n';
    fs.appendFileSync(file, line);
    out('ok');
    break;
  }

  case 'done':
  case 'fail': {
    const job = S.getJob(pos[0]) || die('job not found');
    job.status = cmd === 'done' ? 'done' : 'failed';
    job.finished = S.now();
    if (typeof flags.message === 'string') job.message = flags.message;
    if (typeof flags.error === 'string') job.error = flags.error;
    S.saveJob(job);
    // A revise job must answer every note. Anything left unanswered goes back to
    // open (red) on the board so the editor sees it, rather than sitting "with Claude".
    if (job.type === 'revise' && job.adId) {
      const ids = new Set((job.payload.notes || []).map((n) => n.id));
      let reopened = 0;
      S.mutateAd(job.adId, (ad) => {
        const ver = ad.versions.find((x) => x.v === job.payload.v);
        (ver?.notes || []).forEach((n) => {
          if (ids.has(n.id) && n.status === 'sent') { n.status = 'open'; reopened++; }
        });
        if (reopened) S.log(ad, 'claude', `${reopened} note(s) on v${job.payload.v} not answered, reopened`);
      });
      if (reopened) console.error(`er: ${reopened} note(s) had no reply and were reopened. Reply to every note.`);
    }
    if (cmd === 'fail' && job.adId)
      S.mutateAd(job.adId, (ad) => S.log(ad, 'claude', `Job ${job.type} failed: ${job.error || ''}`));
    out('ok');
    break;
  }

  default:
    out(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 38).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(cmd ? 1 : 0);
}
