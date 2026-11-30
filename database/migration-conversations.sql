-- ============================================================
-- 多会话管理迁移脚本（作用于已有数据库）
--
-- 执行前务必备份：
--   npx wrangler d1 export wxchat --remote --output=backup-YYYYMMDD.sql
--
-- 执行：
--   npx wrangler d1 execute wxchat --remote --file=./database/migration-conversations.sql
--
-- 说明：
--   ALTER TABLE ADD COLUMN 在 SQLite 中不可回滚，
--   但 DEFAULT 1 保证历史消息全部归入「文件传输」会话，不会丢失。
-- ============================================================

-- 1. 会话表
CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    remark TEXT DEFAULT '',
    sort_order INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT (datetime('now', '+8 hours')),
    updated_at DATETIME DEFAULT (datetime('now', '+8 hours'))
);

-- 2. 默认会话（id 固定为 1）
INSERT OR IGNORE INTO conversations (id, name, remark) VALUES
(1, '文件传输', '默认会话');

-- 3. 消息表加会话字段（历史数据自动 = 1）
ALTER TABLE messages ADD COLUMN conversation_id INTEGER NOT NULL DEFAULT 1;

-- 4. 会话内分页索引
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, timestamp DESC);

-- 5. 校验
SELECT 'conversations=' || COUNT(*) FROM conversations;
SELECT 'messages=' || COUNT(*) FROM messages WHERE conversation_id = 1;
