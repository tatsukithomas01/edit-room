# Voices: house rules

- One voice sentence per character (age, warmth, pitch, accent, tone), approved with the cast lock. It is pasted identically into every clip that character speaks in. Changing one word changes the voice.
- Video models voice dialogue natively, which gives perfect lip sync. Consistency comes from the voice sentence never changing, and the same audio reference slot per character if one is used.
- Every clip prompt says the language ("says in English") so lines don't come back in another language.
- Hard words are listed before any clip is made. At the brief, write every drug name, brand name, set of initials and odd surname into the client's `hard-words.txt` (`er client <adId>` shows where), one per line with how it is said: `Lipitor = LIP-ih-tor`. In a clip prompt the spoken line uses the phonetic spelling; the script and captions keep the real one.
- Every clip with a hard word in its line is checked with `qa clip ... --hard-words <that file>`. A miss is a re-roll, never a pass because the rest of the line was fine. Numbers are written out the way they are said ("one ninety-six pounds").
