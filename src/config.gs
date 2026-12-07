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
const PLACE_MAX_LENGTH = 30;       // 撿到地點、保管處各最多幾個字
const PLACE_MAX_TRIES = 5;         // 地點連續被退回幾次就取消這次登記（防一直亂打燒 AI 額度）

const SHEET_NAME = '失物清單';
const QUERY_LOG_SHEET = '查詢紀錄';
const STATUS_OPEN = '待認領';
const STATUS_CLAIMED = '已領回';
const STATUS_REMOVED = '已下架';
const OVERDUE_DAYS = 14;             // 超過幾天未認領視為逾期提醒
const ADMIN_SESSION_SECONDS = 6 * 60 * 60;   // 後台登入有效時間（6 小時）
const ADMIN_LOGIN_MAX_FAILS = 10;    // 15 分鐘內最多容許密碼錯誤次數
const RECENT_COUNT = 10;             // 「最近失物」顯示幾件（LINE 輪播最多 12 張）
const SEARCH_TOP_N = 3;            // 查詢最多回傳幾件
const QUERY_MEMORY_SECONDS = 10 * 60;   // 記住上一次查詢多久，這段時間內的補充會合併

// 學校名稱和位置：審核地點時告訴 AI，「附近」「很遠」才判斷得準
const SCHOOL_NAME = '國立高雄大學（高雄市楠梓區）';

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
