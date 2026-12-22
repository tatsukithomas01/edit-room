"""Make the tools work on whatever ffmpeg and Python the machine has.

Imported first by assemble.py, render.py and qa.py. Two fixes, both silent:

1. ffmpeg: Homebrew's plain `ffmpeg` has no `subtitles` filter, so captions can't be
   burned in. If the ffmpeg on PATH lacks it and `ffmpeg-full` is installed, use that.
2. Python: if this `python3` has no numpy / faster-whisper (too new for their wheels,
   say) but another Python on the machine does, re-run the tool under that one.

Override either with EDIT_ROOM_FFMPEG_DIR (a folder holding ffmpeg and ffprobe) or
EDIT_ROOM_PYTHON (a python executable).
"""
import glob
import importlib.util
import os
import shutil
import subprocess
import sys

FFMPEG_DIRS = ['/opt/homebrew/opt/ffmpeg-full/bin', '/usr/local/opt/ffmpeg-full/bin']
NEEDS = ('numpy', 'faster_whisper')


def _has_subtitles(ffmpeg):
    try:
        out = subprocess.run([ffmpeg, '-hide_banner', '-filters'], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    return ' subtitles ' in out


def _pick_ffmpeg():
    forced = os.environ.get('EDIT_ROOM_FFMPEG_DIR')
    if forced:
        os.environ['PATH'] = forced + os.pathsep + os.environ.get('PATH', '')
        return
    current = shutil.which('ffmpeg')
    if current and _has_subtitles(current):
        return
    for d in FFMPEG_DIRS:
        if _has_subtitles(os.path.join(d, 'ffmpeg')):
            os.environ['PATH'] = d + os.pathsep + os.environ.get('PATH', '')
            return


def _pick_python():
    if os.environ.get('EDIT_ROOM_ENV') == '1':      # already switched once: never loop
        return
    forced = os.environ.get('EDIT_ROOM_PYTHON')
    if not forced and all(importlib.util.find_spec(m) for m in NEEDS):
        return
    names = ['python3.13', 'python3.12', 'python3.11', 'python3.14', 'python3.10', 'python3']
    found = [shutil.which(n) for n in names]
    found += sorted(glob.glob('/Library/Frameworks/Python.framework/Versions/*/bin/python3'), reverse=True)
    found += ['/opt/homebrew/bin/python3', '/usr/local/bin/python3', '/usr/bin/python3']
    me = os.path.realpath(sys.executable)
    seen = set()
    for py in ([forced] if forced else found):
        if not py or not os.path.exists(py) or os.path.realpath(py) in seen | {me}:
            continue
        seen.add(os.path.realpath(py))
        try:
            ok = forced or subprocess.run([py, '-c', 'import ' + ', '.join(NEEDS)],
                                          capture_output=True, timeout=60).returncode == 0
        except (OSError, subprocess.SubprocessError):
            ok = False
        if ok:
            os.environ['EDIT_ROOM_ENV'] = '1'
            os.execv(py, [py] + sys.argv)


_pick_ffmpeg()
_pick_python()
