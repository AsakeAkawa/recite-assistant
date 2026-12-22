# 贡献指南

感谢愿意改进「背诵助手」。这是一个零依赖的纯静态项目，改动成本低，欢迎小 PR。

## 反馈问题

请先搜索已有 Issue。新开 Issue 时尽量附上：

- 浏览器与版本、操作系统；
- 复现步骤（最好有一段最小语料）；
- 期望结果与实际结果；
- 控制台（F12）里的报错截图或文字。

## 本地开发

```bash
git clone https://github.com/<你的用户名>/<仓库名>.git
cd <仓库名>
npm test          # 不需要 npm install（没有依赖）
# 或分别运行
node tests/logic.test.js
node tests/render.test.js
```

修改后直接在浏览器打开 `index.html` 验证交互。开发时可使用无痕窗口或换一个浏览器，以免旧的 IndexedDB 语料干扰。

## 可以贡献什么

- Bug 修复；
- 无障碍/移动端布局/性能小改进；
- 语料格式与示例（只接受自己原创或明确可再分发的文本）；
- 文档校对；
- 测试补充。

## 代码约定

- `app.js` 保持为普通浏览器脚本（不使用构建器），在 Node 中可 `require` 以便测试；
- 使用原生 ES5/ES6 语法，不引入运行时依赖；若确需依赖，请先在 Issue 中讨论；
- 新的解析/调度逻辑请同时添加 `tests/logic.test.js` 中的单元测试；
- 渲染改动请补 `tests/render.test.js` 的断言并保证 `npm test` 全绿；
- 界面文案使用简体中文，代码注释可中英混用；
- 保持数据库名 `recite-assistant-db`、localStorage 前缀 `ra_` 不变，否则用户进度会丢。

## 提交 Pull Request

1. Fork 并新建分支（例如 `fix/recall-empty`）；
2. 做最小必要修改，不要顺手重排无关代码；
3. 运行 `npm test`；
4. PR 描述中写清：改了什么、为什么、如何验证。

提交 PR 即表示同意你的贡献以 MIT 许可证发布。请勿提交他人未经授权的复习资料或题库。

## 发布版本

维护者：更新 `package.json` 版本与 `CHANGELOG.md`，打 tag（`vX.Y.Z`），在 GitHub 创建 Release。
