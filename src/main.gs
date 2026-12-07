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
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['編號', '日期', '類別', '標籤', '公告', '撿到地點', '保管處', '照片', '狀態', '登記者']);
    sheet.setFrozenRows(1);
  }
  if (sheet.getRange(1, 10).getValue() === '') {
    sheet.getRange(1, 10).setValue('登記者');   // 舊試算表補上這一欄（管理端用來追查亂傳的人）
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

  // 4. 提醒還沒填的金鑰
  ['LINE_TOKEN', AI_PROVIDER === 'claude' ? 'CLAUDE_KEY' : 'GEMINI_KEY'].forEach(k => {
    if (!PROPS.getProperty(k)) Logger.log('⚠️ 還沒設定指令碼屬性：' + k);
  });
  Logger.log('完成，資料夾 ID：' + folderId);
}

// LINE 每收到一則訊息，就會呼叫這裡
function doPost(e) {
  const event = JSON.parse(e.postData.contents).events[0];
  if (!event || event.type !== 'message') return;   // 加好友、封鎖等事件先不處理

  // 需要讀寫試算表或呼叫 AI 的操作先顯示「正在輸入中…」動畫
  const msg = event.message;
  const needsLoading = msg.type === 'image' ||
    (msg.type === 'text' && !['我撿到東西', '我在找東西', '取消'].includes(msg.text.trim()));
  if (event.source.type === 'user' && needsLoading) {
    showLoading(event.source.userId, 20);
  }

  let messages;
  try {
    messages = route(event.source.userId, msg);
  } catch (err) {
    console.error(err);
    messages = [textMsg('系統暫時忙碌，請稍後再試一次')];
  }
  replyLine(event.replyToken, messages);
}

// 判斷這則訊息要交給哪個功能
function route(userId, msg) {
  if (msg.type === 'image') {
    return handleFoundPhoto(userId, msg.id);            // 傳照片 = 撿到東西
  }
  if (msg.type !== 'text') {
    return [textMsg('請傳照片回報撿到的東西，或傳文字描述你掉的東西')];
  }

  const text = msg.text.trim();
  const pending = CACHE.get('pending_' + userId);       // 這個人是不是剛傳過照片？

  if (text === '取消') {
    CACHE.remove('pending_' + userId);
    CACHE.remove('query_' + userId);                    // 連查詢記憶一起清掉
    return [textMsg('已取消')];
  }
  if (pending) {
    return finishUpload(userId, JSON.parse(pending), text);   // 剛傳過照片 → 這句是地點
  }
  if (text === '最近失物') return browseRecent();
  if (text === '我撿到東西') return [textMsg('請直接拍照傳給我')];
  if (text === '我在找東西') {
    CACHE.remove('query_' + userId);                    // 按這顆 = 重新開始找，忘掉上一次查詢
    return [textMsg('請用一句話描述你掉的東西，例如：昨天在理學院掉了藍色水壺')];
  }
  return searchLostItem(userId, text);                  // 其他文字 = 查詢
}
