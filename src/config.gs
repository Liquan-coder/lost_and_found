// 金鑰存在「專案設定 → 指令碼屬性」，不要直接寫在程式裡
const PROPS = PropertiesService.getScriptProperties();
const LINE_TOKEN = PROPS.getProperty('LINE_TOKEN');
const CLAUDE_KEY = PROPS.getProperty('CLAUDE_KEY');
const GEMINI_KEY = PROPS.getProperty('GEMINI_KEY');

// 用哪家 AI：'gemini' 或 'claude'。之後要換回 Claude，改這一行、填 CLAUDE_KEY 就好
const AI_PROVIDER = 'gemini';
function askAI(content) {
  return AI_PROVIDER === 'claude' ? askClaude(content) : askGemini(content);
}

// 暫存「拍了照、還沒填地點」的資料
const CACHE = CacheService.getScriptCache();
const PENDING_SECONDS = 30 * 60;   // 30 分鐘沒填地點就作廢
const PHOTO_LIMIT_PER_HOUR = 10;   // 每人每小時最多傳幾張照片（防洗版、省 AI 額度）
const SEARCH_LIMIT_PER_HOUR = 30;  // 每人每小時最多幾次文字查詢（防洗版、省 AI 額度）
const QUERY_MAX_LENGTH = 200;      // 查詢文字最多幾個字（防灌水燒 token）
const PLACE_MAX_LENGTH = 30;       // 撿到地點、保管處各最多幾個字
const CLAIM_LIMIT_PER_DAY = 3;     // 每人 24 小時內最多按幾件「已領回」（防亂按把別人的東西下架）
const PLACE_MAX_TRIES = 5;        // 地點連續被退回幾次就取消這次登記（防一直亂打燒 AI 額度）

const SHEET_NAME = '失物清單';
const QUERY_LOG_SHEET = '查詢紀錄';
const CLAIM_LOG_SHEET = '領回紀錄';   // 每次按領回、被擋、被管理員還原都記一筆（還原不會清掉，才留得住證據）
const STATUS_OPEN = '待認領';
const STATUS_CLAIMED = '已領回';
const STATUS_REMOVED = '已下架';
const KEPT_IN_PLACE = '放原地';      // 東西留在原地、未移交保管處時寫入「保管處」欄的標記
const OVERDUE_DAYS = 14;             // 超過幾天未認領視為逾期提醒
const ADMIN_SESSION_SECONDS = 6 * 60 * 60;   // 後台登入有效時間（6 小時）
const ADMIN_LOGIN_MAX_FAILS = 10;    // 15 分鐘內最多容許密碼錯誤次數
const RECENT_COUNT = 10;             // 「最近失物」顯示幾件（LINE 輪播最多 12 張）
const SEARCH_TOP_N = 3;            // 查詢最多回傳幾件
const QUERY_MEMORY_SECONDS = 10 * 60;   // 記住上一次查詢多久，這段時間內的補充會合併

// 學校名稱和位置：審核地點與驗證定位距離時使用
const SCHOOL_NAME = '國立高雄大學（高雄市楠梓區）';
const SCHOOL_LAT = 22.7344;          // 高雄大學中心點緯度
const SCHOOL_LNG = 120.2845;         // 高雄大學中心點經度
const SCHOOL_RADIUS_KM = 3;          // 定位允許範圍（公里）：涵蓋全校與楠梓周邊店家／車站
const NEARBY_SEARCH_RADIUS_M = 500;  // 失主傳定位時，搜尋幾公尺內的待認領失物

// 校園地點別稱：查詢時交給 AI 參考。想到新的就加一行「簡稱 = 正式名稱」
const CAMPUS_ALIASES =
`圖資、圖資大樓 = 圖書資訊大樓
綜合、綜合大樓：同一棟樓共 4 層，1～2 樓是教室，3～4 樓是宿舍（叫「綜宿」或「綜合宿舍」）
綜合 + 數字（例如 綜合107）= 綜合大樓的房間，第一個數字是樓層：1xx、2xx 是教室，3xx、4xx 是宿舍
洪四川 = 籃球場
學一、學二、學三……= 學生第一、第二、第三……宿舍（數字對應宿舍編號）
seven、小七、711 = 7-11 便利商店；全家 = 全家便利商店`;

const CLAUDE_MODEL = 'claude-opus-5-5';
const GEMINI_MODEL = 'gemini-flash-latest';   // 別名：Google 換新版前會 email 通知

const PHOTO_PROMPT =
`這是在校園撿到的物品照片。請用以下 JSON 格式回答，不要回傳其他文字：
{"category": "類別，例如 水壺、雨傘、耳機、錢包、證件、其他",
 "tags": ["顏色", "材質", "明顯特徵"，最多 5 個],
 "desc": "一句話公告，20 字以內，例如：藍色金屬保溫瓶，約 500ml",
 "isId": 照片是證件、信用卡，或看得到姓名、學號時為 true，否則 false,
 "isItem": 照片主體是一件可能被遺失的物品時為 true；自拍、人物、風景、截圖、梗圖、不雅或跟失物無關的照片為 false}`;

// ---------- 共用防呆工具 ----------

// 防止 Google 試算表公式注入（開頭為 = + - @ 時加上單引號轉成純文字）
function safeSheetText(val) {
  const s = String(val == null ? '' : val);
  return /^[\t\r\n ]*[=+\-@]/.test(s) ? "'" + s : s;
}

// 安全解析 AI 回傳的 JSON（先直接 parse，失敗再從文字中取出 {...}）
function parseJsonFromAI(text) {
  if (!text) return null;
  const trimmed = String(text).trim();
  try {
    return JSON.parse(trimmed);
  } catch (err) {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch (err2) {
      return null;
    }
  }
}

// 檢查網址是否為 LINE Flex Message 接受的 HTTPS 圖片網址
function isValidHttpsUrl(url) {
  const s = String(url || '').trim();
  return /^https:\/\/[^\s]+$/i.test(s);
}

// 從已儲存的照片網址反推 Google Drive 檔案 ID（下架撤銷權限用）
function extractDriveFileId(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  let m = s.match(/lh3\.googleusercontent\.com\/d\/([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  m = s.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  m = s.match(/drive\.google\.com\/(?:thumbnail|uc|open)\?[^#]*\bid=([A-Za-z0-9_-]+)/);
  return m ? m[1] : '';
}

// 安全解析經緯度數值（空值或非合法數字回傳 null）
function parseCoord(val) {
  if (val === '' || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

// Haversine 計算兩組經緯度的球面距離（公里）
function distanceKm(lat1, lng1, lat2, lng2) {
  const toRad = d => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
