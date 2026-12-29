# 固定快照員工通訊錄

以 UTF-8 TXT 在本機產生內含完整名單的網頁。日常搜尋使用手機上的固定快照，不連資料庫、不呼叫資料 API。程式版號為 `0.1.1`；資料版本另由輸入與範本產生雜湊。

## 手機如何取得

**手機不需要匯入原始碼，也不能直接把整個資料夾安裝成 PWA。**

1. 維護人員產生 `dist/`，將裡面的五個檔案完整發布到公司核准、限制員工存取的 HTTPS 網站。
2. 同事以網址或 QR Code 開啟，等畫面顯示「已可離線使用」。
3. iPhone：Safari → 分享 → 加入主畫面。Android：Chrome → 選單 → 安裝應用程式／加入主畫面。實際名稱依系統版本而異。
4. 安裝後可離線開啟與搜尋。只有版本檢查需要瀏覽器自身的連線；名單下載在第一次準備離線使用及使用者按「下載新版」時執行。

目前**未發布到任何網站，沒有可供同事掃描的正式網址**。正式下載入口、員工身分驗證與網域需另行決定，不在此程式內實作。不要在公開網址放入真實名單。

### 如果只想傳一個檔案

`dist/index.html` 已內嵌全部資料、樣式、介面字串與搜尋功能；桌面瀏覽器可直接開啟。手機的檔案預覽器不一定執行 JavaScript，不能保證透過 LINE、Email 或「檔案」App 開啟的效果，也不等同安裝 PWA。iOS／Android 的實體手機檔案開啟與安裝尚待實測。若需要可靠的手機安裝，使用上面的 HTTPS 網址方式。

## 執行環境

- 維護電腦：Node.js 22 以上，僅使用內建模組，不需要 `npm install`。
- 手機：支援 Service Worker、Cache Storage、原生 dialog 的現代瀏覽器。
- 無 .NET、Database、SQL Server、NuGet 或 npm 相依。
- Windows 更新入口為 `Update.cmd`；可雙擊執行，或將 TXT 拖曳至該檔案。TXT 必須位於專案內的 `employees.txt` 或 `data/`。

## TXT 格式

使用 **UTF-8（可有 BOM）、Tab 分隔**，第一列欄位順序必須完全相同：

```text
UserNo	CName	EName	Email	UserPhone	Office	DeptNo	DeptCName
```

請參照 `samples/employees.example.txt`。該檔只有明確標示的虛構聯絡人與 `.invalid` 範例地址，沒有真實手機號碼。

- 每一行一個人，固定八欄；留空的欄位仍須保留 Tab。不要把八個欄位貼成以空白分隔。
- 不支援 CSV 引號／跳脫語法；欄位內容不可包含 Tab、換行或控制字元。
- `UserNo` 不可空白或重複（忽略英文大小寫）；`CName`、`EName` 至少提供一項。
- Email 可空白；有值時限一個格式正確的地址。
- 其他欄位可空白；相同 `DeptNo` 的 `DeptCName` 必須一致。
- 電話原文保留顯示；只有單一、可安全辨識的電話格式會提供撥號連結，含分機或多個號碼時只顯示文字。
- 單欄上限 512 字元、輸入上限 25 MiB、最多 200,000 筆；產出的 HTML 與離線下載均有 50 MiB 上限。上述容量限制須同時符合；大名單的手機載入、搜尋與離線儲存效能仍需實機驗證。
- LF 與 CRLF 均可，不接受 Big5；工具不會修改來源 TXT。

## 第一次產生示範版

在專案目錄執行：

```powershell
node tools/build-directory.mjs --input samples/employees.example.txt
```

產物位於 `dist/`：

| 檔案 | 用途 |
| --- | --- |
| `index.html` | 已內嵌名單與查詢功能 |
| `sw.js` | 離線快取與手動下載新版 |
| `manifest.webmanifest` | PWA 安裝資訊 |
| `icon-192.png`、`icon-512.png` | 主畫面圖示 |

此命令會以示範版覆寫現有產出，僅在開發／示範時使用。

## 正常更新

1. 將新版名單存為根目錄的 `employees.txt`，或存入 `data/`，例如 `data/latest.txt`。
2. 雙擊 `Update.cmd`，預設讀取 `employees.txt`；亦可將 `data/` 內的 TXT 拖曳至 `Update.cmd`。
3. 確認顯示「產生成功」與預期筆數，再完整替換下載網站上的五個檔案。`index.html` 建議最後替換；網站發布仍應使用完整版本切換，避免使用者讀到混合版本。
4. 同事在通訊錄內按「下載新版」。程式下載新的 HTML、Manifest 與圖示，完整快取成功後切換；失敗時沿用手機舊版。資料版本相同則不切換。

也可手動執行：

```powershell
node tools/build-directory.mjs --input employees.txt
node tools/build-directory.mjs --input data/latest.txt
```

只修改檔案時間不會改變資料版本；修改名單、介面、資源或圖示會產生新版本。產生時間記錄為 UTC，畫面依手機時區及介面語系顯示。TXT 驗證失敗不會覆寫任何產物；磁碟寫入錯誤時請勿發布，排除原因後重新執行。若有殘留 `dist/.build.lock`，先確認沒有產生程序執行，再手動移除該單一檔案。

## 發布環境要求與界線

- 本專案不執行部署、不提供身分驗證、不包含後端服務；限制員工存取由下載網站實作。前端密碼不能保護已下載的資料。
- 使用 HTTPS 與獨立應用路徑，將五個檔案放在同一目錄；保留 `sw.js` 的預設目錄 scope。
- 網站應將 `index.html`、`sw.js` 設為需重新驗證的快取策略，例如 `Cache-Control: no-cache`。伺服器需正確回傳 HTML、JavaScript、JSON Manifest 與 PNG 的 Content-Type。
- 網站登入需涵蓋 HTML 與資產下載；登入失效或跳轉登入頁時，本機更新會失敗並保留舊版。
- 不將員工名單寫死在可公開下載的 JavaScript 或網址。此產物的 HTML 本身包含完整名單，仍須受到相同下載保護。
- 瀏覽器可能自行檢查 Worker 程式更新；此方案不保證裝置零網路封包。Worker 更新本身不會自動下載新版名單。
- 手機清除網站資料、儲存空間不足或瀏覽器收回快取時，需要重新連線準備離線使用。
- 本機副本無法保證遠端收回。更新、停權或刪除網站無法撤回已轉傳的檔案；下載網站受入侵時，惡意版本也可能危害本機資料。

## 維護與驗證

- `tools/build-directory.mjs`：TXT 檢查、安全 JSON 嵌入、版本計算及檔案產生。
- `templates/index.html`：單檔手機通訊錄介面；員工欄位以 `textContent` 顯示，搭配 CSP 雜湊限制可執行程式。
- `templates/sw.js`：同源快照下載、逾時與完整下載後切換指標。一般查詢不使用網路 fallback。
- `resources/zh-TW.json`、`resources/en-US.json`：介面字串，Key 必須一致。英文為初稿，待人工翻譯確認；員工姓名與部門名稱不自動翻譯。
- 語系偏好只存於 localStorage，名單隨 HTML 存於瀏覽器快取。
- `.gitignore` 排除 `employees.txt`、`data/`、`dist/`。不要把真實名單另存到其他會被 Git 追蹤的位置。

基本驗證：

```powershell
node --check tools/build-directory.mjs
node --check templates/sw.js
node tools/build-directory.mjs --input samples/employees.example.txt
```

進一步需在 localhost 或測試 HTTPS 環境驗證搜尋、空結果、部門篩選、鍵盤、語系、離線重開、更新失敗保留舊版及手動切換新版。只用虛構資料，不將真實名單送到截圖、測試紀錄或交叉審查服務。

未有正式手機安裝、公司身分驗證與下載網站的端對端驗證；正式使用前需完成這些確認。
