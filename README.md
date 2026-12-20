# 星轨游戏厅 · Star Orbit Game Hall

一个手机/电脑通玩的云端联机小游戏合集：14 款游戏、真人化 AI 陪玩、公共聊天室、AI 好友私聊、实时观战后台。

## 🌐 在线体验

**👉 [立即在线试玩（云端已部署）](https://game-hall-52203.app.workbuddy.host/?sharecode=I2WIQWMLOR)**

> 无需本地部署，点开链接即可和朋友联机、和 AI 陪玩。分享给好友时请保留链接里的 `sharecode` 参数。

[![在线状态](https://img.shields.io/badge/在线体验-云端已部署-brightgreen?style=for-the-badge)](https://game-hall-52203.app.workbuddy.host/?sharecode=I2WIQWMLOR)
![纯静态站点](https://img.shields.io/badge/架构-纯静态-blue)
![游戏数量](https://img.shields.io/badge/游戏-14%20款-orange)

## 🎮 功能

- **14 款游戏**：五子棋、四子棋、中国象棋、黑白棋、斗兽棋、海战棋、你画我猜、谁是卧底、UNO、像素飞鸟、贪吃蛇、俄罗斯方块、2048 等
- **联机对战**：公开/私密房间、分享链接、智能匹配、实时观战
- **真人化 AI**：29 个独立人格，会聊天、会决策、会根据局势评论；你画我猜中 AI 能模拟画画、看图识词
- **聊天室**：公共大厅聊天室 + 添加 AI 好友单独私聊
- **后台控制台**：实时观战所有房间、管理员透视私有数据

## 🚀 本地运行

```bash
python -m http.server 8000
```

浏览器打开 `http://localhost:8000/index.html`。

## 🤖 启用真实 AI（可选）

不配置 AI 也能玩——AI 会自动使用内置的拟人模板。

如需真实 AI 对话：
1. 复制 `assets/config.example.js` 为 `assets/config.js`
2. 在 `aiKey` 处填入你的 API Key
3. `config.js` 已加入 `.gitignore`，不会被提交到仓库，密钥不会泄露

> 也可在网站里通过 `AIChat.setKey('你的key')` 临时设置（仅存于本地浏览器）。

## 💰 成本控制

AI 调用受预算闸门限制：默认每日 120 次、每周 600 次上限，超限自动降级到本地拟人模板。
真人直接对话才走真实 AI，机器人之间的闲聊用本地模板（零成本）。

## 🔒 安全说明

- 真实密钥只存在于本地 `assets/config.js`（已 gitignore）或用户浏览器本地存储
- 公开仓库不包含任何真实密钥
- 后台密码不写入仓库

## 📁 技术栈

纯静态站点：HTML / CSS / 原生 JavaScript / Canvas，云端数据使用 WorkBuddy Cloud SDK（PostgREST）。
