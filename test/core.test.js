'use strict';
// 核心逻辑测试：模拟 API 返回，跑通三章样稿（建立设定 → 数值变化 → 故意矛盾）+ 改旧章联动
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const llm = require('../src/core/llm');
let nextReply = null, lastMessages = null;
llm.chat = async (cfg, messages) => {
  lastMessages = messages;
  const json = typeof nextReply === 'function' ? nextReply(messages) : nextReply;
  return { content: '', usage: { prompt: 1000, completion: 300, cached: 800 }, json };
};

const { Store } = require('../src/core/store');
const M = require('../src/core/memory');
const { completeChapter, recordBook, recheckLocal, askLocal, generateDiagram, getDiagram } = require('../src/core/pipeline');

(async () => {
  assert.strictEqual(M.parseNum('一百二十'), 120);
  assert.strictEqual(M.parseNum('七十点'), 70);
  assert.strictEqual(M.parseNum('1.2万'), 12000);
  assert.strictEqual(M.parseNum(-50), -50);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xz-'));
  const s = Store.create(dir, '测试');
  s.project.settings.attrDefs.push({ name: '持有者', kind: 'text' });
  const c1 = s.addChapter('第1章'), c2 = s.addChapter('第2章'), c3 = s.addChapter('第3章');
  const cfg = { apiKey: 'x', baseUrl: 'x', model: 'x' };

  const t1 = '沈砚是青云宗外门弟子，境界炼气，体内灵力一百二十点。师父临终前把青铜地图交给了他。黑衣人在山门外窥视。';
  nextReply = {
    synopsis: '沈砚获得青铜地图', events: [],
    new_entities: [{ name: '沈砚', type: '人物', aliases: ['沈公子'] }, { name: '青铜地图', type: '物品' }],
    facts: [
      { entity: '沈砚', attr: '境界', op: 'set', after: '炼气', quote: '境界炼气', source: '叙述' },
      { entity: '沈砚', attr: '灵力', op: 'set', after: 120, quote: '体内灵力一百二十点', source: '叙述' },
      { entity: '青铜地图', attr: '持有者', op: 'transfer', from: '师父', to: '沈砚', quote: '把青铜地图交给了他', source: '叙述' },
    ],
    foreshadow_open: [{ desc: '黑衣人身份', quote: '黑衣人在山门外窥视' }], issues: [],
  };
  let r = await completeChapter(s, c1, t1, cfg);
  assert.ok(fs.existsSync(r.backup), '应生成备份');
  assert.strictEqual(r.issues.filter(i => i.severity === '冲突').length, 0);

  const t2 = '沈砚耗去五十点灵力，只余七十点。他把青铜地图交给了林晚。';
  nextReply = {
    synopsis: '沈砚耗灵力，地图给林晚',
    new_entities: [{ name: '林晚', type: '人物' }],
    facts: [
      { entity: '沈砚', attr: '灵力', op: 'add', before: null, delta: -50, after: 70, quote: '耗去五十点灵力，只余七十点', source: '叙述' },
      { entity: '青铜地图', attr: '持有者', op: 'transfer', from: '沈砚', to: '林晚', quote: '把青铜地图交给了林晚', source: '叙述' },
    ], issues: [],
  };
  r = await completeChapter(s, c2, t2, cfg);
  assert.strictEqual(r.issues.filter(i => i.severity === '冲突').length, 0, JSON.stringify(r.issues));
  // 第2章发送的记忆里应带有沈砚的章前状态（而不是全部前文）
  assert.ok(lastMessages[1].content.includes('灵力=120'), '记忆摘要应包含章前状态');
  assert.ok(!lastMessages[1].content.includes('师父临终前'), '不应发送前文正文');

  const t3 = '沈公子从剩下的九十点灵力里抽出一半。他从怀中取出青铜地图。';
  nextReply = {
    synopsis: '矛盾章',
    facts: [
      { entity: '沈砚', attr: '灵力', op: 'add', before: 90, delta: -45, after: 45, quote: '剩下的九十点灵力里抽出一半', source: '叙述' },
      { entity: '青铜地图', attr: '持有者', op: 'transfer', from: '沈砚', to: '沈砚', quote: '他从怀中取出青铜地图', source: '叙述' },
      { entity: '沈砚', attr: '知晓:黑衣人身份', op: 'set', after: '是', quote: '这句不存在于原文', source: '叙述' },
    ],
    foreshadow_close: [{ id: 'F1', quote: 'x' }], issues: [{ severity: '疑点', type: '因果', desc: '测试 AI 问题', quote: '抽出一半', ref: '' }],
  };
  r = await completeChapter(s, c3, t3, cfg);
  const conflicts = r.issues.filter(i => i.severity === '冲突');
  console.log('第3章提醒：'); for (const i of r.issues) console.log(' ', i.severity, i.type, i.desc, '|', i.ref);
  assert.ok(conflicts.some(i => i.type === '数值' && i.desc.includes('70') && i.desc.includes('90')), '应发现 70 vs 90');
  assert.ok(conflicts.some(i => i.type === '归属'), '应发现地图归属矛盾');
  assert.ok(r.issues.some(i => i.severity === '待确认'), '编造的原文应标为待确认');

  // 状态：第3章开头 vs 结尾
  const sy = M.findEntity(s.project, '沈砚');
  assert.strictEqual(M.stateAt(s.project, c3, 'start')[sy.id]['灵力'].value, 70);
  assert.strictEqual(M.stateAt(s.project, c2, 'start')[sy.id]['灵力'].value, 120);

  // 正文没变 → 不调用 API
  nextReply = null;
  r = await completeChapter(s, c3, t3, cfg);
  assert.ok(r.skipped, '正文未变应跳过 API');

  // 改旧章：第2章改成剩 90 → 第3章应被标为待复查，复查后数值冲突消失
  const t2b = '沈砚耗去三十点灵力，只余九十点。他把青铜地图交给了林晚。';
  nextReply = {
    synopsis: '改', facts: [
      { entity: '沈砚', attr: '灵力', op: 'add', delta: -30, after: 90, quote: '耗去三十点灵力，只余九十点', source: '叙述' },
      { entity: '青铜地图', attr: '持有者', op: 'transfer', from: '沈砚', to: '林晚', quote: '把青铜地图交给了林晚', source: '叙述' },
    ],
  };
  r = await completeChapter(s, c2, t2b, cfg);
  assert.deepStrictEqual(r.affected, [c3]);
  assert.strictEqual(s.project.chapters[2].status, 'stale');
  const after = recheckLocal(s, c3);
  assert.ok(!after.some(i => i.type === '数值' && i.severity === '冲突'), '复查后数值冲突应消失');
  assert.strictEqual(s.project.chapters[1 + 1].status, 'done');

  // 本地问答
  const a = askLocal(s.project, '那张地图现在在谁手里？', c2);
  assert.ok(a.text.includes('林晚'), a.text);
  console.log('\n本地问答：\n' + a.text);
  console.log('\n备份版本：', s.listVersions(c2).length, '份；token 统计：', s.project.usage);

  const wallet = Store.create(path.join(dir, '新世界'), '新世界');
  wallet.addChapter('空白草稿');
  const w1 = wallet.addChapter('第1章', '林晚的钱包余额是5000元。港口通行许可从低到高分银章、金章、蓝章。林晚的港口通行许可是银章。');
  const w2 = wallet.addChapter('第2章', '她又花了2000块钱。她又花了500块钱。');
  const w3 = wallet.addChapter('第3章', '林晚又花了500块钱。她从剩下的2500元里花了200元。林晚的港口通行许可成了蓝章。');
  const w4 = wallet.addChapter('第4章', '周黎支付了300块钱。');
  const ordered = [w1, w2, w3, w4];
  assert.deepStrictEqual(wallet.project.settings.attrDefs, []);
  const tried = [];
  let interrupted = false;
  nextReply = messages => {
    const user = messages[1].content;
    const title = user.split('【待分析章节】')[1].split('\n')[0];
    tried.push(title);
    assert.ok(messages[0].content.includes('又花了2000块钱'));
    if (title === '第1章') return {
      synopsis: '建立余额与港口许可制度',
      facts: [
        { entity: '林晚', attr: '钱包余额', kind: 'number', op: 'set', after: 5000, quote: '钱包余额是5000元' },
        { entity: '世界设定', attr: '港口通行许可', kind: 'level', levels: ['银章', '金章', '蓝章'], after: '银章、金章、蓝章依次排列', quote: '港口通行许可从低到高分银章、金章、蓝章' },
        { entity: '林晚', attr: '港口通行许可', kind: 'level', after: '银章', quote: '林晚的港口通行许可是银章' },
      ],
    };
    if (title === '第2章') {
      assert.ok(user.includes('林晚 · 钱包余额=5000'));
      assert.ok(user.includes('银章、金章、蓝章依次排列'));
      if (!interrupted) { interrupted = true; throw new Error('模拟断网'); }
      return {
        synopsis: '两笔支出',
        facts: [
          { entity: '林晚', attr: '钱包余额', op: 'add', delta: -500, quote: '她又花了500块钱' },
          { entity: '林晚', attr: '钱包里的钱', op: 'add', before: 5000, delta: -2000, after: 3000, quote: '她又花了2000块钱' },
        ],
      };
    }
    if (title === '第3章') {
      assert.ok(user.includes('钱包余额=2500'));
      return {
        synopsis: '额外支出后，按错误余额付款并升到蓝章',
        facts: [
          { entity: '林晚', attr: '钱包余额', op: 'add', before: 2500, delta: -200, quote: '她从剩下的2500元里花了200元' },
          { entity: '林晚', attr: '港口通行许可', kind: 'level', after: '蓝章', quote: '林晚的港口通行许可成了蓝章' },
        ],
      };
    }
    return { synopsis: '记录未知基数的数值变动', facts: [
      { entity: '周黎', attr: '钱包余额', op: 'add', delta: -300, quote: '周黎支付了300块钱' },
    ] };
  };
  const paused = await recordBook(wallet, cfg);
  assert.deepStrictEqual({ done: paused.done, failedChapter: paused.failedChapter }, { done: 1, failedChapter: '第2章' });
  assert.strictEqual(wallet.project.chapters[3].analyzedHash, null);
  assert.ok(wallet.listVersions(w2).length);
  const reopened = Store.open(wallet.dir);
  const progress = new Set();
  const resumed = await recordBook(reopened, cfg, update => progress.add(update.id));
  assert.strictEqual(resumed.done, 3);
  assert.deepStrictEqual([...progress], ordered.slice(1));
  assert.deepStrictEqual(tried, ['第1章', '第2章', '第2章', '第3章', '第4章']);
  const lw = M.findEntity(reopened.project, '林晚');
  const history = M.historyOf(reopened.project, lw.id).filter(f => f.attr === '钱包余额');
  assert.deepStrictEqual(history.map(f => f.runningValue), [5000, 3000, 2500, 2000, 2300]);
  assert.deepStrictEqual(history.slice(1, 3).map(f => f.delta), [-2000, -500]);
  assert.strictEqual(history[1].before, null);
  assert.strictEqual(history[1].after, null);
  assert.ok(reopened.project.chapters[3].issues.some(i => i.type === '数值' && i.refQuote === '林晚又花了500块钱'));
  assert.ok(reopened.project.chapters[3].issues.some(i => i.type === '等级'));
  const zl = M.findEntity(reopened.project, '周黎');
  const unknown = M.stateAt(reopened.project, w4)[zl.id]['钱包余额'];
  assert.strictEqual(unknown.value, null);
  assert.strictEqual(unknown.relativeChange, -300);
  assert.strictEqual((await recordBook(reopened, cfg)).done, 0);
  assert.strictEqual(tried.length, 5);
  console.log('批量回归：按章提交、失败后重开续录、识别两笔短句支出、补抓明确支付、未知基数和原文对照均通过。');

  nextReply = messages => {
    const context = JSON.parse(messages[1].content.split('【已录入的记忆】\n')[1]);
    assert.deepStrictEqual(context.map(ch => ch.id), [w1, w2], '图谱不应含有后续章节');
    return { label: '账目变化', children: [
      { label: '两笔支出', chapterId: w2 },
      { label: '不可跳转的后文引用', chapterId: w3 },
    ] };
  };
  await generateDiagram(reopened, w2, 'logic', cfg);
  const graphStore = Store.open(wallet.dir);
  const graph = getDiagram(graphStore.project, w2, 'logic');
  assert.strictEqual(graph.root.children[0].chapterId, w2);
  assert.strictEqual(graph.root.children[1].chapterId, null);
  assert.strictEqual(graph.stale, false);
  graphStore.project.chapters.find(ch => ch.id === w1).synopsis = '前情已更新';
  assert.strictEqual(getDiagram(graphStore.project, w2, 'logic').stale, true);
  console.log('图谱回归：可重新读取已保存的逻辑树，排除后文章节引用，前情变化后标为待更新。');

  const characters = Store.create(path.join(dir, '角色卡'), '角色卡');
  const intro = characters.addChapter('第1章');
  const meeting = characters.addChapter('第2章');
  const later = characters.addChapter('第3章');
  M.mergeAnalysis(characters.project, intro, '阿寻天性谨慎，眉尾有疤，穿着灰斗篷。', {
    facts: [
      { entity: '阿寻', attr: '个性', after: '谨慎', quote: '阿寻天性谨慎' },
      { entity: '阿寻', attr: '外貌', after: '眉尾有疤', quote: '眉尾有疤' },
      { entity: '阿寻', attr: '穿着', after: '灰斗篷', quote: '穿着灰斗篷' },
    ],
  });
  const person = M.findEntity(characters.project, '阿寻');
  const personState = (id, position) => M.stateAt(characters.project, id, position)[person.id];
  M.editCharacter(characters.project, meeting, person.id, { 主角关系: '成为林晚的向导', 最近衣着: '深蓝罩衣' });
  M.mergeAnalysis(characters.project, meeting, '他换上蓝罩衣。', {
    facts: [{ entity: '阿寻', attr: '衣着', after: '蓝罩衣', quote: '他换上蓝罩衣' }],
  });
  M.mergeAnalysis(characters.project, later, '阿寻找来一件红披肩穿上。', {
    facts: [{ entity: '阿寻', attr: '最近衣着', after: '红披肩', quote: '阿寻找来一件红披肩穿上' }],
  });
  assert.strictEqual(personState(meeting, 'start')['主角关系'], undefined);
  assert.strictEqual(personState(meeting, 'start')['最近衣着'].value, '灰斗篷');
  assert.strictEqual(personState(meeting, 'end')['最近衣着'].value, '深蓝罩衣');
  assert.strictEqual(personState(later, 'end')['最近衣着'].value, '红披肩');
  assert.strictEqual(personState(later, 'end')['主角关系'].value, '成为林晚的向导');
  assert.strictEqual(personState(later, 'end')['性格'].value, '谨慎');
  assert.strictEqual(personState(later, 'end')['外貌'].quote, '眉尾有疤');
  characters.save();
  assert.strictEqual(M.stateAt(Store.open(characters.dir).project, meeting)[person.id]['最近衣着'].source, '作者填写');
  M.editCharacter(characters.project, meeting, person.id, { 最近衣着: '' });
  assert.strictEqual(personState(meeting, 'end')['最近衣着'].value, '蓝罩衣');
  console.log('角色卡回归：旧属性名兼容、章初不剧透、作者修改保留、后续换装生效、清空后恢复原文记录。');

  const O = require('../src/core/outline');
  const planned = Store.create(path.join(dir, '小说大纲'), '小说大纲');
  planned.addChapter('空白草稿');
  const pc = planned.addChapter('第1章 雾夜');
  const body = '灯塔在凌晨熄灭。';
  planned.project.outline = O.importOutline('# 背景世界观\n海岛依赖灯塔。\n## 整体剧情\n寻找光源。\n第一章\n灯塔必须整夜常亮。\n第二章\n由来暂未揭示。\n第三章\n揭晓真相。');
  nextReply = messages => {
    assert.ok(messages[1].content.includes('灯塔必须整夜常亮'));
    assert.ok(!messages[1].content.includes('揭晓真相'));
    return { synopsis: '灯灭', issues: [
      { type: '大纲偏离', severity: '冲突', quote: '灯塔在凌晨熄灭', ref: '灯塔必须整夜常亮', desc: '灯塔状态不符' },
      { type: '大纲偏离', quote: '灯塔在凌晨熄灭', ref: '编造的依据', desc: '无来源' },
    ] };
  };
  assert.strictEqual((await completeChapter(planned, pc, body, cfg)).issues.length, 1);
  assert.ok((await completeChapter(planned, pc, body, cfg)).skipped);
  planned.project.outline.plot = planned.project.outline.plot.replace('灯塔必须整夜常亮', '灯塔在凌晨熄灭');
  nextReply = () => ({ synopsis: '灯灭，符合大纲', issues: [] });
  assert.strictEqual((await completeChapter(planned, pc, body, cfg)).skipped, false);
  assert.strictEqual(planned.project.chapters[1].issues.length, 0);
  const batches = [];
  nextReply = messages => {
    const input = JSON.parse(messages[1].content);
    if (!input.first) {
      assert.ok(input.references.length);
      return { world: '海岛规则', overview: '第六章高潮' };
    }
    batches.push([input.first, input.last]);
    return { chapters: Array.from({ length: input.last - input.first + 1 }, (_, i) => ({
      number: input.first + i, title: '海岛变故', plan: '守塔人行动。',
    })) };
  };
  const generated = await O.generateOutline(cfg, {
    idea: '海岛故事', chapters: 12, climaxes: 1, twists: '间隔两章',
    foreshadows: '跨五章', growth: '守塔人学会协作', keywords: '海岛小说', network: true,
  }, () => {}, () => {}, async () => [{ title: '某小说', url: 'https://zh.wikipedia.org/wiki/Novel', snippet: '公开资料' }]);
  assert.deepStrictEqual(batches, [[1, 10], [11, 12]]);
  assert.ok(generated.outline.plot.includes('第12章 海岛变故'));
  assert.ok(generated.outline.references.length);
  console.log('大纲回归：导入、章号匹配、双证据提醒、大纲修改触发重查、分批完整生成均通过。');

  const C = require('../src/core/coauthor');
  const authored = Store.create(path.join(dir, '共写'), '共写');
  const example = '她拿起灯，照着木阶往下走。她平常总爱说“慢着瞧”，一遇到风大便把帽檐揪下来。她推开门，台阶末端只有空荡荡的潮声。';
  authored.addChapter('第1章', example);
  const draft = authored.addChapter('第2章', '她走到码头。');
  const future = authored.addChapter('第3章', example + '结局秘密');
  authored.project.outline = { world: '城镇常年见不到日出', plot: '第2章 夜渡\n她决定乘船出海。' };
  nextReply = messages => {
    const input = JSON.parse(messages[1].content);
    assert.ok(input.authorSamples[0].text.includes('慢着瞧'));
    assert.ok(!input.authorSamples.some(sample => sample.text.includes('结局秘密')));
    assert.ok(input.outline.includes('她决定乘船出海'));
    assert.ok(messages[0].content.includes('单个角色的口头禅'));
    return { draft: '她扶住缆绳，往船头望去。', style: '短句；她会说“慢着瞧”。' };
  };
  const candidate = await C.generateCoauthor(authored, draft, { action: 'continue', instruction: '补一个过渡段' }, cfg);
  assert.strictEqual(authored.readChapter(draft), '她走到码头。');
  assert.ok(candidate.text.startsWith('她走到码头。\n\n'));
  authored.writeChapter(draft, '作者临时修改');
  assert.throws(() => C.applyCoauthor(authored, draft, candidate), /原稿已修改/);
  authored.writeChapter(draft, '她走到码头。');
  C.applyCoauthor(authored, draft, candidate);
  assert.ok(authored.listVersions(draft).length);
  const subsequent = C.collectAuthorStyle(Store.open(authored.dir), future);
  assert.ok(subsequent.profile.includes('慢着瞧'));
  assert.ok(!subsequent.samples.some(sample => sample.text.includes('扶住缆绳')));
  console.log('共写回归：作者片段与大纲参与生成，预览只读，接写保留原句，旧稿变化拦截，采用前备份，续章沿用文风。');

  const P = require('../src/core/proofread');
  const passage = '🐱他迫不急待地问,她差点没赶上。\n他阻止了传播淫秽视频的行为。\n“今晚下雨。';
  const proof = P.proofread(passage);
  assert.deepStrictEqual(new Set(proof.map(issue => issue.type)), new Set(['字词', '标点', '歧义', '敏感内容']));
  for (const issue of proof) assert.strictEqual(passage.slice(issue.offset, issue.offset + issue.length), issue.quote);
  assert.strictEqual(proof.find(i => i.type === '字词').suggestion, '迫不及待');
  assert.strictEqual(proof.find(i => i.quote === ',').offset, passage.indexOf(','));
  assert.ok(proof.some(i => i.quote === '“'));
  assert.strictEqual(P.proofread('她回答：“慢着……等灯亮。”').length, 0);
  nextReply = () => ({ issues: [
    { type: '歧义', quote: '今晚下雨', message: '需要确认这一句的说话人。' },
    { type: '字词', quote: '迫不急待', message: '错字。' },
    { type: '敏感内容', quote: '文中不存在', message: '忽略。' },
  ] });
  const improved = P.mergeProofread(proof, await P.proofreadAI(passage, cfg, () => {}));
  assert.strictEqual(improved.length, proof.length + 1);
  console.log('字符审核回归：四类检查、表情符号后的精确选区、标点配对、AI 引文验证和去重。');
  console.log('\n全部测试通过 ✔');
})().catch(e => { console.error(e); process.exit(1); });
