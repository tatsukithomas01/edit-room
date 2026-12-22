# Assembly: house rules

- 1080x1920, 24 fps (filmic), H.264. `-preset veryfast` while iterating.
- Join clips with `room/tools/assemble.py`, never with stream-copy concat. Stream copy drifts lip sync 0.2 to 0.3 s over a long drama. assemble.py cuts each segment to whole frames, its audio to exactly 2000 samples per frame (48 kHz / 24 fps), joins as PCM, and measures every dialogue segment on the finished file. Over 45 ms out fails the build. Fix it, don't post it.
- Every version is a recipe (`recipe-v<n>.json`) rendered with `room/tools/render.py`: the cut (edl), captions, overlays, music and SFX are separate layers, each cached. A caption note rebuilds only captions; a music note only the mix; only a cut change or a regenerated clip rebuilds the picture. Never re-render the whole ad for a one-layer note, and never hand-roll an ffmpeg mix: render.py corrects loudness in two passes and cuts the audio to the picture's exact length.
- assemble.py fades each clip's sound in and out for 80 ms at the join, so the room tone doesn't jump between clips. Leave it on; change `audio_fade` in the edl only if a line starts or ends right on a cut and gets clipped.
- Keep each version's recipe, edl and captions file (`recipe-v3.json`, `edl-v3.json`, `captions-v3.ass`). The next version copies them and changes only what the notes touch. Variants are a copy of the recipe with one layer swapped.
- Name renders `v<n>-<short-label>.mp4`. Review copies under 30MB (720p, about 900k). Masters at full quality in `renders/master/`.
- The same footage is not used twice within a minute, and a shot where nobody speaks and nothing changes is held about 2 seconds, not 4. `qa final ... --edl edl-v<n>.json` lists both; every item it lists is either fixed or explained in the version summary.
