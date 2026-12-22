---
id: project
title: Build, CI and project docs
paths:
  - package.json
  - pnpm-lock.yaml
  - vite.config.ts
  - tsconfig*.json
  - index.html
  - public/**
  - .github/**
  - .gitignore
  - README.md
  - CLAUDE.md
  - LICENSE
  - .diffscape/**
---
Build and deploy setup (Vite, TypeScript, pnpm), the GitHub workflows, and the documents that guide people and agents working on the project.

What a reviewer must check:
- pnpm only (no npm or npx); `pnpm-lock.yaml` changes should match `package.json` changes.
- TypeScript is strict with `verbatimModuleSyntax` and `noUnusedLocals`: violations fail the
  build.
- `deploy.yml` builds with `VITE_BASE=/<repo-name>/` for GitHub Pages; local builds stay at `/`.
- `CLAUDE.md` is what agents read first: changes to architecture or invariants belong there,
  and these module descriptions (`.diffscape/`) should follow.
- The README keeps the LGPL acknowledgement for lamejs.
