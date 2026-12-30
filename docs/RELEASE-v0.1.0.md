# PackByList v0.1.0 · A ZIP from a list of names

Paste a spreadsheet column and pick a folder. PackByList finds the matching originals, asks you to resolve duplicate names and keeps their relative paths in a ZIP.

**Download `PackByList.html` and double-click it.** Choose **Try an example** for a safe first run. You can work offline, without installing software or creating an account.

- Choose by filename, by a single-extension stem such as `SKU-0081`, or by a full relative path.
- Copy missing names separately. A partial ZIP needs your confirmation.
- The app never writes to your source folder. It does not send your files or the list to a server.
- The interface is available in English and Simplified Chinese.

## Before you start

Use a current desktop browser, preferably Chrome or Edge. Select one local folder and keep the files unchanged until the download starts. The ZIP uses STORE and keeps file contents at their original size. Limits are 120,000 source files, 50,000 lines and 512 MiB per ZIP including headers. Cloud-only or restricted files may be missing. In a Windows WebKit test build, whole-second file timestamps sometimes coincided with blocked reads. Use Chrome or Edge if a known local file cannot be read. Open the result and verify paths before sharing.

## 中文

把 Excel 里的一列文件名粘进来，选择本地目录，核对重名和缺件，再下载保留原路径的 ZIP。下载 `PackByList.html` 后双击，点「试用示例」即可体验。

建议从新版桌面 Chrome 或 Edge 开始。打包完成前请勿修改原件。一次最多 12 万个源文件、5 万行，含目录信息的 ZIP 上限为 512 MiB，原样存储，不缩小文件体积。Windows 上的 WebKit 测试版偶尔读不到整秒时间戳的本地文件，遇到读取错误请换用 Chrome 或 Edge。

## Feedback

If something goes wrong, include the browser version, a made-up folder tree, a short input list and the result you expected. Please keep real documents, client names and private paths out of reports.
