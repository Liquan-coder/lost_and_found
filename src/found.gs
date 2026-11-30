// 拾獲者傳照片：下載 → AI 分析 → 暫存，等拾獲者回覆地點
function handleFoundPhoto(userId, messageId) {
  const blob = downloadLineImage(messageId);

  const answer = askAI([
    { type: 'image', source: {
        type: 'base64',
        media_type: blob.getContentType() || 'image/jpeg',
        data: Utilities.base64Encode(blob.getBytes()) } },
    { type: 'text', text: PHOTO_PROMPT },
  ]);

  let info;
  try {
    info = JSON.parse(answer.match(/\{[\s\S]*\}/)[0]);   // 從回覆中取出 {...}
  } catch (err) {
    return [textMsg('照片看不太清楚，請換個角度再拍一次')];
  }

  // 證件不存照片、不公開內容
  let photoUrl = '';
  if (info.isId) {
    info.desc = '撿到一張證件（內容不公開）';
    info.tags = ['證件'];
  } else {
    photoUrl = savePhoto(blob, messageId);
  }

  CACHE.put('pending_' + userId, JSON.stringify({ ...info, photoUrl }), PENDING_SECONDS);
  return [textMsg(
    `AI 判斷：${info.desc}\n標籤：${info.tags.join('、')}\n\n` +
    `請回覆「撿到地點／保管處」，例如：\n理學院3F／理學院系辦\n\n（輸入「取消」可以放棄）`)];
}

// 拾獲者回覆「撿到地點／保管處」→ 寫進試算表
function finishUpload(userId, info, text) {
  const parts = text.split(/[／/]/).map(s => s.trim());   // 全形、半形斜線都接受
  if (parts.length < 2 || !parts[0] || !parts[1]) {
    return [textMsg('格式不對，請用「撿到地點／保管處」回覆，例如：\n理學院3F／理學院系辦')];
  }

  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  const id = 'F' + String(sheet.getLastRow()).padStart(3, '0');   // 第 1 列是標題，剛好接續編號
  sheet.appendRow([
    id, new Date(), info.category, info.tags.join(', '),
    info.desc, parts[0], parts[1], info.photoUrl, STATUS_OPEN,
  ]);

  CACHE.remove('pending_' + userId);
  return [textMsg(`已登記為 ${id}，謝謝你！\n東西請放到：${parts[1]}`)];
}

// 存照片到雲端硬碟，回傳 LINE 讀得到的圖片網址
function savePhoto(blob, name) {
  const folder = DriveApp.getFolderById(PROPS.getProperty('FOLDER_ID'));
  const file = folder.createFile(blob.setName(name + '.jpg'));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  // 如果 LINE 卡片顯示不出照片，改成：
  // return 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1000';
  return 'https://lh3.googleusercontent.com/d/' + file.getId();
}
