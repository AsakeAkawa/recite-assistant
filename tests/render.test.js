// 渲染冒烟测试（无浏览器）：node tools/test_render.js
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const cut = src.indexOf('/* ---------- 18. 启动 ---------- */');
if (cut < 0) throw new Error('未找到启动段标记');

const els = {};
function mkEl() {
  return {
    innerHTML: '', scrollTop: 0, textContent: '',
    classList: { add() {}, remove() {}, toggle() {} },
    getAttribute() { return null; }
  };
}
const document = {
  querySelector(sel) { return els[sel] || (els[sel] = mkEl()); },
  querySelectorAll() { return []; },
  addEventListener() {},
  documentElement: { style: { setProperty() {} }, setAttribute() {} },
  body: { insertAdjacentHTML() {} }
};
const window = { scrollTo() {}, __recite: null };

const code = src.slice(0, cut) +
  '\nmodule.exports = { app, render, parseCorpus, sections, startSectionByIdx, currentItem, revealNext, setPhase, goNextSection, reciteFirst };';
const factory = new Function('module', 'exports', 'document', 'window', code);
const mod = { exports: {} };
factory(mod, mod.exports, document, window);
const { app, render, parseCorpus, sections, startSectionByIdx, currentItem, revealNext, setPhase, goNextSection, reciteFirst } = mod.exports;

let fail = 0;
function ok(cond, msg) {
  if (cond) console.log('  ok  ', msg);
  else { fail++; console.log('  FAIL', msg); }
}
function html(sel) { return (els[sel] || {}).innerHTML || ''; }


const natText = fs.readFileSync(path.join(__dirname, '..', 'examples', 'natural-geography.md'), 'utf8');
const marxText = fs.readFileSync(path.join(__dirname, '..', 'examples', 'marxism.md'), 'utf8');
const c1 = parseCorpus(natText, 'natural-geography.md');
const c2 = parseCorpus(marxText, 'marxism.md');
app.corpus = {
  units: Array.from(new Set([...c1.units, ...c2.units])),
  kps: [...c1.kps, ...c2.kps], items: [...c1.items, ...c2.items],
  exams: [...c1.exams, ...c2.exams], sources: ['natural-geography.md', 'marxism.md'], importedAt: ''
};
app.progress = {};
app.ready = true;
app.page = 'section';
app.session = null;
render();
ok(html('#main').indexOf('选一个小节') >= 0, '无会话时提示选小节');
ok(html('#dock').indexOf('真题') >= 0 && html('#dock').indexOf('设置') >= 0, '右下角有真题/设置');
ok(html('#side').indexOf('自然地理') >= 0, '左栏显示学科一');
ok(html('#side').indexOf('马克思主义基本原理') >= 0, '左栏显示学科二（自动提取）');
ok(html('#side').indexOf('人文地理') < 0, '不再出现写死的学科名');
ok(html('#side').indexOf('第一章 水循环与河流') >= 0, '左栏显示章节单元');
ok(html('#side').indexOf('1.1 水循环') >= 0, '左栏显示小节');
ok(html('#outline').indexOf('总览') >= 0, '右栏无会话时显示总览');
ok(html('#main').indexOf('undefined') < 0, '中间区无 undefined');
ok(sections().length === 8, '两门示例共 8 个小节');

startSectionByIdx(0);
ok(html('#main').indexOf('精读') >= 0, '进入小节默认精读');
ok(html('#dock').indexOf('精读') >= 0 && html('#dock').indexOf('背诵') >= 0 && html('#dock').indexOf('检验') >= 0, '右下角有模式切换');
ok(html('#main').indexOf('上一条') >= 0 && html('#main').indexOf('下一条') >= 0, '精读有上一条/下一条');
ok(html('#main').indexOf('class="blank"') < 0, '精读不挖空');
ok(html('#main').indexOf('class="exams"') >= 0, '概念下方显示真题');
ok(html('#main').indexOf('示例大学') >= 0, '显示该小节真题');
ok(html('#side').indexOf('sec on') >= 0, '左栏高亮当前小节');
ok(html('#outline').indexOf('水循环类型') >= 0, '右栏列出小节条目');
ok(html('#outline').indexOf('ov-item on') >= 0, '右栏高亮当前条目');

const last = app.session.ids.length - 1;
app.session.i = last;
render();
ok(html('#main').indexOf('从第一条背诵') >= 0, '精读最后一条有回到第一条背诵按钮');
reciteFirst();
ok(app.session.phase === 'recite' && app.session.i === 0, '从第一条开始背诵');
render();
ok(html('#main').indexOf('class="blank"') >= 0, '背诵页出现挖空');
ok(html('#main').indexOf('查看答案') >= 0, '背诵页有查看答案');
ok(html('#main').indexOf('记熟') >= 0 && html('#main').indexOf('生疏') >= 0, '背诵页有记熟/生疏');
revealNext();
ok(Object.keys(app.session.shown).length === 1, '揭示第一个核心词');
revealNext();
ok(Object.keys(app.session.shown).length === 2, '再揭示一个核心词');

app.session.i = last;
render();
ok(html('#main').indexOf('从第一条检验') >= 0, '背诵最后一条有从第一条检验');

app.session.phase = 'verify';
render();
ok(html('#main').indexOf('核对全文') >= 0, '检验页有核对全文');
ok(html('#main').indexOf('先完整复述') >= 0, '检验页先隐藏全文');

app.page = 'exam';
render();
ok(html('#main').indexOf('真题索引') >= 0, '真题页渲染');
ok(html('#main').indexOf('示例大学') >= 0, '真题页列出示例题');
ok(html('#main').indexOf('只看') < 0, '真题页无写死的地区筛选');

app.page = 'data';
render();
ok(html('#main').indexOf('fontName') >= 0, '设置页有字体输入');
ok(html('#main').indexOf('恢复默认字体') >= 0, '设置页有恢复默认字体按钮');
ok(html('#main').indexOf('fontPresets') >= 0, '设置页提供常见字体候选');
ok(html('#main').indexOf('外观') >= 0, '设置页有外观设置');
ok(html('#main').indexOf('深色模式') >= 0, '设置页有深色模式');
ok(html('#main').indexOf('bgFrom') >= 0, '设置页有颜色选择器');
ok(html('#main').indexOf('恢复默认渐变') >= 0, '设置页有恢复默认按钮');
ok(html('#main').indexOf('undefined') < 0, '设置页无 undefined');

const firstSec = sections()[0];
app.page = 'section';
app.session = { mode: 'review', subject: firstSec.subject, unit: firstSec.unit, kp: firstSec.kp, ids: [firstSec.ids[0]], i: 0, phase: 'recite', shown: {}, opened: false, done: false };
render();
ok(html('#main').indexOf('复习') >= 0, '复习模式徽章');
ok(html('#dock').indexOf('复习') >= 0, '右下角显示复习模式');

startSectionByIdx(0);
const beforeKp = app.session.kp;
app.session.done = true;
goNextSection();
ok(app.session.kp !== beforeKp && !!app.session.kp, '完成后进入下一小节');
ok(app.session.mode === 'learn' && app.session.phase === 'read', '下一小节从精读开始');

console.log(fail ? '\n失败 ' + fail + ' 项' : '\nrender tests passed');
process.exit(fail ? 1 : 0);
