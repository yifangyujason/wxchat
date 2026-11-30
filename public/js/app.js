// 应用主入口文件

class WeChatApp {
    constructor() {
        this.isInitialized = false;
        this.deviceId = null;
    }
    
    // 初始化应用
    async init() {
        try {
            // 初始化鉴权模块
            Auth.init();

            // 检查认证状态
            const isAuthenticated = await Auth.checkAuthentication();
            if (!isAuthenticated) {
                // 未认证，跳转到登录页面
                window.location.href = '/login.html';
                return;
            }

            // iOS Safari 视口修复
            this.initIOSViewportFix();

            // 检查浏览器兼容性
            this.checkBrowserCompatibility();

            // 初始化设备ID
            this.deviceId = Utils.getDeviceId();

            // 请求通知权限 - 已禁用，避免移动端弹窗遮挡输入框
            // await Utils.requestNotificationPermission();

            // 初始化各个模块
            UI.init();
            FileUpload.init();

            // 初始化会话管理（必须在 MessageHandler 之前，消息加载依赖当前会话ID）
            if (typeof ConversationManager !== 'undefined') {
                ConversationManager.init();
                await ConversationManager.loadConversations({ silent: true });
                window.ConversationManager = ConversationManager;
            }

            if (typeof ConversationUI !== 'undefined') {
                ConversationUI.init();
                window.ConversationUI = ConversationUI;
            }

            // 初始化功能组件 - 确保在UI初始化之后
            if (typeof FunctionMenu !== 'undefined') {
                FunctionMenu.init();
                // 将组件暴露到全局
                window.FunctionMenu = FunctionMenu;
            }

            if (typeof FunctionButton !== 'undefined') {
                FunctionButton.init();
                // 将组件暴露到全局，供UI模块使用
                window.FunctionButton = FunctionButton;
            }

            // 初始化PWA功能
            if (typeof PWA !== 'undefined') {
                PWA.init();
            }

            // 初始化右键菜单
            if (typeof ContextMenu !== 'undefined') {
                ContextMenu.init();
                window.ContextMenu = ContextMenu;
                console.log('✅ 右键菜单功能已启用');
            }

            // 初始化搜索模块
            if (typeof SearchUI !== 'undefined') {
                SearchUI.init();
                window.SearchUI = SearchUI;
            }

            if (typeof SearchHandler !== 'undefined') {
                SearchHandler.init();
                window.SearchHandler = SearchHandler;
            }

            // 设置初始连接状态
            UI.setConnectionStatus(navigator.onLine ? 'connected' : 'disconnected');

            MessageHandler.init();

            // 绑定功能菜单事件
            this.bindFunctionMenuEvents();

            // 标记为已初始化
            this.isInitialized = true;

            // 显示欢迎消息
            this.showWelcomeMessage();

        } catch (error) {
            this.showInitError(error);
        }
    }

    // 移动端视口修复（键盘弹出/收起时页面高度要跟着走）
    initIOSViewportFix() {
        const setVH = () => {
            const vv = window.visualViewport;
            // 优先用 visualViewport：键盘弹出/收起时它能拿到真实可视高度，
            // 而 window.innerHeight 在 iOS 上键盘收起后经常停在旧值
            const height = (vv && vv.height) ? vv.height : window.innerHeight;
            const root = document.documentElement;
            root.style.setProperty('--vh', `${height * 0.01}px`);

            // iOS 聚焦输入框时会把可视区往上挪（offsetTop > 0），
            // 于是整页停在半腰、输入框被顶到上面去，还会拖出一条滚动条。
            // 文档真的被滚了就先滚回原点（顺手收掉滚动条）；
            // 滚不动时读剩下的偏移，用 --vv-top 做 transform 位移兜底
            let top = (vv && vv.offsetTop) ? vv.offsetTop : 0;
            if (top > 1) {
                const scrolled = window.scrollY || document.documentElement.scrollTop || 0;
                if (scrolled > 0) {
                    // html 上有 scroll-behavior: smooth，直接 scrollTo 会「慢慢滚回去」，
                    // 肉眼看就是输入框从顶部缓缓滑下来。这里临时切成 auto 瞬移
                    const de = document.documentElement;
                    const prevBehavior = de.style.scrollBehavior;
                    de.style.scrollBehavior = 'auto';
                    window.scrollTo(0, 0);
                    de.style.scrollBehavior = prevBehavior;
                    top = (vv && vv.offsetTop) ? vv.offsetTop : 0;
                }
            }
            // 补偿量最多等于被键盘吃掉的高度，防止偏移算爆了把输入框顶到屏幕外
            const maxTop = Math.max(0, (window.innerHeight || 0) - height);
            if (top > maxTop) top = maxTop;
            root.style.setProperty('--vv-top', `${top}px`);
        };

        setVH();

        // 用 rAF 节流而不是 debounce：
        // debounce 会一直等键盘动画结束才执行，导致输入框「过一会儿才下来」
        let rafId = 0;
        const scheduleVH = () => {
            if (rafId) return;
            rafId = requestAnimationFrame(() => {
                rafId = 0;
                setVH();
            });
        };

        window.addEventListener('resize', scheduleVH);
        window.addEventListener('orientationchange', () => {
            scheduleVH();
            setTimeout(setVH, 350);
        });

        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', scheduleVH);
            window.visualViewport.addEventListener('scroll', scheduleVH);
        }

        // iOS 在键盘动画期间并不可靠地派发 resize，只在首尾给一两个事件，
        // 所以聚焦/失焦后开一段 rAF 轮询，逐帧把高度跟住
        let pollId = 0;
        const stopPoll = () => {
            if (pollId) {
                cancelAnimationFrame(pollId);
                pollId = 0;
            }
        };
        const pollViewport = (duration = 900) => {
            stopPoll();
            const deadline = performance.now() + duration;
            const tick = () => {
                setVH();
                if (performance.now() < deadline) {
                    pollId = requestAnimationFrame(tick);
                } else {
                    pollId = 0;
                }
            };
            pollId = requestAnimationFrame(tick);
        };

        const resync = (stickBottom, duration) => {
            scheduleVH();
            pollViewport(duration);
            if (stickBottom && window.UI && typeof UI.scrollToBottom === 'function') {
                setTimeout(() => UI.scrollToBottom(), 360);
            }
        };
        document.addEventListener('focusin', (e) => {
            if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) {
                // 聚焦前本来就在底部，缩高后要继续贴底
                const wasAtBottom = window.UI && typeof UI.isAtBottom === 'function'
                    ? UI.isAtBottom()
                    : false;
                resync(wasAtBottom, 1000);
            }
        });
        document.addEventListener('focusout', () => resync(false, 600));
    }

    // 检查浏览器兼容性
    checkBrowserCompatibility() {
        const requiredFeatures = [
            'fetch',
            'localStorage',
            'FormData',
            'FileReader'
        ];

        const missingFeatures = requiredFeatures.filter(feature => {
            return !(feature in window);
        });

        if (missingFeatures.length > 0) {
            throw new Error(`浏览器不支持以下功能: ${missingFeatures.join(', ')}`);
        }

        // 检查ES6支持
        try {
            eval('const test = () => {};');
        } catch (e) {
            throw new Error('浏览器不支持ES6语法，请使用现代浏览器');
        }

        // 浏览器兼容性检查通过
    }

    // 显示欢迎消息 - 已禁用，避免移动端弹窗遮挡输入框
    showWelcomeMessage() {
        const isFirstTime = !localStorage.getItem('hasVisited');

        if (isFirstTime) {
            localStorage.setItem('hasVisited', 'true');

            // 欢迎通知已禁用，避免遮挡输入框
            // setTimeout(() => {
            //     Utils.showNotification('欢迎使用微信文件传输助手！', 'info');
            // }, 1000);
        }
    }

    // 绑定功能菜单事件
    bindFunctionMenuEvents() {
        // 监听功能菜单项点击事件
        document.addEventListener('functionMenu:itemClick', (e) => {
            const { action, itemId } = e.detail;
            this.handleFunctionMenuAction(action, itemId);
        });

        // 监听清空聊天事件
        document.addEventListener('functionMenu:clearChat', async () => {
            try {
                await MessageHandler.clearAllMessages();
                UI.showSuccess('聊天记录已清空');
            } catch (error) {
                UI.showError('清空聊天记录失败');
                console.error('清空聊天记录失败:', error);
            }
        });
    }

    // 处理功能菜单动作
    handleFunctionMenuAction(action, itemId) {
        // 这里可以根据需要添加更多的功能处理逻辑
        switch (action) {
            case 'quickReply':
                // 快速回复功能已在 FunctionMenu 组件中处理
                break;
            case 'emoji':
                // 表情功能已在 FunctionMenu 组件中处理
                break;
            case 'markdown':
                // Markdown 功能已在 FunctionMenu 组件中处理
                break;
            case 'codeSnippet':
                // 代码片段功能已在 FunctionMenu 组件中处理
                break;
            case 'settings':
                // 可以在这里添加更复杂的设置功能
                this.showSettings();
                break;
            default:
                break;
        }
    }

    // 显示设置界面（占位符）
    showSettings() {
        // 这里可以实现设置界面
        alert('设置功能将在后续版本中实现');
    }

    // 显示初始化错误
    showInitError(error) {
        const errorMessage = `
            <div style="text-align: center; padding: 2rem; color: #ff4757;">
                <h2>😵 应用启动失败</h2>
                <p>${error.message}</p>
                <button onclick="location.reload()" style="
                    background: #07c160; 
                    color: white; 
                    border: none; 
                    padding: 10px 20px; 
                    border-radius: 5px; 
                    cursor: pointer;
                    margin-top: 1rem;
                ">
                    🔄 重新加载
                </button>
            </div>
        `;
        
        document.body.innerHTML = errorMessage;
    }

    // 获取应用状态
    getStatus() {
        return {
            initialized: this.isInitialized,
            deviceId: this.deviceId,
            online: navigator.onLine,
            timestamp: new Date().toISOString()
        };
    }

    // 重启应用
    restart() {
        console.log('🔄 重启应用...');
        location.reload();
    }



    // 清理应用数据
    clearData() {
        if (confirm('确定要清除所有本地数据吗？这将删除设备ID等信息。')) {
            localStorage.clear();
            console.log('🗑️ 本地数据已清除');
            this.restart();
        }
    }
}

// 创建应用实例
const app = new WeChatApp();

// DOM加载完成后初始化应用
document.addEventListener('DOMContentLoaded', () => {
    app.init();
});

// 全局错误处理 - 通知已禁用，避免移动端弹窗遮挡输入框
window.addEventListener('error', (event) => {
    console.error('全局错误:', event.error);
    // Utils.showNotification('应用发生错误，请刷新页面重试', 'error');
});

// 未处理的Promise错误 - 通知已禁用，避免移动端弹窗遮挡输入框
window.addEventListener('unhandledrejection', (event) => {
    console.error('未处理的Promise错误:', event.reason);
    // Utils.showNotification('网络请求失败，请检查网络连接', 'error');
});

// 页面卸载时清理资源
window.addEventListener('beforeunload', () => {
    // 清理图片blob URL缓存，避免内存泄漏
    if (typeof API !== 'undefined' && API.clearImageBlobCache) {
        API.clearImageBlobCache();
    }
});

// 导出到全局作用域（用于调试）
window.WeChatApp = app;
window.CONFIG = CONFIG;
window.Utils = Utils;
window.API = API;
window.UI = UI;
window.FileUpload = FileUpload;
window.MessageHandler = MessageHandler;
if (typeof PWA !== 'undefined') {
    window.PWA = PWA;
}
// AI模块已移除（2026-11）

// 搜索模块全局导出
if (typeof SearchAPI !== 'undefined') {
    window.SearchAPI = SearchAPI;
}
if (typeof SearchUI !== 'undefined') {
    window.SearchUI = SearchUI;
}
if (typeof SearchHandler !== 'undefined') {
    window.SearchHandler = SearchHandler;
}

// 开发模式下的调试信息
if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    console.log('🔧 开发模式已启用');
    console.log('可用的全局对象:', {
        WeChatApp: app,
        CONFIG,
        Utils,
        API,
        UI,
        FileUpload,
        MessageHandler,
        PWA: typeof PWA !== 'undefined' ? PWA : undefined,
        SearchAPI: typeof SearchAPI !== 'undefined' ? SearchAPI : undefined,
        SearchUI: typeof SearchUI !== 'undefined' ? SearchUI : undefined,
        SearchHandler: typeof SearchHandler !== 'undefined' ? SearchHandler : undefined
    });
}
