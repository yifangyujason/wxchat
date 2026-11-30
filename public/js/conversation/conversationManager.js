// 会话管理模块
// 负责：会话列表数据、当前会话状态、增删改、切换
// 不负责 DOM 渲染（那是 ConversationUI 的事）

const ConversationManager = {
    // 默认会话ID（后端固定为 1，不可删除）
    DEFAULT_CONVERSATION_ID: 1,

    // 本地存储当前会话ID的 key
    STORAGE_KEY: 'wxchat.currentConversationId',

    // 当前活跃会话ID
    currentConversationId: 1,

    // 会话列表缓存
    conversations: [],

    // 是否正在切换
    isSwitching: false,

    // 初始化
    init() {
        this.currentConversationId = this.restoreCurrentConversationId();
        this.bindEvents();
        // 首次加载由 app.js 统一 await，保证消息加载时已有会话信息
    },

    // 从 localStorage 恢复上次所在的会话
    restoreCurrentConversationId() {
        try {
            const saved = parseInt(localStorage.getItem(this.STORAGE_KEY), 10);
            if (Number.isInteger(saved) && saved > 0) {
                return saved;
            }
        } catch (e) {
            // localStorage 不可用时忽略
        }
        return this.DEFAULT_CONVERSATION_ID;
    },

    // 持久化当前会话ID
    persistCurrentConversationId(conversationId) {
        try {
            localStorage.setItem(this.STORAGE_KEY, String(conversationId));
        } catch (e) {
            // 忽略存储失败
        }
    },

    // 绑定事件
    bindEvents() {
        document.addEventListener('conversationRequestSwitch', (e) => {
            this.switchConversation(e.detail.conversationId);
        });
    },

    // 加载会话列表
    async loadConversations(options = {}) {
        const { silent = false } = options;

        try {
            const list = await API.getConversations();
            this.conversations = Array.isArray(list) ? list : [];

            // 当前会话如果已不存在（比如被其他设备删了），回落到默认会话
            const exists = this.conversations.some(
                item => Number(item.id) === Number(this.currentConversationId)
            );
            if (!exists) {
                this.currentConversationId = this.DEFAULT_CONVERSATION_ID;
                this.persistCurrentConversationId(this.currentConversationId);
            }

            document.dispatchEvent(new CustomEvent('conversationsUpdated', {
                detail: { conversations: this.conversations }
            }));

            return this.conversations;
        } catch (error) {
            console.error('加载会话列表失败:', error);
            if (!silent) {
                UI.showError('加载会话列表失败');
            }
            return this.conversations;
        }
    },

    // 获取当前会话ID
    getCurrentConversationId() {
        return this.currentConversationId;
    },

    // 获取当前会话对象
    getCurrentConversation() {
        return this.conversations.find(
            item => Number(item.id) === Number(this.currentConversationId)
        ) || null;
    },

    // 获取当前会话显示名（带备注）
    getCurrentConversationTitle() {
        const conversation = this.getCurrentConversation();
        if (!conversation) return '文件传输';
        return conversation.name;
    },

    // 切换会话
    async switchConversation(conversationId, options = {}) {
        const { force = false } = options;
        const targetId = Number(conversationId);

        if (!Number.isInteger(targetId) || targetId <= 0) return;

        // 同一个会话且非强制切换时直接返回
        if (!force && Number(this.currentConversationId) === targetId) {
            return;
        }

        // 目标会话必须存在于列表中
        const target = this.conversations.find(item => Number(item.id) === targetId);
        if (!target) {
            console.warn('目标会话不存在:', targetId);
            return;
        }

        if (this.isSwitching) return;
        this.isSwitching = true;

        try {
            this.currentConversationId = targetId;
            this.persistCurrentConversationId(targetId);

            document.dispatchEvent(new CustomEvent('conversationChanged', {
                detail: {
                    conversationId: targetId,
                    conversation: target
                }
            }));
        } finally {
            this.isSwitching = false;
        }
    },

    // 创建会话
    async createConversation(name, remark = '') {
        const trimmedName = (name || '').trim();
        if (!trimmedName) {
            UI.showError('会话名称不能为空');
            return null;
        }

        try {
            const created = await API.createConversation(trimmedName, remark);
            await this.loadConversations({ silent: true });
            await this.switchConversation(created.id);
            UI.showSuccess(`会话「${trimmedName}」已创建`);
            return created;
        } catch (error) {
            console.error('创建会话失败:', error);
            UI.showError(error.message || '创建会话失败');
            return null;
        }
    },

    // 重命名 / 改备注
    async updateConversation(conversationId, payload) {
        try {
            await API.updateConversation(conversationId, payload);
            await this.loadConversations({ silent: true });

            if (Number(conversationId) === Number(this.currentConversationId)) {
                document.dispatchEvent(new CustomEvent('conversationChanged', {
                    detail: {
                        conversationId: this.currentConversationId,
                        conversation: this.getCurrentConversation(),
                        renamedOnly: true
                    }
                }));
            }
            return true;
        } catch (error) {
            console.error('更新会话失败:', error);
            UI.showError(error.message || '更新会话失败');
            return false;
        }
    },

    // 删除会话
    async deleteConversation(conversationId) {
        const targetId = Number(conversationId);

        if (targetId === this.DEFAULT_CONVERSATION_ID) {
            UI.showError('默认会话不能删除');
            return false;
        }

        const target = this.conversations.find(item => Number(item.id) === targetId);
        if (!target) return false;

        const messageCount = target.message_count || 0;
        const confirmed = confirm(
            `确定删除会话「${target.name}」吗？\n\n` +
            `将永久删除该会话下的 ${messageCount} 条消息及其文件，无法恢复。`
        );
        if (!confirmed) return false;

        try {
            const result = await API.deleteConversation(targetId);

            // 删除的是当前会话时，回落到默认会话并强制重载
            if (Number(this.currentConversationId) === targetId) {
                this.currentConversationId = this.DEFAULT_CONVERSATION_ID;
                this.persistCurrentConversationId(this.DEFAULT_CONVERSATION_ID);
            }

            await this.loadConversations({ silent: true });

            document.dispatchEvent(new CustomEvent('conversationChanged', {
                detail: {
                    conversationId: this.currentConversationId,
                    conversation: this.getCurrentConversation(),
                    forceReload: true
                }
            }));

            UI.showSuccess(
                `会话已删除（消息 ${result.deletedMessages || 0} 条，` +
                `文件 ${result.deletedFiles || 0} 个）`
            );
            return true;
        } catch (error) {
            console.error('删除会话失败:', error);
            UI.showError(error.message || '删除会话失败');
            return false;
        }
    },

    // 发送消息后刷新侧栏的「最后一条消息 / 时间」
    refreshAfterSend() {
        this.loadConversations({ silent: true });
    }
};

window.ConversationManager = ConversationManager;
