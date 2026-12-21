# Learnings, by process

Every rule belongs to one step of making an ad. Claude reads only the steps a job touches,
so a captions job never wades through music rules.

```
learnings/<process>/house.md              Tatsuki's settled rules. Every editor gets these.
learnings/<process>/submitted/<editor>.md  Rules an editor shared from their own Edit Room.
```

How a rule travels:

1. **Learned.** An editor's note turns out to be a pattern, not a one-off. Claude saves it to
   that editor's `~/EditRoom/rules/<process>.md`. It applies to their ads from then on.
2. **Shared.** The editor clicks "Copy new rules" on the Rules page and pastes them to
   Tatsuki in Slack. He adds the ones worth sharing to `submitted/<editor>.md` here. Editors
   need no GitHub access.
3. **Imported (optional).** After the next plugin update, other editors see them on their Rules page under
   "From the team" and tick the ones they want. Nobody gets a rule they didn't choose.
4. **House.** When a rule has proven itself across editors, Tatsuki moves it into `house.md`
   and it ships to everyone with the next plugin update.

A rule tagged `[check]` is a gate, not advice: Claude must pass it before posting any version.
Rules only become checks when the editor flips them on the Rules page.

Rule format, one line each, imperative, specific enough to apply without context:

```
- [2026-12-19] [ziella-3am] Captions max 23 characters per line (because: note at 0:12, captions too long)
```

Processes: brief, cast-look, voices, continuity, storyboard, clips, assembly, captions-text,
music-sound, hooks-variants, end-card, qa, delivery.
