// 第一次使用前，在編輯器選這個函式按「執行」一次：建立照片資料夾，並觸發授權
function setup() {
  // 1. 工作表「失物清單」＋標題列（已經有就跳過）
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.getSheets()[0].getLastRow() === 0
      ? ss.getSheets()[0].setName(SHEET_NAME)   // 新試算表的空白第一頁直接改名
      : ss.insertSheet(SHEET_NAME);
  }
  const headers = ['編號', '日期', '類別', '標籤', '公告', '撿到地點', '保管處', '照片', '狀態', '登記者', '領回者', '領回時間', '緯度', '經度'];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  } else {
    // 舊試算表補上後來新增的欄位標題（登記者、領回者、領回時間）
    headers.forEach((name, idx) => {
      if (sheet.getRange(1, idx + 1).getValue() === '') {
        sheet.getRange(1, idx + 1).setValue(name);
      }
    });
  }

  // 1b. 工作表「查詢紀錄」＋標題列（供後台統計 AI 配對率與檢視查詢紀錄）
  let logSheet = ss.getSheetByName(QUERY_LOG_SHEET);
  if (!logSheet) logSheet = ss.insertSheet(QUERY_LOG_SHEET);
  const logHeaders = ['時間', '查詢者', '原始輸入', 'AI 整理描述', '候選數', '命中編號', '是否命中'];
  if (logSheet.getLastRow() === 0) {
    logSheet.appendRow(logHeaders);
    logSheet.setFrozenRows(1);
  }

  // 2. 照片資料夾（已經建過就不重建，避免重複執行時多出好幾個資料夾）
  let folderId = PROPS.getProperty('FOLDER_ID');
  if (!folderId) {
    folderId = DriveApp.createFolder('失物照片').getId();
    PROPS.setProperty('FOLDER_ID', folderId);
  }

  // 3. 測試帳號能不能「知道連結的人都能看」（學校帳號常被擋，擋了 LINE 卡片就沒照片）
  const test = DriveApp.getFolderById(folderId).createFile('分享測試.txt', 'test');
  try {
    test.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    Logger.log(test.getSharingAccess() === DriveApp.Access.ANYONE_WITH_LINK
      ? '✅ 照片可以公開分享'
      : '❌ 照片無法公開分享：這個帳號擋住了，LINE 卡片會沒有照片');
  } catch (err) {
    Logger.log('❌ 照片無法公開分享：' + err.message);
  }
  test.setTrashed(true);

  // 4. 提醒還沒填的金鑰與後台密碼
  ['LINE_TOKEN', AI_PROVIDER === 'claude' ? 'CLAUDE_KEY' : 'GEMINI_KEY', 'ADMIN_PASSWORD'].forEach(k => {
    if (!PROPS.getProperty(k)) Logger.log('⚠️ 還沒設定指令碼屬性：' + k);
  });
  if (!PROPS.getProperty('WEBHOOK_SECRET')) {
    Logger.log('💡 建議設定指令碼屬性 WEBHOOK_SECRET，並將 LINE Webhook URL 改為「部署網址?secret=該密鑰」防止偽造請求');
  }
  Logger.log('完成，資料夾 ID：' + folderId);
}

// LINE 每收到一則訊息或按鈕點擊，或後台網站呼叫 API，就會呼叫這裡
function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    console.error('Invalid JSON in doPost:', err);
    return;
  }

  if (body && body.adminAction) {
    return handleAdminApi(body);   // Cloudflare Pages 等外部前端呼叫的後台 JSON API
  }

  // 若已設定 WEBHOOK_SECRET，驗證 LINE Webhook URL 上的 ?secret=...，防止外部從後台網址偽造 LINE 請求
  const webhookSecret = (PROPS.getProperty('WEBHOOK_SECRET') || '').trim();
  if (webhookSecret) {
    const provided = e && e.parameter ? String(e.parameter.secret || '') : '';
    if (provided !== webhookSecret) {
      console.warn('Rejected LINE webhook request: invalid or missing secret');
      return;
    }
  }

  const events = Array.isArray(body && body.events) ? body.events : [];
  for (const event of events) {
    handleLineEvent(event);
  }
  // 注意：LINE Webhook 不可回傳 ContentService（Apps Script 會回 302 轉址導致 LINE Verify 失敗）；
  // 不回傳任何值才會直接回應 HTTP 200。
}

const MENU_COMMANDS = ['我撿到東西', '我在找東西', '最近失物'];
const HELP_RE = /^(說明|幫助|使用說明|怎麼用|功能|教學|指令|選單|help|\?|？)$/i;
const CHITCHAT_RE = /^(嗨+|哈囉+|你好+|您好+|早安|午安|晚安|安安|在嗎|有人嗎|hi+|hello+|hey+|謝謝|感謝|謝啦|感恩|3q|thanks?|ok|好|好的|收到|讚|棒|測試|test)[!！~～。.\s]*$/i;

function welcomeMsg() {
  return [quickReplyMsg(
    '歡迎使用「AI 校園失物招領雷達」！\n\n' +
    '你可以這樣使用：\n' +
    '📸 撿到東西：直接拍物品照片傳給我，再回覆地點即可登記\n' +
    '🔍 找東西：直接打一句話描述你掉的東西（例如：昨天在圖資掉了黑色雨傘）\n' +
    '📋 逛清單：點「最近失物」看最新待認領物品',
    [
      { type: 'message', label: '我撿到東西', text: '我撿到東西' },
      { type: 'message', label: '我在找東西', text: '我在找東西' },
      { type: 'message', label: '最近失物', text: '最近失物' },
    ]
  )];
}

function runMenuCommand(userId, cmd) {
  if (cmd === '最近失物') return browseRecent(1);
  if (cmd === '我撿到東西') return [textMsg('請直接拍照傳給我')];
  if (cmd === '我在找東西') {
    CACHE.remove('query_' + userId);                    // 按這顆 = 重新開始找，忘掉上一次查詢
    return [quickReplyMsg(
      '請用一句話描述你掉的東西，例如：昨天在理學院掉了藍色水壺\n（也可以點下方直接找某個地點附近的失物）',
      [{ type: 'location', label: '📍 找某地點附近的失物' }]
    )];
  }
  return null;
}

// 處理單一 LINE 事件（獨立錯誤隔離，避免一則失敗影響同批其他事件）
function handleLineEvent(event) {
  if (!event || !event.replyToken) return;

  // 新加入好友（或解除封鎖）→ 傳送簡短使用說明
  if (event.type === 'follow') {
    try {
      replyLine(event.replyToken, welcomeMsg());
    } catch (err) {
      console.error('follow replyLine error:', err);
    }
    return;
  }

  if (event.type !== 'message' && event.type !== 'postback') return;

  const userId = event.source && event.source.userId ? String(event.source.userId) : '';
  if (!userId) return;

  // 需要讀寫試算表或呼叫 AI 的操作先顯示「正在輸入中…」動畫
  const msgText = event.type === 'message' && event.message && event.message.type === 'text'
    ? event.message.text.trim()
    : '';
  const isInstantText = Boolean(msgText) && (
    ['我撿到東西', '我在找東西', '取消'].includes(msgText) ||
    HELP_RE.test(msgText) ||
    CHITCHAT_RE.test(msgText)
  );
  const pbData = event.type === 'postback' ? String((event.postback && event.postback.data) || '') : '';
  const needsLoading = event.type === 'postback'
    ? !['claim_cancel', 'withdraw_cancel'].includes(pbData)
    : Boolean(event.message && (
        event.message.type === 'image' ||
        event.message.type === 'location' ||
        (event.message.type === 'text' && !isInstantText)
      ));
  if (event.source && event.source.type === 'user' && needsLoading) {
    showLoading(userId, 20);
  }

  let messages;
  try {
    messages = event.type === 'postback'
      ? routePostback(userId, pbData)
      : route(userId, event.message);
  } catch (err) {
    console.error('handleLineEvent route error:', err);
    messages = [textMsg('系統暫時忙碌，請稍後再試一次')];
  }

  try {
    replyLine(event.replyToken, messages);
  } catch (err) {
    console.error('replyLine error:', err);
    try {
      replyLine(event.replyToken, [textMsg('系統回覆時發生異常，請稍後再試一次')]);
    } catch (fallbackErr) {
      console.error('replyLine fallback error:', fallbackErr);
    }
  }
}

// 處理卡片按鈕與確認按鈕（postback）
function routePostback(userId, data) {
  if (data === 'claim_cancel') {
    return [textMsg('已取消，這件失物會繼續保留在待認領清單中')];
  }
  if (data.startsWith('claim_ask:')) {
    return askConfirmClaim(userId, data.slice('claim_ask:'.length));
  }
  if (data.startsWith('claim_ok:')) {
    return confirmClaim(userId, data.slice('claim_ok:'.length));
  }
  if (data === 'withdraw_cancel') {
    return [textMsg('已保留這筆登記，沒有變動喔')];
  }
  if (data.startsWith('withdraw_ask:')) {
    return askConfirmWithdraw(userId, data.slice('withdraw_ask:'.length));
  }
  if (data.startsWith('withdraw_ok:')) {
    return confirmWithdraw(userId, data.slice('withdraw_ok:'.length));
  }
  if (data === 'loc_done') {
    return finishLocationQuick(userId);
  }
  if (data.startsWith('recent_page:')) {
    return browseRecent(Number(data.slice('recent_page:'.length)));
  }
  if (data.startsWith('cancel_and:')) {
    const cmd = data.slice('cancel_and:'.length);
    CACHE.remove('pending_' + userId);
    const res = runMenuCommand(userId, cmd);
    return res || [textMsg('已取消登記')];
  }
  return [textMsg('這個操作已經過期，請重新查詢試試看')];
}

// 判斷這則訊息要交給哪個功能
function route(userId, msg) {
  if (msg.type === 'image') {
    return handleFoundPhoto(userId, msg.id);            // 傳照片 = 撿到東西
  }
  const pending = CACHE.get('pending_' + userId);       // 這個人是不是剛傳過照片？
  if (msg.type === 'location') {
    return pending
      ? handleFoundLocation(userId, JSON.parse(pending), msg)
      : searchNearbyItems(msg);                         // 沒在登記中傳定位 = 找附近失物
  }
  if (msg.type !== 'text') {
    return [textMsg('請傳照片回報撿到的東西，或傳文字／位置找你掉的東西')];
  }

  const text = msg.text.trim();

  if (text === '取消') {
    CACHE.remove('pending_' + userId);
    CACHE.remove('query_' + userId);                    // 連查詢記憶一起清掉
    return [textMsg('已取消')];
  }
  if (pending) {
    const info = JSON.parse(pending);
    // 防止圖文選單按鈕被當成地點送去驗證而卡死
    if (MENU_COMMANDS.includes(text)) {
      return [quickReplyMsg(
        `你剛剛拍的「${info.desc || '物品'}」還沒填地點喔！\n` +
        `要繼續登記請直接回覆地點；不想登記了可以點下方放棄：`,
        [
          { type: 'postback', label: `放棄並${text}`, data: 'cancel_and:' + text, displayText: `放棄登記並${text}` },
          { type: 'message', label: '只取消登記', text: '取消' },
        ]
      )];
    }
    return finishUpload(userId, info, text);            // 剛傳過照片 → 這句是地點
  }

  const menuRes = runMenuCommand(userId, text);
  if (menuRes) return menuRes;

  if (HELP_RE.test(text)) return welcomeMsg();
  if (CHITCHAT_RE.test(text)) {
    return [quickReplyMsg(
      '哈囉！要找東西請直接描述物品（例如「昨天在圖資掉的黑色雨傘」）；撿到東西直接拍照傳給我就可以囉～',
      [
        { type: 'message', label: '我撿到東西', text: '我撿到東西' },
        { type: 'message', label: '我在找東西', text: '我在找東西' },
        { type: 'message', label: '最近失物', text: '最近失物' },
      ]
    )];
  }
  return searchLostItem(userId, text);                  // 其他文字 = 查詢
}
