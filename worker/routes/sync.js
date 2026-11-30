import { Hono } from 'hono'

const sync = new Hono()

// 设备同步
sync.post('/sync', async (c) => {
  try {
    const { DB } = c.env
    const { deviceId, deviceName } = await c.req.json()

    // 更新或插入设备信息
    const stmt = DB.prepare(`
      INSERT OR REPLACE INTO devices (id, name, last_active)
      VALUES (?, ?, CURRENT_TIMESTAMP)
    `)

    await stmt.bind(deviceId, deviceName || '未知设备').run()

    return c.json({
      success: true,
      message: '设备同步成功'
    })
  } catch (error) {
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

// 数据清理 - 默认清空当前会话；不传 conversationId 时清空全部
sync.post('/clear-all', async (c) => {
  try {
    const { DB, R2 } = c.env
    const body = await c.req.json()
    const { confirmCode } = body

    // 简单的确认码验证
    if (confirmCode !== '1234') {
      return c.json({
        success: false,
        error: '确认码错误，请输入正确的确认码'
      }, 400)
    }

    // 指定会话时只清该会话，否则清全部（保持旧行为）
    const scopedConversationId = body.conversationId !== undefined && body.conversationId !== 'all'
      ? Number(body.conversationId)
      : null
    const isScoped = Number.isInteger(scopedConversationId) && scopedConversationId > 0

    const messageCountStmt = isScoped
      ? DB.prepare('SELECT COUNT(*) as count FROM messages WHERE conversation_id = ?')
      : DB.prepare('SELECT COUNT(*) as count FROM messages')

    const filesStmt = isScoped
      ? DB.prepare(`
          SELECT DISTINCT f.id, f.r2_key, f.file_size
          FROM messages m INNER JOIN files f ON m.file_id = f.id
          WHERE m.conversation_id = ?
        `)
      : DB.prepare('SELECT id, r2_key, file_size FROM files')

    const messageCount = isScoped
      ? await messageCountStmt.bind(scopedConversationId).first()
      : await messageCountStmt.first()

    const files = isScoped
      ? await filesStmt.bind(scopedConversationId).all()
      : await filesStmt.all()

    const fileRows = files.results || []
    const totalFileSize = fileRows.reduce((sum, row) => sum + (row.file_size || 0), 0)

    // 删除R2中的所有文件
    let deletedFilesCount = 0
    for (const file of fileRows) {
      if (!file.r2_key) continue
      try {
        await R2.delete(file.r2_key)
        deletedFilesCount++
      } catch (error) {
        // 静默处理R2删除失败
      }
    }

    // 删除数据库记录
    if (isScoped) {
      const deleteFilesStmt = DB.prepare('DELETE FROM files WHERE id = ?')
      for (const row of fileRows) {
        if (!row.id) continue
        try {
          await deleteFilesStmt.bind(row.id).run()
        } catch (error) {
          // 静默处理
        }
      }
      await DB.prepare('DELETE FROM messages WHERE conversation_id = ?')
        .bind(scopedConversationId)
        .run()
    } else {
      await DB.prepare('DELETE FROM messages').run()
      await DB.prepare('DELETE FROM files').run()
      await DB.prepare('DELETE FROM devices').run()
    }

    return c.json({
      success: true,
      data: {
        deletedMessages: messageCount.count,
        deletedFiles: fileRows.length,
        deletedFileSize: totalFileSize,
        deletedR2Files: deletedFilesCount,
        conversationId: isScoped ? scopedConversationId : 'all',
        message: isScoped ? '当前会话已清空' : '所有数据已成功清理'
      }
    })
  } catch (error) {
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

// 调试接口 - 检查文件上传状态
sync.get('/debug/upload-status', async (c) => {
  try {
    const { DB, R2 } = c.env

    return c.json({
      success: true,
      data: {
        hasDB: !!DB,
        hasR2: !!R2,
        timestamp: new Date().toISOString(),
        workerVersion: '2024-12-23-v3'
      }
    })
  } catch (error) {
    return c.json({
      success: false,
      error: error.message
    }, 500)
  }
})

export default sync
