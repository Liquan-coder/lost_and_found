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
// 10 分鐘內的上一次查詢會一起給 AI，讓「在綜合107」這種補充能接上前一句
function searchLostItem(userId, query) {
  const items = getOpenItems();
  if (items.length === 0) {
    logSearchQuery(userId, query, query, []);
    return [textMsg('目前沒有待認領的失物')];
  }

  const prev = CACHE.get('query_' + userId);           // 上一次查詢（合併後的完整描述）
  const ask = prev
    ? `失主剛才說：「${prev}」
這次又說：「${query}」
如果這次是在補充剛才那件東西（例如補地點、顏色、時間），就把兩句合起來看；
如果這次是在找另一樣東西，就只看這次。`
    : `失主的描述是：「${query}」`;

  const forAI = items.map(({ photo, ...rest }) => rest);   // 照片網址不用給 AI，省 token
  const prompt =
`你是校園失物招領助理。${ask}

以下是目前待認領的失物清單（JSON）：
${JSON.stringify(forAI)}

請判斷哪些失物可能是失主掉的。用詞不同但可能是同一個東西也要算，例如「保溫杯」和「水壺」。
地點和日期可以參考，但失主的描述可能不精確，不要因為地點不完全一樣就排除。
校園地點有這些別稱，指的是同一個地方：
${CAMPUS_ALIASES}
失主可能用中文以外的語言描述（例如英文），請一樣根據意思比對。
請用以下 JSON 格式回答，不要回傳其他文字：
{"query": "失主現在要找的東西，整理成一句完整描述，例如：在綜合107掉的黑色耳機",
 "ids": [最多 ${SEARCH_TOP_N} 個編號，最像的排前面，例如 "F003", "F001"；沒有可能的就是空陣列]}`;

  let ids = [];
  let merged = query;                                   // AI 沒回好的話，就只記這一句
  try {
    const ans = JSON.parse(askAI(prompt).match(/\{[\s\S]*\}/)[0]);
    if (Array.isArray(ans.ids)) ids = ans.ids;
    if (ans.query) merged = String(ans.query);
  } catch (err) {
    ids = [];
  }
  CACHE.put('query_' + userId, merged, QUERY_MEMORY_SECONDS);

  // 只保留清單裡真的存在的編號，避免 AI 編出不存在的東西
  const found = ids.map(id => items.find(it => it.id === id)).filter(Boolean);
  logSearchQuery(userId, query, merged, found);
  const understood = `（你在找：${merged}）`;           // 讓失主看到 AI 怎麼理解，合錯了能馬上發現
  if (found.length === 0) {
    return [textMsg(`沒有找到相符的失物。${understood}\n可以點「最近失物」自己看看照片。`)];
  }
  return [
    textMsg(`找到 ${found.length} 件可能是你的東西，左右滑動看照片：\n${understood}`),
    carousel(found),
  ];
}

// 最新的幾件失物，新的排前面
function browseRecent() {
  const items = getOpenItems().slice(-RECENT_COUNT).reverse();
  if (items.length === 0) return [textMsg('目前沒有待認領的失物')];
  return [textMsg('最近待認領的失物，左右滑動看：'), carousel(items)];
}

// 依編號找試算表裡的對應列
function findItemRow(id) {
  const sheet = SpreadsheetApp.getActive().getSheetByName(SHEET_NAME);
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === id) {
      return { sheet, rowNum: i + 1, row: rows[i] };
    }
  }
  return null;
}

// 點了卡片的「我已領回這件」→ 先問一次確認，避免看到照片就手滑按掉
function askConfirmClaim(id) {
  const hit = findItemRow(id);
  if (!hit) return [textMsg(`找不到編號 ${id} 的資料`)];
  if (hit.row[8] !== STATUS_OPEN) {
    return [textMsg(`這件（${id}）已經標記為「${hit.row[8]}」囉`)];
  }

  const desc = String(hit.row[4] || '這件物品');
  const keptAt = String(hit.row[6] || '保管處');
  return [quickReplyMsg(
    `確定你已經從「${keptAt}」領回 ${id}（${desc}）了嗎？\n（請在實際拿到東西後再按確認喔）`,
    [
      { type: 'postback', label: '確定已領回', data: 'claim_ok:' + id, displayText: '確定已領回' },
      { type: 'postback', label: '還沒，先取消', data: 'claim_cancel', displayText: '還沒，先取消' },
    ]
  )];
}

// 確認領回 → 更新狀態為「已領回」，並記錄領回者 userId 與時間
function confirmClaim(userId, id) {
  const hit = findItemRow(id);
  if (!hit) return [textMsg(`找不到編號 ${id} 的資料`)];
  if (hit.row[8] !== STATUS_OPEN) {
    return [textMsg(`這件（${id}）已經標記為「${hit.row[8]}」囉`)];
  }

  const { sheet, rowNum } = hit;
  if (sheet.getRange(1, 11).getValue() === '') sheet.getRange(1, 11).setValue('領回者');
  if (sheet.getRange(1, 12).getValue() === '') sheet.getRange(1, 12).setValue('領回時間');

  sheet.getRange(rowNum, 9).setValue(STATUS_CLAIMED);
  sheet.getRange(rowNum, 11, 1, 2).setValues([[userId || '', new Date()]]);
  return [textMsg(`已將 ${id} 標記為「${STATUS_CLAIMED}」，太好了找到東西了！`)];
}

// 紀錄每次 AI 查詢結果到「查詢紀錄」工作表（失敗時不影響主流程）
function logSearchQuery(userId, rawQuery, mergedQuery, found) {
  try {
    const ss = SpreadsheetApp.getActive();
    let sheet = ss.getSheetByName(QUERY_LOG_SHEET);
    if (!sheet) {
      sheet = ss.insertSheet(QUERY_LOG_SHEET);
      sheet.appendRow(['時間', '查詢者', '原始輸入', 'AI 整理描述', '候選數', '命中編號', '是否命中']);
      sheet.setFrozenRows(1);
    }
    const matchedIds = found.map(it => it.id).join(', ');
    sheet.appendRow([
      new Date(),
      userId || '',
      rawQuery,
      mergedQuery,
      found.length,
      matchedIds,
      found.length > 0 ? '是' : '否',
    ]);
  } catch (err) {
    console.error('logSearchQuery failed:', err);
  }
}
