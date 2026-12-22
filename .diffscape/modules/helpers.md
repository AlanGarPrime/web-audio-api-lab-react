---
id: helpers
title: Formatting and downloads
paths:
  - src/lib/*.ts
---
Small shared helpers: formatting of bytes, durations, frequencies and file names, and file downloads.

Key files: `format.ts` (`formatBytes`, `formatDuration`, `formatHz`, `slugifyFilename`,
`timestampForFilename`), `download.ts` (`downloadBlob`, `downloadText`,
`extensionForMimeType`). Other files directly in `src/lib/` that a more specific module does
not claim land here too.

## Review checks

- `downloadBlob` revokes its object URL with a delay (10 s), not right after the click, so the
  browser has time to start the download.
- `extensionForMimeType` ignores codec parameters and falls back to `bin`: a new recording
  or export format needs its own case.
