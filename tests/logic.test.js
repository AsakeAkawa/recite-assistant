'use strict';
/* 解析、高亮与间隔调度逻辑测试：node tests/logic.test.js */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../app.js');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, 'examples', name), 'utf8');

const natural = core.parseCorpus(read('natural-geography.md'), 'natural-geography.md');
const marx = core.parseCorpus(read('marxism.md'), 'marxism.md');

assert.equal(natural.items.length, 10, '自然地理示例应解析出 10 条');
assert.equal(natural.units.length, 2, '自然地理示例应有 2 个单元');
assert.equal(natural.kps.length, 4, '自然地理示例应有 4 个小节');
assert.equal(natural.exams.length, 6, '自然地理示例应有 6 条真题');
assert.equal(natural.items[0].subject, '自然地理');
assert.ok(natural.items.every(it => /^i[a-z0-9]+$/.test(it.id) && it.name && it.text));

assert.equal(marx.items.length, 11, '马原示例应解析出 11 条');
assert.equal(marx.units.length, 2);
assert.equal(marx.kps.length, 4);
assert.equal(marx.exams.length, 4);
assert.equal(new Set([...natural.items, ...marx.items].map(it => it.id)).size, 21, '不同学科条目 id 不应冲突');

for (const c of [natural, marx]) {
  for (const it of c.items) {
    assert.equal((it.text.match(/==/g) || []).length % 2, 0, `${it.name} 高亮标记应成对`);
    assert.ok(core.countHL(it.text) >= 1, `${it.name} 应至少有一处高亮`);
  }
}

const fallback = core.parseCorpus('# 第一章 测试\n## 1.1 小节\n- 条目：==词==和正文。', 'inline');
assert.equal(fallback.items[0].subject, '未分类', '没有 @subject 时应归入未分类');

// 间隔复习：首次记熟 → 3 天，随后 7、15、30 天。
let p = Object.assign({ id: 'x' }, core.newProgress());
const firstDay = '2026-01-01';
p = core.rateProgress(p, 'known', firstDay);
assert.equal(p.state, 'known');
assert.equal(p.stage, 1);
assert.equal(p.due, '2026-01-04');
let today = p.due;
p = core.rateProgress(p, 'known', today);
assert.equal(p.due, core.addDays(today, 7));
today = p.due;
p = core.rateProgress(p, 'known', today);
assert.equal(p.due, core.addDays(today, 15));
today = p.due;
p = core.rateProgress(p, 'known', today);
assert.equal(p.due, core.addDays(today, 30));

// 同日重复评分：只加次数，不推进阶段和日期。
const dueBefore = p.due;
const stageBefore = p.stage;
p = core.rateProgress(p, 'known', today);
assert.equal(p.due, dueBefore, '同日重复不应改变到期日');
assert.equal(p.stage, stageBefore, '同日重复不应推进阶段');

// 生疏：次日复习；再答对后依次为 3 天、7 天，之后转记熟。
let q = Object.assign({ id: 'y' }, core.newProgress());
q = core.rateProgress(q, 'shaky', '2026-02-01');
assert.equal(q.state, 'shaky');
assert.equal(q.due, '2026-02-02');
q = core.rateProgress(q, 'known', q.due);
assert.equal(q.due, '2026-02-05');
q = core.rateProgress(q, 'known', q.due);
assert.equal(q.due, core.addDays('2026-02-05', 7));
q = core.rateProgress(q, 'known', q.due);
assert.equal(q.state, 'known');
assert.equal(q.due, core.addDays('2026-02-12', 3));

// 字体名称只接受单个家族名，输出为带引号的 CSS 回退栈；空白恢复默认。
assert.equal(core.fontFamilyValue('LXGW WenKai'), '"LXGW WenKai", var(--default-font)');
assert.equal(core.fontFamilyValue('   '), '');
const badFont = core.fontFamilyValue('Bad"; color:red; {x}<y>');
assert.ok(!badFont.includes(';') && !badFont.includes('{') && !badFont.includes('<'), '字体名应过滤 CSS 注入字符');
assert.equal(badFont, '"Bad color:red xy", var(--default-font)');

console.log('logic tests passed: 解析 / 高亮 / 记忆调度');
