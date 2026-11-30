# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 常用命令

- 安装依赖：`npm install`
- 本地开发：`npm run dev`
- 部署到 Cloudflare Workers：`npm run deploy`
- 构建检查：`npm run build`
- 初始化 D1 数据库：`npm run db:init`

## 测试与 lint 现状

- 当前 `package.json` 只定义了 `dev`、`deploy`、`build`、`db:init`，没有 `test` 或 `lint` script。
- 仓库中未发现测试框架配置或单测目录，因此当前没有"运行单个测试"的现成命令。
- `README.md` 提到 `npm run lint` 等流程，但应以实际 `package.json` 为准。

## 项目总览

这是一个基于 Cloudflare Workers 的全栈应用，目标是提供类似"微信文件传输助手"的跨设备文本/文件传输体验。

技术栈以"轻量、无前端打包链"为主：

- 后端：Cloudflare Workers + Hono
- 数据库：Cloudflare D1
- 文件存储：Cloudflare R2
- 前端：原生 HTML / CSS / JavaScript
- 实时能力：SSE，失败时降级为长轮询
- PWA：`public/manifest.json` + `public/sw.js`

## 关键架构

### 1. Worker 后端 + 静态资源一体化部署

- Worker 入口在 `worker/index.js`
- 静态资源目录由 `wrangler.toml` 的 `[assets]` 指向 `public/`
- API 与静态页面由同一个 Workers 项目提供

理解这个项目时，可以把它视为：

1. `public/` 提供页面与前端逻辑
2. `worker/index.js` 提供 `/api/*` 接口
3. D1 存消息/文件元数据，R2 存文件内容

### 2. 前端是"全局对象 + 按顺序加载脚本"的架构

主入口页是 `public/index.html`。它不是 bundler / SPA 框架项目，而是通过多个 `<script>` 顺序加载脚本文件。

核心模块的加载顺序很重要：

- `public/js/config.js`
- `public/js/utils.js`
- `public/js/auth.js`
- `public/js/api.js`
- `public/js/ui/messageRenderer.js`
- `public/js/ui/markdownHandler.js`
- `public/js/ui/imageLoader.js`
- `public/js/ui.js`
- `public/js/fileUpload.js`
- `public/js/realtime.js`
- `public/js/messageHandler.js`
- `public/js/pwa.js`
- `public/js/conversation/conversationManager.js`
- `public/js/conversation/conversationUI.js`
- 功能组件：`public/js/components/`
- 搜索模块：`public/js/search/`
- `public/js/contextMenu.js`
- `public/js/app.js`

这些脚本通过全局对象协作，例如：`Auth`、`API`、`UI`、`FileUpload`、`Realtime`、`MessageHandler`、`ConversationManager`。

修改前端代码时，优先保持这种全局对象式组织方式，不要默认引入模块化打包方案。

> 注：AI 助手与 AI 生图模块已于 2026-11 移除（`public/js/ai/`、`public/js/imageGen/`、`public/css/ai-chat.css`、`/api/ai/message`），如需恢复请参考 git 历史。

### 3. `app.js` 是前端装配层

`public/js/app.js` 负责：

- 初始化鉴权
- 校验登录状态
- 初始化 UI / 文件上传 / PWA
- 挂载功能菜单、右键菜单、AI、图片生成、搜索等扩展模块
- 启动消息系统

如果某个前端功能"存在脚本但没生效"，优先检查：

- `index.html` 是否已引入脚本
- `app.js` 是否进行了初始化和全局暴露

### 4. 消息主链路

消息相关的核心协作关系：

- `public/js/messageHandler.js`：消息发送、加载、无限滚动、自动刷新策略
- `public/js/api.js`：封装 `/api/messages` 等请求
- `public/js/ui.js`：消息渲染与滚动控制
- `public/js/realtime.js`：SSE 连接与长轮询降级
- `worker/index.js`：消息读写 API
- `database/schema.sql`：`messages` / `files` / `devices` 表结构

实际流程：

1. 前端提交文本或文件
2. Worker 写入 D1；文件内容额外写入 R2
3. 前端通过 `/api/events` 的 SSE 感知新消息
4. SSE 失败时降级到 `/api/poll`
5. `MessageHandler.loadMessages()` 重新拉取并交给 `UI.renderMessages()` 渲染

注意：`GET /api/messages` 已按 `conversationId` 过滤并支持真分页（`limit` / `offset`，offset 从最新一条往回数，返回时按时间升序）。前端无限滚动依赖这个语义，改动时两端要一起看。

### 4.1 多会话（conversations）

- 表：`conversations(id, name, remark, sort_order, ...)`
- `messages.conversation_id` 外键，默认 1（`DEFAULT 1` 让历史消息自动归入默认会话）
- 默认会话 `id=1`（名称「文件传输」）**不允许删除**
- 后端：`worker/routes/conversations.js`，在 `worker/index.js` 挂载为 `/api/conversations`
- 前端：`ConversationManager` 管数据和当前会话ID（存 localStorage `wxchat.currentConversationId`），`ConversationUI` 管侧栏与弹层
- 切换会话通过 `document` 上的 `conversationChanged` 自定义事件通知 `MessageHandler` 重置分页状态并重新加载
- 发送文本 / 上传文件 / AI 消息（已移除）都要带 `conversationId`，漏传会落到默认会话

### 5. 文件上传链路

文件上传相关文件：

- `public/js/fileUpload.js`
- `public/js/api.js`
- `worker/index.js`
- `database/schema.sql`

流程：

1. 前端通过文件选择、拖拽或粘贴发起上传
2. `API.uploadFile()` 将 `FormData` 提交到 `/api/files/upload`
3. Worker 校验大小、写入 R2、写入 `files` 表
4. Worker 再插入一条 `messages(type='file')`
5. 前端通过下载接口获取文件内容，图片可走预览逻辑

### 6. 鉴权链路

鉴权涉及：

- `public/login.html`
- `public/js/auth.js`
- `public/js/api.js`
- `worker/index.js`
- `wrangler.toml`

流程：

1. 登录页调用 `/api/auth/login`
2. Worker 校验访问密码后生成 token
3. 前端把 token 存在本地
4. 普通 API 通过 `Authorization: Bearer ...` 发送 token
5. SSE 因 `EventSource` 限制，token 通过 query 参数传递

修改鉴权时，需要同时检查普通 fetch 请求和 SSE 链路。

## 目录关注点

优先阅读这些文件来建立上下文：

- `package.json`：实际可用命令
- `wrangler.toml`：Workers、D1、R2 绑定
- `worker/index.js`：几乎所有后端 API 都集中在这里
- `database/schema.sql`：数据模型
- `public/index.html`：前端脚本装配顺序
- `public/js/app.js`：前端初始化入口
- `public/js/api.js`：前后端接口契约
- `public/js/messageHandler.js`：消息主流程
- `public/js/realtime.js`：实时同步策略

## 变更时的注意事项

- 这是无前端打包链项目，很多依赖关系由 `index.html` 的脚本顺序保证。
- 后端逻辑高度集中在 `worker/index.js`，改 API 时通常需要一起检查前端 `API` 封装与 UI 调用链。
- `build.js` 只是文件存在性检查，不是产物构建流程。
- 如果发现 README 与代码不一致，以 `package.json`、`wrangler.toml`、`worker/index.js` 和实际前端代码为准。

## 新增功能模块指引

当需要添加新的前端功能模块时，遵循以下模式：

1. 在 `public/js/` 下创建功能目录（如 `public/js/newFeature/`）
2. 按功能拆分 API、UI、Handler 等子模块
3. 在 `public/index.html` 中按正确顺序引入脚本
4. 在 `public/js/app.js` 中进行初始化和全局暴露
5. 遵循现有的全局对象模式，避免 ES6 模块

## 样式系统架构

样式文件采用模块化设计：

- `public/css/variables.css`：CSS 变量定义
- `public/css/base.css`：基础样式重置
- `public/css/layout.css`：布局系统
- `public/css/messages.css`：消息相关样式
- `public/css/input.css`：输入区域样式
- `public/css/ai-chat.css`：AI 聊天样式
- `public/css/modals.css`：弹窗样式
- `public/css/mobile.css`：移动端优化
- `public/css/contextMenu.css`：右键菜单样式

修改样式时注意保持 WeChat 风格的设计语言。