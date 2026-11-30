// 呼叫 Gemini API，回傳文字回覆
// content 用跟 askClaude 一樣的格式：一段文字，或 [圖片, 文字] 的陣列
function askGemini(content) {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content;

  // Claude 格式 → Gemini 格式
  const parts = blocks.map(b => b.type === 'image'
    ? { inlineData: { mimeType: b.source.media_type, data: b.source.data } }
    : { text: b.text });

  const res = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' + GEMINI_MODEL + ':generateContent',
    {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': GEMINI_KEY },
      payload: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { responseMimeType: 'application/json' },   // 兩個用途都要 JSON
      }),
    });

  const data = JSON.parse(res.getContentText());
  if (data.promptFeedback && data.promptFeedback.blockReason) return '';   // 被安全機制擋下

  const cand = (data.candidates || [])[0];
  if (!cand || !cand.content || !cand.content.parts) return '';
  return cand.content.parts
    .filter(p => p.text && !p.thought)   // 跳過模型的「思考」片段，只拿答案
    .map(p => p.text)
    .join('');
}
