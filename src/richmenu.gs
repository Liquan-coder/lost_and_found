// 一鍵建立並套用 3 格圖文選單（在 Apps Script 編輯器選 setupRichMenu 按「執行」一次即可）
function setupRichMenu() {
  if (!LINE_TOKEN) throw new Error('還沒設定指令碼屬性：LINE_TOKEN');

  const auth = { Authorization: 'Bearer ' + LINE_TOKEN };

  // 1. 清除舊的同名圖文選單，避免重複堆積
  const listRes = UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu/list', {
    method: 'get',
    headers: auth,
  });
  const existing = JSON.parse(listRes.getContentText()).richmenus || [];
  existing
    .filter(m => m.name === 'lost-and-found-menu')
    .forEach(m => {
      UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu/' + m.richMenuId, {
        method: 'delete',
        headers: auth,
        muteHttpExceptions: true,
      });
    });

  // 2. 建立 2500x843 三格圖文選單
  const createRes = UrlFetchApp.fetch('https://api.line.me/v2/bot/richmenu', {
    method: 'post',
    contentType: 'application/json',
    headers: auth,
    payload: JSON.stringify({
      size: { width: 2500, height: 843 },
      selected: true,
      name: 'lost-and-found-menu',
      chatBarText: '失物招領選單',
      areas: [
        {
          bounds: { x: 0, y: 0, width: 833, height: 843 },
          action: { type: 'message', text: '我撿到東西' },
        },
        {
          bounds: { x: 833, y: 0, width: 834, height: 843 },
          action: { type: 'message', text: '我在找東西' },
        },
        {
          bounds: { x: 1667, y: 0, width: 833, height: 843 },
          action: { type: 'message', text: '最近失物' },
        },
      ],
    }),
  });
  const richMenuId = JSON.parse(createRes.getContentText()).richMenuId;
  Logger.log('已建立圖文選單：' + richMenuId);

  // 3. 上傳選單圖片（注意網址是 api-data；圖片放 .html 避免 V8 編譯過大字串）
  const imgBase64 = HtmlService.createHtmlOutputFromFile('src/richmenu_img')
    .getContent()
    .replace(/\s+/g, '');
  UrlFetchApp.fetch('https://api-data.line.me/v2/bot/richmenu/' + richMenuId + '/content', {
    method: 'post',
    contentType: 'image/jpeg',
    headers: auth,
    payload: Utilities.base64Decode(imgBase64),
  });
  Logger.log('已上傳圖片');

  // 4. 設為所有使用者的預設圖文選單
  UrlFetchApp.fetch('https://api.line.me/v2/bot/user/all/richmenu/' + richMenuId, {
    method: 'post',
    headers: auth,
  });
  Logger.log('✅ 圖文選單已套用完成！重開 LINE 聊天室就會看到。');
}
