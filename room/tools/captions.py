#!/usr/bin/env python3
"""Captions in the one house style, timed to the words actually spoken.

Writing the .ass by hand every time is how captions drift: a different size in
one scene, two lines in another, a line sitting higher than the rest. This
writes the whole file from the cut's audio, so every caption is one line, in
one style, at one height.

Usage:
  captions.py <cut.mp4|.mov|.wav> --script script.txt --out captions-v1.ass [--style captions.json]
  captions.py --words words.json --script script.txt --out captions-v1.ass

The words on screen come from the script (Whisper mishears names and numbers);
the timing comes from Whisper. Without --script the heard words are used as is.

--style is a small JSON file, normally the client's (`er client <adId>` shows where):
  {"font": "Montserrat", "size": 62, "colour": "#FFF6E5", "highlight": "#FFE14A",
   "outline": 4, "margin_v": 460, "max_chars": 23}
Any key left out keeps the house value. "highlight": "" turns the current-word colour off.

Exit 0 = written, 2 = no words to caption. Prints a one-line JSON summary.
"""
import difflib
import json
import os
import re
import sys

import _env  # noqa: F401  picks a full ffmpeg and a Python with numpy + faster-whisper
import qa

HOUSE = {'font': 'Montserrat', 'size': 62, 'colour': '#FFF6E5', 'highlight': '#FFE14A',
         'outline': 4, 'margin_v': 460, 'max_chars': 23}


def ass_colour(hex_rgb):
    h = hex_rgb.lstrip('#')
    return f'&H00{h[4:6]}{h[2:4]}{h[0:2]}'.upper()


def ass_time(t):
    t = max(0.0, t)
    cs = int(round(t * 100))
    return f'{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}'


def timed_script(script, heard):
    """Script words, each with the time its heard counterpart was spoken."""
    shown = script.split()
    want = [''.join(qa.words_of(w)) for w in shown]
    keep = [i for i, w in enumerate(want) if w]
    got = [''.join(qa.words_of(h['word'])) for h in heard]
    out = [None] * len(shown)
    sm = difflib.SequenceMatcher(None, [want[i] for i in keep], got, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == 'insert':
            continue
        idx = keep[i1:i2]
        if tag == 'delete' or j1 == j2:
            # In the script, never heard: squeeze into the gap between its neighbours.
            a = heard[j1 - 1]['end'] if j1 > 0 else 0.0
            b = heard[j1]['start'] if j1 < len(heard) else a + 0.3 * len(idx)
        else:
            a, b = heard[j1]['start'], heard[j2 - 1]['end']
        if tag == 'equal':
            for k, i in enumerate(idx):
                out[i] = (heard[j1 + k]['start'], heard[j1 + k]['end'])
        else:
            step = (b - a) / max(1, len(idx))
            for k, i in enumerate(idx):
                out[i] = (a + k * step, a + (k + 1) * step)
    words, pending = [], ''
    for w, t in zip(shown, out):
        if t is None:  # punctuation on its own: glue it to the word before
            if words:
                words[-1]['word'] += ' ' + w
            else:
                pending = w + ' '
            continue
        words.append({'word': pending + w, 'start': t[0], 'end': t[1]})
        pending = ''
    return words


def lines_of(words, max_chars):
    """One-line captions. Break at sentence ends first, then at the length limit, then on a pause."""
    lines, cur = [], []
    for i, w in enumerate(words):
        text = ' '.join(x['word'] for x in cur + [w])
        pause = cur and w['start'] - cur[-1]['end'] > 0.6
        if cur and (len(text) > max_chars or pause):
            lines.append(cur)
            cur = []
        cur.append(w)
        if re.search(r'[.!?…]["\')]?$', w['word']):
            lines.append(cur)
            cur = []
    if cur:
        lines.append(cur)
    return lines


def main():
    pos, opt = qa.parse_args(sys.argv[1:])
    path = pos[0] if pos else None
    if not isinstance(opt.get('out'), str) or (not path and not isinstance(opt.get('words'), str)):
        print(__doc__)
        return 2
    style = dict(HOUSE)
    if isinstance(opt.get('style'), str) and os.path.isfile(opt['style']):
        style.update({k: v for k, v in json.load(open(opt['style'])).items() if k in HOUSE})
    heard = qa.transcribe(path, opt)
    if not heard:
        print(json.dumps({'status': 'skip', 'detail': 'no words heard (or faster-whisper missing)'}))
        return 2
    script = open(opt['script'], encoding='utf-8').read() if isinstance(opt.get('script'), str) else ''
    words = timed_script(script, heard) if script.strip() else [dict(h) for h in heard]
    lines = lines_of(words, int(style['max_chars']))

    base, hi = ass_colour(style['colour']), ass_colour(style['highlight']) if style['highlight'] else ''
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,{style['font']},{style['size']},{base},{base},&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,{style['outline']},1,2,70,70,{style['margin_v']},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    events = []
    for n, line in enumerate(lines):
        nxt = lines[n + 1][0]['start'] if n + 1 < len(lines) else None
        line_end = line[-1]['end'] + 0.25
        if nxt is not None:
            line_end = min(line_end, nxt)
        for k, w in enumerate(line):
            start = w['start']
            end = line[k + 1]['start'] if k + 1 < len(line) else line_end
            if end <= start:
                end = start + 0.05
            if hi:
                text = ' '.join(('{\\c' + hi + '&}' + x['word'] + '{\\c' + base + '&}') if j == k else x['word']
                                for j, x in enumerate(line))
            else:
                text = ' '.join(x['word'] for x in line)
                if k:
                    continue
                end = line_end
            events.append(f"Dialogue: 0,{ass_time(start)},{ass_time(end)},Caption,,0,0,0,,{text}")
    with open(opt['out'], 'w', encoding='utf-8') as f:
        f.write(head + '\n'.join(events) + '\n')
    longest = max(len(' '.join(x['word'] for x in ln)) for ln in lines)
    print(json.dumps({'status': 'ok', 'out': opt['out'], 'captions': len(lines), 'longest': longest,
                      'style': style}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
