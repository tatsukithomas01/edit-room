#!/usr/bin/env python3
"""Layered render: a version is a recipe, and only the layers a change touches are rebuilt.

  render.py recipe.json [--force]

Layers, each cached in renders/.cache/ under a fingerprint of its inputs:
  1. picture   clips joined frame-exact with their dialogue (assemble.py, from the edl)
  2. video     picture + burned-in captions + overlays (end card, proof PNGs)
  3. mix       dialogue + music + SFX, loudness-corrected, cut to the picture's exact length
  4. final     video and mix joined (no re-encode of the picture; takes seconds)

So a caption note redoes layer 2 and 4. A music or SFX note redoes 3 and 4. Only a cut
change or a regenerated clip redoes the picture. Variants (music swap, end card swap,
captions style) share every layer they don't change.

recipe.json (paths relative to the recipe's folder, normally the ad folder):
  {
    "out": "renders/v3.mp4",
    "edl": "edl.json",                                    see assemble.py
    "captions": "captions-v3.ass",                        optional
    "overlays": [{"src": "frames/endcard.png", "start": 88.0, "end": 93.0}],   optional, full-frame
    "dialogue": {"highpass": 80, "gain_db": 0},           optional
    "music": {"src": "audio/track.mp3", "gain_db": -14, "start": 0, "offset": 0,
              "fade_in": 1.0, "fade_out": 2.0, "duck": true, "mutes": [[61.2, 66.0]]},   optional
    "sfx": [{"src": "audio/heartbeat.wav", "at": 55.0, "gain_db": -6}],                  optional
    "loudness": -14, "true_peak": -1.5
  }
  music.start = where in the ad it comes in; music.offset = where in the track to start from.
  music.duck = dip the music under dialogue. music.mutes = hard silences [from, to] in ad time.

Prints a JSON report saying which layers were rebuilt and which were reused. Exit 0 on
success, 1 on failure. The cache is safe to delete (renders/.cache); it only costs time.
"""
import hashlib
import json
import os
import subprocess
import sys
import time

import _env  # noqa: F401  picks a full ffmpeg and a Python with numpy + faster-whisper

HERE = os.path.dirname(os.path.abspath(__file__))


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(f"{' '.join(cmd[:2])} failed: {(r.stderr or r.stdout)[-700:]}")
    return r


def stat_sig(path):
    st = os.stat(path)
    return f'{os.path.basename(path)}:{st.st_size}:{int(st.st_mtime)}'


def fingerprint(*parts):
    return hashlib.sha1(json.dumps(parts, sort_keys=True).encode()).hexdigest()[:14]


def esc_filter_path(p):
    return p.replace('\\', '/').replace(':', '\\:').replace("'", "\\'")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    force = '--force' in sys.argv
    if not args:
        print(__doc__)
        sys.exit(1)
    recipe_path = os.path.abspath(args[0])
    base = os.path.dirname(recipe_path)
    rc = json.load(open(recipe_path))
    P = lambda p: os.path.join(base, p)  # noqa: E731
    cache = P('renders/.cache')
    os.makedirs(cache, exist_ok=True)
    out = P(rc['out'])
    os.makedirs(os.path.dirname(out), exist_ok=True)
    report = {'out': rc['out'], 'layers': {}, 'status': 'pass'}
    t0 = time.time()

    def layer(name, path, build):
        t = time.time()
        if os.path.exists(path) and not force:
            report['layers'][name] = 'reused'
        else:
            tmp = path + '.part' + os.path.splitext(path)[1]
            build(tmp)
            os.replace(tmp, path)
            report['layers'][name] = f'rebuilt ({time.time() - t:.1f}s)'
        return path

    try:
        # ---- 1. picture (frame-exact, with dialogue)
        edl = json.load(open(P(rc['edl'])))
        fps = int(edl.get('fps', 24))
        sr = int(edl.get('sample_rate', 48000))
        k_pic = fingerprint({k: v for k, v in edl.items() if k != 'out'}, [stat_sig(P(s['src'])) for s in edl['segments']])
        picture = os.path.join(cache, f'picture-{k_pic}.mov')

        def build_picture(tmp):
            tmp_edl = P(f'.edl-{k_pic}.json')
            json.dump({**edl, 'out': os.path.relpath(tmp, base)}, open(tmp_edl, 'w'))
            try:
                r = subprocess.run([sys.executable, os.path.join(HERE, 'assemble.py'), tmp_edl], capture_output=True, text=True)
                rep = json.loads(r.stdout or '{}')
                if r.returncode != 0:
                    raise RuntimeError('assembly failed: ' + '; '.join(rep.get('problems', [])) or r.stderr[-400:])
                json.dump(rep, open(picture + '.json', 'w'))
            finally:
                for f in (tmp_edl, tmp + '.assembly.json'):
                    if os.path.exists(f):
                        os.remove(f)

        layer('picture', picture, build_picture)
        asm = json.load(open(picture + '.json'))
        frames = asm['frames']
        total_samples = frames * (sr // fps)
        report['duration'] = frames / fps
        report['assembly_problems'] = asm.get('problems', [])

        # ---- 2. video (captions + overlays burned onto the picture)
        caps = rc.get('captions')
        overlays = rc.get('overlays') or []
        if caps or overlays:
            k_vid = fingerprint(k_pic, stat_sig(P(caps)) if caps else None,
                                [(stat_sig(P(o['src'])), o.get('start'), o.get('end')) for o in overlays])
            video = os.path.join(cache, f'video-{k_vid}.mp4')

            def build_video(tmp):
                cmd = ['ffmpeg', '-y', '-v', 'error', '-i', picture]
                for o in overlays:
                    cmd += ['-loop', '1', '-i', P(o['src'])]
                chain, last = [], '0:v'
                for i, o in enumerate(overlays):
                    en = f"between(t,{float(o.get('start', 0))},{float(o.get('end', frames / fps))})"
                    chain.append(f"[{i + 1}:v]scale={edl.get('width', 1080)}:{edl.get('height', 1920)}[o{i}]")
                    chain.append(f"[{last}][o{i}]overlay=0:0:enable='{en}':shortest=0[v{i}]")
                    last = f'v{i}'
                if caps:
                    chain.append(f"[{last}]ass='{esc_filter_path(P(caps))}'[vc]" if caps.lower().endswith('.ass')
                                 else f"[{last}]subtitles='{esc_filter_path(P(caps))}'[vc]")
                    last = 'vc'
                chain.append(f'[{last}]format=yuv420p[vout]')
                cmd += ['-filter_complex', ';'.join(chain), '-map', '[vout]', '-an', '-frames:v', str(frames),
                        '-r', str(fps), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', tmp]
                run(cmd)

            layer('video', video, build_video)
        else:
            video = picture
            report['layers']['video'] = 'not needed (no captions or overlays)'

        # ---- 3. mix (dialogue + music + sfx, loudness, exact length)
        music, sfx, dlg = rc.get('music'), rc.get('sfx') or [], rc.get('dialogue') or {}
        target, tp = float(rc.get('loudness', -14)), float(rc.get('true_peak', -1.5))
        k_mix = fingerprint(k_pic, dlg, {**music, 'sig': stat_sig(P(music['src']))} if music else None,
                            [{**s, 'sig': stat_sig(P(s['src']))} for s in sfx], target, tp)
        mix = os.path.join(cache, f'mix-{k_mix}.wav')

        def build_mix(tmp):
            cmd = ['ffmpeg', '-y', '-v', 'error', '-i', picture]
            chain = [f"[0:a]highpass=f={float(dlg.get('highpass', 80))},volume={float(dlg.get('gain_db', 0))}dB,"
                     f"aresample={sr},aformat=channel_layouts=stereo,asplit=2[dlg][key]"]
            mixin, n = ['[dlg]'], 1
            used_key = False
            if music:
                cmd += ['-i', P(music['src'])]
                start = float(music.get('start', 0))
                f = [f"atrim=start={float(music.get('offset', 0))}", 'asetpts=PTS-STARTPTS', f'aresample={sr}',
                     'aformat=channel_layouts=stereo', f"volume={float(music.get('gain_db', -14))}dB"]
                if music.get('fade_in'):
                    f.append(f"afade=t=in:d={float(music['fade_in'])}")
                if start:
                    f.append(f'adelay={int(start * 1000)}:all=1')
                f.append(f'apad=whole_len={total_samples}')
                f.append(f'atrim=end_sample={total_samples}')
                if music.get('fade_out'):
                    d = float(music['fade_out'])
                    f.append(f'afade=t=out:st={max(0, frames / fps - d)}:d={d}')
                for a, b in music.get('mutes') or []:
                    f.append(f"volume=0:enable='between(t,{float(a)},{float(b)})'")
                chain.append(f"[{n}:a]{','.join(f)}[mus]")
                if music.get('duck'):
                    chain.append('[mus][key]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=500[musd]')
                    mixin.append('[musd]')
                    used_key = True
                else:
                    mixin.append('[mus]')
                n += 1
            if not used_key:
                chain.append('[key]anullsink')
            for i, s in enumerate(sfx):
                cmd += ['-i', P(s['src'])]
                chain.append(f"[{n}:a]aresample={sr},aformat=channel_layouts=stereo,volume={float(s.get('gain_db', 0))}dB,"
                             f"adelay={int(float(s.get('at', 0)) * 1000)}:all=1[s{i}]")
                mixin.append(f'[s{i}]')
                n += 1
            chain.append(f"{''.join(mixin)}amix=inputs={len(mixin)}:normalize=0:duration=longest,"
                         f"apad=whole_len={total_samples},atrim=end_sample={total_samples}[pre]")
            pre = tmp + '.pre.wav'
            run(cmd + ['-filter_complex', ';'.join(chain), '-map', '[pre]', '-c:a', 'pcm_s24le', pre])
            try:
                # Two-pass loudness: measure, then correct. One pass undershoots on speech with pauses.
                m = subprocess.run(['ffmpeg', '-i', pre, '-af', f'loudnorm=I={target}:TP={tp}:LRA=11:print_format=json',
                                    '-f', 'null', '-'], capture_output=True, text=True).stderr
                j = json.loads(m[m.rindex('{'):m.rindex('}') + 1])
                # A plain gain to the target keeps the mix's own dynamics; the limiter only catches peaks.
                gain = target - float(j['input_i'])
                run(['ffmpeg', '-y', '-v', 'error', '-i', pre, '-af',
                     f'volume={gain:.2f}dB,alimiter=limit={10 ** ((tp - 0.3) / 20):.4f}:level=0,'
                     f'aresample={sr},apad=whole_len={total_samples},atrim=end_sample={total_samples}',
                     '-c:a', 'pcm_s16le', tmp])
            finally:
                if os.path.exists(pre):
                    os.remove(pre)

        layer('mix', mix, build_mix)

        # ---- 4. final (join; the picture is not re-encoded)
        t = time.time()
        run(['ffmpeg', '-y', '-v', 'error', '-i', video, '-i', mix, '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
             '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out])
        report['layers']['final'] = f'rebuilt ({time.time() - t:.1f}s)'
    except (RuntimeError, KeyError, FileNotFoundError, ValueError) as e:
        report['status'] = 'fail'
        report['error'] = str(e)

    report['seconds'] = round(time.time() - t0, 1)
    print(json.dumps(report, indent=2))
    sys.exit(0 if report['status'] == 'pass' else 1)


if __name__ == '__main__':
    main()
