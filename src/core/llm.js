'use strict';
/**
 * OpenAI 兼容接口客户端（DeepSeek / 通义千问 / Kimi / 智谱 / OpenAI / OpenRouter 等均可）。
 */

const PRESETS = {
  deepseek: { label: 'DeepSeek（推荐，便宜且中文好）', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  qwen: { label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  kimi: { label: 'Kimi（Moonshot）', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-32k' },
  zhipu: { label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  custom: { label: '自定义（OpenAI 兼容）', baseUrl: '', model: '' },
};

function extractJson(s) {
  if (!s) throw new Error('模型返回为空');
  let t = String(s).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch (_) { /* 继续尝试 */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('无法解析模型返回的 JSON');
}

async function chat(cfg, messages, { json = false, maxTokens = 3000, timeoutMs = 180000 } = {}) {
  if (!cfg.apiKey) throw new Error('尚未填写 API Key，请在「设置」中配置');
  if (!cfg.baseUrl || !cfg.model) throw new Error('请在「设置」中填写接口地址与模型名');
  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const body = { model: cfg.model, messages, temperature: 0.2, max_tokens: maxTokens, stream: false };
  if (json && cfg.jsonMode !== false) body.response_format = { type: 'json_object' };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify(body), signal: ctrl.signal,
    });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? '请求超时' : `网络错误：${e.message}`);
  } finally { clearTimeout(timer); }

  const raw = await res.text();
  if (!res.ok) {
    let msg = raw.slice(0, 300);
    try { msg = JSON.parse(raw).error?.message || msg; } catch (_) {}
    throw new Error(`API 错误 ${res.status}：${msg}`);
  }
  const data = JSON.parse(raw);
  const content = data.choices?.[0]?.message?.content || '';
  const u = data.usage || {};
  const usage = {
    prompt: u.prompt_tokens || 0,
    completion: u.completion_tokens || 0,
    cached: u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0,
  };
  return { content, usage, json: json ? extractJson(content) : null };
}

module.exports = { chat, PRESETS, extractJson };
