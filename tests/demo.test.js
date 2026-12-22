'use strict';
/* 演示页构建产物检查：node tests/demo.test.js */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'demo', 'index.html'), 'utf8');

assert.match(html, /<title>在线演示 · 背诵助手<\/title>/, '演示页标题');
assert.match(html, /RECITE_CONFIG = \{ storage: 'local', storagePrefix: 'ra_demo_' \}/, '演示页使用独立本地存储');
assert.match(html, /<script src="\.\.\/app\.js"><\/script>/, '演示页引用根目录 app.js');
assert.ok(html.includes('自然地理') && html.includes('马克思主义基本原理'), '演示页内嵌两门示例学科');
assert.ok(html.includes('水循环') && html.includes('矛盾的普遍性'), '演示页内嵌示例条目');
assert.ok(html.includes('class="demo-note"'), '演示页有说明条');
assert.ok(!html.includes('src="app.js"'), '演示页不应重复加载根目录模板的脚本路径');
console.log('demo page check passed');
