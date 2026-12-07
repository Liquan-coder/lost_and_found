// ==================== 後台管理監測網站（Web App）====================
// 直接跟 LINE Webhook 共用同一個 Apps Script 網頁應用程式網址：
// - POST 請求 → doPost() 處理 LINE 訊息
// - GET  請求 → doGet()  回傳後台監測網站 HTML

function doGet() {
  let out;
  try {
    out = HtmlService.createHtmlOutputFromFile('src/admin_ui');   // clasp push 的檔名
  } catch (err) {
    out = HtmlService.createHtmlOutputFromFile('admin_ui');       // 手動貼上 Apps Script 的檔名
  }
  return out
    .setTitle('AI 校園失物招領雷達｜後台管理監測')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// 供 Cloudflare Pages 等外部靜態前端呼叫的 JSON API（使用 text/plain POST 避開 CORS preflight）
function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function handleAdminApi(body) {
  try {
    switch (body.adminAction) {
      case 'authStatus':
        return jsonOut({ ok: true, data: adminAuthStatus() });
      case 'login':
        return jsonOut(adminLogin(body.password));
      case 'logout':
        return jsonOut(adminLogout(body.token));
      case 'changePassword':
        return jsonOut(adminChangePassword(body.token, body.currentPassword, body.newPassword));
      case 'dashboard':
        return jsonOut({ ok: true, data: adminGetDashboard(body.token) });
      case 'updateStatus':
        return jsonOut(adminUpdateItemStatus(body.token, body.id, body.status));
      default:
        return jsonOut({ ok: false, error: '未知的操作' });
    }
  } catch (err) {
    const msg = String(err && err.message || err);
    return jsonOut({ ok: false, error: msg, unauthorized: msg === 'UNAUTHORIZED' });
  }
}

// ---------- 登入驗證與密碼管理 ----------

function adminAuthStatus() {
  const pw = PROPS.getProperty('ADMIN_PASSWORD');
  return { configured: Boolean(pw && pw.trim()) };
}

function adminLogin(password) {
  const expected = PROPS.getProperty('ADMIN_PASSWORD');
  if (!expected || !expected.trim()) {
    return {
      ok: false,
      error: '尚未設定後台密碼。請到 Apps Script → 專案設定 → 指令碼屬性，新增 ADMIN_PASSWORD。',
    };
  }

  // 防暴力破解：15 分鐘內錯誤超過上限暫時鎖定
  const failKey = 'admin_login_fails';
  const fails = Number(CACHE.get(failKey) || 0);
  if (fails >= ADMIN_LOGIN_MAX_FAILS) {
    return { ok: false, error: '密碼錯誤次數過多，請 15 分鐘後再試。' };
  }

  if (String(password || '') !== expected) {
    CACHE.put(failKey, String(fails + 1), 15 * 60);
    const left = ADMIN_LOGIN_MAX_FAILS - (fails + 1);
    return {
      ok: false,
      error: left > 0 ? `密碼錯誤（還可嘗試 ${left} 次）` : '密碼錯誤次數過多，請 15 分鐘後再試。',
    };
  }

  CACHE.remove(failKey);
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  CACHE.put('admin_tok_' + token, '1', ADMIN_SESSION_SECONDS);
  return { ok: true, token };
}

function adminLogout(token) {
  if (token) CACHE.remove('admin_tok_' + token);
  return { ok: true };
}

function requireAdmin(token) {
  if (!token || CACHE.get('admin_tok_' + token) !== '1') {
    throw new Error('UNAUTHORIZED');
  }
  // 每次有效操作自動延長登入狀態
  CACHE.put('admin_tok_' + token, '1', ADMIN_SESSION_SECONDS);
}

function adminChangePassword(token, currentPassword, newPassword) {
  requireAdmin(token);
  const expected = PROPS.getProperty('ADMIN_PASSWORD');
  if (String(currentPassword || '') !== expected) {
    return { ok: false, error: '目前密碼不正確' };
  }
  const next = String(newPassword || '').trim();
  if (next.length < 6) {
    return { ok: false, error: '新密碼至少需要 6 個字元' };
  }
  PROPS.setProperty('ADMIN_PASSWORD', next);
  return { ok: true };
}

// ---------- 後台監測統計資料 ----------

function toValidDate(val) {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  return isNaN(d.getTime()) ? null : d;
}

function fmtDate(d, pattern) {
  if (!d) return '';
  return Utilities.formatDate(d, 'Asia/Taipei', pattern);
}

function adminGetDashboard(token) {
  requireAdmin(token);

  const ss = SpreadsheetApp.getActive();
  const now = new Date();
  const nowMs = now.getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  // 1. 準備最近 14 天趨勢槽位
  const trendMap = {};
  const dailyTrend = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(nowMs - i * dayMs);
    const key = fmtDate(d, 'yyyy-MM-dd');
    const bucket = { date: fmtDate(d, 'MM/dd'), key, found: 0, claimed: 0, queries: 0, matched: 0 };
    trendMap[key] = bucket;
    dailyTrend.push(bucket);
  }

  // 2. 讀取「失物清單」
  const itemSheet = ss.getSheetByName(SHEET_NAME);
  const itemRows = itemSheet && itemSheet.getLastRow() > 1
    ? itemSheet.getDataRange().getValues().slice(1)
    : [];

  let openCount = 0;
  let claimedCount = 0;
  let removedCount = 0;
  let overdueCount = 0;
  let claimDurationSumHours = 0;
  let claimDurationCount = 0;

  const finders = {};
  const claimers = {};
  const categoryMap = {};
  const foundAtMap = {};
  const keptAtMap = {};
  const items = [];

  itemRows.forEach(r => {
    const id = String(r[0] || '').trim();
    if (!id) return;

    const createdDate = toValidDate(r[1]);
    const claimedDate = toValidDate(r[11]);
    const category = String(r[2] || '未分類').trim() || '未分類';
    const tags = String(r[3] || '');
    const desc = String(r[4] || '');
    const foundAt = String(r[5] || '未填寫').trim() || '未填寫';
    const keptAt = String(r[6] || '未填寫').trim() || '未填寫';
    const photo = String(r[7] || '');
    const status = String(r[8] || STATUS_OPEN).trim();
    const finderId = String(r[9] || '').trim();
    const claimerId = String(r[10] || '').trim();

    const daysOpen = createdDate ? Math.max(0, Math.floor((nowMs - createdDate.getTime()) / dayMs)) : 0;
    const isOverdue = status === STATUS_OPEN && daysOpen >= OVERDUE_DAYS;

    if (status === STATUS_OPEN) {
      openCount++;
      if (isOverdue) overdueCount++;
    } else if (status === STATUS_CLAIMED) {
      claimedCount++;
      if (createdDate && claimedDate && claimedDate.getTime() >= createdDate.getTime()) {
        claimDurationSumHours += (claimedDate.getTime() - createdDate.getTime()) / (60 * 60 * 1000);
        claimDurationCount++;
      }
    } else if (status === STATUS_REMOVED) {
      removedCount++;
    }

    if (finderId) finders[finderId] = true;
    if (claimerId && claimerId !== 'ADMIN') claimers[claimerId] = true;

    // 有效件數才計入統計分佈與趨勢（排除已下架）
    if (status !== STATUS_REMOVED) {
      if (!categoryMap[category]) categoryMap[category] = { name: category, total: 0, open: 0, claimed: 0 };
      categoryMap[category].total++;
      if (status === STATUS_OPEN) categoryMap[category].open++;
      if (status === STATUS_CLAIMED) categoryMap[category].claimed++;

      foundAtMap[foundAt] = (foundAtMap[foundAt] || 0) + 1;

      if (!keptAtMap[keptAt]) keptAtMap[keptAt] = { name: keptAt, open: 0, total: 0 };
      keptAtMap[keptAt].total++;
      if (status === STATUS_OPEN) keptAtMap[keptAt].open++;

      if (createdDate) {
        const k = fmtDate(createdDate, 'yyyy-MM-dd');
        if (trendMap[k]) trendMap[k].found++;
      }
      if (status === STATUS_CLAIMED && claimedDate) {
        const ck = fmtDate(claimedDate, 'yyyy-MM-dd');
        if (trendMap[ck]) trendMap[ck].claimed++;
      }
    }

    items.push({
      id,
      date: fmtDate(createdDate, 'yyyy/MM/dd HH:mm'),
      dateShort: fmtDate(createdDate, 'MM/dd'),
      daysOpen,
      isOverdue,
      category,
      tags,
      desc,
      foundAt,
      keptAt,
      photo,
      status,
      finderId,
      claimerId,
      claimedAt: fmtDate(claimedDate, 'yyyy/MM/dd HH:mm'),
    });
  });

  // 3. 讀取「查詢紀錄」
  const logSheet = ss.getSheetByName(QUERY_LOG_SHEET);
  const logRows = logSheet && logSheet.getLastRow() > 1
    ? logSheet.getDataRange().getValues().slice(1)
    : [];

  let totalQueries = 0;
  let matchedQueries = 0;
  const searchers = {};
  const queries = [];

  logRows.forEach(r => {
    const t = toValidDate(r[0]);
    const userId = String(r[1] || '').trim();
    const rawQuery = String(r[2] || '');
    const mergedQuery = String(r[3] || '');
    const count = Number(r[4] || 0);
    const matchedIds = String(r[5] || '');
    const matched = String(r[6] || '') === '是' || count > 0;

    if (!t && !rawQuery) return;
    totalQueries++;
    if (matched) matchedQueries++;
    if (userId) searchers[userId] = true;

    if (t) {
      const k = fmtDate(t, 'yyyy-MM-dd');
      if (trendMap[k]) {
        trendMap[k].queries++;
        if (matched) trendMap[k].matched++;
      }
    }

    queries.push({
      time: fmtDate(t, 'MM/dd HH:mm'),
      userId,
      rawQuery,
      mergedQuery,
      count,
      matchedIds,
      matched,
    });
  });

  const allUsers = Object.assign({}, finders, claimers, searchers);
  const activeTotal = openCount + claimedCount;
  const claimRate = activeTotal > 0 ? Math.round((claimedCount / activeTotal) * 1000) / 10 : null;
  const matchRate = totalQueries > 0 ? Math.round((matchedQueries / totalQueries) * 1000) / 10 : null;
  const avgClaimHours = claimDurationCount > 0
    ? Math.round((claimDurationSumHours / claimDurationCount) * 10) / 10
    : null;

  const byCategory = Object.keys(categoryMap)
    .map(k => categoryMap[k])
    .sort((a, b) => b.total - a.total);

  const byFoundAt = Object.keys(foundAtMap)
    .map(name => ({ name, count: foundAtMap[name] }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const byKeptAt = Object.keys(keptAtMap)
    .map(k => keptAtMap[k])
    .sort((a, b) => b.open - a.open || b.total - a.total)
    .slice(0, 8);

  return {
    summary: {
      totalItems: activeTotal,
      openCount,
      claimedCount,
      removedCount,
      overdueCount,
      overdueDays: OVERDUE_DAYS,
      claimRate,
      avgClaimHours,
      totalQueries,
      matchedQueries,
      matchRate,
      uniqueUsers: Object.keys(allUsers).length,
      uniqueFinders: Object.keys(finders).length,
      uniqueClaimers: Object.keys(claimers).length,
      uniqueSearchers: Object.keys(searchers).length,
      aiProvider: AI_PROVIDER,
      aiModel: AI_PROVIDER === 'claude' ? CLAUDE_MODEL : GEMINI_MODEL,
      generatedAt: fmtDate(now, 'yyyy/MM/dd HH:mm:ss'),
    },
    dailyTrend,
    byCategory,
    byFoundAt,
    byKeptAt,
    items: items.reverse(),                 // 最新的排前面
    queries: queries.slice(-150).reverse(), // 最近 150 筆查詢，最新的排前面
  };
}

// ---------- 後台管理操作：手動修改失物狀態 ----------

function adminUpdateItemStatus(token, id, newStatus) {
  requireAdmin(token);
  const allowed = [STATUS_OPEN, STATUS_CLAIMED, STATUS_REMOVED];
  if (!allowed.includes(newStatus)) {
    return { ok: false, error: '不支援的狀態：' + newStatus };
  }

  const hit = findItemRow(String(id || ''));
  if (!hit) return { ok: false, error: '找不到編號 ' + id };

  const { sheet, rowNum, row } = hit;
  if (sheet.getRange(1, 11).getValue() === '') sheet.getRange(1, 11).setValue('領回者');
  if (sheet.getRange(1, 12).getValue() === '') sheet.getRange(1, 12).setValue('領回時間');

  sheet.getRange(rowNum, 9).setValue(newStatus);
  if (newStatus === STATUS_CLAIMED) {
    const existingClaimer = String(row[10] || '').trim();
    const existingTime = row[11];
    sheet.getRange(rowNum, 11, 1, 2).setValues([[
      existingClaimer || 'ADMIN',
      existingTime || new Date(),
    ]]);
  } else if (newStatus === STATUS_OPEN) {
    // 恢復待認領時清掉領回紀錄（例如失主誤按時由管理員還原）
    sheet.getRange(rowNum, 11, 1, 2).setValues([['', '']]);
  }
  return { ok: true, id, status: newStatus };
}
