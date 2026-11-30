import { Hono } from 'hono'

const messages = new Hono()

const DEFAULT_CONVERSATION_ID = 1
const MAX_PAGE_SIZE = 200

// 获取消息列表（按会话 + 真分页）
// 分页语义：offset 从「最新一条」往回数，返回给前端时按时间升序排列
messages.get('/', async (c) => {
  try {
    const { DB } = c.env

    const conversationId = Number(c.req.query('conversationId') || DEFAULT_CONVERSATION_ID)
    if (!Number.isInteger(conversationId) || conversationId <= 0) {
      return c.json({ success: false, error: '会话ID无效' }, 400)
    }

    const rawLimit = parseInt(c.req.query('limit'), 10)
    const rawOffset = parseInt(c.req.query('offset'), 10)
    const limit = Math.min(Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 50, MAX_PAGE_SIZE)
    const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0

    const stmt = DB.prepare(`
      SELECT
        m.id,
        m.type,
        m.content,
        m.conversation_id,
        m.device_id,
        m.timestamp,
        f.original_name,
        f.file_size,
        f.mime_type,
        f.r2_key
      FROM messages m
      LEFT JOIN files f ON m.file_id = f.id
      WHERE m.conversation_id = ?
      ORDER BY m.timestamp DESC, m.id DESC
      LIMIT ? OFFSET ?
    `)

    const result = await stmt.bind(conversationId, limit, offset).all()
    // 数据库返回的是从新到旧，前端渲染需要从旧到新
    const rows = (result.results || []).slice().reverse()

    const countStmt = DB.prepare(`
      SELECT COUNT(*) AS total FROM messages WHERE conversation_id = ?
    `)
    const countResult = await countStmt.bind(conversationId).first()

    return c.json({
      success: true,
      data: rows,
      total: countResult?.total || 0,
      limit,
      offset,
      conversationId
    })
  } catch (error) {
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

// 发送文本消息
messages.post('/', async (c) => {
  try {
    const { DB } = c.env
    const body = await c.req.json()
    const { content, deviceId, type = 'text' } = body
    const conversationId = Number(body.conversationId || DEFAULT_CONVERSATION_ID)

    if (!content || !deviceId) {
      return c.json({
        success: false,
        error: '内容和设备ID不能为空'
      }, 400)
    }

    if (type !== 'text') {
      return c.json({
        success: false,
        error: '该接口仅支持文本消息'
      }, 400)
    }

    const convStmt = DB.prepare('SELECT id FROM conversations WHERE id = ?')
    const conversation = await convStmt.bind(conversationId).first()
    if (!conversation) {
      return c.json({
        success: false,
        error: '会话不存在'
      }, 404)
    }

    const stmt = DB.prepare(`
      INSERT INTO messages (type, content, conversation_id, device_id)
      VALUES (?, ?, ?, ?)
    `)

    const result = await stmt.bind(type, content, conversationId, deviceId).run()

    // 更新会话活跃时间，用于侧栏排序
    const touchStmt = DB.prepare("UPDATE conversations SET updated_at = datetime('now', '+8 hours') WHERE id = ?")
    await touchStmt.bind(conversationId).run()

    return c.json({
      success: true,
      data: {
        id: result.meta.last_row_id,
        conversationId
      }
    })
  } catch (error) {
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

// 删除消息（连带清理 R2 对象）
messages.delete('/:id', async (c) => {
  try {
    const { DB, R2 } = c.env
    const messageId = c.req.param('id')

    if (!messageId) {
      return c.json({
        success: false,
        error: '消息ID不能为空'
      }, 400)
    }

    const getMessageStmt = DB.prepare(`
      SELECT m.id, m.file_id, f.r2_key
      FROM messages m
      LEFT JOIN files f ON m.file_id = f.id
      WHERE m.id = ?
    `)
    const message = await getMessageStmt.bind(messageId).first()

    if (!message) {
      return c.json({
        success: false,
        error: '消息不存在'
      }, 404)
    }

    const deleteMessageStmt = DB.prepare('DELETE FROM messages WHERE id = ?')
    const result = await deleteMessageStmt.bind(messageId).run()

    if (!result.success) {
      throw new Error('删除消息失败')
    }

    // 关联文件：先删 R2 对象，再删 files 记录，避免产生孤儿文件
    let deletedR2 = false
    if (message.file_id) {
      if (message.r2_key && R2) {
        try {
          await R2.delete(message.r2_key)
          deletedR2 = true
        } catch (error) {
          console.error(`删除R2文件失败: ${message.r2_key}`, error)
        }
      }
      const deleteFileStmt = DB.prepare('DELETE FROM files WHERE id = ?')
      await deleteFileStmt.bind(message.file_id).run()
    }

    return c.json({
      success: true,
      data: {
        deleted: result.meta.changes || 0,
        deletedR2
      }
    })
  } catch (error) {
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

export default messages
