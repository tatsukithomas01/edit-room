# Assembly: house rules

- 1080x1920, 24 fps (filmic), H.264. `-preset veryfast` while iterating.
- Join clips with `room/tools/assemble.py`, never with stream-copy concat. Stream copy drifts lip sync 0.2 to 0.3 s over a long drama. assemble.py cuts each segment to whole frames, its audio to exactly 2000 samples per frame (48 kHz / 24 fps), joins as PCM, and measures every dialogue segment on the finished file. Over 45 ms out fails the build. Fix it, don't post it.
- Mix music, SFX and loudness on top of assemble.py's output, then cut the mixed audio to the picture length before encoding (`apad` then `atrim=end_sample=<frames x 2000>`).
- Name renders `v<n>-<short-label>.mp4`. Review copies under 30MB (720p, about 900k). Masters at full quality in `renders/master/`.
