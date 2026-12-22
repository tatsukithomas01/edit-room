# Captions & text: house rules

- Never type text over the picture for things that exist in the world (door plates, emails, texts, calendars, engraving). Render them as separate legible inserts and cut them in with a slow push-in.
- No black title cards. Time jumps are small letter-spaced type fading over the first seconds of the next scene.
- Hook text on screen 0 to 5 s only, unless the brief says otherwise.
- Zero typos, consistent capitals and full stops, no widow words.
- Captions are never written by hand. `room/tools/captions.py <cut> --script script.txt --out captions-v<n>.ass` writes the whole file: word-timed, warm white, current word yellow, one line, one size, one height. If the client has a `captions.json` (`er client <adId>`), pass it with `--style`; that is how a client's winning-ad caption look is matched once and kept.
- About 23 characters per line max (18 to 20 is the common target). Each caption reads as a complete thought; don't break a sentence mid-thought to hit a count.
- Captions sit inside the Meta safe zone: clear of the top ~14%, the bottom ~35% (about 670 px) and ~6% each side. MarginV around 460 at 1080x1920.
- One-line captions by default. Two-line and one-word styles are tested as variants, not by accident.
