---
name: edit-room
description: Run the Edit Room, a local review board on top of Claude for producing AI drama ads. The editor works on the board (locks, storyboard approvals, timestamped notes, spend approvals, variants, sign-off) from their computer or phone, and Claude works the job queue behind it. Use for "/edit-room", "open the edit room", "start the board", "check the queue", or when an editor asks to work on an AI drama ad through the board.
---

# Edit Room

The editor drives the board in their browser (or phone). You are the editor's hands behind
it. Every click that needs work lands as a job in the queue. You pick it up, do it, post the
result back to the board, and listen for the next one. The editor should never have to type
into this chat to get an edit done; the board is the interface.

The pipeline for every ad: **Brief → Locks (look, cast + voices, sets, product) →
Storyboard (approve frame by frame) → spend approval → First cut → Review (timestamped
notes) → Claude revises → … → Approved → Sign-off on Frame.io (only if someone outside
needs to approve)**, with variants branching off any version.

Paths: `ROOM` is this plugin's `room/` folder (`${CLAUDE_PLUGIN_ROOT}/room`). `er` means
`node "$ROOM/bin/er.mjs"`. `qa` means `python3 "$ROOM/tools/qa.py"`, `assemble` means
`python3 "$ROOM/tools/assemble.py"`, `render` means `python3 "$ROOM/tools/render.py"`. The workspace is `~/EditRoom` unless `EDIT_ROOM_HOME`
is set.

## Starting a session

1. **Check the tools once:** `node -v` (18+), `ffmpeg -version`, `python3 -c "import numpy, faster_whisper"`.
   Missing Python packages: `pip install numpy faster-whisper`. Missing ffmpeg: tell the
   editor how to install it (`brew install ffmpeg-full` on a Mac; plain `ffmpeg` cannot burn in captions) and stop.
2. **Revana:** generation runs through the Revana connector. Call `get_balance` once. If the
   connector isn't there, tell the editor to connect Revana in Claude's connector settings.
   Never ask for API keys in chat, and never print one.
3. **Who's editing:** `er config`. If `editor` is empty, ask the editor's first name once and
   run `er config --editor "<name>"`. It labels the rules they send to Tatsuki.
   Then save Revana's current models for the board's pickers (`list_models`, then
   `er models`; see `references/drama-production.md`).
4. **Start the board** if it isn't already up:
   `curl -s localhost:4747/api/state >/dev/null || (nohup node "$ROOM/server.mjs" > ~/EditRoom/server.log 2>&1 &)`.
   Give the editor the link: http://localhost:4747. For their phone, run `er phone` and pass
   on what it says (same Wi-Fi, or a Cloudflare tunnel from anywhere).
5. **Pick up anything left behind:** `er jobs`. A job still marked `working` is from a
   session that closed mid-job: `er requeue <jobId>` and it comes back through the queue.
6. **Listen.** Run `er next --wait 540` **in the background** (Bash `run_in_background: true`).
   It blocks until the editor sends something, then exits and prints the job. You're
   re-invoked when it exits:
   - exit 0: a job. Do it (below), then start listening again.
   - exit 3: nothing in 9 minutes. Start listening again. Say nothing to the editor.
   Keep this loop going until the editor says stop. Don't poll with sleep.
7. While a job runs, tell the editor in one line what you're doing ("Building the
   storyboard for Ziella 3 AM, 8 scenes"). When it's done, one line on what changed.
   Detail goes on the board, not in chat.

## Before every job

`er next` prints a `read` line, e.g. `er rules clips assembly captions-text qa`. Run it. It
prints the house rules and this editor's own rules for exactly the processes the job
touches; the editor's rules win when they disagree. Then:
- `er checks`: rules the editor turned into checks. They are gates: every version you post
  must pass them, and the summary says so.
- `er ad <adId>`: `ad.json` and the ad folder. The brief is in `brief`; a Google Doc link may
  be in `briefUrl` (read it with the Google Docs or Drive connector).
- `references/drama-production.md` for how locks, frames and clips are made on Revana.
- The job payload. If it has `payload.spend`, the editor answered your quote: stay within
  `approvedUsd`, or work without spending if `declined`.

Files live in the ad's folder: `frames/`, `clips/`, `audio/`, `renders/`. Every path you
hand to `er` is relative to it.

## Which model

`er next` prints the ad's `models`. A named model is the editor's choice: use it. Blank
means you pick from Revana's live list for that job and say which and why in the quote.
If the editor asks in chat what to use, look at `list_models` and recommend one. Never
answer from memory; the list changes constantly.

## Spending (Revana)

Stills never need approval: make them and record the cost with `er spend`. Video always
needs approval. Quote it first:
`er quote <adId> <jobId> --usd 12.40 --what "21 clips on <model>, drafts"`, then
**stop working on that job** (don't call `er done`) and go back to listening. The editor
approves on the board and the job comes back to you. Record what you actually spent with
`er spend`. If it comes back `declined` and the job can't be done without spending (a first
cut, a regen note), `er fail` it with what the editor can do instead ("Declined the $6.40 for
clips. Approve it, or cut shots from the storyboard to bring it down"). One approval request
per ad at a time.

## Jobs

### `locks`
Make the look, characters (portrait options → character sheet, Character Bible paragraph,
voice sentence), sets (master + angle plates with one SET paragraph) and product sheet.
`references/drama-production.md` has the order and the `locks.json` format.
`er locks <adId> locks.json`, then `er done <jobId> --message "Look, 2 characters, 2 sets, product"`.

### `reroll_locks`
`payload.locks` lists `{lockId, comments}`. Re-render each applying the comments, keeping
identity from the approved images. `er lock <adId> <lockId> --image frames/new.png`. Then `er done`.

### `storyboard`
Build or rebuild the storyboard from the brief and the approved locks (and `payload.note`).
1. Break the script into scenes (title, beat, dialogue, location) and shots (framing +
   action + emotion, stable IDs like S07).
2. Render one key frame per shot from the locks. Uncertain compositions get 2 or 3 options
   as `alternatives`.
3. Write `scenes.json` and post it:
   ```json
   [{ "title": "Kitchen, 3 AM", "beat": "She's already gone, he doesn't see it",
      "dialogue": "MAYA: You didn't ask.", "location": "Kitchen",
      "frames": [{ "id": "S01", "path": "frames/s01.png", "shot": "MCU Maya at the sink, back to him, still", "seconds": 6,
                   "alternatives": [{ "path": "frames/s01-alt1.png", "shot": "Wide, him in doorway" }] }] }]
   ```
   `er storyboard <adId> scenes.json`, then `er done <jobId> --message "8 scenes, 21 frames"`.

### `reroll_frames`
`payload.frames` lists `{sceneId, frameId, comments}`. Re-render each applying the comments,
from the locks. `er frame <adId> <sceneId> <frameId> --path frames/new.png [--shot "..."]`.
Then `er done`.

### `build_cut`
The storyboard is approved. Make v1.
1. Write every clip prompt (block grammar, `er rules clips`), quote the batch, `er quote`,
   stop. When it comes back approved: the opener first, check it, then the rest in one batch.
2. Speech check every clip: `qa clip clips/s01.mp4 --line "You didn't ask." --hard-words <file>`
   (`er client <adId>` gives the client's hard-words file, end card, offer and caption style).
   Under 70% or a hard word not heard right: re-roll, at most twice. Same word slurs twice:
   rewrite the line and say so in the summary.
3. Build it in layers: write `edl-v1.json` (the cut, ending on the client's end card), make
   `captions-v1.ass` with `python3 "$ROOM/tools/captions.py"` (never by hand), and `recipe-v1.json`
   (edl + captions + overlays + music + SFX; format in `render.py`'s header), then
   `render recipe-v1.json`. It joins the clips frame-exact (fails on any segment more than
   45 ms out of sync; fix it rather than posting), burns captions and overlays, mixes and
   loudness-corrects.
4. `qa final renders/v1.mp4 --script script.txt --captions captions-v1.ass --edl edl-v1.json --hard-words <file>`. Fix failures and
   re-render. Then watch it yourself (frames at every cut and text moment, once on mute).
5. `er version <adId> --file renders/v1.mp4 --kind cut --qa renders/v1.qa.json --summary "..."`,
   then `er done`.

### `revise`
`payload.v` is the version the notes are on. `payload.notes` is a list of
`{id, t, end, kind, text}`. `payload.general` is overall direction.
1. Open the render at each note's `t` (pull a frame and the words spoken there) so you know
   exactly what the editor was looking at.
2. Apply every note. Kinds: `cut`, `pacing`, `captions`, `text`, `music`, `sound`, `regen`
   (regenerate the clip; quote it if it costs more than what's left of an approval), `grade`, `other`.
3. Copy the last version's recipe (and edl or captions if a note touches them), change only
   what the notes ask for, and `render` it. Untouched layers are reused, so a captions or
   music pass takes seconds, not a full re-render. QA, watch, post with `--parent <v>`,
   `--qa`, and a summary that lists what changed note by note.
4. Reply to **every** note: `er reply <adId> <v> <noteId> "Cut 0.4s of dead air before her line"`.
   If you couldn't do one, say why with `--status open` so it stays red.
5. **Learn** (below), then `er done`.

### `variants`
`payload.v` is the base version, `payload.types` a list, and `payload.detail`
extra direction. Each variant is a copy of the base version's recipe with one layer
changed, so shared layers are reused. One render per type (two or three for `hook_swap`), each posted with
`--kind variant --variant <type> --parent <v> --qa ...` and a clear `--label` ("Hook: You didn't ask").
- `hook_swap`: rank the 10 best hooks from `~/EditRoom/hooks.md` plus the brief's
  alternatives; make the top 2 or 3. Same body, new opening.
- `alt_opening`: a new ~10 s cold-open scene (new clips, so quote) into the same main hook.
- `tighten`: drop repeated beats and dead air, same story. Say what was cut.
- `cutdown`: 45 to 60 s version of the same story.
- `music`: a different track or envelope. No track supplied: `er fail <jobId> --error "Need a music file in audio/"`.
- `end_card`: new end card or offer from the brief.
- `proof_close`: reviews, numbers or a customer quote before the CTA, only from the brief.

### `learn`
Sent when the editor approves a version (it's also saved to `rules/gold.md` as a gold
example). Read every note across all versions and the diffs between them, and record any
rule that isn't already there.

### `signoff`
The editor wants a client or Tatsuki to approve `payload.v` (`payload.who` says who). This
is the only time a version goes to Frame.io.
1. Export the master (`renders/master/`, full quality) named `<client>_<ad>_v<n>.mp4`.
2. With the Frame.io connector: upload it to the client's project (find it by the ad's
   client name; if there isn't an obvious one, fail and ask which project), make a review
   share link, then `er frameio <adId> <v> <link>`, then `er done`.
3. No Frame.io connector: `er fail <jobId> --error "Upload renders/master/<file> to Frame.io and paste the link under v<n>"`.
   The board has a field for the link.

### `pull_comments`
Read the comments on `payload.v`'s Frame.io asset with the Frame.io connector. For each:
`er note <adId> <v> "<text>" --t <seconds> --author "<name>" --ref <comment id>` (the ref
stops duplicates). Then `er done --message "Pulled 6 comments"`. They appear as open notes,
and the editor sends them to you like any others.

## Learning rules (how the board gets better)

Don't start with 200 rules. Rules come from notes. After every `revise`, ask of each note:
*is this a one-off fix for this ad, or something the editor will want on every ad?*
If it's a pattern, save it under the process it belongs to:

`er learn "Captions max 23 characters per line, never break a sentence mid-thought" --process captions-text --ad <adId> --because "note at 0:12: captions too long"`

One line, imperative, specific enough to apply without context. If it contradicts one of the
editor's existing rules, edit `~/EditRoom/rules/<process>.md` to replace the old line rather
than adding a second. Tell the editor in one line when you learn something.

If the same kind of note keeps coming back and could be checked before posting, add
`--check`. That proposes it as a check; it only becomes one when the editor turns it on
from the Rules page. Never edit `[check?]` into `[check]` yourself.

## Failing well

If a job can't be done (Revana balance, missing music, a clip that won't generate after two
tries, no Frame.io access), `er fail <jobId> --error "<what the editor needs to do>"`. The
board shows it in red with a Retry button. Write the error for the editor, not for a
developer.

## What not to do

- Don't spend on Revana beyond what the editor approved, and never buy credits.
- Don't post a version you haven't QA'd and watched yourself.
- Don't send internal versions to Frame.io. Only `signoff` jobs go there.
- Don't mark notes done without replying to each one.
- Don't print keys, and don't ask for them in chat.
- Don't fabricate proof, reviews or numbers.
- Don't change the script's words unless a note says to.
