// 呼叫 Claude API，回傳文字回覆
// content 可以是一段文字，或是 [圖片, 文字] 的陣列
function askClaude(content) {
  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-api-key': CLAUDE_KEY,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    payload: JSON.stringify({
      model: CLAUDE_MODEL,
      max_tokens: 4000,
      output_config: { effort: 'low' },   // 看照片、比對都是簡單任務，用 low 比較快也比較省
      fallbacks: 'default',               // 如果 AI 拒答，自動換另一個模型回答
      messages: [{ role: 'user', content }],
    }),
  });

  const data = JSON.parse(res.getContentText());
  if (data.stop_reason === 'refusal') return '';
  const textBlock = data.content.find(b => b.type === 'text');   // 回應裡有多種區塊，只拿文字
  return textBlock ? textBlock.text : '';
}
