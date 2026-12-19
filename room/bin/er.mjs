#!/usr/bin/env node
// er: the command line Claude uses to work the Edit Room queue.
//
//   er next [--wait 540]                      claim the next job (blocks up to N seconds)
//   er ad <adId>                              print ad.json and the ad folder path
//   er storyboard <adId> <scenes.json>        replace the storyboard (stage -> storyboard)
//   er frame <adId> <sceneId> <frameId> --path frames/x.png [--shot "..."] [--alts a.png,b.png]
//   er version <adId> --file renders/v2.mp4 --summary "what changed" [--label ..] [--parent 1]
//              [--kind cut|revision|variant] [--variant hook_swap]
//   er reply <adId> <v> <noteId> "what I did"  answer a note (marks it done)
//   er log <adId> "text"
//   er learn "rule" --ad <adId> --because "the note that taught it"
//   er done <jobId> [--message "..."]
//   er fail <jobId> --error "..."
//
// Paths passed to storyboard/frame/version are relative to the ad folder.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as S from '../lib/store.mjs';

S.ensureHome();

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
    const ad = S.getAd(job.adId);
    out({ job, adDir: adDir(job.adId), adTitle: ad?.title, level: ad?.level, stage: ad?.stage });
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

  case 'log': {
    const [adId, ...text] = pos;
    S.mutateAd(adId, (ad) => S.log(ad, 'claude', text.join(' ')));
    out('ok');
    break;
  }

  case 'learn': {
    const rule = pos.join(' ').trim();
    if (!rule) die('rule text required');
    const line = `- [${new Date().toISOString().slice(0, 10)}] [${flags.ad || 'general'}] ${rule}` +
      (typeof flags.because === 'string' ? ` (because: ${flags.because})` : '') + '\n';
    fs.appendFileSync(path.join(S.dirs.rules, 'learned.md'), line);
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
    if (job.type === 'revise') {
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
    if (cmd === 'fail')
      S.mutateAd(job.adId, (ad) => S.log(ad, 'claude', `Job ${job.type} failed: ${job.error || ''}`));
    out('ok');
    break;
  }

  default:
    out(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 20).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(cmd ? 1 : 0);
}
