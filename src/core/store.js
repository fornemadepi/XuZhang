'use strict';
/**
 * 项目文件存储：
 *   <项目>/project.json            章节列表、记忆、设定
 *   <项目>/chapters/<id>.txt       正文（UTF-8）
 *   <项目>/backups/<id>/<时间>.txt  每次「完成本章」的快照
 *   <项目>/backups/_memory/<时间>.json  记忆快照
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

function sha(text) { return crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16); }

function stamp() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
}

/** 读取 TXT：自动识别 UTF-8 / UTF-16 / GBK */
function decodeText(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.slice(3).toString('utf8');
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.slice(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.slice(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch (_) { return new TextDecoder('gbk').decode(buf); }
}

const DEFAULT_SETTINGS = () => ({
  attrDefs: [],
  worldNotes: '',
  skillPrompt: '',
});

function newProject(name) {
  return {
    format: 1, name, createdAt: Date.now(),
    settings: DEFAULT_SETTINGS(),
    chapters: [], entities: [], foreshadows: [], usage: { prompt: 0, completion: 0, cached: 0, calls: 0 },
  };
}

class Store {
  constructor(dir) { this.dir = dir; this.project = null; }

  get file() { return path.join(this.dir, 'project.json'); }
  chapterFile(id) { return path.join(this.dir, 'chapters', `${id}.txt`); }

  static create(dir, name) {
    fs.mkdirSync(path.join(dir, 'chapters'), { recursive: true });
    const s = new Store(dir);
    s.project = newProject(name || path.basename(dir));
    s.save();
    return s;
  }

  static open(dir) {
    const s = new Store(dir);
    s.project = JSON.parse(fs.readFileSync(s.file, 'utf8'));
    const p = s.project;
    p.settings = { ...DEFAULT_SETTINGS(), ...(p.settings || {}) };
    p.entities ||= []; p.foreshadows ||= []; p.chapters ||= [];
    p.usage ||= { prompt: 0, completion: 0, cached: 0, calls: 0 };
    return s;
  }

  save() { atomicWrite(this.file, JSON.stringify(this.project, null, 1)); }

  readChapter(id) {
    const f = this.chapterFile(id);
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  }

  writeChapter(id, text) { atomicWrite(this.chapterFile(id), text); }

  nextId() {
    const max = this.project.chapters.reduce((m, c) => Math.max(m, parseInt(c.id) || 0), 0);
    return String(max + 1).padStart(4, '0');
  }

  addChapter(title, text = '') {
    const id = this.nextId();
    const n = this.project.chapters.length + 1;
    this.project.chapters.push({
      id, title: title || `第${n}章`, status: 'draft', analyzedHash: null, doneAt: null,
      synopsis: '', events: [], facts: [], foreshadowOpened: [], foreshadowClosed: [], issues: [],
    });
    this.writeChapter(id, text);
    this.save();
    return id;
  }

  /** 完成本章时的快照 */
  backupChapter(id, text) {
    const f = path.join(this.dir, 'backups', id, `${stamp()}.txt`);
    atomicWrite(f, text);
    return f;
  }

  backupMemory() {
    const dir = path.join(this.dir, 'backups', '_memory');
    atomicWrite(path.join(dir, `${stamp()}.json`), JSON.stringify(this.project));
    // 只保留最近 50 份记忆快照
    const files = fs.readdirSync(dir).filter(x => x.endsWith('.json')).sort();
    for (const x of files.slice(0, Math.max(0, files.length - 50))) fs.unlinkSync(path.join(dir, x));
  }

  listVersions(id) {
    const dir = path.join(this.dir, 'backups', id);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(x => x.endsWith('.txt')).sort().reverse().map(x => {
      const full = path.join(dir, x);
      const st = fs.statSync(full);
      return { name: x.replace('.txt', ''), file: full, size: st.size };
    });
  }

  readVersion(id, name) {
    const f = path.join(this.dir, 'backups', id, `${path.basename(name)}.txt`);
    return fs.readFileSync(f, 'utf8');
  }

  deleteChapter(id) {
    const text = this.readChapter(id);
    if (text) atomicWrite(path.join(this.dir, 'backups', '_deleted', `${id}-${stamp()}.txt`), text);
    const f = this.chapterFile(id);
    if (fs.existsSync(f)) fs.unlinkSync(f);
    this.project.chapters = this.project.chapters.filter(c => c.id !== id);
    this.project.foreshadows = this.project.foreshadows.filter(x => x.opened !== id);
    for (const x of this.project.foreshadows) if (x.closed === id) x.closed = null;
    this.save();
  }
}

module.exports = { Store, atomicWrite, sha, decodeText, stamp, DEFAULT_SETTINGS };
