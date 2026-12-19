---
name: edit-room
description: Run the Edit Room, a local review board on top of Claude for producing AI drama ads. The editor works on the board (storyboard approvals, timestamped notes, variant requests) and Claude works the job queue behind it. Use for "/edit-room", "open the edit room", "start the board", "check the queue", or when an editor asks to work on an AI drama ad through the board.
---

# Edit Room

The editor drives the board in their browser. You are the editor's hands behind it.
Every click that needs work lands as a job in the queue. You pick it up, do it, post
the result back to the board, and listen for the next one. The editor should never
have to type into this chat to get an edit done; the board is the interface.

The pipeline for every ad: **Brief → Storyboard (approve frame by frame) → First cut →
Review (timestamped notes) → Claude revises → … → Approved**, with variants branching off
any version.

Paths below: `ROOM` is this plugin's `room/` folder (`${CLAUDE_PLUGIN_ROOT}/room`).
`er` means `node "$ROOM/bin/er.mjs"`. The workspace is `~/EditRoom` unless
`EDIT_ROOM_HOME` is set.

## Starting a session

1. **Check the tools once:** `node -v` (18+), `ffmpeg -version`, `python3 -c "import faster_whisper"`.
   If faster-whisper is missing, `pip install faster-whisper`. If ffmpeg is missing, tell the
   editor how to install it for their OS (`brew install ffmpeg` on a Mac) and stop.
2. **Keys:** generation keys live in `~/EditRoom/.env` (`KIE_API_KEY`, `GEMINI_API_KEY`).
   Check that the names exist with `grep -c`, never print values. If one is missing, ask the
   editor to add it to that file themselves. Never ask them to paste a key into chat.
3. **Start the board** if it isn't already up:
   `curl -s localhost:4747/api/state >/dev/null || (nohup node "$ROOM/server.mjs" > ~/EditRoom/server.log 2>&1 &)`.
   Give the editor the link: http://localhost:4747
4. **Listen.** Run `er next --wait 540` **in the background** (Bash `run_in_background: true`).
   It blocks until the editor sends something, then exits and prints the job. You're
   re-invoked when it exits:
   - exit 0: a job. Do it (below), then start listening again.
   - exit 3: nothing in 9 minutes. Start listening again. Say nothing to the editor.
   Keep this loop going until the editor says stop. Don't poll with sleep.
5. While a job is running, tell the editor in one line what you're doing ("Building the
   storyboard for Ziella 3 AM, 8 scenes"). When it's done, one line on what changed.
   Detail goes on the board, not in chat.

## Before every job

Read, in this order. Later sources win when they disagree, and say so if they do:
1. `references/house-rules.md`, Tatsuki's settled rules for AI drama edits.
2. `~/EditRoom/rules/learned.md`, this editor's learned rules.
3. The ad: `er ad <adId>` gives `ad.json` and the ad folder. The brief is in `brief`, and a
   Google Doc link may be in `briefUrl` (read it with the Google Docs or Drive connector if
   connected, else ask the editor to paste it into the Brief tab).
4. The job payload.

Files for an ad live in its folder: `frames/`, `clips/`, `audio/`, `renders/`. Every path
you hand to `er` is relative to that folder.

## Jobs

### `storyboard`
Build or rebuild the storyboard from the brief (and `payload.note` if there is one).
1. Break the script into scenes. One scene = one location and moment. Give each scene a
   title, a one-line beat (what changes), its dialogue, and its location.
2. Per scene, plan the shots that will become Seedance clips: about 10 words of dialogue per
   shot at most, 4 to 10 seconds each. Write each shot as framing + action + emotion.
3. Render one key frame per shot in the locked look (see `references/drama-production.md`),
   9:16, into `frames/`. Where you're unsure of a composition, render 2 or 3 and pass the
   extras as `alternatives`. The editor can swap one in with a click.
4. Write `scenes.json` and post it:
   ```json
   [{ "title": "Kitchen, 3 AM", "beat": "She's already gone, he doesn't see it",
      "dialogue": "HER: You didn't ask.", "location": "Kitchen",
      "frames": [{ "path": "frames/s01-a.png", "shot": "MCU her at the sink, back to him, still", "seconds": 6,
                   "alternatives": [{ "path": "frames/s01-a-alt1.png", "shot": "Wide, him in doorway" }] }] }]
   ```
   `er storyboard <adId> scenes.json`, then `er done <jobId> --message "8 scenes, 21 frames"`.

### `reroll_frames`
`payload.frames` lists `{sceneId, frameId, comments}`. For each, re-render the frame
applying the comments (keep identity: use the approved cast still as the reference).
`er frame <adId> <sceneId> <frameId> --path frames/new.png [--shot "updated shot"]`.
That resets it to pending for the editor to re-approve. Then `er done`.

### `build_cut`
The storyboard is approved. Make v1.
1. Generate one Seedance clip per approved frame, using that frame as the first-frame
   reference (`references/drama-production.md`). Fire one test clip first and watch it
   before firing the rest in parallel.
2. QA every clip: contact sheet + Whisper transcript against the intended line. Regenerate
   clips with wrong or missing lines; don't paper over them in the edit.
3. Assemble with ffmpeg to the house rules at the ad's `level` (below). Two audio stems
   (dialogue, sfx) plus music if supplied.
4. **Watch your own render** before posting: re-transcribe and diff against the script, check a
   frame at every cut and every caption moment, check loudness. Fix and re-render first.
5. `er version <adId> --file renders/v1.mp4 --kind cut --summary "..."` then `er done`.

### `revise`
`payload.v` is the version the notes are on. `payload.notes` is a list of
`{id, t, end, kind, text}`. `payload.general` is overall direction.
1. Open the render at each note's `t` (pull a frame and the words spoken there) so you
   know exactly what the editor was looking at.
2. Apply every note. Kinds: `cut` (what's in or out, order), `pacing`, `captions`, `text`
   (on-screen text, inserts), `music`, `sound`, `regen` (the clip itself is wrong: regenerate
   it), `grade`, `other`.
3. Render the next version, watch it, post it with `--parent <v>` and a summary that lists
   what changed note by note.
4. Reply to **every** note on the board: `er reply <adId> <v> <noteId> "Cut 0.4s of dead air before her line"`.
   If you couldn't do one, say why with `--status open` so it stays red.
5. **Learn** (see below), then `er done`.

### `variants`
`payload.v` is the base version, `payload.types` is a list, and `payload.level` and
`payload.detail` are extra direction. Make one render per type (two or three for
`hook_swap`), each posted as its own version with `--kind variant --variant <type> --parent <v>`
and a clear `--label` ("Hook: You didn't ask").
- `hook_swap`: rank the 10 best hooks from `~/EditRoom/hooks.md` plus the brief's alternative
  openings for this body. Make the top 2 or 3. Hook text on screen 0 to 5s only.
- `alt_opening`: a new ~10s cold-open scene (needs new clips) that cuts into the same main hook.
- `tighten`: drop repeated beats and dead air, keep the story. Say what was cut.
- `cutdown`: 45 to 60s version of the same story.
- `ugly` / `polished`: the same cut at that level (see Edit levels).
- `music`: a different track or envelope. If no track was supplied, ask on the board by
  failing the job: `er fail <jobId> --error "Need a music file in audio/"`.
- `end_card`: new end card or offer from the brief.
- `proof_close`: add reviews, numbers or a customer quote before the CTA. Use only proof in
  the brief. Never invent reviews or numbers.

### `learn`
Sent when the editor approves a version. Read every note across all versions of the ad
and the diffs between versions, and record any rule that isn't already in `learned.md`.

## Learning rules (how the board gets better)

Don't start with 200 rules. Rules come from notes. After every `revise`, ask of each note:
*is this a one-off fix for this ad, or something the editor will want on every ad?*
If it's a pattern, save it:

`er learn "Captions max 23 characters per line, never break a sentence mid-thought" --ad <adId> --because "note at 0:12: captions too long"`

One line, imperative, specific enough to apply without context. If a new rule contradicts an
old one, edit `learned.md` to replace the old line rather than adding a second. Tell the
editor in one line when you learn something new. The good ones get sent to Tatsuki to
become house rules for everyone.

## Edit levels

The ad's `level` (and a variant's `payload.level`) sets how produced the edit feels.
These are different styles, not a quality scale. Test all three on a winning concept.

- **ugly**: looks like someone's mum made it and posted it on Facebook. Straight cuts, no
  motion graphics, no fancy transitions. Plain captions. Proof as simple image/PNG overlays
  (screenshots, review cards, a product photo popped on screen). Light or no music.
- **standard**: the house default. Clean cuts on dialogue, inserts for any on-screen text,
  word-timed captions, music with a story envelope.
- **polished**: the full film treatment. Grade, slow-motion fear close-ups, flashback grade,
  heartbeat and room-tone stems, music builds and hard silences, push-ins.

## Failing well

If a job can't be done (missing key, missing music, a clip that won't generate after two tries),
`er fail <jobId> --error "<what the editor needs to do>"`. The board shows it in red with a
Retry button. Write the error for the editor, not for a developer.

## What not to do

- Don't post a version you haven't watched yourself.
- Don't mark notes done without replying to each one.
- Don't print keys, and don't ask for them in chat.
- Don't fabricate proof, reviews or numbers in `proof_close` or end cards.
- Don't change the script's words unless a note says to. Tightening means cutting, not rewriting.
