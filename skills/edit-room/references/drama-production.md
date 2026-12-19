# Producing the shots: look, cast, frames, clips

This is how storyboard frames and clips get made for a drama ad. It follows Tatsuki's AI
Drama Kit. If the editor has the kit folder (set `EDIT_ROOM_KIT` to its path), use its
scripts (`generate_clips.py`, `build_edit.py`, `contact_sheet.sh`) instead of rewriting them.

## Stack
- **Stills (frames, cast, sets):** Gemini image models through `GEMINI_API_KEY`
  (`gemini-2.5-flash-image` or newer).
- **Video:** Seedance 2.5 on kie.ai through `KIE_API_KEY`. About 28 credits per second at 480p.
  Budget roughly $18 to $30 per 3-minute ad. Check the balance before a full batch and tell
  the editor the estimate before spending more than the brief allows.
- **Edit:** ffmpeg. **Transcripts:** faster-whisper with `word_timestamps=True` (decode to
  16k mono WAV with ffmpeg first; passing an mp4 directly fails on some `av` versions).

## Order (don't skip ahead)
1. **Look lock.** Pull the reference ad's frames (yt-dlp + ffmpeg if it's a link) and
   describe the photographic look in words: era, diffusion, blacks, contrast, colour cast,
   grain, lens, depth of field. Test it on 2 or 3 stills before anything else. Put the agreed
   look sentence in `ad.json`'s log so every later job reuses it word for word.
2. **Cast and sets.** Two options per character from text, editor picks (post them as
   frame alternatives in a "Cast" scene so the editor picks on the board). Then character
   sheets (front, 3/4, full body on grey) from the chosen portrait. One empty set per
   location.
3. **Key frames.** One per shot, in the look, the actual composition. These are the
   storyboard. The approved frame becomes the first-frame reference for that shot's clip.
4. **Clips.** One clip per approved frame. Every prompt has the same HEAD (look sentence,
   location, characters by reference image, product line or `NO PRODUCT`, voices,
   "each line said ONCE", no readable text), then the timed shot, then the same TAIL.
   - Attach the product reference only to clips where the product is on screen.
   - About 10 words of dialogue per shot at most.
   - Mirror scenes share identical shot descriptions.
   - Repeat wardrobe in every clip of a scene.
   - Fire one short test clip first (the opener), check look and face, then the rest in parallel.
5. **QA each clip.** Contact sheet + Whisper transcript against the intended line.
6. **Inserts.** Anything readable (texts, emails, engraving, packaging) is a separate still
   rendered legibly, cut in with a slow push-in.

## Identity
Once a face is chosen, every later image of that person uses the chosen still as the
reference. Text-only regeneration drifts identity. If a model keeps adding a person to an
empty set, re-roll with a different model rather than fighting the prompt.
