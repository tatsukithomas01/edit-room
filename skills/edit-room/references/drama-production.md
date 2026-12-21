# Producing a drama ad: locks, frames, clips, cut

How the pictures and clips get made. The rules (what good looks like) live in the plugin's
`learnings/<process>/house.md` plus the editor's own rules; read them with `er rules <process>`.
This file is the procedure.

## Stack: everything on Revana

One key, one balance, through the Revana connector (MCP). No API keys in files.

- **Which model:** nothing is fixed, because models change every few weeks. Each session,
  call `list_models` for video and for image, and save a short list for the board's pickers:
  `er models models.json` with `[{ "id", "name", "kind": "video"|"image", "price": "$0.04/image" }]`
  (the ones worth offering, not all 70). Per ad, `ad.models.video` / `ad.models.stills` is the
  editor's pick; blank means you choose and say why in the quote.
- **Choosing, when it's left to you.** Stills: you need a model that takes several reference
  images (that's what holds faces and sets), one that renders legible text for inserts, and
  a background remover for product cut-outs. Video: native dialogue audio, enough reference
  images for the cast and set, clip length that fits the shot, and price. Where a model has a
  cheap draft mode, draft first and render only the keeper at full resolution.
- **When an editor asks "what should I use for this?"** in chat, check `list_models` then
  and answer from the live list and prices, with one recommendation and why. Don't answer
  from memory.
- **Flow for anything paid:** `get_quote` → check against what the editor approved →
  `generate_video` (images too, with an image model id) with a fresh `idempotency_key`
  (reuse it on a retry, never make a second one). Many at once: `quote_video_batch` then
  `generate_video_batch`, and wait with `get_videos`. Download with `get_video_link` into the
  ad folder (`frames/`, `clips/`). Reference images are passed as https links: upload local
  files with `upload_file` (links last 14 days, so re-upload for a later job).
- **Edit:** ffmpeg plus `room/tools/assemble.py` (sync) and `room/tools/qa.py` (checks).
  **Transcripts:** faster-whisper with word timestamps (`pip install faster-whisper`).

### Spending
- Stills: spend up to the ad's `budget.stills` (set on the board, default $3) without
  asking. Record every spend with `er spend <adId> --usd <n> --what "<what>"`.
- Video, and stills past that budget: quote first, then
  `er quote <adId> <jobId> --usd <n> --what "21 clips on <model>, 1080p (picked for native dialogue)"`, and stop work
  on that job. The editor approves or declines on the board (phone included); the job comes
  back with `payload.spend.approvedUsd` or `payload.spend.declined`. Stay within the approved
  amount; if re-rolls would push past it, quote again.
- If `get_balance` is too low for an approved job, fail it: "Revana balance is $X, this needs
  $Y. Top up, then Retry." Never buy credits.

## 1. Locks (job `locks`)

Nothing is drawn for the storyboard until these are approved.

1. **Look.** If the brief points at a reference ad, pull frames from it (yt-dlp + ffmpeg)
   and describe its photographic look in one paragraph. Render 2 or 3 test stills in it.
2. **Characters.** Per character: two portrait options from text (the editor picks on the
   board), then a character sheet from the chosen portrait in one pass, plus the Character
   Bible paragraph and the voice sentence.
3. **Sets.** Per location: the empty master plate, then angle plates A/B/C/D made from the
   master plus cast and product sheets, all sharing one SET paragraph.
4. **Product.** Real product image (cut out if needed) and the one-sentence size line.

Post them with `er locks <adId> locks.json`:

```json
[
  { "id": "look", "kind": "look", "name": "Look", "text": "Shot on 35mm film, early-2000s...",
    "image": "frames/look-1.png", "alternatives": ["frames/look-2.png"] },
  { "id": "char-maya", "kind": "character", "name": "Maya",
    "text": "Maya, 34, olive skin, shoulder-length dark hair, tired eyes; grey hoodie, gold studs.",
    "voice": "A warm, slightly husky woman in her thirties, Australian accent, speaks softly and quickly when upset.",
    "image": "frames/maya-sheet.png", "alternatives": ["frames/maya-b.png"] },
  { "id": "set-kitchen", "kind": "set", "name": "Kitchen",
    "text": "SET: small rental kitchen at night. Sink under the window on the back wall...",
    "image": "frames/kitchen-master.png",
    "angles": [{ "path": "frames/kitchen-A.png", "label": "A: Maya single" }] },
  { "id": "product", "kind": "product", "name": "Product",
    "text": "A 30ml amber dropper bottle, as tall as a phone is wide, white label 'Ziella'.",
    "image": "frames/product.png" }
]
```

`reroll_locks`: re-render each listed lock applying its comments, then
`er lock <adId> <lockId> --image frames/new.png [--text ...] [--voice ...]`. The editor may
have edited a lock's text or voice on the board; those edits are the truth.

## 2. Storyboard (job `storyboard`)

One key frame per shot, 9:16, rendered from the locks: the set's angle plate plus the
character sheets as references, the look paragraph and Character Bible lines in the prompt.
Where a composition is uncertain, render 2 or 3 and pass the extras as `alternatives`.

## 3. Clips and first cut (job `build_cut`)

1. Write every clip prompt in the block grammar (`er rules clips`). The approved frame is the
   first-frame reference. Paste the look paragraph, Character Bible lines, voice sentences and
   the SET paragraph word for word.
2. Quote the whole batch (drafts or finals, say which), `er quote`, stop. On approval: the
   opener first, check it, then the rest as one batch.
3. Speech check every clip with `qa.py clip`. Re-roll at most twice; two-strike law after that.
4. Render in layers with `render.py` (recipe = edl + captions + overlays + music + SFX).
5. `qa.py final`, watch it, then `er version ... --qa`.

Inserts (texts, emails, packaging) are separate stills rendered legibly (pick a model that's good at text) and
cut in with a slow push-in.

## Later

VidLab may replace Revana for some generation. If an editor has it connected and Tatsuki
says to use it, the same flow applies: quote, approval on the board, then generate.
