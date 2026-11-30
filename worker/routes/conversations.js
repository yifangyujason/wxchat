import { Hono } from 'hono'

const conversations = new Hono()

// 默认会话ID，不允许删除
const DEFAULT_CONVERSATION_ID = 1

// 会话名字长度上限
const MAX_NAME_LENGTH = 50
const MAX_REMARK_LENGTH = 200

// 获取所有会话（带消息统计，供侧栏展示）
conversations.get('/', async (c) => {
  try {
    const { DB } = c.env

    // 一次查询搞定：消息数、最后活跃时间、最后一条消息预览
    const stmt = DB.prepare(`
      SELECT
        c.id,
        c.name,
        c.remark,
        c.sort_order,
        c.created_at,
        c.updated_at,
        COUNT(m.id) AS message_count,
        MAX(m.timestamp) AS last_message_at,
        (
          SELECT CASE
                   WHEN lm.type = 'file' THEN '[文件] ' || COALESCE(lf.original_name, '文件')
                   ELSE lm.content
                 END
          FROM messages lm
          LEFT JOIN files lf ON lm.file_id = lf.id
          WHERE lm.conversation_id = c.id
          ORDER BY lm.timestamp DESC, lm.id DESC
          LIMIT 1
        ) AS last_message_preview
      FROM conversations c
      LEFT JOIN messages m ON m.conversation_id = c.id
      GROUP BY c.id
      ORDER BY COALESCE(MAX(m.timestamp), c.created_at) DESC,
               c.id DESC
    `)

    const result = await stmt.all()

    return c.json({
      success: true,
      data: result.results || []
    })
  } catch (error) {
    console.error('获取会话列表失败:', error)
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

// 创建新会话
conversations.post('/', async (c) => {
  try {
    const { DB } = c.env
    const body = await c.req.json()
    const name = (body.name || '').trim()
    const remark = (body.remark ?? body.description ?? '').trim()

    if (!name) {
      return c.json({
        success: false,
        error: '会话名称不能为空'
      }, 400)
    }

    if (name.length > MAX_NAME_LENGTH) {
      return c.json({
        success: false,
        error: `会话名称不能超过 ${MAX_NAME_LENGTH} 个字符`
      }, 400)
    }

    if (remark.length > MAX_REMARK_LENGTH) {
      return c.json({
        success: false,
        error: `备注不能超过 ${MAX_REMARK_LENGTH} 个字符`
      }, 400)
    }

    // 时间口径与 messages 保持一致：统一存东八区本地时间
    const stmt = DB.prepare(`
      INSERT INTO conversations (name, remark, created_at, updated_at)
      VALUES (?, ?, datetime('now', '+8 hours'), datetime('now', '+8 hours'))
    `)

    const result = await stmt.bind(name, remark).run()

    return c.json({
      success: true,
      data: {
        id: result.meta.last_row_id,
        name,
        remark,
        message_count: 0,
        last_message_at: null,
        last_message_preview: null
      }
    })
  } catch (error) {
    console.error('创建会话失败:', error)
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

// 更新会话（重命名 / 改备注）
conversations.put('/:id', async (c) => {
  try {
    const { DB } = c.env
    const conversationId = c.req.param('id')
    const body = await c.req.json()

    if (!conversationId) {
      return c.json({
        success: false,
        error: '会话ID不能为空'
      }, 400)
    }

    const checkStmt = DB.prepare('SELECT id FROM conversations WHERE id = ?')
    const existing = await checkStmt.bind(conversationId).first()

    if (!existing) {
      return c.json({
        success: false,
        error: '会话不存在'
      }, 404)
    }

    const updates = []
    const params = []

    // 兼容旧字段名 description
    const name = body.name !== undefined ? String(body.name).trim() : undefined
    const rawRemark = body.remark !== undefined ? body.remark : body.description
    const remark = rawRemark !== undefined ? String(rawRemark).trim() : undefined

    if (name !== undefined) {
      if (!name) {
        return c.json({
          success: false,
          error: '会话名称不能为空'
        }, 400)
      }
      if (name.length > MAX_NAME_LENGTH) {
        return c.json({
          success: false,
          error: `会话名称不能超过 ${MAX_NAME_LENGTH} 个字符`
        }, 400)
      }
      updates.push('name = ?')
      params.push(name)
    }

    if (remark !== undefined) {
      if (remark.length > MAX_REMARK_LENGTH) {
        return c.json({
          success: false,
          error: `备注不能超过 ${MAX_REMARK_LENGTH} 个字符`
        }, 400)
      }
      updates.push('remark = ?')
      params.push(remark)
    }

    if (updates.length === 0) {
      return c.json({
        success: false,
        error: '没有要更新的字段'
      }, 400)
    }

    updates.push("updated_at = datetime('now', '+8 hours')")
    params.push(conversationId)

    const updateStmt = DB.prepare(`
      UPDATE conversations
      SET ${updates.join(', ')}
      WHERE id = ?
    `)

    await updateStmt.bind(...params).run()

    return c.json({
      success: true,
      message: '会话更新成功',
      data: { id: Number(conversationId) }
    })
  } catch (error) {
    console.error('更新会话失败:', error)
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

// 删除会话（连带消息、文件记录、R2 对象）
conversations.delete('/:id', async (c) => {
  try {
    const { DB, R2 } = c.env
    const conversationId = c.req.param('id')

    if (!conversationId) {
      return c.json({
        success: false,
        error: '会话ID不能为空'
      }, 400)
    }

    if (Number(conversationId) === DEFAULT_CONVERSATION_ID) {
      return c.json({
        success: false,
        error: '默认会话不能删除'
      }, 400)
    }

    const checkStmt = DB.prepare('SELECT id, name FROM conversations WHERE id = ?')
    const conversation = await checkStmt.bind(conversationId).first()

    if (!conversation) {
      return c.json({
        success: false,
        error: '会话不存在'
      }, 404)
    }

    // 取出该会话的所有文件，先删 R2 再删库
    const filesStmt = DB.prepare(`
      SELECT DISTINCT f.id AS file_id, f.r2_key
      FROM messages m
      INNER JOIN files f ON m.file_id = f.id
      WHERE m.conversation_id = ?
    `)
    const filesResult = await filesStmt.bind(conversationId).all()
    const fileRows = filesResult.results || []

    let deletedR2 = 0
    if (R2) {
      for (const row of fileRows) {
        if (!row.r2_key) continue
        try {
          await R2.delete(row.r2_key)
          deletedR2++
        } catch (error) {
          console.error(`删除R2文件失败: ${row.r2_key}`, error)
        }
      }
    }

    // 删除文件记录
    if (fileRows.length > 0) {
      const deleteFileStmt = DB.prepare('DELETE FROM files WHERE id = ?')
      for (const row of fileRows) {
        if (!row.file_id) continue
        try {
          await deleteFileStmt.bind(row.file_id).run()
        } catch (error) {
          console.error(`删除文件记录失败: ${row.file_id}`, error)
        }
      }
    }

    // 删除消息
    const deleteMessagesStmt = DB.prepare('DELETE FROM messages WHERE conversation_id = ?')
    const messageResult = await deleteMessagesStmt.bind(conversationId).run()

    // 删除会话
    const deleteConversationStmt = DB.prepare('DELETE FROM conversations WHERE id = ?')
    await deleteConversationStmt.bind(conversationId).run()

    return c.json({
      success: true,
      message: '会话删除成功',
      data: {
        deletedConversationId: Number(conversationId),
        deletedMessages: messageResult.meta.changes || 0,
        deletedFiles: fileRows.length,
        deletedR2Files: deletedR2
      }
    })
  } catch (error) {
    console.error('删除会话失败:', error)
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

export default conversations
