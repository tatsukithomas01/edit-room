#!/usr/bin/env python3
"""Edit Room QA. Two modes.

  qa.py clip <clip.mp4> --line "the words this shot should say" [--threshold 0.70] [--hard-words hard-words.txt]
      Speech check for one generated clip. Whisper the clip and compare against the
      intended line. Under the threshold = fail. Re-roll at most twice; if the same
      word slurs twice, rewrite the line (the two-strike law).
      With --hard-words, every listed word in the line must also be heard exactly
      (drug names, brand names, initials). A miss fails the clip. This is judged per clip
      only: in a full cut Whisper leans on the surrounding words and lets slips through.

  qa.py final <render.mp4> [--captions subs.ass|subs.srt] [--script script.txt] [--out report.json]
      The delivered-file gauntlet:
        dead_air     no silence over 0.7 s at the very start
        black        no black stretch of 0.25 s or more, and the last frame is not black
        frozen       picture frozen 2 s or more before the end card (warn only)
        av_length    audio and picture lengths match within 45 ms
        loudness     integrated -14 LUFS (+-1), true peak -1 dBTP or lower
        format       1080x1920 at 24 fps (warn only)
        script       the render's words match the script (catches clipped lines)
        captions     each caption matches the words spoken under it, never early
        caption_style  one line each, one style and position throughout (length is a warning)
        dead_space   no stretch over 2.5 s with nobody speaking (warn only; --max-hold changes it)
        repeats      with --edl: the same footage is not used twice within 60 s (warn only)

Shared options:
  --words words.json   reuse a transcript ([{"word","start","end"}, ...]) instead of running Whisper
  --model small        faster-whisper model (default small)
  --lang en            spoken language (default en)
  --hard-words FILE    words that must be said right. One per line, "Lipitor = LIP-ih-tor"
                       (the part after = is how to spell it in the clip prompt), or a comma list.

Exit 0 = pass (warnings allowed), 1 = fail, 2 = nothing could be checked (e.g. no Whisper
for a clip check). The report JSON is printed and, for `final`, written next to the render
as <render>.qa.json unless --out says otherwise. `er version --qa <that file>` attaches it.
"""
import difflib
import json
import os
import re
import subprocess
import sys

import _env  # noqa: F401  picks a full ffmpeg and a Python with numpy + faster-whisper

TARGET_LUFS, LUFS_TOL, MAX_TP = -14.0, 1.0, -1.0


def sh(cmd):
    return subprocess.run(cmd, capture_output=True, text=True)


def parse_args(argv):
    pos, opt = [], {}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a.startswith('--'):
            nxt = argv[i + 1] if i + 1 < len(argv) and not argv[i + 1].startswith('--') else True
            opt[a[2:]] = nxt
            i += 2 if nxt is not True else 1
        else:
            pos.append(a)
            i += 1
    return pos, opt


_ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
_TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split()


def _spoken(tok):
    """Whisper writes "91" where the script says "ninety one". Compare both as words."""
    if tok.isdigit() and len(tok) <= 3:
        n, out = int(tok), []
        if n >= 100:
            out += [_ONES[n // 100], 'hundred']
            n %= 100
            if not n:
                return out
        if n < 20:
            return out + [_ONES[n]]
        return out + [_TENS[n // 10 - 2]] + ([_ONES[n % 10]] if n % 10 else [])
    return [tok]


def words_of(text):
    text = re.sub(r'\{[^}]*\}', ' ', text or '')  # ASS override tags
    text = text.replace('\\N', ' ').replace('\\n', ' ')
    return [w for t in re.findall(r"[a-z0-9']+", text.lower().replace('’', "'").replace('-', ' ')) for w in _spoken(t)
            if w != 'and' or not t.isdigit()]


def similarity(a, b):
    a, b = words_of(a) if isinstance(a, str) else a, words_of(b) if isinstance(b, str) else b
    if not a and not b:
        return 1.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def mean_volume(path):
    r = sh(['ffmpeg', '-i', path, '-vn', '-af', 'volumedetect', '-f', 'null', '-'])
    m = re.search(r'mean_volume: (-?[\d.]+) dB', r.stderr)
    return float(m.group(1)) if m else None


def hard_words(opt):
    """The --hard-words list: a file of "Word = phonetic" lines, or a comma list."""
    v = opt.get('hard-words')
    if not isinstance(v, str):
        return []
    lines = open(v, encoding='utf-8').read().splitlines() if os.path.isfile(v) else v.split(',')
    out = []
    for ln in lines:
        w = ln.split('#')[0].split('=')[0].strip()
        if w and w not in out:
            out.append(w)
    return out


def contains(tokens, sub):
    n = len(sub)
    return n > 0 and any(tokens[i:i + n] == sub for i in range(len(tokens) - n + 1))


def said_right(path, opt, hard, expected_tokens):
    """Which hard words in the expected text were not heard exactly.
    Whisper tidies a slurred rare word into something plausible, so this is a second listen
    with the list as a glossary: said right, the word comes back spelled right; said wrong,
    it does not. The glossary bends other words, so it is never used for the main score."""
    due = [w for w in hard if contains(expected_tokens, words_of(w))]
    if not due:
        return [], []
    heard = transcribe(path, {**opt, 'words': None}, glossary=hard)
    if heard is None:
        return due, None
    tokens = [t for x in heard for t in words_of(x['word'])]
    joined = ''.join(tokens)
    return due, [w for w in due if not contains(tokens, words_of(w)) and ''.join(words_of(w)) not in joined]


def transcribe(path, opt, glossary=None):
    """Word timings from --words, else faster-whisper. None if neither is available."""
    if isinstance(opt.get('words'), str):
        return json.load(open(opt['words']))
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return None
    import numpy as np
    # Decode with ffmpeg and hand Whisper raw samples. Its own file loader (PyAV) breaks
    # across versions, on mp4 and wav alike.
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'],
                         capture_output=True).stdout
    audio = np.frombuffer(raw, dtype=np.float32)
    if not len(audio):
        return []
    model = WhisperModel(opt.get('model') if isinstance(opt.get('model'), str) else 'small', compute_type='int8')
    segs, _ = model.transcribe(audio, word_timestamps=True,
                               language=opt.get('lang') if isinstance(opt.get('lang'), str) else 'en', vad_filter=True,
                               initial_prompt=('Glossary: ' + ', '.join(glossary) + '.') if glossary else None)
    out = [{'word': w.word.strip(), 'start': float(w.start), 'end': float(w.end)} for s in segs for w in (s.words or [])]
    return out


def decoded_seconds(path, rate=48000):
    r = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', str(rate), '-f', 's16le', '-'],
                       capture_output=True)
    return len(r.stdout) / 2 / rate


def check(name, status, detail='', **extra):
    return {'name': name, 'status': status, 'detail': detail, **extra}


# ---------------------------------------------------------------- clip mode
def clip_mode(path, opt):
    line = opt.get('line') if isinstance(opt.get('line'), str) else ''
    threshold = float(opt.get('threshold', 0.70))
    vol = mean_volume(path)
    words = transcribe(path, opt)
    if words is None:
        return {'mode': 'clip', 'file': path, 'status': 'skip',
                'checks': [check('speech', 'skip', 'faster-whisper not installed (pip install faster-whisper)')]}
    heard = ' '.join(w['word'] for w in words)
    if not words_of(line):
        # No line expected. Whisper invents words on near-silent clips; trust the meter.
        quiet = vol is not None and vol < -45
        st = 'pass' if quiet or not words_of(heard) else 'warn'
        c = check('speech', st, 'no line expected' + ('' if st == 'pass' else f'; heard "{heard}" (mute this clip in the edit?)'))
    else:
        score = similarity(line, heard)
        expected, got = words_of(line), words_of(heard)
        sm = difflib.SequenceMatcher(None, expected, got)
        missing = [w for tag, i1, i2, _, _ in sm.get_opcodes() if tag in ('replace', 'delete') for w in expected[i1:i2]]
        c = check('speech', 'pass' if score >= threshold else 'fail',
                  f'{score:.0%} match (need {threshold:.0%}). Heard: "{heard}"',
                  score=round(score, 3), missing_words=missing)
    checks = [c]
    due, wrong = said_right(path, opt, hard_words(opt), words_of(line))
    if due:
        checks.append(check('pronunciation', 'fail' if wrong else 'pass',
                            ('not heard right: ' + ', '.join(wrong) + '. Listen, then re-roll with the phonetic spelling in the line')
                            if wrong else 'said right: ' + ', '.join(due), wrong=wrong or []))
    status = 'fail' if any(k['status'] == 'fail' for k in checks) else c['status']
    return {'mode': 'clip', 'file': path, 'line': line, 'mean_volume_db': vol, 'status': status, 'checks': checks}


# ---------------------------------------------------------------- final mode
def probe(path):
    r = sh(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', path])
    return json.loads(r.stdout or '{}')


def parse_captions(path):
    text = open(path, encoding='utf-8-sig').read()
    cues = []

    def ts(s):
        s = s.strip().replace(',', '.')
        h, m, sec = s.split(':')
        return int(h) * 3600 + int(m) * 60 + float(sec)

    if path.lower().endswith('.ass'):
        fmt = None
        for ln in text.splitlines():
            if ln.startswith('Format:') and fmt is None and 'Text' in ln and 'Start' in ln:
                fmt = [f.strip() for f in ln[7:].split(',')]
            if ln.startswith('Dialogue:'):
                parts = ln[9:].split(',', len(fmt or range(10)) - 1)
                f = fmt or ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text']
                d = dict(zip(f, parts))
                cues.append({'start': ts(d['Start']), 'end': ts(d['End']), 'text': d['Text'].strip()})
    else:
        for block in re.split(r'\n\s*\n', text):
            m = re.search(r'([\d:,.]+)\s*-->\s*([\d:,.]+)\s*\n(.*)', block, re.S)
            if m:
                cues.append({'start': ts(m.group(1)), 'end': ts(m.group(2)), 'text': m.group(3).strip()})
    # Karaoke-style ASS repeats a line per word; keep one cue per distinct text run.
    merged = []
    for c in sorted(cues, key=lambda c: c['start']):
        if merged and words_of(merged[-1]['text']) == words_of(c['text']) and c['start'] - merged[-1]['end'] < 0.05:
            merged[-1]['end'] = c['end']
        else:
            merged.append(dict(c))
    return merged


def caption_style(path, max_chars):
    """One line each, one style and one position all the way through."""
    text = open(path, encoding='utf-8-sig').read()
    two_line, moved, styles, margins, longest = [], [], set(), set(), []
    if path.lower().endswith('.ass'):
        fmt = None
        for ln in text.splitlines():
            if ln.startswith('Format:') and fmt is None and 'Text' in ln and 'Start' in ln:
                fmt = [f.strip() for f in ln[7:].split(',')]
            if ln.startswith('Dialogue:') and fmt:
                d = dict(zip(fmt, ln[9:].split(',', len(fmt) - 1)))
                raw = d['Text'].strip()
                plain = re.sub(r'\{[^}]*\}', '', raw)
                styles.add(d.get('Style', '').strip())
                margins.add(d.get('MarginV', '0').strip().lstrip('0') or '0')
                if re.search(r'\\[Nn]', plain):
                    two_line.append(plain)
                if re.search(r'\\(pos|move|an?\d)', raw):
                    moved.append(plain)
                longest.append(plain)
    else:
        for c in parse_captions(path):
            if '\n' in c['text'].strip():
                two_line.append(c['text'])
            longest.append(c['text'])
    too_long = sorted({t for t in longest if len(re.sub(r'\\[Nn]', ' ', t)) > max_chars}, key=len, reverse=True)
    problems = []
    if two_line:
        problems.append(f'{len(set(two_line))} captions run over two lines, e.g. "{two_line[0][:40]}"')
    if moved:
        problems.append(f'{len(set(moved))} captions are moved off the house position')
    if len(styles) > 1:
        problems.append('more than one caption style: ' + ', '.join(sorted(styles)))
    if len(margins) > 1:
        problems.append('captions sit at different heights')
    if problems:
        return check('caption_style', 'fail', '; '.join(problems))
    if too_long:
        return check('caption_style', 'warn', f'{len(too_long)} captions over {max_chars} characters, e.g. "{too_long[0][:40]}"')
    return check('caption_style', 'pass', 'one line each, one style, one position')


def repeats(edl_path, window=60.0):
    """The same footage used twice close together reads as a mistake."""
    edl = json.load(open(edl_path))
    t, seen, hits = 0.0, [], []
    for seg in edl.get('segments', []):
        a, b = float(seg.get('in', 0)), float(seg.get('out', 0))
        if os.path.splitext(seg['src'])[1].lower() not in ('.png', '.jpg', '.jpeg', '.webp'):
            for src, pa, pb, pt in seen:
                if src == seg['src'] and min(b, pb) - max(a, pa) > 0.5 and t - pt <= window:
                    hits.append(f'{seg["src"]} at {pt:.1f}s and again at {t:.1f}s')
                    break
            seen.append((seg['src'], a, b, t))
        t += b - a
    return check('repeats', 'warn' if hits else 'pass',
                 ('same footage twice within a minute: ' + '; '.join(hits[:10])) if hits else 'no footage reused within a minute',
                 repeats=hits)


def final_mode(path, opt):
    checks = []
    info = probe(path)
    streams = info.get('streams', [])
    v = next((s for s in streams if s.get('codec_type') == 'video'), None)
    a = next((s for s in streams if s.get('codec_type') == 'audio'), None)
    dur = float(info.get('format', {}).get('duration', 0) or 0)
    if not v:
        return {'mode': 'final', 'file': path, 'status': 'fail', 'checks': [check('format', 'fail', 'no video stream')]}

    # format
    fr = v.get('avg_frame_rate', '0/1')
    n, d = (fr.split('/') + ['1'])[:2]
    fps = float(n) / float(d or 1) if float(d or 1) else 0
    fmt_ok = (v.get('width'), v.get('height')) == (1080, 1920) and abs(fps - 24) < 0.01
    checks.append(check('format', 'pass' if fmt_ok else 'warn', f"{v.get('width')}x{v.get('height')} at {fps:.3g} fps"))

    # av_length
    if a:
        # Measure what actually decodes: container metadata counts AAC priming and padding.
        vd = float(v.get('duration') or dur)
        if v.get('nb_frames') and fps:
            vd = int(v['nb_frames']) / fps
        ad = decoded_seconds(path)
        diff = (ad - vd) * 1000
        checks.append(check('av_length', 'pass' if abs(diff) <= 45 else 'fail',
                            f'audio {ad:.3f}s vs picture {vd:.3f}s ({diff:+.0f} ms)'))
    else:
        checks.append(check('av_length', 'fail', 'no audio stream'))

    # dead air at the start
    if a:
        r = sh(['ffmpeg', '-i', path, '-vn', '-af', 'silencedetect=noise=-45dB:d=0.3', '-f', 'null', '-'])
        starts = [float(x) for x in re.findall(r'silence_start: (-?[\d.]+)', r.stderr)]
        ends = [float(x) for x in re.findall(r'silence_end: ([\d.]+)', r.stderr)]
        lead = 0.0
        if starts and starts[0] <= 0.05:
            lead = ends[0] if ends else dur
        checks.append(check('dead_air', 'fail' if lead > 0.7 else 'pass',
                            f'{lead:.2f}s of silence at the start' if lead else 'sound from the first moment'))

    # black stretches and the last frame
    r = sh(['ffmpeg', '-i', path, '-an', '-vf', 'blackdetect=d=0.1:pix_th=0.10', '-f', 'null', '-'])
    blacks = [(float(s), float(e)) for s, e in re.findall(r'black_start:([\d.]+) black_end:([\d.]+)', r.stderr)]
    long_black = [(s, e) for s, e in blacks if e - s >= 0.25]
    at_end = [b for b in blacks if dur - b[1] < 0.1]
    checks.append(check('black', 'fail' if long_black or at_end else 'pass',
                        ('black at ' + ', '.join(f'{s:.2f}-{e:.2f}s' for s, e in long_black or at_end)) if long_black or at_end
                        else 'no black stretches, last frame has picture'))

    # frozen picture (warn: end cards and inserts hold on purpose)
    r = sh(['ffmpeg', '-i', path, '-an', '-vf', 'freezedetect=n=-60dB:d=2', '-f', 'null', '-'])
    fstarts = [float(x) for x in re.findall(r'freeze_start: ([\d.]+)', r.stderr)]
    fends = [float(x) for x in re.findall(r'freeze_end: ([\d.]+)', r.stderr)] + [dur]
    frozen = [(s, e) for s, e in zip(fstarts, fends) if s < dur - 6.5]
    checks.append(check('frozen', 'warn' if frozen else 'pass',
                        ('frozen ' + ', '.join(f'{s:.1f}-{e:.1f}s' for s, e in frozen) + ' (fine if it is an insert)') if frozen
                        else 'picture moves throughout'))

    # loudness
    if a:
        r = sh(['ffmpeg', '-nostats', '-i', path, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'])
        summ = r.stderr[r.stderr.rfind('Summary:'):]
        mi = re.search(r'I:\s+(-?[\d.]+) LUFS', summ)
        mp = re.search(r'True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS', summ)
        if mi:
            lufs = float(mi.group(1))
            tp = float(mp.group(1)) if mp and mp.group(1) != '-inf' else -99.0
            ok = abs(lufs - TARGET_LUFS) <= LUFS_TOL and tp <= MAX_TP + 0.05
            checks.append(check('loudness', 'pass' if ok else 'fail',
                                f'{lufs:.1f} LUFS (target {TARGET_LUFS:.0f}), true peak {tp:.1f} dBTP (max {MAX_TP:.0f})',
                                lufs=lufs, true_peak=tp))
        else:
            checks.append(check('loudness', 'skip', 'could not measure'))

    # words: script and captions
    want_words = isinstance(opt.get('script'), str) or isinstance(opt.get('captions'), str)
    words = transcribe(path, opt) if want_words and a else None
    script_text = open(opt['script'], encoding='utf-8').read() if isinstance(opt.get('script'), str) else ''
    if isinstance(opt.get('script'), str):
        if words is None:
            checks.append(check('script', 'skip', 'faster-whisper not installed'))
        else:
            script = script_text
            heard = [w for x in words for w in words_of(x['word'])]
            want = words_of(script)
            sm = difflib.SequenceMatcher(None, want, heard)
            missing = [' '.join(want[i1:i2]) for tag, i1, i2, _, _ in sm.get_opcodes() if tag in ('delete', 'replace')]
            score = sm.ratio()
            # A run of 2+ words gone is a clipped line. A single word is often Whisper's own mistake.
            clipped = [m for m in missing if len(m.split()) >= 2]
            st = 'fail' if score < 0.85 or clipped else 'warn' if missing else 'pass'
            checks.append(check('script', st,
                                f'{score:.0%} of the script heard' + (f'; missing or wrong: {"; ".join(missing[:8])}' if missing else ''),
                                score=round(score, 3), missing=missing[:30]))
    if isinstance(opt.get('captions'), str):
        if words is None:
            checks.append(check('captions', 'skip', 'faster-whisper not installed'))
        else:
            bad = []
            cues = parse_captions(opt['captions'])
            # Whisper mishears rare words even when they are said right, so a hard word never
            # counts against a caption here. The clip check is where pronunciation is judged.
            hard = {t for w in hard_words(opt) for t in words_of(w)}
            for c in cues:
                cw = [w for w in words_of(c['text']) if w not in hard]
                if not cw:
                    continue
                spoken = [w for x in words if x['end'] > c['start'] - 0.15 and x['start'] < c['end'] + 0.15
                          for w in words_of(x['word'])]
                # How much of the caption is said under it (words either side belong to its neighbours).
                score = sum(b.size for b in difflib.SequenceMatcher(None, cw, spoken).get_matching_blocks()) / len(cw) if spoken else 0.0
                first = next((x for x in words if words_of(x['word'])[:1] == cw[:1]
                              and abs(x['start'] - c['start']) < 1.5), None)
                early = first is not None and first['start'] - c['start'] > 0.25 and words_of(c['text'])[0] not in hard
                if score < 0.6 or early:
                    why = 'shows before the words are said' if early and score >= 0.6 else f'only {score:.0%} matches what is said'
                    bad.append(f'{c["start"]:.2f}s "{c["text"][:40]}": {why}')
            checks.append(check('captions', 'fail' if bad else 'pass',
                                '; '.join(bad[:8]) if bad else f'{len(cues)} captions match the audio', problems=bad))

    if isinstance(opt.get('captions'), str):
        checks.append(caption_style(opt['captions'], int(opt.get('max-caption-chars', 23))))

    if words:
        hold = float(opt.get('max-hold', 2.5))
        gaps = [(p['end'], n['start']) for p, n in zip(words, words[1:]) if n['start'] - p['end'] > hold]
        checks.append(check('dead_space', 'warn' if gaps else 'pass',
                            ('nobody speaks for ' + ', '.join(f'{e - s:.1f}s at {s:.1f}s' for s, e in gaps[:12])
                             + ' (fine if the beat is meant; trim it if nothing happens)') if gaps
                            else f'no stretch over {hold:g}s without speech', gaps=[[round(s, 2), round(e, 2)] for s, e in gaps]))

    if isinstance(opt.get('edl'), str):
        checks.append(repeats(opt['edl']))

    worst = 'fail' if any(c['status'] == 'fail' for c in checks) else 'pass'
    return {'mode': 'final', 'file': path, 'duration': dur, 'status': worst, 'checks': checks}


def main():
    pos, opt = parse_args(sys.argv[1:])
    if len(pos) < 2 or pos[0] not in ('clip', 'final'):
        print(__doc__)
        sys.exit(2)
    mode, path = pos[0], pos[1]
    if not os.path.isfile(path):
        sys.exit(f'not found: {path}')
    rep = clip_mode(path, opt) if mode == 'clip' else final_mode(path, opt)
    text = json.dumps(rep, indent=2)
    if mode == 'final':
        out = opt['out'] if isinstance(opt.get('out'), str) else os.path.splitext(path)[0] + '.qa.json'
        with open(out, 'w') as f:
            f.write(text)
    print(text)
    sys.exit({'pass': 0, 'fail': 1}.get(rep['status'], 2))


if __name__ == '__main__':
    main()
