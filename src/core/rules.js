'use strict';
/**
 * 本地规则核查：数值连续、算术、道具归属、等级倒退、已死亡角色出场。
 * 全部在本地完成，不消耗任何 token。
 */
const M = require('./memory');

function attrDef(project, work, fact) {
  const manual = (project.settings.attrDefs || []).find(a => a.name === fact.attr);
  if (manual) return manual;
  for (const entity of project.entities) {
    if (entity.type !== '设定') continue;
    const levels = work[entity.id]?.[fact.attr]?.levels;
    if (levels?.length) return { kind: 'level', levels };
  }
  return fact.kind ? { kind: fact.kind } : null;
}

function sameName(project, a, b) {
  if (a == null || b == null) return false;
  const ea = M.findEntity(project, a), eb = M.findEntity(project, b);
  if (ea && eb) return ea.id === eb.id;
  return M.normName(a) === M.normName(b);
}

function issue(severity, type, desc, fact, ref) {
  return {
    id: M.uid('i'), origin: 'rule', severity, type, desc,
    quote: fact ? fact.quote : '', offset: fact ? fact.offset : -1, qlen: fact ? fact.qlen : 0,
    ref: ref ? `${ref.chapterTitle}：“${ref.quote || ''}”` : '',
    refChapterId: ref ? ref.chapterId : null, refQuote: ref ? ref.quote : '',
    status: 'open',
  };
}

/** 对某章（facts 已写入）执行规则核查 */
function runRules(project, chapterId) {
  const ch = project.chapters.find(c => c.id === chapterId);
  if (!ch) return [];
  const work = M.stateAt(project, chapterId, 'start');
  const startState = JSON.parse(JSON.stringify(work));
  const out = [];

  for (const f of ch.facts || []) {
    if (!f.confirmed) continue;
    const prev = (work[f.entityId] || {})[f.attr];
    const def = attrDef(project, work, f);
    const soft = def && def.recover;               // 可自然恢复的数值 → 降级为疑点
    const who = `${f.entity}的「${f.attr}」`;

    if (f.op === 'add' || (f.op === 'set' && M.parseNum(f.after) !== null && def && def.kind === 'number')) {
      const before = M.parseNum(f.before), delta = M.parseNum(f.delta), after = M.parseNum(f.after);
      const pv = prev ? M.parseNum(prev.value) : null;
      if (before !== null && pv !== null && before !== pv) {
        out.push(issue(soft ? '疑点' : '冲突', '数值',
          `${who}上次记录为 ${pv}，本章却按 ${before} 计算${soft ? '（若中间有恢复，可能缺少交代）' : ''}`, f, prev));
      }
      if (f.op === 'add' && before !== null && delta !== null && after !== null && Math.abs(before + delta - after) > 1e-9) {
        out.push(issue('冲突', '算术', `${who}：${before} ${delta >= 0 ? '+' : '−'} ${Math.abs(delta)} 应为 ${before + delta}，正文写作 ${after}`, f, null));
      }
      if (f.op === 'add' && before === null && pv !== null && delta !== null && after !== null && Math.abs(pv + delta - after) > 1e-9) {
        out.push(issue(soft ? '疑点' : '冲突', '数值',
          `${who}：上次记录 ${pv}，变化 ${delta}，应为 ${pv + delta}，正文写作 ${after}`, f, prev));
      }
    }

    if (def && def.kind === 'level' && prev && Array.isArray(def.levels)) {
      const a = def.levels.indexOf(String(prev.value)), b = def.levels.indexOf(String(f.after));
      if (a >= 0 && b >= 0 && b < a) out.push(issue('疑点', '等级', `${who}从「${prev.value}」降为「${f.after}」，是否有交代（受伤/跌境）？`, f, prev));
      if (a >= 0 && b >= 0 && b - a >= 2) out.push(issue('疑点', '等级', `${who}从「${prev.value}」直接跳到「${f.after}」，跨越了 ${b - a} 级`, f, prev));
    }

    if (f.op === 'transfer' && f.from && prev && !sameName(project, prev.value, f.from)) {
      out.push(issue('冲突', '归属', `${f.entity}此前在「${prev.value}」手中，本章却由「${f.from}」交出`, f, prev));
    }

    M.applyFact(work, f, chapterId, project);
  }

  // 已死亡的角色在本章有行动
  const actors = new Set((ch.facts || []).filter(f => f.confirmed && f.source === '叙述').map(f => f.entityId));
  for (const id of actors) {
    const st = (startState[id] || {})['状态'];
    if (!st || !/死|亡|陨落|身故/.test(String(st.value))) continue;
    const revived = (ch.facts || []).some(f => f.confirmed && f.entityId === id && f.attr === '状态' && !/死|亡|陨落|身故/.test(String(f.after)));
    if (revived) continue;
    const f = (ch.facts || []).find(x => x.entityId === id);
    out.push(issue('冲突', '人物', `${M.displayName(project, id)}在${st.chapterTitle}已${st.value}，本章却仍有行动`, f, st));
  }

  // 未确认的变化 → 提醒你确认
  for (const f of ch.facts || []) {
    if (!f.confirmed) {
      out.push({
        id: M.uid('i'), origin: 'pending', severity: '待确认', type: '记忆',
        desc: `${f.entity}的「${f.attr}」${f.delta != null ? `变化 ${f.delta}` : `→ ${f.after ?? ''}`}（来源：${f.source}${f.offset < 0 ? '，原文未找到' : f.evidenceExact === false ? '，引文与原文存在差异' : ''}）`,
        quote: f.quote, offset: f.offset, qlen: f.qlen, factId: f.id, ref: '', status: 'open',
      });
    }
  }
  return out;
}

module.exports = { runRules };
