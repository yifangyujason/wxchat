// 会话 UI：侧栏渲染、新建/重命名弹层、移动端抽屉

const ConversationUI = {
    // 侧栏是否展开（移动端）
    isSidebarOpen: false,

    // 当前打开的操作菜单
    activeMenu: null,

    init() {
        this.bindEvents();
        this.renderList();
        // 首屏就把标题设成上次所在的会话
        this.updateHeader(ConversationManager.getCurrentConversation());

        // 桌面端默认展开；移动端默认收起
        if (window.matchMedia('(min-width: 900px)').matches) {
            this.setSidebarOpen(true);
        }
    },

    // ===== 事件绑定 =====
    bindEvents() {
        // 列表刷新
        document.addEventListener('conversationsUpdated', () => {
            this.renderList();
        });

        // 会话切换后更新标题和高亮
        document.addEventListener('conversationChanged', (e) => {
            this.updateHeader(e.detail.conversation);
            this.renderList();
            if (!window.matchMedia('(min-width: 900px)').matches) {
                this.setSidebarOpen(false);
            }
        });

        const toggleBtn = document.getElementById('sidebarToggleBtn');
        if (toggleBtn) {
            toggleBtn.addEventListener('click', () => {
                this.setSidebarOpen(!this.isSidebarOpen);
            });
        }

        const mask = document.getElementById('sidebarMask');
        if (mask) {
            mask.addEventListener('click', () => this.setSidebarOpen(false));
        }

        const newBtn = document.getElementById('newConversationBtn');
        if (newBtn) {
            newBtn.addEventListener('click', () => this.openEditor());
        }

        const renameBtn = document.getElementById('renameConversationBtn');
        if (renameBtn) {
            renameBtn.addEventListener('click', () => {
                const current = ConversationManager.getCurrentConversation();
                if (current) {
                    this.openEditor(current);
                }
            });
        }

        // 手动刷新：重拉会话列表 + 当前会话消息（主动点击时滚到底部）
        const refreshBtn = document.getElementById('refreshBtn');
        if (refreshBtn) {
            refreshBtn.addEventListener('click', () => this.refreshAll(refreshBtn));
        }

        // 点击空白处关闭条目菜单
        document.addEventListener('click', (e) => {
            if (this.activeMenu && !this.activeMenu.contains(e.target)) {
                this.closeMenu();
            }
        });

        // Esc 关闭弹层
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.closeEditor();
                this.closeMenu();
            }
        });
    },

    // ===== 手动刷新 =====
    async refreshAll(btn) {
        if (this.isRefreshing) return;
        this.isRefreshing = true;
        if (btn) btn.classList.add('is-spinning');

        try {
            if (window.ConversationManager) {
                await ConversationManager.loadConversations({ silent: true });
            }
            if (window.MessageHandler) {
                // 主动刷新：滚到底部是用户预期
                await MessageHandler.loadMessages(true);
            }
        } catch (error) {
            console.error('刷新失败:', error);
        } finally {
            // 转一下给个反馈，别一闪而过
            setTimeout(() => {
                if (btn) btn.classList.remove('is-spinning');
                this.isRefreshing = false;
            }, 600);
        }
    },

    // ===== 侧栏开关 =====
    setSidebarOpen(open) {
        this.isSidebarOpen = open;
        const shell = document.querySelector('.app-shell');
        const mask = document.getElementById('sidebarMask');
        const sidebar = document.getElementById('conversationSidebar');

        if (shell) shell.classList.toggle('sidebar-open', open);
        if (sidebar) sidebar.classList.toggle('open', open);
        if (mask) mask.classList.toggle('visible', open);
    },

    // ===== 列表渲染 =====
    renderList() {
        const container = document.getElementById('conversationList');
        if (!container) return;

        const list = ConversationManager.conversations || [];
        const currentId = Number(ConversationManager.getCurrentConversationId());

        container.innerHTML = '';

        if (list.length === 0) {
            container.innerHTML = '<div class="sidebar-empty">还没有会话</div>';
            return;
        }

        list.forEach(item => {
            container.appendChild(this.createItem(item, Number(item.id) === currentId));
        });
    },

    createItem(conversation, isActive) {
        const item = document.createElement('div');
        item.className = `conversation-item${isActive ? ' active' : ''}`;
        item.dataset.conversationId = conversation.id;

        const count = Number(conversation.message_count || 0);
        const preview = this.buildPreview(conversation);

        item.innerHTML = `
            <div class="conversation-item-main">
                <div class="conversation-name">${this.escape(conversation.name)}</div>
                <div class="conversation-preview">${this.escape(preview)}</div>
            </div>
            <div class="conversation-item-side">
                <div class="conversation-time">${this.formatTime(conversation.last_message_at)}</div>
                <button class="conversation-more" title="更多操作" aria-label="更多操作">
                    <svg viewBox="0 0 24 24" width="16" height="16">
                        <path fill="currentColor" d="M12,8a2,2 0 1,0 0,-4a2,2 0 0,0 0,4m0,2a2,2 0 1,0 0,4a2,2 0 0,0 0,-4m0,6a2,2 0 1,0 0,4a2,2 0 0,0 0,-4z"/>
                    </svg>
                </button>
                <div class="conversation-count">${count > 0 ? count : ''}</div>
            </div>
        `;

        // 点击切换
        item.addEventListener('click', (e) => {
            if (e.target.closest('.conversation-more')) return;
            ConversationManager.switchConversation(conversation.id);
        });

        // 右键 = 更多操作（桌面端）
        item.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.openMenu(e.clientX, e.clientY, conversation);
        });

        // 更多按钮
        const moreBtn = item.querySelector('.conversation-more');
        if (moreBtn) {
            moreBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const rect = moreBtn.getBoundingClientRect();
                this.openMenu(rect.left, rect.bottom + 4, conversation);
            });
        }

        return item;
    },

    buildPreview(conversation) {
        const remark = (conversation.remark || '').trim();
        const preview = (conversation.last_message_preview || '').trim();

        if (remark) {
            return preview ? `${remark} · ${preview}` : remark;
        }
        return preview || '暂无消息';
    },

    // ===== 头部标题 =====
    updateHeader(conversation) {
        const titleEl = document.getElementById('currentConversationTitle');
        if (!titleEl) return;

        const target = conversation || ConversationManager.getCurrentConversation();
        if (!target) {
            titleEl.innerHTML = '<span class="chat-title-name">文件传输</span>';
            return;
        }

        const remark = (target.remark || '').trim();
        const nameHtml = `<span class="chat-title-name">${this.escape(target.name)}</span>`;
        titleEl.innerHTML = remark
            ? `${nameHtml}<span class="chat-title-remark">${this.escape(remark)}</span>`
            : nameHtml;
        titleEl.title = remark ? `${target.name} · ${remark}` : target.name;
    },

    // ===== 条目操作菜单 =====
    openMenu(x, y, conversation) {
        this.closeMenu();

        const menu = document.createElement('div');
        menu.className = 'conversation-menu';
        menu.innerHTML = `
            <div class="conversation-menu-item" data-action="edit">重命名 / 备注</div>
            ${Number(conversation.id) === ConversationManager.DEFAULT_CONVERSATION_ID
                ? ''
                : '<div class="conversation-menu-item danger" data-action="delete">删除会话</div>'}
        `;

        menu.style.left = `${Math.min(x, window.innerWidth - 160)}px`;
        menu.style.top = `${Math.min(y, window.innerHeight - 120)}px`;

        menu.addEventListener('click', (e) => {
            const action = e.target.closest('.conversation-menu-item')?.dataset.action;
            if (action === 'edit') {
                this.openEditor(conversation);
            } else if (action === 'delete') {
                ConversationManager.deleteConversation(conversation.id);
            }
            this.closeMenu();
        });

        document.body.appendChild(menu);
        this.activeMenu = menu;
    },

    closeMenu() {
        if (this.activeMenu) {
            this.activeMenu.remove();
            this.activeMenu = null;
        }
    },

    // ===== 新建 / 重命名弹层 =====
    openEditor(conversation = null) {
        this.closeEditor();

        const isEdit = !!conversation;
        const mask = document.createElement('div');
        mask.className = 'conv-dialog-mask';
        mask.id = 'convDialogMask';

        mask.innerHTML = `
            <div class="conv-dialog" role="dialog" aria-modal="true">
                <div class="conv-dialog-title">${isEdit ? '编辑会话' : '新建会话'}</div>

                <label class="conv-dialog-label">名称</label>
                <input
                    type="text"
                    class="conv-dialog-input"
                    id="convDialogName"
                    maxlength="50"
                    placeholder="例如：工作文件"
                    value="${isEdit ? this.escapeAttr(conversation.name) : ''}"
                >

                <label class="conv-dialog-label">备注（可选）</label>
                <input
                    type="text"
                    class="conv-dialog-input"
                    id="convDialogRemark"
                    maxlength="200"
                    placeholder="例如：合同 / 发票"
                    value="${isEdit ? this.escapeAttr(conversation.remark || '') : ''}"
                >

                <div class="conv-dialog-actions">
                    <button type="button" class="conv-dialog-btn" id="convDialogCancel">取消</button>
                    <button type="button" class="conv-dialog-btn primary" id="convDialogConfirm">
                        ${isEdit ? '保存' : '创建'}
                    </button>
                </div>
            </div>
        `;

        document.body.appendChild(mask);

        const nameInput = document.getElementById('convDialogName');
        const remarkInput = document.getElementById('convDialogRemark');

        setTimeout(() => nameInput && nameInput.focus(), 50);

        const submit = async () => {
            const name = nameInput.value.trim();
            const remark = remarkInput.value.trim();

            if (!name) {
                nameInput.focus();
                UI.showError('请输入会话名称');
                return;
            }

            const confirmBtn = document.getElementById('convDialogConfirm');
            if (confirmBtn) confirmBtn.disabled = true;

            if (isEdit) {
                const ok = await ConversationManager.updateConversation(conversation.id, { name, remark });
                if (ok) UI.showSuccess('会话已更新');
                this.closeEditor();
            } else {
                const created = await ConversationManager.createConversation(name, remark);
                this.closeEditor();
                if (created) this.setSidebarOpen(false);
            }
        };

        document.getElementById('convDialogCancel').addEventListener('click', () => this.closeEditor());
        document.getElementById('convDialogConfirm').addEventListener('click', submit);
        mask.addEventListener('click', (e) => {
            if (e.target === mask) this.closeEditor();
        });

        [nameInput, remarkInput].forEach(input => {
            if (!input) return;
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    submit();
                }
            });
        });
    },

    closeEditor() {
        const mask = document.getElementById('convDialogMask');
        if (mask) mask.remove();
    },

    // ===== 工具方法 =====
    formatTime(timestamp) {
        if (!timestamp) return '';

        // 与消息时间保持一致：数据库里存的就是东八区本地时间，直接按本地解析
        const normalized = /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(timestamp)
            ? timestamp.replace(' ', 'T')
            : timestamp;

        const date = new Date(normalized);
        if (isNaN(date.getTime())) return '';

        const now = new Date();
        const diff = now - date;

        if (diff < 60 * 1000) return '刚刚';
        if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;

        const isToday = date.toDateString() === now.toDateString();
        if (isToday) {
            return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
        }

        const yesterday = new Date(now);
        yesterday.setDate(now.getDate() - 1);
        if (date.toDateString() === yesterday.toDateString()) return '昨天';

        return `${date.getMonth() + 1}-${date.getDate()}`;
    },

    escape(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML;
    },

    escapeAttr(text) {
        return this.escape(text).replace(/"/g, '&quot;');
    }
};

window.ConversationUI = ConversationUI;
