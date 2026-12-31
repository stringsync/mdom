# Changelog

## 0.11.0 (2026-12-31)

### Added

- **Guitar Pro legacy encoding and voice compaction.** `GuitarProOptions.encoding` lets callers specify a `TextDecoder` label for Guitar Pro 3-5 binary strings instead of the default UTF-8/`windows-1252` fallback, and `GuitarProSerializer` now compacts active voices per measure into GPIF's four sticky voice slots so scores with more than four voice IDs across measures export cleanly unless a single measure exceeds four voices.

- **Guitar Pro support for tenuto, trills, ornaments, sustain pedal, multi-bar rests, and golpe.** Guitar Pro import and export now preserve tenuto articulations, baroque ornaments (turns and mordents), trills (including GP4/GP5 binary trills), sustain pedal automations, multi-bar rests via `PartConfiguration`, and beat-level golpe markings, while rejecting excluded markings (`Wah`, `ShowStringNumber`, `Rasgueado`, `DeadSlapped`) unless `{ unsupported: "omit" }` is passed.

- **Guitar Pro per-track volume and pan.** Guitar Pro import and export now preserve per-track mixer volume and pan across GP3–5 channel settings, GP6–8 `ChannelStrip` parameters, and MusicXML `<midi-instrument>` `<volume>` and `<pan>` elements.

### Fixed

- **Beamed runs stay whole across grace notes.** `groupBeamRuns`, `groupBeams`, `Measure.beams`, and `Measure.beamRuns()` now fold grace notes and main notes separately, so an unbeamed grace note or beamed grace group inside a main-note beam no longer breaks or absorbs the surrounding run.

- **Rhythm edits clean guitar and line spanners.** Removing, resizing, overwriting, or replacing notes and rests now unlinks orphaned `<hammer-on>`, `<pull-off>`, `<slide>`, `<glissando>`, and `<wavy-line>` markers, and single chord-member deletion also cleans slurs, tuplets, and guitar/line spanners on the removed note.

- **Keep spaces inside lyric elisions.** An `<elision>` containing a space or no-break space now reads back as that character and round-trips through serialization, while empty and line-break-indented elisions still read as empty.

- **Guitar Pro enharmonic spellings and multi-track PartConfiguration.** Guitar Pro import and export now preserve explicit enharmonic spellings (including double sharps and double flats) instead of re-spelling notes by key signature, and `PartConfiguration` / `LayoutConfiguration` match the split GPIF track count for parts with three or more staves.

- **Guitar Pro track transpositions and written key signatures.** Guitar Pro 6–8 track transpositions (`<Transpose>` and GP6 `<PartSounding>`) and GP3–5 guitar/bass octave transpositions now import into MusicXML `<transpose>` with written pitches and written `<key><fifths>`, and `GuitarProSerializer` converts written keys back to shared concert `<MasterBar><Key>` so mixed concert and transposing scores round-trip cleanly.

- **Guitar Pro vibrato and harmonic import fixes.** Tremolo-bar vibrato (`VibratoWTremBar`) now imports as vibrato wavy lines across GP3-GP8 while preserving GP3 wide vibrato, and explicit `NoHarmonic` or empty harmonic tags no longer fail import.

- **Guitar Pro 3-5 binary import fixes.** Drum tracks now import with a percussion clef and round-trip through `GuitarProSerializer`, multi-bar GP3/GP4 alternate endings stay continuous across repeat closes without misnumbering later endings, and padded, long, or zero-size binary strings stay synchronized.

- **Guitar Pro 6 drums, whammy properties, empty bar refs, and GS drum keys.** GP6 `.gpx` drum tracks and `WhammyBar*` beat properties now import without failing, `-1` bar slots in `MasterBar/Bars` import as full-measure rests, GP5 Roland GS drum keys (`27`, `28`, `32`) map cleanly, and GP6 ride bell maps to `Ride (bell)`.

- **Malformed GPX containers fail promptly.** The Guitar Pro 6 `.gpx` container reader now rejects backward, self-referencing, and duplicate sector pointers and stops scanning pointers at the entry sector boundary instead of looping indefinitely or reading past the sector.

- **Church-mode keys report their true tonic.** `Key.rootNote` now returns the tonic for all seven church modes (`ionian`, `dorian`, `phrygian`, `lydian`, `mixolydian`, `aeolian`, and `locrian`) across `-7..+7` fifths instead of falling back to the relative major tonic.

- **Single-staff parts with a lone numbered clef read as one staff.** When a part omits `<staves>`, declares no clef for staff 1, and carries no `<staff>` on its notes, a lone `<clef number="2">` (such as a single-hand piano export from Sibelius) is read as the clef and `<staff-details>` of its single staff without rewriting the XML.

- **Prototype-named input strings no longer match `Object.prototype` in mdom lookup tables.** Untrusted-key lookups across Guitar Pro import/export, MusicXML DOM (`Sound.swing`, `MElement.attributes`), MuseScore, ABC, and alphaTex now use `ReadonlyMap`, `Object.hasOwn`, or null-prototype objects so keys like `constructor`, `toString`, `valueOf`, and `__proto__` are rejected or ignored cleanly.

- **UTF-16 MusicXML and `.mxl` files open cleanly.** `MDOMParser` and `mdom convert` now detect UTF-16 LE, UTF-16 BE, and UTF-8 from the byte order mark or leading XML bytes and always emit UTF-8 output with an `encoding="UTF-8"` XML declaration.

- **Spanners prefer openers on the same staff.** When a slur or other spanner closes in a different voice than it opened and another staff reuses the same number in between, it now pairs with the open start on its own staff instead of cross-linking across staves.

- **Trim padded MusicXML element values.** Enumerated and token getters now trim surrounding spaces and line breaks so pretty-printed MusicXML reads the same as compact files, while preserving the document's original text on serialization and keeping spaces in free text like lyrics and words.

## 0.10.0 (2026-12-15)

### Added

- **Import ABC notation scores.** `@stringsync/mdom` now exports an isolated, security-hardened `AbcParser` for ABC 2.1/2.2 `.abc` files, and `mdom convert` accepts `.abc` inputs for conversion to MusicXML, MXL, or Guitar Pro.

- **Clean-room alphaTex score importer.** Import `.atex` scores into `MDocument` via `AlphaTexParser` (with `parseFromString`, `parseFromBytes`, `parseFromBlob`, strict resource/include guards, and `unsupported: "error" | "omit"` reporting) or convert them to MusicXML, MXL, or Guitar Pro using `mdom convert`.

- **ChordPro score importer.** `@stringsync/mdom` exports `ChordProParser` and `mdom convert` accepts `.cho`, `.chopro`, and `.crd` inputs to import metadata directives, `{define}` fret diagrams, section markers, inline chords, lyrics, and chord grids into MusicXML slash notation with strict input-size, line-length, bar/harmony cap, and `{include}`/`{image}` security guards.

- **Import MuseScore 3 and 4 scores.** `@stringsync/mdom` now exports a clean-room `MuseScoreParser` for `.mscz` and `.mscx` files with archive and XML security hardening, and `mdom convert` accepts `.mscz` and `.mscx` as input formats.

### Fixed

- **Hardened XML parser and DOM lookups.** `@stringsync/mdom` now uses `Map` and null-prototype objects for tag, attribute, declaration, and archive MIME lookups so prototype-named XML tags, attributes, and extensions cannot collide with `Object.prototype`, and enforces a default 256-level nesting depth cap across parsing, cloning, and serialization.

## 0.9.4 (2026-12-09)

### Fixed

- **Inserted bars inherit signatures cleanly.** Inserting a measure after an existing bar no longer stamps redundant `<key>`, `<time>`, or `<clef>` elements onto the new bar, so later key or time signature changes on earlier bars propagate without overrides.

## 0.9.3 (2026-12-04)

### Fixed

- Allocate MusicXML span numbers in onset order across `<backup>` voices and staves so concurrent in-bar slurs and ties on different staves receive distinct numbers and unlink independently.
