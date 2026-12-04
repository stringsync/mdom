# Changelog

## 0.9.3 (2026-12-04)

### Fixed

- Allocate MusicXML span numbers in onset order across `<backup>` voices and staves so concurrent in-bar slurs and ties on different staves receive distinct numbers and unlink independently.
