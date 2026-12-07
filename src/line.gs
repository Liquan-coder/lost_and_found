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
  UrlFetchApp.fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + LINE_TOKEN },
    payload: JSON.stringify({ replyToken, messages }),
  });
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
  const card = {
    type: 'bubble',
    size: 'kilo',
    body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [
      { type: 'text', text: it.desc || '（沒有描述）', weight: 'bold', wrap: true },
      { type: 'text', text: `撿到：${it.foundAt}（${it.date}）`, size: 'sm', color: '#666666', wrap: true },
      { type: 'text', text: `保管：${it.keptAt}`, size: 'sm', color: '#666666', wrap: true },
      { type: 'text', text: `編號 ${it.id}`, size: 'xs', color: '#999999' },
    ]},
    footer: {
      type: 'box',
      layout: 'vertical',
      contents: [
        {
          type: 'button',
          style: 'secondary',
          height: 'sm',
          action: {
            type: 'postback',
            label: '我已領回這件',
            data: 'claim_ask:' + it.id,
          },
        },
      ],
    },
  };
  if (it.photo) {   // 有照片才放；證件沒有照片
    card.hero = { type: 'image', url: it.photo, size: 'full', aspectRatio: '1:1', aspectMode: 'cover' };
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
