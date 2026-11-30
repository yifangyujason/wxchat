// 右键菜单管理器
const ContextMenu = {
    // 当前菜单元素
    menuElement: null,
    deleteConfirmModal: null,
    currentMessageId: null,
    currentMessageContent: null,
    currentMessageType: null,
    
    // 长按相关
    longPressTimer: null,
    longPressDelay: 500, // 长按延迟时间（毫秒）
    touchStartX: 0,
    touchStartY: 0,
    
    // 初始化
    init() {
        console.log('ContextMenu: 初始化右键菜单');
        this.createMenuElement();
        this.createDeleteConfirmModal();
        this.bindEvents();
        console.log('ContextMenu: 初始化完成');
    },
    
    // 创建菜单DOM元素
    createMenuElement() {
        // 先移除可能存在的旧菜单
        const oldMenu = document.getElementById('contextMenu');
        if (oldMenu) {
            oldMenu.remove();
        }
        
        const menu = document.createElement('div');
        menu.id = 'contextMenu';
        menu.className = 'context-menu';
        menu.innerHTML = `
            <div class="context-menu-item" data-action="copy">
                <span class="menu-icon">📋</span>
                <span>复制文字</span>
            </div>
            <div class="context-menu-divider"></div>
            <div class="context-menu-item" data-action="select">
                <span class="menu-icon">✂️</span>
                <span>选取文字</span>
            </div>
            <div class="context-menu-divider"></div>
            <div class="context-menu-item danger" data-action="delete">
                <span class="menu-icon">🗑️</span>
                <span>删除消息</span>
            </div>
        `;
        
        document.body.appendChild(menu);
        this.menuElement = menu;
        console.log('ContextMenu: 菜单元素已创建');
    },
    
    // 创建删除确认对话框
    createDeleteConfirmModal() {
        // 先移除可能存在的旧对话框
        const oldModal = document.getElementById('deleteConfirmModal');
        if (oldModal) {
            oldModal.remove();
        }
        
        const modal = document.createElement('div');
        modal.id = 'deleteConfirmModal';
        modal.className = 'delete-confirm-modal';
        modal.innerHTML = `
            <div class="delete-confirm-content">
                <div class="delete-confirm-title">
                    <span class="icon">⚠️</span>
                    <span>确认删除</span>
                </div>
                <div class="delete-confirm-message">
                    确定要删除这条消息吗？删除后将无法恢复。
                </div>
                <div class="delete-confirm-actions">
                    <button class="delete-confirm-btn cancel" id="deleteCancelBtn">取消</button>
                    <button class="delete-confirm-btn confirm" id="deleteConfirmBtn">删除</button>
                </div>
            </div>
        `;
        
        document.body.appendChild(modal);
        this.deleteConfirmModal = modal;
        console.log('ContextMenu: 删除确认对话框已创建');
    },
    
    // 绑定事件
    bindEvents() {
        // PC端：右键点击事件 - 使用事件委托
        document.addEventListener('contextmenu', (e) => {
            const messageElement = e.target.closest('.message');
            if (messageElement && messageElement.dataset.messageId) {
                e.preventDefault();
                e.stopPropagation();
                console.log('ContextMenu: 检测到右键点击消息', messageElement.dataset.messageId);
                this.showMenu(e.clientX, e.clientY, messageElement);
            }
        }, { capture: true });
        
        // 移动端：单击触发菜单
        document.addEventListener('touchend', (e) => {
            const messageElement = e.target.closest('.message');
            if (messageElement && messageElement.dataset.messageId) {
                // 避免与长按冲突：如果长按触发了，不执行单击
                if (this.longPressTimer) {
                    clearTimeout(this.longPressTimer);
                    this.longPressTimer = null;

                    // 长按逻辑已处理，此处不再触发
                    return;
                }

                // 单击触发菜单
                const touch = e.changedTouches[0];
                const x = touch.clientX;
                const y = touch.clientY;

                // 震动反馈（可选）
                if (navigator.vibrate) {
                    navigator.vibrate(20);
                }

                this.showMenu(x, y, messageElement);
            }
        }, { passive: true });
        
        // 点击菜单项
        this.menuElement.addEventListener('click', (e) => {
            const item = e.target.closest('.context-menu-item');
            if (item) {
                const action = item.dataset.action;
                console.log('ContextMenu: 菜单项被点击', action);
                this.handleAction(action);
                this.hideMenu();
            }
        });
        
        // 点击其他地方关闭菜单
        document.addEventListener('click', (e) => {
            if (this.menuElement && !this.menuElement.contains(e.target)) {
                this.hideMenu();
            }
        });
        
        // 移动端：触摸其他地方关闭菜单
        document.addEventListener('touchstart', (e) => {
            if (this.menuElement && !this.menuElement.contains(e.target)) {
                this.hideMenu();
            }
        }, { passive: true });
        
        // ESC键关闭菜单
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                this.hideMenu();
                this.hideDeleteConfirm();
            }
        });
        
        // 绑定删除确认对话框事件
        this.bindDeleteConfirmEvents();
    },
    
    // 绑定删除确认对话框事件
    bindDeleteConfirmEvents() {
        const cancelBtn = document.getElementById('deleteCancelBtn');
        const confirmBtn = document.getElementById('deleteConfirmBtn');
        const modal = document.getElementById('deleteConfirmModal');
        
        if (cancelBtn) {
            cancelBtn.addEventListener('click', () => {
                this.hideDeleteConfirm();
            });
        }
        
        if (confirmBtn) {
            confirmBtn.addEventListener('click', async () => {
                await this.executeDelete();
            });
        }
        
        // 点击遮罩关闭
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    this.hideDeleteConfirm();
                }
            });
        }
    },
    
    // 显示菜单
    showMenu(x, y, messageElement) {
        console.log('ContextMenu: 显示菜单', { x, y, messageId: messageElement.dataset.messageId });
        
        // 获取消息信息
        this.currentMessageId = messageElement.dataset.messageId;
        this.currentMessageType = messageElement.classList.contains('own') ? 'own' : 'other';
        
        // 获取消息内容 - 多种方式尝试
        this.currentMessageContent = this.extractMessageContent(messageElement);
        
        console.log('ContextMenu: 提取的消息内容', this.currentMessageContent);
        
        // 显示菜单
        this.menuElement.style.left = `${x}px`;
        this.menuElement.style.top = `${y}px`;
        this.menuElement.classList.add('show');
        
        // 调整位置，避免超出屏幕
        requestAnimationFrame(() => {
            const rect = this.menuElement.getBoundingClientRect();
            const viewportWidth = window.innerWidth;
            const viewportHeight = window.innerHeight;
            
            let newX = x;
            let newY = y;
            
            if (rect.right > viewportWidth) {
                newX = viewportWidth - rect.width - 10;
            }
            
            if (rect.bottom > viewportHeight) {
                newY = viewportHeight - rect.height - 10;
            }
            
            // 确保不超出左边和顶部
            if (newX < 10) newX = 10;
            if (newY < 10) newY = 10;
            
            this.menuElement.style.left = `${newX}px`;
            this.menuElement.style.top = `${newY}px`;
        });
    },
    
    // 提取消息内容
    extractMessageContent(messageElement) {
        // 尝试多种方式提取内容
        
        // 1. 文本消息
        const textMessage = messageElement.querySelector('.text-message');
        if (textMessage) {
            return textMessage.textContent.trim();
        }
        
        // 2. 文件消息的文件名
        const fileName = messageElement.querySelector('.file-name');
        if (fileName) {
            return fileName.textContent.trim();
        }
        
        // 3. AI消息
        const aiMessage = messageElement.querySelector('.ai-response-message .text-message');
        if (aiMessage) {
            return aiMessage.textContent.trim();
        }
        
        // 4. 图片消息的alt文本
        const imgAlt = messageElement.querySelector('img');
        if (imgAlt && imgAlt.alt) {
            return imgAlt.alt;
        }
        
        // 5. 消息内容容器
        const messageContent = messageElement.querySelector('.message-content');
        if (messageContent) {
            return messageContent.textContent.trim();
        }
        
        return '无内容';
    },
    
    // 隐藏菜单
    hideMenu() {
        if (this.menuElement) {
            this.menuElement.classList.remove('show');
        }
    },
    
    // 处理菜单动作
    async handleAction(action) {
        console.log('ContextMenu: 处理动作', action);
        switch (action) {
            case 'select':
                this.handleSelect();
                break;
            case 'copy':
                await this.handleCopy();
                break;
            case 'delete':
                this.showDeleteConfirm();
                break;
        }
    },
    
    // 处理选取文字
    handleSelect() {
        if (!this.currentMessageId) {
            console.log('ContextMenu: 没有当前消息ID，无法选取文字');
            return;
        }

        const messageElement = document.querySelector(`[data-message-id="${this.currentMessageId}"]`);
        if (!messageElement) {
            console.log('ContextMenu: 找不到消息元素');
            return;
        }

        console.log('ContextMenu: 开始选取文字');

        // 获取可选择的文本内容
        const selectableElement = this.getSelectableElement(messageElement);
        if (!selectableElement) {
            if (window.UI && typeof UI.showError === 'function') {
                UI.showError('没有可选择的文字内容');
            }
            return;
        }

        // 选择所有文本
        this.selectAllText(selectableElement);

        // 移动端显示不同的提示
        const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        if (window.UI && typeof UI.showSuccess === 'function') {
            if (isMobile) {
                UI.showSuccess('文字已全选，可拖动调整选择范围');
            } else {
                UI.showSuccess('文字已全选，可拖动调整选择范围');
            }
        }

        // 高亮显示消息
        messageElement.classList.add('highlight-select');

        // 移动端保持更长时间的高亮
        const highlightDuration = isMobile ? 5000 : 3000;
        setTimeout(() => {
            messageElement.classList.remove('highlight-select');
        }, highlightDuration);
    },

    // 获取可选择的消息元素
    getSelectableElement(messageElement) {
        // 尝试多种方式找到可选择的文本元素

        // 1. 文本消息
        const textMessage = messageElement.querySelector('.text-message');
        if (textMessage) {
            return textMessage;
        }

        // 2. 文件消息的文件名
        const fileName = messageElement.querySelector('.file-name');
        if (fileName) {
            return fileName;
        }

        // 3. AI消息
        const aiMessage = messageElement.querySelector('.ai-response-message .text-message');
        if (aiMessage) {
            return aiMessage;
        }

        // 4. 消息内容容器
        const messageContent = messageElement.querySelector('.message-content');
        if (messageContent) {
            return messageContent;
        }

        // 5. 整个消息元素的文本内容
        return messageElement;
    },

    // 选择全部文本（作为起点，用户可以调整）
    selectAllText(element) {
        // 启用文本选择
        element.style.userSelect = 'text';
        element.style.webkitUserSelect = 'text';
        element.style.MozUserSelect = 'text';
        element.style.msUserSelect = 'text';

        // 添加可选择的CSS类
        element.classList.add('text-selectable');

        // 选择所有文本作为起点
        const range = document.createRange();
        range.selectNodeContents(element);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);

        // 移动端添加特殊样式
        const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        if (isMobile) {
            element.classList.add('text-selectable-mobile');
        }
    },

    // 处理复制
    async handleCopy() {
        if (!this.currentMessageContent || this.currentMessageContent === '无内容') {
            if (window.UI && typeof UI.showError === 'function') {
                UI.showError('没有可复制的内容');
            }
            return;
        }
        
        try {
            await navigator.clipboard.writeText(this.currentMessageContent);
            
            if (window.UI && typeof UI.showSuccess === 'function') {
                UI.showSuccess('已复制到剪贴板');
            }
            
            // 高亮显示复制的消息
            const messageElement = document.querySelector(`[data-message-id="${this.currentMessageId}"]`);
            if (messageElement) {
                messageElement.classList.add('highlight-copy');
                setTimeout(() => {
                    messageElement.classList.remove('highlight-copy');
                }, 600);
            }
        } catch (error) {
            console.error('复制失败:', error);
            
            // 降级方案：使用旧的复制方法
            try {
                const textArea = document.createElement('textarea');
                textArea.value = this.currentMessageContent;
                textArea.style.position = 'fixed';
                textArea.style.left = '-999999px';
                document.body.appendChild(textArea);
                textArea.select();
                document.execCommand('copy');
                document.body.removeChild(textArea);
                
                if (window.UI && typeof UI.showSuccess === 'function') {
                    UI.showSuccess('已复制到剪贴板');
                }
            } catch (fallbackError) {
                console.error('降级复制也失败:', fallbackError);
                if (window.UI && typeof UI.showError === 'function') {
                    UI.showError('复制失败，请重试');
                }
            }
        }
    },
    
    // 显示删除确认对话框
    showDeleteConfirm() {
        if (this.deleteConfirmModal) {
            this.deleteConfirmModal.classList.add('show');
        }
    },
    
    // 隐藏删除确认对话框
    hideDeleteConfirm() {
        if (this.deleteConfirmModal) {
            this.deleteConfirmModal.classList.remove('show');
        }
    },
    
    // 执行删除
    async executeDelete() {
        if (!this.currentMessageId) {
            return;
        }
        
        const confirmBtn = document.getElementById('deleteConfirmBtn');
        if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.textContent = '删除中...';
        }
        
        try {
            console.log('ContextMenu: 开始删除消息', this.currentMessageId);
            
            // 获取认证token
            let token = null;
            if (window.Auth && typeof Auth.getToken === 'function') {
                token = Auth.getToken();
            }
            
            if (!token) {
                // 尝试从localStorage获取
                token = localStorage.getItem('wxchat_auth_token');
            }
            
            console.log('ContextMenu: 使用token', token ? '已获取' : '未获取');
            
            // 构建请求头
            const headers = {
                'Content-Type': 'application/json'
            };
            
            // 添加认证头
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            
            // 调用API删除消息
            const response = await fetch(`/api/messages/${this.currentMessageId}`, {
                method: 'DELETE',
                headers: headers
            });
            
            if (!response.ok) {
                const errorText = await response.text();
                console.error('删除请求失败:', errorText);
                throw new Error('删除失败');
            }
            
            const result = await response.json();
            
            if (result.success) {
                console.log('ContextMenu: 删除成功');
                
                // 从UI中移除消息（添加删除动画）
                const messageElement = document.querySelector(`[data-message-id="${this.currentMessageId}"]`);
                if (messageElement) {
                    messageElement.classList.add('highlight-delete');
                    setTimeout(() => {
                        messageElement.remove();
                        
                        // 从消息缓存中移除
                        if (window.UI && UI.messageCache) {
                            UI.messageCache.delete(this.currentMessageId);
                        }
                        
                        // 检查是否需要显示空状态
                        const messageList = document.getElementById('messageList');
                        if (messageList) {
                            const remainingMessages = messageList.querySelectorAll('.message');
                            if (remainingMessages.length === 0 && window.UI && typeof UI.showEmpty === 'function') {
                                UI.showEmpty('还没有消息，开始聊天吧！');
                            }
                        }
                    }, 400);
                }
                
                if (window.UI && typeof UI.showSuccess === 'function') {
                    UI.showSuccess('消息已删除');
                }
                
                this.hideDeleteConfirm();
                
                // 清空当前消息信息
                this.currentMessageId = null;
                this.currentMessageContent = null;
            } else {
                throw new Error(result.error || '删除失败');
            }
            
        } catch (error) {
            console.error('删除消息失败:', error);
            if (window.UI && typeof UI.showError === 'function') {
                UI.showError(error.message || '删除失败，请重试');
            }
        } finally {
            if (confirmBtn) {
                confirmBtn.disabled = false;
                confirmBtn.textContent = '删除';
            }
        }
    }
};

// 导出到全局
window.ContextMenu = ContextMenu;