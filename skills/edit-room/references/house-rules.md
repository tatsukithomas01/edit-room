# House rules: AI drama ad edits

Tatsuki's settled rules. These ship with the plugin and are the same for every editor.
An editor's own learned rules (`~/EditRoom/rules/learned.md`) sit on top. When a learned
rule proves itself across editors, it moves into this file in the next plugin version.

Precedence: this ad's brief > the client's notes > this file > outside best practice.

## Format
- 1080x1920, 24fps (filmic), H.264, `-preset veryfast` while iterating.
- Review copies under 30MB (720p, ~900k). Masters at full quality in `renders/master/`.
- Name renders `v<n>-<short-label>.mp4`.

## Story and pacing
- Several cuts or scenes in the first 5 seconds. Movement in every shot. Nothing should
  feel like slow motion unless it's a deliberate slow-motion beat.
- The first 90 seconds are dense with conflict. On Ziella, 62 of every 100 viewers past
  3 seconds had left by 1:40, and almost nobody left between the mentor and the product
  reveal. Get to the mentor and product sooner.
- Cut any scene that adds no new information.
- Mirror scenes (same place, same framing) stay identical. They survive every edit.
- Keep the offer out of the story. The offer, reviews and a customer quote go on an end
  card held about 5 seconds.

## Text and inserts
- Never type text over the picture for things that exist in the world (door plates, emails,
  texts, calendars, engraving). Those are shot as inserts and cut in with a slow push-in.
- No black title cards. Time jumps are small letter-spaced type fading over the first
  seconds of the next scene.
- Hook text on screen 0 to 5s only, unless the brief says otherwise.
- Zero typos, consistent capitals and full stops, no widow words.

## Captions
- Word-timed from Whisper word timings (ASS). Warm white, current word yellow.
- About 23 characters per line max (18 to 20 is the common target; 23 lets long sentences
  break less). Each caption should read as a complete thought on its own. Don't break a
  sentence mid-thought just to hit a character count.
- Inside the Meta safe zone: clear of the top ~14%, the bottom ~35% (about 670px) and ~6%
  each side. MarginV around 460 at 1080x1920.
- One-line captions by default. Test two-line and one-word styles as variants, not by accident.

## Sound
- Two stems minimum: `dialogue.wav` (clip audio) and `sfx.wav` (heartbeat, room tone).
  Music is a third stem with a story envelope: quiet under talk, builds through tension,
  cut dead at the calm, soft on the end card.
- Music is the hardest part to get right. No jarring changes. Cut music on the beat: count
  1-2-3-4 and join a 4 to a 1. Every modern pop track is in 4, so any song can be matched
  this way.
- AI dramas use music sparingly. Silence at the pivotal moment hits harder than a swell.
- Dialogue: highpass 80Hz, light denoise. Loudnorm to -14 LUFS, true peak -1. Never a loud
  first frame.
- Whisper hallucinates lines on quiet clips with no dialogue ("see you in the next video").
  Check loudness and mute those clips' audio instead of regenerating.

## The pivotal moment (standard and polished)
- Cross-cut slow-motion fear close-ups (minterpolate + setpts) with short flashback hits.
- Heartbeat SFX accelerating 72 to 150 bpm, then hard silence on the calm.
- Slow push on the face, a half-second flash of the product, the nod.
- Flashback grade: desaturate ~50%, warm shift, grain, vignette, 0.5s dissolve in, hard cut out.

## Before posting any version
1. Re-transcribe the render and diff it against the script (catches clipped words).
2. Pull a frame at every cut and every text moment. Look at them.
3. Check loudness.
4. Check every caption sits in the safe zone.
5. Check every note on the previous version was applied.

## Why the levels exist
As more brands edit with AI, the polished AI look becomes the default and stops standing
out. Raw, human-feeling edits (a founder in bed on their phone, PNG proof popped on screen)
beat over-produced ones more often than you'd expect. The ugly level is a real strategy,
not a shortcut. Meta is "my ad versus your ad": looking different from everyone else's
agentic edit is an edge.
