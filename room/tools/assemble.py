#!/usr/bin/env python3
"""Frame-exact assembly for drama cuts (picture + dialogue track).

Why: joining clips with stream copy (or AAC parts) drifts lip sync by 0.2 to
0.3 s over a 2 to 4 minute drama. Here every segment is cut to a whole number
of frames and its audio to exactly frames x samples-per-frame (2000 at
48 kHz / 24 fps), joined as raw PCM, then each dialogue segment is measured
on the finished file against its source clip. Anything more than 45 ms out
fails the build.

Usage:
  assemble.py edl.json [--allow-pad] [--keep]

edl.json (paths relative to the edl's folder, normally the ad folder):
  {
    "out": "renders/v3-picture.mov",        .mov/.mkv keeps PCM (for mixing), .mp4 gets AAC
    "fps": 24, "width": 1080, "height": 1920, "sample_rate": 48000,
    "audio_fade": 0.08,                      optional: seconds of fade in/out on each clip's sound (0 = hard cuts)
    "segments": [
      {"src": "clips/s01-a.mp4", "in": 0.0, "out": 5.2},
      {"src": "frames/insert-email.png", "in": 0, "out": 2.5, "audio": "silent"},
      {"src": "clips/s02-a.mp4", "in": 0.3, "out": 6.1, "audio": "mute"}
    ]
  }
  "audio": "keep" (default) | "mute" (clip audio replaced by silence) | "silent" (same)
  A still image as src becomes a held frame (inserts, end cards).

Exit 0 = built and in sync, 1 = failed (report says why). Report JSON goes to
stdout and to <out>.assembly.json.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile

import _env  # noqa: F401  picks a full ffmpeg and a Python with numpy + faster-whisper

MAX_DRIFT_MS = 45.0
IMAGE_EXT = {'.png', '.jpg', '.jpeg', '.webp'}


def run(cmd, **kw):
    r = subprocess.run(cmd, capture_output=True, text=kw.pop('text', True), **kw)
    if r.returncode != 0:
        raise RuntimeError(f"{' '.join(cmd[:3])}... failed: {(r.stderr or '')[-600:]}")
    return r


def probe(path):
    r = run(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', path])
    return json.loads(r.stdout)


def audio_duration(info):
    for s in info.get('streams', []):
        if s.get('codec_type') == 'audio':
            d = s.get('duration') or info.get('format', {}).get('duration')
            return float(d) if d else None
    return None


def decode_mono(path, rate, start=None, dur=None):
    """Decode audio to mono float32 at `rate` as a numpy array."""
    import numpy as np
    cmd = ['ffmpeg', '-v', 'error']
    if start is not None:
        cmd += ['-ss', f'{max(0.0, start):.6f}']
    cmd += ['-i', path]
    if dur is not None:
        cmd += ['-t', f'{dur:.6f}']
    cmd += ['-vn', '-ac', '1', '-ar', str(rate), '-f', 'f32le', '-']
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0:
        return np.zeros(0, dtype='float32')
    return np.frombuffer(r.stdout, dtype='float32')


def lag_ms(out_win, src_win, max_lag, rate):
    """Offset (ms) of out_win inside src_win, which is padded by max_lag samples on each side.
    Positive = the finished file plays the audio late."""
    import numpy as np
    n = len(out_win)
    if n == 0 or len(src_win) < n:
        return None
    a = out_win - out_win.mean()
    b = src_win - src_win.mean()
    if np.sqrt((a ** 2).mean()) < 1e-3:  # near-silent segment: nothing to measure
        return None
    size = 1
    while size < len(b) + n:
        size *= 2
    corr = np.fft.irfft(np.fft.rfft(b, size) * np.conj(np.fft.rfft(a, size)), size)
    valid = corr[: len(b) - n + 1]  # corr[k] = sum a[i] * b[i + k]
    k = int(np.argmax(valid))
    return (max_lag - k) / rate * 1000.0


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    flags = {a for a in sys.argv[1:] if a.startswith('--')}
    if not args:
        print(__doc__)
        sys.exit(1)
    edl_path = os.path.abspath(args[0])
    base = os.path.dirname(edl_path)
    edl = json.load(open(edl_path))
    fps = int(edl.get('fps', 24))
    w, h = int(edl.get('width', 1080)), int(edl.get('height', 1920))
    sr = int(edl.get('sample_rate', 48000))
    fade = float(edl.get('audio_fade', 0.08))   # seconds of volume fade at each end of a clip's sound
    if sr % fps:
        sys.exit(f'sample_rate {sr} is not a whole number of samples per frame at {fps} fps')
    spf = sr // fps
    out = os.path.join(base, edl['out'])
    os.makedirs(os.path.dirname(out), exist_ok=True)
    work = tempfile.mkdtemp(prefix='er-assemble-')
    report = {'out': edl['out'], 'fps': fps, 'samples_per_frame': spf, 'segments': [], 'problems': []}

    vf_scale = f'scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,format=yuv420p'
    parts = []
    t_cursor = 0  # frames
    try:
        for i, seg in enumerate(edl['segments']):
            src = os.path.join(base, seg['src'])
            if not os.path.isfile(src):
                raise RuntimeError(f'segment {i + 1}: file not found: {seg["src"]}')
            t_in, t_out = float(seg.get('in', 0)), float(seg['out'])
            f_in = round(t_in * fps)
            frames = round(t_out * fps) - f_in
            if frames <= 0:
                raise RuntimeError(f'segment {i + 1}: out must be after in')
            samples = frames * spf
            is_img = os.path.splitext(src)[1].lower() in IMAGE_EXT
            mode = 'silent' if is_img else seg.get('audio', 'keep')
            info = None if is_img else probe(src)
            src_adur = audio_duration(info) if info else None
            if mode == 'keep' and src_adur is None:
                mode = 'silent'
                report['problems'].append(f'segment {i + 1} ({seg["src"]}): no audio stream, used silence')
            entry = {'n': i + 1, 'src': seg['src'], 'in': f_in / fps, 'frames': frames, 'samples': samples,
                     'start': t_cursor / fps, 'audio': mode}
            if mode == 'keep':
                short_ms = ((f_in + frames) / fps - src_adur) * 1000
                if short_ms > MAX_DRIFT_MS:
                    entry['padded_ms'] = round(short_ms)
                    msg = f'segment {i + 1} ({seg["src"]}): clip audio ends {short_ms:.0f} ms before the cut point'
                    if '--allow-pad' in flags:
                        report['problems'].append(msg + ' (padded with silence)')
                    else:
                        raise RuntimeError(msg + '. Shorten "out" or pass --allow-pad.')

            part = os.path.join(work, f'{i:04d}.mkv')
            if is_img:
                vin = ['-loop', '1', '-framerate', str(fps), '-i', src]
                vchain = f'[0:v]{vf_scale},trim=end_frame={frames},setpts=PTS-STARTPTS[v]'
            else:
                vin = ['-i', src]
                vchain = (f'[0:v]fps={fps},trim=start_frame={f_in}:end_frame={f_in + frames},'
                          f'setpts=PTS-STARTPTS,{vf_scale}[v]')
            if mode == 'keep':
                achain = (f'[0:a]aresample={sr},aformat=channel_layouts=stereo,'
                          f'atrim=start_sample={f_in * spf}:end_sample={f_in * spf + samples},asetpts=PTS-STARTPTS,'
                          f'apad=whole_len={samples},atrim=end_sample={samples}')
                fd = min(fade, samples / sr / 4)
                if fd > 0:      # soften the join so room tone doesn't jump from clip to clip
                    achain += f',afade=t=in:d={fd:.4f},afade=t=out:st={samples / sr - fd:.4f}:d={fd:.4f}'
                achain += '[a]'
                ain = []
            else:
                ain = ['-f', 'lavfi', '-i', f'anullsrc=r={sr}:cl=stereo']
                achain = f'[1:a]atrim=end_sample={samples},asetpts=PTS-STARTPTS[a]'
            run(['ffmpeg', '-y', '-v', 'error', *vin, *ain, '-filter_complex', f'{vchain};{achain}',
                 '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16',
                 '-g', str(fps), '-r', str(fps), '-c:a', 'pcm_s16le', '-ar', str(sr), part])

            # Prove the part is exact before joining.
            pinfo = run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-count_frames',
                         '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', part]).stdout.strip()
            pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', part, '-map', '0:a', '-f', 's16le', '-'],
                                 capture_output=True).stdout
            got_frames, got_samples = int(pinfo or 0), len(pcm) // 4
            if got_frames != frames or got_samples != samples:
                raise RuntimeError(f'segment {i + 1}: built {got_frames} frames / {got_samples} samples, '
                                   f'expected {frames} / {samples}')
            parts.append(part)
            report['segments'].append(entry)
            t_cursor += frames

        listing = os.path.join(work, 'list.txt')
        with open(listing, 'w') as f:
            f.writelines(f"file '{p}'\n" for p in parts)
        acodec = ['-c:a', 'aac', '-b:a', '192k'] if out.lower().endswith('.mp4') else ['-c:a', 'copy']
        run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', listing,
             '-c:v', 'copy', *acodec, '-movflags', '+faststart', out])

        # Measure every dialogue segment on the finished file against its source clip.
        try:
            import numpy  # noqa: F401
            rate, max_lag_s = 8000, 0.25
            final = decode_mono(out, rate)
            for e in report['segments']:
                if e['audio'] != 'keep':
                    continue
                dur = e['frames'] / fps
                a0 = int(round(e['start'] * rate))
                out_win = final[a0: a0 + int(dur * rate)]
                src = os.path.join(base, e['src'])
                pre = min(max_lag_s, e['in'])
                src_win = decode_mono(src, rate, e['in'] - pre, dur + pre + max_lag_s)
                if pre < max_lag_s:  # pad the front so the lag maths stays centred
                    import numpy as np
                    src_win = np.concatenate([np.zeros(int(round((max_lag_s - pre) * rate)), dtype='float32'), src_win])
                need = len(out_win) + 2 * int(max_lag_s * rate)
                if len(src_win) < need:
                    import numpy as np
                    src_win = np.concatenate([src_win, np.zeros(need - len(src_win), dtype='float32')])
                lag = lag_ms(out_win, src_win, int(max_lag_s * rate), rate)
                e['drift_ms'] = None if lag is None else round(lag, 1)
                if lag is not None and abs(lag) > MAX_DRIFT_MS:
                    report['problems'].append(f'segment {e["n"]} ({e["src"]}) is {lag:.0f} ms out of sync')
                    e['fail'] = True
        except ImportError:
            report['problems'].append('numpy not installed: sync not measured (pip install numpy)')

        # Lengths as they decode (container metadata counts AAC priming and padding).
        vdur = t_cursor / fps
        pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', out, '-vn', '-ac', '1', '-ar', str(sr), '-f', 's16le', '-'],
                             capture_output=True).stdout
        adur = len(pcm) / 2 / sr
        report['frames'] = t_cursor
        report['duration'] = t_cursor / fps
        report['av_diff_ms'] = round((adur - vdur) * 1000, 1)
        if abs(report['av_diff_ms']) > MAX_DRIFT_MS:
            report['problems'].append(f'audio and picture lengths differ by {report["av_diff_ms"]} ms')
        failed = any(e.get('fail') for e in report['segments']) or abs(report['av_diff_ms']) > MAX_DRIFT_MS
        report['status'] = 'fail' if failed else 'pass'
    except RuntimeError as e:
        report['status'] = 'fail'
        report['problems'].append(str(e))
    finally:
        if '--keep' not in flags:
            shutil.rmtree(work, ignore_errors=True)

    text = json.dumps(report, indent=2)
    if os.path.exists(out) or report['status'] == 'pass':
        with open(out + '.assembly.json', 'w') as f:
            f.write(text)
    print(text)
    sys.exit(0 if report['status'] == 'pass' else 1)


if __name__ == '__main__':
    main()
