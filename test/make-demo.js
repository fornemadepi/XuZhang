'use strict';
// 生成演示项目（模拟 API 返回），用于界面预览：node test/make-demo.js <目录>
const fs = require('fs');
const path = require('path');
const llm = require('../src/core/llm');
let reply = null;
llm.chat = async () => ({ content: '', usage: { prompt: 2100, completion: 420, cached: 1500 }, json: reply });
const { Store } = require('../src/core/store');
const { completeChapter } = require('../src/core/pipeline');

(async () => {
  const dir = process.argv[2];
  fs.rmSync(dir, { recursive: true, force: true });
  const s = Store.create(dir, '青云遗卷');
  s.project.settings.worldNotes = '灵力不会自然恢复，只能靠丹药补充。';
  const cfg = { apiKey: 'x', baseUrl: 'x', model: 'x' };
  const t1 = '暮色压着青云山。\n\n沈砚是青云宗外门弟子，境界炼气，体内灵力一百二十点。师父临终前把青铜地图交给了他，只说了一句“去北冥”。\n\n山门外，一个黑衣人在山门外窥视，转身没入林中。';
  const t2 = '第二日清晨，沈砚在后山遇袭。\n\n他强催法诀，耗去五十点灵力，只余七十点，才勉强击退来人。\n\n林晚赶来时，他把青铜地图交给了林晚，托她暂时保管。';
  const t3 = '夜里，沈砚盘膝调息。\n\n他从剩下的九十点灵力里抽出一半，凝成一道剑气。随后，他从怀中取出青铜地图，借着月光细看。\n\n地图背面，隐约有一行小字。';
  const c1 = s.addChapter('第1章 遗卷'), c2 = s.addChapter('第2章 遇袭'), c3 = s.addChapter('第3章 月下');
  s.writeChapter(c1, t1); s.writeChapter(c2, t2); s.writeChapter(c3, t3);
  reply = {
    synopsis: '青云宗外门弟子沈砚在师父临终时得到青铜地图与“去北冥”的遗言，山门外有黑衣人窥视。',
    events: ['师父临终传下青铜地图', '遗言：去北冥', '黑衣人窥视山门'],
    new_entities: [{ name: '沈砚', type: '人物', aliases: ['沈公子'] }, { name: '青铜地图', type: '物品' }, { name: '青云宗', type: '势力' }, { name: '北冥', type: '地点' }],
    facts: [
      { entity: '沈砚', attr: '境界', op: 'set', after: '炼气', quote: '境界炼气', source: '叙述' },
      { entity: '沈砚', attr: '灵力', op: 'set', after: 120, quote: '体内灵力一百二十点', source: '叙述' },
      { entity: '沈砚', attr: '目标', op: 'set', after: '前往北冥', quote: '去北冥', source: '叙述' },
      { entity: '青铜地图', attr: '持有者', op: 'transfer', from: '师父', to: '沈砚', quote: '把青铜地图交给了他', source: '叙述' },
    ],
    foreshadow_open: [{ desc: '黑衣人的身份', quote: '一个黑衣人在山门外窥视' }, { desc: '北冥有什么', quote: '去北冥' }], issues: [],
  };
  await completeChapter(s, c1, t1, cfg);
  reply = {
    synopsis: '沈砚在后山遇袭，耗去五十点灵力击退来人，随后把青铜地图托付给赶来的林晚保管。',
    events: ['后山遇袭', '灵力剩七十点', '地图交给林晚'],
    new_entities: [{ name: '林晚', type: '人物' }],
    facts: [
      { entity: '沈砚', attr: '灵力', op: 'add', delta: -50, after: 70, quote: '耗去五十点灵力，只余七十点', source: '叙述' },
      { entity: '青铜地图', attr: '持有者', op: 'transfer', from: '沈砚', to: '林晚', quote: '他把青铜地图交给了林晚', source: '叙述' },
      { entity: '林晚', attr: '与沈砚的关系', op: 'set', after: '可信任的同伴', quote: '托她暂时保管', source: '推测' },
    ], issues: [],
  };
  await completeChapter(s, c2, t2, cfg);
  reply = {
    synopsis: '沈砚夜里调息，用一半灵力凝成剑气，又取出青铜地图，发现背面有小字。',
    events: ['凝成剑气', '发现地图背面小字'],
    facts: [
      { entity: '沈砚', attr: '灵力', op: 'add', before: 90, delta: -45, after: 45, quote: '从剩下的九十点灵力里抽出一半', source: '叙述' },
      { entity: '青铜地图', attr: '持有者', op: 'transfer', from: '沈砚', to: '沈砚', quote: '他从怀中取出青铜地图', source: '叙述' },
    ],
    foreshadow_open: [{ desc: '地图背面的小字', quote: '隐约有一行小字' }],
    issues: [{ severity: '疑点', type: '因果', desc: '第2章遇袭后未交代沈砚如何补充灵力，且设定灵力不会自然恢复。', quote: '从剩下的九十点灵力里抽出一半', ref: '设定：灵力不会自然恢复' }],
  };
  await completeChapter(s, c3, t3, cfg);
  s.addChapter('第4章');
  console.log('demo ok', dir);
})();
