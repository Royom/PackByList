# Contributing

PackByList has one job. Users paste names, check which original files will be included, and save a ZIP. The file must still work offline after being moved to an empty directory.

## Report a problem

Give the browser, operating system, a short synthetic folder tree, the lines you pasted, the result you expected and what happened. Use made-up names and tiny sample files. Keep customer material and real directory paths private. For a sensitive issue, use a private report if the repository provides one.

## Change the app

1. Use Node.js 22 or newer. Edit the files in `src/`. Change the matching logic in `match.mjs`, the archive writer in `zip.mjs`, the controller in `app.mjs`, and language strings in `words.mjs`.
2. Add a focused failing test and run it. For a regression, keep the reproducer.
3. Run `npm run build` and `npm test`. Include the regenerated HTML with source changes. The build uses the standard library and updates the inline content hashes.
4. For UI and export changes, install the locked test tools and run the [browser checks](docs/TESTING.md). Open the single file directly and check both languages, keyboard access, a narrow window and a real ZIP with an independent reader.
5. Explain which workflow changed and any untested limits. Include a screenshot for a visible change.

Changes that silently guess a file, flatten folders, modify originals or introduce uploads are outside this project's scope.
