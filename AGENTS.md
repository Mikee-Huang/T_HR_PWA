# 專案特有資訊

- 用途：以本機 TXT 產生固定快照員工通訊錄，不讀取資料庫、不提供資料 API。
- 技術：Node.js 22 以上（僅內建模組）、原生 HTML / CSS / JavaScript；無 npm 相依。
- UI 風格來源：使用者指定的手機內建通訊錄風格（白底、清楚列表、搜尋與部門篩選）。
- 支援語系：繁體中文 zh-TW（預設）、英文 en-US。英文為初稿，待人工確認。
- Version Source：tools/build-directory.mjs 的 APP_VERSION。
- 真實輸入放 employees.txt 或 data/；dist/ 為含資料的產物，以上均不得提交 Git。
- 示範：node tools/build-directory.mjs --input samples/employees.example.txt
- 驗證：node --check tools/build-directory.mjs，再以虛構資料驗證產出與本機離線操作。
- 新增文字檔使用 UTF-8 / LF；Update.cmd 使用 ASCII / CRLF，避免 Windows 命令列編碼差異。
- 不自行發布、commit、push；不把真實資料傳送給外部服務或交叉審查。
