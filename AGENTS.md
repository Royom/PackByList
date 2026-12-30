# PackByList

PackByList turns a pasted column of filenames and one user-selected folder into a ZIP of the chosen files. Keep this workflow local, read-only and understandable without a manual.

## Source and build

- Edit the files in `src/`. Run `node scripts/build.mjs` to regenerate the standalone `PackByList.html`. Commit both together when publishing.
- Use Node.js 22 or newer. The build and unit tests use the standard library. Only browser tests need Playwright.
- Keep all user-visible strings in English and Simplified Chinese. The file must work over `file://` without a server or external assets.
- Do not store filenames, paste contents, paths, preferences, telemetry or file bytes in persistent application storage. Do not contact a network service.

## Correctness

- Match only the explicitly supplied names or paths. Keep directory components. Never choose between multiple candidates on the user's behalf.
- Preserve every selected file's bytes and relative path. Refuse unsafe or conflicting output paths. An interrupted read must produce no download.
- Keep test fixtures synthetic. Do not use real customer files or personal paths in documentation, logs, screenshots or recordings.
- For a bug, add a reproducer first. Run `npm test` after edits and `npm run test:ui` for UI or export changes. Check an actual ZIP with an independent reader and try the standalone file offline in a fresh folder before release.
