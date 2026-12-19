---
description: Open the Edit Room board and start working its queue
argument-hint: "[stop]"
---

Load the `edit-room` skill and follow its "Starting a session" section exactly:
start the board server if it is not already running, give the editor the
http://localhost:4747 link, then listen for jobs and work them one by one
until the editor tells you to stop.

If the argument is `stop`, stop listening and stop the server you started. Leave the workspace files alone.

$ARGUMENTS
