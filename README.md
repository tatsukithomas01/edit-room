# Edit Room

A local review board that sits on top of your own Claude, for producing AI drama ads.
You work on the board. Claude does the work behind it.

```
Brief ──▶ Storyboard ──▶ With Claude ──▶ Review ──▶ Approved
           approve,        builds the      timestamped
           change or       cut, applies    notes, compare
           swap frames     your notes      versions, variants
```

- **Storyboard first.** Claude turns the brief into scenes and key frames. Approve each
  frame, ask for a change, or click an alternative to swap it in. Nothing gets generated as
  video until the storyboard is approved.
- **Notes on the timeline.** Press `N` while watching to pause and type a note at that exact
  moment. Tag it (cut, pacing, captions, text, music, sound, regen, grade). Hit **Send notes
  to Claude** and the card moves to *With Claude*. The next version comes back to *Review*
  with a reply under every note.
- **Variants off any version.** Hook swaps from your hook bank, alternate openings, a tighter
  cut, a 45 to 60s cutdown, ugly or polished versions, music swap, end card swap, proof close.
- **Edit levels.** Ugly (homemade, PNG overlays, plain captions), Standard, Polished (full
  film treatment). Test all three on a winner.
- **It learns from you.** When a note is a pattern rather than a one-off, Claude saves it to
  *Learned rules* and applies it to every ad after. Edit or delete anything wrong in that tab.

Everything runs on your machine. Your ads, renders and rules live in `~/EditRoom`.

## Setup (once)

You need Claude Code, Node 18+, ffmpeg and Python 3.

```bash
brew install node ffmpeg        # Mac; skip what you already have
pip3 install faster-whisper
```

Install the plugin in Claude Code:

```
/plugin marketplace add <github-owner>/edit-room
/plugin install edit-room@edit-room
```

Add your generation keys to `~/EditRoom/.env` (create the file). Tatsuki will tell you which
keys to use:

```
KIE_API_KEY=...
GEMINI_API_KEY=...
```

Never paste keys into the Claude chat.

## Every day

In Claude Code, run:

```
/edit-room
```

Claude starts the board and gives you the link (http://localhost:4747). Leave that Claude
window open; it's listening for your clicks. The dot in the top right of the board goes
green when Claude is listening.

1. **New ad** → paste the editor brief (or its Google Doc link) → pick the edit level.
2. **Storyboard** tab: approve frames, click *Change* on any that are wrong, send the changes,
   then **Approve storyboard → build first cut**.
3. **Review** tab: watch, press `N` to note, **Send notes to Claude**. Repeat until it's right.
   `Space` plays and pauses. Arrow keys step a frame (hold Shift for a second).
4. **Approve** the version, or tick variants and hit **Make variants**.

To stop, tell Claude "stop the edit room" or run `/edit-room stop`.

## Sharing what you learn

Good rules in your *Learned rules* tab should go to Tatsuki. He moves the ones that hold up
into `skills/edit-room/references/house-rules.md`, and every editor gets them on the next
plugin update (`/plugin marketplace update edit-room`).

## Layout

```
.claude-plugin/          plugin + marketplace manifests
commands/edit-room.md    the /edit-room command
skills/edit-room/        how Claude works the queue, house rules, production notes
room/server.mjs          the board server (no dependencies)
room/public/index.html   the board
room/bin/er.mjs          the CLI Claude uses: next, storyboard, frame, version, reply, learn, done, fail
```

Settings: `EDIT_ROOM_HOME` (default `~/EditRoom`), `EDIT_ROOM_PORT` (default 4747),
`EDIT_ROOM_KIT` (path to the AI Drama Kit scripts, if you have them).
