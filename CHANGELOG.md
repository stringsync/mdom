# Changelog

## 0.9.4 (2026-12-09)

### Fixed

- **Inserted bars inherit signatures cleanly.** Inserting a measure after an existing bar no longer stamps redundant `<key>`, `<time>`, or `<clef>` elements onto the new bar, so later key or time signature changes on earlier bars propagate without overrides.

## 0.9.3 (2026-12-04)

### Fixed

- Allocate MusicXML span numbers in onset order across `<backup>` voices and staves so concurrent in-bar slurs and ties on different staves receive distinct numbers and unlink independently.
