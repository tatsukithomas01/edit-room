#!/usr/bin/env bash
# Smoke test: runs the whole board flow in a throwaway workspace, playing both the
# editor (HTTP) and Claude (er). Needs node, ffmpeg, python3 + numpy. No Revana, no spend.
#   bash room/test/smoke.sh
set -u
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export EDIT_ROOM_HOME="$(mktemp -d)" EDIT_ROOM_PORT=4791
B="http://localhost:$EDIT_ROOM_PORT"; ER="node $ROOT/room/bin/er.mjs"; A="$EDIT_ROOM_HOME/ads/test-ad"
node "$ROOT/room/server.mjs" >"$EDIT_ROOM_HOME/server.log" 2>&1 & SRV=$!
trap 'kill $SRV 2>/dev/null; rm -rf "$EDIT_ROOM_HOME"' EXIT
sleep 1
pass=0; fail=0
ok(){ if [ "$2" = "$3" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL $1: got '$2', want '$3'"; fi; }
post(){ curl -s -X POST -H 'content-type: application/json' "$B$1" -d "$2"; }
act(){ post /api/ads/test-ad/action "$1"; }
get(){ python3 -c "import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1]))" "$1" 2>/dev/null; }
working(){ grep -l '"working"' "$EDIT_ROOM_HOME"/queue/*.json | head -1 | xargs basename | sed 's/.json//'; }
still(){ ffmpeg -v error -y -f lavfi -i "color=c=$1:s=540x960" -frames:v 1 "$A/frames/$2"; }

ok "create" "$(post /api/ads '{"title":"Test ad","brief":"A: hello there"}' | get "d['ad']['stage']")" locks
# security
ok "other site blocked" "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -H 'origin: https://evil.example' $B/api/ads/test-ad/action -d '{"action":"reopen"}')" 403
ok "form post blocked" "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: text/plain' $B/api/ads/test-ad/action -d '{"action":"reopen"}')" 403
ok "foreign host needs key" "$(curl -s -o /dev/null -w '%{http_code}' -H 'host: evil.example' $B/api/state)" 401
ok "tunnel needs key" "$(curl -s -o /dev/null -w '%{http_code}' -H 'cf-connecting-ip: 1.2.3.4' $B/api/state)" 401
ok "tunnel with key" "$(curl -s -o /dev/null -w '%{http_code}' -H 'host: x.trycloudflare.com' -H "cookie: er_key=$(cat $EDIT_ROOM_HOME/.access-key)" $B/api/state)" 200
ok "media traversal" "$(curl -s -o /dev/null -w '%{http_code}' --path-as-is "$B/media/test-ad/..%2f..%2f.access-key")" 403
# locks
ok "locks job" "$($ER next | get "d['job']['type']")" locks; J=$(working)
still red look.png; still blue maya.png
echo '[{"id":"look","kind":"look","name":"Look","text":"35mm","image":"frames/look.png"},{"id":"maya","kind":"character","name":"Maya","text":"Maya, 34","voice":"warm","image":"frames/maya.png"}]' > "$EDIT_ROOM_HOME/locks.json"
$ER locks test-ad "$EDIT_ROOM_HOME/locks.json" >/dev/null; $ER done $J >/dev/null
ok "locks guard" "$(act '{"action":"approveLocks"}' | get "'error' in d")" True
act '{"action":"approveAllLocks"}' >/dev/null
ok "approve locks" "$(act '{"action":"approveLocks"}' | get "d['job']['type']")" storyboard
# storyboard
$ER next >/dev/null; J=$(working); still green s01.png
echo '[{"title":"One","frames":[{"id":"S01","path":"frames/s01.png","shot":"MCU","seconds":4}]}]' > "$EDIT_ROOM_HOME/scenes.json"
$ER storyboard test-ad "$EDIT_ROOM_HOME/scenes.json" >/dev/null; $ER done $J >/dev/null
ok "frame guard" "$(act '{"action":"approveStoryboard"}' | get "'error' in d")" True
act '{"action":"approveAllFrames"}' >/dev/null
ok "approve storyboard" "$(act '{"action":"approveStoryboard"}' | get "d['job']['type']")" build_cut
# spend approval
$ER next >/dev/null; J=$(working); $ER quote test-ad $J --usd 4.2 --what "1 clip" >/dev/null
$ER next --wait 0 >/dev/null; ok "waiting job not claimable" "$?" 3
ok "approve spend" "$(act '{"action":"approveQuote"}' | get "d['job']['payload']['spend']['approvedUsd']")" 4.2
ok "job returns" "$($ER next | get "d['job']['id']")" "$J"
# stuck job recovery
ok "requeue" "$(post /api/jobs/$J/requeue '{}' | get "d['job']['status']")" queued
$ER next >/dev/null
# assemble + qa + version
ffmpeg -v error -y -f lavfi -i testsrc2=s=540x960:r=30:d=5 -f lavfi -i "anoisesrc=d=5:c=pink:r=44100:a=0.3" -shortest -c:v libx264 -c:a aac "$A/clips/a.mp4"
echo '{"out":"renders/v1-picture.mov","segments":[{"src":"clips/a.mp4","in":0.5,"out":3.5},{"src":"frames/s01.png","in":0,"out":1}]}' > "$A/edl.json"
ok "assemble in sync" "$(python3 "$ROOT/room/tools/assemble.py" "$A/edl.json" | get "(d['status'], d['segments'][0]['drift_ms'])")" "('pass', 0.0)"
ffmpeg -v error -y -f lavfi -i "sine=f=220:d=10" "$A/audio/m.wav"
printf '1\n00:00:00,500 --> 00:00:02,000\nHello there\n' > "$A/caps.srt"
echo '{"out":"renders/v1.mp4","edl":"edl.json","captions":"caps.srt","music":{"src":"audio/m.wav","gain_db":-20}}' > "$A/recipe.json"
ok "layered render" "$(python3 "$ROOT/room/tools/render.py" "$A/recipe.json" | get "d['status']")" pass
printf '1\n00:00:00,500 --> 00:00:02,000\nHello THERE\n' > "$A/caps.srt"
ok "caption note keeps picture and mix" "$(python3 "$ROOT/room/tools/render.py" "$A/recipe.json" | get "(d['layers']['picture'], d['layers']['mix'], d['layers']['video'][:7])")" "('reused', 'reused', 'rebuilt')"
sed -i.bak 's/-20/-26/' "$A/recipe.json"
ok "music note keeps picture and captions" "$(python3 "$ROOT/room/tools/render.py" "$A/recipe.json" | get "(d['layers']['picture'], d['layers']['video'], d['layers']['mix'][:7])")" "('reused', 'reused', 'rebuilt')"
python3 "$ROOT/room/tools/qa.py" final "$A/renders/v1.mp4" >/dev/null; ok "qa passes clean file" "$?" 0
ffmpeg -v error -y -i "$A/renders/v1.mp4" -af "adelay=1500|1500" -c:v copy -c:a aac "$A/renders/bad.mp4"
python3 "$ROOT/room/tools/qa.py" final "$A/renders/bad.mp4" >/dev/null; ok "qa fails dead air" "$?" 1
ok "version" "$($ER version test-ad --file renders/v1.mp4 --qa renders/v1.qa.json --summary cut | get "d['v']")" 1; $ER done $J >/dev/null
# notes -> revise -> reply, unanswered notes reopen
act '{"action":"addNote","v":1,"t":1,"kind":"cut","text":"one"}' >/dev/null; act '{"action":"addNote","v":1,"t":2,"kind":"cut","text":"two"}' >/dev/null
act '{"action":"sendNotes","v":1}' >/dev/null; $ER next >/dev/null; J=$(working)
N=$(python3 -c "import json; print(json.load(open('$A/ad.json'))['versions'][0]['notes'][0]['id'])")
$ER reply test-ad 1 $N "done" >/dev/null; $ER done $J >/dev/null 2>&1
ok "unanswered note reopens" "$(python3 -c "import json; print([n['status'] for n in json.load(open('$A/ad.json'))['versions'][0]['notes']])")" "['done', 'open']"
# rules
$ER learn "Captions max 23 characters" --process captions-text --ad test-ad --check >/dev/null
$ER learn "x" --process nope >/dev/null 2>&1; ok "bad process refused" "$?" 1
ok "proposed check is not a check" "$($ER checks)" "(no checks)"
L=$(grep -h 'check?' "$EDIT_ROOM_HOME/rules/captions-text.md")
post /api/rules/captions-text/check "$(python3 -c "import json,sys; print(json.dumps({'line':sys.argv[1],'to':'check'}))" "$L")" >/dev/null
ok "editor makes it a check" "$($ER checks | grep -c '\[check\]')" 1
ok "one rule to share" "$(curl -s $B/api/rules | get "d['unshared']")" 1
ok "copied rules count as shared" "$(post /api/rules/shared '{}' | get "d['unshared']")" 0
ok "model pick saved" "$(act '{"action":"setModels","video":"some-model"}' | get "d['ad']['models']['video']")" some-model
# sign-off only
ok "no pull before sign-off" "$(act '{"action":"pullComments","v":1}' | get "'error' in d")" True
act '{"action":"sendForSignoff","v":1,"who":"Client"}' >/dev/null; $ER next >/dev/null; J=$(working)
$ER frameio test-ad 1 https://f.io/x >/dev/null; $ER done $J >/dev/null
$ER note test-ad 1 "c" --t 1 --ref r1 >/dev/null; ok "duplicate comment skipped" "$($ER note test-ad 1 "c" --t 1 --ref r1)" "skipped (already there)"
act '{"action":"approveVersion","v":1}' >/dev/null
ok "gold example saved" "$(grep -c 'test-ad v1' "$EDIT_ROOM_HOME/rules/gold.md")" 1
ok "learn doesn't hold the card" "$(curl -s $B/api/state | get "d['ads'][0]['column']")" approved
# two writers at once: nothing lost
pids=""; for i in $(seq 1 12); do $ER log test-ad "c$i" >/dev/null & pids="$pids $!"; act "{\"action\":\"addNote\",\"v\":1,\"t\":$i,\"kind\":\"cut\",\"text\":\"n$i\"}" >/dev/null & pids="$pids $!"; done; wait $pids
ok "no lost updates" "$(python3 -c "import json; a=json.load(open('$A/ad.json')); print(sum(l['text'].startswith('c') and l['who']=='claude' for l in a['log']), sum(n['text'].startswith('n') for n in a['versions'][0]['notes']))")" "12 12"

echo "$pass passed, $fail failed"; [ "$fail" = 0 ]
