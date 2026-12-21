#!/usr/bin/env bash
# Demo ad: fills the board with a sample ad made of placeholder footage, so an editor can
# click through every screen before running a real one. No Revana, no spend.
#   bash room/tools/demo.sh        (the board must be running; /edit-room demo does both)
set -eu
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ER="node $ROOT/room/bin/er.mjs"
PORT="${EDIT_ROOM_PORT:-4747}"; B="http://localhost:$PORT"
HOME_DIR="${EDIT_ROOM_HOME:-$HOME/EditRoom}"
post(){ curl -sf -X POST -H 'content-type: application/json' "$B$1" -d "$2"; }
field(){ python3 -c "import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1"; }
claim(){ $ER next | field "d['job']['id']"; }

ID=$(post /api/ads '{"title":"Demo ad (safe to delete)","client":"Demo","brief":"MAYA: You did not ask.\nDAN: I thought you knew.\n\nThis is a demo. The pictures are colour cards and the sound is a tone. Click around: nothing here costs anything."}' | field "d['ad']['id']")
A="$HOME_DIR/ads/$ID"; act(){ post "/api/ads/$ID/action" "$1" >/dev/null; }
card(){ ffmpeg -v error -y -f lavfi -i "color=c=$1:s=$3" -frames:v 1 "$A/frames/$2"; }
clip(){ ffmpeg -v error -y -f lavfi -i "testsrc2=s=540x960:r=24:d=$2" -f lavfi -i "sine=f=$3:d=$2" -shortest -c:v libx264 -preset veryfast -c:a aac "$A/clips/$1"; }

# locks
J=$(claim)
card 0x8a6f5a look.png 800x1000; card 0x5a6f8a maya.png 800x1000; card 0x6f8a5a maya-b.png 800x1000
card 0x7a5a8a dan.png 800x1000; card 0x3a3a44 kitchen.png 800x1000; card 0x44403a kitchen-a.png 800x800; card 0xb8860b product.png 800x1000
cat > "$A/locks.json" <<'J'
[{"id":"look","kind":"look","name":"Look","text":"Late-90s TV drama: soft diffusion on highlights, lifted milky blacks, warm golden cast, gentle grain, long lens.","image":"frames/look.png"},
 {"id":"char-maya","kind":"character","name":"Maya","text":"Maya, 34, shoulder-length dark hair, tired eyes; grey hoodie, gold studs.","voice":"A warm, slightly husky woman in her thirties, speaks softly, faster when upset.","image":"frames/maya.png","alternatives":["frames/maya-b.png"]},
 {"id":"char-dan","kind":"character","name":"Dan","text":"Dan, 38, short brown hair, stubble; navy work shirt.","voice":"A low, even man in his late thirties, unhurried, a little flat.","image":"frames/dan.png"},
 {"id":"set-kitchen","kind":"set","name":"Kitchen","text":"SET: small rental kitchen at night. Sink under the window on the back wall, table in the middle, Maya on the window side.","image":"frames/kitchen.png","angles":[{"path":"frames/kitchen-a.png","label":"A: Maya single"}]},
 {"id":"product","kind":"product","name":"Product","text":"A walnut keepsake box, as wide as a paperback, engraved lid.","image":"frames/product.png"}]
J
$ER locks "$ID" "$A/locks.json" >/dev/null; $ER spend "$ID" --usd 0 --what "demo stills (free)" >/dev/null; $ER done "$J" --message "Demo locks" >/dev/null
act '{"action":"approveAllLocks"}'; act '{"action":"approveLocks"}'

# storyboard
J=$(claim)
card 0x5a6f8a s01.png 540x960; card 0x7a5a8a s02.png 540x960; card 0x8a6f5a s02-alt.png 540x960; card 0xb8860b s03.png 540x960
cat > "$A/scenes.json" <<'J'
[{"title":"Kitchen, 3 AM","beat":"She has already decided. He doesn't see it.","dialogue":"MAYA: You did not ask.\nDAN: I thought you knew.","location":"Kitchen",
  "frames":[{"id":"S01","path":"frames/s01.png","shot":"MCU Maya at the sink, back to him, still","seconds":4},
            {"id":"S02","path":"frames/s02.png","shot":"Dan in the doorway, half in shadow","seconds":4,"alternatives":[{"path":"frames/s02-alt.png","shot":"Wide, both in frame"}]}]},
 {"title":"The box","beat":"He finally says it with something she can hold.","dialogue":"","location":"Kitchen",
  "frames":[{"id":"S03","path":"frames/s03.png","shot":"Insert: the walnut box on the table, slow push-in","seconds":3}]}]
J
$ER storyboard "$ID" "$A/scenes.json" >/dev/null; $ER done "$J" --message "Demo storyboard" >/dev/null
act '{"action":"approveAllFrames"}'; act '{"action":"approveStoryboard"}'

# first cut (placeholder clips, real assembly + QA)
J=$(claim)
clip s01.mp4 4 220; clip s02.mp4 4 330
echo '{"segments":[{"src":"clips/s01.mp4","in":0,"out":4},{"src":"clips/s02.mp4","in":0,"out":4},{"src":"frames/s03.png","in":0,"out":3}]}' > "$A/edl-v1.json"
printf '1\n00:00:00,400 --> 00:00:02,000\nYou did not ask.\n\n2\n00:00:04,400 --> 00:00:06,200\nI thought you knew.\n' > "$A/captions-v1.srt"
echo '{"out":"renders/v1.mp4","edl":"edl-v1.json","captions":"captions-v1.srt"}' > "$A/recipe-v1.json"
python3 "$ROOT/room/tools/render.py" "$A/recipe-v1.json" >/dev/null
python3 "$ROOT/room/tools/qa.py" final "$A/renders/v1.mp4" >/dev/null || true
$ER version "$ID" --file renders/v1.mp4 --kind cut --qa renders/v1.qa.json --summary "Demo first cut: 3 shots, captions burned in. Placeholder footage." >/dev/null
$ER done "$J" --message "Demo cut" >/dev/null
act '{"action":"addNote","v":1,"t":1.2,"kind":"captions","text":"Demo note: try sending this to Claude, or delete it"}'

# a spend request to try approving, parked on a harmless job
act '{"action":"variants","v":1,"types":["hook_swap"],"detail":"Demo request"}'
J=$(claim); $ER quote "$ID" "$J" --usd 0 --what "DEMO ONLY: nothing is charged. Tap Approve or Decline to see how spend approval works" >/dev/null

echo "Demo ad ready: $B/#/ad/$ID"
