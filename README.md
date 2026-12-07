# AI 校園失物招領雷達

LINE 聊天機器人：撿到東西的人拍照上傳，AI 寫好公告；掉東西的人打一句話，AI 用語意比對找出來。

> 狀態：**草稿，還沒部署、還沒測試過。**

## 三個功能

| 使用者做什麼 | 機器人做什麼 | 程式在哪 |
|---|---|---|
| 拾獲者傳照片 | AI 看照片寫公告 → 問「撿到地點／保管處」→ 存進試算表 | `src/found.gs` |
| 失主打一句話 | AI 比對 → 回覆最像的 3 件，附照片卡片 | `src/search.gs` |
| 按「最近失物」 | 列出最新 10 件待認領的失物，附照片卡片 | `src/search.gs` |

## 架構

```
LINE 官方帳號 ──webhook──▶ Google Apps Script ──▶ Gemini API（看照片、比對）
                                  │
                                  ├──▶ Google 試算表「失物清單」
                                  └──▶ Google 雲端硬碟「失物照片」資料夾
```

## 檔案

| 檔案 | 內容 |
|---|---|
| `src/config.gs` | 金鑰、常數、AI 指令；`AI_PROVIDER` 決定用哪家 AI（目前 `'gemini'`） |
| `src/main.gs` | `doPost`：收到 LINE 訊息後判斷要做什麼；`setup`：第一次使用前執行 |
| `src/found.gs` | 拍照上傳：下載照片 → AI 分析 → 暫存 → 寫入試算表 |
| `src/search.gs` | 查詢與瀏覽：讀試算表、AI 比對 |
| `src/line.gs` | 回覆 LINE、照片卡片（Flex Message） |
| `src/gemini.gs` | 呼叫 Gemini API（目前使用） |
| `src/claude.gs` | 呼叫 Claude API（備用：`AI_PROVIDER` 改成 `'claude'`、填 `CLAUDE_KEY` 就能換回） |
| `src/admin.gs` | 後台監測網站 API（`doGet`、JSON API、密碼登入驗證、配對率／領回率統計、狀態管理） |
| `src/admin_ui.html` | 後台監測網站前端頁面（Apps Script 備用介面） |
| `web/index.html` | 後台監測網站靜態頁面（部署到 Cloudflare Pages，無 Google 安全提醒頁） |
| `appsscript.json` | Apps Script 專案設定（時區、執行環境） |

Apps Script 的所有 `.gs` 檔共用同一個全域空間，所以檔案之間不需要 import。

## 試算表欄位（工作表名稱：`失物清單`）

| A 編號 | B 日期 | C 類別 | D 標籤 | E 公告 | F 撿到地點 | G 保管處 | H 照片 | I 狀態 | J 登記者 | K 領回者 | L 領回時間 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| F001 | 2026/11/10 | 水壺 | 藍色, 金屬, 500ml | 藍色金屬保溫瓶，約 500ml | 理學院 3F | 理學院系辦 | 圖片網址 | 待認領 | LINE userId | LINE userId | 領回時間 |

狀態為「待認領」或「已領回」（卡片上按「我已領回這件」並二次確認後更新）。

## 開始做的時候：設定步驟

- [ ] 用**個人 Gmail** 建立試算表（學校帳號常禁止公開分享照片）。工作表和標題列不用自己建，`setup` 會建
- [ ] 試算表 → 擴充功能 → Apps Script，把 `src/` 裡的檔案逐一建立並貼上
- [ ] LINE Official Account Manager 建立官方帳號 → 啟用 Messaging API
- [ ] 回應設定：自動回應**關閉**、Webhook **開啟**
- [ ] LINE Developers 發行 Channel access token
- [ ] 到 Google AI Studio（aistudio.google.com）建立 Gemini API 金鑰
- [ ] Apps Script → 專案設定 → 指令碼屬性：新增 `LINE_TOKEN`、`GEMINI_KEY`、`ADMIN_PASSWORD`（後台網站登入密碼；金鑰與密碼只放這裡，不要寫進程式或 README）
- [ ] 在編輯器執行一次 `setup`（建立工作表＋標題列、照片資料夾，並授權；執行紀錄會提醒還沒填的金鑰）
- [ ] 部署為網頁應用程式：執行身分「我」、存取權「所有人」
- [ ] 把部署網址貼到 LINE Developers 的 Webhook URL，打開 Use webhook
- [ ] （選用）Cloudflare Pages 部署後台：連結此 GitHub repo、Build command 留空、Build output directory 填 `web`
- [ ] 建立圖文選單：三格文字按鈕 `我撿到東西`、`我在找東西`、`最近失物`

**每次改程式都要：** 部署 → 管理部署作業 → 編輯 → 版本選「新版本」。

## 測試順序

1. 手動在試算表填 3 筆資料 → 按「最近失物」，看到 3 張卡片
2. 傳一張照片 → 看到 AI 描述
3. 回覆「理學院3F／理學院系辦」→ 試算表多一列、雲端硬碟多一張照片
4. 再按「最近失物」→ 新的那筆排第一，有照片
5. 傳「我掉了藍色的杯子」→ 找到剛才那筆
6. 傳一張假學生證照片 → 不存照片、內容不公開

## 待辦

- [x] 認領完成後，把狀態改成「已領回」（卡片「我已領回這件」按鈕＋二次確認，記錄領回者 `userId` 與時間）
- [ ] 超過 14 天沒人認領，提醒保管人送到生輔組
- [ ] 測量 AI 比對準確率（30 件物品，前 3 名命中率）

## 已知風險

- **卡片照片顯示不出來**：`savePhoto` 用的是 `lh3.googleusercontent.com/d/檔案ID`。如果 LINE 顯示不出來，改成 `https://drive.google.com/thumbnail?id=檔案ID&sz=w1000`。
- **冒領**：目前會直接顯示保管處，領取時由保管人請失主描述特徵再交還。
- **費用**：Gemini API 有免費額度，校園規模通常夠用；超過會被限流（回覆「系統暫時忙碌」）。實際額度以 AI Studio 顯示為準。
- **隱私**：免費方案的資料可能被 Google 用來改進產品。證件照片仍會傳給 AI 判斷（只是不存、不公開），若介意要改用付費方案。
- **模型別名**：`gemini-flash-latest` 會自動跟著 Google 換新版，行為可能小幅改變；想固定就改成具體版本名稱。
