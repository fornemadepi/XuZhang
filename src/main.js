'use strict';
const { app, BrowserWindow, ipcMain, dialog, safeStorage, shell, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { Store, decodeText } = require('./core/store');
const M = require('./core/memory');
const { completeChapter, recordBook, recheckLocal, askLocal, askAI, getDiagram, generateDiagram, addUsage } = require('./core/pipeline');
const O = require('./core/outline');
const { generateCoauthor, applyCoauthor } = require('./core/coauthor');
const P = require('./core/proofread');
const { chat, PRESETS } = require('./core/llm');
const { DEFAULT_SKILL } = require('./core/skill');

let win = null;
let store = null;
let recording = false;
const libraryDir = process.env.XUZHANG_LIBRARY_DIR || 'D:\\ai\\antigravity\\小说';

// ---------- 全局设置（API Key 使用系统加密存储） ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (_) { return { provider: 'deepseek', ...PRESETS.deepseek, jsonMode: true, recent: [] }; }
}
function saveSettings(s) { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 1)); }
function getApiKey(s) {
  if (!s.apiKeyEnc) return '';
  try {
    const buf = Buffer.from(s.apiKeyEnc, 'base64');
    return s.keyPlain ? buf.toString('utf8') : safeStorage.decryptString(buf);
  } catch (_) { return ''; }
}
function llmCfg() { const s = loadSettings(); return { baseUrl: s.baseUrl, model: s.model, apiKey: getApiKey(s), jsonMode: s.jsonMode !== false }; }

function remember(dir) {
  const s = loadSettings();
  s.recent = [dir, ...(s.recent || []).filter(x => x !== dir)].slice(0, 8);
  s.books = [...new Set([...(s.books || []), ...s.recent])];
  s.lastProject = dir; saveSettings(s);
}

function listBooks() {
  const settings = loadSettings();
  const local = fs.existsSync(libraryDir)
    ? fs.readdirSync(libraryDir, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => path.join(libraryDir, entry.name))
    : [];
  const dirs = new Map();
  for (const dir of [...local, ...(settings.books || []), ...(settings.recent || []), ...(store ? [store.dir] : [])]) {
    const resolved = path.resolve(dir);
    dirs.set(resolved.toLowerCase(), resolved);
  }
  const books = [];
  for (const dir of dirs.values()) {
    try {
      const project = store?.dir.toLowerCase() === dir.toLowerCase() ? store.project : Store.open(dir).project;
      books.push({
        dir, name: project.name, createdAt: project.createdAt || 0,
        count: project.chapters.length,
        done: project.chapters.filter(ch => ch.status === 'done' && !ch.job).length,
      });
    } catch (_) { /* An unavailable project can still be opened manually when restored. */ }
  }
  return books.sort((a, b) => a.createdAt - b.createdAt || a.dir.localeCompare(b.dir, 'zh-CN'));
}

function snapshot() { return store ? { dir: store.dir, ...store.project } : null; }
function need() { if (!store) throw new Error('请先新建或打开一部小说'); return store; }
function chapterOf(id) { const c = need().project.chapters.find(x => x.id === id); if (!c) throw new Error('章节不存在'); return c; }

function openDefaultProject() {
  const dir = path.join(libraryDir, '未命名小说');
  const project = fs.existsSync(path.join(dir, 'project.json'))
    ? Store.open(dir)
    : Store.create(dir, '未命名小说');
  if (!project.project.chapters.length) project.addChapter('第1章');
  store = project;
  remember(dir);
  return snapshot();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1000, minHeight: 640,
    backgroundColor: '#f8f5f1', title: '续章',
    icon: path.join(__dirname, 'renderer', 'assets', 'book-pen.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  let canClose = false;
  const allowClose = (event, saved) => {
    if (event.sender !== win.webContents || !saved) return;
    canClose = true;
    win.close();
  };
  ipcMain.on('close:ready', allowClose);
  win.once('closed', () => ipcMain.removeListener('close:ready', allowClose));
  win.on('close', (event) => {
    if (canClose || win.webContents.isCrashed() || win.webContents.isLoadingMainFrame()) return;
    event.preventDefault();
    win.webContents.send('close:save');
  });
}

app.whenReady().then(() => {
  const s = loadSettings();
  if (s.lastProject && fs.existsSync(path.join(s.lastProject, 'project.json'))) {
    try { store = Store.open(s.lastProject); } catch (_) { store = null; }
  }
  createWindow();
});
app.on('window-all-closed', () => app.quit());

// ---------- IPC ----------
function handle(name, fn) {
  ipcMain.handle(name, async (_e, ...args) => {
    try { return { ok: true, data: await fn(...args) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
}

// 设置
handle('settings:get', () => {
  const s = loadSettings();
  return { provider: s.provider, baseUrl: s.baseUrl, model: s.model, jsonMode: s.jsonMode !== false, hasKey: !!getApiKey(s), recent: s.recent || [], presets: PRESETS, defaultSkill: DEFAULT_SKILL };
});
handle('settings:set', (v) => {
  const s = loadSettings();
  Object.assign(s, { provider: v.provider, baseUrl: v.baseUrl, model: v.model, jsonMode: v.jsonMode });
  if (typeof v.apiKey === 'string' && v.apiKey.trim()) {
    if (safeStorage.isEncryptionAvailable()) { s.apiKeyEnc = safeStorage.encryptString(v.apiKey.trim()).toString('base64'); s.keyPlain = false; }
    else { s.apiKeyEnc = Buffer.from(v.apiKey.trim()).toString('base64'); s.keyPlain = true; }
  }
  saveSettings(s); return true;
});
handle('settings:test', async () => {
  const r = await chat(llmCfg(), [{ role: 'user', content: '只回复：连接成功' }], { maxTokens: 20, timeoutMs: 30000 });
  return r.content.trim();
});

// 项目
handle('project:get', () => snapshot());
handle('proofread', async (text, deep) => {
  const current = need();
  const local = P.proofread(text);
  if (!deep) return { issues: local, sources: P.SOURCES };
  try {
    const extra = await P.proofreadAI(text, llmCfg(), usage => { addUsage(current.project, usage); current.save(); });
    return { issues: P.mergeProofread(local, extra), sources: P.SOURCES, project: current === store ? snapshot() : null };
  } catch (error) {
    return { issues: local, sources: P.SOURCES, error: error.message, project: current === store ? snapshot() : null };
  }
});
handle('outline:save', (value) => {
  const current = need();
  const p = current.project;
  const previous = p.outline;
  p.outline = O.normalizeOutline(value);
  for (const ch of p.chapters) {
    if (!ch.analyzedHash) continue;
    const context = O.outlineContext(p, ch);
    if (context === O.outlineContext({ ...p, outline: previous }, ch)) continue;
    ch.outlinePending = Boolean(context) && (ch.outlineHash || '') !== O.outlineHash(context);
    ch.issues = (ch.issues || []).filter(i => i.type !== '大纲偏离');
  }
  current.save();
  return snapshot();
});
handle('outline:import', async () => {
  const result = await dialog.showOpenDialog(win, { title: '导入小说大纲', properties: ['openFile'], filters: [{ name: '文本大纲', extensions: ['txt', 'md', 'markdown'] }] });
  return result.canceled ? null : O.importOutline(decodeText(fs.readFileSync(result.filePaths[0])));
});
handle('outline:coach', async (idea) => {
  const current = need();
  const guide = await O.askOutline(llmCfg(), idea, usage => { addUsage(current.project, usage); current.save(); });
  return { guide, project: current === store ? snapshot() : null };
});
handle('outline:generate', async (input) => {
  const current = need();
  const output = await O.generateOutline(llmCfg(), input, usage => { addUsage(current.project, usage); current.save(); }, msg => {
    if (win && !win.isDestroyed()) win.webContents.send('progress', { outline: msg });
  }, keywords => O.lookupNovels(keywords, (url, options) => net.fetch(url.toString(), options)));
  return { ...output, project: current === store ? snapshot() : null };
});
handle('project:default', () => snapshot() || openDefaultProject());
handle('project:list', () => listBooks());
handle('project:rename', (name) => {
  const current = need();
  if (name.trim()) { current.project.name = name.trim(); current.save(); }
  return snapshot();
});
handle('project:new', async () => {
  if (recording) throw new Error('正在录入全书，请等待当前批次结束');
  fs.mkdirSync(libraryDir, { recursive: true });
  const r = await dialog.showSaveDialog(win, { title: '新建小说（选择保存位置并输入书名）', defaultPath: path.join(libraryDir, '我的小说'), buttonLabel: '创建' });
  if (r.canceled || !r.filePath) return null;
  if (fs.existsSync(path.join(r.filePath, 'project.json'))) store = Store.open(r.filePath);
  else { store = Store.create(r.filePath, path.basename(r.filePath)); store.addChapter('第1章'); }
  remember(store.dir); return snapshot();
});
handle('project:open', async (dir) => {
  if (recording) throw new Error('正在录入全书，请等待当前批次结束');
  if (!dir) {
    const r = await dialog.showOpenDialog(win, { title: '打开小说文件夹', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    dir = r.filePaths[0];
  }
  if (!fs.existsSync(path.join(dir, 'project.json'))) throw new Error('这个文件夹不是续章项目（缺少 project.json）');
  store = Store.open(dir); remember(dir); return snapshot();
});
handle('project:reveal', () => { shell.openPath(need().dir); return true; });
handle('project:settings', (patch) => { const p = need().project; Object.assign(p.settings, patch); store.save(); return snapshot(); });

// 章节
handle('chapter:read', (id, select = false) => {
  const current = need();
  chapterOf(id);
  if (select && current.project.lastChapterId !== id) {
    current.project.lastChapterId = id;
    current.save();
  }
  return current.readChapter(id);
});
handle('chapter:save', (id, text) => {
  const c = chapterOf(id); store.writeChapter(id, text);
  c.updatedAt = Date.now();
  return { status: c.status, changed: c.analyzedHash && c.status !== 'draft' };
});
handle('chapter:new', (title) => { const id = need().addChapter(title); return { id, project: snapshot() }; });
handle('chapter:rename', (id, title) => { chapterOf(id).title = title; store.save(); return snapshot(); });
handle('chapter:delete', (id) => { need().deleteChapter(id); return snapshot(); });
handle('chapter:move', (id, dir) => {
  const arr = need().project.chapters; const i = arr.findIndex(c => c.id === id); const j = i + dir;
  if (i < 0 || j < 0 || j >= arr.length) return snapshot();
  [arr[i], arr[j]] = [arr[j], arr[i]]; store.save(); return snapshot();
});
handle('chapter:import', async () => {
  need();
  const r = await dialog.showOpenDialog(win, { title: '导入 TXT', properties: ['openFile', 'multiSelections'], filters: [{ name: '文本', extensions: ['txt'] }] });
  if (r.canceled) return null;
  const head = /^[ \t\u3000]*(第[零〇一二两三四五六七八九十百千万0-9]+[章回节][^\n]{0,30})\s*$/gm;
  let count = 0, firstId = null;
  for (const f of r.filePaths) {
    const text = decodeText(fs.readFileSync(f)).replace(/\r\n?/g, '\n');
    const marks = [...text.matchAll(head)];
    if (marks.length >= 2) {
      for (let k = 0; k < marks.length; k++) {
        const start = marks[k].index + marks[k][0].length;
        const end = k + 1 < marks.length ? marks[k + 1].index : text.length;
        const id = store.addChapter(marks[k][1].trim(), text.slice(start, end).replace(/^\n+/, '').trimEnd());
        firstId ||= id; count++;
      }
    } else {
      const id = store.addChapter(path.basename(f, path.extname(f)), text.trimEnd());
      firstId ||= id; count++;
    }
  }
  return { count, firstId, project: snapshot() };
});

handle('chapter:complete', async (id, text, force) => {
  if (recording) throw new Error('正在录入全书，请等待当前批次结束');
  need();
  const res = await completeChapter(store, id, text, llmCfg(), {
    force, onProgress: (msg) => win && win.webContents.send('progress', { id, msg }),
  });
  return { ...res, project: snapshot() };
});
handle('coauthor:generate', async (id, input) => {
  const current = need();
  if (recording || current.project.settings.writingMode !== 'coauthor') throw new Error('请切换到「共写」，并等待正在运行的录入结束');
  const candidate = await generateCoauthor(current, id, input, llmCfg());
  addUsage(current.project, candidate.usage);
  current.save();
  return { candidate, project: current === store ? snapshot() : null };
});
handle('coauthor:apply', (dir, id, candidate) => {
  const current = need();
  if (recording || current.dir !== dir || current.project.settings.writingMode !== 'coauthor') throw new Error('请在原书的「共写」模式中采用草稿');
  const text = applyCoauthor(current, id, candidate);
  return { text, project: snapshot() };
});
handle('chapter:record-book', async () => {
  if (recording) throw new Error('本书正在录入');
  const current = need();
  recording = true;
  try {
    const result = await recordBook(current, llmCfg(), batch => {
      if (win && !win.isDestroyed()) win.webContents.send('progress', { batch });
    });
    return { ...result, project: snapshot() };
  } finally {
    recording = false;
  }
});
handle('chapter:recheck', (id) => { recheckLocal(need(), id); return snapshot(); });
handle('chapter:versions', (id) => need().listVersions(id));
handle('chapter:readVersion', (id, name) => need().readVersion(id, name));
handle('chapter:restore', (id, name) => {
  const s = need(); const cur = s.readChapter(id);
  if (cur.trim()) s.backupChapter(id, cur);          // 恢复前先备份当前稿
  const text = s.readVersion(id, name);
  s.writeChapter(id, text);
  const c = chapterOf(id); if (c.analyzedHash) c.status = 'draft';
  s.save(); return { text, project: snapshot() };
});

// 记忆
handle('state:get', (chapterId, position, type) => {
  const p = need().project;
  const st = M.stateAt(p, chapterId, position);
  return p.entities.filter(e => !type || e.type === type)
    .map(e => ({ ...e, state: st[e.id] || {}, history: M.historyOf(p, e.id) }));
});
handle('character:edit', (chapterId, entityId, fields) => {
  const current = need();
  M.editCharacter(current.project, chapterId, entityId, fields);
  current.save();
  return snapshot();
});
handle('diagram:get', (id, mode) => getDiagram(need().project, id, mode));
handle('diagram:generate', async (id, mode) => {
  const current = need();
  if (recording) throw new Error('请等待全书录入结束');
  const diagram = await generateDiagram(current, id, mode, llmCfg());
  return { diagram, project: current === store ? snapshot() : null };
});
function factOf(chId, factId) { const f = (chapterOf(chId).facts || []).find(x => x.id === factId); if (!f) throw new Error('记录不存在'); return f; }
function recheckFrom(chId) {
  const p = store.project; const idx = M.chapterIndex(p, chId);
  p.chapters.forEach((c, i) => { if (i >= idx && c.status !== 'draft' && c.analyzedHash) { const st = c.status; recheckLocal(store, c.id); if (i > idx && st === 'stale') c.status = 'stale'; } });
  store.save();
}
handle('fact:confirm', (chId, factId) => { factOf(chId, factId).confirmed = true; recheckFrom(chId); return snapshot(); });
handle('fact:delete', (chId, factId) => { const c = chapterOf(chId); c.facts = c.facts.filter(f => f.id !== factId); recheckFrom(chId); return snapshot(); });
handle('fact:edit', (chId, factId, patch) => { Object.assign(factOf(chId, factId), patch); recheckFrom(chId); return snapshot(); });
handle('issue:status', (chId, issueId, status) => {
  const i = (chapterOf(chId).issues || []).find(x => x.id === issueId);
  if (i) i.status = status; store.save(); return snapshot();
});
handle('entity:update', (id, patch) => {
  const e = need().project.entities.find(x => x.id === id); if (!e) throw new Error('对象不存在');
  Object.assign(e, patch); store.save(); return snapshot();
});
handle('entity:merge', (fromId, toId) => {
  const p = need().project; const a = p.entities.find(x => x.id === fromId), b = p.entities.find(x => x.id === toId);
  if (!a || !b) throw new Error('对象不存在');
  b.aliases = [...new Set([...(b.aliases || []), a.name, ...(a.aliases || [])])].filter(x => x !== b.name);
  for (const c of p.chapters) {
    for (const f of c.facts || []) if (f.entityId === fromId) { f.entityId = toId; f.entity = b.name; }
    if (c.characterEdits?.[fromId]) {
      if (b.type === '人物') c.characterEdits[toId] = { ...c.characterEdits[fromId], ...c.characterEdits[toId] };
      delete c.characterEdits[fromId];
    }
  }
  p.entities = p.entities.filter(x => x.id !== fromId); store.save(); return snapshot();
});
handle('entity:delete', (id) => {
  const p = need().project; p.entities = p.entities.filter(x => x.id !== id);
  for (const c of p.chapters) {
    c.facts = (c.facts || []).filter(f => f.entityId !== id);
    if (c.characterEdits) delete c.characterEdits[id];
  }
  store.save(); return snapshot();
});
handle('foreshadow:update', (id, patch) => { const f = need().project.foreshadows.find(x => x.id === id); if (f) Object.assign(f, patch); store.save(); return snapshot(); });

// 问答
handle('ask', async (question, chapterId, useAI) => {
  if (!useAI) return askLocal(need().project, question, chapterId);
  const r = await askAI(need(), question, chapterId, llmCfg());
  return { found: true, text: r.text, usage: r.usage, project: snapshot() };
});
