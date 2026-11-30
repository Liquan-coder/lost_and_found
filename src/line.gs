function textMsg(text) {
  return { type: 'text', text };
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
