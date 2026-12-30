# Testing PackByList

Open [PackByList.html](../PackByList.html) directly to use the app. The steps below are for source changes. Run commands from the repository root.

## Core checks

Use Node.js 22 or newer with npm. No package install is needed here.

```sh
npm test
npm run build
npm test
```

The first run checks that the committed HTML agrees with the sources. After editing, run the build before the second check. The build normalizes line endings and embeds the stylesheet and script hashes.

- `test/match.test.mjs` exercises literal paths, duplicates, stem matching, Unicode, selection and the input limits.
- `test/property.test.mjs` checks 20,000 seeded queries against a linear scan, 500 mixed lists and 100 generated ZIPs. The seed is in the test file.
- `test/zip.test.mjs` checks CRC, headers, DOS dates, size accounting, concurrent reads, immutable chunks, cancellation, short reads and output path conflicts.

## Browser checks

Install Python 3.10+ as `python`, or set `PYTHON` to the interpreter's path. Enable Python assertions. Use the locked development dependencies and a Playwright browser. Installation needs access to the package registry and browser downloads. Browser sessions opened by the tests run offline.

```sh
npm ci --ignore-scripts
npx playwright install chromium --only-shell
npm run test:ui
```

The default suite uses Chromium. It creates a new temporary directory with a Unicode name, copies only the HTML into it, creates test files and verifies the downloaded ZIPs using Python's independent `zipfile` reader. It checks the path list, contents and CRC. The test removes its temporary folder afterwards. Chromium also covers native directory drops through the DevTools Protocol, simulated clipboard delays, burst input, cancellation and a removed file.

To repeat the broader matrix, install Playwright's Firefox and WebKit builds with `npx playwright install firefox webkit`. The `chrome` and `msedge` channels require those browsers already on the machine. In PowerShell, in a fresh shell, select installed targets only.

```powershell
$env:BROWSERS = 'chromium,chrome,msedge,firefox,webkit'
npm run test:ui
```

On Linux the browser executables may need system libraries. The [CI workflow](../.github/workflows/check.yml) specifies a clean Ubuntu job for Chromium and Firefox. A local test result does not establish the hosted job's status.

## Optional scale check

```sh
npm run test:scale
```

This creates 28,000 small synthetic text files under a new temporary directory. The filenames end in `.doc` to mimic a numbered document library. It verifies 200 actual archive entries with Python, then checks a list of 30,000 lines against the same folder. Expect 28,000 selected and 2,000 missing. It prints local timings including browser automation overhead. Close other heavy jobs and allow space for the temporary files.

## Release check on Windows 11 x64

The local v0.1.0 build passed 34 core tests and a five-configuration browser run with 85 passing test entries, including five parent workflows and repeated cases. Chrome and Edge were installed builds. Chromium, Firefox and WebKit were Playwright builds. The test runner used Node 22 and Playwright 1.66.1.

| Environment | Offline page and downloaded ZIP | Native Chromium drop |
| --- | --- | --- |
| Chrome 159 | Passed | Passed |
| Edge 159 | Passed | Passed |
| Chromium 161 | Passed | Passed |
| Firefox 162.0.1 | Passed | Use the picker |
| WebKit 27.2 | Standard workflow passed. See the separate read failures below. | Use the picker |

Additional local checks compared a 200-file selection against expected SHA-256 digests in Chrome, Edge, Firefox and WebKit. Chrome also produced a 28,000-entry archive. Each entry matched the synthetic source. A ZIP exactly 512 MiB including its headers passed, an oversized input was rejected and an exclusively locked file blocked download. These are development checks on one machine.

Keep the source unchanged while working. In a separate Firefox test, a file overwritten with different bytes of the same length could contribute its **new** contents. A valid checksum only confirms the bytes stored in the ZIP. It cannot certify the version originally intended.

**Additional reliability check outside the passing suite.** In Playwright WebKit 27.2 on Windows, 7 of 10 unchanged local files with modification times set to a whole second triggered a read error and no download. All 10 with a 500 ms fraction succeeded. On a minimal page with just a directory input and an arrayBuffer read, the whole-second case also failed 4 times out of 10. This is an observation on one Windows test configuration. The cause has not been established. Selecting the same folder again did not reliably resolve it. Chrome, Edge and Firefox each passed all 20 unchanged-file checks.

To reproduce, create ten small files in separate folders with unique contents, set their modification times to consecutive whole seconds, then repeat with 500 ms added. Leave the files unchanged. For each folder, select a single filename, download, extract and compare the bytes. Record blocked downloads separately from incorrect contents. Use Chrome or Edge if the reader cannot access an unchanged file.

## Additional check under Ubuntu in WSL

The same source archive built byte-for-byte with Linux Node.js 22.23.2 on Ubuntu 26.04 LTS under WSL. The core tests passed. In isolated Linux temporary storage, the Chromium and Firefox browser suite passed all 32 test entries, including the two parent workflows. The Chromium scale test also verified 200 files. Additional case-sensitive fixtures checked filenames differing only by case or Unicode composition. The selected spelling and contents survived extraction. Conflicting directory names and a reserved Windows name blocked export.

**Download location matters under WSL.** With Chromium 161 running inside WSL, downloads staged on a Windows-mounted volume reported cancellation. This also happened with a plain text download from a minimal page. Keeping the same local app and switching only the staging directory between Linux tmpfs, the Windows mount and Linux tmpfs yielded success, cancellation and success. Use a Linux temporary directory for Linux browser tests. The Windows browser tests ran separately and did not show this problem.

Native macOS, Linux desktop, Safari, mobile and cloud-placeholder workflows remain unverified. A headless run does not test operating-system picker dialogs, enterprise policy or every archive reader.

## Quick manual release pass

1. Move only the HTML to a new folder, disconnect the browser from the network and open the file. Try both UI languages.
2. Run the sample. Verify that choosing a path unlocks the partial-download confirmation. Cancel once. Confirm once. Open the ZIP and check the three relative paths and the absence of a report.
3. Start over. Choose a small test folder with two different `notes.txt` files. List the two explicit paths. Check both files after extraction.
4. Select one ambiguous name, then replace the entire column with a second list containing the same name. Confirm a new choice is required. Drop two folders together and confirm download is blocked.
5. Check a narrow window, keyboard navigation and the browser's download indicator. Verify the original files are unchanged.
