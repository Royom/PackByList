# Dependencies and licenses

## Standalone file

The HTML page uses browser APIs, system fonts, inline SVG and project source. It includes no third-party libraries, downloaded fonts, remote assets or tracking services. The ZIP writer implements the STORE records described in the [ZIP file format specification](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT). No third-party archiver is bundled.

The page includes the project [MIT license](LICENSE). Its application code and the original demo material in this repository use that license. Users retain their rights in their files.

## Development

| Component | Purpose | License |
| --- | --- | --- |
| [Playwright 1.66.1](https://www.npmjs.com/package/playwright/v/1.66.1) | Browser tests | [Apache-2.0](https://github.com/microsoft/playwright/blob/v1.66.1/LICENSE) |
| [playwright-core 1.66.1](https://www.npmjs.com/package/playwright-core/v/1.66.1) | Playwright browser control | [Apache-2.0](https://github.com/microsoft/playwright/blob/v1.66.1/LICENSE) |

Node.js, Python, test browsers, the CI runner and GitHub Actions are external tools. Their binaries and package sources are not distributed here. The pinned package metadata and integrity digests are in [package-lock.json](package-lock.json).
