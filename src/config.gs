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

const SHEET_NAME = '失物清單';
const STATUS_OPEN = '待認領';
const RECENT_COUNT = 10;           // 「最近失物」顯示幾件（LINE 輪播最多 12 張）
const SEARCH_TOP_N = 3;            // 查詢最多回傳幾件

const CLAUDE_MODEL = 'claude-opus-5-5';
const GEMINI_MODEL = 'gemini-flash-latest';   // 別名：Google 換新版前會 email 通知

const PHOTO_PROMPT =
`這是在校園撿到的物品照片。請用以下 JSON 格式回答，不要回傳其他文字：
{"category": "類別，例如 水壺、雨傘、耳機、錢包、證件、其他",
 "tags": ["顏色", "材質", "明顯特徵"，最多 5 個],
 "desc": "一句話公告，20 字以內，例如：藍色金屬保溫瓶，約 500ml",
 "isId": 照片是證件、信用卡，或看得到姓名、學號時為 true，否則 false}`;
