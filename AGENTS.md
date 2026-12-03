<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

Domain terms live in `GLOSSARY.md`; use them in names, tests and UI copy.

The code is the source of truth for the architecture; `docs/architecture.svg` is drawn for people. When a change adds, removes or renames something the diagram shows, edit `scripts/draw-architecture.ts` to match the code and run `npm run draw:architecture` in the same change.

Browser console warnings and errors appear in the `next dev` output prefixed `[browser]`; read it after any UI change.
