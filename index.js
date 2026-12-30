// ============================================================================
// 智绘姬·段落生图 & NAI 极简前端 (st-chatu8-paragraph-draw)
// 无侵入式 SillyTavern 第三方扩展：
//  1) 为 st-chatu8 提供「NAI 极简前端（仅保留 NAI绘图/角色/LLM/正则）」与「一键脱敏配置导入导出」
//  2) 为 st-chatu8 增加「划词选段生图」与「段落选择器生图」
// ============================================================================

import {
    chat,
    eventSource,
    event_types,
    getRequestHeaders,
    saveChatConditional,
    saveSettings,
    saveSettingsDebounced,
    updateMessageBlock,
} from '../../../../script.js';
import { extension_settings, getContext } from '../../../extensions.js';
import {
    DEFAULT_PROMPT_TEMPLATE,
    buildParagraphDirective,
    computeTextSimilarity,
    countImageTagsInMessage,
    extractExistingPureTags,
    extractImageTagsInfo,
    hasImageBlockInResponse,
    normalizeTagForMatch,
    parseMessageParagraphs,
    removeSingleImageTagFromMessage,
    resolveAnchorLine,
    rewriteLlmImageResponse,
    stripImageTagsFromMessage,
    stripMarkupForCompare,
} from './core.js?v=1.4.23';
import {
    exportDesensitizedBundle,
    flushPendingImportedKeys,
    openChatu8LiteHub,
} from './lite-hub.js?v=1.4.23';

const EXTENSION_NAME = 'st-chatu8-paragraph-draw';
const PLUGIN_VERSION = '1.4.23';
const CHATU8_EXT_NAME = 'st-chatu8';
const EXTENSION_FOLDER = `scripts/extensions/third-party/${EXTENSION_NAME}`;
const REPO_HOMEPAGE_URL = 'https://github.com/miaomu216/st-chatu8-paragraph-draw';
const REPO_RAW_MANIFEST_URL = 'https://raw.githubusercontent.com/miaomu216/st-chatu8-paragraph-draw/main/manifest.json';

const CHATU8_EVENTS = {
    REGEX_TEST_MESSAGE: 'regex-st-chatu8-test-message',
    LLM_IMAGE_GEN_REQUEST: 'ch-llm-image-gen-request',
    LLM_IMAGE_GEN_RESPONSE: 'ch-llm-image-gen-response',
    CANCEL_LLM_BY_ID: 'st_chatu8_cancel_llm_request_by_id',
    CANCEL_LLM_TASK: 'st_chatu8_cancel_llm_task',
};

const DEFAULT_SETTINGS = {
    enabled: true,
    inlineReadSelectMode: true,
    autoCheckUpdate: true,
    floatingBallEnabled: true,
    floatingBallPos: null,
    wandMenuEnabled: true,
    hideComplexChatu8Tabs: true,
    selectionBarEnabled: true,
    messageButtonEnabled: true,
    inlineTagDeleteEnabled: true,
    injectChatu8Bubble: true,
    applyChatu8Regex: true,
    keepExistingImages: true,
    useFullContext: true,
    singleImageOnly: true,
    lockAnchor: true,
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    charVariantGroups: [],
    hiddenAutoVariantKeys: [],
};

let activeJob = null;
const activeChatu8LlmIds = new Set();
const activeChatu8LlmTimers = new Map();
let llmStopPillEl = null;
let isManualAbortingChatu8Llm = false;
let llmStopWatchdogTimer = null;
let llmTrackingStartAt = 0;
let llmSeenFabLoading = false;
let llmFabIdleSince = 0;
let activeInlineSession = null;
let selectionBarEl = null;
let lastSelectionState = null;
let isInteractingWithSelectionBar = false;
let selectionBarTouchResetTimer = null;
let lastTriggeredMesText = null;
let bubbleObserver = null;
let chatObserver = null;
let selectionDebounceTimer = null;

// 插件在线更新状态缓存
let isCheckingUpdate = false;
let isUpdatingPlugin = false;
let hasNotifiedUpdateThisSession = false;
const updateState = {
    checked: false,
    hasUpdate: false,
    hasGitRepo: true,
    isGlobal: false,
    branch: '',
    commitHash: '',
    remoteVersion: '',
};

// ============================================================================
// 设置读写与原版菜单净化
// ============================================================================

function getSettings() {
    if (!extension_settings[EXTENSION_NAME]) {
        extension_settings[EXTENSION_NAME] = { ...DEFAULT_SETTINGS };
    }
    const s = extension_settings[EXTENSION_NAME];
    for (const [key, val] of Object.entries(DEFAULT_SETTINGS)) {
        if (s[key] === undefined) {
            s[key] = val;
        }
    }
    return s;
}

function getChatu8Settings() {
    return extension_settings[CHATU8_EXT_NAME] || null;
}

async function saveAllSettings(immediate = false, { throwOnError = false } = {}) {
    if (immediate && typeof saveSettings === 'function') {
        if (!throwOnError) {
            try {
                await saveSettings();
                return true;
            } catch {
                // 回退防抖保存
            }
        } else {
            let confirmed = false;
            const onUpdated = () => {
                confirmed = true;
            };
            const canListen = Boolean(
                eventSource
                && event_types?.SETTINGS_UPDATED
                && typeof eventSource.on === 'function'
                && typeof eventSource.removeListener === 'function',
            );
            if (canListen) {
                eventSource.on(event_types.SETTINGS_UPDATED, onUpdated);
            }
            try {
                await saveSettings();
            } finally {
                if (canListen) {
                    eventSource.removeListener(event_types.SETTINGS_UPDATED, onUpdated);
                }
            }
            if (canListen && !confirmed) {
                throw new Error('酒馆设置未能成功写入服务器（可能是配置包过大、网络中断、响应被拦截或服务器报错，请检查浏览器控制台）');
            }
            return true;
        }
    }
    saveSettingsDebounced();
    return false;
}

const HIDDEN_NON_NAI_BACKEND_TABS = new Set([
    'sd',
    'comfyui',
    'comfyui_video',
    'runninghub',
    'runninghub_video',
    'video_assets',
    'video_asset_gen',
    'banana',
]);

function applyNavFilterClass() {
    const s = getSettings();
    const shouldHide = Boolean(s.hideComplexChatu8Tabs);
    document.body.classList.toggle('st-chatu8-lite-nav-filter', shouldHide);
    if (shouldHide) {
        const activeLink = document.querySelector('#ch-settings-modal .st-chatu8-nav .st-chatu8-nav-link.active');
        const activeTab = activeLink?.getAttribute('data-tab') || '';
        if (activeTab && HIDDEN_NON_NAI_BACKEND_TABS.has(activeTab)) {
            document.querySelector('#ch-settings-modal .st-chatu8-nav [data-tab="novelai"]')?.click();
        }
    }
}

let lastActiveLiteTab = 'quickstart';
let floatingBallEl = null;

function launchLiteHub(initialTab = null, triggerFileImport = false) {
    const targetTab = initialTab || lastActiveLiteTab || 'quickstart';
    lastActiveLiteTab = targetTab;
    openChatu8LiteHub({
        initialTab: targetTab,
        triggerFileImport,
        pluginVersion: PLUGIN_VERSION,
        getChatu8Settings,
        getParaSettings: getSettings,
        saveAllSettings,
        syncParaSettingsUI: syncSettingsUI,
        applyNavFilterClass,
        syncFloatingBall,
        onInlineTagDeleteToggle: () => injectInlineTagDeleteButtons(),
        onTabChange: (tab) => {
            if (tab) lastActiveLiteTab = tab;
        },
        getRequestHeaders,
        bindOverlayVisualViewport,
    });
}

/**
 * 可自由拖动的屏幕快捷悬浮球（单击打开/关闭 NAI 极简前端，拖动自动贴边记忆位置）
 */
function clampFloatingBallPosition(el) {
    if (!el) return;
    const s = getSettings();
    const vw = window.visualViewport?.width || window.innerWidth || 360;
    const vh = window.visualViewport?.height || window.innerHeight || 640;
    const size = el.offsetWidth || 44;
    const margin = 8;

    let x = vw - size - 12;
    let y = Math.round(vh * 0.68);
    if (s.floatingBallPos && typeof s.floatingBallPos.xRatio === 'number' && typeof s.floatingBallPos.yRatio === 'number') {
        x = Math.round(s.floatingBallPos.xRatio * (vw - size));
        y = Math.round(s.floatingBallPos.yRatio * (vh - size));
    }
    x = Math.max(margin, Math.min(vw - size - margin, x));
    y = Math.max(margin, Math.min(vh - size - margin, y));
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.right = 'auto';
    el.style.bottom = 'auto';
}

function syncFloatingBall() {
    const s = getSettings();
    const shouldShow = s.floatingBallEnabled !== false;
    if (!shouldShow) {
        if (floatingBallEl) {
            floatingBallEl.remove();
            floatingBallEl = null;
        }
        return;
    }
    if (floatingBallEl && document.body.contains(floatingBallEl)) {
        clampFloatingBallPosition(floatingBallEl);
        return;
    }

    const ball = document.createElement('button');
    ball.type = 'button';
    ball.id = 'st-chatu8-lite-fab';
    ball.className = 'st-chatu8-lite-fab';
    ball.title = '智绘姬·NAI 极简面板（可拖动位置，点击打开/收起）';
    ball.setAttribute('aria-label', '打开智绘姬 NAI 极简面板');
    ball.innerHTML = '<i class="fa-solid fa-palette"></i>';

    let dragging = false;
    let moved = false;
    let startClientX = 0;
    let startClientY = 0;
    let origLeft = 0;
    let origTop = 0;
    let activePointerId = null;

    ball.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        dragging = true;
        moved = false;
        activePointerId = e.pointerId;
        startClientX = e.clientX;
        startClientY = e.clientY;
        const rect = ball.getBoundingClientRect();
        origLeft = rect.left;
        origTop = rect.top;
        ball.classList.add('is-dragging');
        try {
            ball.setPointerCapture?.(e.pointerId);
        } catch {
            // ignore
        }
    });

    ball.addEventListener('pointermove', (e) => {
        if (!dragging || e.pointerId !== activePointerId) return;
        const dx = e.clientX - startClientX;
        const dy = e.clientY - startClientY;
        if (!moved && Math.hypot(dx, dy) >= 7) {
            moved = true;
        }
        if (!moved) return;

        const vw = window.visualViewport?.width || window.innerWidth || 360;
        const vh = window.visualViewport?.height || window.innerHeight || 640;
        const size = ball.offsetWidth || 44;
        const margin = 6;
        const nextX = Math.max(margin, Math.min(vw - size - margin, Math.round(origLeft + dx)));
        const nextY = Math.max(margin, Math.min(vh - size - margin, Math.round(origTop + dy)));
        ball.style.left = `${nextX}px`;
        ball.style.top = `${nextY}px`;
    });

    const finishPointer = (e) => {
        if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
        dragging = false;
        activePointerId = null;
        ball.classList.remove('is-dragging');
        try {
            ball.releasePointerCapture?.(e.pointerId);
        } catch {
            // ignore
        }

        if (moved) {
            const vw = window.visualViewport?.width || window.innerWidth || 360;
            const vh = window.visualViewport?.height || window.innerHeight || 640;
            const size = ball.offsetWidth || 44;
            const rect = ball.getBoundingClientRect();
            let finalX = rect.left;
            // 靠近屏幕左右边缘 24px 内自动贴边停靠
            if (finalX <= 24) finalX = 8;
            else if (vw - (finalX + size) <= 24) finalX = vw - size - 8;
            const finalY = Math.max(8, Math.min(vh - size - 8, rect.top));
            ball.style.left = `${Math.round(finalX)}px`;
            ball.style.top = `${Math.round(finalY)}px`;

            s.floatingBallPos = {
                xRatio: vw > size ? finalX / (vw - size) : 0.95,
                yRatio: vh > size ? finalY / (vh - size) : 0.68,
            };
            saveSettingsDebounced();
            return;
        }

        // 若正在进行智绘姬 LLM 生词，单击直接强制中断（就像正文生成时的方块停止键）
        if (activeChatu8LlmIds.size > 0) {
            abortChatu8LlmGeneration();
            return;
        }

        // 未发生拖拽 -> 单击切换打开/关闭极简面板
        const openOverlay = document.querySelector('.st-chatu8-lite-overlay');
        if (openOverlay) {
            openOverlay.querySelector('[data-role="lite-close"]')?.click();
        } else {
            launchLiteHub(null, false);
        }
    };

    ball.addEventListener('pointerup', finishPointer);
    ball.addEventListener('pointercancel', finishPointer);

    document.body.appendChild(ball);
    floatingBallEl = ball;
    clampFloatingBallPosition(ball);
    syncChatu8LlmStopUI();
}

// ============================================================================
// 智绘姬 LLM 生词「■ 强制中断」控制（同时联动悬浮球变方块 + 底部停止键）
// ============================================================================

function ensureLlmStopPill() {
    if (llmStopPillEl && document.body.contains(llmStopPillEl)) {
        return llmStopPillEl;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'st-chatu8-llm-stop-btn';
    btn.className = 'st-chatu8-llm-stop-btn';
    btn.title = '强制中断智绘姬当前 LLM 生词请求';
    btn.setAttribute('aria-label', '停止智绘姬 LLM 生成');
    btn.innerHTML = '<i class="fa-solid fa-stop"></i><span>停止生词</span>';
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        abortChatu8LlmGeneration();
    });
    document.body.appendChild(btn);
    llmStopPillEl = btn;
    return btn;
}

function positionLlmStopPill() {
    if (!llmStopPillEl) return;
    const sendForm = document.getElementById('send_form');
    if (sendForm) {
        const rect = sendForm.getBoundingClientRect();
        if (rect.height > 0 && rect.top > 40) {
            const bottomPx = Math.max(12, Math.round(window.innerHeight - rect.top + 8));
            llmStopPillEl.style.bottom = `${bottomPx}px`;
            return;
        }
    }
    llmStopPillEl.style.bottom = '76px';
}

function syncChatu8LlmStopUI() {
    const busy = activeChatu8LlmIds.size > 0;
    if (floatingBallEl && document.body.contains(floatingBallEl)) {
        floatingBallEl.classList.toggle('is-llm-stopping', busy);
        if (busy) {
            floatingBallEl.innerHTML = '<i class="fa-solid fa-stop"></i>';
            floatingBallEl.title = '点击强制中断智绘姬 LLM 生词（可拖动）';
            floatingBallEl.setAttribute('aria-label', '强制中断智绘姬 LLM 生词');
        } else {
            floatingBallEl.innerHTML = '<i class="fa-solid fa-palette"></i>';
            floatingBallEl.title = '智绘姬·NAI 极简面板（可拖动位置，点击打开/收起）';
            floatingBallEl.setAttribute('aria-label', '打开智绘姬 NAI 极简面板');
        }
    }

    if (busy) {
        const pill = ensureLlmStopPill();
        pill.classList.add('is-visible');
        positionLlmStopPill();
    } else if (llmStopPillEl) {
        llmStopPillEl.classList.remove('is-visible');
    }
}

function stopChatu8LlmWatchdog() {
    if (llmStopWatchdogTimer) {
        clearInterval(llmStopWatchdogTimer);
        llmStopWatchdogTimer = null;
    }
    llmTrackingStartAt = 0;
    llmSeenFabLoading = false;
    llmFabIdleSince = 0;
}

function checkChatu8LlmWatchdog() {
    if (activeChatu8LlmIds.size === 0) {
        stopChatu8LlmWatchdog();
        return;
    }
    const fab = document.getElementById('st-chatu8-fab');
    if (!fab) return;

    const isFabLoading =
        fab.dataset?.isLoading === 'true' ||
        fab.classList?.contains('st-chatu8-fab-loading');

    const now = Date.now();
    if (isFabLoading) {
        llmSeenFabLoading = true;
        llmFabIdleSince = 0;
        return;
    }

    if (!llmFabIdleSince) {
        llmFabIdleSince = now;
    }
    // 智绘姬原版悬浮球已结束加载（或发起 5 秒后仍未进入加载），自动释放红色 ■ 与「停止生词」按钮
    const idleMs = now - llmFabIdleSince;
    const elapsedMs = now - (llmTrackingStartAt || now);
    if ((llmSeenFabLoading && idleMs >= 900) || (!llmSeenFabLoading && elapsedMs >= 5000 && idleMs >= 1500)) {
        clearAllChatu8LlmTracking();
    }
}

function ensureChatu8LlmWatchdog() {
    if (llmStopWatchdogTimer) return;
    llmTrackingStartAt = Date.now();
    llmSeenFabLoading = false;
    llmFabIdleSince = 0;
    llmStopWatchdogTimer = setInterval(checkChatu8LlmWatchdog, 800);
}

function trackChatu8LlmStart(reqId) {
    if (!reqId) return;
    const wasEmpty = activeChatu8LlmIds.size === 0;
    activeChatu8LlmIds.add(reqId);
    if (activeChatu8LlmTimers.has(reqId)) {
        clearTimeout(activeChatu8LlmTimers.get(reqId));
    }
    // 10 分钟兜底自动释放，防止按钮永久卡在停止状态
    const timer = setTimeout(() => {
        trackChatu8LlmEnd(reqId);
    }, 620000);
    activeChatu8LlmTimers.set(reqId, timer);
    if (wasEmpty) {
        ensureChatu8LlmWatchdog();
    } else {
        llmTrackingStartAt = Date.now();
        llmFabIdleSince = 0;
    }
    syncChatu8LlmStopUI();
}

function trackChatu8LlmEnd(reqId) {
    if (!reqId) return;
    if (activeChatu8LlmTimers.has(reqId)) {
        clearTimeout(activeChatu8LlmTimers.get(reqId));
        activeChatu8LlmTimers.delete(reqId);
    }
    activeChatu8LlmIds.delete(reqId);
    if (activeChatu8LlmIds.size === 0) {
        stopChatu8LlmWatchdog();
    }
    syncChatu8LlmStopUI();
}

function clearAllChatu8LlmTracking() {
    for (const timer of activeChatu8LlmTimers.values()) {
        clearTimeout(timer);
    }
    activeChatu8LlmTimers.clear();
    activeChatu8LlmIds.clear();
    stopChatu8LlmWatchdog();
    syncChatu8LlmStopUI();
}

function abortChatu8LlmGeneration() {
    if (isManualAbortingChatu8Llm) return;
    isManualAbortingChatu8Llm = true;
    const ids = [...activeChatu8LlmIds];
    try {
        for (const id of ids) {
            if (id && !String(id).startsWith('__anon_')) {
                eventSource.emit(CHATU8_EVENTS.CANCEL_LLM_BY_ID, { id, reason: 'cancelled' });
            }
        }
        eventSource.emit(CHATU8_EVENTS.CANCEL_LLM_TASK, {});
        cleanupActiveJob('用户手动强制中断');
        clearAllChatu8LlmTracking();
        toastr.info('已强制中断智绘姬 LLM 生成', '智绘姬助手');
    } catch (err) {
        console.warn(`[${EXTENSION_NAME}] 中断智绘姬 LLM 请求异常:`, err);
        clearAllChatu8LlmTracking();
    } finally {
        setTimeout(() => {
            isManualAbortingChatu8Llm = false;
        }, 120);
    }
}

function initChatu8LlmAbortMonitor() {
    eventSource.on(CHATU8_EVENTS.LLM_IMAGE_GEN_REQUEST, (data) => {
        // 与智绘姬 executeTypedLLMRequest 一致：缺少 id 或 prompt 的请求会被原版直接 return，绝不启动追踪避免永久卡死
        if (!data?.id || !data?.prompt) return;
        trackChatu8LlmStart(data.id);
    });
    eventSource.on(CHATU8_EVENTS.LLM_IMAGE_GEN_RESPONSE, (data) => {
        if (data?.id) {
            trackChatu8LlmEnd(data.id);
        } else {
            clearAllChatu8LlmTracking();
        }
    });
    eventSource.on(CHATU8_EVENTS.CANCEL_LLM_BY_ID, (data) => {
        if (isManualAbortingChatu8Llm) return;
        if (data?.id) trackChatu8LlmEnd(data.id);
    });
    eventSource.on(CHATU8_EVENTS.CANCEL_LLM_TASK, () => {
        if (isManualAbortingChatu8Llm) return;
        clearAllChatu8LlmTracking();
    });
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && activeChatu8LlmIds.size > 0) {
            checkChatu8LlmWatchdog();
        }
    });
}

/**
 * 在聊天输入框左侧的魔法棒菜单 (#extensionsMenu) 中挂载极简面板快捷入口
 */
function syncWandMenuEntry() {
    const s = getSettings();
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;

    const existing = document.getElementById('st-chatu8-lite-wand-item');
    if (!s.wandMenuEnabled) {
        if (existing) existing.remove();
        return;
    }
    if (existing) return;

    const item = document.createElement('div');
    item.id = 'st-chatu8-lite-wand-item';
    item.className = 'list-group-item flex-container flexGap5 interactable';
    item.tabIndex = 0;
    item.title = '打开智绘姬·NAI 极简前端（一键导入配置 / 调参）';
    item.innerHTML = `
        <div class="fa-solid fa-palette extensionsMenuExtensionButton"></div>
        <span>智绘姬·NAI 极简面板</span>
    `;
    item.addEventListener('click', () => {
        menu.style.display = 'none';
        launchLiteHub('quickstart', false);
    });
    menu.prepend(item);
}

/**
 * 获取智绘姬当前选中的「正则预设」对象（与智绘姬正则页同步）
 */
function getActiveChatu8RegexProfile() {
    const settings = getSettings();
    if (!settings.applyChatu8Regex) return { name: '', profile: null };

    const chatu8 = getChatu8Settings();
    if (!chatu8 || !chatu8.regex_profiles || typeof chatu8.regex_profiles !== 'object') {
        return { name: '', profile: null };
    }

    const profileName = chatu8.current_regex_profile || '默认';
    const profile = chatu8.regex_profiles[profileName] || Object.values(chatu8.regex_profiles)[0] || null;
    if (!profile) return { name: '', profile: null };

    return { name: profileName, profile };
}

function isChatu8Available() {
    const s = getChatu8Settings();
    return Boolean(s && typeof s === 'object');
}

function isChatu8MobileMode() {
    const touchSupported = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const screenSmall = window.innerWidth < 768;
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return (touchSupported && screenSmall) || isIOS;
}

// ============================================================================
// 插件内版本检查与一键在线更新
// ============================================================================

function compareSemver(vA, vB) {
    const parse = (v) => String(v || '')
        .replace(/^v/i, '')
        .split('-')[0]
        .trim()
        .split('.')
        .map((n) => Number.parseInt(n, 10) || 0);
    const a = parse(vA);
    const b = parse(vB);
    const len = Math.max(a.length, b.length, 3);
    for (let i = 0; i < len; i++) {
        const diff = (a[i] || 0) - (b[i] || 0);
        if (diff > 0) return 1;
        if (diff < 0) return -1;
    }
    return 0;
}

async function resolveExtensionInstallScope() {
    try {
        const res = await fetch('/api/extensions/discover', {
            method: 'GET',
            headers: getRequestHeaders(),
        });
        if (res.ok) {
            const list = await res.json();
            if (Array.isArray(list)) {
                const hit = list.find((item) => {
                    const name = typeof item === 'string' ? item : item?.name;
                    return name === `third-party/${EXTENSION_NAME}` || String(name || '').endsWith(`/${EXTENSION_NAME}`);
                });
                if (hit && typeof hit === 'object' && hit.type) {
                    return { found: true, isGlobal: hit.type === 'global' };
                }
                if (hit) {
                    return { found: true, isGlobal: false };
                }
            }
        }
    } catch (err) {
        console.debug(`[${EXTENSION_NAME}] 探测插件安装目录类型失败，回退默认 local:`, err);
    }
    return { found: false, isGlobal: false };
}

async function fetchRemoteManifestVersion() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
        const res = await fetch(`${REPO_RAW_MANIFEST_URL}?t=${Date.now()}`, {
            method: 'GET',
            cache: 'no-store',
            signal: controller.signal,
        });
        if (!res.ok) return '';
        const data = await res.json();
        return typeof data?.version === 'string' ? data.version.trim() : '';
    } catch {
        return '';
    } finally {
        clearTimeout(timer);
    }
}

function renderUpdateStatusUI() {
    const drawerBadge = document.getElementById('chatu8_para_drawer_badge');
    const verBadge = document.getElementById('chatu8_para_version_badge');
    const descEl = document.getElementById('chatu8_para_update_desc');
    const updateBtn = document.getElementById('chatu8_para_do_update');

    const shortHash = updateState.commitHash ? updateState.commitHash.slice(0, 7) : '';
    const verLabel = `v${PLUGIN_VERSION}`;

    if (drawerBadge) {
        if (updateState.hasUpdate) {
            drawerBadge.textContent = updateState.remoteVersion ? `可更新 v${updateState.remoteVersion}` : '有新版本';
            drawerBadge.classList.add('has-update');
        } else {
            drawerBadge.textContent = verLabel;
            drawerBadge.classList.remove('has-update');
        }
    }

    if (verBadge) {
        verBadge.classList.remove('up-to-date', 'has-update');
        if (!updateState.checked) {
            verBadge.textContent = verLabel;
        } else if (updateState.hasUpdate) {
            verBadge.textContent = updateState.remoteVersion
                ? `${verLabel} → v${updateState.remoteVersion}`
                : `${verLabel} · 有更新`;
            verBadge.classList.add('has-update');
        } else {
            verBadge.textContent = `${verLabel} · 已是最新`;
            verBadge.classList.add('up-to-date');
        }
    }

    if (descEl && updateState.checked) {
        if (updateState.hasUpdate) {
            descEl.textContent = updateState.hasGitRepo
                ? `检测到 GitHub 远端新版本${updateState.remoteVersion ? ` (v${updateState.remoteVersion})` : ''}，点击「一键更新」即可自动拉取并刷新生效。`
                : `检测到新版本${updateState.remoteVersion ? ` v${updateState.remoteVersion}` : ''}；当前为手动解压安装，请使用酒馆「安装扩展」通过 GitHub 地址重装以启用一键更新。`;
        } else {
            const gitMeta = shortHash ? `（${updateState.branch || 'main'} @ ${shortHash}）` : '';
            descEl.textContent = `当前已是最新版本 ${verLabel}${gitMeta}`;
        }
    }

    if (updateBtn) {
        updateBtn.classList.toggle('highlight', Boolean(updateState.hasUpdate));
    }
}

async function checkPluginUpdate({ silent = false } = {}) {
    if (isCheckingUpdate || isUpdatingPlugin) return updateState;
    isCheckingUpdate = true;

    const checkBtn = document.getElementById('chatu8_para_check_update');
    const checkIcon = checkBtn?.querySelector('i');
    const descEl = document.getElementById('chatu8_para_update_desc');

    if (checkBtn) checkBtn.disabled = true;
    if (checkIcon) checkIcon.className = 'fa-solid fa-spinner fa-spin';
    if (!silent && descEl) descEl.textContent = '正在连接 GitHub 检查最新版本...';

    try {
        const scope = await resolveExtensionInstallScope();
        updateState.isGlobal = scope.isGlobal;

        const [gitResSettled, remoteVerSettled] = await Promise.allSettled([
            fetch('/api/extensions/version', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({
                    extensionName: EXTENSION_NAME,
                    global: scope.isGlobal,
                }),
            }).then(async (r) => (r.ok ? r.json() : null)),
            fetchRemoteManifestVersion(),
        ]);

        const gitData = gitResSettled.status === 'fulfilled' ? gitResSettled.value : null;
        const remoteVer = remoteVerSettled.status === 'fulfilled' ? remoteVerSettled.value : '';

        const hasGitRepo = Boolean(gitData && typeof gitData === 'object' && gitData.currentCommitHash);
        const localIsNewerPreview = Boolean(remoteVer && compareSemver(PLUGIN_VERSION, remoteVer) > 0);
        const gitHasUpdate = hasGitRepo && gitData.isUpToDate === false && !localIsNewerPreview;
        const manifestHasUpdate = Boolean(remoteVer && compareSemver(remoteVer, PLUGIN_VERSION) > 0);

        if (!hasGitRepo && !remoteVer) {
            if (!silent) {
                toastr.warning('无法获取远端版本信息，请检查酒馆网络或 Git 环境。', '智绘姬·段落生图助手');
                if (descEl) descEl.textContent = '检查更新失败：未能连接至远端仓库，您仍可尝试点击「一键更新」。';
            }
            return updateState;
        }

        updateState.checked = true;
        updateState.hasGitRepo = hasGitRepo;
        updateState.branch = gitData?.currentBranchName || '';
        updateState.commitHash = gitData?.currentCommitHash || '';
        updateState.remoteVersion = remoteVer;
        updateState.hasUpdate = gitHasUpdate || manifestHasUpdate;

        renderUpdateStatusUI();

        if (updateState.hasUpdate) {
            if (!silent || !hasNotifiedUpdateThisSession) {
                hasNotifiedUpdateThisSession = true;
                const verHint = remoteVer ? ` v${remoteVer}` : '';
                toastr.info(
                    `发现新版本${verHint}！可在扩展设置或选段弹窗顶部点击「一键更新」。`,
                    '🎨 智绘姬·段落生图助手',
                    { timeOut: 6500 },
                );
            }
        } else if (!silent) {
            toastr.success(`当前已是最新版本 (v${PLUGIN_VERSION})`, '智绘姬·段落生图助手');
        }
    } catch (err) {
        console.warn(`[${EXTENSION_NAME}] 检查更新异常:`, err);
        if (!silent) {
            toastr.error('检查更新时发生异常，请查看控制台日志。', '智绘姬·段落生图助手');
        }
    } finally {
        isCheckingUpdate = false;
        if (checkBtn) checkBtn.disabled = false;
        if (checkIcon) checkIcon.className = 'fa-solid fa-magnifying-glass';
    }

    return updateState;
}

async function performPluginUpdate(triggerBtn = null) {
    if (isUpdatingPlugin) return;
    isUpdatingPlugin = true;

    const settingsUpdateBtn = document.getElementById('chatu8_para_do_update');
    const settingsCheckBtn = document.getElementById('chatu8_para_check_update');
    const settingsUpdateIcon = settingsUpdateBtn?.querySelector('i');
    const origTriggerText = triggerBtn?.textContent || '';

    if (settingsUpdateBtn) settingsUpdateBtn.disabled = true;
    if (settingsCheckBtn) settingsCheckBtn.disabled = true;
    if (settingsUpdateIcon) settingsUpdateIcon.className = 'fa-solid fa-spinner fa-spin';
    if (triggerBtn) {
        triggerBtn.disabled = true;
        triggerBtn.textContent = '更新中...';
    }

    try {
        const scope = await resolveExtensionInstallScope();
        const response = await fetch('/api/extensions/update', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                extensionName: EXTENSION_NAME,
                global: scope.isGlobal,
            }),
        });

        if (!response.ok) {
            const errText = (await response.text().catch(() => '')).trim();
            if (response.status === 403) {
                toastr.error('该插件安装在全局目录 (global)，当前酒馆账号无管理员更新权限。', '智绘姬·段落生图助手');
            } else {
                toastr.warning(
                    `在线拉取失败${errText ? `（${errText}）` : ''}。若最初是手动解压 ZIP 安装，请改用酒馆「安装扩展」填入 ${REPO_HOMEPAGE_URL} 安装。`,
                    '智绘姬·段落生图助手',
                    { timeOut: 8000 },
                );
            }
            return;
        }

        const data = await response.json();
        if (data?.isUpToDate) {
            updateState.checked = true;
            updateState.hasUpdate = false;
            if (data.shortCommitHash) {
                updateState.commitHash = data.shortCommitHash;
            }
            renderUpdateStatusUI();
            toastr.success('当前插件已是最新版本，无需更新。', '智绘姬·段落生图助手');
            return;
        }

        const hashInfo = data?.shortCommitHash ? ` (${data.shortCommitHash})` : '';
        toastr.success(`更新成功${hashInfo}！即将自动刷新页面以应用新版本...`, '🎨 智绘姬·段落生图助手');
        if (triggerBtn) {
            triggerBtn.textContent = '已更新，刷新中...';
        }
        // 强制穿透手机浏览器对无版本号入口文件 (index.js / style.css) 的磁盘缓存
        try {
            const assetNames = ['./index.js', './style.css', './lite-hub.js', './core.js', './settings.html'];
            await Promise.allSettled(
                assetNames.map((rel) => fetch(new URL(rel, import.meta.url).pathname, { cache: 'reload' })),
            );
        } catch {
            // 忽略预刷新异常
        }
        setTimeout(() => {
            location.reload();
        }, 800);
    } catch (err) {
        console.error(`[${EXTENSION_NAME}] 执行在线更新失败:`, err);
        toastr.error('请求酒馆更新接口失败，请检查网络连接或服务端日志。', '智绘姬·段落生图助手');
    } finally {
        isUpdatingPlugin = false;
        if (settingsUpdateBtn) settingsUpdateBtn.disabled = false;
        if (settingsCheckBtn) settingsCheckBtn.disabled = false;
        if (settingsUpdateIcon) settingsUpdateIcon.className = 'fa-solid fa-cloud-arrow-down';
        if (triggerBtn && triggerBtn.textContent === '更新中...') {
            triggerBtn.disabled = false;
            triggerBtn.textContent = origTriggerText;
        }
    }
}

// ============================================================================
// DOM & 可视视口辅助
// ============================================================================

function getMesInfoFromElement(el) {
    if (!el) return null;
    const node = el.nodeType === Node.TEXT_NODE ? el.parentElement : el;
    if (!node || !node.closest) return null;

    const mesText = node.classList?.contains('mes_text') ? node : node.closest('.mes_text');
    const mesBlock = (mesText || node).closest('.mes');
    if (!mesBlock) return null;

    const mesIdStr = mesBlock.getAttribute('mesid');
    const mesId = Number.parseInt(mesIdStr, 10);
    if (Number.isNaN(mesId)) return null;

    const resolvedMesText = mesText || mesBlock.querySelector('.mes_text');
    if (!resolvedMesText) return null;

    return { mesId, mesBlock, mesText: resolvedMesText };
}

function getMessageTextSafe(mesId) {
    const ctx = getContext();
    const list = ctx?.chat || chat;
    return list?.[mesId]?.mes || '';
}

function getMessageObjectSafe(mesId) {
    const ctx = getContext();
    const list = ctx?.chat || chat;
    return list?.[mesId] || null;
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getVisualViewportMetrics() {
    const vv = window.visualViewport;
    if (vv) {
        return {
            left: vv.offsetLeft,
            top: vv.offsetTop,
            width: vv.width,
            height: vv.height,
        };
    }
    return {
        left: 0,
        top: 0,
        width: window.innerWidth,
        height: window.innerHeight,
    };
}

function alignFixedElementToClientPos(el, targetLeft, targetTop) {
    el.style.left = `${Math.round(targetLeft)}px`;
    el.style.top = `${Math.round(targetTop)}px`;

    const actual = el.getBoundingClientRect();
    const dx = targetLeft - actual.left;
    const dy = targetTop - actual.top;
    if (Math.abs(dx) > 0.5) {
        el.style.left = `${Math.round(targetLeft + dx)}px`;
    }
    if (Math.abs(dy) > 0.5) {
        el.style.top = `${Math.round(targetTop + dy)}px`;
    }
}

function bindOverlayVisualViewport(overlay) {
    let rafId = 0;
    const sync = () => {
        rafId = 0;
        if (!document.body.contains(overlay)) return;

        const vp = getVisualViewportMetrics();
        overlay.style.width = `${Math.round(vp.width)}px`;
        overlay.style.height = `${Math.round(vp.height)}px`;
        overlay.style.setProperty('--st-para-vh', `${Math.round(vp.height)}px`);
        alignFixedElementToClientPos(overlay, vp.left, vp.top);
    };

    const scheduleSync = () => {
        if (!rafId) {
            rafId = requestAnimationFrame(sync);
        }
    };

    sync();
    window.addEventListener('resize', scheduleSync);
    window.addEventListener('orientationchange', scheduleSync);
    window.visualViewport?.addEventListener('resize', scheduleSync);
    window.visualViewport?.addEventListener('scroll', scheduleSync);

    return () => {
        if (rafId) cancelAnimationFrame(rafId);
        window.removeEventListener('resize', scheduleSync);
        window.removeEventListener('orientationchange', scheduleSync);
        window.visualViewport?.removeEventListener('resize', scheduleSync);
        window.visualViewport?.removeEventListener('scroll', scheduleSync);
    };
}

// ============================================================================
// 临时锁定现有图片 & 还原机制（确保不覆盖同楼层已生成的旧图）
// ============================================================================

function applyTemporaryLocksForMessage(mesId) {
    const msg = getMessageObjectSafe(mesId);
    if (!msg) return null;

    const chatu8Settings = getChatu8Settings() || {};
    const startTag = chatu8Settings.startTag || 'image###';
    const endTag = chatu8Settings.endTag || '###';

    if (!msg.extra) {
        msg.extra = {};
    }

    const hadLockedTagsProp = Object.prototype.hasOwnProperty.call(msg.extra, 'lockedTags');
    const originalLockedTags = Array.isArray(msg.extra.lockedTags) ? [...msg.extra.lockedTags] : [];
    const existingPureTags = extractExistingPureTags(msg.mes || '', startTag, endTag);
    const mergedLockedTags = Array.from(new Set([...originalLockedTags, ...existingPureTags]));
    msg.extra.lockedTags = mergedLockedTags;

    const swipeKey = msg.swipe_id ?? 0;
    let originalExtraImageLocks = null;
    if (msg.extra.images && Array.isArray(msg.extra.images[swipeKey])) {
        originalExtraImageLocks = msg.extra.images[swipeKey].map((item) => ({
            ref: item,
            tag: item?.tag,
            locked: item?.locked,
        }));
        for (const item of msg.extra.images[swipeKey]) {
            if (item && typeof item === 'object') {
                item.locked = true;
            }
        }
    }

    let restored = false;
    const restore = () => {
        if (restored) return;
        restored = true;

        const latestMsg = getMessageObjectSafe(mesId);
        if (!latestMsg || !latestMsg.extra) return;

        if (hadLockedTagsProp) {
            latestMsg.extra.lockedTags = originalLockedTags;
        } else {
            delete latestMsg.extra.lockedTags;
        }

        if (originalExtraImageLocks && latestMsg.extra.images && Array.isArray(latestMsg.extra.images[swipeKey])) {
            const origMap = new Map(originalExtraImageLocks.map((entry) => [entry.tag, entry.locked]));
            for (const item of latestMsg.extra.images[swipeKey]) {
                if (item && origMap.has(item.tag)) {
                    const prev = origMap.get(item.tag);
                    if (prev === undefined) {
                        delete item.locked;
                    } else {
                        item.locked = prev;
                    }
                }
            }
        }

        try {
            saveChatConditional();
        } catch (err) {
            console.warn(`[${EXTENSION_NAME}] 还原临时锁后保存聊天失败:`, err);
        }
    };

    return { restore, existingCount: existingPureTags.length + (originalExtraImageLocks?.length || 0) };
}

// ============================================================================
// 无侵入式触发 st-chatu8 原生图片生成流水线
// ============================================================================

function findChatu8ImageGenButtonInBubble(bubble) {
    if (!bubble) return null;
    const buttons = bubble.querySelectorAll('.st-chatu8-click-trigger-button');
    for (const btn of buttons) {
        const text = (btn.textContent || '').trim();
        if (text === '图片生成' || text.includes('图片生成')) {
            return btn;
        }
    }
    return null;
}

function closeAnyOpenChatu8Bubble() {
    const bubble = document.querySelector('.st-chatu8-click-trigger-bubble');
    if (!bubble) return;
    const cancelBtn = bubble.querySelector('.st-chatu8-click-trigger-button.cancel');
    if (cancelBtn) {
        cancelBtn.click();
    } else {
        const overlay = document.querySelector('.st-chatu8-click-trigger-overlay');
        if (overlay) overlay.click();
    }
}

async function dispatchSyntheticTrigger(mesTextEl) {
    const rect = mesTextEl.getBoundingClientRect();
    const x = Math.max(10, Math.min(window.innerWidth - 10, rect.left + Math.min(40, Math.max(10, rect.width / 2))));
    const y = Math.max(10, Math.min(window.innerHeight - 10, rect.top + Math.min(40, Math.max(10, rect.height / 2))));

    if (!isChatu8MobileMode()) {
        const evt = new MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: x,
            clientY: y,
        });
        mesTextEl.dispatchEvent(evt);
        return;
    }

    const makeTouchEvent = (type) => {
        const ev = new Event(type, { bubbles: true, cancelable: true });
        const touchObj = { clientX: x, clientY: y, pageX: x, pageY: y, identifier: 1, target: mesTextEl };
        Object.defineProperty(ev, 'touches', { value: type === 'touchstart' ? [touchObj] : [] });
        Object.defineProperty(ev, 'changedTouches', { value: [touchObj] });
        return ev;
    };

    for (let i = 0; i < 3; i++) {
        mesTextEl.dispatchEvent(makeTouchEvent('touchstart'));
        mesTextEl.dispatchEvent(makeTouchEvent('touchend'));
        if (i < 2) {
            await new Promise((r) => setTimeout(r, 35));
        }
    }
}

function messageContainsText(msg, needle) {
    if (!msg || !needle) return false;
    if (typeof msg.content === 'string') return msg.content.includes(needle);
    if (Array.isArray(msg.content)) {
        return msg.content.some((part) => part?.type === 'text' && String(part.text || '').includes(needle));
    }
    return false;
}

function injectDirectiveIntoPromptMessages(promptMessages, directive) {
    if (!Array.isArray(promptMessages) || promptMessages.length === 0 || !directive) return;

    const marker = directive.slice(0, Math.min(40, directive.length));
    if (promptMessages.some((m) => messageContainsText(m, marker))) return;

    const TOOLCALL_GUIDE_MARKER = '【ToolCall引导】';
    let targetIdx = -1;
    for (let i = promptMessages.length - 1; i >= 0; i--) {
        const m = promptMessages[i];
        if (m?.role === 'user' && !messageContainsText(m, TOOLCALL_GUIDE_MARKER)) {
            targetIdx = i;
            break;
        }
    }

    const block = `\n\n${directive}`;
    if (targetIdx === -1) {
        // 若所有 user 消息均为 ToolCall 引导块（或不存在 user 消息），插在首个引导块之前避免破坏工具调用契约
        const firstGuideIdx = promptMessages.findIndex((m) => messageContainsText(m, TOOLCALL_GUIDE_MARKER));
        if (firstGuideIdx !== -1) {
            promptMessages.splice(firstGuideIdx, 0, { role: 'user', content: directive });
        } else {
            promptMessages.push({ role: 'user', content: directive });
        }
        return;
    }

    const target = promptMessages[targetIdx];
    if (typeof target.content === 'string') {
        target.content = target.content + block;
    } else if (Array.isArray(target.content)) {
        target.content.push({ type: 'text', text: block });
    }
}

function cleanupActiveJob(reason = '') {
    if (!activeJob) return;
    const job = activeJob;
    activeJob = null;

    if (job.timeoutId) {
        clearTimeout(job.timeoutId);
    }
    if (job.onRegexTest) {
        eventSource.removeListener(CHATU8_EVENTS.REGEX_TEST_MESSAGE, job.onRegexTest);
    }
    if (job.onLlmRequest) {
        eventSource.removeListener(CHATU8_EVENTS.LLM_IMAGE_GEN_REQUEST, job.onLlmRequest);
    }
    if (job.onLlmResponse) {
        eventSource.removeListener(CHATU8_EVENTS.LLM_IMAGE_GEN_RESPONSE, job.onLlmResponse);
    }
    if (job.onCancelById) {
        eventSource.removeListener(CHATU8_EVENTS.CANCEL_LLM_BY_ID, job.onCancelById);
    }

    if (reason) {
        console.log(`[${EXTENSION_NAME}] 段落生图任务结束 (${reason})`);
    }
}

async function startParagraphDraw({
    mesId,
    mesTextEl,
    selectedText,
    explicitRawLine = '',
    selectedGroups = null,
    selectedParagraphItems = null,
    userDemand = '',
    keepExistingImages,
    useFullContext,
    singleImageOnly,
    lockAnchor,
}) {
    const settings = getSettings();
    if (!isChatu8Available()) {
        toastr.error('未检测到「智绘姬 (st-chatu8)」插件，请确认已安装并启用 st-chatu8。', '智绘姬·段落生图助手');
        return;
    }

    const trimmedSelected = String(selectedText || '').trim();
    if (!trimmedSelected) {
        toastr.warning('请先选中需要生图的段落文本。', '智绘姬·段落生图助手');
        return;
    }

    if (activeJob) {
        toastr.warning('当前已有一个段落生图任务正在等待智绘姬响应，请稍候完成或刷新后重试。', '智绘姬·段落生图助手');
        return;
    }

    const chatu8Settings = getChatu8Settings();
    const rawMes = getMessageTextSafe(mesId);
    const preferOriginalLine = String(chatu8Settings.insertOriginalText) === 'true';

    const optKeepExisting = keepExistingImages ?? settings.keepExistingImages;
    const optFullContext = useFullContext ?? settings.useFullContext;
    const optSingleImage = singleImageOnly ?? settings.singleImageOnly;
    const optLockAnchor = lockAnchor ?? settings.lockAnchor;

    const { profile: regexProfile } = getActiveChatu8RegexProfile();

    const resolvedGroups = Array.isArray(selectedGroups) && selectedGroups.length > 0
        ? selectedGroups.map((g, idx) => ({
            label: g.label || `组${idx + 1}`,
            combinedText: String(g.combinedText || '').trim(),
            anchorLine: resolveAnchorLine({
                selectedText: g.combinedText,
                rawMes,
                preferOriginalLine,
                explicitRawLine: g.explicitRawLine || '',
                regexProfile,
            }),
        }))
        : null;

    const resolvedParagraphItems = Array.isArray(selectedParagraphItems) && selectedParagraphItems.length > 0
        ? selectedParagraphItems.map((p, idx) => ({
            label: p.label || `段落${idx + 1}`,
            displayText: String(p.displayText || '').trim(),
            rawLine: String(p.rawLine || '').trim(),
            anchorLine: resolveAnchorLine({
                selectedText: p.displayText,
                rawMes,
                preferOriginalLine,
                explicitRawLine: p.rawLine || '',
                regexProfile,
            }),
        }))
        : String(trimmedSelected)
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .map((lineText, idx) => ({
                label: `段落${idx + 1}`,
                displayText: lineText,
                rawLine: '',
                anchorLine: resolveAnchorLine({
                    selectedText: lineText,
                    rawMes,
                    preferOriginalLine,
                    explicitRawLine: '',
                    regexProfile,
                }),
            }));

    const anchorLine =
        (resolvedGroups && resolvedGroups.length > 0
            ? resolvedGroups[resolvedGroups.length - 1].anchorLine
            : '') ||
        resolveAnchorLine({
            selectedText: trimmedSelected,
            rawMes,
            preferOriginalLine,
            explicitRawLine,
            regexProfile,
        });

    const directive = buildParagraphDirective({
        selectedText: trimmedSelected,
        anchorLine,
        userDemand,
        template: settings.promptTemplate || DEFAULT_PROMPT_TEMPLATE,
        singleImageOnly: optSingleImage,
        groups: resolvedGroups,
        paragraphItems: resolvedParagraphItems,
    });

    const hadOpenBubble = Boolean(document.querySelector('.st-chatu8-click-trigger-overlay, .st-chatu8-click-trigger-bubble'));
    if (hadOpenBubble) {
        closeAnyOpenChatu8Bubble();
        await new Promise((r) => setTimeout(r, 170));
    }

    const job = {
        mesId,
        rawMes,
        selectedText: trimmedSelected,
        anchorLine,
        resolvedGroups,
        resolvedParagraphItems,
        directive,
        keepExistingImages: optKeepExisting,
        useFullContext: optFullContext,
        singleImageOnly: optSingleImage,
        lockAnchor: optLockAnchor,
        llmRequestIds: new Set(),
        retryBudget: (Number(chatu8Settings.llm_retry_count) || 0) + 1,
        attemptsSeen: 0,
        timeoutId: null,
        onRegexTest: null,
        onLlmRequest: null,
        onLlmResponse: null,
    };

    if (!optFullContext) {
        job.onRegexTest = (data) => {
            if (!activeJob || activeJob !== job || !data) return;
            if (typeof data.message === 'string' && data.message === job.rawMes) {
                data.message = job.selectedText;
            }
        };
        eventSource.makeFirst(CHATU8_EVENTS.REGEX_TEST_MESSAGE, job.onRegexTest);
    }

    job.onLlmRequest = (data) => {
        if (!activeJob || activeJob !== job || !data) return;
        if (data.id) {
            job.llmRequestIds.add(data.id);
        }
        if (Array.isArray(data.prompt)) {
            injectDirectiveIntoPromptMessages(data.prompt, job.directive);
        }
    };
    eventSource.makeFirst(CHATU8_EVENTS.LLM_IMAGE_GEN_REQUEST, job.onLlmRequest);

    job.onLlmResponse = (data) => {
        if (!activeJob || activeJob !== job || !data) return;
        if (job.llmRequestIds.size > 0 && !job.llmRequestIds.has(data.id)) return;

        job.attemptsSeen++;

        if (!data.success || data.testMode) {
            cleanupActiveJob(data.testMode ? '测试模式返回' : 'LLM 请求失败');
            return;
        }

        const hasImg = hasImageBlockInResponse(data.result);
        if (!hasImg && job.attemptsSeen < job.retryBudget) {
            return;
        }

        if (hasImg) {
            data.result = rewriteLlmImageResponse(data.result, {
                anchorLine: job.anchorLine,
                singleImageOnly: job.singleImageOnly,
                lockAnchor: job.lockAnchor,
                groups: job.resolvedGroups,
                paragraphItems: job.resolvedParagraphItems,
            });

            if (job.keepExistingImages) {
                const lockHandle = applyTemporaryLocksForMessage(job.mesId);
                if (lockHandle) {
                    const onRendered = (renderedId) => {
                        if (Number(renderedId) === job.mesId) {
                            eventSource.removeListener(event_types.CHARACTER_MESSAGE_RENDERED, onRendered);
                            eventSource.removeListener(event_types.USER_MESSAGE_RENDERED, onRendered);
                            setTimeout(() => lockHandle.restore(), 250);
                        }
                    };
                    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, onRendered);
                    eventSource.on(event_types.USER_MESSAGE_RENDERED, onRendered);
                    setTimeout(() => {
                        eventSource.removeListener(event_types.CHARACTER_MESSAGE_RENDERED, onRendered);
                        eventSource.removeListener(event_types.USER_MESSAGE_RENDERED, onRendered);
                        lockHandle.restore();
                    }, 2200);
                }
            }
        }

        cleanupActiveJob('LLM 响应处理完成');
    };
    eventSource.makeFirst(CHATU8_EVENTS.LLM_IMAGE_GEN_RESPONSE, job.onLlmResponse);

    job.onCancelById = (data) => {
        if (!activeJob || activeJob !== job) return;
        if (!data?.id || job.llmRequestIds.has(data.id)) {
            cleanupActiveJob('智绘姬任务已取消');
        }
    };
    eventSource.on(CHATU8_EVENTS.CANCEL_LLM_BY_ID, job.onCancelById);

    job.timeoutId = setTimeout(() => {
        cleanupActiveJob('任务超时自动清理');
    }, 620000);

    activeJob = job;

    const savedClickTrigger = chatu8Settings.clickTriggerEnabled;
    const savedDemandEnabled = chatu8Settings.imageGenDemandEnabled;
    const savedDefaultDemand = chatu8Settings.defaultImageDemand;

    document.body.classList.add('st-chatu8-para-silent-trigger');
    chatu8Settings.clickTriggerEnabled = true;
    chatu8Settings.imageGenDemandEnabled = false;
    chatu8Settings.defaultImageDemand = directive;

    let triggered = false;
    try {
        await dispatchSyntheticTrigger(mesTextEl);
        const bubble = document.querySelector('.st-chatu8-click-trigger-bubble');
        const imgGenBtn = findChatu8ImageGenButtonInBubble(bubble);
        if (imgGenBtn) {
            imgGenBtn.click();
            triggered = true;
            toastr.info('🎨 已向智绘姬发送「指定段落生图」请求...', '智绘姬·段落生图助手');
        } else {
            closeAnyOpenChatu8Bubble();
        }
    } catch (err) {
        console.error(`[${EXTENSION_NAME}] 触发智绘姬生图失败:`, err);
    } finally {
        chatu8Settings.clickTriggerEnabled = savedClickTrigger;
        chatu8Settings.imageGenDemandEnabled = savedDemandEnabled;
        chatu8Settings.defaultImageDemand = savedDefaultDemand;
        setTimeout(() => {
            document.body.classList.remove('st-chatu8-para-silent-trigger');
        }, 200);
    }

    if (!triggered) {
        cleanupActiveJob('未能触发智绘姬操作气泡');
        toastr.warning(
            '未能唤起智绘姬的生图入口：请确认智绘姬 (st-chatu8) 已完成初始化（刷新后请稍等 3 秒）且该消息属于有效正文楼层。',
            '智绘姬·段落生图助手',
        );
    }
}

// ============================================================================
// UI 1：划词选段浮窗工具条
// ============================================================================

function ensureSelectionBar() {
    if (selectionBarEl && document.body.contains(selectionBarEl)) {
        return selectionBarEl;
    }

    const bar = document.createElement('div');
    bar.id = 'st-chatu8-para-selection-bar';
    bar.innerHTML = `
        <button type="button" class="st-chatu8-para-sel-btn" data-action="quick" title="直接使用智绘姬为选中段落生图">
            <i class="fa-solid fa-wand-magic-sparkles"></i>
            <span>段落生图</span>
        </button>
        <button type="button" class="st-chatu8-para-sel-btn secondary" data-action="custom" title="打开微调弹窗，可补充额外需求或切换选项">
            <i class="fa-solid fa-sliders"></i>
            <span>加需求</span>
        </button>
    `;

    bar.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
    });

    bar.addEventListener('touchstart', () => {
        if (selectionBarTouchResetTimer) {
            clearTimeout(selectionBarTouchResetTimer);
        }
        isInteractingWithSelectionBar = true;
    }, { passive: true });

    const releaseTouchGuard = () => {
        if (selectionBarTouchResetTimer) {
            clearTimeout(selectionBarTouchResetTimer);
        }
        selectionBarTouchResetTimer = setTimeout(() => {
            isInteractingWithSelectionBar = false;
        }, 320);
    };
    bar.addEventListener('touchend', releaseTouchGuard, { passive: true });
    bar.addEventListener('touchcancel', releaseTouchGuard, { passive: true });

    bar.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn || !lastSelectionState) return;
        e.preventDefault();
        e.stopPropagation();

        isInteractingWithSelectionBar = false;
        if (selectionBarTouchResetTimer) {
            clearTimeout(selectionBarTouchResetTimer);
            selectionBarTouchResetTimer = null;
        }

        const snapshot = { ...lastSelectionState };
        hideSelectionBar();

        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
            sel.removeAllRanges();
        }

        if (btn.dataset.action === 'quick') {
            startParagraphDraw({
                mesId: snapshot.mesId,
                mesTextEl: snapshot.mesText,
                selectedText: snapshot.text,
            });
        } else {
            openParagraphModal({
                mesId: snapshot.mesId,
                mesTextEl: snapshot.mesText,
                preselectedText: snapshot.text,
            });
        }
    });

    document.body.appendChild(bar);
    selectionBarEl = bar;
    return bar;
}

function hideSelectionBar() {
    isInteractingWithSelectionBar = false;
    if (selectionBarEl) {
        selectionBarEl.classList.remove('visible');
    }
    lastSelectionState = null;
}

function updateSelectionBar() {
    if (isInteractingWithSelectionBar) {
        return;
    }

    const settings = getSettings();
    if (!settings.enabled || !settings.selectionBarEnabled) {
        hideSelectionBar();
        return;
    }

    if (activeInlineSession || document.querySelector('.st-chatu8-para-modal-overlay')) {
        hideSelectionBar();
        return;
    }

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideSelectionBar();
        return;
    }

    const text = sel.toString().trim();
    if (text.length < 2) {
        hideSelectionBar();
        return;
    }

    const range = sel.getRangeAt(0);
    const startInfo = getMesInfoFromElement(range.startContainer);
    const endInfo = getMesInfoFromElement(range.endContainer);

    if (!startInfo || !endInfo || startInfo.mesId !== endInfo.mesId) {
        hideSelectionBar();
        return;
    }

    const startEl = range.startContainer.nodeType === Node.TEXT_NODE
        ? range.startContainer.parentElement
        : range.startContainer;
    if (startEl?.closest?.('.st-chatu8-image-container, .st-chatu8-collapse-wrapper, .image-tag-button, .st-chatu8-click-trigger-bubble')) {
        hideSelectionBar();
        return;
    }

    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
        hideSelectionBar();
        return;
    }

    const bar = ensureSelectionBar();
    lastSelectionState = {
        mesId: startInfo.mesId,
        mesText: startInfo.mesText,
        text,
    };

    bar.classList.add('visible');

    const barRect = bar.getBoundingClientRect();
    const vp = getVisualViewportMetrics();
    const minX = vp.left + 10;
    const maxX = vp.left + vp.width - barRect.width - 10;
    const minY = vp.top + 10;
    const maxY = vp.top + vp.height - barRect.height - 10;

    let left = rect.left + rect.width / 2 - barRect.width / 2;
    let top = isChatu8MobileMode()
        ? rect.bottom + 12
        : rect.top - barRect.height - 10;

    if (!isChatu8MobileMode() && top < minY) {
        top = rect.bottom + 10;
    } else if (isChatu8MobileMode() && top > maxY) {
        top = rect.top - barRect.height - 12;
    }

    top = Math.max(minY, Math.min(maxY, top));
    left = Math.max(minX, Math.min(Math.max(minX, maxX), left));

    alignFixedElementToClientPos(bar, left, top);
}

function scheduleSelectionBarUpdate() {
    if (selectionDebounceTimer) clearTimeout(selectionDebounceTimer);
    selectionDebounceTimer = setTimeout(updateSelectionBar, 120);
}

// ============================================================================
// UI 2：段落选择器 / 需求微调弹窗
// ============================================================================

function closeInlineParagraphSelect() {
    if (!activeInlineSession) return;
    const sess = activeInlineSession;
    activeInlineSession = null;
    try {
        sess.cleanup();
    } catch (err) {
        console.warn(`[${EXTENSION_NAME}] 清理内联选段状态异常:`, err);
    }
}

function findBestRawLineInMes(rawMes, snippet) {
    const cleanSnippet = stripMarkupForCompare(snippet);
    if (!rawMes || !cleanSnippet) return cleanSnippet;
    let bestLine = '';
    let bestSim = 0;
    for (const line of String(rawMes).split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const plain = stripMarkupForCompare(trimmed);
        if (!plain) continue;
        const sim = computeTextSimilarity(plain, cleanSnippet);
        if (sim > bestSim) {
            bestSim = sim;
            bestLine = trimmed;
        }
    }
    return bestSim >= 0.45 ? bestLine : cleanSnippet;
}

/**
 * 零侵入扫描原楼层 .mes_text 内的可见正文段落与美化对话卡片：
 * 绝不隐藏、绝不替换、绝不向 <p> 或美化卡片内部插入节点，100% 保留原楼层头像框、对话框、字体染色及已生成插图！
 */
function buildNonIntrusiveStoryUnits(mesTextEl, rawParagraphs, rawMes, hasActiveRegex) {
    const IGNORE_SEL =
        'details, summary, style, script, link, meta, template, noscript, button, svg, audio, video, iframe, .st-chatu8-inline-gutter, .st-chatu8-image-container, .st-chatu8-collapse-wrapper, .image-tag-button';
    const ATOMIC_BLOCK_TAGS = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'PRE']);
    const CONTAINER_TAGS = new Set(['DIV', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'TABLE']);
    const BLOCK_DESCENDANT_SEL = 'p, div, blockquote, ul, ol, li, table, section, article, pre, h1, h2, h3, h4, h5, h6';

    const matchesAnyRawParagraph = (normText, minSim = 0.42) => {
        if (!normText) return { idx: -1, sim: 0 };
        let bestIdx = -1;
        let bestSim = 0;
        for (let i = 0; i < rawParagraphs.length; i++) {
            const rp = rawParagraphs[i].displayText;
            const sim = computeTextSimilarity(normText, rp);
            if (sim > bestSim) {
                bestSim = sim;
                bestIdx = i;
            } else if (
                bestSim < 0.75 &&
                ((rp.length >= 8 && normText.includes(rp.slice(0, Math.min(18, rp.length)))) ||
                    (normText.length >= 8 && rp.includes(normText.slice(0, Math.min(18, normText.length)))))
            ) {
                bestSim = 0.75;
                bestIdx = i;
            }
        }
        return bestSim >= minSim ? { idx: bestIdx, sim: bestSim } : { idx: -1, sim: bestSim };
    };

    // 判断一个美化容器（如带头像的左右分栏对话卡）是否整体对应单个段落，避免拆散头像与台词
    const isAtomicBeautifiedCard = (el) => {
        const cs = window.getComputedStyle(el);
        const disp = cs.display || '';
        const norm = stripMarkupForCompare(el.innerText || el.textContent || '');
        if (!norm) return false;

        // 横向 Flex / Grid / Table（典型左头像+右姓名台词美化卡）且总字数非整章容器
        if (
            (disp === 'flex' || disp === 'inline-flex') &&
            !String(cs.flexDirection || '').startsWith('column') &&
            norm.length <= 460
        ) {
            return true;
        }
        if ((disp === 'grid' || disp === 'inline-grid' || el.tagName === 'TABLE') && norm.length <= 460) {
            return true;
        }

        // 若容器内含小尺寸角色头像 img（非智绘姬生图容器）且整体命中单条原文段落
        const hasAvatarImg = [...el.querySelectorAll('img')].some(
            (img) => !img.closest('.st-chatu8-image-container, .st-chatu8-collapse-wrapper'),
        );
        if (hasAvatarImg && norm.length <= 420) {
            const hit = matchesAnyRawParagraph(norm, 0.45);
            if (hit.idx >= 0) return true;
        }

        // 检查子块是否分别对应 >= 2 条不同的原文段落；若整个容器只对应 1 条原文段落则视作整体卡片
        if (rawParagraphs.length > 0 && norm.length <= 360) {
            const wholeHit = matchesAnyRawParagraph(norm, 0.62);
            if (wholeHit.idx >= 0 && norm.length <= (rawParagraphs[wholeHit.idx].displayText.length * 1.75 + 36)) {
                return true;
            }
        }
        return false;
    };

    // 若单个块内用 <br> 分隔了多段文字，利用 DOM Range 无损切片定位每一段坐标，不改动任何原节点
    const splitBrElementRanges = (el) => {
        const brs = el.querySelectorAll('br');
        if (!brs.length) return null;
        const slices = [];
        let curRange = document.createRange();
        curRange.setStart(el, 0);
        let hasStart = true;

        const flushRangeUntil = (endNode, endOffset) => {
            if (!hasStart) return;
            try {
                curRange.setEnd(endNode, endOffset);
                const txt = stripMarkupForCompare(curRange.toString());
                if (txt.length > 0) {
                    const rRect = curRange.getBoundingClientRect();
                    if (rRect && rRect.height > 0) {
                        slices.push({ range: curRange.cloneRange(), normText: txt });
                    }
                }
            } catch {
                // ignore
            }
        };

        for (const br of brs) {
            if (br.parentElement !== el) continue;
            const idx = [...el.childNodes].indexOf(br);
            if (idx >= 0) {
                flushRangeUntil(el, idx);
                curRange = document.createRange();
                curRange.setStart(el, idx + 1);
                hasStart = true;
            }
        }
        flushRangeUntil(el, el.childNodes.length);
        return slices.length >= 2 ? slices : null;
    };

    const rawDomCandidates = [];

    const walk = (node) => {
        if (!node || !(node instanceof Element)) return;
        if (node !== mesTextEl && node.matches(IGNORE_SEL)) return;

        const cs = window.getComputedStyle(node);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        if (node !== mesTextEl && node.offsetHeight <= 0 && node.getClientRects().length === 0) return;

        const tag = node.tagName;
        const hasBlockChildren = Boolean(node.querySelector(BLOCK_DESCENDANT_SEL));

        if (node !== mesTextEl) {
            if (ATOMIC_BLOCK_TAGS.has(tag) || (CONTAINER_TAGS.has(tag) && (!hasBlockChildren || isAtomicBeautifiedCard(node)))) {
                const brSlices = !isAtomicBeautifiedCard(node) ? splitBrElementRanges(node) : null;
                if (brSlices) {
                    for (const sl of brSlices) {
                        rawDomCandidates.push({ el: null, range: sl.range, normText: sl.normText });
                    }
                } else {
                    const normText = stripMarkupForCompare(node.innerText || node.textContent || '');
                    if (normText) {
                        rawDomCandidates.push({ el: node, range: null, normText });
                    }
                }
                return;
            }
        }

        const childElements = [...node.children];
        if (childElements.length === 0 && node === mesTextEl) {
            const brSlices = splitBrElementRanges(mesTextEl);
            if (brSlices) {
                for (const sl of brSlices) {
                    rawDomCandidates.push({ el: null, range: sl.range, normText: sl.normText });
                }
            } else {
                const normText = stripMarkupForCompare(mesTextEl.innerText || mesTextEl.textContent || '');
                if (normText) {
                    rawDomCandidates.push({ el: mesTextEl, range: null, normText });
                }
            }
            return;
        }

        // 同时收集混合在子元素之间的裸文本节点段落
        for (let i = 0; i < node.childNodes.length; i++) {
            const cn = node.childNodes[i];
            if (cn.nodeType === Node.ELEMENT_NODE) {
                walk(cn);
            } else if (cn.nodeType === Node.TEXT_NODE) {
                const txt = stripMarkupForCompare(cn.textContent || '');
                if (txt.length >= 2) {
                    const r = document.createRange();
                    r.selectNodeContents(cn);
                    const rect = r.getBoundingClientRect();
                    if (rect && rect.height > 0) {
                        rawDomCandidates.push({ el: null, range: r, normText: txt });
                    }
                }
            }
        }
    };

    walk(mesTextEl);

    // 将可见 DOM 段落与经正则清洗后的 rawParagraphs 对齐（自动跳过被正则剔除的底部状态栏 HUD）
    const units = [];
    let rawCursor = 0;

    for (const cand of rawDomCandidates) {
        let matchedRaw = null;
        if (rawParagraphs.length > 0) {
            let bestIdx = -1;
            let bestScore = 0;
            for (let k = 0; k < rawParagraphs.length; k++) {
                const rp = rawParagraphs[k];
                let sim = computeTextSimilarity(cand.normText, rp.displayText);
                if (
                    sim < 0.72 &&
                    ((rp.displayText.length >= 6 && cand.normText.includes(rp.displayText.slice(0, Math.min(16, rp.displayText.length)))) ||
                        (cand.normText.length >= 6 && rp.displayText.includes(cand.normText.slice(0, Math.min(16, cand.normText.length)))))
                ) {
                    sim = Math.max(sim, 0.74);
                }
                // 优先顺序向后匹配，避免同句台词跨段误绑
                const orderBonus = k >= rawCursor ? Math.max(0, 0.06 - (k - rawCursor) * 0.008) : 0;
                const score = sim + orderBonus;
                if (score > bestScore) {
                    bestScore = score;
                    bestIdx = k;
                }
            }

            if (bestIdx >= 0 && bestScore >= 0.42) {
                matchedRaw = rawParagraphs[bestIdx];
                if (bestIdx >= rawCursor) {
                    rawCursor = bestIdx + 1;
                }
            } else if (hasActiveRegex) {
                // 该 DOM 块已被智绘姬正则过滤（例如底部角色属性状态面板 HUD），不编号、不破坏原样显示
                continue;
            }
        }

        units.push({
            el: cand.el,
            range: cand.range,
            displayText: matchedRaw ? matchedRaw.displayText : cand.normText,
            rawLine: matchedRaw ? matchedRaw.rawLine : findBestRawLineInMes(rawMes, cand.normText),
            hasExistingImage: Boolean(matchedRaw?.hasExistingImage),
        });
    }

    // 极端兜底：若正则太激进把所有候选都过滤光了，则直接对全部可见候选块编号，依然绝不隐藏原楼层 DOM
    if (units.length === 0 && rawDomCandidates.length > 0) {
        for (const cand of rawDomCandidates) {
            units.push({
                el: cand.el,
                range: cand.range,
                displayText: cand.normText,
                rawLine: findBestRawLineInMes(rawMes, cand.normText),
                hasExistingImage: false,
            });
        }
    }

    return units;
}

function groupContiguousIndices(sortedIndices) {
    const groups = [];
    for (const idx of sortedIndices) {
        const last = groups[groups.length - 1];
        if (last && idx === last.end + 1) {
            last.end = idx;
        } else {
            groups.push({ start: idx, end: idx });
        }
    }
    return groups;
}

function openInlineParagraphSelect({
    mesId,
    mesTextEl,
    initialSelectedIndices = null,
    initialDemand = '',
}) {
    if (!mesTextEl || !document.body.contains(mesTextEl)) {
        openParagraphModal({ mesId, mesTextEl, initialSelectedIndices, initialDemand });
        return;
    }

    if (activeInlineSession && activeInlineSession.mesId === mesId && initialSelectedIndices === null) {
        closeInlineParagraphSelect();
        return;
    }

    closeInlineParagraphSelect();
    document.querySelector('.st-chatu8-para-modal-overlay:not(.st-chatu8-lite-overlay)')?.remove();
    hideSelectionBar();

    const settings = getSettings();
    const msgObj = getMessageObjectSafe(mesId);
    const rawMes = msgObj?.mes || mesTextEl?.innerText || '';
    const swipeKey = msgObj?.swipe_id ?? 0;
    const extraImages = msgObj?.extra?.images?.[swipeKey] || [];
    const { profile: regexProfile } = getActiveChatu8RegexProfile();
    const rawParagraphs = parseMessageParagraphs(rawMes, extraImages, regexProfile);
    const units = buildNonIntrusiveStoryUnits(mesTextEl, rawParagraphs, rawMes, Boolean(regexProfile));

    if (units.length === 0) {
        toastr.warning('未在该楼层识别到有效正文段落。', '智绘姬·段落生图助手');
        return;
    }

    const selectedIndices = new Set();
    const undoStack = [];
    if (Array.isArray(initialSelectedIndices)) {
        for (const i of initialSelectedIndices) {
            if (Number.isInteger(i) && i >= 0 && i < units.length) {
                selectedIndices.add(i);
            }
        }
    }

    const pushUndoSnapshot = (snapSet = selectedIndices) => {
        const arr = [...snapSet].sort((a, b) => a - b);
        const prev = undoStack[undoStack.length - 1];
        if (prev && prev.length === arr.length && prev.every((v, i) => v === arr[i])) return;
        undoStack.push(arr);
        if (undoStack.length > 30) undoStack.shift();
    };

    // 1. 挂载唯一外置左侧序号槽（绝不改动 .mes_text 内部任何美化卡片、头像与已有图片节点！）
    mesTextEl.classList.add('st-chatu8-inline-active');
    const mesNode = mesTextEl.closest('.mes');
    mesNode?.querySelector('.st-chatu8-para-mes-btn')?.classList.add('is-inline-open');

    const gutterEl = document.createElement('div');
    gutterEl.className = 'st-chatu8-inline-gutter';
    const slotEls = [];
    const rangeHighlightEls = [];

    units.forEach((u, idx) => {
        const slot = document.createElement('div');
        slot.className = 'st-chatu8-inline-gutter-slot';
        slot.dataset.inlineRail = String(idx);
        slot.title = `第 ${idx + 1} 段（点击勾选，或按住序号列上下滑动连选）`;
        slot.innerHTML = `
            <span class="st-chatu8-inline-rail-badge">${idx + 1}</span>
            ${u.hasExistingImage ? '<span class="st-chatu8-inline-img-dot" title="该段已有配图"></span>' : ''}
        `;
        gutterEl.appendChild(slot);
        slotEls.push(slot);

        if (!u.el && u.range) {
            const hl = document.createElement('div');
            hl.className = 'st-chatu8-inline-range-hl';
            hl.style.display = 'none';
            gutterEl.appendChild(hl);
            rangeHighlightEls.push(hl);
        } else {
            rangeHighlightEls.push(null);
        }
    });
    mesTextEl.appendChild(gutterEl);

    const getUnitRect = (u) => {
        if (u.el) return u.el.getBoundingClientRect();
        if (u.range) return u.range.getBoundingClientRect();
        return null;
    };

    const syncGutterPositions = () => {
        if (!document.body.contains(mesTextEl)) return;
        const mesRect = mesTextEl.getBoundingClientRect();
        if (!mesRect || mesRect.height === 0) return;

        for (let i = 0; i < units.length; i++) {
            const r = getUnitRect(units[i]);
            const slot = slotEls[i];
            if (!r || r.height === 0) {
                slot.style.display = 'none';
                continue;
            }
            const top = Math.max(0, r.top - mesRect.top);
            const height = Math.max(24, r.height);
            slot.style.display = 'flex';
            slot.style.top = `${Math.round(top)}px`;
            slot.style.height = `${Math.round(height)}px`;

            const hl = rangeHighlightEls[i];
            if (hl) {
                hl.style.top = `${Math.round(top - 2)}px`;
                hl.style.left = `${Math.round(Math.max(32, r.left - mesRect.left - 3))}px`;
                hl.style.width = `${Math.round(r.width + 6)}px`;
                hl.style.height = `${Math.round(r.height + 4)}px`;
            }
        }
    };

    // 2. 挂载顶部精简悬浮控制条（固定在酒馆顶栏下方，绝不遮挡手机酒馆底部状态栏与输入框！）
    const dock = document.createElement('div');
    dock.id = 'st-chatu8-inline-dock';
    dock.className = 'st-chatu8-inline-dock';
    dock.innerHTML = `
        <div class="st-chatu8-inline-dock-bar">
            <div class="st-chatu8-inline-status" data-role="inline-status"></div>
            <div class="st-chatu8-inline-actions">
                <button type="button" class="st-chatu8-para-mini-btn ${initialDemand.trim() ? 'chip-active' : ''}" data-inline-act="toggle-drawer" title="补充生图要求与策略选项">要求</button>
                <button type="button" class="st-chatu8-para-mini-btn" data-inline-act="fill-range" title="已点选首尾两段时，一键连上中间段落">补齐</button>
                <button type="button" class="st-chatu8-para-mini-btn" data-inline-act="undo" disabled>撤回</button>
                <button type="button" class="st-chatu8-para-mini-btn" data-inline-act="clear" disabled>清空</button>
                <button type="button" class="st-chatu8-para-mini-btn" data-inline-act="to-modal" title="切到弹窗选段模式">弹窗</button>
                <button type="button" class="st-chatu8-para-mini-btn" data-inline-act="exit">退出</button>
                <button type="button" class="st-chatu8-para-btn primary st-chatu8-inline-go-btn" data-inline-act="submit" disabled>
                    <span>生成</span>
                </button>
            </div>
        </div>
        <div class="st-chatu8-inline-chips" data-role="inline-chips" style="display:none;"></div>
        <div class="st-chatu8-inline-drawer" data-role="inline-drawer" style="display:none;">
            <div class="st-chatu8-lite-field">
                <textarea class="st-chatu8-para-demand-input" data-role="inline-demand" rows="2" placeholder="可选：补充生图要求（如特写镜头、人物神态、构图光影）...">${escapeHtml(initialDemand)}</textarea>
            </div>
            <div class="st-chatu8-para-options-grid" style="padding:2px 2px 0;">
                <label class="st-chatu8-para-option">
                    <input type="checkbox" data-inline-opt="keepExistingImages" ${settings.keepExistingImages ? 'checked' : ''} />
                    <span>保留同楼旧图</span>
                </label>
                <label class="st-chatu8-para-option">
                    <input type="checkbox" data-inline-opt="useFullContext" ${settings.useFullContext ? 'checked' : ''} />
                    <span>携带整楼语境</span>
                </label>
                <label class="st-chatu8-para-option" title="连在一起的段落合并生成 1 张单图并插在该组末尾；分多组则每组各生 1 张">
                    <input type="checkbox" data-inline-opt="singleImageOnly" ${settings.singleImageOnly ? 'checked' : ''} />
                    <span>每组合生单图</span>
                </label>
                <label class="st-chatu8-para-option">
                    <input type="checkbox" data-inline-opt="lockAnchor" ${settings.lockAnchor ? 'checked' : ''} />
                    <span>锁定各组/段尾</span>
                </label>
            </div>
        </div>
    `;
    document.body.appendChild(dock);

    const positionTopDock = () => {
        if (!document.body.contains(dock)) return;
        const vp = getVisualViewportMetrics();
        const dockWidth = Math.min(720, Math.max(260, vp.width - 14));
        dock.style.width = `${Math.round(dockWidth)}px`;

        const topBarEl = document.getElementById('top-bar') || document.getElementById('top-settings-holder');
        let minTop = vp.top + 8;
        if (topBarEl) {
            const tbRect = topBarEl.getBoundingClientRect();
            if (tbRect && tbRect.height > 0 && tbRect.bottom > 0 && tbRect.bottom < vp.top + 110) {
                minTop = Math.max(minTop, tbRect.bottom + 6);
            }
        }
        const targetLeft = vp.left + (vp.width - dockWidth) / 2;
        alignFixedElementToClientPos(dock, targetLeft, minTop);
    };

    const statusNode = dock.querySelector('[data-role="inline-status"]');
    const chipsNode = dock.querySelector('[data-role="inline-chips"]');
    const drawerNode = dock.querySelector('[data-role="inline-drawer"]');
    const demandNode = dock.querySelector('[data-role="inline-demand"]');
    const undoBtnNode = dock.querySelector('[data-inline-act="undo"]');
    const clearBtnNode = dock.querySelector('[data-inline-act="clear"]');
    const drawerToggleBtn = dock.querySelector('[data-inline-act="toggle-drawer"]');
    const submitBtnNode = dock.querySelector('[data-inline-act="submit"]');

    let lastClickedAnchorIdx = null;
    let suppressRailClickUntil = 0;

    const syncInlineDom = () => {
        for (let i = 0; i < units.length; i++) {
            const on = selectedIndices.has(i);
            slotEls[i].classList.toggle('is-selected', on);
            if (units[i].el) {
                units[i].el.classList.toggle('st-chatu8-inline-unit-selected', on);
            } else if (rangeHighlightEls[i]) {
                rangeHighlightEls[i].style.display = on ? 'block' : 'none';
            }
        }

        const count = selectedIndices.size;
        if (undoBtnNode) undoBtnNode.disabled = undoStack.length === 0;
        if (clearBtnNode) clearBtnNode.disabled = count === 0;

        if (count === 0) {
            statusNode.textContent = '0段 · 点/滑左侧序号';
            submitBtnNode.disabled = true;
            chipsNode.style.display = 'none';
            chipsNode.innerHTML = '';
        } else {
            const sorted = [...selectedIndices].sort((a, b) => a - b);
            const groups = groupContiguousIndices(sorted);
            statusNode.textContent = `${count}段 · ${groups.length}组`;
            submitBtnNode.disabled = false;
            chipsNode.style.display = 'flex';
            chipsNode.innerHTML = groups
                .map((g, gIdx) => {
                    const label = g.start === g.end ? `L${g.start + 1}` : `L${g.start + 1}-L${g.end + 1}`;
                    return `<button type="button" class="st-chatu8-inline-chip" data-chip-range="${g.start}:${g.end}" title="点击移除 ${label}"><span>组${gIdx + 1} · ${label}</span><b>&times;</b></button>`;
                })
                .join('');
        }
        positionTopDock();
    };

    syncGutterPositions();
    syncInlineDom();

    let resizeObs = null;
    if (typeof ResizeObserver !== 'undefined') {
        resizeObs = new ResizeObserver(() => {
            syncGutterPositions();
        });
        resizeObs.observe(mesTextEl);
    }

    const onViewportChange = () => {
        positionTopDock();
        syncGutterPositions();
    };
    window.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', positionTopDock);

    dock.querySelectorAll('input[data-inline-opt]').forEach((chk) => {
        chk.addEventListener('change', () => {
            const key = chk.dataset.inlineOpt;
            settings[key] = chk.checked;
            saveSettingsDebounced();
            syncSettingsUI();
        });
    });

    demandNode?.addEventListener('input', () => {
        const hasVal = Boolean(demandNode.value.trim());
        drawerToggleBtn?.classList.toggle('chip-active', drawerNode.style.display !== 'none' || hasVal);
    });

    chipsNode.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-chip-range]');
        if (!chip) return;
        e.preventDefault();
        e.stopPropagation();
        const [sStr, eStr] = chip.dataset.chipRange.split(':');
        const lo = Number(sStr);
        const hi = Number(eStr);
        if (!Number.isInteger(lo) || !Number.isInteger(hi)) return;
        pushUndoSnapshot();
        for (let i = lo; i <= hi; i++) selectedIndices.delete(i);
        syncInlineDom();
    });

    // 3. 仅监听左侧序号槽点击与上下滑动（点击右侧正文/头像美化/已有图片完全不触发选段，100% 保持原样！）
    const scrollHost = mesTextEl.closest('#chat') || document.scrollingElement || document.documentElement;
    let railSliding = false;
    let railAnchorIdx = -1;
    let railCurrentIdx = -1;
    let railTargetState = true;
    let railSnapshot = new Set();
    let pointerClientY = 0;
    let scrollRaf = 0;

    const applyRailRange = (nextIdx) => {
        if (!Number.isInteger(nextIdx) || nextIdx < 0 || nextIdx >= units.length) return;
        if (railSliding && nextIdx === railCurrentIdx) return;
        railCurrentIdx = nextIdx;
        const lo = Math.min(railAnchorIdx, railCurrentIdx);
        const hi = Math.max(railAnchorIdx, railCurrentIdx);
        selectedIndices.clear();
        for (const saved of railSnapshot) selectedIndices.add(saved);
        for (let i = lo; i <= hi; i++) {
            if (railTargetState) selectedIndices.add(i);
            else selectedIndices.delete(i);
        }
        syncInlineDom();
    };

    const findInlineIdxAtY = (clientY) => {
        let closestIdx = -1;
        let closestDist = Infinity;
        for (let i = 0; i < units.length; i++) {
            const r = getUnitRect(units[i]);
            if (!r || r.height === 0) continue;
            if (clientY >= r.top - 4 && clientY <= r.bottom + 4) {
                return i;
            }
            const dist = clientY < r.top ? r.top - clientY : clientY - r.bottom;
            if (dist < closestDist) {
                closestDist = dist;
                closestIdx = i;
            }
        }
        return closestIdx;
    };

    const stopRailAutoScroll = () => {
        if (scrollRaf) {
            cancelAnimationFrame(scrollRaf);
            scrollRaf = 0;
        }
    };

    const tickRailAutoScroll = () => {
        if (!railSliding) {
            scrollRaf = 0;
            return;
        }
        const vp = getVisualViewportMetrics();
        const dockBottom = dock.getBoundingClientRect().bottom;
        const topZone = Math.max(vp.top + 68, dockBottom + 18);
        const bottomZone = vp.top + vp.height - 82;
        let delta = 0;
        if (pointerClientY < topZone) {
            delta = -Math.ceil(((topZone - pointerClientY) / 56) * 13);
        } else if (pointerClientY > bottomZone) {
            delta = Math.ceil(((pointerClientY - bottomZone) / 56) * 13);
        }
        if (delta !== 0 && scrollHost) {
            const before = scrollHost.scrollTop;
            scrollHost.scrollTop += delta;
            if (scrollHost.scrollTop !== before) {
                const hit = findInlineIdxAtY(pointerClientY);
                if (hit >= 0) applyRailRange(hit);
            }
        }
        scrollRaf = requestAnimationFrame(tickRailAutoScroll);
    };

    const startRailSlide = (idx, clientY, isShiftClick = false) => {
        pushUndoSnapshot();
        if (isShiftClick && lastClickedAnchorIdx !== null) {
            const lo = Math.min(lastClickedAnchorIdx, idx);
            const hi = Math.max(lastClickedAnchorIdx, idx);
            for (let i = lo; i <= hi; i++) selectedIndices.add(i);
            syncInlineDom();
            suppressRailClickUntil = Date.now() + 400;
            return;
        }
        railSnapshot = new Set(selectedIndices);
        railAnchorIdx = idx;
        railCurrentIdx = -1;
        railTargetState = !railSnapshot.has(idx);
        railSliding = true;
        pointerClientY = clientY;
        lastClickedAnchorIdx = idx;
        mesTextEl.classList.add('is-inline-sliding');
        applyRailRange(idx);
        if (!scrollRaf) {
            scrollRaf = requestAnimationFrame(tickRailAutoScroll);
        }
    };

    const endRailSlide = () => {
        if (!railSliding) return;
        railSliding = false;
        stopRailAutoScroll();
        mesTextEl.classList.remove('is-inline-sliding');
        suppressRailClickUntil = Date.now() + 400;
    };

    gutterEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (Date.now() < suppressRailClickUntil) return;
        const slot = e.target.closest('[data-inline-rail]');
        if (!slot) return;
        const idx = Number(slot.dataset.inlineRail);
        if (!Number.isInteger(idx)) return;
        pushUndoSnapshot();
        if (selectedIndices.has(idx)) selectedIndices.delete(idx);
        else selectedIndices.add(idx);
        lastClickedAnchorIdx = idx;
        syncInlineDom();
    });

    const onGutterMouseDown = (e) => {
        if (e.button !== 0) return;
        const slot = e.target.closest('[data-inline-rail]');
        const idx = slot ? Number(slot.dataset.inlineRail) : findInlineIdxAtY(e.clientY);
        if (!Number.isInteger(idx) || idx < 0) return;
        e.preventDefault();
        e.stopPropagation();
        startRailSlide(idx, e.clientY, Boolean(e.shiftKey));
    };

    const onWindowMouseMove = (e) => {
        if (!railSliding) return;
        e.preventDefault();
        pointerClientY = e.clientY;
        const hit = findInlineIdxAtY(e.clientY);
        if (hit >= 0) applyRailRange(hit);
    };

    const onWindowMouseUp = () => {
        if (railSliding) endRailSlide();
    };

    const onGutterTouchStart = (e) => {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        const slot = e.target.closest('[data-inline-rail]');
        const idx = slot ? Number(slot.dataset.inlineRail) : findInlineIdxAtY(t.clientY);
        if (!Number.isInteger(idx) || idx < 0) return;
        if (e.cancelable) e.preventDefault();
        e.stopPropagation();
        startRailSlide(idx, t.clientY, false);
    };

    const onWindowTouchMove = (e) => {
        if (!railSliding || !e.touches || e.touches.length !== 1) return;
        if (e.cancelable) e.preventDefault();
        const t = e.touches[0];
        pointerClientY = t.clientY;
        const hit = findInlineIdxAtY(t.clientY);
        if (hit >= 0) applyRailRange(hit);
    };

    const onWindowTouchEnd = () => {
        if (railSliding) endRailSlide();
    };

    const onEscKey = (e) => {
        if (e.key === 'Escape' && !document.querySelector('.st-chatu8-para-modal-overlay')) {
            closeInlineParagraphSelect();
        }
    };

    gutterEl.addEventListener('mousedown', onGutterMouseDown);
    gutterEl.addEventListener('touchstart', onGutterTouchStart, { passive: false });
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowTouchEnd);
    window.addEventListener('touchcancel', onWindowTouchEnd);
    document.addEventListener('keydown', onEscKey);

    const handleInlineAction = (act) => {
        if (act === 'exit') {
            closeInlineParagraphSelect();
            return;
        }
        if (act === 'to-modal') {
            const savedIndices = [...selectedIndices];
            const savedDemand = demandNode ? demandNode.value : '';
            closeInlineParagraphSelect();
            openParagraphModal({
                mesId,
                mesTextEl,
                initialSelectedIndices: savedIndices,
                initialDemand: savedDemand,
            });
            return;
        }
        if (act === 'toggle-drawer') {
            const willShow = drawerNode.style.display === 'none';
            drawerNode.style.display = willShow ? 'flex' : 'none';
            drawerToggleBtn?.classList.toggle('chip-active', willShow || Boolean(demandNode?.value.trim()));
            positionTopDock();
            if (willShow && !isChatu8MobileMode()) {
                demandNode?.focus();
            }
            return;
        }
        if (act === 'undo') {
            if (!undoStack.length) return;
            const prev = undoStack.pop();
            selectedIndices.clear();
            for (const i of prev) selectedIndices.add(i);
            syncInlineDom();
            return;
        }
        if (act === 'fill-range') {
            if (selectedIndices.size < 2) {
                toastr.info('先点选左侧一头一尾两个序号，点「补齐」即可自动连上中间段落', '区间补齐');
                return;
            }
            pushUndoSnapshot();
            const sorted = [...selectedIndices].sort((a, b) => a - b);
            for (let i = sorted[0]; i <= sorted[sorted.length - 1]; i++) {
                selectedIndices.add(i);
            }
            syncInlineDom();
            return;
        }
        if (act === 'clear') {
            if (!selectedIndices.size) return;
            pushUndoSnapshot();
            selectedIndices.clear();
            lastClickedAnchorIdx = null;
            syncInlineDom();
            return;
        }
        if (act === 'submit') {
            const sorted = [...selectedIndices].sort((a, b) => a - b);
            if (!sorted.length) return;
            const groupsMeta = groupContiguousIndices(sorted).map((g, gIdx) => {
                const sliceIndices = [];
                for (let i = g.start; i <= g.end; i++) sliceIndices.push(i);
                const labelRange = g.start === g.end ? `L${g.start + 1}` : `L${g.start + 1}-L${g.end + 1}`;
                return {
                    label: `组${gIdx + 1} (${labelRange})`,
                    combinedText: sliceIndices.map((idx) => units[idx].displayText).join('\n'),
                    explicitRawLine: units[g.end].rawLine,
                };
            });
            const paraItemsMeta = sorted.map((idx) => ({
                label: `L${idx + 1}`,
                displayText: units[idx].displayText,
                rawLine: units[idx].rawLine,
            }));
            const finalText = sorted.map((idx) => units[idx].displayText).join('\n');
            const explicitRawLine = units[sorted[sorted.length - 1]].rawLine;
            const extraDemand = (demandNode?.value || '').trim();
            const opts = {
                keepExistingImages: Boolean(dock.querySelector('input[data-inline-opt="keepExistingImages"]')?.checked),
                useFullContext: Boolean(dock.querySelector('input[data-inline-opt="useFullContext"]')?.checked),
                singleImageOnly: Boolean(dock.querySelector('input[data-inline-opt="singleImageOnly"]')?.checked),
                lockAnchor: Boolean(dock.querySelector('input[data-inline-opt="lockAnchor"]')?.checked),
            };
            closeInlineParagraphSelect();
            startParagraphDraw({
                mesId,
                mesTextEl,
                selectedText: finalText,
                explicitRawLine,
                selectedGroups: groupsMeta,
                selectedParagraphItems: paraItemsMeta,
                userDemand: extraDemand,
                ...opts,
            });
        }
    };

    dock.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-inline-act]');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        handleInlineAction(btn.dataset.inlineAct);
    });

    activeInlineSession = {
        mesId,
        mesTextEl,
        cleanup: () => {
            endRailSlide();
            resizeObs?.disconnect();
            window.removeEventListener('resize', onViewportChange);
            window.visualViewport?.removeEventListener('resize', onViewportChange);
            window.visualViewport?.removeEventListener('scroll', positionTopDock);
            window.removeEventListener('mousemove', onWindowMouseMove);
            window.removeEventListener('mouseup', onWindowMouseUp);
            window.removeEventListener('touchmove', onWindowTouchMove);
            window.removeEventListener('touchend', onWindowTouchEnd);
            window.removeEventListener('touchcancel', onWindowTouchEnd);
            document.removeEventListener('keydown', onEscKey);
            for (const u of units) {
                u.el?.classList.remove('st-chatu8-inline-unit-selected');
            }
            mesNode?.querySelector('.st-chatu8-para-mes-btn')?.classList.remove('is-inline-open');
            gutterEl.remove();
            dock.remove();
            mesTextEl.classList.remove('st-chatu8-inline-active', 'is-inline-sliding');
        },
    };
}

function openParagraphSelectorEntry({
    mesId,
    mesTextEl,
    preselectedText = '',
    forceMode = null,
    initialSelectedIndices = null,
    initialDemand = '',
}) {
    if (preselectedText && preselectedText.trim()) {
        openParagraphModal({ mesId, mesTextEl, preselectedText });
        return;
    }
    const useInline = forceMode
        ? forceMode === 'inline'
        : getSettings().inlineReadSelectMode !== false;
    if (useInline) {
        openInlineParagraphSelect({ mesId, mesTextEl, initialSelectedIndices, initialDemand });
    } else {
        openParagraphModal({ mesId, mesTextEl, initialSelectedIndices, initialDemand });
    }
}

function openParagraphModal({
    mesId,
    mesTextEl,
    preselectedText = '',
    initialSelectedIndices = null,
    initialDemand = '',
}) {
    closeInlineParagraphSelect();
    const existing = document.querySelector('.st-chatu8-para-modal-overlay:not(.st-chatu8-lite-overlay)');
    if (existing) existing.remove();

    const settings = getSettings();
    const msgObj = getMessageObjectSafe(mesId);
    const rawMes = msgObj?.mes || mesTextEl?.innerText || '';
    const swipeKey = msgObj?.swipe_id ?? 0;
    const extraImages = msgObj?.extra?.images?.[swipeKey] || [];
    const { name: regexProfileName, profile: regexProfile } = getActiveChatu8RegexProfile();
    const paragraphs = parseMessageParagraphs(rawMes, extraImages, regexProfile);

    const isMobile = isChatu8MobileMode();
    const isCustomQuoteMode = Boolean(preselectedText && preselectedText.trim());
    const selectedIndices = new Set();
    if (!isCustomQuoteMode && Array.isArray(initialSelectedIndices)) {
        for (const i of initialSelectedIndices) {
            if (Number.isInteger(i) && i >= 0 && i < paragraphs.length) {
                selectedIndices.add(i);
            }
        }
    }

    const overlay = document.createElement('div');
    overlay.className = 'st-chatu8-para-modal-overlay';

    const modal = document.createElement('div');
    modal.className = 'st-chatu8-para-modal';

    const regexBadge = regexProfile ? ` · 已套用智绘姬正则「${regexProfileName}」` : '';
    const subtitleText = isCustomQuoteMode
        ? `第 #${mesId} 楼 · 已划选片段`
        : `第 #${mesId} 楼 · 共识别 ${paragraphs.length} 个自然段${regexBadge}`;

    const modalUpdateBtnHtml = updateState.hasUpdate
        ? `<button type="button" class="st-chatu8-para-modal-update-btn" data-role="modal-update-plugin" title="检测到插件新版本，点击一键拉取更新并刷新">⬆️ 更新${updateState.remoteVersion ? ` v${escapeHtml(updateState.remoteVersion)}` : '新版'}</button>`
        : '';

    const existingTagCount = countImageTagsInMessage(getMessageTextSafe(mesId));
    const deleteAllTagsBtnHtml = existingTagCount > 0
        ? `<button type="button" class="st-chatu8-para-mini-btn danger" data-role="delete-all-tags" title="管理或删除本楼层 <image> 生图标签（支持单删与全删，保留正文文字）">🗑️ ${existingTagCount > 1 ? `管/删Tag (${existingTagCount})` : `删本楼Tag (${existingTagCount})`}</button>`
        : '';

    modal.innerHTML = `
        <div class="st-chatu8-para-modal-header">
            <div class="st-chatu8-para-modal-title">
                <span>🎨 智绘姬·选定段落生图</span>
                <span class="st-chatu8-para-modal-subtitle">${escapeHtml(subtitleText)}</span>
            </div>
            <div class="st-chatu8-para-modal-header-actions">
                ${!isCustomQuoteMode && mesTextEl ? '<button type="button" class="st-chatu8-para-mini-btn" data-role="modal-switch-inline" title="切回原楼层正文中边看小说边沿左侧滑轨连选">📖 内联阅读</button>' : ''}
                <button type="button" class="st-chatu8-para-mini-btn" data-role="modal-open-lite" title="打开智绘姬·NAI 极简配置面板">🎛️ 调参</button>
                ${modalUpdateBtnHtml}
                <button type="button" class="st-chatu8-para-close-btn" title="关闭">&times;</button>
            </div>
        </div>
        <div class="st-chatu8-para-modal-body">
            ${isCustomQuoteMode ? `
                <div class="st-chatu8-para-hint-row">
                    <span>已选定的生图片段：</span>
                    <div class="st-chatu8-para-quick-actions">
                        ${deleteAllTagsBtnHtml}
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="switch-to-picker">改用按段勾选</button>
                    </div>
                </div>
                <div class="st-chatu8-para-custom-quote">${escapeHtml(preselectedText.trim())}</div>
            ` : `
                <div class="st-chatu8-para-hint-row">
                    <span>点选或按住上下滑动连选（手机端沿左侧序号列可直接滑选）：</span>
                    <div class="st-chatu8-para-quick-actions">
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="toggle-swipe-mode" title="开启后在段落正文任意位置上下滑动均可直接连选">🖐️ 全区滑选</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="fill-range" title="已点选首尾两段时，一键补齐中间所有段落">↔️ 补齐区间</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="select-all">全选</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="clear-selection">清空</button>
                        ${deleteAllTagsBtnHtml}
                    </div>
                </div>
                <div class="st-chatu8-para-list"></div>
            `}

            <div class="st-chatu8-para-demand-box">
                <label for="st-chatu8-para-demand-input">补充生图需求（可选）</label>
                <textarea
                    id="st-chatu8-para-demand-input"
                    class="st-chatu8-para-demand-input"
                    placeholder="例如：特写镜头、突出人物眼神与氛围光影、竖图构图..."
                >${escapeHtml(initialDemand)}</textarea>
            </div>

            <details class="st-chatu8-para-options-fold" ${isMobile ? '' : 'open'}>
                <summary class="st-chatu8-para-options-summary">
                    <span data-role="opts-summary-text">⚙️ 生图策略选项</span>
                </summary>
                <div class="st-chatu8-para-options-grid">
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-opt="keepExistingImages" ${settings.keepExistingImages ? 'checked' : ''} />
                        <span>保留本楼层已有图片</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-opt="useFullContext" ${settings.useFullContext ? 'checked' : ''} />
                        <span>携带完整楼层作语境参考</span>
                    </label>
                    <label class="st-chatu8-para-option" title="连在一起的段落合并生成 1 张单图；分多组则每组各生 1 张并插在各组末尾">
                        <input type="checkbox" data-opt="singleImageOnly" ${settings.singleImageOnly ? 'checked' : ''} />
                        <span>每组合成单图（分多组则每组各 1 张）</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-opt="lockAnchor" ${settings.lockAnchor ? 'checked' : ''} />
                        <span>精准锁定插在各组/对应段末尾</span>
                    </label>
                </div>
            </details>
        </div>
        <div class="st-chatu8-para-modal-footer">
            <div class="st-chatu8-para-footer-status"></div>
            <div class="st-chatu8-para-footer-btns">
                <button type="button" class="st-chatu8-para-btn cancel">取消</button>
                <button type="button" class="st-chatu8-para-btn primary">
                    <i class="fa-solid fa-wand-magic-sparkles"></i>
                    <span>开始生图</span>
                </button>
            </div>
        </div>
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    const unbindViewport = bindOverlayVisualViewport(overlay);

    const statusEl = modal.querySelector('.st-chatu8-para-footer-status');
    const submitBtn = modal.querySelector('.st-chatu8-para-btn.primary');
    const cancelBtn = modal.querySelector('.st-chatu8-para-btn.cancel');
    const closeBtn = modal.querySelector('.st-chatu8-para-close-btn');
    const modalUpdateBtn = modal.querySelector('[data-role="modal-update-plugin"]');
    const modalOpenLiteBtn = modal.querySelector('[data-role="modal-open-lite"]');
    const demandInput = modal.querySelector('#st-chatu8-para-demand-input');
    const optsSummaryText = modal.querySelector('[data-role="opts-summary-text"]');

    let cleanupSlideListeners = () => {};

    const closeModal = () => {
        cleanupSlideListeners();
        unbindViewport();
        document.removeEventListener('keydown', onKeyDown);
        overlay.remove();
    };

    const onKeyDown = (e) => {
        if (e.key === 'Escape') {
            closeModal();
        }
    };
    document.addEventListener('keydown', onKeyDown);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal();
    });
    cancelBtn.addEventListener('click', closeModal);
    closeBtn.addEventListener('click', closeModal);
    modalUpdateBtn?.addEventListener('click', () => {
        performPluginUpdate(modalUpdateBtn);
    });
    modal.querySelector('[data-role="modal-switch-inline"]')?.addEventListener('click', () => {
        const savedIndices = [...selectedIndices];
        const savedDemand = demandInput ? demandInput.value : '';
        closeModal();
        openInlineParagraphSelect({
            mesId,
            mesTextEl,
            initialSelectedIndices: savedIndices,
            initialDemand: savedDemand,
        });
    });

    modalOpenLiteBtn?.addEventListener('click', () => {
        closeModal();
        launchLiteHub('nai', false);
    });

    demandInput?.addEventListener('focus', () => {
        if (!isMobile) return;
        setTimeout(() => {
            demandInput.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }, 220);
    });

    const updateOptsSummary = () => {
        if (!optsSummaryText) return;
        const inputs = [...modal.querySelectorAll('input[data-opt]')];
        const enabledCount = inputs.filter((el) => el.checked).length;
        optsSummaryText.textContent = `⚙️ 生图策略选项（已启用 ${enabledCount}/${inputs.length} 项）`;
    };

    modal.querySelectorAll('input[data-opt]').forEach((input) => {
        input.addEventListener('change', () => {
            const key = input.dataset.opt;
            settings[key] = input.checked;
            saveSettingsDebounced();
            syncSettingsUI();
            updateOptsSummary();
        });
    });
    updateOptsSummary();

    const updateStatus = () => {
        if (isCustomQuoteMode) {
            statusEl.textContent = `已选定 ${preselectedText.trim().length} 字片段`;
            submitBtn.disabled = false;
            return;
        }
        const count = selectedIndices.size;
        if (count === 0) {
            statusEl.textContent = '请至少勾选 1 个段落';
            submitBtn.disabled = true;
        } else {
            const sorted = [...selectedIndices].sort((a, b) => a - b);
            const groups = groupContiguousIndices(sorted);
            const totalChars = sorted.reduce((acc, idx) => acc + (paragraphs[idx]?.displayText.length || 0), 0);
            statusEl.textContent = `已选 ${count} 段 · ${groups.length} 组（共 ${totalChars} 字）`;
            submitBtn.disabled = false;
        }
    };

    if (isCustomQuoteMode) {
        const switchBtn = modal.querySelector('[data-role="switch-to-picker"]');
        switchBtn?.addEventListener('click', () => {
            closeModal();
            openParagraphSelectorEntry({ mesId, mesTextEl });
        });
    } else {
        const listEl = modal.querySelector('.st-chatu8-para-list');
        const itemEls = [];
        let lastClickedAnchorIdx = null;
        let fullAreaSwipeMode = false;
        let suppressClickUntil = 0;

        const syncItemSelectionDom = () => {
            for (let i = 0; i < itemEls.length; i++) {
                itemEls[i].classList.toggle('selected', selectedIndices.has(i));
            }
            updateStatus();
        };

        if (paragraphs.length === 0) {
            listEl.innerHTML = '<div style="opacity:0.7;padding:18px;text-align:center;">未在该楼层识别到有效正文段落。</div>';
        } else {
            paragraphs.forEach((p, idx) => {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = `st-chatu8-para-item${selectedIndices.has(idx) ? ' selected' : ''}`;
                item.dataset.idx = String(idx);
                item.innerHTML = `
                    <span class="st-chatu8-para-index-rail" data-slide-rail="1" title="按住上下滑动可连续选择或取消段落">
                        <span class="st-chatu8-para-index">${idx + 1}</span>
                    </span>
                    <div class="st-chatu8-para-text-wrap">
                        <div class="st-chatu8-para-text">${escapeHtml(p.displayText)}</div>
                        ${p.hasExistingImage ? '<span class="st-chatu8-para-badge"><i class="fa-regular fa-image"></i> 已有配图</span>' : ''}
                    </div>
                `;
                item.addEventListener('click', (e) => {
                    if (Date.now() < suppressClickUntil) {
                        e.preventDefault();
                        return;
                    }
                    if (e.shiftKey && lastClickedAnchorIdx !== null) {
                        const lo = Math.min(lastClickedAnchorIdx, idx);
                        const hi = Math.max(lastClickedAnchorIdx, idx);
                        for (let i = lo; i <= hi; i++) {
                            selectedIndices.add(i);
                        }
                        syncItemSelectionDom();
                        return;
                    }
                    if (selectedIndices.has(idx)) {
                        selectedIndices.delete(idx);
                    } else {
                        selectedIndices.add(idx);
                    }
                    lastClickedAnchorIdx = idx;
                    syncItemSelectionDom();
                });
                itemEls.push(item);
                listEl.appendChild(item);
            });

            // 滑动连选核心引擎（兼容桌面鼠标拖拽 + 手机左侧序号列即刻滑选 + 正文短按 200ms 激活滑选 + 边缘自动滚屏）
            let slideActive = false;
            let slideAnchorIdx = -1;
            let slideCurrentIdx = -1;
            let slideTargetState = true;
            let slideBaseSnapshot = new Set();
            let pointerLastY = 0;
            let autoScrollRaf = 0;
            let touchHoldTimer = 0;
            let mousePending = false;
            let mouseStartX = 0;
            let mouseStartY = 0;
            let touchStartX = 0;
            let touchStartY = 0;

            const applySlideRange = (nextIdx) => {
                if (!Number.isInteger(nextIdx) || nextIdx < 0 || nextIdx >= itemEls.length) return;
                if (nextIdx === slideCurrentIdx && slideActive) return;
                slideCurrentIdx = nextIdx;
                const lo = Math.min(slideAnchorIdx, slideCurrentIdx);
                const hi = Math.max(slideAnchorIdx, slideCurrentIdx);
                selectedIndices.clear();
                for (const saved of slideBaseSnapshot) {
                    selectedIndices.add(saved);
                }
                for (let i = lo; i <= hi; i++) {
                    if (slideTargetState) selectedIndices.add(i);
                    else selectedIndices.delete(i);
                }
                syncItemSelectionDom();
            };

            const resolveIdxAtClientPoint = (clientX, clientY) => {
                const hit = document.elementFromPoint(clientX, clientY)?.closest?.('.st-chatu8-para-item');
                if (hit && listEl.contains(hit)) {
                    const parsed = Number(hit.dataset.idx);
                    if (Number.isInteger(parsed)) return parsed;
                }
                // 落入卡片间隙或序号边缘时按纵向坐标匹配最近段落卡片
                const listRect = listEl.getBoundingClientRect();
                const clampedY = Math.max(listRect.top + 2, Math.min(listRect.bottom - 2, clientY));
                for (let i = 0; i < itemEls.length; i++) {
                    const r = itemEls[i].getBoundingClientRect();
                    if (clampedY >= r.top - 5 && clampedY <= r.bottom + 5) {
                        return i;
                    }
                }
                return -1;
            };

            const stopAutoScroll = () => {
                if (autoScrollRaf) {
                    cancelAnimationFrame(autoScrollRaf);
                    autoScrollRaf = 0;
                }
            };

            const tickAutoScroll = () => {
                if (!slideActive) {
                    autoScrollRaf = 0;
                    return;
                }
                const rect = listEl.getBoundingClientRect();
                const edgeZone = 38;
                let delta = 0;
                if (pointerLastY < rect.top + edgeZone) {
                    delta = -Math.ceil(((rect.top + edgeZone - pointerLastY) / edgeZone) * 11);
                } else if (pointerLastY > rect.bottom - edgeZone) {
                    delta = Math.ceil(((pointerLastY - (rect.bottom - edgeZone)) / edgeZone) * 11);
                }
                if (delta !== 0) {
                    const prevTop = listEl.scrollTop;
                    listEl.scrollTop += delta;
                    if (listEl.scrollTop !== prevTop) {
                        const probeX = rect.left + Math.min(60, rect.width * 0.3);
                        const probeY = delta < 0 ? rect.top + 10 : rect.bottom - 10;
                        const hitIdx = resolveIdxAtClientPoint(probeX, probeY);
                        if (hitIdx >= 0) applySlideRange(hitIdx);
                    }
                }
                autoScrollRaf = requestAnimationFrame(tickAutoScroll);
            };

            const beginSlideSession = (startIdx, clientY, vibrate = false) => {
                slideBaseSnapshot = new Set(selectedIndices);
                slideAnchorIdx = startIdx;
                slideCurrentIdx = -1;
                slideTargetState = !slideBaseSnapshot.has(startIdx);
                slideActive = true;
                pointerLastY = clientY;
                lastClickedAnchorIdx = startIdx;
                listEl.classList.add('is-slide-selecting');
                if (vibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                    try {
                        navigator.vibrate(10);
                    } catch {
                        // ignore
                    }
                }
                applySlideRange(startIdx);
                if (!autoScrollRaf) {
                    autoScrollRaf = requestAnimationFrame(tickAutoScroll);
                }
            };

            const finishSlideSession = () => {
                if (touchHoldTimer) {
                    clearTimeout(touchHoldTimer);
                    touchHoldTimer = 0;
                }
                mousePending = false;
                if (!slideActive) return;
                slideActive = false;
                stopAutoScroll();
                listEl.classList.remove('is-slide-selecting');
                suppressClickUntil = Date.now() + 380;
            };

            // 1. 桌面端鼠标按住拖动连选
            const onMouseMove = (e) => {
                if (!mousePending && !slideActive) return;
                pointerLastY = e.clientY;
                const hitIdx = resolveIdxAtClientPoint(e.clientX, e.clientY);
                if (!slideActive && mousePending) {
                    const moved = Math.hypot(e.clientX - mouseStartX, e.clientY - mouseStartY);
                    if (moved >= 6 || (hitIdx >= 0 && hitIdx !== slideAnchorIdx)) {
                        beginSlideSession(slideAnchorIdx, e.clientY, false);
                    }
                }
                if (slideActive && hitIdx >= 0) {
                    e.preventDefault();
                    applySlideRange(hitIdx);
                }
            };

            const onMouseUp = () => {
                mousePending = false;
                if (slideActive) {
                    finishSlideSession();
                }
            };

            listEl.addEventListener('mousedown', (e) => {
                if (e.button !== 0 || e.shiftKey) return;
                const card = e.target.closest('.st-chatu8-para-item');
                if (!card || !listEl.contains(card)) return;
                const idx = Number(card.dataset.idx);
                if (!Number.isInteger(idx)) return;
                mousePending = true;
                slideAnchorIdx = idx;
                mouseStartX = e.clientX;
                mouseStartY = e.clientY;
            });

            // 2. 手机/平板触屏滑选：左侧序号列或「全区滑选」模式 0 延迟即刻滑选；正文区域短按 200ms 自动转入滑选（快划照常顺畅滚屏）
            listEl.addEventListener(
                'touchstart',
                (e) => {
                    if (e.touches.length !== 1) return;
                    const t = e.touches[0];
                    const card = e.target.closest('.st-chatu8-para-item');
                    if (!card || !listEl.contains(card)) return;
                    const idx = Number(card.dataset.idx);
                    if (!Number.isInteger(idx)) return;

                    touchStartX = t.clientX;
                    touchStartY = t.clientY;
                    const onRail = Boolean(e.target.closest('[data-slide-rail]'));

                    if (touchHoldTimer) {
                        clearTimeout(touchHoldTimer);
                        touchHoldTimer = 0;
                    }

                    if (onRail || fullAreaSwipeMode) {
                        e.preventDefault();
                        beginSlideSession(idx, t.clientY, false);
                    } else {
                        touchHoldTimer = window.setTimeout(() => {
                            touchHoldTimer = 0;
                            beginSlideSession(idx, t.clientY, true);
                        }, 210);
                    }
                },
                { passive: false },
            );

            const onTouchMove = (e) => {
                if (!e.touches || e.touches.length !== 1) return;
                const t = e.touches[0];
                if (!slideActive) {
                    if (touchHoldTimer) {
                        const moved = Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY);
                        if (moved > 10) {
                            clearTimeout(touchHoldTimer);
                            touchHoldTimer = 0;
                        }
                    }
                    return;
                }
                if (e.cancelable) e.preventDefault();
                pointerLastY = t.clientY;
                const hitIdx = resolveIdxAtClientPoint(t.clientX, t.clientY);
                if (hitIdx >= 0) {
                    applySlideRange(hitIdx);
                }
            };

            const onTouchEnd = () => {
                if (touchHoldTimer) {
                    clearTimeout(touchHoldTimer);
                    touchHoldTimer = 0;
                }
                if (slideActive) {
                    finishSlideSession();
                }
            };

            window.addEventListener('mousemove', onMouseMove);
            window.addEventListener('mouseup', onMouseUp);
            listEl.addEventListener('touchmove', onTouchMove, { passive: false });
            window.addEventListener('touchend', onTouchEnd);
            window.addEventListener('touchcancel', onTouchEnd);

            cleanupSlideListeners = () => {
                finishSlideSession();
                window.removeEventListener('mousemove', onMouseMove);
                window.removeEventListener('mouseup', onMouseUp);
                window.removeEventListener('touchend', onTouchEnd);
                window.removeEventListener('touchcancel', onTouchEnd);
            };
        }

        const swipeModeBtn = modal.querySelector('[data-role="toggle-swipe-mode"]');
        swipeModeBtn?.addEventListener('click', () => {
            fullAreaSwipeMode = !fullAreaSwipeMode;
            swipeModeBtn.classList.toggle('chip-active', fullAreaSwipeMode);
            listEl.classList.toggle('force-touch-swipe', fullAreaSwipeMode);
        });

        modal.querySelector('[data-role="fill-range"]')?.addEventListener('click', () => {
            if (selectedIndices.size < 2) {
                toastr.info('请先点选一头一尾两个段落，即可一键补齐中间所有段落', '区间补齐');
                return;
            }
            const sorted = [...selectedIndices].sort((a, b) => a - b);
            const lo = sorted[0];
            const hi = sorted[sorted.length - 1];
            for (let i = lo; i <= hi; i++) {
                selectedIndices.add(i);
            }
            syncItemSelectionDom();
        });

        modal.querySelector('[data-role="select-all"]')?.addEventListener('click', () => {
            for (let i = 0; i < itemEls.length; i++) {
                selectedIndices.add(i);
            }
            syncItemSelectionDom();
        });

        modal.querySelector('[data-role="clear-selection"]')?.addEventListener('click', () => {
            selectedIndices.clear();
            lastClickedAnchorIdx = null;
            syncItemSelectionDom();
        });
    }

    updateStatus();

    const deleteAllTagsBtn = modal.querySelector('[data-role="delete-all-tags"]');
    deleteAllTagsBtn?.addEventListener('click', async () => {
        await openManageImageTagsModal(mesId, {
            onChanged: (remainingCount) => {
                if (remainingCount <= 0) {
                    deleteAllTagsBtn.remove();
                    modal.querySelectorAll('.st-chatu8-para-badge').forEach((el) => el.remove());
                } else {
                    deleteAllTagsBtn.textContent = remainingCount > 1 ? `🗑️ 管/删Tag (${remainingCount})` : `🗑️ 删本楼Tag (${remainingCount})`;
                }
                const freshMesText = document.querySelector(`#chat .mes[mesid="${mesId}"] .mes_text`);
                if (freshMesText) mesTextEl = freshMesText;
            },
        });
    });

    submitBtn.addEventListener('click', () => {
        let finalText = '';
        let explicitRawLine = '';
        let groupsMeta = null;
        let paraItemsMeta = null;

        if (isCustomQuoteMode) {
            finalText = preselectedText.trim();
        } else {
            const sorted = [...selectedIndices].sort((a, b) => a - b);
            if (sorted.length === 0) return;
            groupsMeta = groupContiguousIndices(sorted).map((g, gIdx) => {
                const sliceIndices = [];
                for (let i = g.start; i <= g.end; i++) sliceIndices.push(i);
                const labelRange = g.start === g.end ? `L${g.start + 1}` : `L${g.start + 1}-L${g.end + 1}`;
                return {
                    label: `组${gIdx + 1} (${labelRange})`,
                    combinedText: sliceIndices.map((idx) => paragraphs[idx].displayText).join('\n'),
                    explicitRawLine: paragraphs[g.end].rawLine,
                };
            });
            paraItemsMeta = sorted.map((idx) => ({
                label: `L${idx + 1}`,
                displayText: paragraphs[idx].displayText,
                rawLine: paragraphs[idx].rawLine,
            }));
            finalText = sorted.map((idx) => paragraphs[idx].displayText).join('\n');
            explicitRawLine = paragraphs[sorted[sorted.length - 1]].rawLine;
        }

        const opts = {
            keepExistingImages: modal.querySelector('input[data-opt="keepExistingImages"]').checked,
            useFullContext: modal.querySelector('input[data-opt="useFullContext"]').checked,
            singleImageOnly: modal.querySelector('input[data-opt="singleImageOnly"]').checked,
            lockAnchor: modal.querySelector('input[data-opt="lockAnchor"]').checked,
        };
        const extraDemand = demandInput.value.trim();

        closeModal();
        startParagraphDraw({
            mesId,
            mesTextEl,
            selectedText: finalText,
            explicitRawLine,
            selectedGroups: groupsMeta,
            selectedParagraphItems: paraItemsMeta,
            userDemand: extraDemand,
            ...opts,
        });
    });

    setTimeout(() => {
        if (isCustomQuoteMode && !isMobile) demandInput?.focus();
    }, 50);
}

// ============================================================================
// UI 3：消息操作栏按钮 & 智绘姬双击气泡注入
// ============================================================================

let activeTagManagerOverlay = null;
let inlineDelObserver = null;
let inlineDelDebounceTimer = null;

function closeTagManagerModal() {
    if (activeTagManagerOverlay) {
        activeTagManagerOverlay.remove();
        activeTagManagerOverlay = null;
    }
}

async function deleteSingleImageTagForMessage(mesId, { index = -1, targetTag = '', skipConfirm = false } = {}) {
    const idx = Number(mesId);
    if (!Number.isInteger(idx) || idx < 0 || !chat[idx]) {
        toastr.warning('未能定位到目标消息楼层。', '智绘姬·段落生图助手');
        return { removedCount: 0, remainingCount: 0 };
    }

    const msg = chat[idx];
    const oldMes = typeof msg.mes === 'string' ? msg.mes : '';
    const chatu8Settings = getChatu8Settings() || {};
    const startTag = chatu8Settings.startTag || 'image###';
    const endTag = chatu8Settings.endTag || '###';

    const totalBefore = countImageTagsInMessage(oldMes);
    if (totalBefore <= 0) {
        toastr.info(`第 #${idx} 楼当前没有 <image> 生图标签。`, '智绘姬·段落生图助手');
        return { removedCount: 0, remainingCount: 0 };
    }

    if (!skipConfirm) {
        const confirmed = window.confirm(
            '确定删除这一条 <image> 生图标签吗？\n\n正文文字和其他图片不会被改动。',
        );
        if (!confirmed) {
            return { removedCount: 0, remainingCount: totalBefore };
        }
    }

    const { cleaned, removedCount, removedNormalizedTag } = removeSingleImageTagFromMessage(oldMes, {
        index,
        targetTag,
        startTag,
        endTag,
    });

    if (removedCount <= 0) {
        toastr.warning('未能精确匹配到对应的 <image> 标签，可点楼层右上角 🗑️ 在列表中手动删除。', '智绘姬·段落生图助手');
        return { removedCount: 0, remainingCount: totalBefore };
    }

    msg.mes = cleaned;
    if (Array.isArray(msg.swipes) && typeof msg.swipe_id === 'number' && msg.swipes[msg.swipe_id] === oldMes) {
        msg.swipes[msg.swipe_id] = cleaned;
    }
    if (msg.extra && Array.isArray(msg.extra.lockedTags) && removedNormalizedTag) {
        msg.extra.lockedTags = msg.extra.lockedTags.filter(
            (entry) => normalizeTagForMatch(entry) !== removedNormalizedTag,
        );
    }

    try {
        updateMessageBlock(idx, msg);
    } catch (err) {
        console.warn(`[${EXTENSION_NAME}] 局部刷新消息失败:`, err);
    }

    try {
        await saveChatConditional();
    } catch (err) {
        console.warn(`[${EXTENSION_NAME}] 保存聊天记录失败:`, err);
    }

    const remainingCount = countImageTagsInMessage(cleaned);
    setTimeout(() => {
        injectMessageButtons();
        scheduleInlineTagDeleteButtons(40);
    }, 80);
    toastr.success(
        remainingCount > 0
            ? `已删除第 #${idx} 楼的 1 个 <image> 标签（剩余 ${remainingCount} 个）`
            : `已删除第 #${idx} 楼的最后 1 个 <image> 标签`,
        '智绘姬·段落生图助手',
    );
    return { removedCount, remainingCount };
}

async function openManageImageTagsModal(mesId, { onChanged } = {}) {
    const idx = Number(mesId);
    if (!Number.isInteger(idx) || idx < 0 || !chat[idx]) {
        toastr.warning('未能定位到目标消息楼层。', '智绘姬·段落生图助手');
        return;
    }

    const chatu8Settings = getChatu8Settings() || {};
    const startTag = chatu8Settings.startTag || 'image###';
    const endTag = chatu8Settings.endTag || '###';

    const rawMes = typeof chat[idx].mes === 'string' ? chat[idx].mes : '';
    const items = extractImageTagsInfo(rawMes, startTag, endTag);
    if (items.length === 0) {
        toastr.info(`第 #${idx} 楼当前没有 <image> 生图标签。`, '智绘姬·段落生图助手');
        return;
    }

    if (items.length === 1) {
        const removed = await deleteImageTagsForMessage(idx);
        if (removed > 0 && typeof onChanged === 'function') {
            onChanged(0);
        }
        return;
    }

    closeTagManagerModal();

    const overlay = document.createElement('div');
    overlay.id = 'st-chatu8-para-tags-overlay';
    overlay.className = 'st-chatu8-para-overlay st-chatu8-para-tags-overlay';

    const modal = document.createElement('div');
    modal.id = 'st-chatu8-para-tags-modal';
    modal.className = 'st-chatu8-para-modal st-chatu8-para-tags-modal';
    overlay.appendChild(modal);

    const renderList = () => {
        const curRaw = typeof chat[idx]?.mes === 'string' ? chat[idx].mes : '';
        const curItems = extractImageTagsInfo(curRaw, startTag, endTag);

        if (curItems.length === 0) {
            closeTagManagerModal();
            return;
        }

        const listHtml = curItems
            .map((item, i) => `
                <div class="st-chatu8-para-tag-item" data-tag-index="${item.index}">
                    <div class="st-chatu8-para-tag-meta">
                        <div class="st-chatu8-para-tag-head">
                            <span class="st-chatu8-para-tag-idx">#${i + 1}</span>
                            <span class="st-chatu8-para-tag-anchor">${item.anchorText ? `📍 ${escapeHtml(item.anchorText)}` : '（无锚点文本）'}</span>
                        </div>
                        <div class="st-chatu8-para-tag-preview">${escapeHtml(item.promptPreview || '（空生图词）')}</div>
                    </div>
                    <button type="button" class="st-chatu8-para-mini-btn danger st-chatu8-para-tag-del-one" data-tag-index="${item.index}">删除</button>
                </div>
            `)
            .join('');

        modal.innerHTML = `
            <div class="st-chatu8-para-modal-header">
                <div class="st-chatu8-para-modal-title">
                    <span>🗑️ 管理本楼生图 Tag</span>
                    <span class="st-chatu8-para-modal-subtitle">第 #${idx} 楼 · 共 ${curItems.length} 个（点单个删除仅移除该条）</span>
                </div>
                <div class="st-chatu8-para-modal-header-actions">
                    <button type="button" class="st-chatu8-para-close-btn" data-role="close-tags-modal" title="关闭">&times;</button>
                </div>
            </div>
            <div class="st-chatu8-para-modal-body st-chatu8-para-tags-body">
                <div class="st-chatu8-para-tag-list">${listHtml}</div>
            </div>
            <div class="st-chatu8-para-modal-footer">
                <span class="st-chatu8-para-selection-status">正文文字不会被改动</span>
                <div class="st-chatu8-para-footer-btns">
                    <button type="button" class="st-chatu8-para-btn cancel" data-role="close-tags-modal">关闭</button>
                    <button type="button" class="st-chatu8-para-btn danger" data-role="delete-all-tags-in-mgr">🗑️ 一键删全部 (${curItems.length})</button>
                </div>
            </div>
        `;

        modal.querySelectorAll('[data-role="close-tags-modal"]').forEach((btn) => {
            btn.addEventListener('click', closeTagManagerModal);
        });

        modal.querySelector('[data-role="delete-all-tags-in-mgr"]')?.addEventListener('click', async () => {
            const removed = await deleteImageTagsForMessage(idx);
            if (removed > 0) {
                if (typeof onChanged === 'function') onChanged(0);
                closeTagManagerModal();
            }
        });

        modal.querySelectorAll('.st-chatu8-para-tag-del-one').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const targetIdx = Number(btn.dataset.tagIndex);
                const latestRaw = typeof chat[idx]?.mes === 'string' ? chat[idx].mes : '';
                const latestItems = extractImageTagsInfo(latestRaw, startTag, endTag);
                const targetItem = latestItems.find((it) => it.index === targetIdx) || latestItems[targetIdx];
                if (!targetItem) return;

                btn.disabled = true;
                const { removedCount, remainingCount } = await deleteSingleImageTagForMessage(idx, {
                    index: targetItem.index,
                    targetTag: targetItem.pureTag,
                    skipConfirm: true,
                });
                if (removedCount > 0) {
                    if (typeof onChanged === 'function') onChanged(remainingCount);
                    if (remainingCount <= 0) {
                        closeTagManagerModal();
                    } else {
                        renderList();
                    }
                } else {
                    btn.disabled = false;
                }
            });
        });
    };

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeTagManagerModal();
    });

    renderList();
    document.body.appendChild(overlay);
    activeTagManagerOverlay = overlay;
}

function scheduleInlineTagDeleteButtons(delayMs = 180) {
    if (inlineDelDebounceTimer) {
        clearTimeout(inlineDelDebounceTimer);
    }
    inlineDelDebounceTimer = setTimeout(() => {
        inlineDelDebounceTimer = null;
        injectInlineTagDeleteButtons();
    }, delayMs);
}

function injectInlineTagDeleteButtons() {
    const settings = getSettings();
    const shouldShow = settings.enabled && settings.inlineTagDeleteEnabled !== false;

    if (!shouldShow) {
        document.querySelectorAll('#chat .st-chatu8-para-inline-del-btn').forEach((el) => el.remove());
        return;
    }

    // 清理已失去关联按钮的孤立 × 按钮（必须插在按钮前方，确保 span.previousElementSibling 仍是原版 .st-chatu8-image-button）
    document.querySelectorAll('#chat .st-chatu8-para-inline-del-btn').forEach((el) => {
        const next = el.nextElementSibling;
        if (!next || !next.matches?.('.st-chatu8-image-button')) {
            el.remove();
        }
    });

    const mesNodes = document.querySelectorAll('#chat .mes');
    for (const mes of mesNodes) {
        const mesText = mes.querySelector('.mes_text');
        if (!mesText) continue;

        const buttons = mesText.querySelectorAll('.st-chatu8-image-button');
        if (!buttons.length) continue;

        buttons.forEach((imgBtn, btnIdx) => {
            const prev = imgBtn.previousElementSibling;
            if (prev && prev.classList?.contains('st-chatu8-para-inline-del-btn')) {
                prev.dataset.btnIndex = String(btnIdx);
                return;
            }

            const delChip = document.createElement('button');
            delChip.type = 'button';
            delChip.className = 'st-chatu8-para-inline-del-btn';
            delChip.textContent = '×';
            delChip.title = '删除这一条 <image> 生图标签';
            delChip.setAttribute('aria-label', '删除这一条生图标签');
            delChip.dataset.btnIndex = String(btnIdx);

            delChip.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const curInfo = getMesInfoFromElement(mes);
                if (!curInfo) return;
                const rawLink = imgBtn.dataset.link || imgBtn.dataset.imageTag || '';
                const curIdx = Number(delChip.dataset.btnIndex);
                deleteSingleImageTagForMessage(curInfo.mesId, {
                    index: Number.isInteger(curIdx) ? curIdx : -1,
                    targetTag: rawLink,
                });
            });

            imgBtn.insertAdjacentElement('beforebegin', delChip);
        });
    }
}

async function deleteImageTagsForMessage(mesId) {
    const idx = Number(mesId);
    if (!Number.isInteger(idx) || idx < 0 || !chat[idx]) {
        toastr.warning('未能定位到目标消息楼层。', '智绘姬·段落生图助手');
        return 0;
    }

    const msg = chat[idx];
    const oldMes = typeof msg.mes === 'string' ? msg.mes : '';
    const tagCount = countImageTagsInMessage(oldMes);
    if (tagCount <= 0) {
        toastr.info(`第 #${idx} 楼当前没有 <image> 生图标签。`, '智绘姬·段落生图助手');
        return 0;
    }

    const confirmed = window.confirm(
        `确定一键删除第 #${idx} 楼的全部 ${tagCount} 个 <image> 生图标签吗？\n\n正文文字不会被改动。`,
    );
    if (!confirmed) return 0;

    const { cleaned, removedCount } = stripImageTagsFromMessage(oldMes);
    if (removedCount <= 0) return 0;

    msg.mes = cleaned;
    if (Array.isArray(msg.swipes) && typeof msg.swipe_id === 'number' && msg.swipes[msg.swipe_id] === oldMes) {
        msg.swipes[msg.swipe_id] = cleaned;
    }
    if (msg.extra && Array.isArray(msg.extra.lockedTags)) {
        msg.extra.lockedTags = [];
    }

    try {
        updateMessageBlock(idx, msg);
    } catch (err) {
        console.warn(`[${EXTENSION_NAME}] 局部刷新消息失败:`, err);
    }

    try {
        await saveChatConditional();
    } catch (err) {
        console.warn(`[${EXTENSION_NAME}] 保存聊天记录失败:`, err);
    }

    setTimeout(injectMessageButtons, 80);
    toastr.success(`已删除第 #${idx} 楼的 ${removedCount} 个 <image> 生图标签`, '智绘姬·段落生图助手');
    return removedCount;
}

function injectMessageButtons() {
    const settings = getSettings();
    const shouldShow = settings.enabled && settings.messageButtonEnabled;

    const mesNodes = document.querySelectorAll('#chat .mes');
    for (const mes of mesNodes) {
        const extraBar = mes.querySelector('.extraMesButtons');
        if (!extraBar) continue;

        const existingBtn = extraBar.querySelector('.st-chatu8-para-mes-btn');
        const existingDelBtn = extraBar.querySelector('.st-chatu8-para-del-tags-btn');
        if (!shouldShow) {
            if (existingBtn) existingBtn.remove();
            if (existingDelBtn) existingDelBtn.remove();
            continue;
        }

        const info = getMesInfoFromElement(mes);
        const tagCount = info ? countImageTagsInMessage(getMessageTextSafe(info.mesId)) : 0;

        if (tagCount > 0) {
            const delTitle = tagCount > 1
                ? `管理或删除本楼层 ${tagCount} 个生图标签（支持单个删除 / 一键全删）`
                : '删除本楼层 1 个生图标签';
            if (existingDelBtn) {
                existingDelBtn.title = delTitle;
                existingDelBtn.dataset.tagCount = String(tagCount);
            } else {
                const delBtn = document.createElement('div');
                delBtn.className = 'mes_button fa-solid fa-trash-can interactable st-chatu8-para-del-tags-btn';
                delBtn.title = delTitle;
                delBtn.dataset.tagCount = String(tagCount);
                delBtn.setAttribute('role', 'button');
                delBtn.setAttribute('tabindex', '0');

                delBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const curInfo = getMesInfoFromElement(mes);
                    if (!curInfo) return;
                    openManageImageTagsModal(curInfo.mesId);
                });

                extraBar.prepend(delBtn);
            }
        } else if (existingDelBtn) {
            existingDelBtn.remove();
        }

        if (existingBtn) continue;

        const btn = document.createElement('div');
        btn.className = 'mes_button fa-solid fa-highlighter interactable st-chatu8-para-mes-btn';
        btn.title = '智绘姬·选定段落生图';
        btn.setAttribute('role', 'button');
        btn.setAttribute('tabindex', '0');

        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const curInfo = getMesInfoFromElement(mes);
            if (!curInfo) return;
            openParagraphSelectorEntry({ mesId: curInfo.mesId, mesTextEl: curInfo.mesText });
        });

        extraBar.prepend(btn);
    }
}

function tryInjectIntoChatu8Bubble(bubble) {
    const settings = getSettings();
    if (!settings.enabled || !settings.injectChatu8Bubble) return;
    if (document.body.classList.contains('st-chatu8-para-silent-trigger')) return;
    if (!bubble || bubble.querySelector('.st-chatu8-para-bubble-btn')) return;

    const imgGenBtn = findChatu8ImageGenButtonInBubble(bubble);
    if (!imgGenBtn) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'st-chatu8-click-trigger-button st-chatu8-para-bubble-btn';
    btn.innerHTML = '<i class="fa-solid fa-highlighter"></i><span>选定段落生图</span>';

    btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();

        const targetMesText = lastTriggeredMesText;
        closeAnyOpenChatu8Bubble();

        const info = getMesInfoFromElement(targetMesText);
        if (!info) {
            toastr.warning('未能定位到目标消息楼层，请使用消息右上角的段落生图按钮。', '智绘姬·段落生图助手');
            return;
        }

        setTimeout(() => {
            openParagraphSelectorEntry({ mesId: info.mesId, mesTextEl: info.mesText });
        }, 170);
    });

    imgGenBtn.insertAdjacentElement('afterend', btn);

    if (!bubble.dataset.paraPageObserver) {
        bubble.dataset.paraPageObserver = '1';
        const pageObs = new MutationObserver(() => {
            if (!document.body.contains(bubble)) {
                pageObs.disconnect();
                return;
            }
            if (!bubble.querySelector('.st-chatu8-para-bubble-btn') && findChatu8ImageGenButtonInBubble(bubble)) {
                tryInjectIntoChatu8Bubble(bubble);
            }
        });
        pageObs.observe(bubble, { childList: true });
    }
}

function startObservers() {
    const trackMesText = (e) => {
        const info = getMesInfoFromElement(e.target);
        if (info?.mesText) {
            lastTriggeredMesText = info.mesText;
        }
    };
    document.addEventListener('dblclick', trackMesText, true);
    document.addEventListener('touchend', trackMesText, { capture: true, passive: true });

    if (bubbleObserver) bubbleObserver.disconnect();
    bubbleObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
            for (const node of m.addedNodes) {
                if (!(node instanceof Element)) continue;
                if (node.classList.contains('st-chatu8-click-trigger-bubble')) {
                    tryInjectIntoChatu8Bubble(node);
                } else if (node.classList.contains('st-chatu8-click-trigger-overlay')) {
                    const inner = node.querySelector('.st-chatu8-click-trigger-bubble');
                    if (inner) tryInjectIntoChatu8Bubble(inner);
                }
            }
        }
    });
    bubbleObserver.observe(document.body, { childList: true, subtree: false });

    const attachChatObserver = () => {
        const chatEl = document.getElementById('chat');
        if (!chatEl) {
            setTimeout(attachChatObserver, 1000);
            return;
        }
        if (chatObserver) chatObserver.disconnect();
        chatObserver = new MutationObserver(() => {
            injectMessageButtons();
            scheduleInlineTagDeleteButtons(120);
        });
        chatObserver.observe(chatEl, { childList: true });
        if (inlineDelObserver) inlineDelObserver.disconnect();
        inlineDelObserver = new MutationObserver((mutations) => {
            let relevant = false;
            for (const m of mutations) {
                for (const n of m.addedNodes) {
                    if (n instanceof Element && !n.classList.contains('st-chatu8-para-inline-del-btn')) {
                        if (n.matches('.st-chatu8-image-button') || n.querySelector?.('.st-chatu8-image-button')) {
                            relevant = true;
                            break;
                        }
                    }
                }
                if (relevant) break;
                for (const n of m.removedNodes) {
                    if (n instanceof Element && !n.classList.contains('st-chatu8-para-inline-del-btn')) {
                        if (n.matches('.st-chatu8-image-button') || n.querySelector?.('.st-chatu8-image-button')) {
                            relevant = true;
                            break;
                        }
                    }
                }
                if (relevant) break;
            }
            if (relevant) {
                scheduleInlineTagDeleteButtons(160);
            }
        });
        inlineDelObserver.observe(chatEl, { childList: true, subtree: true });
        injectMessageButtons();
        scheduleInlineTagDeleteButtons(160);
    };
    attachChatObserver();

    document.addEventListener('mouseup', scheduleSelectionBarUpdate);
    document.addEventListener('keyup', scheduleSelectionBarUpdate);
    document.addEventListener('selectionchange', scheduleSelectionBarUpdate);
    document.addEventListener('scroll', hideSelectionBar, true);
    window.addEventListener('resize', () => {
        hideSelectionBar();
        if (floatingBallEl) clampFloatingBallPosition(floatingBallEl);
        if (llmStopPillEl?.classList.contains('is-visible')) positionLlmStopPill();
    });

    initChatu8LlmAbortMonitor();

    eventSource.on(event_types.CHAT_CHANGED, () => {
        closeInlineParagraphSelect();
        closeTagManagerModal();
        hideSelectionBar();
        cleanupActiveJob('切换聊天');
        clearAllChatu8LlmTracking();
        setTimeout(injectMessageButtons, 150);
        scheduleInlineTagDeleteButtons(260);
    });
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, (renderedId) => {
        if (activeInlineSession && Number(renderedId) === activeInlineSession.mesId) {
            closeInlineParagraphSelect();
        }
        setTimeout(injectMessageButtons, 60);
        scheduleInlineTagDeleteButtons(220);
    });
    eventSource.on(event_types.USER_MESSAGE_RENDERED, (renderedId) => {
        if (activeInlineSession && Number(renderedId) === activeInlineSession.mesId) {
            closeInlineParagraphSelect();
        }
        setTimeout(injectMessageButtons, 60);
        scheduleInlineTagDeleteButtons(220);
    });
    eventSource.on(event_types.MORE_MESSAGES_LOADED, () => {
        setTimeout(injectMessageButtons, 100);
        scheduleInlineTagDeleteButtons(260);
    });
}

// ============================================================================
// 设置面板加载与同步
// ============================================================================

function syncSettingsUI() {
    const s = getSettings();
    const bindVal = (id, val) => {
        const el = document.getElementById(id);
        if (!el) return;
        if (el.type === 'checkbox') {
            el.checked = Boolean(val);
        } else {
            el.value = val ?? '';
        }
    };
    bindVal('chatu8_para_enabled', s.enabled);
    bindVal('chatu8_para_inline_mode', s.inlineReadSelectMode !== false);
    bindVal('chatu8_para_auto_check_update', s.autoCheckUpdate);
    bindVal('chatu8_para_floating_ball', s.floatingBallEnabled !== false);
    bindVal('chatu8_para_wand_menu', s.wandMenuEnabled);
    bindVal('chatu8_para_hide_complex_tabs', s.hideComplexChatu8Tabs);
    bindVal('chatu8_para_selection_bar', s.selectionBarEnabled);
    bindVal('chatu8_para_mes_button', s.messageButtonEnabled);
    bindVal('chatu8_para_inject_bubble', s.injectChatu8Bubble);
    bindVal('chatu8_para_apply_regex', s.applyChatu8Regex);
    bindVal('chatu8_para_keep_existing', s.keepExistingImages);
    bindVal('chatu8_para_full_context', s.useFullContext);
    bindVal('chatu8_para_single_image', s.singleImageOnly);
    bindVal('chatu8_para_lock_anchor', s.lockAnchor);
    bindVal('chatu8_para_prompt_template', s.promptTemplate);
}

async function loadSettingsTemplateHtml() {
    try {
        const url = new URL('./settings.html', import.meta.url);
        url.searchParams.set('v', PLUGIN_VERSION);
        const res = await fetch(url.toString(), { cache: 'no-cache' });
        if (res.ok) {
            return await res.text();
        }
    } catch {
        // 回退至相对目录请求
    }
    return await $.get(`${EXTENSION_FOLDER}/settings.html?v=${PLUGIN_VERSION}`);
}

async function initSettingsUI() {
    try {
        const html = await loadSettingsTemplateHtml();
        $('#extensions_settings2').append(html);
    } catch (err) {
        console.error(`[${EXTENSION_NAME}] 加载设置面板失败:`, err);
        return;
    }

    const s = getSettings();
    syncSettingsUI();
    applyNavFilterClass();
    syncFloatingBall();
    syncWandMenuEntry();
    renderUpdateStatusUI();

    const bindCheckbox = (id, key, onChange) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
            s[key] = el.checked;
            saveSettingsDebounced();
            if (onChange) onChange(el.checked);
        });
    };

    bindCheckbox('chatu8_para_enabled', 'enabled', () => {
        injectMessageButtons();
        if (!s.enabled) {
            closeInlineParagraphSelect();
            hideSelectionBar();
        }
    });
    bindCheckbox('chatu8_para_inline_mode', 'inlineReadSelectMode');
    bindCheckbox('chatu8_para_auto_check_update', 'autoCheckUpdate');
    bindCheckbox('chatu8_para_floating_ball', 'floatingBallEnabled', syncFloatingBall);
    bindCheckbox('chatu8_para_wand_menu', 'wandMenuEnabled', syncWandMenuEntry);
    bindCheckbox('chatu8_para_hide_complex_tabs', 'hideComplexChatu8Tabs', applyNavFilterClass);
    bindCheckbox('chatu8_para_selection_bar', 'selectionBarEnabled', () => {
        if (!s.selectionBarEnabled) hideSelectionBar();
    });
    bindCheckbox('chatu8_para_mes_button', 'messageButtonEnabled', injectMessageButtons);
    bindCheckbox('chatu8_para_inject_bubble', 'injectChatu8Bubble');
    bindCheckbox('chatu8_para_apply_regex', 'applyChatu8Regex');
    bindCheckbox('chatu8_para_keep_existing', 'keepExistingImages');
    bindCheckbox('chatu8_para_full_context', 'useFullContext');
    bindCheckbox('chatu8_para_single_image', 'singleImageOnly');
    bindCheckbox('chatu8_para_lock_anchor', 'lockAnchor');

    document.getElementById('chatu8_para_open_lite_hub')?.addEventListener('click', () => {
        launchLiteHub('quickstart', false);
    });
    document.getElementById('chatu8_para_quick_import')?.addEventListener('click', () => {
        launchLiteHub('quickstart', true);
    });
    document.getElementById('chatu8_para_open_cache_mgr')?.addEventListener('click', () => {
        launchLiteHub('cache', false);
    });
    document.getElementById('chatu8_para_quick_export')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
            await exportDesensitizedBundle({
                getChatu8Settings,
                getParaSettings: getSettings,
                pluginVersion: PLUGIN_VERSION,
            });
        } finally {
            btn.disabled = false;
        }
    });

    document.getElementById('chatu8_para_check_update')?.addEventListener('click', () => {
        checkPluginUpdate({ silent: false });
    });
    document.getElementById('chatu8_para_do_update')?.addEventListener('click', () => {
        performPluginUpdate();
    });

    const tplInput = document.getElementById('chatu8_para_prompt_template');
    if (tplInput) {
        tplInput.addEventListener('input', () => {
            s.promptTemplate = tplInput.value;
            saveSettingsDebounced();
        });
    }

    const resetBtn = document.getElementById('chatu8_para_reset_template');
    if (resetBtn) {
        resetBtn.addEventListener('click', () => {
            s.promptTemplate = DEFAULT_PROMPT_TEMPLATE;
            if (tplInput) tplInput.value = DEFAULT_PROMPT_TEMPLATE;
            saveSettingsDebounced();
            toastr.info('已恢复默认段落指令模板', '智绘姬·段落生图助手');
        });
    }
}

// ============================================================================
// 一次性精确移除「【同人】暇」预设（仅精确匹配该单条 key，绝不影响任何其他角色或数据）
// ============================================================================

const TARGET_REMOVED_CHAR_KEY = '【同人】暇';

function removeSingleXiaPresetFromChatu8(c8) {
    if (!c8 || typeof c8 !== 'object') {
        return { ready: false, changed: false, removedPreset: false, removedRefs: 0 };
    }

    let removedPreset = false;
    let removedRefs = 0;

    // 1. 精确删除 characterPresets 中的该条角色预设
    if (c8.characterPresets && typeof c8.characterPresets === 'object' &&
        Object.prototype.hasOwnProperty.call(c8.characterPresets, TARGET_REMOVED_CHAR_KEY)) {
        delete c8.characterPresets[TARGET_REMOVED_CHAR_KEY];
        removedPreset = true;
    }

    // 2. 精确清理旧版 characters 中的同名 key（若存在）
    if (c8.characters && typeof c8.characters === 'object' &&
        Object.prototype.hasOwnProperty.call(c8.characters, TARGET_REMOVED_CHAR_KEY)) {
        delete c8.characters[TARGET_REMOVED_CHAR_KEY];
        removedRefs++;
    }

    // 3. 精确移除各启用列表中的该条引用，其余条目原样保留
    const filterList = (arr) => {
        if (!Array.isArray(arr)) return arr;
        const next = arr.filter((entry) => {
            const name = typeof entry === 'string' ? entry : entry?.characterPresetName;
            if (name === TARGET_REMOVED_CHAR_KEY) {
                removedRefs++;
                return false;
            }
            return true;
        });
        return next.length === arr.length ? arr : next;
    };

    if (c8.characterEnablePresets && typeof c8.characterEnablePresets === 'object') {
        for (const preset of Object.values(c8.characterEnablePresets)) {
            if (preset && Array.isArray(preset.characters)) {
                preset.characters = filterList(preset.characters);
            }
        }
    }

    if (c8.characterCommonPresets && typeof c8.characterCommonPresets === 'object') {
        for (const preset of Object.values(c8.characterCommonPresets)) {
            if (preset && Array.isArray(preset.characters)) {
                preset.characters = filterList(preset.characters);
            }
        }
    }

    // 4. 若当前选中角色正好是被移除的这条，安全切到第一条剩余角色
    if (c8.characterPresetId === TARGET_REMOVED_CHAR_KEY) {
        const remainingKeys = c8.characterPresets && typeof c8.characterPresets === 'object'
            ? Object.keys(c8.characterPresets)
            : [];
        c8.characterPresetId = remainingKeys[0] || '';
    }

    return {
        ready: true,
        changed: removedPreset || removedRefs > 0,
        removedPreset,
        removedRefs,
    };
}

async function runOneTimeXiaPresetCleanup() {
    const s = getSettings();
    if (s.cleanupXiaPresetDone === true) return;

    const c8 = getChatu8Settings();
    const res = removeSingleXiaPresetFromChatu8(c8);
    if (!res.ready) return;

    s.cleanupXiaPresetDone = true;
    await saveAllSettings(true);

    if (res.changed) {
        console.log(`[${EXTENSION_NAME}] 已精确移除「${TARGET_REMOVED_CHAR_KEY}」预设（主条目=${res.removedPreset ? 1 : 0}，列表引用=${res.removedRefs}）`);
        if (typeof toastr !== 'undefined' && typeof toastr.info === 'function') {
            toastr.info(`已按作者要求移除「${TARGET_REMOVED_CHAR_KEY}」角色预设，其余配置未受影响`, '智绘姬助手');
        }
    }
}

// ============================================================================
// 插件入口
// ============================================================================

jQuery(async () => {
    const s = getSettings();
    try {
        const savedTheme = localStorage.getItem('chatu8_lite_theme');
        document.body.classList.toggle('st-chatu8-theme-paper', savedTheme !== 'default');
    } catch {
        document.body.classList.add('st-chatu8-theme-paper');
    }
    await initSettingsUI();
    startObservers();
    setTimeout(syncWandMenuEntry, 1200);
    flushPendingImportedKeys(saveAllSettings);
    setTimeout(() => {
        runOneTimeXiaPresetCleanup().catch((err) => {
            console.warn(`[${EXTENSION_NAME}] 一次性清理检查失败:`, err);
        });
    }, 1500);
    console.log(`[${EXTENSION_NAME}] 智绘姬·段落生图 & NAI极简前端 v${PLUGIN_VERSION} 已加载`);

    if (s.autoCheckUpdate) {
        setTimeout(() => {
            checkPluginUpdate({ silent: true });
        }, 3500);
    }
});