# Edit Room

A local review board that sits on top of your own Claude, for producing AI drama ads.
You work on the board (on your computer or your phone). Claude does the work behind it.

```
Brief ─▶ Locks ─▶ Storyboard ─▶ OK the spend ─▶ First cut ─▶ Review ─▶ Approved ─▶ Sign-off
         look,     approve,      Claude quotes    clips,       notes on     gold          Frame.io,
         cast +    change or     on Revana,       sync-exact   the          example       only if a
         voices,   swap frames   you say yes      assembly,    timeline,                  client must
         sets,                                    QA           variants                   approve
         product
```

- **Locks first.** Before anything is drawn, Claude locks the look, every character (with
  their voice sentence), every set (master plate plus angles) and the product. You approve
  or change each one, and can edit the wording directly. Every frame and clip is built from
  these, so faces, rooms and voices stop drifting.
- **Storyboard.** Approve each frame, ask for a change, or click an alternative to swap it in.
- **Pick the model, or don't.** Choose a video and stills model per ad from Revana's current
  list, or leave it on "Let Claude pick". Not sure? Ask Claude in the chat.
- **You approve the spend.** Generation runs on Revana. Claude quotes before any video and
  the board asks you to OK it (one tap on your phone). Stills under the ad's small budget
  don't ask.
- **Notes on the timeline.** Press `N` while watching to pause and type a note at that exact
  moment. **Send notes to Claude**; the next version comes back with a reply under every note.
- **QA on every version.** Each version shows a QA badge: dead air, black frames, audio and
  picture in sync (each segment measured, 45 ms max), loudness, every scripted word heard,
  captions matching the audio.
- **Variants off any version.** Hook swaps, alternate openings, tighter cut, cutdown, ugly or
  polished versions, music swap, end card swap, proof close.
- **Frame.io only for sign-off.** Internal versions stay on the board. When a client or
  Tatsuki needs to approve, click **Send for sign-off** and Claude uploads the master. Their
  comments come back as notes with **Pull comments**.
- **It learns from you, step by step.** See below.

Everything runs on your machine. Your ads, renders and rules live in `~/EditRoom`.

## Setup (once)

You need Claude Code, Node 18+, ffmpeg and Python 3, plus the Revana connector in Claude
(and Frame.io if you'll send things for sign-off).

```bash
brew install node ffmpeg        # Mac; skip what you already have
pip3 install numpy faster-whisper
```

Install the plugin in Claude Code:

```
/plugin marketplace add tatsukithomas01/edit-room
/plugin install edit-room@edit-room
```

No API keys go in files or chat. Revana bills its own credits.

## Every day

In Claude Code, run `/edit-room`. Claude starts the board and gives you the link
(http://localhost:4747). Leave that Claude window open; it's listening for your clicks. The
dot in the top right of the board goes green when Claude is listening.

1. **New ad** → paste the brief (or its Google Doc link) → pick the edit level.
2. **Locks** tab: approve or change the look, cast, voices, sets, product → **Approve locks**.
3. **Storyboard** tab: approve frames, send changes → **Approve storyboard → first cut**.
4. OK the spend when the yellow bar asks.
5. **Review** tab: watch, press `N` to note, **Send notes to Claude**. Repeat until it's right.
   `Space` plays and pauses. Arrow keys step a frame (hold Shift for a second).
6. **Approve** the version, tick variants, or **Send for sign-off**.

### Try it free first

`/edit-room demo` builds a sample ad from placeholder footage (colour cards and a tone). Click
through every screen, approve the pretend spend request, leave notes. Nothing is generated on
Revana and nothing is charged. Delete the demo ad's folder in `~/EditRoom/ads` when you're done.

### On your phone

Ask Claude for the phone link (`er phone`). Same Wi-Fi: start the board with
`EDIT_ROOM_BIND=0.0.0.0`. Anywhere: `cloudflared tunnel --url http://localhost:4747`. The
link carries an access key once, then your phone stays signed in for 30 days.

## Learning, per process

Rules are filed under the step they belong to: brief, look & cast, voices, sets & continuity,
storyboard, clips, assembly, captions & text, music & sound, hooks & variants, end card, QA,
delivery. Claude reads only the steps a job touches.

1. **Learned.** When one of your notes is a pattern, not a one-off, Claude saves it to your
   own rules for that step (`~/EditRoom/rules/<step>.md`).
2. **Checks (your call).** Claude may suggest turning a rule into a check. Only you can flip
   it on the Rules page. A check must pass before Claude posts any version.
3. **Shared.** **Copy new rules** on the Rules page, paste them to Tatsuki in Slack. He adds
   the good ones to `learnings/<step>/submitted/<you>.md` in this repo. No GitHub needed.
4. **Imported.** Other editors' rules show under each step as "From the team". Tick the ones
   you want; nobody gets a rule they didn't choose.
5. **House.** Rules that prove themselves move into `learnings/<step>/house.md` and reach
   everyone with the next plugin update (`/plugin marketplace update edit-room`).

## Layout

```
.claude-plugin/              plugin + marketplace manifests
commands/edit-room.md        the /edit-room command
skills/edit-room/            how Claude works the queue; production procedure on Revana
learnings/<step>/house.md    house rules, one file per step
learnings/<step>/submitted/  rules editors shared
room/server.mjs              the board server (no dependencies)
room/public/index.html       the board
room/bin/er.mjs              the CLI Claude uses
room/tools/assemble.py       sample-exact assembly with per-segment sync measurement
room/tools/render.py         layered render: a caption or music note rebuilds only that layer
room/tools/qa.py             clip speech check and the delivered-file QA gauntlet
```

Settings: `EDIT_ROOM_HOME` (default `~/EditRoom`), `EDIT_ROOM_PORT` (default 4747),
`EDIT_ROOM_BIND` (default 127.0.0.1).
