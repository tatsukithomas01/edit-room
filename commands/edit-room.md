---
description: Open the Edit Room board and start working its queue
argument-hint: "[demo|stop]"
---

Load the `edit-room` skill and follow its "Starting a session" section exactly:
start the board server if it is not already running, give the editor the
http://localhost:4747 link, then listen for jobs and work them one by one
until the editor tells you to stop.

If the argument is `demo`, start the board, run `bash "${CLAUDE_PLUGIN_ROOT}/room/tools/demo.sh"`, and give the
editor the link it prints. It builds a sample ad from placeholder footage so they can click through
every screen for free. Then listen for jobs as normal. When a job on the demo ad arrives, do it with
ffmpeg placeholders only: never call Revana or spend anything for an ad whose title starts with "Demo ad".

If the argument is `stop`, stop listening and stop the server you started. Leave the workspace files alone.

$ARGUMENTS
