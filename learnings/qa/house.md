# QA: house rules

- Never post a version you haven't watched yourself.
- Run `room/tools/qa.py final <render> --script <script.txt> --captions <subs.ass> --edl <edl.json> --hard-words <hard-words.txt>` on every version and attach it with `er version ... --qa <render>.qa.json`. A failing report is fixed and re-rendered before posting, unless the failure is explained in the version summary.
- The gauntlet: no dead air at the start, no black stretch and no black last frame, audio and picture lengths within 45 ms, -14 LUFS and true peak -1, the script's words all heard, every caption matching the words under it and never shown before they're said, captions one line in one style at one height. It also lists stretches where nobody speaks and footage used twice within a minute: fix or explain each.
- Also pull a frame at every cut and every text moment, and look at them. Check every caption sits in the safe zone.
- Check every note on the previous version was applied, and reply to each one on the board.
- Run every rule the editor marked `[check]` (`er checks`) and say in the version summary that they pass.
- Watch it once on mute. The story should still read.
