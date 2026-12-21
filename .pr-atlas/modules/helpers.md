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
not claim land here too. `downloadBlob` revokes its object URL shortly after starting the
download; callers must not reuse the URL.
