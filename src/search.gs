// 讀出所有「待認領」的失物，依登記順序（舊 → 新）
function getOpenItems() {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  return sheet.getDataRange().getValues().slice(1)   // 跳過標題列
    .filter(r => r[8] === STATUS_OPEN)
    .map(r => ({
      id: String(r[0]),
      date: Utilities.formatDate(new Date(r[1]), 'Asia/Taipei', 'MM/dd'),
      tags: String(r[3]),
      desc: String(r[4]),
      foundAt: String(r[5]),
      keptAt: String(r[6]),
      photo: String(r[7]),
    }));
}

// 失主打一句話 → AI 比對 → 回覆最像的幾件
function searchLostItem(query) {
  const items = getOpenItems();
  if (items.length === 0) return [textMsg('目前沒有待認領的失物')];

  const forAI = items.map(({ photo, ...rest }) => rest);   // 照片網址不用給 AI，省 token
  const prompt =
`你是校園失物招領助理。失主的描述是：「${query}」

以下是目前待認領的失物清單（JSON）：
${JSON.stringify(forAI)}

請判斷哪些失物可能是失主掉的。用詞不同但可能是同一個東西也要算，例如「保溫杯」和「水壺」。
地點和日期可以參考，但失主的描述可能不精確，不要因為地點不完全一樣就排除。
失主可能用中文以外的語言描述（例如英文），請一樣根據意思比對。
只回傳最多 ${SEARCH_TOP_N} 個編號的 JSON 陣列，最像的排前面，例如 ["F003","F001"]。
沒有可能的就回傳 []。不要回傳其他文字。`;

  let ids = [];
  try {
    ids = JSON.parse(askAI(prompt).match(/\[.*\]/s)[0]);
  } catch (err) {
    ids = [];
  }

  // 只保留清單裡真的存在的編號，避免 AI 編出不存在的東西
  const found = ids.map(id => items.find(it => it.id === id)).filter(Boolean);
  if (found.length === 0) {
    return [textMsg('沒有找到相符的失物。可以點「最近失物」自己看看照片。')];
  }
  return [textMsg(`找到 ${found.length} 件可能是你的東西，左右滑動看照片：`), carousel(found)];
}

// 最新的幾件失物，新的排前面
function browseRecent() {
  const items = getOpenItems().slice(-RECENT_COUNT).reverse();
  if (items.length === 0) return [textMsg('目前沒有待認領的失物')];
  return [textMsg('最近待認領的失物，左右滑動看：'), carousel(items)];
}
