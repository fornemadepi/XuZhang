'use strict';
/**
 * 「完成本章」流程：备份 → (按需)调用 API 提炼+审查 → 本地规则核查 → 联动标记后续章节。
 */
const M = require('./memory');
const { runRules } = require('./rules');
const { buildAnalyzeMessages, buildAskMessages } = require('./skill');
const { chat } = require('./llm');
const { sha } = require('./store');
const { outlineContext, outlineHash } = require('./outline');
const MEMORY_VERSION = 4;

function addUsage(project, u) {
  project.usage.prompt += u.prompt; project.usage.completion += u.completion;
  project.usage.cached += u.cached; project.usage.calls += 1;
}

/** 保留你之前对同一问题的处理（如「有意安排」） */
function carryStatus(oldIssues, newIssues) {
  const key = i => `${i.type}|${i.desc}|${i.quote}`;
  const map = new Map((oldIssues || []).filter(i => i.status !== 'open').map(i => [key(i), i.status]));
  for (const i of newIssues) if (map.has(key(i))) i.status = map.get(key(i));
  return newIssues;
}

function markAffected(project, chapterId, oldFacts, newFacts) {
  const ids = M.findAffectedChapters(project, chapterId, oldFacts, newFacts);
  for (const id of ids) { const c = project.chapters.find(x => x.id === id); if (c) c.status = 'stale'; }
  return ids;
}

async function completeChapter(store, chapterId, text, cfg, { force = false, onProgress = () => {} } = {}) {
  const p = store.project;
  const ch = p.chapters.find(c => c.id === chapterId);
  if (!ch) throw new Error('章节不存在');

  // 1) 备份（先于一切分析）
  onProgress('备份正文…');
  store.writeChapter(chapterId, text);
  const backup = store.backupChapter(chapterId, text);
  const hash = sha(text);
  ch.status = 'done'; ch.doneAt = Date.now();
  ch.job = { stage: 'analyze', hash, at: Date.now() };   // 崩溃后可续跑
  store.save();

  // 2) 正文未变 → 不重复调用 API（省 token）
  let aiIssues = (ch.issues || []).filter(i => i.origin === 'ai');
  let usage = null, skipped = false;
  const oldFacts = ch.facts || [];
  const planned = outlineContext(p, ch);
  const planHash = outlineHash(planned);
  if (!force && ch.analyzedHash === hash && ch.memoryVersion === MEMORY_VERSION && (ch.outlineHash || '') === planHash && !ch.job.error) {
    skipped = true;
  } else {
    onProgress('提炼本章记忆并审查逻辑…');
    const brief = M.buildMemoryBrief(p, chapterId, text);
    const messages = buildAnalyzeMessages(p, ch, text, brief);
    const maxTokens = Math.min(6000, 1200 + Math.ceil(text.length / 3));
    let res;
    try {
      res = await chat(cfg, messages, { json: true, maxTokens });
      const result = res.json;
      const arrays = ['events', 'new_entities', 'alias_links', 'facts', 'foreshadow_open', 'foreshadow_close', 'issues'];
      if (!result || typeof result.synopsis !== 'string' || arrays.some(key => result[key] != null && !Array.isArray(result[key]))) {
        throw new Error('模型没有返回完整的章节记忆，请重试');
      }
    } catch (e) {
      ch.job.error = e.message; store.save();
      throw Object.assign(new Error(`已备份，但分析失败：${e.message}`), { backup });
    }
    usage = res.usage; addUsage(p, usage);
    M.resetChapterForeshadows(p, chapterId);
    const merged = M.mergeAnalysis(p, chapterId, text, res.json, planned);
    aiIssues = merged.aiIssues;
    ch.analyzedHash = hash;
    ch.memoryVersion = MEMORY_VERSION;
    ch.outlineHash = planHash;
    ch.outlinePending = planHash !== outlineHash(outlineContext(p, ch));
  }

  // 3) 本地规则核查（零 token）
  onProgress('本地规则核查…');
  const ruleIssues = runRules(p, chapterId);
  ch.issues = carryStatus(ch.issues, [...ruleIssues, ...aiIssues.filter(i => !ch.outlinePending || i.type !== '大纲偏离')]);

  // 4) 改旧章 → 标记受影响的后续章节
  const affected = skipped ? [] : markAffected(p, chapterId, oldFacts, ch.facts);

  delete ch.job;
  store.save();
  store.backupMemory();
  return { backup, usage, skipped, affected, issues: ch.issues };
}

function requiresAnalysis(chapter, text) {
  return text.trim() && (chapter.job || chapter.outlinePending || chapter.status !== 'done' ||
    chapter.analyzedHash !== sha(text) || chapter.memoryVersion !== MEMORY_VERSION);
}

async function recordBook(store, cfg, onProgress = () => {}) {
  if (!cfg.apiKey || !cfg.baseUrl || !cfg.model) throw new Error('先在设置中填写 API Key、接口地址和模型');
  const chapters = store.project.chapters.filter(c => store.readChapter(c.id).trim());
  const total = chapters.filter(c => requiresAnalysis(c, store.readChapter(c.id))).length;
  let done = 0;
  for (const chapter of chapters) {
    const text = store.readChapter(chapter.id);
    if (!requiresAnalysis(chapter, text)) continue;
    try {
      await completeChapter(store, chapter.id, text, cfg, {
        force: Boolean(chapter.job || chapter.status === 'stale'),
        onProgress: msg => onProgress({ id: chapter.id, title: chapter.title, done, total: Math.max(total, done + 1), msg }),
      });
      done++;
    } catch (error) {
      return { done, error: error.message, failedChapter: chapter.title };
    }
  }
  const chaptersWithConflicts = chapters.filter(c => c.issues?.some(issue => issue.status === 'open' && issue.severity === '冲突')).length;
  return { done, chaptersWithConflicts };
}

/** 仅用本地规则复查（不耗 token），用于「待复查」章节 */
function recheckLocal(store, chapterId) {
  const p = store.project;
  const ch = p.chapters.find(c => c.id === chapterId);
  const aiIssues = (ch.issues || []).filter(i => i.origin === 'ai');
  ch.issues = carryStatus(ch.issues, [...runRules(p, chapterId), ...aiIssues]);
  if (ch.status === 'stale') ch.status = 'done';
  store.save();
  return ch.issues;
}

// ---------- 问答 ----------
function lcsLen(a, b) {
  let best = 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    let k = 0; while (a[i + k] && a[i + k] === b[j + k]) k++;
    if (k > best) best = k;
  }
  return best;
}

function entitiesInQuestion(project, q) {
  const scored = project.entities.map(e => {
    const names = [e.name, ...(e.aliases || [])];
    const s = Math.max(...names.map(n => (q.includes(n) ? 100 + n.length : lcsLen(n, q))));
    return { e, s };
  }).filter(x => x.s >= 2).sort((a, b) => b.s - a.s);
  return scored.slice(0, 6).map(x => x.e);
}

function entityMemoryText(project, e, chapterId) {
  const idx = M.chapterIndex(project, chapterId);
  const st = M.stateAt(project, chapterId, 'end')[e.id] || {};
  const hist = M.historyOf(project, e.id).filter(f => idx < 0 || M.chapterIndex(project, f.chapterId) <= idx);
  const lines = [`■ ${e.name}[${e.type}]${(e.aliases || []).length ? ' 别名:' + e.aliases.join('/') : ''}`];
  for (const [k, v] of Object.entries(st)) lines.push(`  当前 ${k} = ${M.memoryValue(v)}（${v.chapterTitle}）`);
  for (const f of hist.slice(-12)) {
    const val = f.op === 'transfer' ? `${f.from || '?'} → ${f.to}` : f.op === 'add'
      ? `${f.delta == null ? '数值更新' : (f.delta >= 0 ? '+' : '') + f.delta} → ${f.runningValue ?? f.after ?? '余额或基数未知'}` : f.after;
    lines.push(`  · ${f.chapterTitle} ${f.attr}：${val}${f.confirmed ? '' : '（待确认）'}「${f.quote}」`);
  }
  return lines.join('\n');
}

/** 本地回答：直接查记忆，零 token */
function askLocal(project, question, chapterId) {
  const ents = entitiesInQuestion(project, question);
  const parts = ents.map(e => entityMemoryText(project, e, chapterId));
  const kws = question.replace(/[？?。，,\s]/g, '');
  const hits = project.chapters.filter(c => c.synopsis && ents.some(e => c.synopsis.includes(e.name) || (c.events || []).some(x => x.includes(e.name))));
  if (!ents.length && kws.length >= 2) {
    for (const c of project.chapters) if (c.synopsis && lcsLen(c.synopsis, kws) >= 3) hits.push(c);
  }
  if (hits.length) parts.push('相关章节：\n' + [...new Set(hits)].slice(-8).map(c => `  ${c.title}：${c.synopsis}`).join('\n'));
  return { found: parts.length > 0, text: parts.join('\n\n') || '记忆中没有找到相关内容。可以点「问 AI」让模型结合全部梗概回答。' };
}

/** 调用 API 回答：只发送相关记忆 + 梗概（不发送正文） */
async function askAI(store, question, chapterId, cfg) {
  const p = store.project;
  const ents = entitiesInQuestion(p, question);
  const idx = M.chapterIndex(p, chapterId);
  const syn = p.chapters.filter((c, i) => c.synopsis && (idx < 0 || i <= idx)).map(c => `${c.title}：${c.synopsis.slice(0, 100)}`).slice(-40);
  const open = p.foreshadows.filter(f => !f.closed).map(f => `${f.id} ${f.desc}`);
  const mem = [
    ents.map(e => entityMemoryText(p, e, chapterId)).join('\n'),
    syn.length ? '【各章梗概】\n' + syn.join('\n') : '',
    open.length ? '【未回收伏笔】\n' + open.join('\n') : '',
  ].filter(Boolean).join('\n\n');
  const res = await chat(cfg, buildAskMessages(question, mem), { maxTokens: 600 });
  addUsage(p, res.usage); store.save();
  return { text: res.content, usage: res.usage };
}

function diagramInput(project, chapterId) {
  const idx = M.chapterIndex(project, chapterId);
  const eligible = idx < 0 ? [] : project.chapters.slice(0, idx + 1).filter(c => c.synopsis);
  const chapters = eligible.slice(-100).map(c => ({
    id: c.id, title: c.title, synopsis: c.synopsis.slice(0, 220),
    events: (c.events || []).slice(0, 8),
    facts: (c.facts || []).filter(f => f.confirmed).slice(0, 12).map(f =>
      `${f.entity} · ${f.attr}：${f.op === 'add' ? f.delta ?? f.after : f.after}`),
  }));
  return { chapters, total: eligible.length, fingerprint: sha(JSON.stringify(chapters)) };
}

function getDiagram(project, chapterId, mode) {
  const chapter = project.chapters.find(c => c.id === chapterId);
  const saved = chapter?.diagrams?.[mode];
  return saved ? { ...saved, stale: saved.fingerprint !== diagramInput(project, chapterId).fingerprint } : null;
}

async function generateDiagram(store, chapterId, mode, cfg) {
  if (!['logic', 'mind'].includes(mode)) throw new Error('图的类型无效');
  const project = store.project;
  const chapter = project.chapters.find(c => c.id === chapterId);
  const { chapters, total, fingerprint } = diagramInput(project, chapterId);
  if (!chapter || !chapters.length) throw new Error('先录入章节，才能根据已保存的记忆生成图');
  const focus = mode === 'logic'
    ? '组织为因果树。用“目标、前因、行动、直接结果、后续影响、待核实”等边关系。把顺序和因果分清；存疑的链接标为待核实。'
    : '围绕章节主线组织思维导图，按剧情、人物关系、地点、势力、规则、未解问题分出有内容的主题。';
  const messages = [
    { role: 'system', content: `你根据小说已录入的记忆生成图。只使用提供的依据。${focus}每个节点可引用输入中的章节 id。只输出 JSON：{"label":"总标题","children":[{"label":"短标题","detail":"说明","relation":"与父节点的关系","chapterId":"输入章节id","children":[]}]}。最多36个节点、四层，label 不超过30字，detail 不超过85字。` },
    { role: 'user', content: `【截至章节】${chapter.title}\n【已录入的记忆】\n${JSON.stringify(chapters)}` },
  ];
  const result = await chat(cfg, messages, { json: true, maxTokens: 2800 });
  const validIds = new Set(chapters.map(c => c.id));
  let remaining = 36;
  function clean(node, depth) {
    if (!node || typeof node.label !== 'string' || !node.label.trim() || remaining < 1 || depth > 4) return null;
    remaining--;
    return {
      label: node.label.trim().slice(0, 60),
      detail: typeof node.detail === 'string' ? node.detail.slice(0, 180) : '',
      relation: typeof node.relation === 'string' ? node.relation.slice(0, 25) : '',
      chapterId: validIds.has(node.chapterId) ? node.chapterId : null,
      children: Array.isArray(node.children) ? node.children.slice(0, 16).map(child => clean(child, depth + 1)).filter(Boolean) : [],
    };
  }
  const root = clean(result.json, 1);
  if (!root?.children.length) throw new Error('模型没有返回可用的图，请重新生成');
  addUsage(project, result.usage);
  const diagram = { root, fingerprint, chapterCount: chapters.length, total };
  (chapter.diagrams ||= {})[mode] = diagram;
  store.save();
  return diagram;
}

module.exports = { completeChapter, recordBook, recheckLocal, askLocal, askAI, markAffected, getDiagram, generateDiagram, addUsage };
