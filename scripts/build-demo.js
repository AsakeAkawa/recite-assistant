'use strict';
/*
 * 由两份示例语料生成可独立打开的演示页（demo/index.html）。
 * 运行：node scripts/build-demo.js
 * demo 页使用 localStorage 的独立前缀 ra_demo_，不会读写正式工具的 IndexedDB。
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const core = require(path.join(root, 'app.js'));
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function parse(rel) {
  return core.parseCorpus(read(rel), path.basename(rel));
}

const a = parse('examples/natural-geography.md');
const b = parse('examples/marxism.md');
const corpus = {
  units: Array.from(new Set([...a.units, ...b.units])),
  kps: [...a.kps, ...b.kps],
  items: [...a.items, ...b.items],
  exams: [...a.exams, ...b.exams],
  sources: ['natural-geography.md', 'marxism.md'],
  importedAt: 'demo'
};
const payload = JSON.stringify(corpus)
  .replace(/</g, '\\u003c')
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

let html = read('index.html');
html = html.replace('<title>背诵助手 · 本地记忆工具</title>', '<title>在线演示 · 背诵助手</title>');
html = html.replace(
  '<meta name="description" content="离线可用的间隔复习工具：精读、挖空背诵、检验、真题索引与进度备份。数据只保存在本机浏览器。">',
  '<meta name="description" content="背诵助手在线演示：已预加载自然地理与马克思主义基本原理示例语料，可直接体验精读、挖空、检验、间隔复习与真题索引。">'
);
const css = `
  .demo-note{position:fixed;left:16px;bottom:16px;z-index:40;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:center;
    max-width:min(560px,calc(100vw - 230px));padding:7px 13px;border-radius:999px;font-size:13px;line-height:1.6;
    color:#1b2130;background:rgba(255,255,255,.78);border:1px solid rgba(120,130,160,.22);
    box-shadow:0 8px 24px rgba(40,60,120,.12);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
  .demo-note strong{color:#3b5bdb}
  .demo-note a{color:#3b5bdb;text-decoration:none;font-weight:600}
  .demo-note a:hover{text-decoration:underline}
  @media (max-width:860px){.demo-note{max-width:calc(100vw - 32px);left:16px;bottom:78px}}
`;
html = html.replace('</style>', css + '</style>');

const seed = `<script>
window.RECITE_CONFIG = { storage: 'local', storagePrefix: 'ra_demo_' };
(function () {
  var corpus = ${payload};
  try {
    localStorage.setItem('ra_demo_corpus', JSON.stringify(corpus));
    if (!localStorage.getItem('ra_demo_meta')) {
      localStorage.setItem('ra_demo_meta', JSON.stringify({ startDate: null, fullDue: null }));
    }
  } catch (e) {}
})();
</script>`;
const appTag = '<script src="app.js"></script>';
if (!html.includes(appTag)) throw new Error('app.js 引用未找到');
html = html.replace(appTag, seed + '\n<script src="../app.js"></script>');

const note = '<div class="demo-note"><strong>在线演示</strong><span>已预加载自然地理与马原示例，数据只保存在你的浏览器</span><a href="../">打开空白工具</a><a href="https://github.com/AsakeAkawa/recite-assistant" target="_blank" rel="noopener">GitHub</a></div>';
html = html.replace('<div id="toast" class="toast"></div>', '<div id="toast" class="toast"></div>\n' + note);

const outDir = path.join(root, 'demo');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'index.html'), html);
console.log('demo/index.html generated: %d items, %d exams', corpus.items.length, corpus.exams.length);
