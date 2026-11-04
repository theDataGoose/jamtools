# Mandolin Tools

A small, expandable toolkit for mandolin practice. No build step, no
dependencies - plain HTML/CSS/JS, runs entirely offline.

## Running it

Browsers block ES module imports over `file://`, so serve it locally:

```bash
cd mandolin-tools
python3 -m http.server 8420
```

Then open http://localhost:8420 in a browser.

## Layout

- `js/core/` - shared music-theory model (pitch/note utilities, key
  signatures, the mandolin fretboard map) and the hand-rolled SVG staff/tab
  renderer. Any future tool imports from here.
- `tools/<tool-name>/` - one self-contained folder per tool (its own HTML,
  CSS, JS). The current tool is `note-flashcards`.
- `index.html` - landing page listing all tools.

## Note ID Flashcards (v1)

Shows a random note on the treble staff. After the configured delay (or a
click/Space press), the card flips to reveal the mandolin tab position
(string + fret) and the note name.

**Settings:** key (chromatic or any of the 12 major keys - restricts notes
to that key's diatonic scale, spelled correctly) and flip timing (1s / 3s /
6s / click). Settings persist in `localStorage`.

**Scope of v1:** notes are drawn only from the open/first position (frets
0-5 on each of the 4 courses, G3-A5). At that range every pitch maps to
exactly one string/fret, so there's no fingering ambiguity to resolve.
Extending into higher positions (where a pitch has multiple valid
fingerings) is a natural next step but needs a policy for which position to
show - not built yet.

## Chord Book

Type any chord (`G`, `Am7`, `Bbmaj7`, `F#m7b5`, `Edim7`, `D/F#`) or tap a
root + chord type to see playable voicings for mandolin or guitar, spread
up the neck from open position. Click a diagram to hear it strummed.

Voicings are generated from the fretboard (`js/core/chords.js`), not typed
in by hand, so every root and chord type works on both instruments. Use
**+ Save** to collect voicings into named chord sets (stored in
`localStorage`, see `js/core/chordsets.js`), then open *My chord sets* to
reorder, play through, or jump back to a chord's other voicings.

## Adding a new tool

1. Create `tools/<name>/` with its own `index.html`/`css`/`js`.
2. Import whatever you need from `js/core/`.
3. Add a tile to the grid in `index.html`.
