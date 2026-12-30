# PackByList

[简体中文](README.zh-CN.md) · [Still image](docs/media/review.png) · [Matching rules](#what-matches)

**Paste a column of filenames, drop a folder and download just the matching originals.** The ZIP keeps the subfolders. You choose between namesakes and see what's missing before you send anything.

**[Download PackByList.html](https://github.com/Royom/PackByList/releases/latest/download/PackByList.html)** · [Release notes and checksums](https://github.com/Royom/PackByList/releases/latest)

Double-click the downloaded file to open it in Chrome or Edge. No install, sign-in or server. Start with **Try an example** to use sample files. If you already have the source folder, open [PackByList.html](PackByList.html) directly.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/review.png">
  <img src="docs/media/demo.gif" width="100%" alt="A list of four names is checked against 2,400 local files. Choose North/Notes.txt, review the missing cover, and confirm a ZIP containing three files.">
</picture>

## Try it

1. Paste one spreadsheet column without a header. Use Ctrl+V or ⌘V if the browser blocks the Paste button.
2. Drop one folder or click **browse**. Scanning includes subfolders. Your browser may call this “Upload”. The standalone page processes the files locally and also runs offline.
3. Check the paths, then click **Download ZIP**. If several files match a line, select one or skip it. Missing or skipped items require a separate confirmation and the filename ends in `-partial.zip`.

In the example, choose `North/Notes.txt`. The missing `Cover.png` is intentional. Click **Download 3 only**, then **Download ZIP**. Open the ZIP to find two files in `North/` and one in `Quotes/`. Start over for your own files.

| The list you receive | What goes into the ZIP |
| --- | --- |
| `SKU-0081` | `North/SKU-0081.csv` if unique |
| `Notes.txt` | Your choice of `North/Notes.txt` or `South/Notes.txt` |
| `Quotes/Items 024.csv` | The original at the specified path |
| `Cover.png` | Missing. Copy the missing names separately. |

No staging folder to clean up. No renamed duplicates. The ZIP contains only chosen files, with no extra list or report. Check directory names as well as the contents before sharing.

## What matches

- A bare filename searches the whole folder. Matching uses Unicode NFC and lowercasing, with Greek final sigma normalized. It ignores common case differences, without fuzzy or prefix matching. `report.pdf` never expands to `report.pdf.exe`.
- A name without dots may match a single extension. `SKU-0081` can find `SKU-0081.csv`. Supply the full name for `SKU-0081.final.csv`. If an extensionless file and a suffixed one both match, choose explicitly.
- Use `/` or `\` for relative paths. The selected folder's name is optional. Start with `./` to force a path from its root. Include both `North/Notes.txt` and `South/Notes.txt` on separate lines to pack both. A path never falls back to a search by basename.
- Blank lines are ignored. Repeated references to one file are packed once. For intentional leading spaces, put the name in double quotes. Copying missing names preserves those spaces.
- Paste a new column over the **entire** list or clear it to start new decisions. Local edits retain choices for names still present. Check the selected paths again after any edits.

## Practical limits

**Which files can it see?** Only files exposed by the browser for the folder you pick. Hidden, cloud-only, locked or restricted files may be omitted or fail to read. If a drop fails, wait briefly and use the picker. Overlapping selections clear the source. Use one local folder at a time.

**Can originals change while I work?** Keep them unchanged until the download starts. Some browsers can read replacement bytes after a same-size edit. Reselect after a change. A read failure stops the archive. Cancelling during preparation prevents a download, even when an in-flight read finishes later.

**How big?** Up to 120,000 source files, 50,000 lines and 8,388,608 UTF-16 code units. Maximum ZIP size is **512 MiB including headers**. Split large jobs, especially on low-memory machines. The ZIP uses UTF-8 paths and STORE, so it does not shrink file contents. No absolute paths, multiple roots, wildcards, encryption, empty directories or permission metadata.

**Will it work on my machine?** Start with recent desktop Chrome or Edge. In the Windows WebKit test build, reads sometimes failed for unchanged files with whole-second modification times. Use Chrome or Edge if that happens. For Chromium running inside WSL, keep browser downloads on a Linux filesystem. See [tested environments](docs/TESTING.md). Use a current ZIP reader, extract to a short path and check the downloaded file. The size shown is the ZIP size, including headers, even if a file is empty. Batches of the same count can use the same name. Verify the latest download and rename it for the recipient. The browser controls the save location and may block downloads. A “Download started” message cannot confirm a successful disk write.

## Build and test

Only contributors need Node.js 22+. The build and core checks use its standard library.

```sh
npm run build
npm test
```

See [browser and scale tests](docs/TESTING.md), [contributing](CONTRIBUTING.md), the [release notes](docs/RELEASE-v0.1.0.md) and [third-party notices](THIRD_PARTY.md). [MIT](LICENSE).
