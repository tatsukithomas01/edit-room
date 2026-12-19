# Clips: house rules

- Generate on Revana. Video: Seedance 2.5 by default (try a 480p draft first, then render the keeper at 1080p from the draft id); Muse Video 2 as the alternative. Always get_quote first; anything over the ad's approved budget goes to the editor with `er quote` before it is made.
- Fire one short test clip first (the opener), check the look and faces, then batch the rest with quote_video_batch and generate_video_batch. Never one by one.
- Prompts are written in fixed blocks, in this order: Generation Goal, Reference Asset Roles, Unused Assets, Characters, Props, Scenes, Spatial Anchors, Event Script (timed), Emotion, Sound, Maintain Consistency. Merge blocks on a simple take; never drop asset roles, prop ownership or end states.
- Every reference image has exactly one stated role ("@Image2 is used for Rosa's face, skin and hair; do not use its background or clothing"). List every attached image that is not used. Five references or fewer.
- The video model is a state model, not a shot list. Every timed segment ends with "At the end, ..." stating what is true: where every prop is and whose hand it is in.
- Every prop has an owner (a hand or a surface) at the end of every segment. Unowned props float.
- Write end states, not bans. "At the end, the phone is only in Dean's right hand" binds; "the phone never floats" does not.
- One speaker per segment: "<A> says in English: {line}. <B> listens with his mouth naturally closed."
- Hands: describe contact, not gestures. Expand camera jargon into what you would see ("she stays sharp; the kitchen behind her falls into soft blur").
- Resolution, aspect ratio, duration and audio are API settings. Never put them in the prompt, and no generic negative-prompt packs.
- Attach the product reference only to clips where the product is on screen.
- Speech check every clip: `qa.py clip <clip> --line "<the line>"`. Under 70% match = regenerate. At most 2 re-rolls per clip, because clips cost money.
- Two-strike law: if the same word slurs twice, stop re-rolling and rewrite the line ("on the dot" becomes "like clockwork"), then tell the editor on the board.
- Whisper invents lines on quiet clips with no dialogue ("see you in the next video"). Check loudness and mute those clips in the edit instead of regenerating.
