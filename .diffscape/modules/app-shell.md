---
id: app-shell
title: App shell and theme
paths:
  - src/App.tsx
  - src/main.tsx
  - src/index.css
  - src/vite-env.d.ts
  - src/components/ThemeToggle.tsx
---
The page around the panels: the tab bar, the entry point, global styles (Tailwind v4 tokens) and the light/dark theme.

## Review checks

- Tabs `record`, `play` and `graph` are force-mounted (hidden with `data-[state=inactive]:hidden`) so
  an active recording or routed playback survives a tab switch; other tabs unmount. Turning
  that off brings back a bug where switching tabs aborted recordings.
- The theme is a class on `<html>`, dark by default, stored in localStorage under
  `web-audio-lab-theme`, and applied when `ThemeToggle.tsx` loads, before React renders.
