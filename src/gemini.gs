// 壓低／關閉思考模式以加速回覆（自動相容 Gemini 3+ 與 Gemini 2.5，結果快取 6 小時）
const GEMINI_THINK_CONFIGS = {
  level: { thinkingLevel: 'minimal' },
  budget: { thinkingBudget: 0 },
  none: null,
};

function fetchGemini(parts, mode) {
  const generationConfig = { responseMimeType: 'application/json' };
  const tc = GEMINI_THINK_CONFIGS[mode];
  if (tc) generationConfig.thinkingConfig = tc;

  return UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODEL + ':generateContent',
    {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': GEMINI_KEY },
      muteHttpExceptions: true,
      payload: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig,
      }),
    });
}

// 呼叫 Gemini API，回傳文字回覆
// content 用跟 askClaude 一樣的格式：一段文字，或 [圖片, 文字] 的陣列
function askGemini(content) {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content;

  // Claude 格式 → Gemini 格式
  const parts = blocks.map(b => b.type === 'image'
    ? { inlineData: { mimeType: b.source.media_type, data: b.source.data } }
    : { text: b.text });

  const cached = CACHE.get('gemini_think_mode');
  const order = ['level', 'budget', 'none'];
  const modes = cached && cached in GEMINI_THINK_CONFIGS
    ? [cached, ...order.filter(m => m !== cached)]
    : order;

  let res;
  for (const mode of modes) {
    res = fetchGemini(parts, mode);
    if (res.getResponseCode() !== 400) {
      if (res.getResponseCode() < 300 && mode !== cached) {
        CACHE.put('gemini_think_mode', mode, 21600);
      }
      break;
    }
  }
  if (res.getResponseCode() >= 300) {
    throw new Error('Gemini API ' + res.getResponseCode() + ': ' + res.getContentText());
  }

  const data = JSON.parse(res.getContentText());
  if (data.promptFeedback && data.promptFeedback.blockReason) return '';   // 被安全機制擋下

  const cand = (data.candidates || [])[0];
  if (!cand || !cand.content || !cand.content.parts) return '';
  return cand.content.parts
    .filter(p => p.text && !p.thought)   // 跳過模型的「思考」片段，只拿答案
    .map(p => p.text)
    .join('');
}
