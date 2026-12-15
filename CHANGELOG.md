# Changelog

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
