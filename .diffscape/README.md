# .diffscape

Module descriptions for [diffscape](https://github.com/AlanGarPrime/diffscape). The change map of
every pull request shows which module each file belongs to, its comment lists the modules a
pull request changes and new dependencies between them, and the `diffscape:pr` skill reads
these descriptions to group a pull request's changes.

One file per module in `modules/`, named after its id:

```markdown
---
id: audio-engine
title: Audio engine
paths:
  - src/lib/audio/**
  - src/hooks/useEngine.ts
---
What the module is responsible for, its key files and exports.

## Review checks

- What a reviewer of a change here must verify, one thing per entry.
```

- `paths` are glob patterns from the repository root: `**` spans folders, `*` and `?` stay
  within one, `{a,b}` picks one of several, and a pattern without wildcards names a file or
  a whole folder. A file that several modules match belongs to the module with the most
  specific pattern (the longest part before the first wildcard).
- The first paragraph of the description shows on the map, so make it say what the module
  is for. The `## Review checks` list shows next to the module's changed files (8 entries at
  most).
- Outside quotes, ` #` starts a comment: quote a title that contains it (`title: "Panel #2"`).
- Write the files by hand or with the `diffscape:init` and `diffscape:describe` skills of
  Claude Code, and review them like code. `diffscape modules` checks them and lists the files
  no module claims.
