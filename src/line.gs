function textMsg(text) {
  return { type: 'text', text };
}

// 附帶底部快速按鈕的文字訊息（點完按鈕就會消失）
function quickReplyMsg(text, actions) {
  return {
    type: 'text',
    text,
    quickReply: {
      items: actions.map(action => ({ type: 'action', action })),
    },
  };
}

// 顯示「正在輸入中…」載入動畫（僅 1 對 1 聊天支援，回覆訊息時自動消失）
function showLoading(userId, seconds) {
  try {
    UrlFetchApp.fetch('https://api.line.me/v2/bot/chat/loading/start', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + LINE_TOKEN },
      muteHttpExceptions: true,
      payload: JSON.stringify({ chatId: userId, loadingSeconds: seconds || 20 }),
    });
  } catch (err) {
    // 動畫失敗不影響主流程
  }
}

// 回覆使用者（一次最多 5 則訊息）
function replyLine(replyToken, messages) {
  const res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + LINE_TOKEN },
    muteHttpExceptions: true,
    payload: JSON.stringify({ replyToken, messages }),
  });
  const code = res.getResponseCode();
  if (code >= 300) {
    throw new Error('LINE reply API ' + code + ': ' + res.getContentText());
  }
}

// 下載使用者傳來的照片（注意網址是 api-data，不是 api）
function downloadLineImage(messageId) {
  return UrlFetchApp.fetch(
    'https://api-data.line.me/v2/bot/message/' + messageId + '/content',
    { headers: { Authorization: 'Bearer ' + LINE_TOKEN } }
  ).getBlob();
}

// 一件失物 = 一張卡片
function itemCard(it) {
  const desc = String(it.desc || '').trim() || '（沒有描述）';
  const foundAt = String(it.foundAt || '').trim() || '未填寫';
  const keptAt = String(it.keptAt || '').trim() || '未填寫';
  const dateText = String(it.date || '').trim() || '—';
  const idText = String(it.id || '').trim() || '—';
  const keptLine = keptAt === KEPT_IN_PLACE ? '位置：仍在原地' : `保管：${keptAt}`;

  const bodyContents = [
    { type: 'text', text: desc, weight: 'bold', wrap: true },
    { type: 'text', text: `撿到：${foundAt}（${dateText}）`, size: 'sm', color: '#666666', wrap: true },
    { type: 'text', text: keptLine, size: 'sm', color: '#666666', wrap: true },
  ];
  if (it.distanceM != null) {
    bodyContents.push({
      type: 'text',
      text: `距離：約 ${it.distanceM} 公尺`,
      size: 'xs',
      color: '#0f766e',
      weight: 'bold',
    });
  }
  bodyContents.push({ type: 'text', text: `編號 ${idText}`, size: 'xs', color: '#999999' });

  const footerContents = [];
  if (it.lat != null && it.lng != null && it.category !== '證件') {
    footerContents.push({
      type: 'button',
      style: 'link',
      height: 'sm',
      action: {
        type: 'uri',
        label: '📍 在地圖上看位置',
        uri: `https://www.google.com/maps/search/?api=1&query=${it.lat},${it.lng}`,
      },
    });
  }
  footerContents.push({
    type: 'button',
    style: 'secondary',
    height: 'sm',
    action: {
      type: 'postback',
      label: '我已領回這件',
      data: 'claim_ask:' + idText,
    },
  });

  const card = {
    type: 'bubble',
    size: 'kilo',
    body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: bodyContents },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'xs',
      contents: footerContents,
    },
  };
  if (isValidHttpsUrl(it.photo)) {   // 只放合法 HTTPS 圖片網址，避免壞連結讓整組卡片被 LINE 拒收
    card.hero = { type: 'image', url: it.photo.trim(), size: 'full', aspectRatio: '1:1', aspectMode: 'cover' };
  }
  return card;
}

// 多張卡片 → 可以左右滑的輪播（最多 12 張）
function carousel(items) {
  return {
    type: 'flex',
    altText: '失物清單',
    contents: { type: 'carousel', contents: items.slice(0, 12).map(itemCard) },
  };
}
