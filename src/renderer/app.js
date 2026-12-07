'use strict';
/* 续章 · 界面逻辑（原生 JS） */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const call = (...a) => window.api.call(...a);

const S = {
  project: null, settings: null, curId: null, text: '', dirty: false, editedAfterDone: false,
  savedAt: null, tab: 'summary', statePos: 'end', castQuery: '', openEnt: new Set(),
  busy: new Set(), progress: {}, showClosed: false, askResult: null,
  books: [], opening: false, batch: false, recordMessage: '', cardGroup: 'all', diagramMode: 'logic', diagramBusy: new Set(),
  characterOpen: false, characterReturn: 'writing', characterId: null, characterChapter: null, characterPosition: 'end',
  proof: null, proofPending: false,
};

// ---------- 工具 ----------
function toast(msg, type = '') {
  const el = document.createElement('div'); el.className = `toast ${type}`; el.textContent = msg;
  $('#toasts').appendChild(el); setTimeout(() => el.remove(), type === 'err' ? 7000 : 3800);
}
async function guard(fn) { try { return await fn(); } catch (e) { toast(e.message, 'err'); } }
function chapter(id = S.curId) { return S.project?.chapters.find(c => c.id === id); }
function fmtTime(t) { const d = new Date(t); return d.toTimeString().slice(0, 5); }
function setProject(p) { if (p) S.project = p; renderLeft(); renderPanel(); renderBanner(); refreshCharacters(); }

function modal({ title, body, foot, wide, onMount, cls = '' }) {
  const previous = document.activeElement;
  const root = document.createElement('div'); root.className = 'mask';
  root.innerHTML = `<div class="modal ${wide ? 'wide' : ''} ${cls}" role="dialog" aria-modal="true"><div class="modal-head"><span>${title}</span><button class="icon" data-x aria-label="返回">✕</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  const close = () => { root.remove(); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  root.addEventListener('mousedown', e => { if (e.target === root) close(); });
  $('[data-x]', root).onclick = close;
  $('#modal-root').appendChild(root);
  $('[data-x]', root).focus({ preventScroll: true });
  onMount && onMount(root, close);
  return { root, close };
}

/** 替代 prompt()：fields=[{key,label,value,type,hint}] */
function form(title, fields, okText = '确定') {
  return new Promise(resolve => {
    const body = fields.map(f => `<div class="field"><label>${esc(f.label)}</label>${f.type === 'textarea'
      ? `<textarea data-k="${f.key}">${esc(f.value || '')}</textarea>`
      : f.type === 'select' ? `<select data-k="${f.key}">${f.options.map(o => `<option value="${esc(o.value)}" ${o.value === f.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
      : `<input data-k="${f.key}" value="${esc(f.value || '')}">`}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ''}</div>`).join('');
    let done = false;
    const m = modal({
      title, body, foot: `<button class="btn" data-c>取消</button><button class="btn primary" data-ok>${okText}</button>`,
      onMount: (root, close) => {
        const first = $('input,textarea', root); first && setTimeout(() => { first.focus(); first.select && first.select(); }, 30);
        const ok = () => { const v = {}; $$('[data-k]', root).forEach(el => v[el.dataset.k] = el.value); done = true; close(); resolve(v); };
        $('[data-ok]', root).onclick = ok; $('[data-c]', root).onclick = () => { close(); };
        root.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT') ok(); });
        new MutationObserver(() => { if (!root.isConnected && !done) resolve(null); }).observe($('#modal-root'), { childList: true });
      },
    });
  });
}
function confirmBox(title, text, okText = '确定', danger = false) {
  return new Promise(resolve => {
    let done = false;
    modal({
      title, body: `<div>${text}</div>`, foot: `<button class="btn" data-c>取消</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${okText}</button>`,
      onMount: (root, close) => {
        $('[data-ok]', root).onclick = () => { done = true; close(); resolve(true); };
        $('[data-c]', root).onclick = () => close();
        new MutationObserver(() => { if (!root.isConnected && !done) resolve(false); }).observe($('#modal-root'), { childList: true });
      },
    });
  });
}

// ---------- 启动 ----------
async function boot() {
  window.api.onProgress(({ id, msg, batch, outline }) => {
    if (outline) {
      const status = $('#outline-ai-status');
      if (status) status.textContent = outline;
    } else if (batch) {
      S.recordMessage = `${batch.done + 1} / ${batch.total} · ${batch.title} · ${batch.msg}`;
      renderRecordStatus();
    } else { S.progress[id] = msg; renderStatus(); }
  });
  bindStatic();
  try {
    S.settings = await call('settings:get');
    await enterProject(await call('project:default'));
  } catch (e) { showWelcome(e.message); }
}

function showWelcome(message) {
  for (const id of ['#main', '#bookshelf', '#characters', '#topbar']) $(id).classList.add('hidden');
  $('#welcome').classList.remove('hidden');
  $('#startup-message').textContent = message;
  const r = S.settings?.recent || [];
  $('#recent').innerHTML = r.length ? `<div class="muted small" style="margin:0 12px 6px">最近打开</div>` + r.map(d => `<div class="item" data-dir="${esc(d)}" title="${esc(d)}">${esc(d)}</div>`).join('') : '';
  $$('#recent .item').forEach(el => el.onclick = () => switchProject('project:open', el.dataset.dir));
}

function bookColor(index) { return index % 5; }
function isCurrentBook(book) { return book.dir.toLowerCase() === S.project?.dir.toLowerCase(); }

async function loadBooks() {
  S.books = await call('project:list');
  const current = S.books.findIndex(isCurrentBook);
  $('#main').dataset.bookColor = bookColor(Math.max(0, current));
  $('#characters').dataset.bookColor = $('#main').dataset.bookColor;
  $('#book-tabs').innerHTML = S.books.map((book, i) => `
    <button class="book-tab" data-act="switch-book" data-book="${i}" data-book-color="${bookColor(i)}" ${isCurrentBook(book) ? 'aria-current="true"' : ''} title="${esc(book.name)}">
      <span class="tab-spine" aria-hidden="true"></span><span class="book-tab-name">${esc(book.name)}</span>
    </button>`).join('');
  $('#book-tabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

async function showBookshelf() {
  if (!S.project || S.opening || !$('#bookshelf').classList.contains('hidden')) return;
  S.opening = true;
  try {
    await saveNow();
    if (S.dirty) return;
    await loadBooks();
    $('#book-grid').innerHTML = S.books.map((book, i) => `
      <button class="shelf-book" data-act="switch-book" data-book="${i}" data-book-color="${bookColor(i)}">
        <span class="shelf-cover" aria-hidden="true"><img src="assets/book-pen.png" alt=""></span>
        <span class="shelf-info"><strong>${esc(book.name)}</strong><small>${book.count} 章 · 已完成 ${book.done} 章</small></span>
        <span aria-hidden="true" class="shelf-arrow">→</span>
      </button>`).join('');
    setCharacterView(false);
    $('#main').classList.add('hidden');
    $('#bookshelf').classList.remove('hidden');
    $('#book-grid button')?.focus({ preventScroll: true });
  } finally { S.opening = false; }
}

async function switchProject(action, dir) {
  if (S.opening || S.batch) return;
  if (S.busy.size) { toast('本章正在分析，完成后可切换书籍'); return; }
  S.opening = true;
  try {
    await saveNow();
    if (S.dirty) return;
    const p = await call(action, dir);
    if (p) await enterProject(p);
  } catch (e) { toast(e.message, 'err'); }
  finally { S.opening = false; }
}

function chooseBook(index) {
  const book = S.books[index];
  if (!book) return;
  if (isCurrentBook(book)) {
    setCharacterView(false);
    $('#bookshelf').classList.add('hidden'); $('#main').classList.remove('hidden');
    $('#editor').focus({ preventScroll: true });
  } else switchProject('project:open', book.dir);
}

async function enterProject(p) {
  S.project = p;
  S.curId = null; S.dirty = false; S.savedAt = null;
  S.recordMessage = '';
  S.proof = null;
  setCharacterView(false);
  S.characterId = null; S.characterChapter = null; S.characterPosition = 'end';
  $('#character-search').value = '';
  S.cardGroup = 'all'; S.diagramMode = 'logic';
  S.tab = 'summary'; S.statePos = 'end'; S.castQuery = ''; S.openEnt.clear(); S.showClosed = false;
  $('#bookshelf').classList.add('hidden'); $('#topbar').classList.remove('hidden');
  $('#welcome').classList.add('hidden'); $('#main').classList.remove('hidden');
  $('#book-name').textContent = p.name;
  $('#writing-book').textContent = p.name;
  const first = p.chapters.find(c => c.id === p.lastChapterId)
    || p.chapters.find(c => c.status === 'draft') || p.chapters[p.chapters.length - 1];
  setProject();
  if (first) {
    await openChapter(first.id);
    $('#editor').focus({ preventScroll: true });
  } else {
    const r = await call('chapter:new', '第1章');
    setProject(r.project);
    await openChapter(r.id);
    $('#editor').focus({ preventScroll: true });
  }
  syncTabs();
  await loadBooks();
}

const profileFields = [
  ['性格', '性格'], ['外貌', '外貌'], ['最近衣着', '最近衣着'],
  ['主角关系', '与主角或主角团的关系'], ['叙事角色', '叙事角色'],
];

function setCharacterView(open) {
  S.characterOpen = open;
  $('#characters').classList.toggle('hidden', !open);
  $('#open-characters').setAttribute('aria-pressed', String(open));
}

async function showCharacters() {
  if (S.characterOpen || S.batch || S.opening || !S.project) return;
  await saveNow();
  if (S.dirty) return;
  S.characterReturn = $('#bookshelf').classList.contains('hidden') ? 'writing' : 'shelf';
  S.characterChapter = S.curId;
  S.characterPosition = 'end';
  $('#main').classList.add('hidden');
  $('#bookshelf').classList.add('hidden');
  setCharacterView(true);
  $('#characters-back').textContent = S.characterReturn === 'shelf' ? '← 返回书架' : '← 返回写作';
  refreshCharacters();
  $('#character-search').focus({ preventScroll: true });
}

function leaveCharacters(goToWriting = false) {
  setCharacterView(false);
  if (S.characterReturn === 'shelf' && !goToWriting) {
    $('#bookshelf').classList.remove('hidden');
    $('#open-characters').focus();
  } else {
    $('#main').classList.remove('hidden');
    $('#editor').focus({ preventScroll: true });
  }
}

function refreshCharacters() {
  if (S.characterOpen) guard(renderCharacters);
}

async function renderCharacters() {
  const project = S.project;
  const active = chapter(S.characterChapter) || chapter() || project.chapters.at(-1);
  const position = S.characterPosition;
  $('#characters-book').textContent = project.name;
  const picker = $('#characters-chapter');
  picker.innerHTML = project.chapters.map(c => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('');
  if (active) picker.value = active.id;
  $$('#character-position button').forEach(b => b.classList.toggle('on', b.dataset.at === position));
  if (!active) {
    $('#character-list').innerHTML = '';
    $('#character-detail').innerHTML = '<div class="empty">这本书还没有章节</div>';
    return;
  }
  S.characterChapter = active.id;
  const all = await call('state:get', active.id, position, '人物');
  if (!S.characterOpen || project !== S.project || S.characterChapter !== active.id || S.characterPosition !== position) return;
  const order = new Map(project.chapters.map((c, i) => [c.id, i]));
  const limit = order.get(active.id) - (position === 'start' ? 1 : 0);
  const known = all.filter(e => Object.keys(e.state).length || (order.get(e.firstChapter) ?? Infinity) <= limit);
  const q = $('#character-search').value.trim().toLowerCase();
  const shown = known.filter(e => [e.name, ...(e.aliases || [])].some(label => label.toLowerCase().includes(q)));
  const role = e => ({ 主角: 0, 主角团: 1 }[e.state['叙事角色']?.value] ?? 2);
  shown.sort((a, b) => role(a) - role(b));
  const selected = shown.find(e => e.id === S.characterId) || shown[0];
  S.characterId = selected?.id ?? S.characterId;
  const directory = $('#character-list');
  directory.innerHTML = shown.map(e => `
    <button class="character-item" data-character="${esc(e.id)}" ${e === selected ? 'aria-current="true"' : ''}>
      <span class="character-initial" aria-hidden="true">${esc([...e.name][0])}</span>
      <span class="character-item-label">${esc(e.name)}${role(e) < 2 ? `<small>${esc(e.state['叙事角色'].value)}</small>` : ''}</span>
    </button>`).join('');
  $$('[data-character]', directory).forEach(btn => btn.onclick = () => {
    S.characterId = btn.dataset.character; refreshCharacters();
  });
  const detail = $('#character-detail');
  if (!selected) {
    detail.innerHTML = `<div class="empty">${q ? '没有匹配的角色' : '这个进度还没有角色记忆。完成章节或一键录入后即可查看。'}</div>`;
    return;
  }
  const entries = selected.state;
  const primaryKeys = new Set(profileFields.map(([key]) => key));
  const leads = known.filter(e => role(e) < 2).flatMap(e => [e.name, ...(e.aliases || [])]);
  const relationKeys = new Set(['与主角的关系', '与主角团的关系', ...leads.map(name => `与${name}的关系`)]);
  const relations = Object.entries(entries).filter(([key]) => relationKeys.has(key));
  const inferred = selected.history.filter(f => !f.confirmed && f.attr === '性格' && (order.get(f.chapterId) ?? Infinity) <= limit).at(-1);
  const history = selected.history.filter(f => (order.get(f.chapterId) ?? Infinity) <= limit);
  const link = (entry) => entry.source === '作者填写' ? '<small class="muted">作者填写</small>'
    : `<button class="source-link" data-character-source="${esc(entry.factId)}">${esc(entry.chapterTitle)}</button>`;
  const field = (label, entry) => `<div class="character-field"><dt>${esc(label)}</dt><dd>
    ${entry ? `<span>${esc(entry.value ?? (entry.relativeChange == null ? '未知' : `基数未知，已记录净变动 ${entry.relativeChange}`))}</span>${link(entry)}` : '<span class="muted">暂无记录</span>'}
  </dd></div>`;
  if (entries['主角关系']) relations.unshift(['', entries['主角关系']]);
  const relationship = !relations.length ? field('与主角或主角团的关系')
    : `<div class="character-field"><dt>与主角或主角团的关系</dt><dd>${relations.map(([key, value]) =>
      `<span>${key ? `${esc(key)}：` : ''}${esc(value.value)} ${link(value)}</span>`).join('')}</dd></div>`;
  detail.innerHTML = `
    <article class="card character-profile">
      <div class="character-profile-head">
        <div><h2>${esc(selected.name)}</h2>${selected.aliases?.length ? `<div class="small muted">${esc(selected.aliases.join(' / '))}</div>` : ''}</div>
        <div class="row gap"><button class="btn sm" id="manage-character">管理角色</button><button class="btn primary sm" id="edit-character" ${position === 'start' ? 'disabled title="切到章末可编辑"' : ''}>编辑资料</button></div>
      </div>
      <dl class="character-fields">${field('性格', entries['性格'])}${field('外貌', entries['外貌'])}${field('最近衣着', entries['最近衣着'])}${relationship}</dl>
      ${inferred && !entries['性格'] ? `<p class="character-inference small">性格待确认：${esc(inferred.after)} <button class="source-link" data-character-source="${esc(inferred.id)}">${esc(inferred.chapterTitle)}</button></p>` : ''}
      ${selected.note ? `<p class="small muted">${esc(selected.note)}</p>` : ''}
      ${Object.entries(entries).some(([key]) => !primaryKeys.has(key) && !relationKeys.has(key)) ? `<h3>其他状态</h3><dl class="character-fields">
        ${Object.entries(entries).filter(([key]) => !primaryKeys.has(key) && !relationKeys.has(key)).map(([key, entry]) => field(key, entry)).join('')}</dl>` : ''}
      ${history.length ? `<details class="character-history"><summary>变化记录 · ${history.length}</summary>${history.slice().reverse().map(f =>
        `<div><span>${esc(f.attr)}：${factText(f)} ${f.confirmed ? '' : '<span class="tag pending">待确认</span>'}</span>
        ${f.source === '作者填写' ? `<small class="muted">${esc(f.chapterTitle)} · 作者填写</small>`
          : `<button class="source-link" data-character-source="${esc(f.id)}">${esc(f.chapterTitle)}</button>`}</div>`).join('')}</details>` : ''}
    </article>`;
  $('#edit-character').onclick = () => guard(() => editCharacterCard(active, selected));
  $('#manage-character').onclick = () => guard(() => editEntity(selected, all));
  $$('[data-character-source]', detail).forEach(button => button.onclick = () => {
    const fact = selected.history.find(f => f.id === button.dataset.characterSource);
    if (!fact?.quote) { toast('这条记忆没有可定位的原文'); return; }
    leaveCharacters(true);
    guard(() => jumpChapterQuote(fact.chapterId, fact.quote, fact.offset, fact.qlen));
  });
}

async function editCharacterCard(ch, entity) {
  const values = Object.fromEntries(profileFields.map(([key]) => [key, String(entity.state[key]?.value ?? '')]));
  const fields = profileFields.map(([key, label], index) => ({
    key: String(index), label, type: key === '叙事角色' ? 'select' : 'textarea', value: values[key],
    options: [{ value: '', label: '未指定' }, ...['主角', '主角团', '其他'].map(value => ({ value, label: value }))],
    hint: key === '最近衣着' ? '本次修改从所选章节末开始生效。后文出现新衣着时会更新。' : '',
  }));
  const result = await form(`编辑角色资料 · ${esc(entity.name)}`, fields, '保存');
  if (!result) return;
  const changed = {};
  for (const [i, [key]] of profileFields.entries()) {
    if (result[i].trim() !== values[key]) changed[key] = result[i];
  }
  if (!Object.keys(changed).length) return;
  setProject(await call('character:edit', ch.id, entity.id, changed));
  toast('角色资料已保存', 'ok');
}

// ---------- 左栏 ----------
function renderLeft() {
  const p = S.project; if (!p) return;
  $('#chapter-list').innerHTML = p.chapters.map(c => {
    const open = (c.issues || []).filter(i => i.status === 'open');
    const hard = open.filter(i => i.severity === '冲突').length, soft = open.length - hard;
    const dot = c.job ? 'job' : c.status;
    const title = c.job ? '分析未完成' : ({ draft: '草稿', done: '已完成', stale: '前文有改动，待复查' }[c.status] || '');
    return `<div class="ch ${c.id === S.curId ? 'on' : ''}" data-id="${c.id}">
      <span class="dot ${dot}" title="${title}"></span><span class="t">${esc(c.title)}</span>
      ${hard ? `<span class="badge">${hard}</span>` : soft ? `<span class="badge soft">${soft}</span>` : ''}
      <span class="ops"><button class="icon" data-op="up" title="上移">↑</button><button class="icon" data-op="down" title="下移">↓</button><button class="icon" data-op="rename" title="重命名">✎</button><button class="icon" data-op="del" title="删除">×</button></span></div>`;
  }).join('') || `<div class="empty">还没有章节</div>`;
  $$('#chapter-list .ch').forEach(el => {
    el.onclick = (e) => {
      const op = e.target.dataset.op, id = el.dataset.id;
      if (op) { e.stopPropagation(); chapterOp(op, id); return; }
      openChapter(id);
    };
  });
  const u = p.usage || {};
  $('#usage').innerHTML = `<span>API 调用 <b>${u.calls || 0}</b> 次</span><span>输入 <b>${(u.prompt || 0).toLocaleString()}</b> · 输出 <b>${(u.completion || 0).toLocaleString()}</b> tokens</span><span>缓存命中 <b>${(u.cached || 0).toLocaleString()}</b> tokens</span>`;
  renderRecordStatus();
}

function renderRecordStatus() {
  const button = $('[data-act="record-book"]');
  const paused = S.project?.chapters.some(c => c.job);
  button.textContent = S.batch ? '正在录入…' : paused ? '继续一键录入' : '一键录入';
  button.disabled = S.batch;
  $('#record-status').textContent = S.recordMessage || (paused ? '有章节等待继续录入' : '按顺序分析本书待录入章节');
}

async function chapterOp(op, id) {
  const c = chapter(id);
  if (op === 'up' || op === 'down') return guard(async () => setProject(await call('chapter:move', id, op === 'up' ? -1 : 1)));
  if (op === 'rename') {
    const v = await form('重命名章节', [{ key: 'title', label: '章节标题', value: c.title }]);
    if (v && v.title.trim()) guard(async () => { setProject(await call('chapter:rename', id, v.title.trim())); if (id === S.curId) $('#chapter-title').value = v.title.trim(); });
  }
  if (op === 'del') {
    if (!(await confirmBox('删除章节', `确定删除「${esc(c.title)}」？正文会移到 backups/_deleted，相关记忆一并删除。`, '删除', true))) return;
    guard(async () => {
      const p = await call('chapter:delete', id);
      setProject(p);
      if (id === S.curId) { const n = p.chapters[0]; if (n) openChapter(n.id); else { S.curId = null; renderEditor(); } }
    });
  }
}

// ---------- 编辑器 ----------
async function openChapter(id) {
  if (S.dirty) await saveNow();
  if (S.dirty) return;
  if (S.curId !== id && S.tab === 'proof') { S.tab = 'summary'; syncTabs(); }
  S.curId = id;
  S.text = await call('chapter:read', id, true);
  S.dirty = false; S.editedAfterDone = false; S.askResult = null; S.savedAt = null;
  renderEditor(); renderLeft(); renderPanel(); renderBanner();
}

function renderEditor() {
  const c = chapter();
  const ed = $('#editor');
  $('#chapter-title').value = c ? c.title : '';
  $('#chapter-title').disabled = !c; ed.disabled = !c;
  ed.value = c ? S.text : '';
  ed.scrollTop = 0;
  renderStatus();
}

function countWords(t) { return (t.match(/[\u4e00-\u9fa5]/g) || []).length + (t.match(/[A-Za-z0-9]+/g) || []).length; }

function renderStatus() {
  const c = chapter();
  $('#st-count').textContent = c ? `${countWords(S.text).toLocaleString()} 字` : '';
  $('#st-save').textContent = !c ? '' : S.dirty ? '正在保存…' : S.savedAt ? `已自动保存 ${fmtTime(S.savedAt)}` : '本地自动保存';
  const pr = $('#st-progress');
  const busy = c && S.busy.has(c.id);
  pr.classList.remove('err');
  if (busy) pr.textContent = '⏳ ' + (S.progress[c.id] || '处理中…');
  else if (S.busy.size) pr.textContent = `⏳ 后台分析 ${S.busy.size} 章…`;
  else if (c && c.status !== 'draft' && S.editedAfterDone) pr.textContent = '本章已修改，写完后再点一次「完成本章」';
  else if (c && c.status === 'done') pr.textContent = `✓ 已完成 ${c.doneAt ? new Date(c.doneAt).toLocaleString() : ''}`;
  else pr.textContent = '';
  const btn = $('#btn-complete');
  btn.disabled = !c || busy;
  btn.textContent = busy ? '分析中…' : (c && c.status !== 'draft' && !S.editedAfterDone ? '重新核查' : '完成本章');
  const mode = S.project?.settings.writingMode === 'coauthor' ? 'coauthor' : 'solo';
  $$('[data-mode-write]').forEach(button => {
    const selected = button.dataset.modeWrite === mode;
    button.classList.toggle('on', selected);
    button.setAttribute('aria-pressed', String(selected));
    button.disabled = !c || Boolean(busy);
  });
  const coauthor = $('#btn-coauthor');
  coauthor.classList.toggle('hidden', mode !== 'coauthor');
  coauthor.disabled = !c || Boolean(busy);
  const proof = $('#btn-proofread');
  const verdict = currentProof();
  proof.disabled = !c || !S.text.trim() || S.proofPending;
  proof.textContent = S.proofPending ? '审核中…' : verdict ? `字符审核 · ${verdict.issues.length}` : '字符审核';
}

async function changeWritingMode(mode) {
  if (!S.project || S.batch || S.opening || S.busy.has(S.curId)) return;
  setProject(await call('project:settings', { writingMode: mode }));
  renderStatus();
}

async function showCoauthor() {
  const c = chapter();
  if (!c || S.project.settings.writingMode !== 'coauthor' || S.busy.has(c.id) || S.batch) return;
  if (!S.settings?.hasKey) { toast('先在设置中配置 AI 接口'); return showSettings(); }
  await saveNow();
  if (S.dirty || S.curId !== c.id) return;
  const dir = S.project.dir, base = S.text;
  const current = () => S.project?.dir === dir && S.curId === c.id && S.text === base && S.project.settings.writingMode === 'coauthor';
  modal({
    title: `AI 共写 · ${esc(c.title)}`, wide: true,
    body: `<div class="field"><label for="coauthor-action">共写方式</label><select id="coauthor-action">
      <option value="expand" ${!base.trim() ? 'selected' : ''}>扩写提纲</option>
      <option value="continue" ${base.trim() ? 'selected' : ''}>接写补齐</option>
      <option value="polish">润色与丰富细节</option>
      </select></div>
      <div class="field"><label for="coauthor-request">本章要求（可选）</label><textarea id="coauthor-request" placeholder="例如：补一段两人的争执，保留结尾的悬念。空白章节也可以在这里写本章提纲。"></textarea></div>
      <p class="small muted">生成时会把本章内容、大纲相关段落、已有记忆和本书作者原稿片段发给已配置的 AI 接口。</p>
      <div id="coauthor-status" role="status" class="small muted"></div>
      <div class="coauthor-compare hidden"><div class="field"><label for="coauthor-before">当前原稿</label><textarea id="coauthor-before" readonly>${esc(base)}</textarea></div>
      <div class="field"><label for="coauthor-after">AI 草稿</label><textarea id="coauthor-after" readonly></textarea></div></div>
      <details id="coauthor-style" class="hidden"><summary>查看本次参考的文风</summary><p id="coauthor-style-note"></p></details>`,
    foot: '<button class="btn" data-c>关闭</button><button class="btn" data-co-generate>生成预览</button><button class="btn primary hidden" data-co-apply>采用草稿</button>',
    onMount(root, close) {
      const generate = $('[data-co-generate]', root), adopt = $('[data-co-apply]', root);
      const mode = $('#coauthor-action', root), request = $('#coauthor-request', root), status = $('#coauthor-status', root);
      let candidate;
      $('[data-c]', root).onclick = close;
      generate.onclick = async () => {
        if (!current()) { status.textContent = '当前章节或正文已更改，请重新打开共写。'; return; }
        candidate = null; adopt.classList.add('hidden'); $('.coauthor-compare', root).classList.add('hidden');
        $('#coauthor-style', root).classList.add('hidden');
        generate.disabled = mode.disabled = request.disabled = true;
        status.textContent = '正在生成预览…';
        try {
          const result = await call('coauthor:generate', c.id, { action: mode.value, instruction: request.value });
          if (result.project && S.project?.dir === dir) setProject(result.project);
          if (!root.isConnected) return;
          candidate = result.candidate;
          $('#coauthor-after', root).value = candidate.text;
          $('.coauthor-compare', root).classList.remove('hidden');
          adopt.classList.remove('hidden');
          status.textContent = candidate.usedSamples.length ? `参考原稿：${candidate.usedSamples.join('、')}` : '前文原稿样本较少，本次主要依据你给出的本章内容和要求。';
          if (candidate.style) {
            $('#coauthor-style-note', root).textContent = candidate.style;
            $('#coauthor-style', root).classList.remove('hidden');
          }
        } catch (error) { status.textContent = error.message; }
        finally { generate.disabled = mode.disabled = request.disabled = false; }
      };
      adopt.onclick = async () => {
        if (!candidate || adopt.disabled) return;
        if (!current()) { status.textContent = '原稿已变化，草稿未采用。请基于最新内容重新生成。'; return; }
        adopt.disabled = generate.disabled = true;
        try {
          const result = await call('coauthor:apply', dir, c.id, candidate);
          S.text = result.text; S.dirty = false; S.editedAfterDone = true; S.savedAt = Date.now();
          setProject(result.project); renderEditor(); close();
          const editor = $('#editor'); editor.focus(); editor.setSelectionRange(editor.value.length, editor.value.length);
          toast('已采用草稿。可以继续编辑，写完再核查。', 'ok');
        } catch (error) { status.textContent = error.message; }
        finally { adopt.disabled = generate.disabled = false; }
      };
    },
  });
}

let saveTimer = null;
function onInput() {
  $('#editor').classList.remove('proof-highlight');
  S.text = $('#editor').value; S.dirty = true;
  const c = chapter(); if (c && c.status !== 'draft') S.editedAfterDone = true;
  clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 1200);
  renderStatus();
  if (S.tab === 'proof') renderPanel();
}
async function saveNow() {
  clearTimeout(saveTimer);
  if (!S.curId || !S.dirty) return;
  const id = S.curId, text = S.text;
  await guard(async () => { await call('chapter:save', id, text); S.savedAt = Date.now(); if (S.curId === id && S.text === text) S.dirty = false; });
  renderStatus();
}

/** 选中并滚动到原文位置 */
function jumpTo(offset, len) {
  const ed = $('#editor');
  if (offset == null || offset < 0) { toast('原文中未找到这句话（可能已修改）'); return; }
  const mirror = document.createElement('div');
  const cs = getComputedStyle(ed);
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', wordWrap: 'break-word', width: ed.clientWidth + 'px', font: cs.font, letterSpacing: cs.letterSpacing, padding: cs.padding, lineHeight: cs.lineHeight, boxSizing: 'border-box' });
  mirror.textContent = ed.value.slice(0, offset);
  document.body.appendChild(mirror);
  const y = mirror.scrollHeight; mirror.remove();
  ed.focus();
  ed.setSelectionRange(offset, offset + (len || 1));
  ed.scrollTop = Math.max(0, y - ed.clientHeight / 3);
}

function currentProof() {
  return S.proof?.dir === S.project?.dir && S.proof?.id === S.curId && S.proof?.text === S.text ? S.proof : null;
}

async function runProofread(deep = false) {
  if (S.proofPending || S.batch || !S.curId || !S.text.trim()) return;
  if (deep && !S.settings?.hasKey) { toast('配置 AI 接口后可以复查语境'); return showSettings(); }
  const address = { dir: S.project.dir, id: S.curId, text: S.text };
  S.proofPending = true; S.tab = 'proof'; syncTabs(); renderStatus();
  try {
    const result = await call('proofread', address.text, deep);
    if (result.project && S.project.dir === address.dir) setProject(result.project);
    if (S.project.dir === address.dir && S.curId === address.id && S.text === address.text) {
      S.proof = { ...result, ...address, picked: -1, deep: deep && !result.error };
    }
  } finally {
    S.proofPending = false; renderStatus(); if (S.tab === 'proof') renderPanel();
  }
}

function renderProof(panel) {
  const result = currentProof();
  const counts = result?.issues.reduce((all, item) => {
    all[item.type] = (all[item.type] || 0) + 1; return all;
  }, {});
  panel.innerHTML = `<div class="proof-tools"><strong class="proof-count">${result ? `共 ${result.issues.length} 个问题` : '字符审核'}</strong>
    <button class="btn sm" data-proof-start ${S.proofPending || !S.text.trim() ? 'disabled' : ''}>重新审核</button></div>
    ${S.proofPending ? '<p class="small muted" role="status">正在审核本章…</p>' : ''}
    ${!result && !S.proofPending ? '<p class="small muted">正文已变更，重新审核可更新结果。</p>' : ''}
    ${result ? `<p class="small muted">${Object.entries(counts).map(([key, n]) => `${esc(key)} ${n}`).join(' · ') || '本次未发现问题'}${result.deep ? ' · 含 AI 语境复查' : ''}</p>
      ${result.error ? `<p class="small muted">AI 复查未完成，以下为本地结果。${esc(result.error)}</p>` : ''}
      <div class="proof-tools"><button class="btn sm" data-proof-deep ${S.proofPending ? 'disabled' : ''} title="发送本章正文到已配置的 AI 接口">用 AI 复查语境</button><small class="muted">仅复查时调用接口</small></div>
      ${result.issues.map((issue, index) => `<button class="card proof-item" data-proof-index="${index}" ${result.picked === index ? 'aria-current="true"' : ''}>
        <span class="small muted">${esc(issue.type)} · 第 ${result.text.slice(0, issue.offset).split('\n').length} 行</span>
        <span class="proof-excerpt">${esc(issue.quote)}</span><span>${esc(issue.message)}</span>
        ${issue.suggestion ? `<small>建议：${esc(issue.suggestion)}</small>` : ''}
      </button>`).join('')}
      <details class="proof-sources"><summary>敏感内容参考</summary><p class="small muted">按公开内容规范提示需复核的风险。以平台实际审核为准。</p>
      ${result.sources.map(s => `<div><a href="${esc(s.url)}" target="_blank" rel="noopener" class="link">${esc(s.title)}</a></div>`).join('')}</details>` : ''}`;
  $('[data-proof-start]', panel).onclick = () => guard(() => runProofread());
  const ai = $('[data-proof-deep]', panel);
  if (ai) ai.onclick = () => guard(() => runProofread(true));
  $$('[data-proof-index]', panel).forEach(btn => btn.onclick = () => {
    if (currentProof() !== result) { renderPanel(); return; }
    const index = Number(btn.dataset.proofIndex), issue = result.issues[index];
    result.picked = index;
    $$('[data-proof-index]', panel).forEach(item => item.removeAttribute('aria-current'));
    btn.setAttribute('aria-current', 'true');
    $('#editor').classList.add('proof-highlight');
    jumpTo(issue.offset, issue.length);
  });
}
async function jumpChapterQuote(chId, quote, offset, len) {
  if (chId && chId !== S.curId) await openChapter(chId);
  if (offset != null && offset >= 0 && S.text.slice(offset, offset + (len || 0)).length) return jumpTo(offset, len);
  if (quote) {
    let i = S.text.indexOf(quote);
    if (i < 0) i = S.text.indexOf(quote.slice(0, 8));
    if (i >= 0) return jumpTo(i, quote.length);
  }
  toast('原文中未找到这句话（可能已修改）');
}

// ---------- 完成本章 ----------
async function completeChapter(id = S.curId, { force = false, silent = false } = {}) {
  if (S.opening || S.batch) return;
  const c = chapter(id); if (!c || S.busy.has(id)) return;
  if (id === S.curId) await saveNow();
  const text = id === S.curId ? S.text : await call('chapter:read', id);
  if (!text.trim()) { toast('本章还是空的'); return; }
  S.busy.add(id); S.progress[id] = '备份正文…'; renderStatus();
  try {
    const r = await call('chapter:complete', id, text, force || c.status === 'stale' || Boolean(c.job));
    S.project = r.project;
    if (id === S.curId) S.editedAfterDone = false;
    const u = r.usage;
    if (!silent) toast(r.skipped ? '正文未变化，已备份并完成本地核查（未调用 API）' : `已备份并更新记忆${u ? ` · 消耗 ${u.prompt + u.completion} tokens（缓存命中 ${u.cached}）` : ''}`, 'ok');
    if (r.affected && r.affected.length) toast(`前文改动影响了 ${r.affected.map(x => chapter(x)?.title).join('、')}，已标记为待复查`);
    const hard = r.issues.filter(i => i.status === 'open' && (i.severity === '冲突' || i.type === '大纲偏离'));
    if (hard.length && !silent) showConflicts(id, hard);
    else if (!silent && r.issues.some(i => i.status === 'open') && id === S.curId) { S.tab = 'issues'; syncTabs(); }
  } catch (e) {
    toast(e.message, 'err');
    S.project = await call('project:get');
  } finally {
    S.busy.delete(id); delete S.progress[id];
    setProject(); renderStatus();
  }
}

function quoteHtml(label, text, attrs) {
  return text ? `<div class="quote" ${attrs}><b>${label}</b>${esc(text)}</div>` : '';
}

function showOutline(quote = '') {
  if (!S.project || S.batch) return;
  const dir = S.project.dir;
  const saved = S.project.outline || {};
  let references = saved.references || [];
  modal({
    title: `小说大纲 · ${esc(S.project.name)}`, wide: true,
    body: `<div class="actions outline-actions"><button class="btn" data-import-outline>导入 TXT / Markdown</button><button class="btn" data-outline-ai>AI 策划与生成</button></div>
      <div class="field"><label for="outline-world">背景世界观</label><textarea id="outline-world" rows="5" placeholder="故事发生在哪里？世界如何运作？哪些设定不可违反？">${esc(saved.world)}</textarea></div>
      <div class="field"><label for="outline-plot">整体走向与分章计划</label><textarea id="outline-plot" rows="11" placeholder="先写全书主线，再按「第1章」「第2章」写关键事件、高潮和伏笔。">${esc(saved.plot)}</textarea></div>
      <div id="outline-references"></div>`,
    foot: '<button class="btn" data-c>取消</button><button class="btn primary" data-save-outline>保存大纲</button>',
    onMount(root, close) {
      const world = $('#outline-world', root), plot = $('#outline-plot', root);
      const fill = value => {
        world.value = value.world || ''; plot.value = value.plot || '';
        references = value.references || [];
        showReferences();
      };
      function showReferences() {
        const links = references.filter(r => /^https:\/\/zh\.wikipedia\.org\/wiki\//.test(r.url));
        $('#outline-references', root).innerHTML = links.length ? `<div class="small muted">联网参考</div><ul>${links.map(r =>
          `<li><a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a></li>`).join('')}</ul>` : '';
      }
      showReferences();
      if (quote) {
        const target = [world, plot].find(input => input.value.includes(quote));
        if (target) {
          const offset = target.value.indexOf(quote); target.focus(); target.setSelectionRange(offset, offset + quote.length);
          target.scrollTop = Math.max(0, target.value.slice(0, offset).split('\n').length - 3) * 20;
        }
      }
      $('[data-c]', root).onclick = close;
      $('[data-import-outline]', root).onclick = () => guard(async () => {
        const imported = await call('outline:import'); if (imported && root.isConnected) fill(imported);
      });
      $('[data-outline-ai]', root).onclick = () => showOutlineAI(value => { if (root.isConnected) fill(value); });
      $('[data-save-outline]', root).onclick = () => guard(async () => {
        if (S.project.dir !== dir) return;
        setProject(await call('outline:save', { world: world.value, plot: plot.value, references }));
        close(); toast('大纲已保存', 'ok');
      });
    },
  });
}

function showOutlineAI(apply) {
  if (!S.settings?.hasKey || !S.settings.baseUrl || !S.settings.model) { toast('先在设置中配置 AI 接口'); showSettings(); return; }
  const dir = S.project.dir;
  const fields = [
    ['chapters', '大致章节数', 'number', '预计写多少章？'],
    ['climaxes', '高潮点数量', 'number', '希望全书设置几个主要高潮？'],
    ['twists', '反转安排', 'text', '希望在哪些阶段反转？铺设与揭晓间隔几章？'],
    ['foreshadows', '伏笔跨度', 'text', '伏笔通常埋下后隔几章回收？有没有跨卷的伏笔？'],
    ['growth', '主角成长路线', 'text', '主角从哪里起步，付出什么代价，最终有何变化？'],
  ];
  modal({
    title: 'AI 大纲策划', wide: true,
    body: `<div class="field"><label for="outline-idea">你的故事构想</label><textarea id="outline-idea" rows="4" placeholder="用一段话描述主角、背景和你想写的故事。"></textarea></div>
      <button class="btn" data-outline-coach>按构想追问并给建议</button>
      <div class="outline-parameters">${fields.map(([key, label, type, question]) => `<div class="field"><label for="outline-${key}">${label}</label>
      <input id="outline-${key}" type="${type}" ${key === 'chapters' ? 'min="1" max="300"' : key === 'climaxes' ? 'min="0" max="300"' : ''}><div class="hint" data-question="${key}">${question}</div></div>`).join('')}</div>
      <div class="field"><label for="outline-keywords">联网参考关键词</label><input id="outline-keywords" placeholder="小说书名或公开类型，例如《三体》、武侠小说">
      <label class="row gap"><input id="outline-network" type="checkbox" checked>检索中文维基百科的公开小说条目</label><div class="hint">检索只发送上方关键词。构想和回答会发给你配置的 AI 接口。</div></div>
      <div id="outline-ai-status" class="muted small" role="status"></div>`,
    foot: '<button class="btn" data-c>取消</button><button class="btn primary" data-outline-generate>生成完整大纲</button>',
    onMount(root, close) {
      const status = $('#outline-ai-status', root);
      const coach = $('[data-outline-coach]', root), generate = $('[data-outline-generate]', root);
      let busy = false;
      $('[data-c]', root).onclick = close;
      const read = key => $(`#outline-${key}`, root).value.trim();
      const run = async fn => {
        if (busy) return;
        busy = true; coach.disabled = generate.disabled = true;
        try { await fn(); }
        catch (e) { status.textContent = e.message; }
        finally { busy = false; coach.disabled = generate.disabled = false; }
      };
      coach.onclick = () => run(async () => {
        status.textContent = '正在根据构想准备问题…';
        const { guide, project } = await call('outline:coach', read('idea'));
        if (project && dir === S.project.dir) setProject(project);
        if (!root.isConnected) return;
        for (const [key] of fields) {
          if (typeof guide?.questions?.[key] === 'string') $(`[data-question="${key}"]`, root).textContent = guide.questions[key];
          const value = guide?.suggestions?.[key];
          if (!read(key) && ['number', 'string'].includes(typeof value)) $(`#outline-${key}`, root).value = value;
        }
        if (!read('keywords') && typeof guide?.keywords === 'string') $('#outline-keywords', root).value = guide.keywords;
        status.textContent = '可以修改推荐回答，再生成大纲。';
      });
      generate.onclick = () => run(async () => {
        status.textContent = '正在准备生成…';
        const input = Object.fromEntries(['idea', 'keywords', ...fields.map(([key]) => key)].map(key => [key, read(key)]));
        input.network = $('#outline-network', root).checked;
        if (input.network && !input.keywords) throw new Error('先填写公开检索关键词，或点击「按构想追问并给建议」获取建议。');
        const result = await call('outline:generate', input);
        if (result.project && dir === S.project.dir) setProject(result.project);
        if (!root.isConnected) return;
        apply(result.outline); close();
        toast(result.searchNote ? `大纲已生成。联网参考：${result.searchNote}` : '大纲已生成，可以编辑后保存', 'ok');
      });
    },
  });
}

function showConflicts(chId, list) {
  const c = chapter(chId);
  const body = `<div class="muted small" style="margin-bottom:10px">「${esc(c.title)}」有 ${list.length} 处需核对的提醒</div>` + list.map(i => `
    <div class="card issue 冲突" data-i="${i.id}">
      <div><span class="tag red">${esc(i.type)}</span></div>
      <div class="desc">${esc(i.desc)}</div>
      ${quoteHtml('本章', i.quote, `data-j="now"`)}
      ${i.ref ? quoteHtml(i.type === '大纲偏离' ? '大纲' : '前文', i.refQuote ? `${chapter(i.refChapterId)?.title || ''}：${i.refQuote}` : i.ref, `data-j="ref"`) : ''}
      <div class="actions"><button class="btn sm" data-s="intended">标为有意安排</button>${i.type === '大纲偏离' ? '<button class="btn sm" data-s="outline">修改大纲</button>' : ''}<button class="btn sm" data-s="fixed">修改本章</button></div>
    </div>`).join('');
  modal({
    title: '剧情核查提醒', body, cls: 'conflict-pop', foot: `<button class="btn primary" data-x2>知道了</button>`,
    onMount: (root, close) => {
      $('[data-x2]', root).onclick = close;
      $$('.card', root).forEach(card => {
        const i = list.find(x => x.id === card.dataset.i);
        $$('[data-j]', card).forEach(q => q.onclick = () => {
          if (q.dataset.j === 'ref' && !i.refChapterId && i.type !== '大纲偏离') return;
          close();
          if (q.dataset.j === 'now') jumpChapterQuote(chId, i.quote, i.offset, i.qlen);
          else if (i.type === '大纲偏离') showOutline(i.ref);
          else jumpChapterQuote(i.refChapterId, i.refQuote);
        });
        $$('[data-s]', card).forEach(b => b.onclick = () => guard(async () => {
          if (b.dataset.s === 'intended') { setProject(await call('issue:status', chId, i.id, 'intended')); card.remove(); if (!$('.card', root)) close(); }
          else if (b.dataset.s === 'outline') { close(); showOutline(i.ref); }
          else { close(); jumpChapterQuote(chId, i.quote, i.offset, i.qlen); }
        }));
      });
    },
  });
}

function renderBanner() {
  const b = $('#banner'); const c = chapter();
  const jobs = (S.project?.chapters || []).filter(x => x.job && !S.busy.has(x.id));
  if (jobs.length) {
    b.innerHTML = `<span>${jobs.map(x => esc(x.title)).join('、')} 已备份，但分析未完成${jobs[0].job.error ? `（${esc(jobs[0].job.error)}）` : ''}</span><button class="btn sm" data-resume>继续分析</button>`;
    b.classList.remove('hidden');
    $('[data-resume]', b).onclick = () => jobs.forEach(x => completeChapter(x.id, { force: true }));
  } else if (c?.outlinePending) {
    b.innerHTML = '<span>大纲已修改，本章可以按新大纲重新核查</span><button class="btn sm" data-ai>按新大纲核查</button>';
    b.classList.remove('hidden');
    $('[data-ai]', b).onclick = () => completeChapter(c.id, { force: true });
  } else if (c && c.status === 'stale') {
    b.innerHTML = `<span>前面章节有改动，本章的设定可能受影响</span><button class="btn sm" data-local>本地复查（免费）</button><button class="btn sm" data-ai>AI 重新核查</button>`;
    b.classList.remove('hidden');
    $('[data-local]', b).onclick = () => guard(async () => { setProject(await call('chapter:recheck', c.id)); toast('已用本地规则复查', 'ok'); S.tab = 'issues'; syncTabs(); });
    $('[data-ai]', b).onclick = () => completeChapter(c.id, { force: true });
  } else b.classList.add('hidden');
}

// ---------- 右栏 ----------
function syncTabs() { $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab)); renderPanel(); }

function renderPanel() {
  const c = chapter();
  const open = c ? (c.issues || []).filter(i => i.status === 'open' && i.severity !== '待确认').length : 0;
  $('#issue-badge').textContent = open || '';
  const panel = $('#panel');
  if (!c) { panel.innerHTML = `<div class="empty">新建或选择一个章节</div>`; return; }
  ({ summary: renderSummary, cast: renderCast, issues: renderIssues, ask: renderAsk, diagram: renderDiagram, proof: renderProof })[S.tab](panel, c);
}

function factText(f) {
  if (f.op === 'transfer') return `${esc(f.from || '?')} → ${esc(f.to)}`;
  if (f.op === 'add') {
    const delta = f.delta == null ? '' : `${Number(f.delta) < 0 ? '减少' : '增加'} ${esc(Math.abs(Number(f.delta)))}`;
    const value = f.after ?? f.runningValue;
    return [delta, value != null ? `变动后 ${esc(value)}` : !delta && '数值待定'].filter(Boolean).join(' · ');
  }
  return esc(f.after);
}

function renderSummary(panel, c) {
  if (c.status === 'draft' && !c.synopsis) {
    panel.innerHTML = `<div class="empty">写完本章后点「完成本章」<br>会自动备份，并在这里生成梗概、<br>人物变化与伏笔</div>`; return;
  }
  const p = S.project;
  const opened = p.foreshadows.filter(f => f.opened === c.id), closed = p.foreshadows.filter(f => f.closed === c.id);
  const idx = p.chapters.indexOf(c);
  const pending = p.foreshadows.filter(f => !f.closed && p.chapters.findIndex(x => x.id === f.opened) < idx);
  panel.innerHTML = `
    <div class="sec"><h4>梗概</h4><div class="card synopsis">${esc(c.synopsis) || '<span class="muted">（无）</span>'}</div></div>
    ${(c.events || []).length ? `<div class="sec"><h4>关键事件</h4><div class="card">${c.events.map(e => `<div class="event">${esc(e)}</div>`).join('')}</div></div>` : ''}
    <div class="sec"><h4>人物与设定变化 <span class="muted">${(c.facts || []).length}</span></h4><div class="card">${(c.facts || []).map(f => `
      <div class="fact" data-f="${f.id}"><div class="grow">
        <div><span class="who">${esc(f.entity)}</span> · ${esc(f.attr)}：${factText(f)}${f.source !== '叙述' ? `<span class="tag">${esc(f.source)}</span>` : ''}${f.confirmed ? '' : '<span class="tag pending">待确认</span>'}</div>
        ${f.quote ? `<div class="q" data-j>“${esc(f.quote)}”</div>` : ''}
      </div>${f.confirmed ? `<button class="icon" data-del title="删除这条记忆">✕</button>` : `<button class="btn sm" data-ok>确认</button><button class="icon" data-del title="删除">✕</button>`}</div>`).join('') || '<span class="muted">没有提取到变化</span>'}</div></div>
    ${opened.length || closed.length ? `<div class="sec"><h4>伏笔</h4><div class="card">
      ${opened.map(f => `<div class="event">埋下 <b>${f.id}</b> ${esc(f.desc)}</div>`).join('')}
      ${closed.map(f => `<div class="event">回收 <b>${f.id}</b> ${esc(f.desc)} <span class="tag green">已收</span></div>`).join('')}</div></div>` : ''}
    ${pending.length ? `<div class="sec"><h4>此前未回收的伏笔 <span class="muted">${pending.length}</span></h4><div class="card">${pending.map(f => `<div class="event"><b>${f.id}</b> ${esc(f.desc)} <span class="muted small">${esc(p.chapters.find(x => x.id === f.opened)?.title || '')}</span> <span class="link small" data-close="${f.id}">标为已回收</span></div>`).join('')}</div></div>` : ''}
  `;
  $$('.fact', panel).forEach(el => {
    const f = c.facts.find(x => x.id === el.dataset.f);
    const q = $('[data-j]', el); if (q) q.onclick = () => jumpTo(f.offset, f.qlen);
    const ok = $('[data-ok]', el); if (ok) ok.onclick = () => guard(async () => setProject(await call('fact:confirm', c.id, f.id)));
    $('[data-del]', el).onclick = () => guard(async () => setProject(await call('fact:delete', c.id, f.id)));
  });
  $$('[data-close]', panel).forEach(el => el.onclick = () => guard(async () => setProject(await call('foreshadow:update', el.dataset.close, { closed: c.id }))));
}

async function renderCast(panel, c) {
  const project = S.project;
  const position = S.statePos;
  const list = await call('state:get', c.id, position);
  if (S.tab !== 'cast' || S.curId !== c.id || S.project !== project || S.statePos !== position) return;
  const q = S.castQuery.trim();
  const idx = S.project.chapters.indexOf(c);
  const limit = S.statePos === 'start' ? idx - 1 : idx;
  const chIdx = (id) => S.project.chapters.findIndex(x => x.id === id);
  // 只显示截至此处已登场的对象，避免剧透后文
  const shown = list.filter(e => !q || e.name.includes(q) || (e.aliases || []).some(a => a.includes(q)))
    .filter(e => S.cardGroup === 'all' || e.type === S.cardGroup)
    .filter(e => Object.keys(e.state).length || (e.firstChapter && chIdx(e.firstChapter) >= 0 && chIdx(e.firstChapter) <= limit));
  const types = ['人物', '物品', '地点', '势力', '设定'];
  const groups = {}; for (const e of shown) (groups[types.includes(e.type) ? e.type : '设定'] ||= []).push(e);
  panel.innerHTML = `
    <div class="row gap" style="margin-bottom:12px">
      <div class="seg"><button data-pos="start" class="${S.statePos === 'start' ? 'on' : ''}">本章开头</button><button data-pos="end" class="${S.statePos === 'end' ? 'on' : ''}">本章结尾</button></div>
      <input class="grow" id="cast-q" placeholder="搜索本书记忆" value="${esc(S.castQuery)}">
    </div>
    <div class="seg cards-filter"><button data-group="all">全部</button><button data-group="人物">人物卡</button><button data-group="地点">场景地图卡</button></div>
    <div class="muted small" style="margin:-4px 0 10px">显示截至「${esc(c.title)}」${S.statePos === 'start' ? '开头' : '结尾'}的状态，不含之后章节</div>
    ${types.filter(t => groups[t]).map(t => `<div class="sec"><h4>${t === '人物' ? '人物角色卡' : t === '地点' ? '场景地图卡' : t} <span class="muted">${groups[t].length}</span></h4>${groups[t].map(e => {
      const hist = e.history.filter(h => S.project.chapters.findIndex(x => x.id === h.chapterId) <= (S.statePos === 'start' ? idx - 1 : idx));
      return `<div class="card ent" data-e="${e.id}">
        <div class="row"><span class="name grow">${esc(e.name)}</span>${(e.aliases || []).length ? `<span class="muted small">${esc(e.aliases.join(' / '))}</span>` : ''}<button class="icon" data-edit title="编辑">✎</button></div>
        ${Object.keys(e.state).length ? `<div class="attrs">${Object.entries(e.state).map(([k, v]) => `<span class="k">${esc(k.replace(/^路线:/, '通往 '))}</span><span>${esc(v.value ?? (v.relativeChange == null ? '未知' : `基数未知，已记录净变动 ${v.relativeChange}`))} <button class="source-link" data-h="${esc(v.factId)}">${esc(v.chapterTitle)}</button></span>`).join('')}</div>` : '<div class="muted small">此时尚无记录</div>'}
        ${hist.length ? `<button class="source-link history-link" data-history aria-expanded="${S.openEnt.has(e.id)}">变化记录 · ${hist.length}</button>` : ''}
        ${e.note ? `<div class="small muted" style="margin-top:4px">备注：${esc(e.note)}</div>` : ''}
        ${S.openEnt.has(e.id) ? `<div class="hist">${hist.map(h => `<div><span class="link" data-h="${h.id}" data-c="${h.chapterId}">${esc(h.chapterTitle)}</span> ${esc(h.attr)}：${factText(h)}${h.confirmed ? '' : ' <span class="tag pending">待确认</span>'}</div>`).join('') || '<span class="muted">无变化记录</span>'}</div>` : ''}
      </div>`;
    }).join('')}</div>`).join('') || `<div class="empty">还没有记忆。完成章节后，人物、物品、地点会出现在这里。</div>`}`;
  $$('[data-pos]', panel).forEach(b => b.onclick = () => { S.statePos = b.dataset.pos; renderPanel(); });
  $$('[data-group]', panel).forEach(b => {
    b.classList.toggle('on', b.dataset.group === S.cardGroup);
    b.onclick = () => { S.cardGroup = b.dataset.group; renderPanel(); };
  });
  const qi = $('#cast-q', panel);
  qi.oninput = () => { S.castQuery = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { renderPanel(); setTimeout(() => { const n = $('#cast-q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250); };
  $$('.ent', panel).forEach(el => {
    const e = list.find(x => x.id === el.dataset.e);
    el.onclick = (ev) => {
      if (ev.target.dataset.h) { const h = e.history.find(x => x.id === ev.target.dataset.h); if (h) jumpChapterQuote(h.chapterId, h.quote, h.offset, h.qlen); return; }
      if (ev.target.closest('[data-edit]')) { editEntity(e, list); return; }
      S.openEnt.has(e.id) ? S.openEnt.delete(e.id) : S.openEnt.add(e.id); renderPanel();
    };
  });
}

async function renderDiagram(panel, c) {
  const mode = S.diagramMode;
  const dir = S.project.dir;
  const key = JSON.stringify([dir, c.id, mode]);
  const stillHere = () => S.project?.dir === dir && S.curId === c.id && S.tab === 'diagram' && S.diagramMode === mode;
  const diagram = await call('diagram:get', c.id, mode);
  if (!stillHere()) return;
  const ready = S.project.chapters.slice(0, S.project.chapters.indexOf(chapter()) + 1).some(ch => ch.synopsis);
  const busy = S.diagramBusy.has(key);
  panel.innerHTML = `
    <div class="seg"><button data-mode="logic" class="${mode === 'logic' ? 'on' : ''}">逻辑树</button><button data-mode="mind" class="${mode === 'mind' ? 'on' : ''}">思维导图</button></div>
    <p class="small muted">使用截至「${esc(c.title)}」的已录入记忆。每次生成调用一次 AI，保存后可直接查看。</p>
    <div class="actions"><button class="btn primary" data-generate ${busy || !ready ? 'disabled' : ''}>${busy ? '正在生成…' : diagram ? '重新生成 · AI' : '生成 · AI'}</button>
      ${diagram ? '<button class="btn" data-view>展开查看</button>' : ''}</div>
    ${!ready ? '<p class="small muted">请先录入章节。</p>' : ''}
    ${diagram?.stale ? '<p class="small muted">相关章节记忆已更新，可重新生成。</p>' : ''}
    ${diagram ? `<div class="diagram-preview"><strong>${esc(diagram.root.label)}</strong><span class="small muted">依据 ${diagram.chapterCount} 章${diagram.total > diagram.chapterCount ? '（最近已录入章节）' : ''}</span></div>` : ''}
  `;
  $$('[data-mode]', panel).forEach(b => b.onclick = () => { S.diagramMode = b.dataset.mode; renderPanel(); });
  if (diagram) $('[data-view]', panel).onclick = () => openDiagram(diagram, mode);
  $('[data-generate]', panel).onclick = () => guard(async () => {
    if (S.diagramBusy.has(key)) return;
    if (!S.settings?.hasKey) return showSettings();
    S.diagramBusy.add(key); renderPanel();
    try {
      const result = await call('diagram:generate', c.id, mode);
      if (S.project?.dir === dir && result.project) setProject(result.project);
      if (stillHere()) openDiagram(result.diagram, mode);
    } finally {
      S.diagramBusy.delete(key);
      if (stillHere()) renderPanel();
    }
  });
}

function openDiagram(diagram, mode) {
  const renderNode = node => `<li><div class="diagram-node">
    ${node.relation ? `<span class="small muted">${esc(node.relation)}</span>` : ''}
    <strong>${esc(node.label)}</strong>${node.detail ? `<p>${esc(node.detail)}</p>` : ''}
    ${node.chapterId ? `<button class="source-link" data-chapter="${esc(node.chapterId)}">${esc(chapter(node.chapterId)?.title)}</button>` : ''}
  </div>${node.children.length ? `<ul>${node.children.map(renderNode).join('')}</ul>` : ''}</li>`;
  modal({
    title: mode === 'logic' ? '逻辑树' : '思维导图', wide: true,
    body: `<div class="diagram ${mode}"><ul>${renderNode(diagram.root)}</ul></div>`,
    onMount(root, close) {
      $$('[data-chapter]', root).forEach(button => button.onclick = () => {
        close(); guard(async () => { await openChapter(button.dataset.chapter); $('#editor').focus({ preventScroll: true }); });
      });
    },
  });
}

async function editEntity(e, list) {
  const others = list.filter(x => x.id !== e.id);
  const v = await form(`编辑：${esc(e.name)}`, [
    { key: 'name', label: '名称', value: e.name },
    { key: 'type', label: '类型', type: 'select', value: e.type, options: ['人物', '物品', '地点', '势力', '设定'].map(x => ({ value: x, label: x })) },
    { key: 'aliases', label: '别名（用 / 分隔）', value: (e.aliases || []).join(' / '), hint: '别名用于识别「沈公子」「他师兄」等称呼，帮助模型对上人' },
    { key: 'note', label: '固定备注（会随记忆一起提供给模型）', value: e.note || '' },
    { key: 'merge', label: '合并到（把这个对象当作另一个的别名）', type: 'select', value: '', options: [{ value: '', label: '不合并' }, ...others.map(x => ({ value: x.id, label: x.name }))] },
    { key: 'del', label: '删除', type: 'select', value: '', options: [{ value: '', label: '保留' }, { value: 'yes', label: '删除这个对象及其所有记忆' }] },
  ], '保存');
  if (!v) return;
  guard(async () => {
    if (v.del === 'yes') return setProject(await call('entity:delete', e.id));
    let p = await call('entity:update', e.id, { name: v.name.trim() || e.name, type: v.type, note: v.note.trim(), aliases: v.aliases.split(/[\/、,，]/).map(s => s.trim()).filter(Boolean) });
    if (v.merge) p = await call('entity:merge', e.id, v.merge);
    setProject(p);
  });
}

function renderIssues(panel, c) {
  const all = c.issues || [];
  const list = all.filter(i => S.showClosed || i.status === 'open');
  const order = { 冲突: 0, 疑点: 1, 待确认: 2 };
  list.sort((a, b) => (a.status !== 'open') - (b.status !== 'open') || order[a.severity] - order[b.severity]);
  const closedN = all.filter(i => i.status !== 'open').length;
  panel.innerHTML = `
    <div class="row" style="margin-bottom:10px"><span class="muted small grow">${c.status === 'draft' ? '完成本章后自动核查' : `冲突会弹窗提醒；疑点与待确认的记忆留在这里`}</span>
    ${closedN ? `<span class="link small" data-toggle>${S.showClosed ? '隐藏' : '显示'}已处理（${closedN}）</span>` : ''}</div>
    ${list.map(i => `<div class="card issue ${i.severity} ${i.status !== 'open' ? 'closed' : ''}" data-i="${i.id}">
      <div><span class="tag ${i.severity === '冲突' ? 'red' : i.severity === '待确认' ? 'pending' : ''}">${i.severity}</span><span class="tag">${esc(i.type)}</span><span class="tag">${i.origin === 'rule' ? '程序核对' : i.origin === 'ai' ? 'AI 审查' : '记忆'}</span>
      ${i.status === 'intended' ? '<span class="tag green">有意安排</span>' : i.status === 'ignored' ? '<span class="tag">已忽略</span>' : ''}</div>
      <div class="desc">${esc(i.desc)}</div>
      ${quoteHtml('本章', i.quote, 'data-j="now"')}
      ${i.ref ? quoteHtml(i.type === '大纲偏离' ? '大纲' : '依据', i.ref, 'data-j="ref"') : ''}
      <div class="actions">${i.origin === 'pending'
        ? `<button class="btn sm" data-a="confirm">确认写入记忆</button><button class="btn sm" data-a="drop">不记录</button>`
        : i.status === 'open' ? `${i.type === '大纲偏离' ? '<button class="btn sm" data-a="outline">修改大纲</button><button class="btn sm" data-a="chapter">修改本章</button>' : ''}<button class="btn sm" data-a="intended">有意安排</button><button class="btn sm" data-a="ignored">忽略</button>` : `<button class="btn sm" data-a="open">恢复</button>`}</div>
    </div>`).join('') || `<div class="empty">${c.status === 'draft' ? '本章还未完成' : '✓ 没有发现问题'}</div>`}`;
  const tg = $('[data-toggle]', panel); if (tg) tg.onclick = () => { S.showClosed = !S.showClosed; renderPanel(); };
  $$('.issue', panel).forEach(el => {
    const i = all.find(x => x.id === el.dataset.i);
    $$('[data-j]', el).forEach(q => q.onclick = () => q.dataset.j === 'now' ? jumpTo(i.offset, i.qlen)
      : i.type === '大纲偏离' ? showOutline(i.ref) : i.refChapterId ? jumpChapterQuote(i.refChapterId, i.refQuote) : null);
    $$('[data-a]', el).forEach(b => b.onclick = () => guard(async () => {
      const a = b.dataset.a;
      if (a === 'confirm') setProject(await call('fact:confirm', c.id, i.factId));
      else if (a === 'drop') setProject(await call('fact:delete', c.id, i.factId));
      else if (a === 'outline') showOutline(i.ref);
      else if (a === 'chapter') await jumpChapterQuote(c.id, i.quote, i.offset, i.qlen);
      else setProject(await call('issue:status', c.id, i.id, a));
    }));
  });
}

function renderAsk(panel, c) {
  const bookDir = S.project.dir;
  const r = S.askResult;
  panel.innerHTML = `
    <div class="ask-box"><input id="ask-q" placeholder="例如：青铜地图现在在谁手里？" value="${esc(r?.q || '')}"><button class="btn" data-local>查记忆</button></div>
    <div class="muted small" style="margin-bottom:12px">「查记忆」直接检索本地记忆，不耗 token；查不到再点「问 AI」，只发送相关记忆与梗概，不发送正文。截至：${esc(c.title)}</div>
    ${r ? `<div class="card answer">${esc(r.text)}</div>
      ${!r.ai ? `<div class="actions"><button class="btn sm" data-ai>问 AI</button></div>` : r.usage ? `<div class="muted small">消耗 ${r.usage.prompt + r.usage.completion} tokens</div>` : ''}` : ''}`;
  const input = $('#ask-q', panel);
  const go = (ai) => guard(async () => {
    const q = input.value.trim(); if (!q) return;
    if (ai) { S.askResult = { q, text: '思考中…', ai: true }; renderPanel(); }
    const res = await call('ask', q, c.id, ai);
    if (S.project?.dir !== bookDir || S.curId !== c.id) return;
    S.askResult = { q, text: res.text, ai, usage: res.usage };
    if (res.project) S.project = res.project;
    renderLeft(); renderPanel();
  });
  $('[data-local]', panel).onclick = () => go(false);
  input.onkeydown = e => { if (e.key === 'Enter') go(false); };
  const ai = $('[data-ai]', panel); if (ai) ai.onclick = () => go(true);
}

// ---------- 历史版本 ----------
async function showVersions() {
  const c = chapter(); if (!c) return;
  await saveNow();
  const list = await call('chapter:versions', c.id);
  if (!list.length) { toast('本章还没有备份。点「完成本章」时会自动生成快照。'); return; }
  const fmt = n => n.replace(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2}).*$/, '$1-$2-$3 $4:$5:$6');
  modal({
    title: `历史版本 · ${esc(c.title)}`, wide: true,
    body: `<div class="versions"><div class="list">${list.map((v, k) => `<div class="v ${k === 0 ? 'on' : ''}" data-n="${v.name}">${fmt(v.name)}<div class="muted small">${(v.size / 1024).toFixed(1)} KB</div></div>`).join('')}</div><pre id="ver-pre"></pre></div>`,
    foot: `<label class="row gap muted small grow"><input type="checkbox" id="ver-diff"> 与当前稿对比</label><button class="btn" data-c>关闭</button><button class="btn primary" data-restore>恢复此版本</button>`,
    onMount: (root, close) => {
      let cur = list[0].name, curText = '';
      const show = async () => {
        curText = await call('chapter:readVersion', c.id, cur);
        const pre = $('#ver-pre', root);
        if ($('#ver-diff', root).checked) pre.innerHTML = lineDiff(curText, S.text); else pre.textContent = curText;
      };
      $$('.v', root).forEach(el => el.onclick = () => { $$('.v', root).forEach(x => x.classList.remove('on')); el.classList.add('on'); cur = el.dataset.n; show(); });
      $('#ver-diff', root).onchange = show;
      $('[data-c]', root).onclick = close;
      $('[data-restore]', root).onclick = () => guard(async () => {
        const r = await call('chapter:restore', c.id, cur);
        S.text = r.text; S.dirty = false; S.editedAfterDone = true; setProject(r.project); renderEditor(); close();
        toast('已恢复（恢复前的稿子也已备份）。改完后点「完成本章」更新记忆。', 'ok');
      });
      show();
    },
  });
}

/** 简易按行对比：旧版本 vs 当前稿 */
function lineDiff(a, b) {
  const A = a.split('\n'), B = b.split('\n');
  const n = A.length, m = B.length;
  if (n * m > 4e6) return esc(a);
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  let i = 0, j = 0, out = [];
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { out.push(esc(A[i])); i++; j++; }
    else if (j < m && (i >= n || dp[i][j + 1] >= dp[i + 1][j])) { out.push(`<span class="diff-add">${esc(B[j]) || ' '}</span>`); j++; }
    else { out.push(`<span class="diff-del">${esc(A[i]) || ' '}</span>`); i++; }
  }
  return `<div class="muted small" style="margin-bottom:8px">删除线 = 仅在旧版本中；绿色 = 当前稿新增</div>` + out.join('\n');
}

// ---------- 设置 ----------
async function showSettings() {
  S.settings = await call('settings:get');
  const st = S.settings, ps = S.project?.settings;
  const presetOpts = Object.entries(st.presets).map(([k, v]) => `<option value="${k}" ${k === st.provider ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
  const attrRow = (a = { name: '', kind: 'number' }) => `<div class="attr-row">
      <input data-a="name" value="${esc(a.name)}" placeholder="字段名">
      <select data-a="kind"><option value="number" ${a.kind === 'number' ? 'selected' : ''}>数值</option><option value="level" ${a.kind === 'level' ? 'selected' : ''}>等级</option><option value="text" ${a.kind === 'text' ? 'selected' : ''}>文本</option></select>
      <input data-a="levels" value="${esc((a.levels || []).join('<'))}" placeholder="等级从低到高，用 < 分隔">
      <label class="row gap small muted"><input type="checkbox" data-a="recover" ${a.recover ? 'checked' : ''}>可恢复</label>
      <button class="icon" data-rm>✕</button></div>`;
  modal({
    title: S.project ? `设置 · ${esc(S.project.name)}` : '设置', wide: true,
    body: `
      <div class="sec"><h4>AI 接口</h4>
        <div class="hint">「一键录入」和「完成本章」会把待分析章节发送到此接口。「问 AI」使用相关记忆和梗概。</div>
        <div class="row gap"><div class="field grow"><label>服务商</label><select id="s-provider">${presetOpts}</select></div>
        <div class="field grow"><label>模型</label><input id="s-model" value="${esc(st.model || '')}"></div></div>
        <div class="field"><label>接口地址（OpenAI 兼容）</label><input id="s-base" value="${esc(st.baseUrl || '')}"></div>
        <div class="field"><label>API Key ${st.hasKey ? '<span class="tag green">已保存</span>' : ''}</label><input id="s-key" type="password" placeholder="${st.hasKey ? '留空则不修改' : 'sk-…'}"><div class="hint">Key 经系统加密保存在本机，不写入小说文件夹。</div></div>
        <label class="row gap small muted"><input type="checkbox" id="s-json" ${st.jsonMode ? 'checked' : ''}> 使用 JSON 输出模式（若服务商报错可关闭）</label>
        <div class="actions"><button class="btn sm" data-test>测试连接</button><span id="s-test" class="small muted"></span></div>
      </div>
      ${ps ? `
      <div class="sec"><h4>自动识别与记忆</h4>
        <div class="hint">AI 从正文提取本书的世界规则、人物状态、等级、数量和收支。下面的字段和规则都可选，用来补充例外或指定严格核对方式。</div>
      </div>
      <div class="sec"><h4>补充核对字段（可选）</h4>
        <div id="attr-list">${ps.attrDefs.map(attrRow).join('')}</div>
        <button class="btn sm" data-add>＋ 添加字段</button>
        <div class="hint">例：境界(等级：炼气&lt;筑基&lt;金丹)、灵力(数值)、余额(数值)。勾选「可恢复」的数值，前后对不上时只提示疑点。</div>
      </div>
      <div class="sec"><h4>补充世界规则（可选）</h4>
        <div class="field"><textarea id="s-world" placeholder="例：灵力每日自然恢复约10点；凡人无法看见灵兽；故事发生在大周永安三年。">${esc(ps.worldNotes || '')}</textarea></div>
      </div>
      <div class="sec"><h4>补充 AI 审查偏好（可选）</h4>
        <div class="field"><textarea id="s-skill" style="min-height:72px" placeholder="例如：特别留意谁在什么时候知道秘密。">${esc(ps.skillPrompt || '')}</textarea><details class="hint"><summary>查看内置规则</summary><pre class="skill-preview">${esc(st.defaultSkill)}</pre></details></div>
      </div>` : ''}`,
    foot: `<button class="btn" data-c>取消</button><button class="btn primary" data-save>保存</button>`,
    onMount: (root, close) => {
      $('#s-provider', root).onchange = (e) => { const p = st.presets[e.target.value]; if (p.baseUrl) { $('#s-base', root).value = p.baseUrl; $('#s-model', root).value = p.model; } };
      const al = $('#attr-list', root);
      const bindRm = () => $$('[data-rm]', root).forEach(b => b.onclick = () => b.closest('.attr-row').remove());
      bindRm();
      const add = $('[data-add]', root); if (add) add.onclick = () => { al.insertAdjacentHTML('beforeend', attrRow()); bindRm(); };
      const saveApi = () => call('settings:set', { provider: $('#s-provider', root).value, baseUrl: $('#s-base', root).value.trim(), model: $('#s-model', root).value.trim(), apiKey: $('#s-key', root).value, jsonMode: $('#s-json', root).checked });
      $('[data-test]', root).onclick = () => guard(async () => { $('#s-test', root).textContent = '测试中…'; await saveApi(); try { $('#s-test', root).textContent = '✓ ' + await call('settings:test'); } catch (e) { $('#s-test', root).textContent = '✕ ' + e.message; } });
      $('[data-c]', root).onclick = close;
      $('[data-save]', root).onclick = () => guard(async () => {
        await saveApi();
        if (ps) {
          const attrDefs = $$('.attr-row', root).map(r => ({
            name: $('[data-a=name]', r).value.trim(), kind: $('[data-a=kind]', r).value,
            levels: $('[data-a=levels]', r).value.split(/[<＜,，、]/).map(s => s.trim()).filter(Boolean),
            recover: $('[data-a=recover]', r).checked,
          })).filter(a => a.name);
          const skill = $('#s-skill', root).value.trim();
          setProject(await call('project:settings', { attrDefs, worldNotes: $('#s-world', root).value, skillPrompt: skill === st.defaultSkill.trim() ? '' : skill }));
        }
        S.settings = await call('settings:get');
        close(); toast('设置已保存', 'ok');
      });
    },
  });
}

// ---------- 更多菜单 ----------
function showMenu(anchor, items) {
  $$('.menu').forEach(m => m.remove());
  const r = anchor.getBoundingClientRect();
  const m = document.createElement('div'); m.className = 'menu';
  m.style.left = r.left + 'px'; m.style.top = (r.bottom + 4) + 'px';
  m.innerHTML = items.map((it, k) => `<div data-k="${k}">${esc(it.label)}</div>`).join('');
  document.body.appendChild(m);
  m.onclick = (e) => { const k = e.target.dataset.k; if (k != null) { m.remove(); items[k].fn(); } };
  setTimeout(() => document.addEventListener('mousedown', function h(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('mousedown', h); } }), 0);
}

async function analyzeAll() {
  if (S.batch || S.busy.size || S.opening) return;
  if (!S.settings?.hasKey || !S.settings.baseUrl || !S.settings.model) {
    toast('填写并保存 API 设置后，就可以一键录入');
    return showSettings();
  }
  S.batch = true;
  const locked = ['#topbar', '#left', '#center', '#right'].map(id => $(id));
  locked.forEach(el => { el.inert = true; });
  S.recordMessage = '正在准备章节…';
  renderRecordStatus();
  try {
    await saveNow();
    if (S.dirty) { S.recordMessage = '请先保存当前草稿'; return; }
    const result = await call('chapter:record-book');
    setProject(result.project);
    if (result.error) {
      S.recordMessage = `已录入 ${result.done} 章 · 在「${result.failedChapter}」暂停`;
      toast(result.error, 'err');
    } else {
      S.recordMessage = result.done ? `已录入 ${result.done} 章 · ${result.chaptersWithConflicts} 章有冲突` : '本书的记忆已是最新';
      toast(S.recordMessage, 'ok');
    }
  } catch (e) {
    S.recordMessage = '录入暂停，可重新点击继续';
    toast(e.message, 'err');
  } finally {
    S.batch = false;
    locked.forEach(el => { el.inert = false; });
    renderRecordStatus();
    renderStatus();
  }
}

// ---------- 绑定 ----------
function bindStatic() {
  document.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
    ({
      'retry-default': () => switchProject('project:default'),
      'new-project': () => switchProject('project:new'),
      'open-project': () => switchProject('project:open'),
      'bookshelf': () => guard(showBookshelf),
      characters: () => guard(showCharacters),
      'leave-characters': () => leaveCharacters(),
      'switch-book': () => chooseBook(Number(e.target.closest('[data-book]').dataset.book)),
      settings: showSettings,
      outline: () => showOutline(),
      coauthor: () => guard(showCoauthor),
      proofread: () => { if (currentProof()) { S.tab = 'proof'; syncTabs(); } else guard(() => runProofread()); },
      'record-book': () => guard(analyzeAll),
      'new-chapter': () => guard(async () => {
        const n = S.project.chapters.length + 1;
        const v = await form('新章节', [{ key: 'title', label: '章节标题', value: `第${n}章 ` }]);
        if (!v) return;
        const r = await call('chapter:new', v.title.trim() || `第${n}章`);
        setProject(r.project); openChapter(r.id); setTimeout(() => $('#editor').focus(), 50);
      }),
      import: () => guard(async () => {
        await saveNow();
        if (S.dirty) return;
        const r = await call('chapter:import');
        if (r) { S.recordMessage = `已导入 ${r.count} 章，点击一键录入开始分析`; setProject(r.project); toast(S.recordMessage, 'ok'); if (r.firstId && !S.dirty) await openChapter(r.firstId); }
      }),
      more: () => showMenu(e.target.closest('[data-act]'), [
        { label: '批量完成未分析章节', fn: analyzeAll },
        { label: '打开项目文件夹', fn: () => call('project:reveal') },
        { label: '修改书名', fn: () => guard(async () => {
          const v = await form('修改书名', [{ key: 'name', label: '书名', value: S.project.name }]);
          if (!v?.name.trim()) return;
          setProject(await call('project:rename', v.name));
          $('#book-name').textContent = S.project.name;
          $('#writing-book').textContent = S.project.name;
          await loadBooks();
        }) },
        { label: '打开另一部小说', fn: () => switchProject('project:open') },
      ]),
      complete: () => completeChapter(),
      versions: showVersions,
    })[act]?.();
  });
  $('#characters-chapter').onchange = e => { S.characterChapter = e.target.value; refreshCharacters(); };
  $('#character-search').oninput = refreshCharacters;
  $$('#character-position button').forEach(b => b.onclick = () => { S.characterPosition = b.dataset.at; refreshCharacters(); });
  $('#editor').addEventListener('input', onInput);
  $$('[data-mode-write]').forEach(btn => btn.onclick = () => guard(() => changeWritingMode(btn.dataset.modeWrite)));
  $('#chapter-title').addEventListener('change', (e) => { const t = e.target.value.trim(); if (t && S.curId) guard(async () => setProject(await call('chapter:rename', S.curId, t))); });
  $$('.tabs button').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; syncTabs(); });
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || S.batch) return;
    const back = e.altKey && e.key === 'ArrowLeft';
    const modalClose = $('#modal-root .mask:last-child [data-x]');
    if (e.key === 'Escape' || back) {
      if (modalClose) { e.preventDefault(); modalClose.click(); return; }
      if ($('.menu')) { e.preventDefault(); $('.menu').remove(); return; }
      if (S.characterOpen) { e.preventDefault(); leaveCharacters(); return; }
      if (back) { e.preventDefault(); guard(showBookshelf); }
      return;
    }
    if (modalClose || $('#main').classList.contains('hidden')) return;
    if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveNow(); }
    if (e.ctrlKey && e.key === 'Enter') { e.preventDefault(); if (S.curId) completeChapter(); }
  });
  window.api.onCloseSave(async () => {
    await saveNow();
    return !S.dirty;
  });
}

boot();
