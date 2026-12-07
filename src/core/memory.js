'use strict';
/**
 * 小说记忆核心：事件流（facts）→ 任意章节的人物/物品状态。
 * 纯函数，不依赖 Electron，便于测试。
 */

// ---------- 数字解析（支持中文数字） ----------
const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNIT = { 十: 10, 百: 100, 千: 1000 };
const CN_BIG = { 万: 1e4, 亿: 1e8 };

function cnToNum(s) {
  let total = 0, section = 0, num = 0, seen = false;
  for (const ch of s) {
    if (ch in CN_DIGIT) { num = CN_DIGIT[ch]; seen = true; }
    else if (ch in CN_UNIT) { section += (num || 1) * CN_UNIT[ch]; num = 0; seen = true; }
    else if (ch in CN_BIG) { total += (section + num) * CN_BIG[ch]; section = 0; num = 0; seen = true; }
  }
  return seen ? total + section + num : null;
}

/** 把 "70" / "七十点" / "1.2万" / 70 统一转成数字；无法解析返回 null */
function parseNum(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(/(?<=\d)[,，](?=\d{3}(?:\D|$))/g, '');
  const m = s.match(/^([+-]?\d+(?:\.\d+)?)\s*(万|亿)?/);
  if (m) return parseFloat(m[1]) * (m[2] ? CN_BIG[m[2]] : 1);
  const neg = /^[-−负减少]/.test(s);
  const cn = s.match(/[零〇一二两三四五六七八九十百千万亿]+/);
  if (cn) { const n = cnToNum(cn[0]); if (n !== null) return neg ? -n : n; }
  return null;
}

// ---------- 实体解析 ----------
function normName(s) { return String(s || '').replace(/\s+/g, '').trim(); }

function findEntity(project, name) {
  const n = normName(name);
  if (!n) return null;
  return project.entities.find(e => normName(e.name) === n || (e.aliases || []).some(a => normName(a) === n)) || null;
}

function displayName(project, id) {
  const e = project.entities.find(x => x.id === id);
  return e ? e.name : id;
}

/** 本章文本中出现过的已知实体（按名字/别名匹配，本地完成，不耗 token） */
function mentionedEntities(project, text) {
  return project.entities.filter(e => [e.name, ...(e.aliases || [])].some(n => n && n.length >= 1 && text.includes(n)));
}

// ---------- 状态折叠 ----------
function chapterIndex(project, chapterId) {
  return project.chapters.findIndex(c => c.id === chapterId);
}

const CHARACTER_FIELDS = ['性格', '外貌', '最近衣着', '主角关系', '叙事角色'];
const CHARACTER_ALIASES = {
  个性: '性格', 性格特征: '性格', 容貌: '外貌', 长相: '外貌', 外貌特征: '外貌',
  衣着: '最近衣着', 穿着: '最近衣着', 服饰: '最近衣着', 当前衣着: '最近衣着', '衣着（最近）': '最近衣着',
  '与主角／主角团的关系': '主角关系', '与主角/主角团的关系': '主角关系', '与主角或主角团的关系': '主角关系',
};

function stateAttr(project, fact) {
  const attr = Object.hasOwn(CHARACTER_ALIASES, fact.attr) ? CHARACTER_ALIASES[fact.attr] : null;
  return attr && project.entities.some(e => e.id === fact.entityId && e.type === '人物') ? attr : fact.attr;
}

function authorCharacterFacts(chapter) {
  return Object.entries(chapter.characterEdits || {}).flatMap(([entityId, fields]) =>
    CHARACTER_FIELDS.filter(attr => fields[attr]).map(attr => ({
      id: `author-${chapter.id}-${entityId}-${CHARACTER_FIELDS.indexOf(attr)}`,
      entityId, attr, op: 'set', after: fields[attr], confirmed: true, source: '作者填写',
    })));
}

function editCharacter(project, chapterId, entityId, fields) {
  const chapter = project.chapters.find(c => c.id === chapterId);
  const entity = project.entities.find(e => e.id === entityId && e.type === '人物');
  if (!chapter || !entity) throw new Error('找不到要编辑的角色或章节');
  const updated = { ...(chapter.characterEdits?.[entityId] || {}) };
  for (const attr of CHARACTER_FIELDS) {
    if (typeof fields[attr] !== 'string') continue;
    const value = fields[attr].trim();
    if (value) updated[attr] = value;
    else delete updated[attr];
  }
  const edits = chapter.characterEdits ||= {};
  if (Object.keys(updated).length) edits[entityId] = updated;
  else delete edits[entityId];
}

/** 应用一条变化到状态表 */
function applyFact(state, fact, chapterId, project) {
  if (!fact.entityId) return;
  const ent = state[fact.entityId] || (state[fact.entityId] = {});
  const attr = stateAttr(project, fact);
  const prev = ent[attr];
  let value;
  let relativeChange = null;
  if (fact.op === 'transfer') {
    value = fact.to;
  } else if (fact.op === 'add') {
    if (fact.after !== null && fact.after !== undefined && fact.after !== '') value = fact.after;
    else {
      const base = parseNum(fact.before) ?? parseNum(prev?.value);
      const delta = parseNum(fact.delta);
      value = base === null ? null : base + (delta ?? 0);
      if (base === null && delta !== null) relativeChange = (prev?.relativeChange ?? 0) + delta;
    }
  } else {
    value = fact.after;
  }
  const ch = project.chapters.find(c => c.id === chapterId);
  ent[attr] = {
    value, relativeChange, kind: fact.kind, levels: fact.levels, chapterId, source: fact.source,
    chapterTitle: ch ? ch.title : '', quote: fact.quote, factId: fact.id,
  };
}

/**
 * 计算状态：
 *  position = 'start' → 该章开头（不含该章）
 *  position = 'end'   → 该章结尾（含该章）
 * 只使用已确认的变化。
 */
function stateAt(project, chapterId, position = 'end') {
  const idx = chapterIndex(project, chapterId);
  const until = idx < 0 ? project.chapters.length : (position === 'start' ? idx : idx + 1);
  const state = {};
  for (let i = 0; i < until; i++) {
    const ch = project.chapters[i];
    for (const f of ch.facts || []) if (f.confirmed) applyFact(state, f, ch.id, project);
    for (const f of authorCharacterFacts(ch)) applyFact(state, f, ch.id, project);
  }
  return state;
}

/** 某实体某属性的完整变化历史 */
function historyOf(project, entityId) {
  const out = [];
  const state = {};
  for (const ch of project.chapters) {
    for (const f of [...(ch.facts || []), ...authorCharacterFacts(ch)]) {
      if (f.entityId !== entityId) continue;
      const attr = stateAttr(project, f);
      const runningBefore = state[entityId]?.[attr]?.value;
      if (f.confirmed) applyFact(state, f, ch.id, project);
      const runningValue = f.confirmed ? state[entityId]?.[attr]?.value : undefined;
      out.push({ ...f, attr, runningBefore, runningValue, chapterId: ch.id, chapterTitle: ch.title });
    }
  }
  return out;
}

// ---------- 原文证据校验 ----------
function stripPunct(s) { return String(s || '').replace(/[\s，。、；：！？“”‘’「」『』（）《》…—,.;:!?"'()\-]/g, ''); }

/** 在原文中找引用；返回 {found, exact, offset, length} */
function locateQuote(text, quote) {
  if (!quote) return { found: false };
  const q = String(quote).trim();
  let i = text.indexOf(q);
  if (i >= 0) return { found: true, exact: true, offset: i, length: q.length };
  // 去掉标点再比较：建立映射
  const map = []; let flat = '';
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (stripPunct(c)) { map.push(k); flat += c; }
  }
  const fq = stripPunct(q);
  if (fq.length >= 4) {
    i = flat.indexOf(fq);
    if (i >= 0) return { found: true, exact: false, offset: map[i], length: map[i + fq.length - 1] - map[i] + 1 };
    // 前段匹配（模型常把长句截断/改写尾部）
    const head = fq.slice(0, Math.min(10, fq.length));
    if (head.length >= 6) {
      i = flat.indexOf(head);
      if (i >= 0) return { found: true, exact: false, offset: map[i], length: Math.min(q.length, text.length - map[i]) };
    }
  }
  return { found: false };
}

// ---------- 供模型使用的精简记忆（节省 token 的关键） ----------
function fmtVal(v) { return v === null || v === undefined ? '' : String(v); }

function memoryValue(entry) {
  if (entry.value != null) return fmtVal(entry.value);
  return entry.relativeChange == null ? '未知' : `未知，已记录累计变化 ${entry.relativeChange}`;
}

function buildMemoryBrief(project, chapterId, text, opts = {}) {
  const maxNames = opts.maxNames ?? 60;
  const idx = chapterIndex(project, chapterId);
  const before = stateAt(project, chapterId, 'start');
  const lines = [];

  const prevDone = project.chapters.slice(0, idx).filter(c => c.synopsis);
  const recent = prevDone.slice(-3);
  if (recent.length) {
    lines.push('【前情】');
    for (const c of recent) lines.push(`${c.title}：${c.synopsis.slice(0, 160)}`);
  }

  const known = project.entities.filter(e => before[e.id] || chapterIndex(project, e.firstChapter) >= 0 && chapterIndex(project, e.firstChapter) < idx);
  const mentioned = mentionedEntities({ entities: known }, text).slice(0, maxNames);
  if (mentioned.length) {
    lines.push('【本章涉及对象·章前状态】');
    for (const e of mentioned) {
      const st = before[e.id] || {};
      const attrs = Object.entries(st).map(([k, v]) => `${k}=${memoryValue(v)}(${v.chapterTitle || ''})`).join('；');
      const alias = (e.aliases || []).length ? ` 别名:${e.aliases.join('/')}` : '';
      lines.push(`- ${e.name}[${e.type}]${alias}${attrs ? ' | ' + attrs : ''}${e.note ? ' | 备注:' + e.note : ''}`);
    }
  }

  const world = known.filter(e => e.type === '设定').flatMap(e => Object.entries(before[e.id] || {}).map(([attr, entry]) => `${e.name} · ${attr}=${memoryValue(entry)}（${entry.chapterTitle}）`));
  if (world.length) lines.push('【前文已确认的世界规则】', ...world.slice(-30));

  const moneyCue = /余额|钱包|账户|账上|存款|花(?:了|掉|去)|支付|付了|支出|转账|块钱|元钱|收入|收了/.test(text);
  const fallback = known.filter(e => !mentioned.includes(e)).flatMap(e => Object.entries(before[e.id] || {})
    .filter(([attr, entry]) => entry.kind === 'number' || typeof entry.value === 'number' || entry.relativeChange != null || (moneyCue && /钱包|余额|存款|账户/.test(attr)))
    .map(([attr, entry]) => ({ e, attr, entry, money: moneyCue && /钱包|余额|存款|账户/.test(attr) })));
  fallback.sort((a, b) => Number(b.money) - Number(a.money) || chapterIndex(project, b.entry.chapterId) - chapterIndex(project, a.entry.chapterId));
  if (fallback.length) {
    lines.push('【省略姓名时可核对的前文数值对象】');
    for (const { e, attr, entry } of fallback.slice(0, 18)) lines.push(`- ${e.name} · ${attr}=${memoryValue(entry)}（${entry.chapterTitle}）`);
  }

  const open = project.foreshadows.filter(f => chapterIndex(project, f.opened) < idx && (!f.closed || chapterIndex(project, f.closed) >= idx));
  if (open.length) {
    lines.push('【未回收伏笔】');
    for (const f of open.slice(-20)) lines.push(`${f.id} ${f.desc}（${project.chapters.find(c => c.id === f.opened)?.title || ''}）`);
  }

  const others = known.filter(e => !mentioned.includes(e)).slice(-maxNames).map(e => e.name);
  if (others.length) lines.push('【其他已知名字】' + others.join('、'));

  return lines.join('\n');
}

// ---------- 合并模型结果 ----------
let _seq = Date.now() % 100000;
function uid(p) { return `${p}${(++_seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`; }

function ensureEntity(project, name, type, chapterId) {
  let e = findEntity(project, name);
  if (!e && normName(name)) {
    e = { id: uid('e'), name: normName(name), type: type || '人物', aliases: [], note: '', firstChapter: chapterId || null };
    project.entities.push(e);
  }
  return e;
}

function quotedNumbers(quote) {
  const matches = quote.match(/(?:[+-]?\d+(?:[,，]\d{3})*(?:\.\d+)?\s*[万亿]?)|(?:[零〇一二两三四五六七八九十百千万亿]+)/g) || [];
  return new Set(matches.map(parseNum).filter(n => n !== null).map(Math.abs));
}

function walletKey(attr) {
  return /^(钱包余额|钱包里的钱|钱包剩余金额|钱包剩余|钱包金额)$/.test(attr);
}

// Narrow fallback for completed, single-sentence payments against an existing wallet.
function recoverWalletPayments(project, text, prior, facts) {
  const owners = project.entities.filter(e => Object.keys(prior[e.id] || {}).some(walletKey));
  if (!owners.length) return;
  const payment = /(?:^|[。！？；\n])\s*([^，。！？；\n“”「」]{0,24}?)(?:(?:又|还|另外)\s*)?花(?:了|掉|去)\s*(\d+(?:[,，]\d{3})*(?:\.\d+)?[万亿]?|[零〇一二两三四五六七八九十百千万亿]+)\s*(?:块钱|元(?:钱)?)(?=[。！？；\n]|$)/g;
  for (const match of text.matchAll(payment)) {
    const actor = match[1].trim();
    const explicit = owners.find(e => actor && [e.name, ...(e.aliases || [])].includes(actor));
    const possible = !explicit && owners.length === 1 && /^(?:他|她|我)?$/.test(actor) ? owners[0] : null;
    const owner = explicit || possible;
    if (!owner) continue;
    const delta = -parseNum(match[2]);
    if (!Number.isFinite(delta) || delta >= 0) continue;
    const quote = match[0].replace(/^[。！？；\n]/, '').trim();
    const offset = match.index + match[0].lastIndexOf(quote);
    if (facts.some(f => f.entityId === owner.id && parseNum(f.delta) === delta
      && f.offset >= 0 && f.offset < offset + quote.length && offset < f.offset + f.qlen)) continue;
    const attr = Object.keys(prior[owner.id]).find(walletKey);
    facts.push({
      id: uid('f'), entityId: owner.id, entity: owner.name, attr, op: 'add', kind: 'number',
      before: null, delta, after: null, from: null, to: null, quote, offset, qlen: quote.length,
      source: explicit ? '叙述' : '推测', evidenceExact: true, confirmed: Boolean(explicit),
    });
  }
}

/**
 * 把模型返回的结构化结果写入章节记忆。
 * 返回该章 facts（已解析 entityId、已校验原文）。
 */
function mergeAnalysis(project, chapterId, text, result, outline = '') {
  const ch = project.chapters.find(c => c.id === chapterId);
  const r = result || {};

  for (const ne of r.new_entities || []) {
    const e = ensureEntity(project, ne.name, ne.type, chapterId);
    if (e) for (const a of ne.aliases || []) if (a && a !== e.name && !e.aliases.includes(a)) e.aliases.push(a);
  }
  for (const al of r.alias_links || []) {
    const e = findEntity(project, al.name);
    if (e && al.alias && !findEntity(project, al.alias)) e.aliases.push(normName(al.alias));
  }

  const facts = [];
  const seen = new Set();
  const quotePositions = new Map();
  const prior = stateAt(project, chapterId, 'start');
  for (const f of r.facts || []) {
    if (!f || !f.entity || !f.attr) continue;
    const isItemAttr = /持有|归属|主人/.test(f.attr);
    const type = ['人物', '物品', '地点', '势力', '设定'].includes(f.entity_type) ? f.entity_type
      : isItemAttr ? '物品' : f.entity === '世界设定' ? '设定' : /^(路线:|场景事件|上级区域|邻接地点)/.test(f.attr) ? '地点' : '人物';
    const e = ensureEntity(project, f.entity, type, chapterId);
    if (!e) continue;
    let to = f.to, from = f.from;
    if (f.op === 'transfer') {
      const te = to ? findEntity(project, to) : null; if (te) to = te.name;
      const fe = from ? findEntity(project, from) : null; if (fe) from = fe.name;
    }
    let attr = stateAttr(project, { entityId: e.id, attr: String(f.attr).trim() });
    if (walletKey(attr)) attr = Object.keys(prior[e.id] || {}).find(walletKey) || '钱包余额';
    const op = ['set', 'add', 'transfer'].includes(f.op) ? f.op : 'set';
    const quote = String(f.quote || '').trim();
    const quoteKey = JSON.stringify([e.id, attr, quote]);
    let loc = locateQuote(text, quote);
    if (loc.exact && quotePositions.has(quoteKey)) {
      const next = text.indexOf(quote, quotePositions.get(quoteKey) + quote.length);
      if (next >= 0) loc = { ...loc, offset: next };
    }
    if (loc.exact) quotePositions.set(quoteKey, loc.offset);
    const source = f.source || '叙述';
    let before = f.before ?? null, delta = f.delta ?? null, after = f.after ?? null;
    let reliable = Boolean(loc.exact && source === '叙述');
    if (loc.exact && (op === 'add' || op === 'set' && (f.kind === 'number' || typeof after === 'number'))) {
      const numbers = quotedNumbers(quote);
      const grounded = (v) => parseNum(v) !== null && numbers.has(Math.abs(parseNum(v)));
      if (op === 'set') reliable = reliable && grounded(after);
      else {
        before = grounded(before) ? before : null;
        after = grounded(after) ? after : null;
        const explicitHalf = /一半|半数/.test(quote) && before != null && Math.abs(parseNum(delta)) === Math.abs(parseNum(before) / 2);
        if (delta != null && !grounded(delta) && !explicitHalf) reliable = false;
        if (after == null && parseNum(delta) === null) reliable = false;
      }
    }
    const key = JSON.stringify([e.id, attr, op, loc.offset, quote, before, delta, after, from, to]);
    if (seen.has(key)) continue;
    seen.add(key);
    const levels = e.type === '设定' && loc.exact && Array.isArray(f.levels) && f.levels.length > 1
      && f.levels.every(level => typeof level === 'string' && level && quote.includes(level)) ? f.levels : undefined;
    facts.push({
      id: uid('f'), entityId: e.id, entity: e.name, attr, op,
      kind: op === 'add' ? 'number' : ['number', 'level', 'text'].includes(f.kind) ? f.kind : undefined,
      levels, before, delta, after: op === 'transfer' ? to : after,
      from: from ?? null, to: to ?? null,
      quote, offset: loc.found ? loc.offset : -1, qlen: loc.found ? loc.length : 0,
      source, evidenceExact: Boolean(loc.exact),
      confirmed: reliable,          // 找不到原文 / 非叙述来源 → 待你确认
    });
  }
  recoverWalletPayments(project, text, prior, facts);
  facts.sort((a, b) => (a.offset < 0 ? Infinity : a.offset) - (b.offset < 0 ? Infinity : b.offset));

  // 伏笔
  const opened = [], closed = [];
  for (const fo of r.foreshadow_open || []) {
    if (!fo || !fo.desc) continue;
    const id = 'F' + (project.foreshadows.reduce((m, x) => Math.max(m, parseInt(x.id.slice(1)) || 0), 0) + 1);
    project.foreshadows.push({ id, desc: fo.desc, opened: chapterId, closed: null, quote: fo.quote || '' });
    opened.push(id);
  }
  for (const fc of r.foreshadow_close || []) {
    const f = project.foreshadows.find(x => x.id === fc.id);
    if (f && !f.closed) { f.closed = chapterId; f.closeQuote = fc.quote || ''; closed.push(f.id); }
  }

  ch.synopsis = (r.synopsis || '').trim();
  ch.events = Array.isArray(r.events) ? r.events.slice(0, 12) : [];
  ch.facts = facts;
  ch.foreshadowOpened = opened;
  ch.foreshadowClosed = closed;

  const aiIssues = (r.issues || []).filter(x => x && x.desc).map(x => {
    const loc = locateQuote(text, x.quote);
    if (x.type === '大纲偏离' && (!loc.exact || typeof x.ref !== 'string' || !x.ref.trim() || !outline.includes(x.ref.trim()))) return null;
    return {
      id: uid('i'), origin: 'ai', severity: x.severity === '冲突' && loc.exact ? '冲突' : '疑点', type: x.type || '逻辑',
      desc: x.desc, quote: x.quote || '', offset: loc.found ? loc.offset : -1, qlen: loc.found ? loc.length : 0,
      ref: typeof x.ref === 'string' ? x.ref.trim() : '', status: 'open',
    };
  }).filter(Boolean);
  return { facts, aiIssues };
}

/** 撤销某章此前写入的伏笔（重新分析前调用） */
function resetChapterForeshadows(project, chapterId) {
  project.foreshadows = project.foreshadows.filter(f => f.opened !== chapterId);
  for (const f of project.foreshadows) if (f.closed === chapterId) { f.closed = null; delete f.closeQuote; }
}

/** 改旧章后：找出受影响的后续章节 */
function findAffectedChapters(project, chapterId, oldFacts, newFacts) {
  const key = f => JSON.stringify([f.entityId, f.attr, f.op, f.before, f.delta, f.after, f.from, f.to, f.kind, f.levels, f.confirmed]);
  const sequence = facts => {
    const groups = new Map();
    for (const f of facts) {
      if (!groups.has(f.entityId)) groups.set(f.entityId, []);
      groups.get(f.entityId).push(key(f));
    }
    return groups;
  };
  const oldK = sequence(oldFacts), newK = sequence(newFacts);
  const changed = new Set();
  for (const id of new Set([...oldK.keys(), ...newK.keys()])) if (JSON.stringify(oldK.get(id)) !== JSON.stringify(newK.get(id))) changed.add(id);
  if (!changed.size) return [];
  const idx = chapterIndex(project, chapterId);
  const worldChanged = project.entities.some(e => e.type === '设定' && changed.has(e.id));
  return project.chapters.slice(idx + 1)
    .filter(c => c.status !== 'draft' && (worldChanged || (c.facts || []).some(f => changed.has(f.entityId))))
    .map(c => c.id);
}

module.exports = {
  parseNum, cnToNum, normName, findEntity, displayName, mentionedEntities,
  chapterIndex, applyFact, stateAt, historyOf, locateQuote, buildMemoryBrief,
  mergeAnalysis, resetChapterForeshadows, findAffectedChapters, ensureEntity, memoryValue, CHARACTER_FIELDS, editCharacter, uid,
};
