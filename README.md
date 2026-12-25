# Jam Tools

Practice traditional tunes on mandolin or guitar. The app uses plain
HTML, CSS and JavaScript with a bundled copy of abcjs. There is no build step.

## Running it

On a Mac, double-click **Start Jam Tools.command** in the project folder.
Keep its Terminal window open while you practice. The launcher uses Python 3
and opens [Jam Tools](http://localhost:8420/) on this Mac.

Opening an HTML file directly in Finder will take you to the same tool
if the local server is running. Otherwise you'll see launcher instructions.
Browsers block JavaScript module imports when loading files directly.

To start the same server from a terminal, run these commands.

```bash
cd mandolin-tools
python3 serve.py 8420 --bind 127.0.0.1
```

Then open http://localhost:8420 in a browser on the same computer.

New searches, uncached tunes and random ear training snippets need a
connection to The Session. The browser stores preferences, saved lists and
cached tunes locally. They do not sync between devices. Clearing site data
removes them.

## Practice a tune

1. Open **Tune Importer** and choose a search result, or open a tune from
   **Set Lists**. Use **Options** to change the setting, instrument or
   notation, or to add the current setting to a list.
2. Tap **A** or **B** to loop a part. For a shorter phrase, tap **Select
   bars**, then the first and last measures in either order. Tap the same
   measure twice for a one-bar loop. A pickup is numbered 0.
3. Set the tempo and tap **Play**. The + and − buttons change the tempo by
   5 BPM. **Count-in** gives one bar before starting from the beginning
   of the selection. **Loop** repeats the selection without another count-in.
4. Tap a bar to cue it. Tapping outside a selection returns to the full tune.
   Scroll to read ahead, then tap **Follow music** to follow playback again.

The app looks for ABC part labels first, then repeat signs. A question mark
means the app suggested a split from an internal double bar or groups of
eight full measures. With no clear split, use **Select bars**. To correct
part names or boundaries, open **Options → Adjust detected parts**.
Each setting remembers the last tempo, selection, loop switch, part edits
and one custom range.

Full tunes and detected parts follow simple repeats and first and second
endings. A custom range plays the written measures in order once per loop.
The importer follows the first voice and takes the highest note of each
chord. Ornaments, nested repeats and more complex endings may need a
manual selection or a different setting.

## Tests

Run the regression suite from the project root with a recent Node.js
version (tested with Node 26). It uses the bundled parser and sample tunes.

```bash
node --test tests/*.test.mjs
```

## Layout

- `js/core/` - shared music-theory model (pitch/note utilities, key
  signatures, the mandolin fretboard map) and the hand-rolled SVG staff/tab
  renderer. Any future tool imports from here.
- `tools/<tool-name>/` - one folder per tool with its own HTML, CSS and JS.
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
