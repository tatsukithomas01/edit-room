# What's worth taking: source breakdown (19 Dec 2026)

Applied in v0.2: top picks 1 to 5 (prompt grammar, locks gate, sample-exact assembly, notes to checks as opt-in, speech QC) plus the delivered-file checks from 6. The rest is still a menu.

Sources:
1. **phantom-studio** (github.com/peppygalaxy6000/phantom-studio), sent to editors in #video-editor-gc on 8 Dec. MIT.
2. **vibe-editing** (github.com/maddexritter-rgb/vibe-editing), the Acquisition.com kit sent to Kento on 18 Nov. MIT.
3. **Camilo (Epic Ads Lab)**: only `002-skeleton-ads.md` plus the BEST ADS swipe folder are in your Drive. No other skills from his school have been saved, and his agentic editing system isn't released yet.
4. **Slack**: #video-editor-gc, including the `/cinematic-drama-storyboard` walkthrough (27 Nov), Adi's Ziella/Vigor breakdown (12 Dec), and the editors' check-ins.
5. **Editor resources, START HERE** doc (18 Dec).
6. **Revana drama-ad skill** (revana.si/skills/drama-ad). Not read: this session's network can't reach revana.si.

---

## Top picks, mapped to the process they'd live under

| # | Pick | From | Process |
|---|---|---|---|
| 1 | **Drama prompt grammar.** Fixed blocks (Goal, Reference roles, Unused assets, Characters, Props, Spatial anchors, timed Event script, Emotion, Sound, Maintain consistency). "State model, not shot list": every prop has an owner hand at the end, anchor people to objects not screen-left, write end states not bans, one speaker per shot with listeners' mouths closed, 5 or fewer refs, API settings never in the prompt. | phantom drama-skit `references/prompt-grammar.md` | Clips |
| 2 | **Locked sets and one voice sentence per character as a gate before any video.** One master plate per room plus A/B/C/D angles sharing one SET paragraph. Same idea as your storyboard skill's "voices locked before clips" and Camilo's Character Bible (pasted word for word, every image references the hero, not the previous image). | phantom, Camilo, your Slack walkthrough | Cast & look / Voices |
| 3 | **Frame-exact assembly.** Stream-copy concat drifts lip sync 0.2 to 0.3s over a long drama. Rebuild audio sample-exact and fail any segment more than 45ms out. A real bug, and dramas are long enough to hit it. | phantom drama-skit "Edit" | Assembly / QA |
| 4 | **Notes become gates, not warnings.** Approved cut becomes a gold example; a rejected cut's reason becomes a check that blocks delivery. A ledger per category tracks open / partial / baked and whether the fix is enforced automatically. Cleanest model I've seen for per-process learnings. | vibe-editing `qa_improvement_loop.md`, `qa_ledger_summary.py` | All (the learning system itself) |
| 5 | **Speech QC on every clip.** Whisper against the script line, flag under 70% match, auto re-roll capped at 2 because clips cost money. Plus the "two-strike law": a word slurs twice, rewrite the line instead of re-rolling again. | phantom `render.ts`, drama-skit | Clips / QA |
| 6 | **Delivered-file checks.** No dead air at the start, no black last frame, audio and video lengths match, captions re-transcribed against the final audio (catches captions gone stale after a recut, which the notes loop will cause constantly). | vibe-editing `reqc.py`, `caption_sync_gate.py` | QA |
| 7 | **Layered re-render.** Each version is a recipe (cuts, captions, music as separate files). A caption note only re-runs captions; a music swap only re-mixes. Makes notes and variants fast and cheap. | vibe-editing `render/engine.py` | Assembly |
| 8 | **Stable shot IDs** (S07 always means the same shot) and a storyboard snapshot on every change, so notes and re-rolls stay attached to the right shot across versions. | phantom `repo.ts`, Versions tab | Storyboard |
| 9 | **Hook variants as one body + hook overrides**, one final cut per hook. Matches how Adi briefs ("make 1 new hook, put it in front of the existing body"). | phantom Hooks tab, Slack 11 Dec | Hooks & variants |
| 10 | **v1 vs v2 visual diff and contact sheets** so Claude can prove a note changed only what it should. | vibe-editing `watch/` scripts | QA |

## Smaller rules worth adopting (pick per line)

- **Captions:** never show a word before it's spoken; 2 to 4 words per screen; two lines only past ~20 characters; compact numbers ($1.2M, 85%). (vibe-editing)
- **Safe zone at 1080x1920:** captions inside x 60 to 860, y 220 to 1500; nothing above y 200 or below y 1530. Tighter and more exact than ours. (vibe-editing)
- **Music:** bed 10 to 13 dB under the voice, fail if under 6 dB; start late if the beat drop is more than 1s in; never reuse a track within a batch. (vibe-editing)
- **Drama script:** authority gives urgency, never the answer; proof comes from other people noticing ("nobody says 'I feel better'"); brand named once; lines 2 to 8 words. (phantom drama-skit)
- **Visual execution** (Adi, 12 Dec): micro-emotions matched to each beat; a score that rises and falls with the stakes; cuts that land on whoever the line hits hardest, not wides. This is the bar from your two best performers.
- **Generated footage stays clean of text**; captions are added in the edit. Video prompts from an approved still describe motion and camera only, one move per clip. (Camilo)
- **Stage hand-offs:** each stage ends by telling the user exactly what to bring back to start the next. (Camilo; same shape as your storyboard skill)
- **Watch it once on mute;** the story should still read. (your storyboard walkthrough)

## Skip

- phantom-studio's app itself (Next.js, SQLite, KIE/fal adapters, Meta publish, competitors). Revana replaces the providers and the rest is scope creep. It also stores API keys in plain text and listens on the whole network by default.
- phantom's "Brain learn": it only learns from Meta numbers, not from review notes. Ours is new work.
- vibe-editing's podcast clipping, face-tracking reframe, Q&A SOPs, Monday integration, and its pile of dated "LOCKED" docs (the clutter to avoid).
- The 9 non-drama format skills in phantom (claymation, whiteboard etc.), unless a brief needs one.
- Camilo's skeleton-ads specifics. Take the patterns above, not the format.

## Gaps and conflicts to resolve

- **START HERE doc vs the Claude workflow.** It's a link index built around Premiere/CapCut, Artlist and Ideogram, with no Revana, Muse, Frame.io, naming, check-ins or QA. Editors are being taught two workflows. Worth deciding which one is "the" way and trimming the doc to match.
- **Muse 2.** You pushed it on 17 and 18 Dec; the doc and skills only know Seedance 2.5 and Kling 4.0. Clip rules should say which model for which shot.
- **File naming** is promised in the project folder template but written down nowhere I could find.
- **Revana drama-ad skill** unread (network). If you paste it or allow revana.si, I'll add it to this breakdown.
