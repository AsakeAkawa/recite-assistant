'use strict';
/* 可选配置：demo 页面会在加载本脚本前设置 window.RECITE_CONFIG 使用独立存储。 */
const RECITE_CONFIG = (typeof window !== 'undefined' && window.RECITE_CONFIG) || {};
const STORE_PREFIX = RECITE_CONFIG.storagePrefix || 'ra_';
/* ==================================================================
   背诵助手 · 本地记忆工具
   数据存浏览器 IndexedDB；评分即写，打开即读。
   布局：左目录 / 中内容 / 右小节概览；学习循环以「小节」为单位。
   ================================================================== */

/* ---------- 1. 语料解析 ---------- */
function hashId(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function parseCorpus(text, source) {
  source = source || '';
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const items = [], exams = [], units = [], kps = [];
  let unit = null, kp = null, inComment = false, subject = '未分类';

  for (const raw of lines) {
    const s = raw.trim();
    if (inComment) { if (s.indexOf('-->') >= 0) inComment = false; continue; }
    if (s.indexOf('<!--') === 0) { if (s.indexOf('-->') < 0) inComment = true; continue; }
    if (!s) continue;

    if (s.indexOf('@subject') === 0) {
      subject = s.slice(8).trim() || subject;
      continue;
    }
    if (s.indexOf('## ') === 0) {
      kp = s.slice(3).trim();
      kps.push({ subject: subject, unit: unit, name: kp });
    } else if (s.indexOf('# ') === 0) {
      unit = s.slice(2).trim(); kp = null; units.push(unit);
    } else if (s[0] === '>') {
      const m = s.match(/^>\s*真题[:：]\s*(.+)$/);
      if (m) exams.push({ subject: subject, unit: unit, kp: kp, raw: m[1].trim() });
    } else if (s.indexOf('- ') === 0) {
      const body = s.slice(2).trim();
      const idx = body.search(/[：:]/);
      if (idx < 2) continue;
      const name = body.slice(0, idx).trim();
      const content = body.slice(idx + 1).trim();
      if (!name || !content) continue;
      items.push({
        id: 'i' + hashId(subject + '|' + unit + '|' + (kp || '') + '|' + name),
        subject: subject, unit: unit, kp: kp, name: name, text: content, source: source
      });
    }
  }
  return { units: Array.from(new Set(units)), kps: kps, items: items, exams: exams, source: source };
}

/* ---------- 2. 记忆调度 ---------- */
function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function fmtDate(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function todayStr() { return fmtDate(new Date()); }
function addDays(date, n) {
  const d = new Date(date + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return fmtDate(d);
}

const SHAKY_STEPS = [1, 3, 7];
const KNOWN_STEPS = [3, 7, 15, 30];

function newProgress() {
  return { state: 'new', stage: 0, due: null, last: null, shaky: 0, known: 0, seen: 0 };
}

function rateProgress(p, kind, today) {
  const r = Object.assign({}, p);
  const sameDay = r.last === today;

  if (kind === 'shaky') {
    r.state = 'shaky';
    r.stage = 0;
    r.due = addDays(today, 1);
    r.shaky++;
  } else if (sameDay) {
    r.known++;
  } else if (r.state === 'shaky') {
    r.stage = (r.stage || 0) + 1;
    if (r.stage >= SHAKY_STEPS.length) {
      r.state = 'known';
      r.stage = 0;
      r.due = addDays(today, KNOWN_STEPS[0]);
    } else {
      r.due = addDays(today, SHAKY_STEPS[r.stage]);
    }
    r.known++;
  } else {
    r.state = 'known';
    r.stage = Math.min(r.stage || 0, KNOWN_STEPS.length - 1);
    r.due = addDays(today, KNOWN_STEPS[r.stage]);
    r.stage = Math.min(r.stage + 1, KNOWN_STEPS.length - 1);
    r.known++;
  }
  r.last = today;
  r.seen = (r.seen || 0) + 1;
  return r;
}

/* ---------- 3. 文本渲染 ---------- */
function esc(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function hlHTML(text) {
  let i = 0;
  return esc(text).replace(/==([^=]+)==/g, function (m, w) {
    return '<span class="hl hl' + (i++ % 4) + '">' + w + '</span>';
  });
}
function countHL(text) { return (String(text).match(/==[^=]+==/g) || []).length; }
function clozeHTML(text, shown) {
  shown = shown || {};
  let i = 0;
  return esc(text).replace(/==([^=]+)==/g, function (m, w) {
    const n = i++;
    if (shown[n]) return '<span class="blank revealed">' + w + '</span>';
    return '<span class="blank" data-blank="' + n + '" data-w="' + w + '">' +
      '&nbsp;'.repeat(Math.max(2, w.length)) + '</span>';
  });
}

/* ---------- 4. 存储 ---------- */
const DB_NAME = RECITE_CONFIG.dbName || 'recite-assistant-db', DB_VER = 1;
let db = null, lsMode = false;

function openDB() {
  return new Promise(function (res, rej) {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = function (e) {
      const d = e.target.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('progress')) d.createObjectStore('progress');
    };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error); };
  });
}
function store(name, mode) { return db.transaction(name, mode).objectStore(name); }
function wrap(req) {
  return new Promise(function (res, rej) {
    req.onsuccess = function () { res(req.result); };
    req.onerror = function () { rej(req.error); };
  });
}
async function kvGet(k) {
  if (lsMode) { const v = localStorage.getItem(STORE_PREFIX + k); return v ? JSON.parse(v) : undefined; }
  return wrap(store('kv', 'readonly').get(k));
}
async function kvSet(k, v) {
  if (lsMode) { localStorage.setItem(STORE_PREFIX + k, JSON.stringify(v)); return; }
  return wrap(store('kv', 'readwrite').put(v, k));
}
async function progAll() {
  if (lsMode) { const v = localStorage.getItem(STORE_PREFIX + 'progress'); return v ? JSON.parse(v) : []; }
  return wrap(store('progress', 'readonly').getAll());
}
async function progPut(p) {
  if (lsMode) {
    const all = await progAll();
    const i = all.findIndex(function (x) { return x.id === p.id; });
    if (i >= 0) all[i] = p; else all.push(p);
    localStorage.setItem(STORE_PREFIX + 'progress', JSON.stringify(all));
    return;
  }
  return wrap(store('progress', 'readwrite').put(p, p.id));
}
async function progClear() {
  if (lsMode) { localStorage.removeItem(STORE_PREFIX + 'progress'); return; }
  return wrap(store('progress', 'readwrite').clear());
}

/* ---------- 5. 应用状态 ---------- */
/* 学科从语料自动提取，不再写死 */

const app = {
  corpus: null, progress: {}, meta: {},
  session: null, page: 'section',
  ui: { open: {} }, ready: false
};

function P(id) {
  if (!app.progress[id]) app.progress[id] = Object.assign({ id: id }, newProgress());
  return app.progress[id];
}
function isLearned(id) { const p = app.progress[id]; return !!p && p.state !== 'new'; }
function itemById(id) {
  return app.corpus ? app.corpus.items.find(function (x) { return x.id === id; }) : null;
}
function saveProgress(id) {
  const p = app.progress[id];
  p.id = id;
  progPut(p).catch(function (e) { console.warn(e); });
}
function saveMeta() { kvSet('meta', app.meta).catch(function () {}); }
function saveCorpus() { kvSet('corpus', app.corpus).catch(function () {}); }

/* 按出现顺序切成小节（知识点） */
function sections() {
  const out = [], seen = {};
  if (!app.corpus) return out;
  app.corpus.items.forEach(function (it) {
    const key = it.subject + '|' + it.unit + '|' + (it.kp || '');
    if (!seen[key]) { seen[key] = { subject: it.subject, unit: it.unit, kp: it.kp, ids: [] }; out.push(seen[key]); }
    seen[key].ids.push(it.id);
  });
  return out;
}

/* 学科从语料中自动提取，按首次出现顺序排列 */
function subjects() {
  const out = [];
  if (!app.corpus) return out;
  (app.corpus.items || []).forEach(function (it) {
    const s = it.subject || '未分类';
    if (out.indexOf(s) < 0) out.push(s);
  });
  return out;
}

/* ---------- 6. 启动 ---------- */
async function boot() {
  if (RECITE_CONFIG.storage === 'local') { lsMode = true; }
  else {
    try { db = await openDB(); }
    catch (e) { console.warn('IndexedDB 不可用，改用 localStorage', e); lsMode = true; }
  }

  app.corpus = (await kvGet('corpus')) || null;
  app.meta = (await kvGet('meta')) || { startDate: null, fullDue: null };
  const list = await progAll();
  list.forEach(function (p) { app.progress[p.id] = p; });

  if (app.corpus) {
    let changed = false;
    (app.corpus.items || []).forEach(function (it) {
      if (!it.subject) { it.subject = '未分类'; changed = true; }
      const nid = 'i' + hashId(it.subject + '|' + it.unit + '|' + (it.kp || '') + '|' + it.name);
      if (it.id !== nid) { it.id = nid; changed = true; }
    });
    (app.corpus.exams || []).forEach(function (e) {
      if (!e.subject) { e.subject = '未分类'; changed = true; }
    });
    if (changed) saveCorpus();
  }

  applyTheme();
  app.ready = true;
  bindEvents();

  if (app.corpus && sections().length) {
    openLastSection();
    app.page = 'section';
  } else {
    app.page = 'empty';
  }
  render();
}

/* 打开上次学习的小节；没有记录则从第一节开始 */
function openLastSection() {
  const secs = sections();
  if (!secs.length) return;
  let idx = 0;
  let lastId = null, lastDate = '';
  Object.keys(app.progress).forEach(function (id) {
    const p = app.progress[id];
    if (p.last && p.last > lastDate) { lastDate = p.last; lastId = id; }
  });
  if (lastId) {
    const it = itemById(lastId);
    if (it) {
      const i = secs.findIndex(function (x) { return x.unit === it.unit && x.kp === it.kp; });
      if (i >= 0) idx = i;
    }
  }
  const sec = secs[idx];
  app.ui.open[sec.subject + '|' + sec.unit] = true;
  app.session = {
    mode: 'learn', subject: sec.subject, unit: sec.unit, kp: sec.kp,
    ids: sec.ids.slice(), i: 0, phase: 'read', shown: {}, opened: false, done: false
  };
}

/* 主题：渐变背景（深色模式用同一渐变结构的夜间配色） */
const DARK_BG = ['#0e1a30', '#0d0f16', '#2a1126'];

function fontFamilyValue(name) {
  const clean = String(name || '').replace(/["'\\;{}<>\u0000-\u001f\u007f]/g, '').trim();
  return clean ? '"' + clean + '", var(--default-font)' : '';
}

function applyTheme() {
  const dark = !!app.meta.dark;
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const r = document.documentElement.style;
  const fontValue = fontFamilyValue(app.meta.font);
  if (fontValue) r.setProperty('--read-font', fontValue);
  else r.removeProperty('--read-font');
  if (dark) {
    r.setProperty('--bg1', DARK_BG[0]);
    r.setProperty('--bg2', DARK_BG[1]);
    r.setProperty('--bg3', DARK_BG[2]);
  } else {
    r.setProperty('--bg1', app.meta.bgFrom || '#dbeafe');
    r.setProperty('--bg2', app.meta.bgMid || '#ffffff');
    r.setProperty('--bg3', app.meta.bgTo || '#fce7f3');
  }
}

/* ---------- 7. 渲染入口 ---------- */
function $(sel) { return document.querySelector(sel); }

function render(toTop) {
  renderSide();
  renderMain();
  renderOutline();
  renderDock();
  if (toTop) { try { window.scrollTo(0, 0); } catch (e) {} }
}

/* ---------- 8. 左栏：目录 + 模式 ---------- */
function renderSide() {
  const el = $('#side');
  const st = el.scrollTop;
  const s = app.session;
  const page = app.page;

  let html = '';
  const rc = reviewCounts();
  if (rc.shaky || rc.due || rc.full) {
    html += '<div class="rev">';
    if (rc.shaky) html += '<button data-act="review-shaky">生疏复习 <b>' + rc.shaky + '</b></button>';
    if (rc.due) html += '<button data-act="review-due" class="ok">到期复习 <b>' + rc.due + '</b></button>';
    if (rc.full) html += '<button data-act="review-full" class="full">全面复习 <b>' + rc.all + '</b></button>';
    html += '</div>';
  }

  html += '<div class="side-title">目录</div>';

  if (!app.corpus) {
    html += '<div class="hint">尚未导入语料</div>';
    el.innerHTML = html;
    el.scrollTop = st;
    return;
  }

  const all = sections();
  subjects().forEach(function (sub) {
    const secs = all.filter(function (x) { return x.subject === sub; });
    const total = secs.reduce(function (a, x) { return a + x.ids.length; }, 0);
    const done = secs.reduce(function (a, x) {
      return a + x.ids.filter(function (id) { return isLearned(id); }).length;
    }, 0);

    html += '<div class="subject"><div class="subject-head">' + esc(sub) +
      (total ? '<span>' + done + '/' + total + '</span>' : '') + '</div>';
    if (!secs.length) {
      html += '<div class="subject-empty">待添加</div></div>';
      return;
    }

    const units = [];
    const byUnit = {};
    secs.forEach(function (sec) {
      if (!byUnit[sec.unit]) { byUnit[sec.unit] = []; units.push(sec.unit); }
      byUnit[sec.unit].push(sec);
    });

    units.forEach(function (u) {
      const us = byUnit[u];
      const ut = us.reduce(function (a, x) { return a + x.ids.length; }, 0);
      const ud = us.reduce(function (a, x) {
        return a + x.ids.filter(function (id) { return isLearned(id); }).length;
      }, 0);
      const key = sub + '|' + u;
      const open = !!app.ui.open[key];
      html += '<div class="unit' + (open ? ' open' : '') + '">' +
        '<div class="unit-head" data-act="toggle-unit" data-key="' + esc(key) + '">' +
        '<span class="arw">▶</span><span>' + esc(u) + '</span>' +
        '<span class="cnt">' + ud + '/' + ut + '</span></div><div class="subs">';

      us.forEach(function (sec) {
        const idx = all.indexOf(sec);
        const sd = sec.ids.filter(function (id) { return isLearned(id); }).length;
        const cur = s && page === 'section' && s.subject === sec.subject && s.unit === sec.unit && s.kp === sec.kp;
        html += '<div class="sec' + (cur ? ' on' : '') + '" data-idx="' + idx + '">' +
          '<span>' + esc(sec.kp || '（未命名小节）') + '</span>' +
          '<span class="done">' + sd + '/' + sec.ids.length + '</span></div>';
      });
      html += '</div></div>';
    });
    html += '</div>';
  });

  el.innerHTML = html;
  el.scrollTop = st;
}

/* 右下角浮动控制：模式切换 + 真题 / 设置 */
function renderDock() {
  const el = $('#dock');
  const s = app.session;
  const page = app.page;
  let html = '';

  if (page === 'section' && s) {
    html += '<div class="dock-row"><span class="dock-label">模式</span>';
    if (s.mode === 'learn') {
      html += ['read', 'recite', 'verify'].map(function (p) {
        const label = { read: '精读', recite: '背诵', verify: '检验' }[p];
        return '<button data-act="phase" data-phase="' + p + '" class="' + (s.phase === p ? 'on' : '') + '">' + label + '</button>';
      }).join('');
    } else {
      html += '<button class="on" disabled>' + (s.mode === 'full' ? '全面复习' : '复习') + '</button>';
    }
    html += '</div>';
  }

  html += '<div class="dock-row">' +
    '<button data-act="exam-page" class="' + (page === 'exam' ? 'on' : '') + '">真题</button>' +
    '<button data-act="data-page" class="' + (page === 'data' ? 'on' : '') + '">设置</button>' +
    '</div>';

  el.innerHTML = html;
}

function reviewCounts() {
  const t = todayStr();
  let shaky = 0, due = 0;
  if (app.corpus) {
    app.corpus.items.forEach(function (it) {
      const p = app.progress[it.id];
      if (!p) return;
      if (p.state === 'shaky' && p.due && p.due <= t) shaky++;
      else if (p.state === 'known' && p.due && p.due <= t) due++;
    });
  }
  const all = app.corpus ? app.corpus.items.filter(function (it) { return isLearned(it.id); }).length : 0;
  return { shaky: shaky, due: due, all: all, full: !!(app.meta.fullDue && app.meta.fullDue <= t && all) };
}

/* ---------- 9. 右栏：小节概览 ---------- */
function sectionItems(subject, unit, kp) {
  return app.corpus.items.filter(function (it) {
    return it.subject === subject && it.unit === unit && it.kp === kp;
  });
}

function renderOutline() {
  const el = $('#outline');
  const ot = el.scrollTop;
  const s = app.session;

  if (!app.corpus) { el.innerHTML = '<div class="ov-title">小节概览</div><div class="empty">导入语料后显示</div>'; return; }

  if (!s) {
    const total = app.corpus.items.length;
    const learned = app.corpus.items.filter(function (it) { return isLearned(it.id); }).length;
    el.innerHTML = '<div class="ov-title">总览</div>' +
      '<div class="stat"><div><b>' + total + '</b><span>条目</span></div>' +
      '<div><b>' + learned + '</b><span>已学</span></div></div>' +
      '<div class="hint" style="margin-top:12px">从左侧目录选择小节，这里会列出该小节的全部概念。</div>';
    el.scrollTop = ot;
    return;
  }

  const list = sectionItems(s.subject, s.unit, s.kp);
  const cur = currentItem();
  let html = '<div class="ov-title">本小节 · ' + list.length + ' 条</div>' +
    '<div class="ov-sub">' + esc(s.kp || '（未命名小节）') + '</div>';
  list.forEach(function (it, i) {
    const learned = isLearned(it.id);
    const on = cur && cur.id === it.id;
    html += '<div class="ov-item' + (on ? ' on' : '') + '" data-goto="' + it.id + '">' +
      '<i>' + (i + 1) + '</i><span>' + esc(it.name) + '</span>' +
      '<i style="margin-left:auto">' + (learned ? '✓' : '○') + '</i></div>';
  });
  el.innerHTML = html;
  el.scrollTop = ot;
}

/* ---------- 10. 中间：空态 ---------- */
function emptyHTML() {
  return '<div class="stage"><span class="badge">开始</span><h1>导入语料</h1></div>' +
    '<div class="card" style="padding:28px 30px"><p>第一次使用：选择语料文件，之后每天打开自动读回进度。</p>' +
    '<p class="hint">格式：<code># 单元</code> / <code>## 小节</code> / <code>- 名称：正文（==核心词==）</code></p>' +
    '<div class="ops"><button class="btn" data-act="import-corpus">导入语料文件</button></div></div>';
}

function idleHTML() {
  return '<div class="stage"><h1>选一个小节</h1></div>' +
    '<div class="card" style="padding:28px 30px"><p class="hint">从左侧目录选择小节开始，或：</p>' +
    '<div class="ops"><button class="btn" data-act="start-first">从第一小节开始</button></div></div>';
}

/* ---------- 11. 中间：学习 / 复习 ---------- */
function currentItem() {
  const s = app.session;
  if (!s) return null;
  return itemById(s.ids[s.i]);
}

function syncSection() {
  const it = currentItem();
  if (it) {
    app.session.subject = it.subject;
    app.session.unit = it.unit;
    app.session.kp = it.kp;
    app.ui.open[it.subject + '|' + it.unit] = true;
  }
}

function stageBadge() {
  const s = app.session;
  if (s.mode === 'review') return '<span class="badge review">复习</span>';
  if (s.mode === 'full') return '<span class="badge review">全面复习</span>';
  return '<span class="badge ' + s.phase + '">' +
    ({ read: '精读', recite: '背诵', verify: '检验' }[s.phase] || '') + '</span>';
}

function stageHTML() {
  const s = app.session;
  if (!s) return idleHTML();
  if (s.done) return doneHTML();

  const it = currentItem();
  if (!it) { s.done = true; return doneHTML(); }

  const n = s.ids.length;
  const head = '<div class="stage">' + stageBadge() +
    '<h1>' + esc(s.kp || '') + '</h1>' +
    '<span class="meta">' + esc(s.unit) + ' · 第 ' + (s.i + 1) + ' / ' + n + ' 条</span></div>';

  let body = '';
  if (s.phase === 'read') body = readPanel(it);
  else if (s.phase === 'recite') body = recitePanel(it);
  else body = verifyPanel(it);
  return head + body + examBlock(s.subject, s.unit, s.kp);
}

/* 该小节关联的真题，显示在概念下方 */
function examsOf(subject, unit, kp) {
  if (!app.corpus) return [];
  return app.corpus.exams.filter(function (e) {
    return e.subject === subject && e.unit === unit && e.kp === kp;
  });
}

function examBlock(subject, unit, kp) {
  const list = examsOf(subject, unit, kp);
  if (!list.length) return '';
  let html = '<div class="exams"><div class="h">真题</div><ul>';
  list.forEach(function (e) {
    html += '<li>' +
      esc(e.raw) + '</li>';
  });
  html += '</ul></div>';
  return html;
}

function navOps() {
  const s = app.session;
  return '<button class="btn ghost" data-act="prev" ' + (s.i <= 0 ? 'disabled' : '') + '>上一条</button>' +
    '<button class="btn ghost" data-act="next" ' + (s.i >= s.ids.length - 1 ? 'disabled' : '') + '>下一条</button>';
}

function readPanel(it) {
  const s = app.session;
  const last = s.i >= s.ids.length - 1;
  return '<div class="card panel">' +
    '<h2>' + esc(it.name) + '</h2>' +
    '<div class="qtext">' + hlHTML(it.text) + '</div>' +
    '<div class="ops">' + navOps() +
    '<span class="spacer"></span>' +
    (last ? '<button class="btn ghost" data-act="to-recite-first">从第一条背诵</button>' : '') +
    '<button class="btn" data-act="to-recite">进入背诵</button>' +
    '</div></div>';
}

/* 精读最后一条：回到第一条开始背诵 */
function reciteFirst() {
  const s = app.session;
  if (!s) return;
  s.phase = 'recite';
  s.i = 0;
  s.shown = {};
  s.opened = false;
  render(true);
}

function recitePanel(it) {
  const s = app.session;
  const total = countHL(it.text);
  const shown = Object.keys(app.session.shown || {}).length;
  const last = s.i >= s.ids.length - 1;
  return '<div class="card panel">' +
    '<h2>' + esc(it.name) + '</h2>' +
    '<div class="qtext">' + clozeHTML(it.text, app.session.shown) + '</div>' +
    '<div class="ops">' + navOps() +
    '<button class="btn" data-act="reveal" ' + (shown >= total ? 'disabled' : '') + '>' +
    (shown >= total ? '已全部显示' : '查看答案 (' + shown + '/' + total + ')') + '</button>' +
    '<span class="spacer"></span>' +
    (last ? '<button class="btn ghost" data-act="to-verify">从第一条检验</button>' : '') +
    '<button class="btn ok" data-act="rate" data-kind="known">记熟</button>' +
    '<button class="btn warn" data-act="rate" data-kind="shaky">生疏</button>' +
    '</div></div>';
}

function verifyPanel(it) {
  const opened = !!app.session.opened;
  return '<div class="card panel">' +
    '<h2>' + esc(it.name) + '</h2>' +
    (opened
      ? '<div class="qtext">' + hlHTML(it.text) + '</div>'
      : '<div class="empty" style="padding:40px 10px">合上提示，先完整复述这条概念</div>') +
    '<div class="ops">' + navOps() +
    '<button class="btn ghost" data-act="verify-open">' + (opened ? '收起' : '核对全文') + '</button>' +
    '<span class="spacer"></span>' +
    '<button class="btn ok" data-act="rate" data-kind="known">记熟</button>' +
    '<button class="btn warn" data-act="rate" data-kind="shaky">生疏</button>' +
    '</div></div>';
}

function doneHTML() {
  const s = app.session;
  const n = s ? s.ids.length : 0;
  if (s && s.mode === 'learn') {
    const nx = nextSectionOf(s.subject, s.unit, s.kp);
    return '<div class="card panel"><h1 style="font-size:26px;margin-top:0">本小节完成</h1>' +
      '<p class="hint">' + esc(s.kp || '') + ' · 共 ' + n + ' 条。记熟按 3/7/15/30 天回看，生疏明天重来。</p>' +
      '<div class="ops"><button class="btn ghost" data-act="restart">重学本小节</button>' +
      (nx ? '<button class="btn" data-act="next-section">下一小节：' + esc(nx.kp || '') + '</button>' : '') +
      '</div></div>';
  }
  return '<div class="card panel"><h1 style="font-size:26px;margin-top:0">本轮复习完成</h1>' +
    '<p class="hint">共 ' + n + ' 条，记录已保存。</p>' +
    '<div class="ops"><button class="btn" data-act="restart">再来一遍</button></div></div>';
}

function nextSectionOf(subject, unit, kp) {
  const all = sections();
  const i = all.findIndex(function (x) { return x.subject === subject && x.unit === unit && x.kp === kp; });
  return i >= 0 && i < all.length - 1 ? all[i + 1] : null;
}

function goNextSection() {
  const s = app.session;
  if (!s) return;
  const all = sections();
  const i = all.findIndex(function (x) {
    return x.subject === s.subject && x.unit === s.unit && x.kp === s.kp;
  });
  if (i >= 0 && i < all.length - 1) startSectionByIdx(i + 1);
}

/* ---------- 12. 会话控制 ---------- */
function startSectionByIdx(idx) {
  const sec = sections()[idx];
  if (!sec) return;
  app.ui.open[sec.subject + '|' + sec.unit] = true;
  app.session = {
    mode: 'learn', subject: sec.subject, unit: sec.unit, kp: sec.kp,
    ids: sec.ids.slice(), i: 0, phase: 'read', shown: {}, opened: false, done: false
  };
  app.page = 'section';
  render(true);
}

function startQueue(mode, ids, phase) {
  if (!ids.length) { toast('没有需要复习的内容'); return; }
  const it = itemById(ids[0]);
  app.session = {
    mode: mode, subject: it.subject, unit: it.unit, kp: it.kp, ids: ids.slice(), i: 0,
    phase: phase, shown: {}, opened: false, done: false
  };
  app.page = 'section';
  render(true);
}

function move(delta) {
  const s = app.session;
  if (!s) return;
  const ni = s.i + delta;
  if (ni < 0 || ni >= s.ids.length) return;
  s.i = ni;
  s.shown = {};
  s.opened = false;
  syncSection();
  render(true);
}

function jumpTo(id) {
  const s = app.session;
  if (!s) return;
  const idx = s.ids.indexOf(id);
  if (idx < 0) { toast('该条不在本轮队列中'); return; }
  s.i = idx; s.shown = {}; s.opened = false;
  syncSection();
  render(true);
}

/* 揭示下一个核心词（空格 / 查看答案共用） */
function revealNext() {
  const s = app.session;
  if (!s) return;
  const it = currentItem();
  if (!it) return;
  const total = countHL(it.text);
  s.shown = s.shown || {};
  for (let i = 0; i < total; i++) {
    if (!s.shown[i]) { s.shown[i] = true; break; }
  }
  render();
}

function setPhase(phase) {
  const s = app.session;
  if (!s || s.mode !== 'learn') return;
  if (s.phase === phase) return;
  s.phase = phase;
  s.shown = {};
  s.opened = false;
  render(true);
}

function doRate(kind) {
  const s = app.session, it = currentItem();
  if (!s || !it) return;
  const t = todayStr();

  app.progress[it.id] = Object.assign({ id: it.id }, rateProgress(P(it.id), kind, t));
  saveProgress(it.id);

  if (!app.meta.startDate) {
    app.meta.startDate = t;
    app.meta.fullDue = addDays(t, 7);
    saveMeta();
  }
  toast(kind === 'known' ? '已记为记熟' : '已记为生疏，明天复习');

  s.shown = {};
  s.opened = false;

  if (s.mode === 'learn' && s.phase === 'recite') {
    if (s.i >= s.ids.length - 1) {
      s.phase = 'verify'; s.i = 0;
      toast('进入检验');
    } else { s.i++; }
    syncSection();
    render(true);
    return;
  }
  if (s.mode === 'learn' && s.phase === 'verify') {
    if (s.i >= s.ids.length - 1) { s.done = true; }
    else { s.i++; }
    syncSection();
    render(true);
    return;
  }
  // 复习 / 全面复习
  if (s.i >= s.ids.length - 1) {
    if (s.mode === 'full') { app.meta.fullDue = addDays(t, 7); saveMeta(); }
    s.done = true;
  } else { s.i++; }
  syncSection();
  render(true);
}

/* ---------- 13. 真题页 ---------- */
function examHTML() {
  if (!app.corpus) return '<div class="card panel"><p>还没有语料。</p></div>';
  const all = app.corpus.exams || [];
  let html = '<div class="stage"><span class="badge exam">真题</span><h1>真题索引</h1>' +
    '<span class="meta">共 ' + all.length + ' 条 · 按学科与单元分组</span></div>';

  let key = '';
  all.forEach(function (e) {
    const k = (e.subject || '') + '|' + (e.unit || '');
    if (k !== key) {
      key = k;
      html += '<div class="stage" style="margin-top:22px"><h1 style="font-size:22px">' +
        esc((e.subject || '') + ' · ' + (e.unit || '未分组')) + '</h1></div>';
    }
    html += '<div class="card" style="padding:16px 24px;margin-bottom:10px">' +
      '<div class="meta">' + esc(e.kp || '') + '</div>' +
      '<div>' + esc(e.raw) + '</div></div>';
  });
  if (!all.length) html += '<div class="card panel"><div class="empty">暂无真题</div></div>';
  return html;
}

/* ---------- 14. 设置页 ---------- */
function settingsHTML() {
  const c = app.corpus;
  const items = c ? c.items.length : 0;
  const learned = c ? c.items.filter(function (it) { return isLearned(it.id); }).length : 0;
  const sources = c ? (c.sources || []) : [];
  const secs = sections().length;
  const bg1 = app.meta.bgFrom || '#dbeafe';
  const bg2 = app.meta.bgMid || '#ffffff';
  const bg3 = app.meta.bgTo || '#fce7f3';
  const font = app.meta.font || '';
  const presets = ['GenWanMin TW R', 'LXGW WenKai', 'Microsoft YaHei', 'SimSun', 'KaiTi', 'FangSong', 'DengXian', 'PingFang SC', 'Songti SC', 'Hiragino Sans GB', 'Noto Serif SC', 'Noto Sans CJK SC', 'Source Han Serif SC', 'STSong'];

  let html = '<div class="stage"><span class="badge">设置</span><h1>设置</h1></div>';

  html += '<div class="card" style="padding:24px 28px"><h2 style="font-size:20px;margin-top:0">阅读字体</h2>' +
    '<div class="settings-row">' +
    '<label>字体名称 <input class="text-input" id="fontName" list="fontPresets" value="' + esc(font) +
    '" placeholder="留空使用默认衬线字体" autocomplete="off" spellcheck="false"></label>' +
    '<button class="btn ghost" data-act="font-default">恢复默认字体</button>' +
    '</div>' +
    '<datalist id="fontPresets">' + presets.map(function (name) {
      return '<option value="' + esc(name) + '"></option>';
    }).join('') + '</datalist>' +
    '<p class="hint">只填一个字体名称，浏览器会使用本机已安装的同名字体；留空恢复默认衬线字体。例如：霞鹜文楷 LXGW WenKai、楷体 KaiTi、微软雅黑 Microsoft YaHei。字体设置随备份 JSON 一起保存；另一台设备没装该字体时会自动回退默认字体。</p></div>';

  html += '<div class="card" style="padding:24px 28px"><h2 style="font-size:20px;margin-top:0">外观</h2>' +
    '<div class="settings-row">' +
    '<button class="btn ' + (app.meta.dark ? '' : 'ghost') + '" data-act="toggle-dark">' +
    (app.meta.dark ? '深色模式：开' : '深色模式：关') + '</button>' +
    '<span class="hint">深色模式为夜间配色，渐变结构不变；浅色配色仍按下面保存。</span></div>' +
    '<div class="settings-row">' +
    '<label>起始色 <input type="color" id="bgFrom" value="' + bg1 + '"></label>' +
    '<label>中间色 <input type="color" id="bgMid" value="' + bg2 + '"></label>' +
    '<label>结束色 <input type="color" id="bgTo" value="' + bg3 + '"></label>' +
    '</div>' +
    '<div class="bg-preview" id="bgPreview" style="background:linear-gradient(155deg,' + bg1 + ',' + bg2 + ' 50%,' + bg3 + ')"></div>' +
    '<div class="ops" style="margin-top:14px"><button class="btn ghost" data-act="bg-default">恢复默认渐变</button></div>' +
    '<p class="hint">改动立即生效，下次打开保持。默认：淡蓝 #dbeafe → 白 #ffffff → 淡粉 #fce7f3</p></div>';

  html += '<div class="card" style="padding:24px 28px"><h2 style="font-size:20px;margin-top:0">数据</h2>' +
    '<div class="stat"><div><b>' + items + '</b><span>条目</span></div>' +
    '<div><b>' + secs + '</b><span>小节</span></div>' +
    '<div><b>' + learned + '</b><span>已学</span></div></div>' +
    '<p class="hint" style="margin-top:12px">来源：' + (sources.length ? esc(sources.join('、')) : '—') +
    '<br>导入时间：' + (c && c.importedAt ? esc(c.importedAt) : '—') + '</p>' +
    '<ul class="list">' +
    '<li>每次点「记熟 / 生疏」立即写入本机 IndexedDB，关页面不丢。</li>' +
    '<li>下次打开自动读回进度，直接接着学。</li>' +
    '<li>换浏览器或清缓存会丢，重要节点请导出 JSON。</li>' +
    '</ul>' +
    '<div class="ops"><button class="btn" data-act="import-corpus">导入 / 追加语料</button>' +
    '<button class="btn ghost" data-act="export">导出备份</button>' +
    '<button class="btn ghost" data-act="import-json">导入备份</button>' +
    '<button class="btn ghost" data-act="reset">清空进度</button></div></div>';

  html += '<div class="card" style="padding:24px 28px"><h2 style="font-size:20px;margin-top:0">追加新资料</h2>' +
    '<p class="hint">新建同格式 .md 后点「导入 / 追加语料」即可多选一起导入；示例见 <code>examples/</code>。' +
    '条目 id 由「单元+小节+名称」生成，重复导入不会覆盖进度。</p></div>';
  return html;
}

/* ---------- 15. 渲染主区 ---------- */
function renderMain() {
  const m = $('#main');
  if (!app.corpus) m.innerHTML = emptyHTML();
  else if (app.page === 'exam') m.innerHTML = examHTML();
  else if (app.page === 'data') m.innerHTML = settingsHTML();
  else m.innerHTML = stageHTML();
}

/* ---------- 16. 导入导出 ---------- */
async function importFiles(fileList) {
  const files = Array.from(fileList);
  if (!files.length) return;
  let merged = app.corpus || { units: [], kps: [], items: [], exams: [], sources: [], importedAt: '' };
  const seen = new Set(merged.items.map(function (i) { return i.id; }));
  const examSeen = new Set(merged.exams.map(function (e) { return e.unit + '|' + e.kp + '|' + e.raw; }));
  const sources = new Set(merged.sources || []);

  for (const f of files) {
    const text = await f.text();
    const p = parseCorpus(text, f.name);
    if (!p.items.length) { toast(f.name + ' 没解析到条目'); continue; }
    p.items.forEach(function (it) {
      const at = merged.items.findIndex(function (x) { return x.id === it.id; });
      if (at >= 0) merged.items[at] = it; else { merged.items.push(it); seen.add(it.id); }
    });
    p.exams.forEach(function (e) {
      const k = e.unit + '|' + e.kp + '|' + e.raw;
      if (!examSeen.has(k)) { merged.exams.push(e); examSeen.add(k); }
    });
    p.units.forEach(function (u) { if (merged.units.indexOf(u) < 0) merged.units.push(u); });
    p.kps.forEach(function (k) {
      if (!merged.kps.some(function (x) { return x.subject === k.subject && x.unit === k.unit && x.name === k.name; })) merged.kps.push(k);
    });
    sources.add(f.name);
  }
  merged.sources = Array.from(sources);
  merged.importedAt = new Date().toLocaleString('zh-CN');
  app.corpus = merged;
  saveCorpus();
  const first = sections()[0];
  if (first) app.ui.open[first.subject + '|' + first.unit] = true;
  toast('已导入 ' + merged.items.length + ' 条');
  app.page = 'section';
  if (!app.session) startSectionByIdx(0); else render();
}

function exportBackup() {
  const data = {
    app: 'recite-assistant', version: 1, exportedAt: new Date().toISOString(),
    corpus: app.corpus, meta: app.meta,
    progress: Object.keys(app.progress).map(function (k) { return app.progress[k]; })
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = '背诵备份-' + todayStr() + '.json';
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  toast('已导出备份');
}

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || !data.corpus) throw new Error('文件格式不对');
    app.corpus = data.corpus;
    app.meta = data.meta || app.meta;
    app.progress = {};
    (data.progress || []).forEach(function (p) { app.progress[p.id] = p; });
    await kvSet('corpus', app.corpus);
    await kvSet('meta', app.meta);
    await progClear();
    for (const id in app.progress) await progPut(app.progress[id]);
    applyTheme();
    toast('备份已恢复');
    app.page = 'section';
    if (!app.session) startSectionByIdx(0); else render();
  } catch (e) { toast('恢复失败：' + e.message); }
}

/* ---------- 17. 事件 ---------- */
let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove('show'); }, 1800);
}

function bindEvents() {
  document.addEventListener('click', function (ev) {
    const head = ev.target.closest('.unit-head');
    if (head) {
      const k = head.getAttribute('data-key');
      app.ui.open[k] = !app.ui.open[k];
      renderSide();
      return;
    }
    const sec = ev.target.closest('.sec');
    if (sec) { startSectionByIdx(+sec.getAttribute('data-idx')); return; }

    const ov = ev.target.closest('.ov-item');
    if (ov) { jumpTo(ov.getAttribute('data-goto')); return; }

    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.getAttribute('data-act');
    const s = app.session;

    switch (act) {
      case 'import-corpus': $('#filePicker').click(); break;
      case 'export': exportBackup(); break;
      case 'import-json': $('#jsonPicker').click(); break;
      case 'exam-page': app.page = 'exam'; render(); break;
      case 'data-page': app.page = 'data'; render(); break;
      case 'start-first': startSectionByIdx(0); break;
      case 'bg-default':
        app.meta.bgFrom = '#dbeafe';
        app.meta.bgMid = '#ffffff';
        app.meta.bgTo = '#fce7f3';
        applyTheme();
        saveMeta();
        render();
        toast('已恢复默认渐变');
        break;

      case 'font-default':
        app.meta.font = '';
        applyTheme();
        saveMeta();
        render();
        toast('已恢复默认字体');
        break;

      case 'toggle-dark':
        app.meta.dark = !app.meta.dark;
        applyTheme();
        saveMeta();
        render();
        toast(app.meta.dark ? '已切换深色模式' : '已切换浅色模式');
        break;

      case 'reset':
        if (confirm('确定清空全部学习记录？语料保留。')) {
          app.progress = {};
          progClear().then(function () {
            app.meta.startDate = null; app.meta.fullDue = null; saveMeta();
            render(); toast('已清空');
          });
        }
        break;

      case 'toggle-unit': {
        const k = btn.getAttribute('data-key');
        app.ui.open[k] = !app.ui.open[k];
        renderSide();
        break;
      }

      case 'restart': {
        if (!s) break;
        if (s.mode === 'learn') {
          const idx = sections().findIndex(function (x) {
            return x.subject === s.subject && x.unit === s.unit && x.kp === s.kp;
          });
          startSectionByIdx(idx);
        } else {
          startQueue(s.mode, s.ids, s.phase);
        }
        break;
      }
      case 'review-shaky': {
        const t = todayStr();
        const ids = app.corpus.items.filter(function (it) {
          const p = app.progress[it.id];
          return p && p.state === 'shaky' && p.due && p.due <= t;
        }).map(function (it) { return it.id; });
        startQueue('review', ids, 'recite');
        break;
      }
      case 'review-due': {
        const t = todayStr();
        const ids = app.corpus.items.filter(function (it) {
          const p = app.progress[it.id];
          return p && p.state === 'known' && p.due && p.due <= t;
        }).map(function (it) { return it.id; });
        startQueue('review', ids, 'recite');
        break;
      }
      case 'review-full': {
        const ids = app.corpus.items.filter(function (it) { return isLearned(it.id); }).map(function (it) { return it.id; });
        startQueue('full', ids, 'verify');
        break;
      }
      case 'next-section': goNextSection(); break;
      case 'phase': setPhase(btn.getAttribute('data-phase')); break;
      case 'prev': move(-1); break;
      case 'next': move(1); break;
      case 'to-recite':
        if (s) { s.phase = 'recite'; s.shown = {}; s.opened = false; render(true); }
        break;
      case 'to-recite-first': reciteFirst(); break;
      case 'to-verify':
        if (s) { s.phase = 'verify'; s.i = 0; s.shown = {}; s.opened = false; render(true); }
        break;
      case 'reveal': revealNext(); break;
      case 'verify-open':
        if (s) { s.opened = !s.opened; render(); }
        break;
      case 'rate': doRate(btn.getAttribute('data-kind')); break;
    }
  });

  document.addEventListener('click', function (ev) {
    const b = ev.target.closest('.blank');
    if (!b) return;
    const w = b.getAttribute('data-w') || '';
    const s = app.session;
    if (s) { s.shown = s.shown || {}; s.shown[+b.getAttribute('data-blank')] = true; }
    b.textContent = w;
    b.classList.add('revealed');
  });

  // 左右方向键翻条；空格显示答案
  document.addEventListener('keydown', function (ev) {
    if (ev.target && /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
    if (app.page !== 'section' || !app.session) return;

    if (ev.key === 'ArrowLeft') { ev.preventDefault(); move(-1); return; }
    if (ev.key === 'ArrowRight') { ev.preventDefault(); move(1); return; }

    if (ev.key === ' ' || ev.key === 'Spacebar' || ev.code === 'Space') {
      const s = app.session;
      if (s.done) return;
      if (s.phase === 'recite') {
        ev.preventDefault();
        revealNext();
      } else if (s.phase === 'verify') {
        ev.preventDefault();
        s.opened = !s.opened;
        render();
      }
    }
  });

  // 背景渐变颜色
  document.addEventListener('input', function (ev) {
    const t = ev.target;
    if (t && t.id === 'fontName') {
      app.meta.font = t.value.trim();
      applyTheme();
      saveMeta();
      return;
    }
    if (!t || (t.id !== 'bgFrom' && t.id !== 'bgMid' && t.id !== 'bgTo')) return;
    ['bgFrom', 'bgMid', 'bgTo'].forEach(function (id) {
      const el = document.getElementById(id);
      if (!el) return;
      app.meta[id] = el.value;
    });
    applyTheme();
    saveMeta();
    const p = $('#bgPreview');
    if (p) p.style.background = 'linear-gradient(155deg,' + app.meta.bgFrom + ',' + app.meta.bgMid + ' 50%,' + app.meta.bgTo + ')';
  });

  $('#filePicker').addEventListener('change', function (e) {
    importFiles(e.target.files);
    e.target.value = '';
  });
  $('#jsonPicker').addEventListener('change', function (e) {
    if (e.target.files[0]) importBackup(e.target.files[0]);
    e.target.value = '';
  });
}

/* ---------- 18. 启动 ---------- */
if (typeof window !== 'undefined') {
  window.__recite = { app: app, sections: sections, parseCorpus: parseCorpus, render: render };
}

if (typeof document !== 'undefined') {
  boot().catch(function (e) {
    console.error(e);
    document.body.insertAdjacentHTML('beforeend',
      '<div style="padding:20px;color:#dc2626">初始化失败：' + esc(e.message) + '</div>');
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseCorpus: parseCorpus, rateProgress: rateProgress, newProgress: newProgress,
    addDays: addDays, countHL: countHL, hashId: hashId, revealNext: revealNext,
    fontFamilyValue: fontFamilyValue
  };
}
