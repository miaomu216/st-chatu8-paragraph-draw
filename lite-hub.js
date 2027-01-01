// ============================================================================
// 智绘姬·NAI 极简前端 & 脱敏配置导入导出模块 (lite-hub.js)
// 无侵入式转接 st-chatu8：仅暴露「快速上手/配置包 · NAI绘图 · 角色服装 · LLM · 正则触发 · 图片缓存」核心板块
// ============================================================================

const SHARE_BUNDLE_MAGIC = 'st-chatu8-nai-lite-share-v1';
const PENDING_KEYS_STORAGE_KEY = 'st_chatu8_lite_pending_keys_v1';

// 1. 敏感密钥属性名匹配（递归覆盖所有嵌套档案，如 novelai_profiles / llm_profiles 等）
const SECRET_KEY_NAME_RE = new RegExp([
    '(?:^|[_-])(api[_-]?key|apikey|token|access[_-]?token|refresh[_-]?token|secret|client[_-]?secret|password|passwd|pwd|auth|authorization|credential|credentials|private[_-]?key)(?:$|[_-])',
    'novelaiApi',
    'novelai_api',
    'naiApiKey',
    'nai_api_key',
    'llm_api_key',
    'llmApiKey',
    'runninghub_apiKey',
    'banana.*key',
    'sd_auth',
    'chatu8[_-]?ai[_-]?api[_-]?key',
    'vertex.*(?:json|cred|key)',
].join('|'), 'i');

// 2. 自定义接口网址 / 反代地址属性名匹配（可选脱敏，导入时若为空绝不覆盖本地已有网址）
const URL_KEY_NAME_RE = /(?:api[_-]?url|base[_-]?url|other[_-]?site|novelaiOtherSite|proxy[_-]?url|cloudQueueUrl|sdUrl|comfyuiUrl|runninghub.*url|banana.*url)/i;

// 3. 非 NAI 绘图的第三方后端地址属性（导出分享包时顺手清空作者本地 SD/ComfyUI 局域网地址）
const NON_NAI_ENDPOINT_KEY_RE = /^(sdUrl|comfyuiUrl|runninghub.*url|st[-_]chatu8[-_]banana[-_]api[-_]url)$/i;

// 4. 常见真实 API Token 值特征匹配（即便存在未知键名或自定义 Header 字符串中也会被强制抹除）
const TOKEN_VALUE_PATTERNS = [
    /\bpst-[A-Za-z0-9_-]{12,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
    /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{8,}\b/g,
    /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{25,}|gsk_[A-Za-z0-9_-]{16,}|xai-[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{16,})\b/g,
    /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

// 5. 大体积嵌入媒体 Base64 匹配（默认关闭剥离以保留角色与服装预览图；仅当分享包过大用户主动勾选时才剥离）
const HEAVY_DATA_URI_RE = /^data:(?:image|audio|video|application\/octet-stream)[^,]{0,80};base64,[A-Za-z0-9+/=\s]{4096,}$/i;

// 模块分类排除正则（仅当作者在导出时主动取消勾选某板块时才排除对应字段）
const MODULE_KEY_MATCHERS = {
    nai: /(?:novelai|nai[345]?|yushe|fixedPrompt|negativePrompt|AQT|UCP|Schedule|cfg_rescale|prompt_replace|vibe|CharRef|addFurry)/i,
    character: /(?:^char_|character|outfit|banana_char|injection_template)/i,
    llm: /(?:llm|test_context|preset_entries|custom_tool|tail_messages|tagthink|history_keep_image|request_type)/i,
    regex: /(?:regex|word_replace|wordReplace|gesture|demand_profile|default.*demand|imageGenDemand|clickTrigger)/i,
};

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function looksLikeSecretKeyName(key) {
    return SECRET_KEY_NAME_RE.test(String(key || ''));
}

export function looksLikeSecretValue(val) {
    if (typeof val !== 'string' || val.length < 12) return false;
    return TOKEN_VALUE_PATTERNS.some((re) => {
        re.lastIndex = 0;
        return re.test(val);
    });
}

function isVertexCredentialObject(obj) {
    return Boolean(
        obj
        && typeof obj === 'object'
        && !Array.isArray(obj)
        && (typeof obj.private_key === 'string' || obj.type === 'service_account'),
    );
}

/**
 * 对智绘姬配置对象执行四层深度脱敏（100% 剔除 NAI 密钥、LLM 密钥、Vertex 凭据与各类 Token）
 */
export function sanitizeChatu8ConfigForShare(rawChatu8Settings, {
    liveSecrets = [],
    scrubCustomUrls = false,
    stripHeavyMedia = false,
    includeModules = { nai: true, character: true, llm: true, regex: true },
} = {}) {
    const clone = JSON.parse(JSON.stringify(rawChatu8Settings || {}));
    const validLiveSecrets = liveSecrets
        .map((s) => String(s || '').trim())
        .filter((s) => s.length >= 6);

    let scrubbedSecretCount = 0;
    let scrubbedUrlCount = 0;
    let strippedMediaCount = 0;

    // 剥离本地酒馆服务端图片路径映射表与生图缓存索引/日志（本地 /user/images/... 路径在其他设备上不存在，且会阻断读取 IndexedDB 并拖慢保存）
    delete clone.configImageStorage;
    delete clone.jiuguanStorage;
    delete clone.logState;

    for (const key of Object.keys(clone)) {
        if (!includeModules.nai && MODULE_KEY_MATCHERS.nai.test(key)) {
            delete clone[key];
            continue;
        }
        if (!includeModules.character && MODULE_KEY_MATCHERS.character.test(key)) {
            delete clone[key];
            continue;
        }
        if (!includeModules.llm && MODULE_KEY_MATCHERS.llm.test(key)) {
            delete clone[key];
            continue;
        }
        if (!includeModules.regex && MODULE_KEY_MATCHERS.regex.test(key)) {
            delete clone[key];
        }
    }

    const scrubStringValue = (str) => {
        let out = str;
        let touched = false;

        for (const secret of validLiveSecrets) {
            if (out.includes(secret)) {
                out = out.split(secret).join('');
                touched = true;
            }
        }
        for (const pattern of TOKEN_VALUE_PATTERNS) {
            pattern.lastIndex = 0;
            if (pattern.test(out)) {
                pattern.lastIndex = 0;
                out = out.replace(pattern, '');
                touched = true;
            }
        }
        if (touched) {
            scrubbedSecretCount++;
        }
        return out;
    };

    const walk = (node) => {
        if (!node || typeof node !== 'object') return node;

        if (Array.isArray(node)) {
            for (let i = 0; i < node.length; i++) {
                const item = node[i];
                if (typeof item === 'string') {
                    if (stripHeavyMedia && HEAVY_DATA_URI_RE.test(item.trim())) {
                        node[i] = '';
                        strippedMediaCount++;
                    } else {
                        node[i] = scrubStringValue(item);
                    }
                } else if (item && typeof item === 'object') {
                    if (isVertexCredentialObject(item)) {
                        node[i] = null;
                        scrubbedSecretCount++;
                    } else {
                        walk(item);
                    }
                }
            }
            return node;
        }

        for (const [key, val] of Object.entries(node)) {
            if (looksLikeSecretKeyName(key)) {
                if (val !== '' && val !== null && val !== undefined) {
                    scrubbedSecretCount++;
                }
                node[key] = typeof val === 'object' && val !== null ? null : '';
                continue;
            }

            if (isVertexCredentialObject(val)) {
                node[key] = null;
                scrubbedSecretCount++;
                continue;
            }

            if (NON_NAI_ENDPOINT_KEY_RE.test(key) || (scrubCustomUrls && URL_KEY_NAME_RE.test(key))) {
                if (typeof val === 'string' && val.trim() !== '') {
                    node[key] = '';
                    scrubbedUrlCount++;
                }
                continue;
            }

            if (typeof val === 'string') {
                if (stripHeavyMedia && HEAVY_DATA_URI_RE.test(val.trim())) {
                    node[key] = '';
                    strippedMediaCount++;
                } else {
                    node[key] = scrubStringValue(val);
                }
                continue;
            }

            if (val && typeof val === 'object') {
                walk(val);
            }
        }
        return node;
    };

    walk(clone);

    if (includeModules.nai) {
        if ('mode' in clone || Object.keys(clone).length > 0) {
            clone.mode = 'novelai';
        }
        if ('videoChannel' in clone) {
            clone.videoChannel = 'none';
        }
    }

    return {
        sanitized: clone,
        stats: {
            scrubbedSecretCount,
            scrubbedUrlCount,
            strippedMediaCount,
        },
    };
}

const BLOCKED_IMPORT_CHAR_KEY = '【同人】暇';

function stripBlockedCharFromIncoming(incoming) {
    if (!incoming || typeof incoming !== 'object') return;
    if (incoming.characterPresets && typeof incoming.characterPresets === 'object' &&
        Object.prototype.hasOwnProperty.call(incoming.characterPresets, BLOCKED_IMPORT_CHAR_KEY)) {
        delete incoming.characterPresets[BLOCKED_IMPORT_CHAR_KEY];
    }
    if (incoming.characters && typeof incoming.characters === 'object' &&
        Object.prototype.hasOwnProperty.call(incoming.characters, BLOCKED_IMPORT_CHAR_KEY)) {
        delete incoming.characters[BLOCKED_IMPORT_CHAR_KEY];
    }
    const filterArr = (arr) => {
        if (!Array.isArray(arr)) return arr;
        return arr.filter((entry) => {
            const name = typeof entry === 'string' ? entry : entry?.characterPresetName;
            return name !== BLOCKED_IMPORT_CHAR_KEY;
        });
    };
    if (incoming.characterEnablePresets && typeof incoming.characterEnablePresets === 'object') {
        for (const preset of Object.values(incoming.characterEnablePresets)) {
            if (preset && Array.isArray(preset.characters)) {
                preset.characters = filterArr(preset.characters);
            }
        }
    }
    if (incoming.characterCommonPresets && typeof incoming.characterCommonPresets === 'object') {
        for (const preset of Object.values(incoming.characterCommonPresets)) {
            if (preset && Array.isArray(preset.characters)) {
                preset.characters = filterArr(preset.characters);
            }
        }
    }
    if (incoming.characterPresetId === BLOCKED_IMPORT_CHAR_KEY) {
        delete incoming.characterPresetId;
    }
}

const RECOGNIZED_CHATU8_CONFIG_KEYS = [
    'characterPresets',
    'outfitPresets',
    'characterEnablePresets',
    'characterCommonPresets',
    'outfitEnablePresets',
    'yushe',
    'novelai_profiles',
    'llm_profiles',
    'test_context_profiles',
    'regex_profiles',
    'word_replacement_profiles',
    'demand_profiles',
    'personaProfiles',
    'vibePresets',
    'vibeGroups',
    'charRefPresets',
    'charRefGroups',
    'preciseCharRefGroups',
    'characters',
    'outfits',
];

export function hasRecognizedChatu8ConfigSection(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    return RECOGNIZED_CHATU8_CONFIG_KEYS.some((key) => (
        Object.prototype.hasOwnProperty.call(obj, key)
        && obj[key] !== null
        && obj[key] !== undefined
        && typeof obj[key] === 'object'
    ));
}

let activeReloadCountdownState = null;

function clearActiveReloadCountdownPopup() {
    if (!activeReloadCountdownState) return;
    if (activeReloadCountdownState.tickTimer) {
        clearInterval(activeReloadCountdownState.tickTimer);
    }
    if (activeReloadCountdownState.reloadTimer) {
        clearTimeout(activeReloadCountdownState.reloadTimer);
    }
    if (activeReloadCountdownState.dismissTimer) {
        clearTimeout(activeReloadCountdownState.dismissTimer);
    }
    if (activeReloadCountdownState.el?.parentNode) {
        activeReloadCountdownState.el.remove();
    }
    activeReloadCountdownState = null;
}

function showCancellableReloadPopup({
    restoredImgCount = 0,
    delaySeconds = 5,
    onTick = null,
    onCancel = null,
} = {}) {
    clearActiveReloadCountdownPopup();

    const safeSeconds = Math.max(1, Math.floor(Number(delaySeconds) || 5));
    let remaining = safeSeconds;
    let cancelled = false;

    const restoredTip = restoredImgCount > 0 ? `（已还原 ${restoredImgCount} 张预览图）` : '';

    const el = document.createElement('div');
    el.id = 'st-chatu8-lite-reload-popup';
    el.className = 'st-chatu8-lite-reload-popup';
    el.setAttribute('role', 'alert');
    el.innerHTML = `
        <div class="st-chatu8-lite-reload-popup-row">
            <span class="st-chatu8-lite-reload-popup-icon" data-role="icon">✅</span>
            <div class="st-chatu8-lite-reload-popup-body">
                <div class="st-chatu8-lite-reload-popup-title" data-role="title">配置导入并保存成功${escapeHtml(restoredTip)}</div>
                <div class="st-chatu8-lite-reload-popup-desc" data-role="desc">将在 <b data-role="sec">${remaining}</b> 秒后自动刷新页面以完整加载新配置</div>
                <div class="st-chatu8-lite-reload-popup-hint" data-role="hint">点击此弹窗可取消自动刷新</div>
            </div>
        </div>
        <div class="st-chatu8-lite-reload-popup-bar"><div class="st-chatu8-lite-reload-popup-bar-fill" style="animation-duration:${safeSeconds}s"></div></div>
    `;
    document.body.appendChild(el);

    const state = {
        el,
        tickTimer: null,
        reloadTimer: null,
        dismissTimer: null,
    };
    activeReloadCountdownState = state;

    const iconEl = el.querySelector('[data-role="icon"]');
    const titleEl = el.querySelector('[data-role="title"]');
    const descEl = el.querySelector('[data-role="desc"]');
    const hintEl = el.querySelector('[data-role="hint"]');
    const secEl = el.querySelector('[data-role="sec"]');

    const cancelReload = () => {
        if (cancelled) {
            clearActiveReloadCountdownPopup();
            return;
        }
        cancelled = true;
        if (state.tickTimer) {
            clearInterval(state.tickTimer);
            state.tickTimer = null;
        }
        if (state.reloadTimer) {
            clearTimeout(state.reloadTimer);
            state.reloadTimer = null;
        }
        el.classList.add('is-cancelled');
        if (iconEl) iconEl.textContent = '🛑';
        if (titleEl) titleEl.textContent = '已取消自动刷新';
        if (descEl) descEl.textContent = `配置已安全保存${restoredTip}，稍后手动刷新酒馆即可完整生效`;
        if (hintEl) hintEl.textContent = '再次点击可关闭此提示';
        if (typeof onCancel === 'function') onCancel();
        state.dismissTimer = setTimeout(() => {
            if (activeReloadCountdownState === state) {
                clearActiveReloadCountdownPopup();
            }
        }, 3500);
    };

    el.addEventListener('click', cancelReload);

    if (typeof onTick === 'function') onTick(remaining);

    state.tickTimer = setInterval(() => {
        if (cancelled) return;
        remaining = Math.max(0, remaining - 1);
        if (secEl) secEl.textContent = String(remaining);
        if (remaining > 0 && typeof onTick === 'function') {
            onTick(remaining);
        }
    }, 1000);

    state.reloadTimer = setTimeout(() => {
        if (cancelled) return;
        clearActiveReloadCountdownPopup();
        location.reload();
    }, safeSeconds * 1000);

    return { cancel: cancelReload };
}

/**
 * 将导入的配置包安全合并进本地智绘姬配置（严格保留本地已填好的密钥与非空反代地址）
 */
export function mergeImportedChatu8Config(targetChatu8Settings, incomingChatu8Settings, {
    mergeMode = 'merge',
} = {}) {
    if (!targetChatu8Settings || typeof targetChatu8Settings !== 'object') {
        return { preservedSecretCount: 0 };
    }
    if (!incomingChatu8Settings || typeof incomingChatu8Settings !== 'object') {
        return { preservedSecretCount: 0 };
    }

    stripBlockedCharFromIncoming(incomingChatu8Settings);

    let preservedSecretCount = 0;

    const containsAnyLocalSecret = (obj) => {
        if (!obj || typeof obj !== 'object') return false;
        for (const [k, v] of Object.entries(obj)) {
            if (typeof v === 'string' && v.trim() && (looksLikeSecretKeyName(k) || looksLikeSecretValue(v))) {
                return true;
            }
            if (v && typeof v === 'object' && containsAnyLocalSecret(v)) {
                return true;
            }
        }
        return false;
    };

    const mergeNode = (target, source, depth = 0) => {
        for (const [key, incomingVal] of Object.entries(source)) {
            const existingVal = target[key];
            const isSecretProp = looksLikeSecretKeyName(key) || looksLikeSecretValue(existingVal);
            const isUrlProp = URL_KEY_NAME_RE.test(key);

            const incomingIsEmpty = incomingVal === '' || incomingVal === null || incomingVal === undefined;
            const existingHasContent = typeof existingVal === 'string'
                ? existingVal.trim().length > 0
                : Boolean(existingVal);

            if (incomingIsEmpty && existingHasContent && (isSecretProp || isUrlProp)) {
                if (isSecretProp) preservedSecretCount++;
                continue;
            }

            const bothPlainObjects = existingVal
                && incomingVal
                && typeof existingVal === 'object'
                && typeof incomingVal === 'object'
                && !Array.isArray(existingVal)
                && !Array.isArray(incomingVal);

            if (bothPlainObjects) {
                if (mergeMode === 'replace' && depth === 0 && !containsAnyLocalSecret(existingVal)) {
                    target[key] = JSON.parse(JSON.stringify(incomingVal));
                } else {
                    mergeNode(existingVal, incomingVal, depth + 1);
                }
                continue;
            }

            target[key] = incomingVal !== null && typeof incomingVal === 'object'
                ? JSON.parse(JSON.stringify(incomingVal))
                : incomingVal;
        }
    };

    const prevJiuguanchucun = targetChatu8Settings.jiuguanchucun;
    mergeNode(targetChatu8Settings, incomingChatu8Settings, 0);
    if (prevJiuguanchucun !== undefined) {
        targetChatu8Settings.jiuguanchucun = prevJiuguanchucun;
    }
    return { preservedSecretCount };
}

// ============================================================================
// st-chatu8 原生后台 DOM 静默转接桥
// ============================================================================

const TAB_SENTINELS = {
    main: '#mode, #scriptEnabled',
    novelai: '#novelaimode, #novelaiApi',
    llm: '#ch-llm_api_url, #ch-llm_profile_select',
    character: '#character_preset_id, #outfit_preset_id',
    regex: '#ch-regex-profile-select, #ch-regex-text-editor',
};

let backendTabQueue = Promise.resolve();

function isBackendDomMounted() {
    return Boolean(document.getElementById('st-chatu8-settings'));
}

function queryContentRoot() {
    return document.querySelector('#st-chatu8-settings .st-chatu8-content');
}

function withChatu8BackendTab(tabName, taskFn) {
    const run = async () => {
        const root = document.getElementById('st-chatu8-settings');
        const contentEl = queryContentRoot();
        const sentinel = TAB_SENTINELS[tabName];
        if (!root || !contentEl || !sentinel) {
            return null;
        }

        const modalEl = document.getElementById('ch-settings-modal');
        const wasModalHidden = !modalEl || modalEl.style.display === 'none' || getComputedStyle(modalEl).display === 'none';

        if (wasModalHidden) {
            document.body.classList.add('st-chatu8-lite-bg-sync');
        }

        try {
            const navBtn = root.querySelector(`.st-chatu8-nav [data-tab="${tabName}"]`);
            const targetPane = document.getElementById(`st-chatu8-tab-${tabName}`);
            const isTabActive = navBtn
                ? navBtn.classList.contains('active')
                : Boolean(targetPane && targetPane.classList.contains('active'));

            if (!contentEl.querySelector(sentinel) || !isTabActive) {
                if (navBtn) {
                    navBtn.click();
                }

                const deadline = Date.now() + 1800;
                while (Date.now() < deadline) {
                    if (contentEl.querySelector(sentinel)) break;
                    await delay(14);
                }
                await delay(12);
            }

            if (!contentEl.querySelector(sentinel)) {
                return null;
            }

            // 仅在访问 novelai 页签时等待智绘姬异步填充预设下拉，避免拖慢角色/LLM/正则等其他页签
            if (tabName === 'novelai') {
                const yusheSelectEl = document.getElementById('yusheid_novelai');
                if (yusheSelectEl && yusheSelectEl.options.length === 0) {
                    const hydrateDeadline = Date.now() + 4500;
                    while (Date.now() < hydrateDeadline) {
                        if (yusheSelectEl.options.length > 0) break;
                        await delay(30);
                    }
                    await delay(12);
                }
            }

            return await taskFn(contentEl);
        } finally {
            if (wasModalHidden) {
                if (modalEl && modalEl.style.display !== 'none') {
                    modalEl.style.display = 'none';
                }
                document.body.classList.remove('st-chatu8-lite-bg-sync');
            }
        }
    };

    const next = backendTabQueue.then(run, run);
    backendTabQueue = next.catch(() => null);
    return next;
}

function readInput(id, fallback = '') {
    const el = document.getElementById(id);
    if (!el) return fallback;
    if (el.type === 'checkbox') return Boolean(el.checked);
    return el.value ?? fallback;
}

function readPhotoPreviewState(imgId) {
    const img = document.getElementById(imgId);
    if (!img) return { hasImage: false, src: '' };
    const rawSrc = (img.getAttribute('src') || '').trim();
    const hidden = img.style.display === 'none';
    const hasImage = Boolean(rawSrc) && !hidden;
    return { hasImage, src: hasImage ? img.src || rawSrc : '' };
}

function readNaiQuotaState() {
    const panel = document.getElementById('novelaiQuotaPanel');
    if (!panel) {
        return {
            visible: false,
            tierName: '--',
            statusText: '有效',
            isWarnStatus: false,
            refreshTime: '',
            v5Visible: true,
            v5Percent: '--',
            v5Refill: '',
            v5Width: '0%',
            v5BarBg: '',
            anlasTotal: '--',
            anlasFixed: '套餐: --',
            anlasPurchased: '充值: --',
        };
    }

    const visible = panel.style.display !== 'none';
    const tierName = (document.getElementById('novelaiQuotaTierName')?.textContent || '--').trim() || '--';
    const badgeEl = document.getElementById('novelaiQuotaStatusBadge');
    const statusText = (badgeEl?.textContent || '有效').trim() || '有效';
    const badgeCls = (badgeEl?.className || '').toLowerCase();
    const isWarnStatus =
        /inactive|expired|error|warn|none|free/.test(badgeCls) ||
        /未|过期|失效|失败|无|异常/.test(statusText);
    const refreshTime = (document.getElementById('novelaiQuotaRefreshTime')?.textContent || '').trim();

    const v5Sec = panel.querySelector('.st-chatu8-quota-v5-section');
    const v5Visible = v5Sec ? v5Sec.style.display !== 'none' : true;
    const v5Percent = (document.getElementById('novelaiV5PercentNum')?.textContent || '--').trim() || '--';
    const v5Refill = (document.getElementById('novelaiV5RefillInfo')?.textContent || '').trim();
    const barEl = document.getElementById('novelaiV5ProgressBar');
    const pctNum = parseFloat(v5Percent);
    const v5Width =
        barEl?.style?.width ||
        (Number.isFinite(pctNum) ? `${Math.max(0, Math.min(100, pctNum))}%` : '0%');
    const v5BarBg = barEl?.style?.background || barEl?.style?.backgroundColor || '';

    const anlasTotal = (document.getElementById('novelaiAnlasTotal')?.textContent || '--').trim() || '--';
    const anlasFixed = (document.getElementById('novelaiAnlasFixed')?.textContent || '套餐: --').trim() || '套餐: --';
    const anlasPurchased = (document.getElementById('novelaiAnlasPurchased')?.textContent || '充值: --').trim() || '充值: --';

    return {
        visible,
        tierName,
        statusText,
        isWarnStatus,
        refreshTime,
        v5Visible,
        v5Percent,
        v5Refill,
        v5Width,
        v5BarBg,
        anlasTotal,
        anlasFixed,
        anlasPurchased,
    };
}

function readSelect(id) {
    const el = document.getElementById(id);
    if (!el || el.tagName !== 'SELECT') {
        return { value: '', options: [] };
    }
    const options = [...el.options].map((opt) => ({
        value: opt.value,
        label: (opt.textContent || opt.value || '').trim(),
        selected: opt.selected || opt.value === el.value,
    }));
    return { value: el.value ?? '', options };
}

function writeInput(id, val) {
    const el = document.getElementById(id);
    if (!el) return false;
    if (el.type === 'checkbox') {
        const next = Boolean(val);
        if (el.checked === next) return true;
        el.checked = next;
    } else {
        const next = String(val ?? '');
        if (el.value === next) return true;
        el.value = next;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
}

function renderOptionsHtml(selectSnap, emptyLabel = '（暂无可选项）') {
    if (!selectSnap || !Array.isArray(selectSnap.options) || selectSnap.options.length === 0) {
        return `<option value="">${escapeHtml(emptyLabel)}</option>`;
    }
    return selectSnap.options
        .map((opt) => {
            const isSel = opt.selected || (selectSnap.value !== undefined && selectSnap.value !== '' && opt.value === selectSnap.value);
            return `<option value="${escapeHtml(opt.value)}" ${isSel ? 'selected' : ''}>${escapeHtml(opt.label || opt.value)}</option>`;
        })
        .join('');
}

/**
 * 监听用户在极简面板中的真实手动输入，标记 data-user-dirty="1"
 * 杜绝未编辑字段（如尚未完成异步水合的空框）反向覆盖智绘姬原有画师串或预设！
 */
function attachDirtyTracking(container, bindAttrName) {
    container.querySelectorAll(`[${bindAttrName}]`).forEach((el) => {
        const markDirty = () => {
            el.dataset.userDirty = '1';
        };
        el.addEventListener('input', markDirty);
        if (el.type === 'checkbox' || el.tagName === 'SELECT') {
            el.addEventListener('change', markDirty);
        }
    });
}

/**
 * 在点击保存/生图/查询按钮前，仅把用户真正手动修改过且尚未同步完的字段刷入智绘姬后台 DOM
 */
export function flushBoundInputsToBackend(container, bindAttrName, skipIds = new Set(), allowedIds = null) {
    container.querySelectorAll(`[${bindAttrName}]`).forEach((el) => {
        if (el.disabled || el.dataset.userDirty !== '1') return;
        const id = el.getAttribute(bindAttrName);
        if (!id || skipIds.has(id)) return;
        if (allowedIds && !allowedIds.has(id)) return;
        if (el.tagName === 'SELECT' && el.dataset.rerenderOnChange) return;
        const val = el.type === 'checkbox' ? el.checked : el.value;
        writeInput(id, val);
        delete el.dataset.userDirty;
    });
}

/**
 * 将换行分隔的角色/服装名单解析为去空白的有效条目数组（保留名称内的 | 别名与空格）
 */
// ============================================================================
// 多形态 / 互斥平行角色分组与一键切换工具（完全独立存于本插件设置，不改动原版预设）
// ============================================================================

const variantThumbCache = new Map();
const liteTabSnapCache = new Map();
let hasNormalizedCharPhotosOnce = false;
let activeVariantPopoverEl = null;

function hideVariantPreviewPopover() {
    if (activeVariantPopoverEl) {
        activeVariantPopoverEl.remove();
        activeVariantPopoverEl = null;
    }
}

function showVariantPreviewPopover(anchorEl, dataUrl, titleText) {
    if (!anchorEl || !dataUrl) return;
    hideVariantPreviewPopover();

    const pop = document.createElement('div');
    pop.className = 'st-chatu8-lite-variant-popover';
    pop.innerHTML = `
        <img class="st-chatu8-lite-variant-popover-img" src="${escapeHtml(dataUrl)}" alt="${escapeHtml(titleText)}" />
        <div class="st-chatu8-lite-variant-popover-name">${escapeHtml(titleText)}</div>
    `;
    document.body.appendChild(pop);
    activeVariantPopoverEl = pop;

    const rect = anchorEl.getBoundingClientRect();
    const popW = pop.offsetWidth || 196;
    const popH = pop.offsetHeight || 260;
    const vw = window.innerWidth || 360;
    const vh = window.innerHeight || 640;

    let left = rect.left + rect.width / 2 - popW / 2;
    left = Math.max(10, Math.min(vw - popW - 10, left));

    let top = rect.top - popH - 10;
    if (top < 10) {
        top = rect.bottom + 10;
    }
    if (top + popH > vh - 10) {
        top = Math.max(10, vh - popH - 10);
    }

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
}

export function getVariantBaseName(key) {
    return String(key || '')
        .replace(/^【[^】]+】/, '')
        .replace(/[（(][^）)]*[）)]/g, '')
        .trim();
}

export function getVariantShortLabel(memberKey, groupName, allMembers = []) {
    const raw = String(memberKey || '').trim();
    const prefixMatch = raw.match(/^【([^】]+)】/);
    const prefix = prefixMatch ? prefixMatch[1].trim() : '';
    const withoutPrefix = raw.replace(/^【[^】]+】/, '').trim();
    const safeGroupName = String(groupName || '').trim();

    let body = withoutPrefix;
    if (safeGroupName && !safeGroupName.includes('/') && !safeGroupName.includes('、')) {
        if (body === safeGroupName) {
            body = '';
        } else if (body.startsWith(safeGroupName)) {
            body = body.slice(safeGroupName.length).trim();
        } else if (body.endsWith(safeGroupName)) {
            body = body.slice(0, body.length - safeGroupName.length).trim();
        } else if (body.includes(safeGroupName)) {
            body = body.replace(safeGroupName, '').trim();
        }
    }

    body = body
        .replace(/^[（(]/, '')
        .replace(/[）)]$/, '')
        .replace(/[）)][（(]/g, '·')
        .replace(/[（）()]/g, '·')
        .replace(/·+/g, '·')
        .replace(/^·|·$/g, '')
        .trim();

    // 检查是否存在去掉前缀后同名的成员，若有则保留系列前缀（如 斗2 / 斗3）
    const baseOf = (k) => String(k || '').replace(/^【[^】]+】/, '').trim();
    const myNoPrefix = baseOf(raw);
    const hasPrefixCollision = allMembers.some((other) => other !== raw && baseOf(other) === myNoPrefix);

    if (!body) {
        return hasPrefixCollision && prefix ? prefix : '默认';
    }
    return hasPrefixCollision && prefix ? `${prefix}·${body}` : body;
}

export function computeEffectiveVariantGroups(characterPresets = {}, paraSettings = {}) {
    const presets = characterPresets && typeof characterPresets === 'object' ? characterPresets : {};
    const validKeys = Object.keys(presets);
    const validKeySet = new Set(validKeys);

    const rawCustom = Array.isArray(paraSettings?.charVariantGroups) ? paraSettings.charVariantGroups : [];
    const customGroups = rawCustom
        .filter((g) => g && typeof g === 'object' && typeof g.name === 'string' && g.name.trim())
        .map((g, i) => {
            const seen = new Set();
            const members = (Array.isArray(g.members) ? g.members : []).filter((m) => {
                if (typeof m !== 'string' || !validKeySet.has(m) || seen.has(m)) return false;
                seen.add(m);
                return true;
            });
            return {
                id: String(g.id || `custom_${i}_${g.name.trim()}`),
                name: g.name.trim(),
                members,
                source: 'custom',
            };
        })
        .filter((g) => g.members.length >= 2);

    const claimed = new Set();
    for (const g of customGroups) {
        for (const m of g.members) claimed.add(m);
    }

    const hiddenAutoKeys = new Set(
        Array.isArray(paraSettings?.hiddenAutoVariantKeys)
            ? paraSettings.hiddenAutoVariantKeys.filter((k) => typeof k === 'string')
            : [],
    );

    // Union-Find 自动识别：相同 nameCN 或相同去括号基础名合并为一组
    const unclaimed = validKeys.filter((k) => !claimed.has(k));
    const parent = new Map(unclaimed.map((k) => [k, k]));
    const find = (x) => {
        let r = x;
        while (parent.get(r) !== r) r = parent.get(r);
        let cur = x;
        while (parent.get(cur) !== r) {
            const next = parent.get(cur);
            parent.set(cur, r);
            cur = next;
        }
        return r;
    };
    const union = (a, b) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent.set(rb, ra);
    };

    const byNameCN = new Map();
    const byBaseName = new Map();
    for (const k of unclaimed) {
        const cn = String(presets[k]?.nameCN || '').trim();
        if (cn && cn.length >= 2) {
            if (!byNameCN.has(cn)) byNameCN.set(cn, []);
            byNameCN.get(cn).push(k);
        }
        const base = getVariantBaseName(k);
        if (base && base.length >= 2) {
            if (!byBaseName.has(base)) byBaseName.set(base, []);
            byBaseName.get(base).push(k);
        }
    }
    for (const arr of byNameCN.values()) {
        for (let i = 1; i < arr.length; i++) union(arr[0], arr[i]);
    }
    for (const arr of byBaseName.values()) {
        for (let i = 1; i < arr.length; i++) union(arr[0], arr[i]);
    }

    const clusters = new Map();
    for (const k of unclaimed) {
        const r = find(k);
        if (!clusters.has(r)) clusters.set(r, []);
        clusters.get(r).push(k);
    }

    const autoGroups = [];
    for (const members of clusters.values()) {
        if (members.length < 2) continue;
        members.sort((a, b) => a.localeCompare(b, 'zh-CN'));
        // 取最常见的非空基础名或 nameCN 作为分组名
        const baseCounts = new Map();
        for (const m of members) {
            const b = getVariantBaseName(m);
            if (b) baseCounts.set(b, (baseCounts.get(b) || 0) + 1);
        }
        const cnCounts = new Map();
        for (const m of members) {
            const cn = String(presets[m]?.nameCN || '').trim();
            if (cn) cnCounts.set(cn, (cnCounts.get(cn) || 0) + 1);
        }
        const pickTop = (map) => {
            let best = '';
            let bestN = -1;
            let bestLen = Infinity;
            for (const [label, n] of map.entries()) {
                if (n > bestN || (n === bestN && label.length < bestLen)) {
                    best = label;
                    bestN = n;
                    bestLen = label.length;
                }
            }
            return best;
        };
        const name = pickTop(cnCounts) || pickTop(baseCounts) || members[0];
        const id = `auto:${name}:${members[0]}`;
        if (hiddenAutoKeys.has(id)) continue;
        autoGroups.push({
            id,
            name,
            members,
            source: 'auto',
        });
    }

    autoGroups.sort((a, b) => {
        if (b.members.length !== a.members.length) return b.members.length - a.members.length;
        return a.name.localeCompare(b.name, 'zh-CN');
    });

    return {
        groups: [...customGroups, ...autoGroups],
        customGroups,
        autoGroups,
        hiddenAutoKeys: [...hiddenAutoKeys],
    };
}

export function applyVariantSwitchToList(currentItems, groupMembers, targetKey) {
    const items = Array.isArray(currentItems) ? currentItems.map((x) => String(x || '').trim()).filter(Boolean) : [];
    const memberSet = new Set(Array.isArray(groupMembers) ? groupMembers : []);
    if (!targetKey || !memberSet.has(targetKey)) {
        return { nextItems: items, replaced: [] };
    }

    let insertAt = -1;
    const replaced = [];
    const nextItems = [];
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (memberSet.has(it)) {
            if (insertAt === -1) insertAt = nextItems.length;
            if (it !== targetKey) replaced.push(it);
            continue;
        }
        nextItems.push(it);
    }

    if (insertAt === -1) {
        nextItems.push(targetKey);
    } else {
        nextItems.splice(insertAt, 0, targetKey);
    }

    return { nextItems, replaced };
}

export function parseEnableListItems(rawText) {
    return String(rawText || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
}

/**
 * 合并选择器候选与预设下拉候选，保证无需先手动点刷新也能直接从下拉点选启用
 */
function collectTagCandidates(primarySelectSnap, fallbackSelectSnap) {
    const seen = new Set();
    const list = [];
    const pushFrom = (snapObj) => {
        if (!snapObj || !Array.isArray(snapObj.options)) return;
        for (const opt of snapObj.options) {
            const val = String(opt?.value ?? '').trim();
            if (!val || seen.has(val)) continue;
            seen.add(val);
            list.push(val);
        }
    };
    pushFrom(primarySelectSnap);
    pushFrom(fallbackSelectSnap);
    return list;
}

export function matchesTagSearchQuery(text, rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q) return true;
    const hay = String(text || '').toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    return tokens.every((tok) => hay.includes(tok));
}

function renderTagBoxGridItemsHtml(items, itemKind = 'char', filterQuery = '') {
    const noun = itemKind === 'outfit' ? '服装' : '角色';
    if (!items.length) {
        return {
            html: `<div class="st-chatu8-lite-tag-empty">暂无已启用${noun}，从上方下拉点选或输入名称即可生成${noun}条目</div>`,
            matchedCount: 0,
        };
    }
    const trimmed = String(filterQuery || '').trim();
    const indexed = items
        .map((name, idx) => ({ name, idx }))
        .filter((entry) => matchesTagSearchQuery(entry.name, trimmed));

    if (!indexed.length) {
        return {
            html: `<div class="st-chatu8-lite-tag-empty">已启用列表中未找到包含「${escapeHtml(trimmed)}」的${noun}</div>`,
            matchedCount: 0,
        };
    }

    const iconCls = itemKind === 'outfit' ? 'fa-shirt' : 'fa-user';
    const kindCls = itemKind === 'outfit' ? 'is-outfit' : '';
    const html = indexed
        .map(
            ({ name, idx }) => `
            <div class="st-chatu8-lite-tag-box ${kindCls}">
                <div class="st-chatu8-lite-tag-box-main">
                    <span class="st-chatu8-lite-tag-box-idx">${idx + 1}</span>
                    <i class="fa-solid ${iconCls} st-chatu8-lite-tag-box-icon"></i>
                    <span class="st-chatu8-lite-tag-box-name">${escapeHtml(name)}</span>
                </div>
                <button
                    type="button"
                    class="st-chatu8-lite-tag-box-del"
                    data-tag-del-idx="${idx}"
                    title="点击移除「${escapeHtml(name)}」"
                    aria-label="移除 ${escapeHtml(name)}"
                >&times;</button>
            </div>
        `,
        )
        .join('');
    return { html, matchedCount: indexed.length };
}

function renderTagMultiPickerListHtml(candidates, activeSet, itemKind = 'char', filterQuery = '') {
    const noun = itemKind === 'outfit' ? '服装' : '角色';
    const trimmed = String(filterQuery || '').trim();
    const filtered = trimmed
        ? candidates.filter((name) => matchesTagSearchQuery(name, trimmed))
        : candidates;
    const unaddedCount = filtered.filter((name) => !activeSet.has(name)).length;
    const addedInFilteredCount = filtered.length - unaddedCount;

    const rowsHtml = [];
    if (trimmed && !candidates.some((name) => name === trimmed)) {
        const alreadyCustom = activeSet.has(trimmed);
        rowsHtml.push(`
            <button type="button" class="st-chatu8-lite-mp-item is-custom ${alreadyCustom ? 'is-selected' : ''}" data-mp-toggle="${escapeHtml(trimmed)}">
                <span class="st-chatu8-lite-mp-check">${alreadyCustom ? '<i class="fa-solid fa-check"></i>' : '<i class="fa-solid fa-plus"></i>'}</span>
                <span class="st-chatu8-lite-mp-name">${alreadyCustom ? `已添加自定义：${escapeHtml(trimmed)}` : `添加自定义${noun}：「${escapeHtml(trimmed)}」`}</span>
            </button>
        `);
    }

    if (!filtered.length && !rowsHtml.length) {
        rowsHtml.push(`<div class="st-chatu8-lite-mp-empty">候选库中未找到匹配${noun}</div>`);
    } else {
        for (const name of filtered) {
            const isSelected = activeSet.has(name);
            rowsHtml.push(`
                <button type="button" class="st-chatu8-lite-mp-item ${isSelected ? 'is-selected' : ''}" data-mp-toggle="${escapeHtml(name)}" title="点击${isSelected ? '取消' : '添加'}「${escapeHtml(name)}」">
                    <span class="st-chatu8-lite-mp-check">${isSelected ? '<i class="fa-solid fa-check"></i>' : ''}</span>
                    <span class="st-chatu8-lite-mp-name">${escapeHtml(name)}</span>
                </button>
            `);
        }
    }

    return {
        html: rowsHtml.join(''),
        filteredCount: filtered.length,
        unaddedCount,
        addedInFilteredCount,
    };
}

function renderTagBoxEditorHtml({
    listId,
    rawValue,
    candidates,
    refreshBtnId,
    itemKind = 'char',
    pickerPlaceholder = '➕ 点击批量选择...',
}) {
    const items = parseEnableListItems(rawValue);
    const activeSet = new Set(items);
    const noun = itemKind === 'outfit' ? '套服装' : '个角色';
    const nounShort = itemKind === 'outfit' ? '服装' : '角色';
    const safeCandidatesAttr = escapeHtml(JSON.stringify(candidates));
    const gridRender = renderTagBoxGridItemsHtml(items, itemKind, '');
    const mpRender = renderTagMultiPickerListHtml(candidates, activeSet, itemKind, '');
    const triggerLabel = pickerPlaceholder.replace(/^➕\s*/, '').replace(/\.{3}$/, '');

    return `
        <div class="st-chatu8-lite-tag-editor" data-tag-editor="${escapeHtml(listId)}" data-tag-kind="${escapeHtml(itemKind)}" data-candidates="${safeCandidatesAttr}">
            <textarea data-char-bind="${escapeHtml(listId)}" data-tag-box-source="1" style="display:none;">${escapeHtml(items.join('\n'))}</textarea>

            <div class="st-chatu8-lite-tag-toolbar st-chatu8-lite-tag-toolbar-compact">
                <button type="button" class="st-chatu8-lite-mp-trigger" data-mp-trigger="${escapeHtml(listId)}" aria-expanded="false">
                    <i class="fa-solid fa-square-check"></i>
                    <span>${escapeHtml(triggerLabel)}</span>
                    <span class="st-chatu8-lite-mp-badge" data-mp-badge="${escapeHtml(listId)}">${items.length}/${candidates.length}</span>
                    <i class="fa-solid fa-chevron-down st-chatu8-lite-mp-arrow"></i>
                </button>
                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="${escapeHtml(refreshBtnId)}" title="刷新候选预设列表">
                    <i class="fa-solid fa-arrows-rotate"></i>
                </button>
            </div>

            <div class="st-chatu8-lite-mp-panel" data-mp-panel="${escapeHtml(listId)}" style="display:none;">
                <div class="st-chatu8-lite-mp-head">
                    <input
                        type="search"
                        class="st-chatu8-lite-input st-chatu8-lite-mp-search"
                        data-mp-search="${escapeHtml(listId)}"
                        placeholder="🔍 搜索${nounShort}名（回车可快捷切换/添加自定义名）..."
                        autocomplete="off"
                    />
                    <button type="button" class="st-chatu8-para-mini-btn" data-mp-select-all="${escapeHtml(listId)}" style="${mpRender.unaddedCount > 0 ? '' : 'display:none;'}">
                        全选匹配 (${mpRender.unaddedCount})
                    </button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-mp-unselect-all="${escapeHtml(listId)}" style="${mpRender.addedInFilteredCount > 0 ? '' : 'display:none;'}">
                        取消匹配 (${mpRender.addedInFilteredCount})
                    </button>
                    <button type="button" class="st-chatu8-para-btn primary st-chatu8-lite-mp-done" data-mp-done="${escapeHtml(listId)}">完成</button>
                </div>
                <div class="st-chatu8-lite-mp-list" data-mp-list="${escapeHtml(listId)}">
                    ${mpRender.html}
                </div>
            </div>

            <div class="st-chatu8-lite-tag-search-row" data-tag-search-row="${escapeHtml(listId)}" style="${items.length >= 6 ? '' : 'display:none;'}">
                <i class="fa-solid fa-magnifying-glass st-chatu8-lite-tag-search-icon"></i>
                <input
                    type="text"
                    class="st-chatu8-lite-input st-chatu8-lite-tag-search-input"
                    data-tag-search="${escapeHtml(listId)}"
                    placeholder="筛选已启用的${nounShort}..."
                    autocomplete="off"
                />
                <button
                    type="button"
                    class="st-chatu8-lite-tag-search-clear"
                    data-tag-search-clear="${escapeHtml(listId)}"
                    style="display:none;"
                    title="清除筛选"
                >&times;</button>
            </div>

            <div class="st-chatu8-lite-tag-meta">
                <span>
                    已添加 <b data-tag-count="${escapeHtml(listId)}">${items.length}</b> ${noun}
                    <span class="st-chatu8-lite-tag-filter-info" data-tag-filter-info="${escapeHtml(listId)}" style="display:none;"></span>
                    <span class="st-chatu8-lite-tag-dirty-tip" data-tag-dirty="${escapeHtml(listId)}" style="display:none;">· 已修改，记得保存</span>
                </span>
                <button type="button" class="st-chatu8-lite-tag-clear-btn" data-tag-clear="${escapeHtml(listId)}" style="${items.length > 0 ? '' : 'display:none;'}">清空全部</button>
            </div>

            <div class="st-chatu8-lite-tag-grid" data-tag-grid="${escapeHtml(listId)}">
                ${gridRender.html}
            </div>
        </div>
    `;
}

function refreshTagBoxEditorDom(editorEl, { markDirty = false } = {}) {
    if (!editorEl) return;
    const listId = editorEl.dataset.tagEditor;
    const itemKind = editorEl.dataset.tagKind || 'char';
    const textarea = editorEl.querySelector(`textarea[data-char-bind="${listId}"]`);
    if (!textarea) return;

    const searchInput = editorEl.querySelector(`[data-tag-search="${listId}"]`);
    const searchRow = editorEl.querySelector(`[data-tag-search-row="${listId}"]`);
    const searchClearBtn = editorEl.querySelector(`[data-tag-search-clear="${listId}"]`);
    const filterQuery = searchInput ? searchInput.value || '' : '';
    const hasFilter = Boolean(filterQuery.trim());
    if (searchClearBtn) {
        searchClearBtn.style.display = hasFilter ? 'inline-flex' : 'none';
    }

    const items = parseEnableListItems(textarea.value);
    const activeSet = new Set(items);
    if (searchRow) {
        searchRow.style.display = items.length >= 6 || hasFilter ? '' : 'none';
    }

    let candidates = [];
    if (editorEl.dataset.candidates) {
        try {
            candidates = JSON.parse(editorEl.dataset.candidates);
        } catch {
            candidates = [];
        }
    }

    const gridRender = renderTagBoxGridItemsHtml(items, itemKind, filterQuery);
    const gridEl = editorEl.querySelector(`[data-tag-grid="${listId}"]`);
    if (gridEl) {
        gridEl.innerHTML = gridRender.html;
    }

    const countEl = editorEl.querySelector(`[data-tag-count="${listId}"]`);
    if (countEl) {
        countEl.textContent = String(items.length);
    }

    const badgeEl = editorEl.querySelector(`[data-mp-badge="${listId}"]`);
    if (badgeEl) {
        badgeEl.textContent = `${items.length}/${candidates.length}`;
    }

    // 同步更新多选批量面板内勾选状态与全选按钮计数（不关闭面板、不丢失滚动与搜索词）
    const mpListEl = editorEl.querySelector(`[data-mp-list="${listId}"]`);
    const mpSearchEl = editorEl.querySelector(`[data-mp-search="${listId}"]`);
    if (mpListEl) {
        const prevScrollTop = mpListEl.scrollTop;
        const mpQuery = mpSearchEl ? mpSearchEl.value || '' : '';
        const mpRender = renderTagMultiPickerListHtml(candidates, activeSet, itemKind, mpQuery);
        mpListEl.innerHTML = mpRender.html;
        mpListEl.scrollTop = prevScrollTop;

        const selAllBtn = editorEl.querySelector(`[data-mp-select-all="${listId}"]`);
        if (selAllBtn) {
            selAllBtn.textContent = `全选匹配 (${mpRender.unaddedCount})`;
            selAllBtn.style.display = mpRender.unaddedCount > 0 ? '' : 'none';
        }
        const unselAllBtn = editorEl.querySelector(`[data-mp-unselect-all="${listId}"]`);
        if (unselAllBtn) {
            unselAllBtn.textContent = `取消匹配 (${mpRender.addedInFilteredCount})`;
            unselAllBtn.style.display = mpRender.addedInFilteredCount > 0 ? '' : 'none';
        }
    }

    const filterInfoEl = editorEl.querySelector(`[data-tag-filter-info="${listId}"]`);
    if (filterInfoEl) {
        if (hasFilter) {
            filterInfoEl.textContent = `· 命中 ${gridRender.matchedCount} 项`;
            filterInfoEl.style.display = 'inline';
        } else {
            filterInfoEl.textContent = '';
            filterInfoEl.style.display = 'none';
        }
    }

    const clearBtn = editorEl.querySelector(`[data-tag-clear="${listId}"]`);
    if (clearBtn) {
        clearBtn.style.display = items.length > 0 && !hasFilter ? '' : 'none';
    }

    if (markDirty) {
        const dirtyEl = editorEl.querySelector(`[data-tag-dirty="${listId}"]`);
        if (dirtyEl) dirtyEl.style.display = 'inline';
    }
}

function formatByteSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * 将高分辨率原图 DataURL 在浏览器端离线缩放压缩为轻量高清 WebP/JPEG 缩略预览图（默认最长边 540px，体积缩小约 92%~96%）
 */
export async function compressImageDataUrlForShare(dataUrl, { maxSide = 600, quality = 0.78 } = {}) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        return dataUrl;
    }
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
        return dataUrl;
    }
    return await new Promise((resolve) => {
        const img = new Image();
        let settled = false;
        const finish = (res) => {
            if (settled) return;
            settled = true;
            resolve(res);
        };
        const timer = setTimeout(() => finish(dataUrl), 8000);

        img.onload = async () => {
            let canvas = null;
            let jpgCanvas = null;
            try {
                if (typeof img.decode === 'function') {
                    try {
                        await img.decode();
                    } catch {
                        // ignore decode warning if already loaded
                    }
                }
                const origW = img.naturalWidth || img.width || 0;
                const origH = img.naturalHeight || img.height || 0;
                if (!origW || !origH) {
                    clearTimeout(timer);
                    finish(dataUrl);
                    return;
                }
                const scale = Math.min(1, maxSide / Math.max(origW, origH));
                const targetW = Math.max(1, Math.round(origW * scale));
                const targetH = Math.max(1, Math.round(origH * scale));

                canvas = document.createElement('canvas');
                canvas.width = targetW;
                canvas.height = targetH;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    clearTimeout(timer);
                    finish(dataUrl);
                    return;
                }
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                ctx.drawImage(img, 0, 0, targetW, targetH);

                // 检测是否存在真实透明通道像素；普通不透明立绘统一用兼容性 100% 的 JPEG，透明立绘优先用 WebP
                let hasTransparency = false;
                if (dataUrl.startsWith('data:image/png') || dataUrl.startsWith('data:image/webp')) {
                    try {
                        const sampleData = ctx.getImageData(0, 0, Math.min(targetW, 32), Math.min(targetH, 32)).data;
                        for (let i = 3; i < sampleData.length; i += 16) {
                            if (sampleData[i] < 250) {
                                hasTransparency = true;
                                break;
                            }
                        }
                    } catch {
                        hasTransparency = false;
                    }
                }

                let compressed = '';
                if (hasTransparency) {
                    compressed = canvas.toDataURL('image/webp', quality);
                }
                if (!compressed || !compressed.startsWith('data:image/webp') || compressed.length < 160) {
                    jpgCanvas = document.createElement('canvas');
                    jpgCanvas.width = targetW;
                    jpgCanvas.height = targetH;
                    const jCtx = jpgCanvas.getContext('2d');
                    if (jCtx) {
                        jCtx.fillStyle = '#ffffff';
                        jCtx.fillRect(0, 0, targetW, targetH);
                        jCtx.drawImage(canvas, 0, 0);
                        compressed = jpgCanvas.toDataURL('image/jpeg', quality);
                    }
                }

                const commaIdx = compressed ? compressed.indexOf(',') : -1;
                const isValidCompressed =
                    compressed &&
                    compressed.startsWith('data:image/') &&
                    commaIdx > 0 &&
                    compressed.length - commaIdx - 1 >= 64;

                clearTimeout(timer);
                finish(isValidCompressed && compressed.length < dataUrl.length ? compressed : dataUrl);
            } catch {
                clearTimeout(timer);
                finish(dataUrl);
            } finally {
                // 立即释放浏览器 Canvas 显存缓冲，避免连续压缩几十个角色立绘时显存耗尽导致后续出空图
                if (canvas) {
                    canvas.width = 0;
                    canvas.height = 0;
                }
                if (jpgCanvas) {
                    jpgCanvas.width = 0;
                    jpgCanvas.height = 0;
                }
            }
        };
        img.onerror = () => {
            clearTimeout(timer);
            finish(dataUrl);
        };
        img.src = dataUrl;
    });
}

/**
 * 读取指定角色或服装预设的多张预览图列表与当前选中索引
 */
export function getPresetPhotoGalleryInfo(kind, presetName, chatu8Settings) {
    if (!presetName || !chatu8Settings || typeof chatu8Settings !== 'object') {
        return { preset: null, imageIds: [], currentIndex: 0 };
    }
    if (kind === 'char') {
        const preset = chatu8Settings.characterPresets?.[presetName];
        if (!preset || typeof preset !== 'object') {
            return { preset: null, imageIds: [], currentIndex: 0 };
        }
        const seen = new Set();
        const imageIds = [];
        if (Array.isArray(preset.photoMedia)) {
            for (const item of preset.photoMedia) {
                const id = typeof item?.id === 'string' ? item.id.trim() : '';
                if (id && !seen.has(id)) {
                    seen.add(id);
                    imageIds.push(id);
                }
            }
        }
        if (Array.isArray(preset.photoImageIds)) {
            for (const rawId of preset.photoImageIds) {
                const id = typeof rawId === 'string' ? rawId.trim() : '';
                if (id && !seen.has(id)) {
                    seen.add(id);
                    imageIds.push(id);
                }
            }
        }
        let currentIndex = 0;
        if (imageIds.length > 0) {
            if (preset.selectedPhotoId && imageIds.includes(preset.selectedPhotoId)) {
                currentIndex = imageIds.indexOf(preset.selectedPhotoId);
            } else if (Number.isInteger(preset.selectedPhotoIndex)) {
                currentIndex = Math.max(0, Math.min(imageIds.length - 1, preset.selectedPhotoIndex));
            }
        }
        return { preset, imageIds, currentIndex };
    }

    // kind === 'outfit'
    const preset = chatu8Settings.outfitPresets?.[presetName];
    if (!preset || typeof preset !== 'object') {
        return { preset: null, imageIds: [], currentIndex: 0 };
    }
    if (preset.photoImageId && (!Array.isArray(preset.photoImageIds) || preset.photoImageIds.length === 0)) {
        preset.photoImageIds = [preset.photoImageId];
        delete preset.photoImageId;
    }
    const imageIds = Array.isArray(preset.photoImageIds)
        ? preset.photoImageIds.map((id) => String(id || '').trim()).filter(Boolean)
        : [];
    const currentIndex = imageIds.length > 0
        ? Math.max(0, Math.min(imageIds.length - 1, Number.isInteger(preset.selectedPhotoIndex) ? preset.selectedPhotoIndex : 0))
        : 0;
    return { preset, imageIds, currentIndex };
}

export async function flushPendingImportedKeys(saveAllSettings) {
    let raw = null;
    try {
        raw = sessionStorage.getItem(PENDING_KEYS_STORAGE_KEY);
        if (raw) sessionStorage.removeItem(PENDING_KEYS_STORAGE_KEY);
    } catch {
        return;
    }
    if (!raw) return;

    let pending = null;
    try {
        pending = JSON.parse(raw);
    } catch {
        return;
    }
    if (!pending || (!pending.naiKey && !pending.llmKey)) return;

    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && !isBackendDomMounted()) {
        await delay(200);
    }
    if (!isBackendDomMounted()) return;

    await withChatu8BackendTab('main', () => {
        writeInput('scriptEnabled', true);
        writeInput('mode', 'novelai');
    });
    if (pending.naiKey) {
        await withChatu8BackendTab('novelai', () => {
            writeInput('novelaiApi', pending.naiKey);
        });
    }
    if (pending.llmKey || pending.llmUrl || pending.llmModel) {
        await withChatu8BackendTab('llm', async () => {
            if (pending.llmUrl) writeInput('ch-llm_api_url', pending.llmUrl);
            if (pending.llmKey) writeInput('ch-llm_api_key', pending.llmKey);
            if (pending.llmModel) writeInput('ch-llm_model_input', pending.llmModel);
            await delay(45);
            document.getElementById('ch-save_llm_profile_button')?.click();
        });
    }
    if (saveAllSettings) {
        await saveAllSettings();
    }
}

export function openOriginalChatu8Settings(targetTab = 'novelai') {
    document.body.classList.remove('st-chatu8-lite-bg-sync');
    const modalEl = document.getElementById('ch-settings-modal');
    if (!modalEl) {
        toastr.warning('未找到原版智绘姬设置窗口，请确认 st-chatu8 已正常加载。', '智绘姬·NAI 极简前端');
        return;
    }
    // 与原版 st-chatu8 showSettingsPanel() 保持一致使用 grid（配合 place-items: center），避免 flex 破坏弹窗居中与高度约束导致侧栏滚动锁死
    modalEl.style.display = 'grid';
    const layoutEl = modalEl.querySelector('.st-chatu8-settings-layout');
    const sidebarEl = modalEl.querySelector('.st-chatu8-sidebar');
    if (layoutEl) layoutEl.scrollTop = 0;
    if (sidebarEl) sidebarEl.scrollTop = 0;
    const navBtn = document.querySelector(`#st-chatu8-settings .st-chatu8-nav [data-tab="${targetTab}"]`);
    if (navBtn) {
        navBtn.click();
    }
}

async function collectLiveSecretsFromBackend() {
    const secrets = [];
    if (!isBackendDomMounted()) return secrets;

    await withChatu8BackendTab('novelai', () => {
        const k = String(readInput('novelaiApi', '')).trim();
        if (k.length >= 6) secrets.push(k);
    });
    await withChatu8BackendTab('llm', () => {
        const k = String(readInput('ch-llm_api_key', '')).trim();
        if (k.length >= 6) secrets.push(k);
    });
    const aiKey = String(readInput('chatu8-ai-api-key', '')).trim();
    if (aiKey.length >= 6) secrets.push(aiKey);

    return secrets;
}

const CHATU8_IMG_DB_NAME = 'chatu8_config_images';
const CHATU8_IMG_DB_VERSION = 2;
const CHATU8_IMG_STORE_NAME = 'config_images';
const CFG_IMG_ID_RE = /^cfgimg_[A-Za-z0-9_-]+$/;

/**
 * 双向对齐角色与服装预设的 photoMedia <-> photoImageIds 字段及当前激活项
 * 解决智绘姬新版仅写 photoMedia 而「🖼️ 可视化」弹窗只读 photoImageIds 导致看不到预览图的问题
 */
export function normalizeChatu8PresetPhotoFields(chatu8Settings, { pruneToActiveOnly = false } = {}) {
    if (!chatu8Settings || typeof chatu8Settings !== 'object') return;

    const charPresets = chatu8Settings.characterPresets;
    if (charPresets && typeof charPresets === 'object') {
        for (const [presetName, preset] of Object.entries(charPresets)) {
            if (!preset || typeof preset !== 'object') continue;
            const mediaById = new Map();
            const seen = new Set();
            const orderedIds = [];

            if (Array.isArray(preset.photoMedia)) {
                for (const item of preset.photoMedia) {
                    const id = typeof item === 'string' ? item.trim() : String(item?.id || '').trim();
                    if (!id || id.startsWith('data:') || id.startsWith('cfgfile_')) continue;
                    if (!seen.has(id)) {
                        seen.add(id);
                        orderedIds.push(id);
                    }
                    if (item && typeof item === 'object' && !mediaById.has(id)) {
                        mediaById.set(id, { ...item, id, kind: 'image' });
                    }
                }
            }
            if (Array.isArray(preset.photoImageIds)) {
                for (const rawId of preset.photoImageIds) {
                    const id = String(rawId || '').trim();
                    if (!id || id.startsWith('data:') || id.startsWith('cfgfile_')) continue;
                    if (!seen.has(id)) {
                        seen.add(id);
                        orderedIds.push(id);
                    }
                }
            }
            if (typeof preset.photoImageId === 'string' && preset.photoImageId.trim()) {
                const id = preset.photoImageId.trim();
                if (!id.startsWith('data:') && !id.startsWith('cfgfile_') && !seen.has(id)) {
                    seen.add(id);
                    orderedIds.push(id);
                }
                delete preset.photoImageId;
            }

            if (orderedIds.length === 0) {
                preset.photoMedia = [];
                preset.photoImageIds = [];
                preset.selectedPhotoId = null;
                preset.selectedPhotoIndex = 0;
                continue;
            }

            let activeIdx = 0;
            if (preset.selectedPhotoId && orderedIds.includes(preset.selectedPhotoId)) {
                activeIdx = orderedIds.indexOf(preset.selectedPhotoId);
            } else if (Number.isInteger(preset.selectedPhotoIndex)) {
                activeIdx = Math.max(0, Math.min(orderedIds.length - 1, preset.selectedPhotoIndex));
            }
            const activeId = orderedIds[activeIdx];

            if (pruneToActiveOnly) {
                const keptMedia = mediaById.get(activeId) || {
                    id: activeId,
                    kind: 'image',
                    mimeType: 'image/jpeg',
                    fileName: `${presetName || activeId}.jpg`,
                    description: '',
                };
                preset.photoMedia = [keptMedia];
                preset.photoImageIds = [activeId];
                preset.selectedPhotoId = activeId;
                preset.selectedPhotoIndex = 0;
            } else {
                preset.photoMedia = orderedIds.map(
                    (id) =>
                        mediaById.get(id) || {
                            id,
                            kind: 'image',
                            mimeType: 'image/png',
                            fileName: id,
                            description: '',
                        },
                );
                preset.photoImageIds = [...orderedIds];
                preset.selectedPhotoId = activeId;
                preset.selectedPhotoIndex = activeIdx;
            }
        }

        const charNames = Object.keys(charPresets);
        if (charNames.length > 0 && (!chatu8Settings.characterPresetId || !charPresets[chatu8Settings.characterPresetId])) {
            const withPhoto = charNames.find((n) => Array.isArray(charPresets[n]?.photoImageIds) && charPresets[n].photoImageIds.length > 0);
            chatu8Settings.characterPresetId = withPhoto || charNames[0];
        }
    }

    const outfitPresets = chatu8Settings.outfitPresets;
    if (outfitPresets && typeof outfitPresets === 'object') {
        for (const preset of Object.values(outfitPresets)) {
            if (!preset || typeof preset !== 'object') continue;
            const seen = new Set();
            const orderedIds = [];
            if (Array.isArray(preset.photoImageIds)) {
                for (const rawId of preset.photoImageIds) {
                    const id = String(rawId || '').trim();
                    if (id && !id.startsWith('data:') && !id.startsWith('cfgfile_') && !seen.has(id)) {
                        seen.add(id);
                        orderedIds.push(id);
                    }
                }
            }
            if (typeof preset.photoImageId === 'string' && preset.photoImageId.trim()) {
                const id = preset.photoImageId.trim();
                if (!id.startsWith('data:') && !id.startsWith('cfgfile_') && !seen.has(id)) {
                    seen.add(id);
                    orderedIds.push(id);
                }
                delete preset.photoImageId;
            }
            if (orderedIds.length === 0) {
                preset.photoImageIds = [];
                preset.selectedPhotoIndex = 0;
                continue;
            }
            const activeIdx = Number.isInteger(preset.selectedPhotoIndex)
                ? Math.max(0, Math.min(orderedIds.length - 1, preset.selectedPhotoIndex))
                : 0;
            const activeId = orderedIds[activeIdx];
            if (pruneToActiveOnly) {
                preset.photoImageIds = [activeId];
                preset.selectedPhotoIndex = 0;
            } else {
                preset.photoImageIds = [...orderedIds];
                preset.selectedPhotoIndex = activeIdx;
            }
        }

        const outfitNames = Object.keys(outfitPresets);
        if (outfitNames.length > 0 && (!chatu8Settings.outfitPresetId || !outfitPresets[chatu8Settings.outfitPresetId])) {
            const withPhoto = outfitNames.find((n) => Array.isArray(outfitPresets[n]?.photoImageIds) && outfitPresets[n].photoImageIds.length > 0);
            chatu8Settings.outfitPresetId = withPhoto || outfitNames[0];
        }
    }
}

/**
 * 收集脱敏后配置中引用的角色预览图、服装预览图与画师串预设预览图 ID
 * 默认 activeOnly = true：每个角色与每套服装只导出「当前选中的那 1 张封面预览图」，并同步裁剪导出副本中的多余历史图引用
 */
export function collectReferencedConfigImageIds(sanitizedConfig, { activeOnly = true, mutatePrune = false } = {}) {
    const ids = new Set();
    if (!sanitizedConfig || typeof sanitizedConfig !== 'object') return ids;

    if (mutatePrune && activeOnly) {
        normalizeChatu8PresetPhotoFields(sanitizedConfig, { pruneToActiveOnly: true });
    }

    const addId = (candidate) => {
        if (typeof candidate !== 'string') return;
        const trimmed = candidate.trim();
        if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('cfgfile_')) return;
        ids.add(trimmed);
    };

    // 1. 角色预设预览图（默认仅取当前选中的 1 张，不把同角色重绘历史全导出去）
    const charPresets = sanitizedConfig.characterPresets;
    if (charPresets && typeof charPresets === 'object') {
        for (const [charName, preset] of Object.entries(charPresets)) {
            if (!preset || typeof preset !== 'object') continue;
            if (activeOnly) {
                const info = getPresetPhotoGalleryInfo('char', charName, sanitizedConfig);
                if (info.imageIds.length > 0) {
                    addId(info.imageIds[info.currentIndex]);
                }
                addId(preset.avatarId);
            } else {
                if (Array.isArray(preset.photoMedia)) {
                    for (const item of preset.photoMedia) {
                        if (item && typeof item === 'object') addId(item.id);
                    }
                }
                if (Array.isArray(preset.photoImageIds)) {
                    preset.photoImageIds.forEach(addId);
                }
                addId(preset.selectedPhotoId);
                addId(preset.avatarId);
            }
        }
    }

    // 2. 服装预设预览图（默认仅取当前选中的 1 张）
    const outfitPresets = sanitizedConfig.outfitPresets;
    if (outfitPresets && typeof outfitPresets === 'object') {
        for (const [outfitName, preset] of Object.entries(outfitPresets)) {
            if (!preset || typeof preset !== 'object') continue;
            if (activeOnly) {
                const info = getPresetPhotoGalleryInfo('outfit', outfitName, sanitizedConfig);
                if (info.imageIds.length > 0) {
                    addId(info.imageIds[info.currentIndex]);
                }
            } else {
                if (Array.isArray(preset.photoImageIds)) {
                    preset.photoImageIds.forEach(addId);
                }
                addId(preset.photoImageId);
            }
        }
    }

    // 3. 画师串预设预览图 (yushe[*].previewImageId)
    const yushePresets = sanitizedConfig.yushe;
    if (yushePresets && typeof yushePresets === 'object') {
        for (const preset of Object.values(yushePresets)) {
            if (preset && typeof preset === 'object') {
                addId(preset.previewImageId);
                if (!activeOnly && Array.isArray(preset.photoImageIds)) {
                    preset.photoImageIds.forEach(addId);
                }
            }
        }
    }

    return ids;
}

function sniffImageMimeFromBytes(bytes, fallbackMime = 'image/png') {
    const cleanFallback =
        typeof fallbackMime === 'string' && fallbackMime.trim().toLowerCase().startsWith('image/')
            ? fallbackMime.trim().toLowerCase()
            : 'image/png';
    if (!bytes || bytes.length < 4) return null;
    // PNG: 89 50 4E 47
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return 'image/png';
    }
    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
    }
    // GIF: 47 49 46 38
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
        return 'image/gif';
    }
    // WebP: RIFF....WEBP
    if (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
    ) {
        return 'image/webp';
    }
    // 排除伪装成 cfgimg_ 的纯 JSON 文本记录（例如 { 或 [ 开头）
    if (bytes[0] === 0x7b || bytes[0] === 0x5b) {
        return null;
    }
    return cleanFallback;
}

function isArrayBufferLike(val) {
    if (!val || typeof val !== 'object') return false;
    if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) return true;
    const tag = Object.prototype.toString.call(val);
    return tag === '[object ArrayBuffer]' || tag === '[object Uint8Array]';
}

function uint8ToBase64(bytes) {
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode.apply(null, sub);
    }
    return btoa(binary);
}

function openChatu8ImageDB(timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined' || !indexedDB) {
            reject(new Error('IndexedDB 不可用'));
            return;
        }
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                reject(new Error('打开预览图数据库超时，请关闭其他酒馆标签页后重试'));
            }
        }, timeoutMs);

        const doneOk = (db) => {
            if (settled) {
                try { db?.close(); } catch { /* ignore */ }
                return;
            }
            settled = true;
            clearTimeout(timer);
            resolve(db);
        };
        const doneErr = (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err || new Error('打开预览图数据库失败'));
        };

        // 先无版本号打开已有数据库，绝不主动升版本号以免触发智绘姬长连接 onblocked 死锁
        const req = indexedDB.open(CHATU8_IMG_DB_NAME, CHATU8_IMG_DB_VERSION);
        req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(CHATU8_IMG_STORE_NAME)) {
                db.createObjectStore(CHATU8_IMG_STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onblocked = () => {
            doneErr(new Error('预览图数据库被占用 (blocked)，请刷新页面后重试'));
        };
        req.onsuccess = (ev) => doneOk(ev.target.result);
        req.onerror = () => {
            const fallbackReq = indexedDB.open(CHATU8_IMG_DB_NAME);
            fallbackReq.onblocked = () => doneErr(new Error('预览图数据库被占用 (blocked)'));
            fallbackReq.onsuccess = (ev2) => doneOk(ev2.target.result);
            fallbackReq.onerror = (ev2) => doneErr(ev2.target.error);
        };
    });
}

async function rawBinaryToDataUrl(rawData, mimeType = 'image/png') {
    if (!rawData) return null;
    if (typeof rawData === 'string') {
        const trimmed = rawData.trim();
        if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('[')) return null;
        if (trimmed.startsWith('data:')) {
            if (trimmed.startsWith('data:image/')) return trimmed;
            const commaIdx = trimmed.indexOf(',');
            if (commaIdx === -1) return null;
            const payload = dataUrlToImageRecordPayload(trimmed);
            if (!payload) return null;
            const realMime = sniffImageMimeFromBytes(new Uint8Array(payload.arrayBuffer), mimeType);
            if (!realMime) return null;
            return `data:${realMime};base64,${trimmed.slice(commaIdx + 1).replace(/\s+/g, '')}`;
        }
        const safeMime =
            typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/png';
        return `data:${safeMime};base64,${trimmed.replace(/\s+/g, '')}`;
    }

    let bytes = null;
    let hintMime = mimeType;

    if (typeof Blob !== 'undefined' && rawData instanceof Blob) {
        if (rawData.type && rawData.type.startsWith('image/')) {
            hintMime = rawData.type;
        }
        const ab = await rawData.arrayBuffer();
        bytes = new Uint8Array(ab);
    } else if (isArrayBufferLike(rawData)) {
        if (ArrayBuffer.isView(rawData)) {
            bytes = new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);
        } else {
            bytes = new Uint8Array(rawData);
        }
    }

    if (!bytes || bytes.length === 0) return null;
    const realMime = sniffImageMimeFromBytes(bytes, hintMime);
    if (!realMime) return null;
    return `data:${realMime};base64,${uint8ToBase64(bytes)}`;
}

export function dataUrlToImageRecordPayload(rawStr) {
    if (typeof rawStr !== 'string' || !rawStr.trim()) return null;
    const trimmed = rawStr.trim();
    let mimeType = 'image/png';
    let b64 = trimmed;

    if (trimmed.startsWith('data:')) {
        const commaIdx = trimmed.indexOf(',');
        if (commaIdx === -1) return null;
        const header = trimmed.slice(5, commaIdx);
        const mimeMatch = header.match(/^([^;]+)/);
        if (mimeMatch && mimeMatch[1]) {
            mimeType = mimeMatch[1].trim();
        }
        b64 = trimmed.slice(commaIdx + 1);
    }

    b64 = b64.replace(/\s+/g, '');
    if (!b64) return null;

    let bytes = null;
    if (typeof atob === 'function') {
        const bin = atob(b64);
        const len = bin.length;
        bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
    } else if (typeof Buffer !== 'undefined') {
        const buf = Buffer.from(b64, 'base64');
        bytes = new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    }

    if (!bytes || bytes.byteLength === 0) return null;
    const detectedMime = sniffImageMimeFromBytes(bytes, mimeType) || 'image/png';
    const rawExt = ((detectedMime.split('/')[1] || 'png').split('+')[0]).replace(/[^a-z0-9]/gi, '').toLowerCase() || 'png';
    const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
    return {
        arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        base64Raw: b64,
        mimeType: detectedMime,
        ext,
        size: bytes.byteLength,
    };
}

/**
 * 从智绘姬服务端路径 (configImageStorage) 或 IndexedDB (chatu8_config_images) 批量导出预览图 Base64
 */
export async function exportChatu8ConfigImages(imageIds, rawChatu8Settings, { transformEach = null } = {}) {
    const out = {};
    const idList = [...imageIds];
    if (!idList.length) return out;

    const serverMap = rawChatu8Settings?.configImageStorage || {};
    const remainingForIdb = [];

    // 1. 优先尝试从酒馆服务端配置图片路径读取（若作者开启了“缓存图片到酒馆”）
    for (const id of idList) {
        const serverEntry = serverMap?.[id];
        if (serverEntry?.type === 'text') continue;
        if (serverEntry?.path && typeof fetch === 'function') {
            try {
                const res = await fetch(serverEntry.path);
                if (res.ok) {
                    const blob = await res.blob();
                    const kind = serverEntry.kind || (id.startsWith('cfgfile_') ? 'audio' : 'image');
                    if (kind !== 'audio') {
                        let dataUrl = await rawBinaryToDataUrl(blob, serverEntry.mimeType || blob.type || 'image/png');
                        if (dataUrl) {
                            if (typeof transformEach === 'function') {
                                dataUrl = await transformEach(dataUrl, id);
                            }
                            out[id] = dataUrl;
                            continue;
                        }
                    }
                }
            } catch (err) {
                console.warn(`[st-chatu8-lite] 从服务端路径读取预览图 ${id} 失败，回退尝试 IndexedDB:`, err);
            }
        }
        remainingForIdb.push(id);
    }

    if (!remainingForIdb.length) return out;

    // 2. 从 IndexedDB chatu8_config_images -> config_images 逐张读取并即时转换（避免一次性驻留上百张原图撑爆内存）
    let db = null;
    try {
        db = await openChatu8ImageDB();
        if (!db.objectStoreNames.contains(CHATU8_IMG_STORE_NAME)) {
            return out;
        }
        for (const id of remainingForIdb) {
            try {
                const entry = await new Promise((resolve, reject) => {
                    const tx = db.transaction([CHATU8_IMG_STORE_NAME], 'readonly');
                    const store = tx.objectStore(CHATU8_IMG_STORE_NAME);
                    const req = store.get(id);
                    req.onsuccess = (ev) => resolve(ev.target.result);
                    req.onerror = (ev) => reject(ev.target.error);
                });
                if (!entry) continue;

                let target = entry;
                if (
                    entry.data &&
                    typeof entry.data === 'object' &&
                    !(typeof Blob !== 'undefined' && entry.data instanceof Blob) &&
                    !isArrayBufferLike(entry.data) &&
                    'data' in entry.data
                ) {
                    target = entry.data;
                }

                const kind = target.kind || entry.kind || (id.startsWith('cfgfile_') ? 'audio' : 'image');
                if (kind === 'audio' || target.type === 'text' || entry.type === 'text') continue;

                const mimeType = target.mimeType || entry.mimeType || 'image/png';
                const rawData = target.data !== undefined ? target.data : entry.data;
                let dataUrl = await rawBinaryToDataUrl(rawData, mimeType);
                if (dataUrl) {
                    if (typeof transformEach === 'function') {
                        dataUrl = await transformEach(dataUrl, id);
                    }
                    out[id] = dataUrl;
                }
            } catch (err) {
                console.warn(`[st-chatu8-lite] 读取 IndexedDB 预览图 ${id} 失败:`, err);
            }
        }
    } catch (err) {
        console.warn('[st-chatu8-lite] 打开 chatu8_config_images 数据库读取预览图失败:', err);
    } finally {
        try {
            db?.close();
        } catch {
            // ignore
        }
    }

    return out;
}

/**
 * 将分享包内携带的预览图流式分批高速还原至本地 IndexedDB (chatu8_config_images -> config_images)
 * 关键性能优化：
 *  1) 绝不在导入阶段逐张发 HTTP /api/images/upload 请求（400+ 张图在手机 4G/VPN 下逐张上传会卡死数分钟）；
 *     智绘姬 getConfigFile 在没有 configImageStorage[id] 记录时本来就会直接秒读本地 IndexedDB！
 *  2) 按 25 张一批流式「解码 -> 写入 IndexedDB -> 立即释放内存 -> 刷新进度文字」，500 张图在手机上也仅需 1~2 秒且绝不爆内存！
 */
export async function restoreChatu8ConfigImages(
    imagesMap,
    targetChatu8Settings,
    { onProgress = null } = {},
) {
    if (!imagesMap || typeof imagesMap !== 'object') return 0;
    const entries = Object.entries(imagesMap).filter(([id, val]) => id && typeof val === 'string' && val.trim());
    const total = entries.length;
    if (!total) return 0;

    // 1. 先清除这些图片 ID 在 configImageStorage 中残留的任何旧服务端路径，确保智绘姬 100% 直接读取本地 IndexedDB
    if (targetChatu8Settings && typeof targetChatu8Settings === 'object') {
        if (targetChatu8Settings.configImageStorage && typeof targetChatu8Settings.configImageStorage === 'object') {
            for (const [id] of entries) {
                delete targetChatu8Settings.configImageStorage[id];
            }
        }
    }

    let db = null;
    let writtenCount = 0;
    const metaById = new Map();

    try {
        db = await openChatu8ImageDB(5000);
        if (!db.objectStoreNames.contains(CHATU8_IMG_STORE_NAME)) {
            throw new Error(`IndexedDB 缺少 ${CHATU8_IMG_STORE_NAME} 表`);
        }

        const BATCH_SIZE = 25;
        for (let offset = 0; offset < total; offset += BATCH_SIZE) {
            const slice = entries.slice(offset, offset + BATCH_SIZE);
            if (typeof onProgress === 'function') {
                onProgress(Math.min(offset, total), total);
            }
            // 让出主线程一帧，保证手机浏览器实时刷新按钮进度且不假死
            await delay(0);

            const batchRecords = [];
            const now = Date.now();
            for (const [id, dataUrl] of slice) {
                try {
                    const payload = dataUrlToImageRecordPayload(dataUrl);
                    if (!payload) continue;
                    const fileName = `${id}.${payload.ext}`;
                    batchRecords.push({
                        id,
                        data: payload.arrayBuffer,
                        kind: 'image',
                        mimeType: payload.mimeType,
                        fileName,
                        size: payload.size,
                        date: now,
                    });
                    metaById.set(id, {
                        mimeType: payload.mimeType,
                        size: payload.size,
                        fileName,
                    });
                } catch (err) {
                    console.warn(`[st-chatu8-lite] 解析导入预览图 ${id} 失败:`, err);
                }
            }

            if (!batchRecords.length) continue;

            await new Promise((resolve, reject) => {
                let txDone = false;
                const txTimer = setTimeout(() => {
                    if (!txDone) {
                        txDone = true;
                        reject(new Error('写入预览图事务超时'));
                    }
                }, 8000);

                const tx = db.transaction([CHATU8_IMG_STORE_NAME], 'readwrite');
                const store = tx.objectStore(CHATU8_IMG_STORE_NAME);
                for (const rec of batchRecords) {
                    store.put(rec);
                }
                tx.oncomplete = () => {
                    if (txDone) return;
                    txDone = true;
                    clearTimeout(txTimer);
                    writtenCount += batchRecords.length;
                    resolve();
                };
                tx.onerror = (ev) => {
                    if (txDone) return;
                    txDone = true;
                    clearTimeout(txTimer);
                    reject(ev.target.error || new Error('IndexedDB 写入出错'));
                };
                tx.onabort = (ev) => {
                    if (txDone) return;
                    txDone = true;
                    clearTimeout(txTimer);
                    reject(ev.target.error || new Error('IndexedDB 写入事务中止'));
                };
            });

            if (typeof onProgress === 'function') {
                onProgress(Math.min(offset + slice.length, total), total);
            }
        }
    } catch (err) {
        console.error('[st-chatu8-lite] 批量写入预览图到 IndexedDB 出错:', err);
    } finally {
        try {
            db?.close();
        } catch {
            // ignore
        }
    }

    // 2. 同步修正 characterPresets 中 photoMedia 的 mimeType 与 size，并双向补齐 photoImageIds
    if (targetChatu8Settings && typeof targetChatu8Settings === 'object') {
        if (targetChatu8Settings.characterPresets && typeof targetChatu8Settings.characterPresets === 'object') {
            for (const preset of Object.values(targetChatu8Settings.characterPresets)) {
                if (!preset || !Array.isArray(preset.photoMedia)) continue;
                for (const m of preset.photoMedia) {
                    const hit = m?.id ? metaById.get(m.id) : null;
                    if (hit) {
                        m.mimeType = hit.mimeType;
                        m.size = hit.size;
                        m.fileName = m.fileName || hit.fileName;
                    }
                }
            }
        }
        normalizeChatu8PresetPhotoFields(targetChatu8Settings, { pruneToActiveOnly: false });
    }

    return writtenCount;
}

export async function deleteChatu8ConfigImageById(imageId, targetChatu8Settings) {
    if (!imageId) return;
    if (targetChatu8Settings?.configImageStorage && targetChatu8Settings.configImageStorage[imageId]) {
        delete targetChatu8Settings.configImageStorage[imageId];
    }
    let db = null;
    try {
        db = await openChatu8ImageDB();
        if (db.objectStoreNames.contains(CHATU8_IMG_STORE_NAME)) {
            await new Promise((resolve, reject) => {
                const tx = db.transaction([CHATU8_IMG_STORE_NAME], 'readwrite');
                tx.objectStore(CHATU8_IMG_STORE_NAME).delete(imageId);
                tx.oncomplete = () => resolve();
                tx.onerror = (ev) => reject(ev.target.error);
            });
        }
    } catch (err) {
        console.warn(`[st-chatu8-lite] 从 IndexedDB 删除图片 ${imageId} 失败:`, err);
    } finally {
        try {
            db?.close();
        } catch {
            // ignore
        }
    }
}

export async function exportDesensitizedBundle({
    getChatu8Settings,
    getParaSettings,
    pluginVersion = '1.4.27',
    scrubCustomUrls = false,
    stripHeavyMedia = false,
    previewImageMode = 'compressed', // 'compressed' | 'original' | 'none'
    includeModules = { nai: true, character: true, llm: true, regex: true, para: true },
    shareNote = '',
    onProgress = null,
}) {
    const rawChatu8 = getChatu8Settings();
    if (!rawChatu8 || typeof rawChatu8 !== 'object') {
        toastr.error('未读取到智绘姬 (st-chatu8) 配置数据，请确认智绘姬已安装启用。', '智绘姬·NAI 极简前端');
        return null;
    }

    const effectiveImgMode = stripHeavyMedia ? 'none' : (previewImageMode || 'compressed');

    const liveSecrets = await collectLiveSecretsFromBackend();
    const { sanitized, stats } = sanitizeChatu8ConfigForShare(rawChatu8, {
        liveSecrets,
        scrubCustomUrls,
        stripHeavyMedia: effectiveImgMode === 'none',
        includeModules,
    });

    // 每个角色/服装仅导出当前选中的那 1 张预览图（不把未选中的重绘旧图一并导出），并双向对齐 photoMedia <-> photoImageIds
    let configImages = {};
    if (effectiveImgMode !== 'none') {
        const referencedImageIds = collectReferencedConfigImageIds(sanitized, {
            activeOnly: true,
            mutatePrune: true,
        });
        if (referencedImageIds.size > 0) {
            let doneCount = 0;
            const totalImgs = referencedImageIds.size;
            configImages = await exportChatu8ConfigImages(referencedImageIds, rawChatu8, {
                transformEach: async (dataUrl) => {
                    doneCount++;
                    if (typeof onProgress === 'function' && (doneCount === 1 || doneCount % 10 === 0 || doneCount === totalImgs)) {
                        onProgress(doneCount, totalImgs);
                        await delay(0);
                    }
                    return effectiveImgMode === 'compressed'
                        ? await compressImageDataUrlForShare(dataUrl, {
                              maxSide: 600,
                              quality: 0.78,
                          })
                        : dataUrl;
                },
            });
        }
    } else {
        normalizeChatu8PresetPhotoFields(sanitized, { pruneToActiveOnly: false });
    }
    const exportedImageCount = Object.keys(configImages).length;

    const bundle = {
        format: SHARE_BUNDLE_MAGIC,
        exportedAt: new Date().toISOString(),
        exporterVersion: pluginVersion,
        note: String(shareNote || '').trim(),
        modules: { ...includeModules },
        securityAudit: {
            containsApiKeys: false,
            scrubbedSecretCount: stats.scrubbedSecretCount,
            scrubbedUrlCount: stats.scrubbedUrlCount,
            strippedMediaCount: stats.strippedMediaCount,
            exportedImageCount,
            previewImageMode: effectiveImgMode,
        },
        chatu8Settings: sanitized,
        configImages,
        paragraphDrawSettings: includeModules.para ? JSON.parse(JSON.stringify(getParaSettings() || {})) : null,
    };

    const jsonText = JSON.stringify(bundle);
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const filename = `智绘姬NAI脱敏配置包_${dateTag}.json`;

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);

    const sizeLabel = formatByteSize(blob.size);
    const imgTip = effectiveImgMode === 'none'
        ? '（已跳过预览图）'
        : `，打包 ${exportedImageCount} 张${effectiveImgMode === 'compressed' ? '轻量缩略' : '原尺寸'}预览图`;
    toastr.success(
        `已剥离 ${stats.scrubbedSecretCount} 处密钥${imgTip}（总大小 ${sizeLabel}），已开始下载！`,
        '📦 脱敏配置包导出成功',
        { timeOut: 6500 },
    );

    return { filename, stats, exportedImageCount, sizeBytes: blob.size };
}

// ============================================================================
// 智绘姬生图缓存数据库 (chatu8_gallery -> tupianhuancun) 跨页批量原图管理引擎
// ============================================================================

const CHATU8_GALLERY_DB_NAME = 'chatu8_gallery';
const CHATU8_GALLERY_DB_VERSION = 6;
const CHATU8_GALLERY_STORE_NAME = 'tupianhuancun';
const CHATU8_GALLERY_META_KEY = 'tupianshuju';

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function computeCrc32(uint8) {
    let crc = 0xffffffff;
    for (let i = 0; i < uint8.length; i++) {
        crc = CRC32_TABLE[(crc ^ uint8[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 零依赖无损原图 ZIP 打包器（采用 PKZIP STORE 0 压缩率直存，100% 保留 NAI 原图字节与元数据，不耗 CPU）
 * @param {Array<{name: string, data: Uint8Array | ArrayBuffer, mtime?: number}>} files
 * @returns {Uint8Array}
 */
export function buildLosslessStoreZipBytes(files) {
    const encoder = new TextEncoder();
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (const file of files) {
        const nameBytes = encoder.encode(file.name);
        const rawBytes = file.data instanceof Uint8Array
            ? file.data
            : new Uint8Array(file.data);
        const size = rawBytes.byteLength;
        const crc = computeCrc32(rawBytes);

        const d = new Date(file.mtime || Date.now());
        const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
        const dosDate = (((Math.max(1980, d.getFullYear()) - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);

        const localHeader = new Uint8Array(30 + nameBytes.length);
        const lv = new DataView(localHeader.buffer);
        lv.setUint32(0, 0x04034b50, true);
        lv.setUint16(4, 20, true);
        lv.setUint16(6, 0x0800, true); // UTF-8 文件名标志
        lv.setUint16(8, 0, true);      // STORE 无损直存
        lv.setUint16(10, dosTime, true);
        lv.setUint16(12, dosDate, true);
        lv.setUint32(14, crc, true);
        lv.setUint32(18, size, true);
        lv.setUint32(22, size, true);
        lv.setUint16(26, nameBytes.length, true);
        lv.setUint16(28, 0, true);
        localHeader.set(nameBytes, 30);

        const centralHeader = new Uint8Array(46 + nameBytes.length);
        const cv = new DataView(centralHeader.buffer);
        cv.setUint32(0, 0x02014b50, true);
        cv.setUint16(4, 20, true);
        cv.setUint16(6, 20, true);
        cv.setUint16(8, 0x0800, true);
        cv.setUint16(10, 0, true);
        cv.setUint16(12, dosTime, true);
        cv.setUint16(14, dosDate, true);
        cv.setUint32(16, crc, true);
        cv.setUint32(20, size, true);
        cv.setUint32(24, size, true);
        cv.setUint16(28, nameBytes.length, true);
        cv.setUint16(30, 0, true);
        cv.setUint16(32, 0, true);
        cv.setUint16(34, 0, true);
        cv.setUint16(36, 0, true);
        cv.setUint32(38, 0, true);
        cv.setUint32(42, offset, true);
        centralHeader.set(nameBytes, 46);

        localChunks.push(localHeader, rawBytes);
        centralChunks.push(centralHeader);
        offset += localHeader.byteLength + size;
    }

    let cdSize = 0;
    for (const c of centralChunks) cdSize += c.byteLength;

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + cdSize + 22;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const chunk of localChunks) {
        out.set(chunk, pos);
        pos += chunk.byteLength;
    }
    for (const chunk of centralChunks) {
        out.set(chunk, pos);
        pos += chunk.byteLength;
    }
    out.set(eocd, pos);
    return out;
}

function openChatu8GalleryDB() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined' || !indexedDB) {
            reject(new Error('当前浏览器不支持 IndexedDB'));
            return;
        }
        const req = indexedDB.open(CHATU8_GALLERY_DB_NAME, CHATU8_GALLERY_DB_VERSION);
        req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(CHATU8_GALLERY_STORE_NAME)) {
                db.createObjectStore(CHATU8_GALLERY_STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onsuccess = (ev) => resolve(ev.target.result);
        req.onerror = () => {
            const fallbackReq = indexedDB.open(CHATU8_GALLERY_DB_NAME);
            fallbackReq.onsuccess = (ev2) => resolve(ev2.target.result);
            fallbackReq.onerror = (ev2) => reject(ev2.target.error);
        };
    });
}

async function readGalleryIdbMetadataMap() {
    let db = null;
    try {
        db = await openChatu8GalleryDB();
        if (!db.objectStoreNames.contains(CHATU8_GALLERY_STORE_NAME)) return {};
        const record = await new Promise((resolve, reject) => {
            const tx = db.transaction([CHATU8_GALLERY_STORE_NAME], 'readonly');
            const req = tx.objectStore(CHATU8_GALLERY_STORE_NAME).get(CHATU8_GALLERY_META_KEY);
            req.onsuccess = (ev) => resolve(ev.target.result);
            req.onerror = (ev) => reject(ev.target.error);
        });
        if (!record || !record.shuju) return {};
        if (typeof record.shuju === 'string') {
            return JSON.parse(record.shuju) || {};
        }
        if (typeof record.shuju === 'object') {
            return record.shuju;
        }
        return {};
    } catch (err) {
        console.warn('[st-chatu8-lite] 读取图片缓存元数据失败:', err);
        return {};
    } finally {
        try {
            db?.close();
        } catch {
            // ignore
        }
    }
}

/**
 * 列出智绘姬全部缓存媒体元数据（合并酒馆服务端 jiuguanStorage 与 IndexedDB chatu8_gallery）
 * 自动识别每一张图是「楼层当前展示定稿图」还是「同锚点重绘刷出的历史旧废稿」
 */
export async function listAllChatu8GalleryItems(chatu8Settings) {
    const items = [];
    const seenUuids = new Set();

    const pushFromStorageMap = (storageMap, sourceType) => {
        if (!storageMap || typeof storageMap !== 'object') return;
        for (const [md5, entry] of Object.entries(storageMap)) {
            if (!entry || !Array.isArray(entry.images) || entry.images.length === 0) continue;
            const slotLen = entry.images.length;
            const activeIdx = Number.isInteger(entry.index)
                ? Math.max(0, Math.min(slotLen - 1, entry.index))
                : slotLen - 1;

            entry.images.forEach((img, idxInSlot) => {
                if (!img || !img.uuid || seenUuids.has(img.uuid)) return;
                seenUuids.add(img.uuid);
                const isVideo = Boolean(img.isVideo);
                const ext = String(img.format || (isVideo ? 'mp4' : 'png')).toLowerCase().replace(/^\./, '');
                items.push({
                    uuid: img.uuid,
                    thumbnail_uuid: img.thumbnail_uuid || '',
                    md5,
                    timestamp: Number(img.date) || 0,
                    source: sourceType, // 'server' | 'db'
                    path: img.path || '',
                    thumbnail_path: img.thumbnail_path || '',
                    isVideo,
                    ext: ext || (isVideo ? 'mp4' : 'png'),
                    size: typeof img.size === 'number' ? img.size : null,
                    thumbnail_size: typeof img.thumbnail_size === 'number' ? img.thumbnail_size : null,
                    isCurrentInSlot: idxInSlot === activeIdx,
                    slotCount: slotLen,
                    genParams: img.genParams || null,
                });
            });
        }
    };

    pushFromStorageMap(chatu8Settings?.jiuguanStorage, 'server');
    const dbMeta = await readGalleryIdbMetadataMap();
    pushFromStorageMap(dbMeta, 'db');

    items.sort((a, b) => b.timestamp - a.timestamp);
    return items;
}

/**
 * 读取单条缓存媒体的二进制 Blob（preferThumbnail=true 用于网格快速缩略图，preferThumbnail=false 严格读取 100% 无损原图）
 */
export async function readChatu8GalleryMediaBlob(item, { preferThumbnail = false } = {}) {
    if (!item) return null;
    const defaultMime = item.isVideo ? 'video/mp4' : `image/${item.ext === 'jpg' ? 'jpeg' : (item.ext || 'png')}`;

    if (item.source === 'server' && typeof fetch === 'function') {
        const primaryPath = preferThumbnail ? (item.thumbnail_path || item.path) : item.path;
        const fallbackPath = preferThumbnail && item.thumbnail_path && item.path !== item.thumbnail_path ? item.path : '';
        for (const p of [primaryPath, fallbackPath]) {
            if (!p) continue;
            try {
                const res = await fetch(p);
                if (res.ok) {
                    return await res.blob();
                }
            } catch {
                // fallback
            }
        }
    }

    let db = null;
    try {
        db = await openChatu8GalleryDB();
        if (!db.objectStoreNames.contains(CHATU8_GALLERY_STORE_NAME)) return null;

        const readKey = (key) =>
            new Promise((resolve, reject) => {
                const tx = db.transaction([CHATU8_GALLERY_STORE_NAME], 'readonly');
                const req = tx.objectStore(CHATU8_GALLERY_STORE_NAME).get(key);
                req.onsuccess = (ev) => resolve(ev.target.result);
                req.onerror = (ev) => reject(ev.target.error);
            });

        const primaryId = preferThumbnail ? (item.thumbnail_uuid || item.uuid) : item.uuid;
        let rec = primaryId ? await readKey(primaryId) : null;
        if ((!rec || !rec.data) && preferThumbnail && item.uuid && item.uuid !== primaryId) {
            rec = await readKey(item.uuid);
        }
        if (!rec || rec.data === undefined || rec.data === null) return null;

        const raw = rec.data;
        if (typeof Blob !== 'undefined' && raw instanceof Blob) {
            return raw.type ? raw : new Blob([raw], { type: defaultMime });
        }
        if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
            const buf = raw instanceof ArrayBuffer
                ? raw
                : raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
            return new Blob([buf], { type: defaultMime });
        }
        if (typeof raw === 'string') {
            const payload = dataUrlToImageRecordPayload(raw);
            if (payload) {
                return new Blob([payload.arrayBuffer], { type: payload.mimeType || defaultMime });
            }
        }
        return null;
    } catch (err) {
        console.warn(`[st-chatu8-lite] 读取缓存媒体 ${item.uuid} 失败:`, err);
        return null;
    } finally {
        try {
            db?.close();
        } catch {
            // ignore
        }
    }
}

/**
 * 跨页批量永久删除选中的缓存图片（同时清理酒馆服务端文件与 IndexedDB 原图/缩略图及元数据索引）
 */
export async function deleteChatu8GalleryItemsByUuids(
    uuids,
    { chatu8Settings, getRequestHeaders, saveAllSettings, onProgress } = {},
) {
    const targetSet = new Set((uuids || []).filter(Boolean));
    if (!targetSet.size) return { deletedCount: 0 };

    let removedCount = 0;
    const serverPathsToDelete = [];

    // 1. 清理酒馆服务端 jiuguanStorage 注册表并收集待删文件路径
    const serverStorage = chatu8Settings?.jiuguanStorage;
    if (serverStorage && typeof serverStorage === 'object') {
        let serverTouched = false;
        for (const [md5, entry] of Object.entries(serverStorage)) {
            if (!entry || !Array.isArray(entry.images)) continue;
            for (let i = entry.images.length - 1; i >= 0; i--) {
                const img = entry.images[i];
                if (img && targetSet.has(img.uuid)) {
                    entry.images.splice(i, 1);
                    removedCount++;
                    serverTouched = true;
                    if (img.path) serverPathsToDelete.push(img.path);
                    if (img.thumbnail_path) serverPathsToDelete.push(img.thumbnail_path);
                }
            }
            if (entry.images.length === 0) {
                delete serverStorage[md5];
                if (typeof window !== 'undefined' && window.imagesid && window.imagesid[md5]) {
                    delete window.imagesid[md5];
                }
            } else {
                if (entry.index >= entry.images.length) {
                    entry.index = entry.images.length - 1;
                }
                if (typeof window !== 'undefined' && window.imagesid && window.imagesid[md5]) {
                    const dates = entry.images.map((im) => im.date).filter(Boolean);
                    if (dates.length > 0) window.imagesid[md5] = Math.max(...dates);
                    else delete window.imagesid[md5];
                }
            }
        }

        if (serverPathsToDelete.length > 0 && typeof fetch === 'function') {
            const headers = typeof getRequestHeaders === 'function'
                ? getRequestHeaders()
                : { 'Content-Type': 'application/json' };
            const batchSize = 6;
            for (let i = 0; i < serverPathsToDelete.length; i += batchSize) {
                const slice = serverPathsToDelete.slice(i, i + batchSize);
                await Promise.all(
                    slice.map((p) =>
                        fetch('/api/images/delete', {
                            method: 'POST',
                            headers,
                            body: JSON.stringify({ path: p }),
                        }).catch(() => null),
                    ),
                );
                onProgress?.(Math.min(serverPathsToDelete.length, i + slice.length), serverPathsToDelete.length + targetSet.size);
            }
        }

        if (serverTouched && typeof saveAllSettings === 'function') {
            await saveAllSettings();
        }
    }

    // 2. 清理 IndexedDB chatu8_gallery -> tupianhuancun（原图 + 缩略图 + tupianshuju 元数据）
    let db = null;
    try {
        db = await openChatu8GalleryDB();
        if (db.objectStoreNames.contains(CHATU8_GALLERY_STORE_NAME)) {
            const metaRecord = await new Promise((resolve, reject) => {
                const tx = db.transaction([CHATU8_GALLERY_STORE_NAME], 'readonly');
                const req = tx.objectStore(CHATU8_GALLERY_STORE_NAME).get(CHATU8_GALLERY_META_KEY);
                req.onsuccess = (ev) => resolve(ev.target.result);
                req.onerror = (ev) => reject(ev.target.error);
            });

            const metadata = metaRecord?.shuju
                ? (typeof metaRecord.shuju === 'string' ? JSON.parse(metaRecord.shuju) : metaRecord.shuju)
                : {};
            let metaChanged = false;
            const idbKeysToDelete = new Set();

            for (const [md5, entry] of Object.entries(metadata)) {
                if (!entry || !Array.isArray(entry.images)) continue;
                for (let i = entry.images.length - 1; i >= 0; i--) {
                    const img = entry.images[i];
                    if (img && targetSet.has(img.uuid)) {
                        entry.images.splice(i, 1);
                        idbKeysToDelete.add(img.uuid);
                        if (img.thumbnail_uuid) idbKeysToDelete.add(img.thumbnail_uuid);
                        removedCount++;
                        metaChanged = true;
                    }
                }
                if (entry.images.length === 0) {
                    delete metadata[md5];
                    if (typeof window !== 'undefined' && window.imagesid && window.imagesid[md5]) {
                        delete window.imagesid[md5];
                    }
                } else {
                    if (entry.index >= entry.images.length) {
                        entry.index = entry.images.length - 1;
                    }
                    if (typeof window !== 'undefined' && window.imagesid && window.imagesid[md5]) {
                        const dates = entry.images.map((im) => im.date).filter(Boolean);
                        if (dates.length > 0) window.imagesid[md5] = Math.max(...dates);
                        else delete window.imagesid[md5];
                    }
                }
            }

            if (idbKeysToDelete.size > 0 || metaChanged) {
                const keyArr = [...idbKeysToDelete];
                const chunkLen = 160;
                for (let i = 0; i < keyArr.length; i += chunkLen) {
                    const part = keyArr.slice(i, i + chunkLen);
                    await new Promise((resolve, reject) => {
                        const tx = db.transaction([CHATU8_GALLERY_STORE_NAME], 'readwrite');
                        const store = tx.objectStore(CHATU8_GALLERY_STORE_NAME);
                        for (const k of part) store.delete(k);
                        tx.oncomplete = () => resolve();
                        tx.onerror = (ev) => reject(ev.target.error);
                    });
                    onProgress?.(Math.min(keyArr.length, i + part.length), keyArr.length);
                }

                if (metaChanged) {
                    await new Promise((resolve, reject) => {
                        const tx = db.transaction([CHATU8_GALLERY_STORE_NAME], 'readwrite');
                        tx.objectStore(CHATU8_GALLERY_STORE_NAME).put({
                            id: CHATU8_GALLERY_META_KEY,
                            shuju: JSON.stringify(metadata),
                        });
                        tx.oncomplete = () => resolve();
                        tx.onerror = (ev) => reject(ev.target.error);
                    });
                }
            }
        }
    } catch (err) {
        console.error('[st-chatu8-lite] 从 IndexedDB 批量删除缓存图片失败:', err);
    } finally {
        try {
            db?.close();
        } catch {
            // ignore
        }
    }

    return { deletedCount: removedCount };
}

/**
 * 补算早期未记录字节大小的缓存条目并写回元数据
 */
async function recalculateMissingGallerySizes(chatu8Settings, saveAllSettings) {
    let updated = 0;
    let db = null;
    try {
        db = await openChatu8GalleryDB();
        if (db.objectStoreNames.contains(CHATU8_GALLERY_STORE_NAME)) {
            const metaRecord = await new Promise((resolve, reject) => {
                const tx = db.transaction([CHATU8_GALLERY_STORE_NAME], 'readonly');
                const req = tx.objectStore(CHATU8_GALLERY_STORE_NAME).get(CHATU8_GALLERY_META_KEY);
                req.onsuccess = (ev) => resolve(ev.target.result);
                req.onerror = (ev) => reject(ev.target.error);
            });
            const metadata = metaRecord?.shuju
                ? (typeof metaRecord.shuju === 'string' ? JSON.parse(metaRecord.shuju) : metaRecord.shuju)
                : {};
            let metaTouched = false;

            for (const entry of Object.values(metadata)) {
                if (!entry || !Array.isArray(entry.images)) continue;
                for (const img of entry.images) {
                    if (!img?.uuid || typeof img.size === 'number') continue;
                    const rec = await new Promise((resolve) => {
                        const tx = db.transaction([CHATU8_GALLERY_STORE_NAME], 'readonly');
                        const req = tx.objectStore(CHATU8_GALLERY_STORE_NAME).get(img.uuid);
                        req.onsuccess = (ev) => resolve(ev.target.result);
                        req.onerror = () => resolve(null);
                    });
                    const raw = rec?.data;
                    const byteLen = raw instanceof Blob
                        ? raw.size
                        : (raw?.byteLength ?? 0);
                    if (byteLen > 0) {
                        img.size = byteLen;
                        metaTouched = true;
                        updated++;
                    }
                }
            }

            if (metaTouched) {
                await new Promise((resolve, reject) => {
                    const tx = db.transaction([CHATU8_GALLERY_STORE_NAME], 'readwrite');
                    tx.objectStore(CHATU8_GALLERY_STORE_NAME).put({
                        id: CHATU8_GALLERY_META_KEY,
                        shuju: JSON.stringify(metadata),
                    });
                    tx.oncomplete = () => resolve();
                    tx.onerror = (ev) => reject(ev.target.error);
                });
            }
        }
    } catch (err) {
        console.warn('[st-chatu8-lite] 补算缓存大小异常:', err);
    } finally {
        try {
            db?.close();
        } catch {
            // ignore
        }
    }

    if (saveAllSettings && updated > 0) {
        await saveAllSettings();
    }
    return updated;
}

function formatShortTimestamp(ts) {
    if (!ts) return '未知时间';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '未知时间';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatExportFileStamp(ts) {
    const d = new Date(ts || Date.now());
    if (Number.isNaN(d.getTime())) return '00000000_000000';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// ============================================================================
// UI 主体：智绘姬·NAI 极简工作台弹窗
// ============================================================================

// ============================================================================
// 智能拉取 LLM 模型列表（优先联动原版按钮动态轮询，失败自动降级直连 /models 与酒馆后端代理）
// ============================================================================

export function normalizeLlmBaseAndModelUrls(rawUrl) {
    let u = String(rawUrl || '').trim();
    if (!u) return { baseUrl: '', candidateModelUrls: [] };
    u = u.replace(/\s+/g, '').replace(/\/+$/, '');
    u = u.replace(/\/(chat\/completions|completions|models)$/i, '');
    const baseUrl = u;
    const candidateModelUrls = [`${baseUrl}/models`];
    if (!/\/(v1|v1beta|api\/v1|openai\/v1)$/i.test(baseUrl)) {
        candidateModelUrls.push(`${baseUrl}/v1/models`);
    }
    return { baseUrl, candidateModelUrls };
}

export function extractModelIdsFromPayload(payload) {
    if (!payload) return [];
    let rawList = [];
    if (Array.isArray(payload)) {
        rawList = payload;
    } else if (Array.isArray(payload.data)) {
        rawList = payload.data;
    } else if (Array.isArray(payload.models)) {
        rawList = payload.models;
    } else if (payload.result && Array.isArray(payload.result.data)) {
        rawList = payload.result.data;
    }
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
        let id = '';
        if (typeof item === 'string') {
            id = item.trim();
        } else if (item && typeof item === 'object') {
            id = String(item.id || item.model || item.name || '').trim();
            if (!item.id && item.name && id.startsWith('models/')) {
                id = id.slice('models/'.length);
            }
        }
        if (id && !seen.has(id)) {
            seen.add(id);
            out.push(id);
        }
    }
    return out;
}

export async function fetchLlmModelsSmart({
    apiUrl = '',
    apiKey = '',
    getRequestHeaders = null,
    pollTimeoutMs = 6000,
} = {}) {
    const { baseUrl, candidateModelUrls } = normalizeLlmBaseAndModelUrls(apiUrl);
    if (!baseUrl) {
        throw new Error('请先填写 LLM 接口地址（例如 http://127.0.0.1:2048/v1 或 https://api.openai.com/v1）');
    }

    const syncOptionsToBackendSelect = (models, keepSelected = '') => {
        const sel = document.getElementById('ch-llm_model_select');
        if (!sel || !Array.isArray(models) || models.length === 0) return;
        const prevVal = keepSelected || sel.value || '';
        sel.innerHTML = '';
        const emptyOpt = document.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = `-- 请选择模型 (共 ${models.length} 个) --`;
        sel.appendChild(emptyOpt);
        for (const m of models) {
            const opt = document.createElement('option');
            opt.value = m;
            opt.textContent = m;
            sel.appendChild(opt);
        }
        if (prevVal && models.includes(prevVal)) {
            sel.value = prevVal;
        }
    };

    // 路径 1：如果智绘姬后端 DOM 已挂载，先把最新 URL / Key 同步过去并触发原版拉取按钮 + 动态轮询等待
    if (isBackendDomMounted() && document.getElementById('ch-llm_fetch_models_button')) {
        const nativeModels = await withChatu8BackendTab('llm', async () => {
            writeInput('ch-llm_api_url', baseUrl);
            if (apiKey !== undefined && apiKey !== null) {
                writeInput('ch-llm_api_key', apiKey);
            }
            const sel = document.getElementById('ch-llm_model_select');
            const fetchBtn = document.getElementById('ch-llm_fetch_models_button');
            const prevSelected = sel ? sel.value : '';
            if (sel) {
                Array.from(sel.options).forEach((opt) => {
                    if (String(opt.value || '').trim() !== '') {
                        opt.remove();
                    }
                });
            }
            await delay(25);
            fetchBtn.click();

            let sawDisabled = Boolean(fetchBtn.disabled);
            const startedAt = Date.now();
            while (Date.now() - startedAt < pollTimeoutMs) {
                await delay(110);
                if (fetchBtn.disabled) sawDisabled = true;
                const opts = sel
                    ? Array.from(sel.options)
                        .map((o) => String(o.value || '').trim())
                        .filter(Boolean)
                    : [];
                if (opts.length > 0) {
                    await delay(60);
                    const finalOpts = Array.from(sel.options)
                        .map((o) => String(o.value || '').trim())
                        .filter(Boolean);
                    if (prevSelected && finalOpts.includes(prevSelected)) {
                        sel.value = prevSelected;
                    }
                    return Array.from(new Set(finalOpts));
                }
                if (sawDisabled && !fetchBtn.disabled && Date.now() - startedAt >= 300) {
                    break;
                }
                // 若原版按钮并未进入 disabled 状态且超过 1500ms 仍无任何结果，提前跳出走直连/代理兜底
                if (!sawDisabled && Date.now() - startedAt >= 1500) {
                    break;
                }
            }
            return [];
        });

        if (Array.isArray(nativeModels) && nativeModels.length > 0) {
            return nativeModels;
        }
    }

    // 路径 2：浏览器直接请求 OpenAI 兼容 /models（完美支持 127.0.0.1 本地反代及支持 CORS 的接口）
    let lastErrMsg = '';
    for (const url of candidateModelUrls) {
        try {
            const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 7000) : null;
            const headers = { Accept: 'application/json' };
            if (apiKey) {
                headers.Authorization = `Bearer ${apiKey}`;
            }
            const resp = await fetch(url, {
                method: 'GET',
                headers,
                signal: ctrl ? ctrl.signal : undefined,
            });
            if (timer) clearTimeout(timer);
            if (resp.ok) {
                const data = await resp.json();
                const models = extractModelIdsFromPayload(data);
                if (models.length > 0) {
                    if (isBackendDomMounted()) {
                        await withChatu8BackendTab('llm', () => syncOptionsToBackendSelect(models));
                    }
                    return models;
                }
            } else {
                lastErrMsg = `HTTP ${resp.status}`;
            }
        } catch (err) {
            lastErrMsg = err?.message || String(err);
        }
    }

    // 路径 3：通过酒馆服务端 /api/backends/chat-completions/status 代理请求（绕过远程接口浏览器 CORS 限制）
    try {
        const reqHeaders = {
            ...(typeof getRequestHeaders === 'function' ? getRequestHeaders() : {}),
            'Content-Type': 'application/json',
        };
        const resp = await fetch('/api/backends/chat-completions/status', {
            method: 'POST',
            headers: reqHeaders,
            body: JSON.stringify({
                chat_completion_source: 'custom',
                custom_url: baseUrl,
                custom_api_key: apiKey || '',
                custom_include_headers: apiKey ? `Authorization: Bearer ${apiKey}` : '',
            }),
        });
        if (resp.ok) {
            const data = await resp.json();
            const models = extractModelIdsFromPayload(data);
            if (models.length > 0) {
                if (isBackendDomMounted()) {
                    await withChatu8BackendTab('llm', () => syncOptionsToBackendSelect(models));
                }
                return models;
            }
        } else if (!lastErrMsg) {
            lastErrMsg = `代理返回 HTTP ${resp.status}`;
        }
    } catch (err) {
        if (!lastErrMsg) lastErrMsg = err?.message || String(err);
    }

    throw new Error(
        lastErrMsg
            ? `未能从接口拉取到模型列表（${lastErrMsg}），请检查接口地址/密钥或点「手填」直接输入模型名`
            : '接口返回了空的模型列表，请检查接口地址/密钥或点「手填」直接输入模型名',
    );
}

export function openChatu8LiteHub({
    initialTab = 'quickstart',
    triggerFileImport = false,
    pluginVersion = '1.4.27',
    getChatu8Settings,
    getParaSettings,
    saveAllSettings,
    syncParaSettingsUI,
    applyNavFilterClass,
    syncFloatingBall,
    onInlineTagDeleteToggle,
    onTabChange,
    getRequestHeaders,
    bindOverlayVisualViewport,
}) {
    const existing = document.querySelector('.st-chatu8-lite-overlay');
    if (existing) existing.remove();

    let currentTab = initialTab;
    let currentCharSubTab = 'char'; // 'char' | 'outfit' | 'enable'
    let pendingImportBundle = null;
    let quickstartPulledModels = [];
    let quickstartManualModelOpen = false;

    let charLiveSyncTimer = null;
    let naiLiveSyncTimer = null;

    const UI_MODE_STORAGE_KEY = 'chatu8_lite_ui_mode';
    let uiMode = 'simple';
    try {
        const savedMode = localStorage.getItem(UI_MODE_STORAGE_KEY);
        if (savedMode === 'full' || savedMode === 'simple') uiMode = savedMode;
    } catch {
        uiMode = 'simple';
    }
    const LITE_THEME_STORAGE_KEY = 'chatu8_lite_theme';
    let liteTheme = 'paper';
    try {
        const savedTheme = localStorage.getItem(LITE_THEME_STORAGE_KEY);
        if (savedTheme === 'paper' || savedTheme === 'default') liteTheme = savedTheme;
    } catch {
        liteTheme = 'paper';
    }
    const getFoldOpenAttr = () => (uiMode === 'full' ? 'open' : '');
    const wrapOverflowMenu = (innerButtonsHtml, title = '更多预设操作') => `
        <div class="st-chatu8-lite-more">
            <button type="button" class="st-chatu8-para-mini-btn st-chatu8-lite-more-trigger" data-action="toggle-more-menu" aria-expanded="false" title="${escapeHtml(title)}">
                <i class="fa-solid fa-ellipsis"></i>
            </button>
            <div class="st-chatu8-lite-more-panel">
                ${innerButtonsHtml}
            </div>
        </div>
    `;

    // 跨页图片缓存批量管理持久状态（翻页绝不丢失已选勾选项）
    const GALLERY_CHAR_MAP_KEY = 'st_chatu8_lite_gallery_charmap_v1';
    let savedCharMap = {};
    try {
        const parsed = JSON.parse(localStorage.getItem(GALLERY_CHAR_MAP_KEY) || '{}');
        if (parsed && typeof parsed === 'object') savedCharMap = parsed;
    } catch {
        savedCharMap = {};
    }

    const cacheViewState = {
        allItems: [],
        loadedOnce: false,
        selectedUuids: new Set(),
        viewMode: 'byChar',    // 'byChar' | 'all'
        charSearch: '',
        expandedChar: null,    // 当前展开的角色卡名
        selectMode: false,     // 顶部「选择」模式：可在角色卡行直接勾选整张角色卡
        md5ToCharMap: savedCharMap,
        scanningChats: false,
        timeFilter: 'all',     // 'all' | 'today' | 'older3d' | 'older7d' | 'older30d'
        statusFilter: 'all',   // 'all' | 'drafts' | 'active' | 'video' | 'db' | 'server'
        pageSize: 24,
        page: 1,
        tapToSelect: false,
        lastClickedIdx: -1,
        activeObjectUrls: [],
    };

    const revokeCacheThumbUrls = () => {
        for (const u of cacheViewState.activeObjectUrls) {
            try {
                URL.revokeObjectURL(u);
            } catch {
                // ignore
            }
        }
        cacheViewState.activeObjectUrls = [];
    };

    const stopNaiLiveSync = () => {
        if (naiLiveSyncTimer) {
            clearInterval(naiLiveSyncTimer);
            naiLiveSyncTimer = null;
        }
    };

    const stopCharLiveSync = () => {
        if (charLiveSyncTimer) {
            clearInterval(charLiveSyncTimer);
            charLiveSyncTimer = null;
        }
        stopNaiLiveSync();
    };

    const overlay = document.createElement('div');
    overlay.className = 'st-chatu8-para-modal-overlay st-chatu8-lite-overlay';

    const modal = document.createElement('div');
    modal.className = 'st-chatu8-para-modal st-chatu8-lite-modal';
    modal.dataset.uiMode = uiMode;
    modal.dataset.liteTheme = liteTheme;
    document.body.classList.toggle('st-chatu8-theme-paper', liteTheme === 'paper');

    modal.innerHTML = `
        <div class="st-chatu8-para-modal-header st-chatu8-lite-header">
            <div class="st-chatu8-para-modal-title">
                <span class="st-chatu8-lite-title-main">
                    <span>🎨 智绘姬·NAI 极简前端</span>
                    <span class="st-chatu8-para-ver-pill">v${escapeHtml(pluginVersion)}</span>
                </span>
                <span class="st-chatu8-para-modal-subtitle st-chatu8-lite-header-sub">仅保留 NovelAI 绘图 · 角色 · LLM · 正则核心设置</span>
            </div>
            <div class="st-chatu8-para-modal-header-actions">
                <button type="button" class="st-chatu8-para-mini-btn st-chatu8-lite-theme-btn" data-action="toggle-lite-theme" title="切换界面主题：信纸 / 默认">
                    <span>${liteTheme === 'paper' ? '📜 信纸' : '💜 默认'}</span>
                </button>
                <div class="st-chatu8-lite-mode-switch" role="group" aria-label="界面密度切换" title="简洁模式收起低频选项；完整模式一键展开全部设置（零功能丢失）">
                    <button type="button" class="st-chatu8-lite-mode-btn ${uiMode === 'simple' ? 'active' : ''}" data-set-ui-mode="simple">简洁</button>
                    <button type="button" class="st-chatu8-lite-mode-btn ${uiMode === 'full' ? 'active' : ''}" data-set-ui-mode="full">完整</button>
                </div>
                <button type="button" class="st-chatu8-para-mini-btn" data-role="lite-refresh" title="重新从智绘姬读取最新状态">
                    <i class="fa-solid fa-arrows-rotate"></i>
                    <span>同步</span>
                </button>
                <button type="button" class="st-chatu8-para-close-btn" data-role="lite-close" title="关闭">&times;</button>
            </div>
        </div>

        <div class="st-chatu8-lite-tabs" role="tablist">
            <button type="button" class="st-chatu8-lite-tab active" data-tab="quickstart">🚀 快速上手 &amp; 配置包</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="nai">🎨 NAI 绘图</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="character">👥 角色与服装</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="llm">🤖 LLM 生词</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="regex">🧹 正则与触发</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="cache">🗂️ 图片缓存</button>
        </div>

        <div class="st-chatu8-para-modal-body st-chatu8-lite-body">
            <div class="st-chatu8-lite-loading">正在连接智绘姬配置...</div>
        </div>

        <div class="st-chatu8-para-modal-footer st-chatu8-lite-footer">
            <div class="st-chatu8-para-footer-status" data-role="lite-footer-status">就绪</div>
            <div class="st-chatu8-para-footer-btns">
                <button type="button" class="st-chatu8-para-btn cancel" data-role="open-native-chatu8" title="打开原版智绘姬设置面板">
                    <i class="fa-solid fa-up-right-from-square"></i>
                    <span>原版高级后台</span>
                </button>
                <button type="button" class="st-chatu8-para-btn primary" data-role="lite-done">
                    <span>完成</span>
                </button>
            </div>
        </div>

        <input type="file" accept=".json,application/json" style="display:none;" data-role="share-file-input" />
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    document.body.classList.add('st-chatu8-lite-open');
    const unbindViewport = bindOverlayVisualViewport ? bindOverlayVisualViewport(overlay) : () => {};

    const bodyEl = modal.querySelector('.st-chatu8-lite-body');
    const statusEl = modal.querySelector('[data-role="lite-footer-status"]');
    const fileInputEl = modal.querySelector('[data-role="share-file-input"]');

    const closeModal = () => {
        stopCharLiveSync();
        revokeCacheThumbUrls();
        unbindViewport();
        document.body.classList.remove('st-chatu8-lite-open');
        document.body.classList.remove('st-chatu8-lite-bg-sync');
        document.querySelector('.st-chatu8-lite-lightbox')?.remove();
        document.removeEventListener('keydown', onKeyDown);
        overlay.remove();
    };

    const closeAllMoreMenus = (exceptMenu = null) => {
        modal.querySelectorAll('.st-chatu8-lite-more.is-open').forEach((menu) => {
            if (exceptMenu && menu === exceptMenu) return;
            menu.classList.remove('is-open');
            menu.querySelector('[data-action="toggle-more-menu"]')?.setAttribute('aria-expanded', 'false');
        });
    };

    const syncUiMode = (nextMode) => {
        uiMode = nextMode === 'full' ? 'full' : 'simple';
        modal.dataset.uiMode = uiMode;
        try {
            localStorage.setItem(UI_MODE_STORAGE_KEY, uiMode);
        } catch {
            // ignore storage errors
        }
        modal.querySelectorAll('[data-set-ui-mode]').forEach((b) => {
            b.classList.toggle('active', b.dataset.setUiMode === uiMode);
        });
        closeAllMoreMenus();
        const openAll = uiMode === 'full';
        bodyEl.querySelectorAll('details.st-chatu8-lite-fold').forEach((det) => {
            det.open = openAll;
        });
    };

    modal.querySelectorAll('[data-set-ui-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
            syncUiMode(btn.dataset.setUiMode);
        });
    });

    const syncLiteTheme = (nextTheme) => {
        liteTheme = nextTheme === 'default' ? 'default' : 'paper';
        modal.dataset.liteTheme = liteTheme;
        document.body.classList.toggle('st-chatu8-theme-paper', liteTheme === 'paper');
        try {
            localStorage.setItem(LITE_THEME_STORAGE_KEY, liteTheme);
        } catch {
            // ignore storage errors
        }
        const labelSpan = modal.querySelector('[data-action="toggle-lite-theme"] span');
        if (labelSpan) {
            labelSpan.textContent = liteTheme === 'paper' ? '📜 信纸' : '💜 默认';
        }
    };

    modal.querySelector('[data-action="toggle-lite-theme"]')?.addEventListener('click', () => {
        syncLiteTheme(liteTheme === 'paper' ? 'default' : 'paper');
    });

    // 统一委托处理全部「⋯」更多操作浮层菜单
    modal.addEventListener('click', (e) => {
        const trigger = e.target.closest('[data-action="toggle-more-menu"]');
        if (trigger) {
            e.preventDefault();
            e.stopPropagation();
            const menu = trigger.closest('.st-chatu8-lite-more');
            if (!menu) return;
            const willOpen = !menu.classList.contains('is-open');
            closeAllMoreMenus(menu);
            menu.classList.toggle('is-open', willOpen);
            trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
            return;
        }
        const inMenuBtn = e.target.closest('.st-chatu8-lite-more-panel button');
        if (inMenuBtn) {
            // 让原按钮自身的 click 正常触发后再收起菜单
            setTimeout(() => closeAllMoreMenus(), 0);
            return;
        }
        if (!e.target.closest('.st-chatu8-lite-more')) {
            closeAllMoreMenus();
        }
    });

    const onKeyDown = (e) => {
        if (e.key === 'Escape') {
            if (modal.querySelector('.st-chatu8-lite-more.is-open')) {
                closeAllMoreMenus();
                return;
            }
            const lb = document.querySelector('.st-chatu8-lite-lightbox');
            if (lb) {
                lb.remove();
                return;
            }
            closeModal();
        }
    };
    document.addEventListener('keydown', onKeyDown);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeModal();
    });
    modal.querySelector('[data-role="lite-close"]')?.addEventListener('click', closeModal);
    modal.querySelector('[data-role="lite-done"]')?.addEventListener('click', closeModal);
    modal.querySelector('[data-role="lite-refresh"]')?.addEventListener('click', () => {
        liteTabSnapCache.clear();
        hasNormalizedCharPhotosOnce = false;
        renderActiveTab(true).then(() => prewarmOtherTabs());
        toastr.info('已同步智绘姬最新配置状态', '智绘姬·NAI 极简前端');
    });
    const lastSnapReaders = {};
    let bgRevalidateTimer = null;
    let bgRevalidateSeq = 0;

    const isUserBusyEditing = () => {
        const ae = document.activeElement;
        if (ae && bodyEl.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/i.test(ae.tagName)) {
            return true;
        }
        return Boolean(bodyEl.querySelector('[data-user-dirty="1"]'));
    };

    const cancelBackgroundRevalidate = () => {
        bgRevalidateSeq++;
        if (bgRevalidateTimer) {
            clearTimeout(bgRevalidateTimer);
            bgRevalidateTimer = null;
        }
    };

    const scheduleBackgroundRevalidate = (tabName) => {
        cancelBackgroundRevalidate();
        const reader = lastSnapReaders[tabName];
        if (typeof reader !== 'function' || !isBackendDomMounted()) return;
        const mySeq = bgRevalidateSeq;

        bgRevalidateTimer = setTimeout(async () => {
            bgRevalidateTimer = null;
            if (mySeq !== bgRevalidateSeq || currentTab !== tabName || !bodyEl.isConnected) return;
            if (isUserBusyEditing()) return;

            const prevSnap = liteTabSnapCache.get(tabName);
            let prevJson = '';
            try {
                prevJson = prevSnap ? JSON.stringify(prevSnap) : '';
            } catch {
                return;
            }

            try {
                const freshSnap = await reader();
                if (!freshSnap || mySeq !== bgRevalidateSeq || currentTab !== tabName || !bodyEl.isConnected) return;
                const freshJson = JSON.stringify(freshSnap);
                if (freshJson === prevJson) return;

                // 检测到原版智绘姬配置已变化：静默更新缓存；若用户没在输入则无感刷新视图
                liteTabSnapCache.set(tabName, freshSnap);
                if (isUserBusyEditing()) return;

                if (tabName === 'nai') await renderNaiTab({ force: false });
                else if (tabName === 'character') await renderCharacterTab({ force: false });
                else if (tabName === 'llm') await renderLlmTab({ force: false });
                else if (tabName === 'regex') await renderRegexTab({ force: false });
                await refreshFooterStatus();
            } catch {
                // 后台静默同步失败时不打扰用户
            }
        }, 180);
    };

    modal.querySelector('[data-role="open-native-chatu8"]')?.addEventListener('click', () => {
        cancelBackgroundRevalidate();
        liteTabSnapCache.clear();
        hasNormalizedCharPhotosOnce = false;
        const mapTab = {
            quickstart: 'novelai',
            nai: 'novelai',
            character: 'character',
            llm: 'llm',
            regex: 'regex',
            cache: 'image-cache',
        };
        const target = mapTab[currentTab] || 'novelai';
        closeModal();
        openOriginalChatu8Settings(target);
    });

    modal.querySelectorAll('.st-chatu8-lite-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
            const nextTab = btn.dataset.tab;
            if (!nextTab || nextTab === currentTab) return;
            currentTab = nextTab;
            onTabChange?.(currentTab);
            modal.querySelectorAll('.st-chatu8-lite-tab').forEach((b) => {
                b.classList.toggle('active', b.dataset.tab === currentTab);
            });
            renderActiveTab();
        });
    });

    async function refreshFooterStatus() {
        const chatu8 = getChatu8Settings();
        if (!chatu8) {
            statusEl.textContent = '⚠️ 未检测到智绘姬 (st-chatu8)';
            return;
        }
        if (!isBackendDomMounted()) {
            statusEl.textContent = '⚠️ 智绘姬面板尚未就绪（仍可导入/导出配置）';
            return;
        }
        const memBool = (v, fallback = false) => {
            if (v === undefined || v === null || v === '') return fallback;
            return v === true || v === 'true';
        };
        const scriptOn = memBool(chatu8.scriptEnabled, true);
        const modeVal = String(chatu8.mode || '');
        const modelVal = String(chatu8.novelaimode || '');
        const effortVal = String(chatu8.novelai_v5_effort || 'high');
        if (!scriptOn) {
            statusEl.textContent = '⚪ 智绘姬总开关已关闭（可在「正则与触发」页顶部开启）';
        } else {
            const isNai = modeVal === 'novelai';
            const effortSuffix = modelVal === 'nai-diffusion-5-full' && effortVal === 'medium' ? ' (省流·14步)' : '';
            statusEl.textContent = isNai
                ? `🟢 当前渠道：NovelAI${modelVal ? ` · ${modelVal}${effortSuffix}` : ''}`
                : `🟠 当前渠道为「${modeVal || '未知'}」（可在下方一键切回 NovelAI）`;
        }
    }

    // ------------------------------------------------------------------------
    // Tab 1: 🚀 快速上手 & 脱敏配置包
    // ------------------------------------------------------------------------
    async function renderQuickstartTab() {
        const memBool = (v, fallback = false) => {
            if (v === undefined || v === null || v === '') return fallback;
            return v === true || v === 'true';
        };
        const mem = getChatu8Settings() || {};
        const scriptEnabled = memBool(mem.scriptEnabled, true);
        const modeVal = String(mem.mode || 'novelai');
        const naiKey = String(mem.novelaiApi || '');
        const naiModel = String(mem.novelaimode || '');
        const naiPreset = String(mem.yusheid_novelai || '');

        // 直接从内存读取 LLM 档案列表与当前配置（0 延迟秒开，不再切 3 次隐藏页签）
        const llmProfilesObj = mem.llm_profiles && typeof mem.llm_profiles === 'object' ? mem.llm_profiles : {};
        const llmProfileKeys = Object.keys(llmProfilesObj);
        const activeLlmName = String(mem.current_llm_profile || llmProfileKeys[0] || '');
        const activeLlmObj = llmProfilesObj[activeLlmName] || {};
        const llmProfile = {
            value: activeLlmName,
            options: llmProfileKeys.map((name) => ({ value: name, label: name, selected: name === activeLlmName })),
        };
        const llmUrl = String(activeLlmObj.api_url || '');
        const llmKey = String(activeLlmObj.api_key || '');
        const llmModel = String(activeLlmObj.model || '');

        const existingModelSel = document.getElementById('ch-llm_model_select');
        if (existingModelSel && existingModelSel.options?.length > 0) {
            const backendModels = [...existingModelSel.options]
                .map((o) => String(o.value || '').trim())
                .filter(Boolean);
            if (backendModels.length > 0) {
                quickstartPulledModels = Array.from(new Set([...backendModels, ...quickstartPulledModels]));
            }
        }

        const hasNaiKey = naiKey.trim().length >= 8;
        const hasLlmKey = llmKey.trim().length >= 6;
        const paraSettings = getParaSettings();

        const enablePresetsMap = mem.characterEnablePresets && typeof mem.characterEnablePresets === 'object'
            ? mem.characterEnablePresets
            : {};
        const enablePresetKeys = Object.keys(enablePresetsMap);
        const activeEnableKey = String(mem.characterEnablePresetId || enablePresetKeys[0] || '');
        const getEnableMemberCount = (key) => {
            const arr = enablePresetsMap[key]?.characters;
            return Array.isArray(arr) ? arr.length : 0;
        };
        const enablePresetSelObj = {
            value: activeEnableKey,
            options: enablePresetKeys.map((k) => ({ value: k, label: k, selected: k === activeEnableKey })),
        };
        const qsEnableSwitcherHtml = enablePresetKeys.length > 0 ? `
            <div class="st-chatu8-lite-enable-hero-bar" style="margin:0 0 12px;">
                <span class="st-chatu8-lite-enable-hero-label">当前启用</span>
                <select class="st-chatu8-lite-select st-chatu8-lite-enable-hero-select" data-field="qs-enable-preset" title="快速切换当前启用的角色名单">
                    ${renderOptionsHtml(enablePresetSelObj, '默认启用方案')}
                </select>
                <span class="st-chatu8-lite-enable-hero-count" data-role="qs-enable-count">${getEnableMemberCount(activeEnableKey)} 人</span>
                <button type="button" class="st-chatu8-para-mini-btn" data-action="qs-goto-enable-tab" title="打开「启用名单管理」进行多形态切换与增删">管理 →</button>
            </div>
        ` : '';

        bodyEl.innerHTML = `
            ${qsEnableSwitcherHtml}

            <div class="st-chatu8-lite-card highlight-card">
                <div class="st-chatu8-lite-card-head">
                    <div>
                        <div class="st-chatu8-lite-card-title">📥 一键导入配置包</div>
                        <div class="st-chatu8-lite-card-desc">导入 <code>.json</code> 配置文件（画风串、角色预览图与服装、LLM 预设与正则一步到位，自动保留本地已填密钥不被清空）</div>
                    </div>
                    <button type="button" class="st-chatu8-para-btn primary" data-action="pick-import-file">
                        <i class="fa-solid fa-file-import"></i>
                        <span>选择配置文件导入</span>
                    </button>
                </div>

                <div class="st-chatu8-lite-import-preview" data-role="import-preview-box" style="display:none;"></div>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-head">
                    <div>
                        <div class="st-chatu8-lite-card-title">🔑 填写你自己的密钥（导入配置后只需填这里）</div>
                        <div class="st-chatu8-lite-card-desc">保存时会自动开启智绘姬总开关并将生图渠道锁定为 <b>NovelAI</b></div>
                    </div>
                    <div class="st-chatu8-lite-badges">
                        <span class="st-chatu8-para-status-tag ${hasNaiKey ? 'up-to-date' : 'has-update'}">
                            NAI 密钥：${hasNaiKey ? '已填写 ✓' : '未填写'}
                        </span>
                        <span class="st-chatu8-para-status-tag ${hasLlmKey ? 'up-to-date' : ''}">
                            LLM 密钥：${hasLlmKey ? '已填写 ✓' : '未填/待配'}
                        </span>
                    </div>
                </div>

                <div class="st-chatu8-lite-grid-2">
                    <div class="st-chatu8-lite-field full-span">
                        <label>NovelAI API 密钥（以 <code>pst-</code> 开头的 Persistent Token）</label>
                        <div class="st-chatu8-lite-secret-row">
                            <input type="password" class="st-chatu8-lite-input" data-field="qs-nai-key" value="${escapeHtml(naiKey)}" placeholder="粘贴你自己的 NovelAI pst-... 密钥" autocomplete="off" />
                            <button type="button" class="st-chatu8-para-mini-btn" data-action="toggle-pwd" data-target="qs-nai-key">显示</button>
                        </div>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>LLM 接口地址（OpenAI 兼容 Base URL，通常以 <code>/v1</code> 结尾）</label>
                        <input type="text" class="st-chatu8-lite-input" data-field="qs-llm-url" value="${escapeHtml(llmUrl)}" placeholder="例如 https://api.openai.com/v1 或 http://127.0.0.1:2048/v1" />
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>LLM API 密钥（<code>sk-...</code>）</label>
                        <div class="st-chatu8-lite-secret-row">
                            <input type="password" class="st-chatu8-lite-input" data-field="qs-llm-key" value="${escapeHtml(llmKey)}" placeholder="粘贴你的 LLM API Key" autocomplete="off" />
                            <button type="button" class="st-chatu8-para-mini-btn" data-action="toggle-pwd" data-target="qs-llm-key">显示</button>
                        </div>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>当前 LLM 配置档案</label>
                        <select class="st-chatu8-lite-select" data-field="qs-llm-profile">
                            ${renderOptionsHtml(llmProfile, '默认档案')}
                        </select>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <div class="st-chatu8-lite-label-row">
                            <label data-role="qs-model-label">LLM 模型${quickstartPulledModels.length > 0 ? `（已拉取 ${quickstartPulledModels.length} 个，可直接选）` : '（点右侧拉取后直接选）'}</label>
                            <button type="button" class="st-chatu8-lite-link-btn" data-action="qs-toggle-manual-model">${quickstartManualModelOpen ? '收起手填' : '✏️ 手填/搜索'}</button>
                        </div>
                        <div class="st-chatu8-lite-secret-row">
                            <select class="st-chatu8-lite-select" data-field="qs-llm-model-select"></select>
                            <button type="button" class="st-chatu8-para-mini-btn" data-action="qs-fetch-models" title="用上方填好的接口地址与密钥直接获取可选模型列表">🔄 拉取模型</button>
                        </div>
                        <input type="search" class="st-chatu8-lite-input" data-field="qs-llm-model-filter" placeholder="🔍 输入关键词筛选上方模型下拉框（如 gemini / claude）..." style="margin-top:6px;display:${quickstartManualModelOpen && quickstartPulledModels.length > 0 ? 'block' : 'none'};" />
                        <input type="text" class="st-chatu8-lite-input" data-field="qs-llm-model" value="${escapeHtml(llmModel)}" placeholder="手动输入模型名称（如 claude-sonnet-4-5 / gemini-2.5-pro）" style="margin-top:6px;display:${quickstartManualModelOpen ? 'block' : 'none'};" />
                    </div>
                </div>

                <div class="st-chatu8-lite-row-between" style="margin-top:10px;">
                    <span class="st-chatu8-lite-muted">
                        当前状态：总开关 <b>${scriptEnabled ? '已开启' : '未开启'}</b> · 渠道 <b>${escapeHtml(modeVal || '未知')}</b>${naiModel ? ` · 模型 <b>${escapeHtml(naiModel)}</b>` : ''}${naiPreset ? ` · 画风 <b>${escapeHtml(naiPreset)}</b>` : ''}
                    </span>
                    <button type="button" class="st-chatu8-para-btn primary" data-action="qs-save-keys">
                        <i class="fa-solid fa-floppy-disk"></i>
                        <span>一键保存密钥并激活 NAI</span>
                    </button>
                </div>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-head">
                    <div>
                        <div class="st-chatu8-lite-card-title">📦 一键导出脱敏配置包（不含任何密钥）</div>
                        <div class="st-chatu8-lite-card-desc">自动剥离全部密钥、Token 与 Vertex 凭据，默认携带压缩后的角色/服装封面图</div>
                    </div>
                </div>

                <div class="st-chatu8-lite-secret-row" style="margin-top:8px;">
                    <input type="text" class="st-chatu8-lite-input" data-field="exp-note" placeholder="可选：配置备注（例如：国漫风 NAI4.5 + 角色立绘）" />
                    <button type="button" class="st-chatu8-para-btn cancel" data-action="do-export-share">
                        <i class="fa-solid fa-box-archive"></i>
                        <span>导出脱敏包</span>
                    </button>
                </div>

                <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                    <summary class="st-chatu8-lite-fold-summary">
                        <span>⚙️ 高级导出选项</span>
                        <span class="st-chatu8-lite-fold-hint">模块筛选 · 图片压缩 · 地址脱敏</span>
                    </summary>
                    <div class="st-chatu8-lite-fold-body">
                        <div class="st-chatu8-para-options-grid" style="padding:4px 0;">
                            <label class="st-chatu8-para-option">
                                <input type="checkbox" data-exp-mod="nai" checked />
                                <span>包含 NAI 参数与画风串预设</span>
                            </label>
                            <label class="st-chatu8-para-option">
                                <input type="checkbox" data-exp-mod="character" checked />
                                <span>包含角色外貌与服装预设库</span>
                            </label>
                            <label class="st-chatu8-para-option">
                                <input type="checkbox" data-exp-mod="llm" checked />
                                <span>包含 LLM 上下文提示词预设</span>
                            </label>
                            <label class="st-chatu8-para-option">
                                <input type="checkbox" data-exp-mod="regex" checked />
                                <span>包含正则过滤与插图显示设置</span>
                            </label>
                            <label class="st-chatu8-para-option">
                                <input type="checkbox" data-exp-mod="para" checked />
                                <span>包含段落生图助手配置</span>
                            </label>
                            <label class="st-chatu8-para-option" style="grid-column: 1 / -1;">
                                <input type="checkbox" data-exp-opt="scrubCustomUrls" />
                                <span>同时清空自定义反代/LLM 接口网址</span>
                            </label>
                        </div>

                        <div class="st-chatu8-lite-field" style="margin-top:6px;">
                            <label>预览立绘导出策略</label>
                            <select class="st-chatu8-lite-select" data-exp-opt="previewImageMode">
                                <option value="compressed" selected>🪶 轻量缩略预览图（默认推荐 · 体积缩小约 95%）</option>
                                <option value="original">🖼️ 无损高清原图（角色多时体积较大）</option>
                                <option value="none">🚫 不导出任何预览图（仅纯文本）</option>
                            </select>
                        </div>
                    </div>
                </details>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-title">✨ 快捷悬浮窗与界面净化</div>
                <div class="st-chatu8-para-options-grid" style="margin-top:6px;padding:4px 2px 0;">
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-field="floating-ball-enabled" ${paraSettings.floatingBallEnabled !== false ? 'checked' : ''} />
                        <span>启用屏幕快捷悬浮球（可自由拖动，一点即开本面板）</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-field="hide-complex-tabs" ${paraSettings.hideComplexChatu8Tabs ? 'checked' : ''} />
                        <span>隐藏原版智绘姬中 SD / ComfyUI / 视频等无关菜单</span>
                    </label>
                </div>
            </div>
        `;

        bindPasswordToggles(bodyEl);

        const qsModelSelectEl = bodyEl.querySelector('[data-field="qs-llm-model-select"]');
        const qsModelInputEl = bodyEl.querySelector('[data-field="qs-llm-model"]');
        const qsModelFilterEl = bodyEl.querySelector('[data-field="qs-llm-model-filter"]');
        const qsModelLabelEl = bodyEl.querySelector('[data-role="qs-model-label"]');
        const qsManualToggleBtn = bodyEl.querySelector('[data-action="qs-toggle-manual-model"]');

        const rebuildQsModelSelectOptions = (filterKeyword = '') => {
            if (!qsModelSelectEl || !qsModelInputEl) return;
            const currentVal = qsModelInputEl.value.trim();
            const kw = String(filterKeyword || '').trim().toLowerCase();
            const matchedModels = kw
                ? quickstartPulledModels.filter((m) => m.toLowerCase().includes(kw))
                : [...quickstartPulledModels];

            qsModelSelectEl.innerHTML = '';

            if (currentVal && !matchedModels.includes(currentVal)) {
                const curOpt = document.createElement('option');
                curOpt.value = currentVal;
                curOpt.textContent = quickstartPulledModels.length > 0
                    ? `${currentVal}（当前已设）`
                    : `${currentVal}`;
                qsModelSelectEl.appendChild(curOpt);
            }

            if (matchedModels.length === 0 && !currentVal) {
                const emptyOpt = document.createElement('option');
                emptyOpt.value = '';
                emptyOpt.textContent = kw
                    ? `未匹配到含 "${filterKeyword}" 的模型`
                    : '点右侧「🔄 拉取模型」直接选...';
                qsModelSelectEl.appendChild(emptyOpt);
            }

            for (const m of matchedModels) {
                const opt = document.createElement('option');
                opt.value = m;
                opt.textContent = m;
                qsModelSelectEl.appendChild(opt);
            }

            const manualOpt = document.createElement('option');
            manualOpt.value = '__manual__';
            manualOpt.textContent = '✏️ 手动输入自定义模型名称...';
            qsModelSelectEl.appendChild(manualOpt);

            if (currentVal) {
                qsModelSelectEl.value = currentVal;
            } else if (matchedModels.length > 0) {
                qsModelSelectEl.value = matchedModels[0];
                qsModelInputEl.value = matchedModels[0];
            } else {
                qsModelSelectEl.value = '';
            }

            if (qsModelLabelEl) {
                qsModelLabelEl.textContent = quickstartPulledModels.length > 0
                    ? `LLM 模型（已拉取 ${quickstartPulledModels.length} 个${kw ? `，筛出 ${matchedModels.length} 个` : ''}，直接下拉选）`
                    : 'LLM 模型（点右侧拉取后直接选）';
            }
        };

        const setQsManualBoxVisible = (visible, focusInput = false) => {
            quickstartManualModelOpen = Boolean(visible);
            if (qsModelInputEl) {
                qsModelInputEl.style.display = quickstartManualModelOpen ? 'block' : 'none';
            }
            if (qsModelFilterEl) {
                qsModelFilterEl.style.display =
                    quickstartManualModelOpen && quickstartPulledModels.length > 0 ? 'block' : 'none';
            }
            if (qsManualToggleBtn) {
                qsManualToggleBtn.textContent = quickstartManualModelOpen ? '收起手填' : '✏️ 手填/搜索';
            }
            if (focusInput && qsModelInputEl) {
                qsModelInputEl.focus();
            }
        };

        const persistSelectedQsModelToBackend = async (chosenModel) => {
            if (!chosenModel || !isBackendDomMounted()) return;
            const curUrl = bodyEl.querySelector('[data-field="qs-llm-url"]')?.value?.trim() || '';
            const curKey = bodyEl.querySelector('[data-field="qs-llm-key"]')?.value?.trim() || '';
            await withChatu8BackendTab('llm', async () => {
                if (curUrl) writeInput('ch-llm_api_url', curUrl);
                if (curKey) writeInput('ch-llm_api_key', curKey);
                const backendSel = document.getElementById('ch-llm_model_select');
                if (backendSel && Array.from(backendSel.options).some((o) => o.value === chosenModel)) {
                    writeInput('ch-llm_model_select', chosenModel);
                }
                writeInput('ch-llm_model_input', chosenModel);
                await delay(35);
                if (curUrl) {
                    document.getElementById('ch-save_llm_profile_button')?.click();
                }
            });
            await saveAllSettings();
        };

        rebuildQsModelSelectOptions();

        qsManualToggleBtn?.addEventListener('click', () => {
            setQsManualBoxVisible(!quickstartManualModelOpen, !quickstartManualModelOpen);
        });

        qsModelFilterEl?.addEventListener('input', () => {
            rebuildQsModelSelectOptions(qsModelFilterEl.value);
        });

        qsModelInputEl?.addEventListener('input', () => {
            const typed = qsModelInputEl.value.trim();
            if (qsModelSelectEl && typed && Array.from(qsModelSelectEl.options).some((o) => o.value === typed)) {
                qsModelSelectEl.value = typed;
            }
        });

        qsModelSelectEl?.addEventListener('change', async () => {
            const picked = qsModelSelectEl.value;
            if (picked === '__manual__') {
                setQsManualBoxVisible(true, true);
                rebuildQsModelSelectOptions(qsModelFilterEl?.value || '');
                return;
            }
            if (!picked) return;
            if (qsModelInputEl) {
                qsModelInputEl.value = picked;
            }
            await persistSelectedQsModelToBackend(picked);
            toastr.success(`已选定并同步模型：${picked}`, '🤖 LLM 模型已更新');
        });

        bodyEl.querySelector('[data-action="qs-fetch-models"]')?.addEventListener('click', async (e) => {
            const fetchBtn = e.currentTarget;
            const typedUrl = bodyEl.querySelector('[data-field="qs-llm-url"]')?.value?.trim() || '';
            const typedKey = bodyEl.querySelector('[data-field="qs-llm-key"]')?.value?.trim() || '';
            if (!typedUrl) {
                toastr.warning('请先在上方填写 LLM 接口地址（例如 http://127.0.0.1:2048/v1）再拉取模型。', '缺少接口地址');
                bodyEl.querySelector('[data-field="qs-llm-url"]')?.focus();
                return;
            }
            const origLabel = fetchBtn.textContent;
            fetchBtn.disabled = true;
            fetchBtn.textContent = '⏳ 拉取中...';
            try {
                const prevModel = qsModelInputEl?.value?.trim() || '';
                const models = await fetchLlmModelsSmart({
                    apiUrl: typedUrl,
                    apiKey: typedKey,
                    getRequestHeaders,
                });
                quickstartPulledModels = models;
                if (models.length >= 25 && qsModelFilterEl) {
                    qsModelFilterEl.style.display = 'block';
                }
                rebuildQsModelSelectOptions(qsModelFilterEl?.value || '');
                // 如果之前还没填模型，自动选中并保存第一个拉取到的模型
                if (!prevModel && models.length > 0 && qsModelInputEl) {
                    qsModelInputEl.value = models[0];
                    qsModelSelectEl.value = models[0];
                    await persistSelectedQsModelToBackend(models[0]);
                }
                try {
                    qsModelSelectEl?.focus();
                } catch {
                    // ignore
                }
                toastr.success(
                    `成功拉取 ${models.length} 个模型！直接点击左侧下拉框即可切换。`,
                    '🔄 模型列表已就绪',
                );
            } catch (err) {
                setQsManualBoxVisible(true, true);
                toastr.error(err?.message || String(err), '拉取模型失败');
            } finally {
                fetchBtn.disabled = false;
                fetchBtn.textContent = origLabel;
            }
        });

        bodyEl.querySelector('[data-field="qs-enable-preset"]')?.addEventListener('change', async (e) => {
            const nextKey = e.target.value;
            if (!nextKey || !enablePresetsMap[nextKey]) return;
            const countEl = bodyEl.querySelector('[data-role="qs-enable-count"]');
            const nextCount = getEnableMemberCount(nextKey);
            if (countEl) countEl.textContent = `${nextCount} 人`;
            mem.characterEnablePresetId = nextKey;
            await withChatu8BackendTab('character', async () => {
                const nativeSel = document.getElementById('character_enable_preset_id');
                const hasOption = nativeSel && [...nativeSel.options].some((o) => o.value === nextKey);
                if (hasOption) {
                    writeInput('character_enable_preset_id', nextKey);
                    await delay(40);
                }
            });
            liteTabSnapCache.delete('character');
            try {
                await saveAllSettings(true);
            } catch {
                // 原版防抖保存仍会兜底
            }
            toastr.success(`已切换启用角色名单：${nextKey}（${nextCount} 人）`, '启用名单已切换');
        });

        bodyEl.querySelector('[data-action="qs-goto-enable-tab"]')?.addEventListener('click', () => {
            currentTab = 'character';
            currentCharSubTab = 'enable';
            onTabChange?.(currentTab);
            modal.querySelectorAll('.st-chatu8-lite-tab').forEach((b) => {
                b.classList.toggle('active', b.dataset.tab === currentTab);
            });
            renderActiveTab(false);
        });

        bodyEl.querySelector('[data-field="qs-llm-profile"]')?.addEventListener('change', async (e) => {
            const val = e.target.value;
            await withChatu8BackendTab('llm', async () => {
                writeInput('ch-llm_profile_select', val);
                await delay(60);
                bodyEl.querySelector('[data-field="qs-llm-url"]').value = String(readInput('ch-llm_api_url', ''));
                bodyEl.querySelector('[data-field="qs-llm-key"]').value = String(readInput('ch-llm_api_key', ''));
                bodyEl.querySelector('[data-field="qs-llm-model"]').value = String(readInput('ch-llm_model_input', ''));
                const backendSel = readSelect('ch-llm_model_select');
                const backendOpts = (backendSel?.options || [])
                    .map((o) => String(o.value || '').trim())
                    .filter(Boolean);
                if (backendOpts.length > 0) {
                    quickstartPulledModels = backendOpts;
                }
            });
            rebuildQsModelSelectOptions(qsModelFilterEl?.value || '');
        });

        bodyEl.querySelector('[data-action="qs-save-keys"]')?.addEventListener('click', async () => {
            if (!isBackendDomMounted()) {
                toastr.error('智绘姬界面尚未加载完成，请稍等 2 秒后重试。', '智绘姬·NAI 极简前端');
                return;
            }
            const nextNaiKey = bodyEl.querySelector('[data-field="qs-nai-key"]').value.trim();
            const nextLlmUrl = bodyEl.querySelector('[data-field="qs-llm-url"]').value.trim();
            const nextLlmKey = bodyEl.querySelector('[data-field="qs-llm-key"]').value.trim();
            const nextLlmModel = bodyEl.querySelector('[data-field="qs-llm-model"]').value.trim();

            await withChatu8BackendTab('main', () => {
                writeInput('scriptEnabled', true);
                writeInput('mode', 'novelai');
                writeInput('videoChannel', 'none');
            });
            await withChatu8BackendTab('novelai', () => {
                writeInput('novelaiApi', nextNaiKey);
            });
            await withChatu8BackendTab('llm', async () => {
                if (nextLlmUrl) writeInput('ch-llm_api_url', nextLlmUrl);
                writeInput('ch-llm_api_key', nextLlmKey);
                if (nextLlmModel) writeInput('ch-llm_model_input', nextLlmModel);
                await delay(40);
                document.getElementById('ch-save_llm_profile_button')?.click();
            });

            await saveAllSettings();
            toastr.success('已保存密钥并自动激活 NovelAI 绘图模式！', '🎉 配置已就绪');
            await renderQuickstartTab();
            await refreshFooterStatus();
        });

        bodyEl.querySelector('[data-field="floating-ball-enabled"]')?.addEventListener('change', async (e) => {
            paraSettings.floatingBallEnabled = e.target.checked;
            syncFloatingBall?.();
            syncParaSettingsUI?.();
            await saveAllSettings();
        });

        bodyEl.querySelector('[data-field="hide-complex-tabs"]')?.addEventListener('change', async (e) => {
            paraSettings.hideComplexChatu8Tabs = e.target.checked;
            applyNavFilterClass?.();
            syncParaSettingsUI?.();
            await saveAllSettings();
        });

        bodyEl.querySelector('[data-action="do-export-share"]')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            const origHtml = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>正在压缩预览图并打包...</span>';
            try {
                const includeModules = {
                    nai: bodyEl.querySelector('[data-exp-mod="nai"]').checked,
                    character: bodyEl.querySelector('[data-exp-mod="character"]').checked,
                    llm: bodyEl.querySelector('[data-exp-mod="llm"]').checked,
                    regex: bodyEl.querySelector('[data-exp-mod="regex"]').checked,
                    para: bodyEl.querySelector('[data-exp-mod="para"]').checked,
                };
                const previewImageMode = bodyEl.querySelector('[data-exp-opt="previewImageMode"]')?.value || 'compressed';
                const scrubCustomUrls = bodyEl.querySelector('[data-exp-opt="scrubCustomUrls"]').checked;
                const shareNote = bodyEl.querySelector('[data-field="exp-note"]').value;

                await exportDesensitizedBundle({
                    getChatu8Settings,
                    getParaSettings,
                    pluginVersion,
                    scrubCustomUrls,
                    previewImageMode,
                    includeModules,
                    shareNote,
                    onProgress: (done, total) => {
                        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>正在压缩打包预览图 (${done}/${total})...</span>`;
                    },
                });
            } finally {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        });

        bodyEl.querySelector('[data-action="pick-import-file"]')?.addEventListener('click', () => {
            fileInputEl.value = '';
            fileInputEl.click();
        });

        if (pendingImportBundle) {
            showImportConfirmationBox(pendingImportBundle);
        }
    }

    function showImportConfirmationBox(parsed) {
        const previewBox = bodyEl.querySelector('[data-role="import-preview-box"]');
        if (!previewBox) return;

        const isLiteBundle = parsed && parsed.format === SHARE_BUNDLE_MAGIC && parsed.chatu8Settings;
        const isCharOnlyPack =
            !isLiteBundle &&
            parsed &&
            typeof parsed === 'object' &&
            !parsed.characterPresets &&
            (parsed.characters || parsed.outfits);
        const incomingChatu8 = isLiteBundle
            ? parsed.chatu8Settings
            : isCharOnlyPack
                ? {
                      ...(parsed.characters ? { characterPresets: parsed.characters } : {}),
                      ...(parsed.outfits ? { outfitPresets: parsed.outfits } : {}),
                  }
                : parsed;
        const incomingImagesMap =
            (isLiteBundle && parsed.configImages && typeof parsed.configImages === 'object' ? parsed.configImages : null) ||
            (parsed && parsed.configImages && typeof parsed.configImages === 'object' ? parsed.configImages : null) ||
            (parsed && parsed.images && typeof parsed.images === 'object' ? parsed.images : null) ||
            {};
        const incomingImageCount = Object.keys(incomingImagesMap).length;
        const imgCountBadge = incomingImageCount > 0
            ? ` · 含 ${incomingImageCount} 张预览立绘`
            : '';
        const noteHtml = isLiteBundle && parsed.note
            ? `<div class="st-chatu8-lite-import-note">📝 配置备注：${escapeHtml(parsed.note)}</div>`
            : '';
        const timeStr = isLiteBundle && parsed.exportedAt
            ? ` · 导出时间 ${escapeHtml(parsed.exportedAt.slice(0, 16).replace('T', ' '))}`
            : '';

        previewBox.style.display = 'block';
        previewBox.innerHTML = `
            <div class="st-chatu8-lite-import-confirm">
                <div class="st-chatu8-lite-card-title">✅ 已读取配置文件${timeStr}${imgCountBadge}</div>
                ${noteHtml}
                <div class="st-chatu8-lite-card-desc" style="margin:6px 0;">
                    导入过程会<b>自动保留本地已填写的 NAI 密钥和 LLM 密钥</b>，不会被配置包中的空值覆盖。请选择导入方式：
                </div>
                <div class="st-chatu8-lite-radio-row">
                    <label class="st-chatu8-para-option">
                        <input type="radio" name="chatu8_lite_import_mode" value="merge" checked />
                        <span>🔄 智能合并（推荐：保留本地原有的其他角色与预设，合并并更新导入项）</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="radio" name="chatu8_lite_import_mode" value="replace" />
                        <span>⚡ 完整对齐（除保留本地密钥外，其余预设列表与配置包完全一致）</span>
                    </label>
                </div>
                <div class="st-chatu8-lite-row-end" style="margin-top:10px;gap:8px;">
                    <button type="button" class="st-chatu8-para-btn cancel" data-action="cancel-import">取消</button>
                    <button type="button" class="st-chatu8-para-btn primary" data-action="confirm-import">
                        <i class="fa-solid fa-check"></i>
                        <span>立即应用配置并刷新页面</span>
                    </button>
                </div>
            </div>
        `;

        previewBox.querySelector('[data-action="cancel-import"]')?.addEventListener('click', () => {
            pendingImportBundle = null;
            previewBox.style.display = 'none';
        });

        previewBox.querySelector('[data-action="confirm-import"]')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            const origHtml = btn.innerHTML;
            btn.disabled = true;
            btn.textContent = '正在准备合并配置...';

            try {
                const modeRadio = previewBox.querySelector('input[name="chatu8_lite_import_mode"]:checked');
                const mergeMode = modeRadio?.value === 'replace' ? 'replace' : 'merge';

                const typedNaiKey = bodyEl.querySelector('[data-field="qs-nai-key"]')?.value?.trim() || '';
                const typedLlmKey = bodyEl.querySelector('[data-field="qs-llm-key"]')?.value?.trim() || '';
                const typedLlmUrl = bodyEl.querySelector('[data-field="qs-llm-url"]')?.value?.trim() || '';
                const typedLlmModel = bodyEl.querySelector('[data-field="qs-llm-model"]')?.value?.trim() || '';

                const chatu8Target = getChatu8Settings();
                if (!chatu8Target) {
                    toastr.error('未检测到智绘姬配置容器，请先安装并启用 st-chatu8。', '导入失败');
                    btn.disabled = false;
                    btn.innerHTML = origHtml;
                    return;
                }

                if (isBackendDomMounted() && (typedNaiKey || typedLlmKey)) {
                    if (typedNaiKey) {
                        await withChatu8BackendTab('novelai', async () => {
                            writeInput('novelaiApi', typedNaiKey);
                            await delay(50);
                        });
                    }
                    if (typedLlmKey) {
                        await withChatu8BackendTab('llm', async () => {
                            writeInput('ch-llm_api_key', typedLlmKey);
                            await delay(50);
                        });
                    }
                }

                if (typedNaiKey || typedLlmKey) {
                    try {
                        sessionStorage.setItem(
                            PENDING_KEYS_STORAGE_KEY,
                            JSON.stringify({
                                naiKey: typedNaiKey,
                                llmKey: typedLlmKey,
                                llmUrl: typedLlmUrl,
                                llmModel: typedLlmModel,
                            }),
                        );
                    } catch {
                        // 忽略 sessionStorage 限制
                    }
                }

                await delay(0);

                // 若已是本插件导出的标准脱敏分享包，无需在手机端对大 JSON 再跑一遍全局正则扫描
                let cleanIncoming;
                if (isLiteBundle && parsed?.securityAudit?.containsApiKeys === false) {
                    cleanIncoming = JSON.parse(JSON.stringify(incomingChatu8));
                    delete cleanIncoming.configImageStorage;
                    delete cleanIncoming.jiuguanStorage;
                    delete cleanIncoming.logState;
                } else {
                    cleanIncoming = sanitizeChatu8ConfigForShare(incomingChatu8, {
                        scrubCustomUrls: false,
                        stripHeavyMedia: false,
                    }).sanitized;
                }

                if (!hasRecognizedChatu8ConfigSection(cleanIncoming)) {
                    throw new Error('该配置文件中未找到可识别的智绘姬配置字段（如角色、服装、画风、LLM 或正则预设），已中止导入。');
                }

                if (mergeMode === 'replace' && chatu8Target.configImageStorage && typeof chatu8Target.configImageStorage === 'object') {
                    for (const k of Object.keys(chatu8Target.configImageStorage)) {
                        if (k.startsWith('cfgimg_')) {
                            delete chatu8Target.configImageStorage[k];
                        }
                    }
                }

                mergeImportedChatu8Config(chatu8Target, cleanIncoming, { mergeMode });
                normalizeChatu8PresetPhotoFields(chatu8Target, { pruneToActiveOnly: false });
                chatu8Target.mode = 'novelai';

                let restoredImgCount = 0;
                if (incomingImageCount > 0) {
                    btn.textContent = `正在还原预览图 (0 / ${incomingImageCount})...`;
                    restoredImgCount = await restoreChatu8ConfigImages(incomingImagesMap, chatu8Target, {
                        onProgress: (done, total) => {
                            btn.textContent = `正在还原预览图 (${done} / ${total})...`;
                        },
                    });
                }

                if (isLiteBundle && parsed.paragraphDrawSettings && typeof parsed.paragraphDrawSettings === 'object') {
                    const paraTarget = getParaSettings();
                    for (const [k, v] of Object.entries(parsed.paragraphDrawSettings)) {
                        if (v !== undefined) paraTarget[k] = v;
                    }
                }

                btn.textContent = '正在保存配置到酒馆（请勿关闭页面）...';
                await saveAllSettings(true, { throwOnError: true });

                pendingImportBundle = null;
                showCancellableReloadPopup({
                    restoredImgCount,
                    delaySeconds: 5,
                    onTick: (sec) => {
                        if (btn.isConnected) {
                            btn.textContent = `✅ 已保存，${sec}s 后刷新（点上方提示取消）`;
                        }
                    },
                    onCancel: () => {
                        if (btn.isConnected) {
                            btn.textContent = '已取消自动刷新（可手动刷新生效）';
                        }
                    },
                });
            } catch (err) {
                console.error('[st-chatu8-lite] 应用导入配置失败:', err);
                toastr.error(`导入未能完成保存：${err?.message || String(err)}`, '导入未成功（已阻止刷新）');
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        });
    }

    fileInputEl.addEventListener('change', async () => {
        const file = fileInputEl.files?.[0];
        if (!file) return;
        try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            const payload = parsed?.format === SHARE_BUNDLE_MAGIC ? parsed.chatu8Settings : parsed;
            if (!hasRecognizedChatu8ConfigSection(payload)) {
                toastr.error('该 JSON 文件不含可识别的智绘姬配置字段（如角色、服装、画风、LLM 或正则预设）。', '文件格式不支持');
                return;
            }
            pendingImportBundle = parsed;
            if (currentTab !== 'quickstart') {
                currentTab = 'quickstart';
                modal.querySelectorAll('.st-chatu8-lite-tab').forEach((b) => {
                    b.classList.toggle('active', b.dataset.tab === 'quickstart');
                });
                await renderQuickstartTab();
            } else {
                showImportConfirmationBox(parsed);
            }
        } catch (err) {
            console.error('[st-chatu8-lite] 解析导入 JSON 失败:', err);
            toastr.error('读取 JSON 配置文件失败，请确认文件未损坏。', '导入失败');
        } finally {
            fileInputEl.value = '';
        }
    });

    // ------------------------------------------------------------------------
    // Tab 2: 🎨 NAI 绘图核心调参
    // ------------------------------------------------------------------------
    async function renderNaiTab({ force = true, preloadOnly = false } = {}) {
        if (!isBackendDomMounted()) {
            if (!preloadOnly) bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

        const currentMode = String(getChatu8Settings()?.mode || 'novelai');

        const readNaiSnap = () => withChatu8BackendTab('novelai', () => ({
            apiKey: readInput('novelaiApi', ''),
            site: readSelect('novelaisite'),
            otherSite: readInput('novelaiOtherSite', ''),
            profile: readSelect('novelai_profile_id'),
            stylePreset: readSelect('yusheid_novelai'),
            autoLoadPresetParams: readInput('presetParamsAutoLoad_novelai', false),
            model: readSelect('novelaimode'),
            v5Effort: readInput('novelai_v5_effort', ''),
            sampler: readSelect('novelai_sampler'),
            schedule: readSelect('Schedule'),
            v5Schedule: readSelect('novelai_v5_schedule'),
            scale: readInput('nai3Scale', '5'),
            cfgRescale: readInput('cfg_rescale', '0'),
            width: readInput('novelai_width', '832'),
            height: readInput('novelai_height', '1216'),
            steps: readInput('novelai_steps', '28'),
            seed: readInput('novelai_seed', ''),
            variety: readInput('nai3Variety', false),
            aiCoords: readInput('AI_use_coords', true),
            sm: readInput('sm', false),
            dyn: readInput('dyn', false),
            fixedPos: readInput('fixedPrompt_novelai', ''),
            fixedEnd: readInput('fixedPrompt_end_novelai', ''),
            neg: readInput('negativePrompt_novelai', ''),
            aqt: readSelect('AQT_novelai'),
            ucp: readSelect('UCP_novelai'),
            quota: readNaiQuotaState(),
        }));
        lastSnapReaders.nai = readNaiSnap;

        let snap = !force && liteTabSnapCache.has('nai') ? liteTabSnapCache.get('nai') : null;
        if (!snap) {
            snap = await readNaiSnap();
            if (snap) liteTabSnapCache.set('nai', snap);
        }

        if (!snap) {
            if (!preloadOnly) bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }
        if (preloadOnly) return;

        // 双重保险：直接与 extension_settings.st_chatu8.yushe 内存源数据对齐，哪怕后台 DOM 尚未水合也绝不显示空白画师串
        const chatu8Mem = getChatu8Settings() || {};
        const yusheMap = chatu8Mem.yushe && typeof chatu8Mem.yushe === 'object' ? chatu8Mem.yushe : null;
        const activeYusheName = snap.stylePreset.value || chatu8Mem.yusheid_novelai || '默认';
        if ((!snap.stylePreset.options || snap.stylePreset.options.length === 0) && yusheMap) {
            const sortedNames = Object.keys(yusheMap).sort((a, b) => a.localeCompare(b, 'zh-CN'));
            snap.stylePreset = {
                value: activeYusheName,
                options: sortedNames.map((k) => ({
                    value: k,
                    label: k,
                    selected: k === activeYusheName,
                })),
            };
        }
        const activeMemPreset = yusheMap ? yusheMap[activeYusheName] : null;
        if (activeMemPreset && typeof activeMemPreset === 'object') {
            if (!snap.fixedPos && activeMemPreset.fixedPrompt) {
                snap.fixedPos = String(activeMemPreset.fixedPrompt);
            }
            if (!snap.fixedEnd && activeMemPreset.fixedPrompt_end) {
                snap.fixedEnd = String(activeMemPreset.fixedPrompt_end);
            }
            if (!snap.neg && activeMemPreset.negativePrompt) {
                snap.neg = String(activeMemPreset.negativePrompt);
            }
        }
        if (!snap.apiKey && chatu8Mem.novelaiApi) {
            snap.apiKey = String(chatu8Mem.novelaiApi);
        }

        const rawModelVal = String(snap.model.value || chatu8Mem.novelaimode || '').trim();
        if (!snap.model.value && rawModelVal && Array.isArray(snap.model.options)) {
            snap.model.value = rawModelVal;
            snap.model.options = snap.model.options.map((opt) => ({
                ...opt,
                selected: opt.value === rawModelVal,
            }));
        }
        const modelValStr = rawModelVal;
        const isV5 = modelValStr.includes('nai-diffusion-5');
        const isV5Full = modelValStr.startsWith('nai-diffusion-5-full');
        const isV3 = modelValStr.includes('nai-diffusion-3');
        const v5Effort = isV5Full && String(snap.v5Effort || chatu8Mem.novelai_v5_effort || 'high') === 'medium'
            ? 'medium'
            : 'high';
        const isV5MediumLocked = isV5Full && v5Effort === 'medium';

        bodyEl.innerHTML = `
            ${currentMode !== 'novelai' ? `
                <div class="st-chatu8-lite-banner-warn">
                    <span>⚠️ 当前智绘姬生图渠道处于「<b>${escapeHtml(currentMode)}</b>」，尚未切换到 NovelAI！</span>
                    <button type="button" class="st-chatu8-para-btn primary" data-action="switch-to-nai-now">一键切换为 NovelAI</button>
                </div>
            ` : ''}

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between">
                    <div class="st-chatu8-lite-card-title">📊 额度与连接状态</div>
                    <button type="button" class="st-chatu8-lite-quota-btn" data-action="check-nai-quota" title="查询 Anlas 点数余额与 V5 额度">
                        <i class="fa-solid fa-arrows-rotate"></i>
                        <span>查询额度</span>
                    </button>
                </div>
                <div class="st-chatu8-lite-quota-card" data-role="lite-nai-quota-panel" style="${snap.quota.visible ? '' : 'display:none;'}">
                    <div class="st-chatu8-lite-quota-header">
                        <div class="st-chatu8-lite-quota-tier">
                            <i class="fa-solid fa-gem st-chatu8-lite-quota-gem"></i>
                            <span class="st-chatu8-lite-quota-tier-name" data-quota-field="tierName">${escapeHtml(snap.quota.tierName)}</span>
                            <span class="st-chatu8-lite-quota-badge ${snap.quota.isWarnStatus ? 'is-warn' : 'is-valid'}" data-quota-field="statusBadge">${escapeHtml(snap.quota.statusText)}</span>
                        </div>
                        <div class="st-chatu8-lite-quota-time" data-quota-field="refreshTime" title="最近查询时间">${escapeHtml(snap.quota.refreshTime)}</div>
                    </div>
                    <div class="st-chatu8-lite-quota-v5" data-quota-field="v5Section" style="${snap.quota.v5Visible ? '' : 'display:none;'}">
                        <div class="st-chatu8-lite-quota-v5-head">
                            <span class="st-chatu8-lite-quota-label"><i class="fa-solid fa-bolt"></i> V5 模型额度</span>
                            <span class="st-chatu8-lite-quota-val">
                                <strong data-quota-field="v5Percent">${escapeHtml(snap.quota.v5Percent)}</strong>%
                                <span class="st-chatu8-lite-quota-sub" data-quota-field="v5Refill">${escapeHtml(snap.quota.v5Refill)}</span>
                            </span>
                        </div>
                        <div class="st-chatu8-lite-quota-track">
                            <div class="st-chatu8-lite-quota-bar" data-quota-field="v5Bar" style="width:${escapeHtml(snap.quota.v5Width)};${snap.quota.v5BarBg ? `background:${escapeHtml(snap.quota.v5BarBg)};` : ''}"></div>
                        </div>
                    </div>
                    <div class="st-chatu8-lite-quota-anlas">
                        <div class="st-chatu8-lite-quota-anlas-main">
                            <span class="st-chatu8-lite-quota-label"><i class="fa-solid fa-coins"></i> Anlas 点数余额</span>
                            <span class="st-chatu8-lite-quota-anlas-total" data-quota-field="anlasTotal">${escapeHtml(snap.quota.anlasTotal)}</span>
                        </div>
                        <div class="st-chatu8-lite-quota-anlas-sub">
                            <span data-quota-field="anlasFixed" title="本月订阅包含的固定点数">${escapeHtml(snap.quota.anlasFixed)}</span>
                            <span class="st-chatu8-lite-quota-sep">|</span>
                            <span data-quota-field="anlasPurchased" title="额外充值购买的永久点数">${escapeHtml(snap.quota.anlasPurchased)}</span>
                        </div>
                    </div>
                </div>

                <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                    <summary class="st-chatu8-lite-fold-summary">
                        <span>🔑 连接密钥、站点与配置档案</span>
                        <span class="st-chatu8-lite-fold-hint">${snap.apiKey ? '已填密钥 ✓' : '未填密钥'}</span>
                    </summary>
                    <div class="st-chatu8-lite-fold-body">
                        <div class="st-chatu8-lite-grid-2">
                            <div class="st-chatu8-lite-field full-span">
                                <label>NovelAI API 密钥（<code>pst-...</code>）</label>
                                <div class="st-chatu8-lite-secret-row">
                                    <input type="password" class="st-chatu8-lite-input" data-nai-bind="novelaiApi" value="${escapeHtml(snap.apiKey)}" placeholder="pst-..." autocomplete="off" />
                                    <button type="button" class="st-chatu8-para-mini-btn" data-action="toggle-pwd-bind" data-target="novelaiApi">显示</button>
                                </div>
                            </div>

                            <div class="st-chatu8-lite-field">
                                <label>连接站点</label>
                                <select class="st-chatu8-lite-select" data-nai-bind="novelaisite">
                                    ${renderOptionsHtml(snap.site, '官方站点')}
                                </select>
                            </div>

                            <div class="st-chatu8-lite-field">
                                <label>自定义反代地址</label>
                                <input type="text" class="st-chatu8-lite-input" data-nai-bind="novelaiOtherSite" value="${escapeHtml(snap.otherSite)}" placeholder="留空则使用官方接口" />
                            </div>

                            <div class="st-chatu8-lite-field full-span">
                                <label>NAI 整体配置档案</label>
                                <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                                    <select class="st-chatu8-lite-select" data-nai-bind="novelai_profile_id">
                                        ${renderOptionsHtml(snap.profile, '默认配置')}
                                    </select>
                                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="novelai_profile_load" data-skip-flush="1" title="读取所选档案">读取</button>
                                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="novelai_profile_save" title="保存到当前档案">保存</button>
                                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="novelai_profile_new" data-skip-flush="1" title="新建档案">新建</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </details>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-title">🖼️ 模型与尺寸</div>
                <div class="st-chatu8-lite-grid-2" style="margin-top:8px;">
                    <div class="st-chatu8-lite-field full-span">
                        <label>生成模型（Model）</label>
                        <select class="st-chatu8-lite-select" data-nai-bind="novelaimode" data-rerender-on-change="1">
                            ${renderOptionsHtml(snap.model, 'nai-diffusion-4-5-full')}
                        </select>
                    </div>

                    ${isV5Full ? `
                        <div class="st-chatu8-lite-field full-span">
                            <label>V5 质量档位</label>
                            <div class="st-chatu8-lite-effort-group" role="group" aria-label="V5 质量与算力档位">
                                <button type="button" class="st-chatu8-lite-effort-btn is-high ${v5Effort === 'high' ? 'active' : ''}" data-v5-effort="high">
                                    <i class="fa-solid fa-gem"></i>
                                    <span>High (高质量·23步)</span>
                                </button>
                                <button type="button" class="st-chatu8-lite-effort-btn is-medium ${v5Effort === 'medium' ? 'active' : ''}" data-v5-effort="medium">
                                    <i class="fa-solid fa-bolt"></i>
                                    <span>Medium (省流·14步)</span>
                                </button>
                            </div>
                        </div>
                    ` : ''}

                    <div class="st-chatu8-lite-field full-span">
                        <label>标准尺寸（宽 × 高）</label>
                        <div class="st-chatu8-lite-size-chips">
                            <button type="button" class="st-chatu8-para-mini-btn ${snap.width == 832 && snap.height == 1216 ? 'chip-active' : ''}" data-size-preset="832x1216">📱 竖图 832×1216</button>
                            <button type="button" class="st-chatu8-para-mini-btn ${snap.width == 1216 && snap.height == 832 ? 'chip-active' : ''}" data-size-preset="1216x832">🖥️ 横图 1216×832</button>
                            <button type="button" class="st-chatu8-para-mini-btn ${snap.width == 1024 && snap.height == 1024 ? 'chip-active' : ''}" data-size-preset="1024x1024">⬜ 方图 1024×1024</button>
                            <input type="number" class="st-chatu8-lite-input size-num" data-nai-bind="novelai_width" value="${escapeHtml(snap.width)}" step="64" min="256" max="2048" title="宽度" />
                            <span>×</span>
                            <input type="number" class="st-chatu8-lite-input size-num" data-nai-bind="novelai_height" value="${escapeHtml(snap.height)}" step="64" min="256" max="2048" title="高度" />
                        </div>
                    </div>
                </div>

                <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                    <summary class="st-chatu8-lite-fold-summary">
                        <span>⚙️ 进阶采样参数与开关</span>
                        <span class="st-chatu8-lite-fold-hint">${escapeHtml(isV5MediumLocked ? '14步' : `${snap.steps}步`)} · CFG ${escapeHtml(snap.scale)}</span>
                    </summary>
                    <div class="st-chatu8-lite-fold-body">
                        <div class="st-chatu8-lite-grid-2">
                            <div class="st-chatu8-lite-field">
                                <label>${isV5MediumLocked ? '步数（省流档已锁定 14 步）' : '步数（Steps，推荐 23~28）'}</label>
                                <input type="number" class="st-chatu8-lite-input" data-nai-bind="novelai_steps" value="${escapeHtml(isV5MediumLocked ? '14' : snap.steps)}" min="1" max="50" ${isV5MediumLocked ? 'disabled title="Medium（省流）档位已锁定为 14 步"' : ''} />
                            </div>

                            <div class="st-chatu8-lite-field">
                                <label>引导系数（CFG Scale） / Rescale</label>
                                <div class="st-chatu8-lite-secret-row">
                                    <input type="number" class="st-chatu8-lite-input" data-nai-bind="nai3Scale" value="${escapeHtml(snap.scale)}" step="0.1" min="1" max="15" title="Prompt Guidance (Scale)" />
                                    <input type="number" class="st-chatu8-lite-input" data-nai-bind="cfg_rescale" value="${escapeHtml(snap.cfgRescale)}" step="0.05" min="0" max="1" title="${isV5MediumLocked ? 'Medium（省流）档位不支持 CFG Rescale' : 'CFG Rescale'}" ${isV5MediumLocked ? 'disabled' : ''} />
                                </div>
                            </div>

                            <div class="st-chatu8-lite-field">
                                <label>${isV5MediumLocked ? '采样器（省流档已锁定 Euler Ancestral）' : '采样器（Sampler）'}</label>
                                <select class="st-chatu8-lite-select" data-nai-bind="novelai_sampler" ${isV5MediumLocked ? 'disabled title="Medium（省流）档位已锁定 Euler Ancestral 采样器"' : ''}>
                                    ${renderOptionsHtml(
                                        isV5MediumLocked && Array.isArray(snap.sampler?.options) && snap.sampler.options.length > 0
                                            ? {
                                                value: 'k_euler_ancestral',
                                                options: snap.sampler.options.map((opt) => ({
                                                    ...opt,
                                                    selected: opt.value === 'k_euler_ancestral',
                                                })),
                                            }
                                            : snap.sampler,
                                        'k_euler_ancestral'
                                    )}
                                </select>
                            </div>

                            <div class="st-chatu8-lite-field">
                                <label>${isV5 ? 'V5 噪点调度表' : '噪点调度表（Noise Schedule）'}</label>
                                <select class="st-chatu8-lite-select" data-nai-bind="${isV5 ? 'novelai_v5_schedule' : 'Schedule'}">
                                    ${renderOptionsHtml(isV5 ? snap.v5Schedule : snap.schedule, 'karras')}
                                </select>
                            </div>
                        </div>

                        <div class="st-chatu8-para-options-grid" style="margin-top:8px;padding:8px 10px;">
                            ${!isV5 ? `
                                <label class="st-chatu8-para-option">
                                    <input type="checkbox" data-nai-bind="nai3Variety" ${snap.variety ? 'checked' : ''} />
                                    <span>开启多样性（Variety+）</span>
                                </label>
                            ` : ''}
                            <label class="st-chatu8-para-option">
                                <input type="checkbox" data-nai-bind="AI_use_coords" ${snap.aiCoords ? 'checked' : ''} />
                                <span>启用 V4/V5 多角色 AI 自动站位坐标</span>
                            </label>
                            ${isV3 ? `
                                <label class="st-chatu8-para-option">
                                    <input type="checkbox" data-nai-bind="sm" ${snap.sm ? 'checked' : ''} />
                                    <span>SMEA（仅 V3）</span>
                                </label>
                                <label class="st-chatu8-para-option">
                                    <input type="checkbox" data-nai-bind="dyn" ${snap.dyn ? 'checked' : ''} />
                                    <span>SMEA DYN（仅 V3）</span>
                                </label>
                            ` : ''}
                        </div>
                    </div>
                </details>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between">
                    <div class="st-chatu8-lite-card-title">🖌️ 画师串预设</div>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-nai-bind="presetParamsAutoLoad_novelai" ${snap.autoLoadPresetParams ? 'checked' : ''} />
                        <span>切预设同步参数</span>
                    </label>
                </div>

                <div class="st-chatu8-lite-toolbar-row" style="margin:8px 0 0;">
                    <select class="st-chatu8-lite-select" data-nai-bind="yusheid_novelai" data-rerender-on-change="1" style="flex:1 1 160px;">
                        ${renderOptionsHtml(snap.stylePreset, '默认画风预设')}
                    </select>
                    <button type="button" class="st-chatu8-para-btn primary" data-nai-click="st_chatu8_tishici_update_style_novelai" style="padding:5px 12px;font-size:12.5px;" title="保存当前画师串预设">💾 保存</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_visual_select_novelai" data-skip-flush="1" title="打开可视化画师串预设面板">🖼️ 可视化</button>
                    ${wrapOverflowMenu(`
                        <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_new_novelai" data-skip-flush="1">新建</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_save_style_novelai">另存为</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_rename_novelai" data-skip-flush="1">重命名</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_import_novelai" data-skip-flush="1">导入</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_export_current_novelai" data-skip-flush="1">导出当前</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_export_all_novelai" data-skip-flush="1">导出全部</button>
                        <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-nai-click="st_chatu8_tishici_delete_style_novelai" data-skip-flush="1">删除</button>
                    `, '更多画师串操作')}
                </div>

                <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                    <summary class="st-chatu8-lite-fold-summary">
                        <span>📝 固定正负面提示词明细</span>
                        <span class="st-chatu8-lite-fold-hint">前置 · 后置 · 负面 · 质量词</span>
                    </summary>
                    <div class="st-chatu8-lite-fold-body">
                        <div class="st-chatu8-lite-field">
                            <label>前置固定正面提示词</label>
                            <textarea class="st-chatu8-para-demand-input" rows="3" data-nai-bind="fixedPrompt_novelai" placeholder="例如：1.2::artist:xxx::, masterpiece, very aesthetic...">${escapeHtml(snap.fixedPos)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-field" style="margin-top:8px;">
                            <label>后置固定正面提示词</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-nai-bind="fixedPrompt_end_novelai" placeholder="例如：best quality, absurdres, depth of field...">${escapeHtml(snap.fixedEnd)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-field" style="margin-top:8px;">
                            <label>固定负面提示词</label>
                            <textarea class="st-chatu8-para-demand-input" rows="3" data-nai-bind="negativePrompt_novelai" placeholder="例如：lowres, bad anatomy, bad hands, worst quality...">${escapeHtml(snap.neg)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-grid-2" style="margin-top:8px;">
                            <div class="st-chatu8-lite-field">
                                <label>官方正面质量词</label>
                                <select class="st-chatu8-lite-select" data-nai-bind="AQT_novelai">
                                    ${renderOptionsHtml(snap.aqt, '无')}
                                </select>
                            </div>
                            <div class="st-chatu8-lite-field">
                                <label>官方负面质量词</label>
                                <select class="st-chatu8-lite-select" data-nai-bind="UCP_novelai">
                                    ${renderOptionsHtml(snap.ucp, '无')}
                                </select>
                            </div>
                        </div>
                    </div>
                </details>
            </div>
        `;

        bodyEl.querySelector('[data-action="toggle-pwd-bind"]')?.addEventListener('click', (e) => {
            const btn = e.currentTarget;
            const input = bodyEl.querySelector('[data-nai-bind="novelaiApi"]');
            if (!input) return;
            input.type = input.type === 'password' ? 'text' : 'password';
            btn.textContent = input.type === 'password' ? '显示' : '隐藏';
        });

        bodyEl.querySelector('[data-action="switch-to-nai-now"]')?.addEventListener('click', async () => {
            await withChatu8BackendTab('main', () => {
                writeInput('scriptEnabled', true);
                writeInput('mode', 'novelai');
            });
            await saveAllSettings();
            toastr.success('已切换为 NovelAI 绘图渠道！', '智绘姬·NAI 极简前端');
            await renderNaiTab();
            await refreshFooterStatus();
        });

        bodyEl.querySelectorAll('[data-v5-effort]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const nextEffort = btn.dataset.v5Effort === 'medium' ? 'medium' : 'high';
                if (nextEffort === v5Effort) return;
                await withChatu8BackendTab('novelai', async () => {
                    const nativeBtn = document.getElementById(
                        nextEffort === 'medium' ? 'st_chatu8_effort_medium' : 'st_chatu8_effort_high'
                    );
                    if (nativeBtn) {
                        nativeBtn.click();
                    } else {
                        writeInput('novelai_v5_effort', nextEffort);
                        if (nextEffort === 'medium') {
                            writeInput('novelai_steps', '14');
                            writeInput('novelai_sampler', 'k_euler_ancestral');
                        } else if (String(readInput('novelai_steps', '')) === '14') {
                            writeInput('novelai_steps', '23');
                        }
                    }
                    const mem = getChatu8Settings();
                    if (mem && typeof mem === 'object') {
                        mem.novelai_v5_effort = nextEffort;
                        if (nextEffort === 'medium') {
                            mem.novelai_steps = 14;
                            mem.novelai_sampler = 'k_euler_ancestral';
                        }
                    }
                    await delay(60);
                });
                await saveAllSettings();
                await renderNaiTab();
                await refreshFooterStatus();
            });
        });

        bodyEl.querySelectorAll('[data-size-preset]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const [w, h] = btn.dataset.sizePreset.split('x');
                await withChatu8BackendTab('novelai', () => {
                    writeInput('novelai_size', `${w}x${h}`);
                    writeInput('novelai_width', w);
                    writeInput('novelai_height', h);
                });
                await renderNaiTab();
            });
        });

        attachDirtyTracking(bodyEl, 'data-nai-bind');

        bodyEl.querySelectorAll('[data-nai-bind]').forEach((el) => {
            el.addEventListener('change', async () => {
                const targetId = el.dataset.naiBind;
                const val = el.type === 'checkbox' ? el.checked : el.value;
                await withChatu8BackendTab('novelai', async () => {
                    writeInput(targetId, val);
                    delete el.dataset.userDirty;
                    await delay(50);
                });
                liteTabSnapCache.delete('nai');
                if (el.dataset.rerenderOnChange) {
                    await renderNaiTab();
                    await refreshFooterStatus();
                }
            });
        });

        const naiPresetIds = new Set(['novelai_profile_id', 'yusheid_novelai']);
        const naiQuotaAllowedIds = new Set(['novelaiApi', 'novelaisite', 'novelaiOtherSite']);

        const syncLiteQuotaDom = () => {
            const panelEl = bodyEl.querySelector('[data-role="lite-nai-quota-panel"]');
            if (!panelEl) return;
            const q = readNaiQuotaState();
            panelEl.style.display = q.visible ? '' : 'none';
            if (!q.visible) return;

            const setTxt = (field, val) => {
                const node = panelEl.querySelector(`[data-quota-field="${field}"]`);
                if (node && node.textContent !== val) node.textContent = val;
            };
            setTxt('tierName', q.tierName);
            setTxt('statusBadge', q.statusText);
            setTxt('refreshTime', q.refreshTime);
            setTxt('v5Percent', q.v5Percent);
            setTxt('v5Refill', q.v5Refill);
            setTxt('anlasTotal', q.anlasTotal);
            setTxt('anlasFixed', q.anlasFixed);
            setTxt('anlasPurchased', q.anlasPurchased);

            const badgeNode = panelEl.querySelector('[data-quota-field="statusBadge"]');
            if (badgeNode) {
                badgeNode.classList.toggle('is-warn', q.isWarnStatus);
                badgeNode.classList.toggle('is-valid', !q.isWarnStatus);
            }
            const v5SecNode = panelEl.querySelector('[data-quota-field="v5Section"]');
            if (v5SecNode) {
                v5SecNode.style.display = q.v5Visible ? '' : 'none';
            }
            const barNode = panelEl.querySelector('[data-quota-field="v5Bar"]');
            if (barNode) {
                barNode.style.width = q.v5Width;
                if (q.v5BarBg) {
                    barNode.style.background = q.v5BarBg;
                }
            }
        };

        const startNaiLiveSync = () => {
            stopNaiLiveSync();
            naiLiveSyncTimer = setInterval(() => {
                if (currentTab !== 'nai' || !document.body.contains(overlay)) {
                    stopNaiLiveSync();
                    return;
                }
                const contentRoot = queryContentRoot();
                if (!contentRoot || !contentRoot.querySelector('#novelaiApi')) {
                    return;
                }

                const backendQuotaBtn = document.getElementById('novelaiCheckQuotaBtn');
                const liteQuotaBtn = bodyEl.querySelector('[data-action="check-nai-quota"]');
                if (backendQuotaBtn && liteQuotaBtn) {
                    const defaultHtml = liteQuotaBtn.dataset.defaultHtml || liteQuotaBtn.innerHTML;
                    if (!liteQuotaBtn.dataset.defaultHtml) {
                        liteQuotaBtn.dataset.defaultHtml = defaultHtml;
                    }
                    const isBusy =
                        Boolean(backendQuotaBtn.disabled) ||
                        backendQuotaBtn.classList.contains('loading') ||
                        Boolean(backendQuotaBtn.querySelector('.fa-spin'));
                    liteQuotaBtn.disabled = isBusy;
                    if (isBusy) {
                        const txt = (backendQuotaBtn.textContent || '').trim() || '查询中...';
                        liteQuotaBtn.innerHTML = `<i class="fa-solid fa-arrows-rotate fa-spin"></i><span>${escapeHtml(txt)}</span>`;
                    } else if (liteQuotaBtn.innerHTML !== defaultHtml) {
                        liteQuotaBtn.innerHTML = defaultHtml;
                    }
                }

                const backendModelSel = document.getElementById('novelaimode');
                const liteModelSel = bodyEl.querySelector('[data-nai-bind="novelaimode"]');
                if (
                    backendModelSel &&
                    liteModelSel &&
                    document.activeElement !== liteModelSel &&
                    backendModelSel.value &&
                    backendModelSel.value !== liteModelSel.value
                ) {
                    renderNaiTab();
                    return;
                }

                const backendEffortEl = document.getElementById('novelai_v5_effort');
                const liteActiveEffortBtn = bodyEl.querySelector('.st-chatu8-lite-effort-btn.active');
                if (
                    backendEffortEl &&
                    liteActiveEffortBtn &&
                    (backendEffortEl.value || 'high') !== liteActiveEffortBtn.dataset.v5Effort
                ) {
                    renderNaiTab();
                    return;
                }

                // 若通过「🖼️ 可视化」切换了画师串预设，或后台刚完成异步水合，实时同步到面板（不打断正在编辑的输入框）
                const backendYusheSel = document.getElementById('yusheid_novelai');
                const liteYusheSel = bodyEl.querySelector('[data-nai-bind="yusheid_novelai"]');
                if (
                    backendYusheSel &&
                    liteYusheSel &&
                    document.activeElement !== liteYusheSel &&
                    backendYusheSel.options.length > 0 &&
                    (backendYusheSel.value !== liteYusheSel.value ||
                        backendYusheSel.options.length !== liteYusheSel.options.length)
                ) {
                    renderNaiTab();
                    return;
                }

                for (const promptId of ['fixedPrompt_novelai', 'fixedPrompt_end_novelai', 'negativePrompt_novelai']) {
                    const litePromptEl = bodyEl.querySelector(`[data-nai-bind="${promptId}"]`);
                    const backendPromptEl = document.getElementById(promptId);
                    if (
                        litePromptEl &&
                        backendPromptEl &&
                        document.activeElement !== litePromptEl &&
                        litePromptEl.dataset.userDirty !== '1'
                    ) {
                        const bVal = backendPromptEl.value ?? '';
                        if (bVal && litePromptEl.value !== bVal) {
                            litePromptEl.value = bVal;
                        }
                    }
                }

                syncLiteQuotaDom();
            }, 320);
        };

        bodyEl.querySelector('[data-action="check-nai-quota"]')?.addEventListener('click', async (e) => {
            const liteBtn = e.currentTarget;
            if (!liteBtn.dataset.defaultHtml) {
                liteBtn.dataset.defaultHtml = liteBtn.innerHTML;
            }
            liteBtn.disabled = true;
            liteBtn.innerHTML = '<i class="fa-solid fa-arrows-rotate fa-spin"></i><span>查询中...</span>';

            await withChatu8BackendTab('novelai', async () => {
                // 仅允许同步用户刚改过的 API Key 与站点字段，绝不触碰任何画师串与提示词字段
                flushBoundInputsToBackend(bodyEl, 'data-nai-bind', naiPresetIds, naiQuotaAllowedIds);
                await delay(40);
                const backendBtn = document.getElementById('novelaiCheckQuotaBtn');
                if (backendBtn) {
                    backendBtn.click();
                } else {
                    toastr.warning('当前智绘姬版本未找到额度查询按钮 (#novelaiCheckQuotaBtn)', '查询额度');
                }
                await delay(120);
            });

            syncLiteQuotaDom();
            const backendBtn = document.getElementById('novelaiCheckQuotaBtn');
            const stillBusy =
                backendBtn &&
                (Boolean(backendBtn.disabled) ||
                    backendBtn.classList.contains('loading') ||
                    Boolean(backendBtn.querySelector('.fa-spin')));
            if (!stillBusy) {
                liteBtn.disabled = false;
                liteBtn.innerHTML = liteBtn.dataset.defaultHtml;
            }
        });

        bodyEl.querySelectorAll('[data-nai-click]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const btnId = btn.dataset.naiClick;
                const skipFlush = Boolean(btn.dataset.skipFlush);
                await withChatu8BackendTab('novelai', async () => {
                    if (!skipFlush) {
                        flushBoundInputsToBackend(bodyEl, 'data-nai-bind', naiPresetIds);
                        await delay(30);
                    }
                    document.getElementById(btnId)?.click();
                    await delay(220);
                });
                if (btnId !== 'st_chatu8_tishici_visual_select_novelai') {
                    await renderNaiTab();
                }
            });
        });

        startNaiLiveSync();
    }

    // ------------------------------------------------------------------------
    // Tab 3: 👥 角色与服装完整管理（保留手动生成角色/服装预览图 + 全部正/背面字段）
    // ------------------------------------------------------------------------
    function startCharacterLiveSync() {
        stopCharLiveSync();

        const syncPhotoDom = (kind, backendImgId, presetSelectBind, liteImgRole, litePlaceholderRole) => {
            const liteImg = bodyEl.querySelector(`[data-role="${liteImgRole}"]`);
            const litePh = bodyEl.querySelector(`[data-role="${litePlaceholderRole}"]`);
            if (!liteImg || !litePh) return;

            const presetName = bodyEl.querySelector(`[data-char-bind="${presetSelectBind}"]`)?.value || '';
            const gallery = getPresetPhotoGalleryInfo(kind, presetName, getChatu8Settings());
            const state = readPhotoPreviewState(backendImgId);
            const prevSynced = liteImg.dataset.syncedSrc || '';
            if (state.hasImage) {
                if (prevSynced !== state.src) {
                    liteImg.src = state.src;
                    liteImg.dataset.syncedSrc = state.src;
                }
                liteImg.style.display = 'block';
                litePh.style.display = 'none';
            } else if (gallery.imageIds.length === 0) {
                // 仅当预设本身确实没有任何图片引用时才清空显示，绝不用后台未水合的空 img 抹掉已从数据库直读出来的预览图
                if (prevSynced !== '') {
                    liteImg.removeAttribute('src');
                    liteImg.dataset.syncedSrc = '';
                }
                liteImg.style.display = 'none';
                litePh.style.display = 'flex';
            }

            const total = gallery.imageIds.length || (state.hasImage ? 1 : 0);
            const cur = total > 0 ? Math.min(total, gallery.currentIndex + 1) : 0;

            const countBadge = bodyEl.querySelector(`[data-role="lite-${kind}-photo-count"]`);
            if (countBadge) {
                countBadge.style.display = total > 0 ? 'inline-flex' : 'none';
                countBadge.textContent = `${cur} / ${total}`;
            }
            const prevBtn = bodyEl.querySelector(`[data-photo-nav="${kind}:prev"]`);
            const nextBtn = bodyEl.querySelector(`[data-photo-nav="${kind}:next"]`);
            if (prevBtn) {
                prevBtn.style.display = total > 1 ? 'inline-flex' : 'none';
                prevBtn.disabled = cur <= 1;
            }
            if (nextBtn) {
                nextBtn.style.display = total > 1 ? 'inline-flex' : 'none';
                nextBtn.disabled = cur >= total;
            }
            const delBtn = bodyEl.querySelector(`[data-photo-inline-del="${kind}"]`);
            if (delBtn) {
                delBtn.style.display = total > 0 ? 'inline-flex' : 'none';
            }
        };

        const trackedActionBtns = [
            'char_photo_generate',
            'char_photo_generate_prompt',
            'char_photo_modify_character_prompt',
            'char_photo_character_data',
            'char_photo_prompt_translate',
            'outfit_photo_generate',
            'outfit_photo_generate_prompt',
            'outfit_photo_modify_prompt',
            'outfit_photo_prompt_translate',
        ];

        charLiveSyncTimer = setInterval(() => {
            if (currentTab !== 'character' || !document.body.contains(overlay)) {
                stopCharLiveSync();
                return;
            }
            const contentRoot = queryContentRoot();
            if (!contentRoot || !contentRoot.querySelector('#character_preset_id')) {
                return;
            }

            // 1. 若用户刚从「🖼️ 可视化」弹窗选了别的预设，自动整页刷新以对齐
            //    注意：当用户正在搜索过滤下拉框时，liteSel.options.length 会被筛选变短，
            //    必须以未筛选总数量（fullOptionCount）对比，且不要在搜索框获焦时强行重绘打断输入。
            const shouldSyncPresetSelect = (presetId) => {
                const backendSel = document.getElementById(presetId);
                const liteSel = bodyEl.querySelector(`[data-char-bind="${presetId}"]`);
                if (!backendSel || !liteSel || document.activeElement === liteSel) return false;
                if (!backendSel.value && liteSel.value) {
                    writeInput(presetId, liteSel.value);
                    return false;
                }
                const filterInput = bodyEl.querySelector(`[data-preset-filter-for="${presetId}"]`);
                const isSearchFocused = Boolean(filterInput && document.activeElement === filterInput);
                const expectedLen = liteSel.dataset.fullOptionCount
                    ? Number(liteSel.dataset.fullOptionCount)
                    : liteSel.options.length;
                if (backendSel.value && backendSel.value !== liteSel.value) {
                    return !isSearchFocused;
                }
                if (backendSel.options.length !== expectedLen) {
                    return !isSearchFocused;
                }
                return false;
            };

            if (currentCharSubTab === 'char') {
                if (shouldSyncPresetSelect('character_preset_id')) {
                    renderCharacterTab();
                    return;
                }
                syncPhotoDom('char', 'char_photo_preview', 'character_preset_id', 'lite-char-photo-img', 'lite-char-photo-empty');
            } else if (currentCharSubTab === 'outfit') {
                if (shouldSyncPresetSelect('outfit_preset_id')) {
                    renderCharacterTab();
                    return;
                }
                syncPhotoDom('outfit', 'outfit_photo_preview', 'outfit_preset_id', 'lite-outfit-photo-img', 'lite-outfit-photo-empty');
            }

            // 2. 实时同步生图 / AI 生成提示词 / 翻译按钮的忙碌禁用状态与进度文字
            for (const btnId of trackedActionBtns) {
                const backendBtn = document.getElementById(btnId);
                const liteBtn = bodyEl.querySelector(`[data-char-async-btn="${btnId}"]`);
                if (!backendBtn || !liteBtn) continue;

                const defaultHtml = liteBtn.dataset.defaultHtml || liteBtn.innerHTML;
                if (!liteBtn.dataset.defaultHtml) {
                    liteBtn.dataset.defaultHtml = defaultHtml;
                }

                const isBusy = Boolean(backendBtn.disabled);
                liteBtn.disabled = isBusy;
                if (isBusy) {
                    const backendTxt = (backendBtn.textContent || '').trim() || '处理中...';
                    liteBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> <span>${escapeHtml(backendTxt)}</span>`;
                } else if (liteBtn.innerHTML !== defaultHtml) {
                    liteBtn.innerHTML = defaultHtml;
                }
            }

            // 3. 实时把 AI 生成提示词 / 角色数据 / 翻译写回的文本框同步到极简面板（不打断用户正在输入的焦点框）
            bodyEl.querySelectorAll('[data-char-bind]').forEach((liteEl) => {
                if (document.activeElement === liteEl || liteEl.tagName === 'SELECT' || liteEl.dataset.userDirty === '1') return;
                const id = liteEl.dataset.charBind;
                const backendEl = document.getElementById(id);
                if (!backendEl) return;
                if (liteEl.type === 'checkbox') {
                    const bVal = Boolean(backendEl.checked);
                    if (liteEl.checked !== bVal) liteEl.checked = bVal;
                } else {
                    const bVal = backendEl.value ?? '';
                    if (liteEl.value !== bVal) {
                        liteEl.value = bVal;
                        if (liteEl.dataset.tagBoxSource === '1') {
                            refreshTagBoxEditorDom(liteEl.closest('[data-tag-editor]'));
                        }
                    }
                }
            });
        }, 420);
    }

    async function renderCharacterTab({ force = true, preloadOnly = false } = {}) {
        if (!preloadOnly) stopCharLiveSync();
        if (!isBackendDomMounted()) {
            if (!preloadOnly) bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }
        if (!preloadOnly && (!hasNormalizedCharPhotosOnce || force)) {
            normalizeChatu8PresetPhotoFields(getChatu8Settings(), { pruneToActiveOnly: false });
            hasNormalizedCharPhotosOnce = true;
        }

        const readCharacterSnap = () => withChatu8BackendTab('character', () => ({
            // 1. 角色预览图 & 照片参考 + 全部正背面外貌字段
            charPreset: readSelect('character_preset_id'),
            charPhoto: readPhotoPreviewState('char_photo_preview'),
            charPhotoPrompt: readInput('char_photo_prompt', ''),
            charPhotoDesc: readInput('char_photo_description', ''),
            charSendPhoto: readInput('char_send_photo', false),

            charNameCN: readInput('char_nameCN', ''),
            charNameEN: readInput('char_nameEN', ''),
            charTraits: readInput('char_characterTraits', ''),
            charFace: readInput('char_facialFeatures', ''),
            charFaceBack: readInput('char_facialFeaturesBack', ''),
            charUpperSFW: readInput('char_upperBodySFW', ''),
            charUpperSFWBack: readInput('char_upperBodySFWBack', ''),
            charFullSFW: readInput('char_fullBodySFW', ''),
            charFullSFWBack: readInput('char_fullBodySFWBack', ''),
            charUpperNSFW: readInput('char_upperBodyNSFW', ''),
            charUpperNSFWBack: readInput('char_upperBodyNSFWBack', ''),
            charFullNSFW: readInput('char_fullBodyNSFW', ''),
            charFullNSFWBack: readInput('char_fullBodyNSFWBack', ''),
            charNeg: readInput('char_negative', ''),
            charOutfitList: readInput('char_outfit_list', ''),
            charOutfitSelector: readSelect('char_outfit_selector'),

            // 2. 服装预览图 + 全部正背面字段
            outfitPreset: readSelect('outfit_preset_id'),
            outfitPhoto: readPhotoPreviewState('outfit_photo_preview'),
            outfitPhotoPrompt: readInput('outfit_photo_prompt', ''),
            outfitSendPhoto: readInput('outfit_send_photo', false),

            outfitNameCN: readInput('outfit_nameCN', ''),
            outfitNameEN: readInput('outfit_nameEN', ''),
            outfitUpper: readInput('outfit_upperBody', ''),
            outfitUpperBack: readInput('outfit_upperBodyBack', ''),
            outfitFull: readInput('outfit_fullBody', ''),
            outfitFullBack: readInput('outfit_fullBodyBack', ''),

            // 3. 角色启用 + 通用角色启用 + 通用服装启用
            enablePreset: readSelect('character_enable_preset_id'),
            bindCard: readInput('character_enable_bind_card', ''),
            bindChat: readInput('character_enable_bind_chat', ''),
            enableCharList: readInput('character_enable_list', ''),
            enableCharSelector: readSelect('character_enable_selector'),

            commonCharPreset: readSelect('character_common_preset_id'),
            commonCharList: readInput('character_common_list', ''),
            commonCharSelector: readSelect('character_common_selector'),

            enableOutfitPreset: readSelect('outfit_enable_preset_id'),
            enableOutfitList: readInput('outfit_enable_list', ''),
            enableOutfitSelector: readSelect('outfit_enable_selector'),
        }));
        lastSnapReaders.character = readCharacterSnap;

        let snap = !force && liteTabSnapCache.has('character') ? liteTabSnapCache.get('character') : null;
        if (!snap) {
            snap = await readCharacterSnap();
            if (snap) liteTabSnapCache.set('character', snap);
        }

        if (!snap) {
            if (!preloadOnly) bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }
        if (preloadOnly) return;

        const charGallery = getPresetPhotoGalleryInfo('char', snap.charPreset.value, getChatu8Settings());
        const outfitGallery = getPresetPhotoGalleryInfo('outfit', snap.outfitPreset.value, getChatu8Settings());
        const charPhotoTotal = charGallery.imageIds.length || (snap.charPhoto.hasImage ? 1 : 0);
        const charPhotoCur = charPhotoTotal > 0 ? Math.min(charPhotoTotal, charGallery.currentIndex + 1) : 0;
        const outfitPhotoTotal = outfitGallery.imageIds.length || (snap.outfitPhoto.hasImage ? 1 : 0);
        const outfitPhotoCur = outfitPhotoTotal > 0 ? Math.min(outfitPhotoTotal, outfitGallery.currentIndex + 1) : 0;

        const charOutfitCandidates = collectTagCandidates(snap.charOutfitSelector, snap.outfitPreset);
        const enableCharCandidates = collectTagCandidates(snap.enableCharSelector, snap.charPreset);
        const commonCharCandidates = collectTagCandidates(snap.commonCharSelector, snap.charPreset);
        const enableOutfitCandidates = collectTagCandidates(snap.enableOutfitSelector, snap.outfitPreset);

        const enableItemsList = currentCharSubTab === 'enable' ? parseEnableListItems(snap.enableCharList) : [];
        const enableItemsSet = new Set(enableItemsList);
        const variantData = currentCharSubTab === 'enable'
            ? computeEffectiveVariantGroups(getChatu8Settings()?.characterPresets || {}, getParaSettings())
            : { groups: [], customGroups: [], autoGroups: [], hiddenAutoKeys: [] };
        const visibleVariantGroups = currentCharSubTab === 'enable'
            ? variantData.groups.filter((g) => g.members.some((m) => enableItemsSet.has(m)))
            : [];
        const variantSwitcherHtml = currentCharSubTab === 'enable' ? `
            <div class="st-chatu8-lite-variant-box" data-role="variant-switcher-box">
                <div class="st-chatu8-lite-variant-head">
                    <div class="st-chatu8-lite-variant-title-row">
                        <span class="st-chatu8-lite-variant-title">🔄 多形态快速切换</span>
                        <span class="st-chatu8-lite-variant-badge">${visibleVariantGroups.length} 组</span>
                    </div>
                    <button type="button" class="st-chatu8-para-mini-btn" data-action="manage-variant-groups" title="自定义合并平行角色（如 唐舞琳+唐舞灵、霍雨儿+霍雨瞳）">⚙️ 管理/自定义分组</button>
                </div>
                ${visibleVariantGroups.length > 0 ? `
                    <div class="st-chatu8-lite-variant-rows">
                        ${visibleVariantGroups.map((g) => {
                            const activeMembers = g.members.filter((m) => enableItemsSet.has(m));
                            const hasConflict = activeMembers.length > 1;
                            return `
                                <div class="st-chatu8-lite-variant-row ${hasConflict ? 'has-conflict' : ''}">
                                    <span class="st-chatu8-lite-variant-name" title="${escapeHtml(g.source === 'custom' ? '自定义互斥分组' : '自动识别同名分组')}${hasConflict ? '（警告：当前同时启用了多个形态）' : ''}">
                                        ${g.source === 'custom' ? '<span class="st-chatu8-lite-variant-custom-dot" title="自定义分组">●</span>' : ''}${escapeHtml(g.name)}${hasConflict ? ` <span class="st-chatu8-lite-variant-warn" title="当前同时启用了 ${activeMembers.length} 个形态，点击任一按钮自动只保留它">⚠${activeMembers.length}</span>` : ''}
                                    </span>
                                    <div class="st-chatu8-lite-variant-pills">
                                        ${g.members.map((m) => {
                                            const active = enableItemsSet.has(m);
                                            const label = getVariantShortLabel(m, g.name, g.members);
                                            const gInfo = getPresetPhotoGalleryInfo('char', m, getChatu8Settings());
                                            const coverId = gInfo.imageIds[gInfo.currentIndex] || '';
                                            const thumbHtml = coverId
                                                ? `<img class="st-chatu8-lite-variant-thumb" data-variant-thumb-id="${escapeHtml(coverId)}" data-variant-thumb-name="${escapeHtml(m)}" alt="" title="点击/悬停查看立绘预览" />`
                                                : '';
                                            return `<button type="button" class="st-chatu8-lite-variant-pill ${active ? 'is-active' : ''} ${coverId ? 'has-thumb' : ''}" data-variant-group-id="${escapeHtml(g.id)}" data-variant-target="${escapeHtml(m)}" data-variant-cover-id="${escapeHtml(coverId)}" title="${escapeHtml(m)}${active ? '（当前已启用）' : '（点击切换为此形态）'}">${thumbHtml}<span class="st-chatu8-lite-variant-pill-label">${active ? '✓ ' : ''}${escapeHtml(label)}</span></button>`;
                                        }).join('')}
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                ` : `
                    <div class="st-chatu8-lite-variant-empty">当前名单暂无匹配的多形态角色，点击右上「管理/自定义分组」可自由建组或合并平行角色。</div>
                `}
            </div>
        ` : '';

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-subtabs">
                <button type="button" class="st-chatu8-para-mini-btn ${currentCharSubTab === 'char' ? 'chip-active' : ''}" data-char-sub="char">👤 角色外貌设定</button>
                <button type="button" class="st-chatu8-para-mini-btn ${currentCharSubTab === 'outfit' ? 'chip-active' : ''}" data-char-sub="outfit">👗 服装预设库</button>
                <button type="button" class="st-chatu8-para-mini-btn ${currentCharSubTab === 'enable' ? 'chip-active' : ''}" data-char-sub="enable">✅ 启用名单管理</button>
            </div>

            ${currentCharSubTab === 'char' ? `
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-toolbar-row">
                        ${(snap.charPreset?.options?.length || 0) > 6 ? `
                            <input type="search" class="st-chatu8-lite-input" data-preset-filter-for="character_preset_id" placeholder="🔍 搜索角色..." style="flex:0 1 150px;min-width:115px;" autocomplete="off" />
                        ` : ''}
                        <select class="st-chatu8-lite-select" data-char-bind="character_preset_id" data-rerender-on-change="1" style="flex:1 1 160px;">
                            ${renderOptionsHtml(snap.charPreset, '暂无角色预设')}
                        </select>
                        <button type="button" class="st-chatu8-para-btn primary" data-char-click="character_update" style="padding:6px 12px;font-size:12.5px;">💾 保存</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_visual_select" data-skip-flush="1" title="打开可视化角色卡片选择">🖼️ 可视化</button>
                        ${wrapOverflowMenu(`
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_new" data-skip-flush="1">新建</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_save_as">另存为</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_rename">重命名</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_import" data-skip-flush="1">导入</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_export">导出当前</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_export_all">导出全部</button>
                            <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-char-click="character_delete" data-skip-flush="1">删除</button>
                        `, '更多角色预设操作')}
                    </div>
                </div>

                <!-- 角色预览图 & 手动生图专区 -->
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-card-title" style="margin-bottom:8px;">🖼️ 角色预览图</div>
                    <div class="st-chatu8-lite-photo-layout">
                        <div class="st-chatu8-lite-photo-col">
                            <div class="st-chatu8-lite-photo-box" data-role="lite-char-photo-zoom" title="点击全屏查看 / 左右滑动切换多张预览图">
                                <button type="button" class="st-chatu8-lite-photo-nav prev" data-photo-nav="char:prev" style="display:${charPhotoTotal > 1 ? 'inline-flex' : 'none'};" ${charPhotoCur <= 1 ? 'disabled' : ''} title="上一张">&lsaquo;</button>
                                <img
                                    data-role="lite-char-photo-img"
                                    data-synced-src="${snap.charPhoto.hasImage ? escapeHtml(snap.charPhoto.src) : ''}"
                                    ${snap.charPhoto.hasImage ? `src="${escapeHtml(snap.charPhoto.src)}"` : ''}
                                    style="display:${snap.charPhoto.hasImage ? 'block' : 'none'};"
                                    alt="角色预览图"
                                />
                                <button type="button" class="st-chatu8-lite-photo-nav next" data-photo-nav="char:next" style="display:${charPhotoTotal > 1 ? 'inline-flex' : 'none'};" ${charPhotoCur >= charPhotoTotal ? 'disabled' : ''} title="下一张">&rsaquo;</button>
                                <span class="st-chatu8-lite-photo-count" data-role="lite-char-photo-count" style="display:${charPhotoTotal > 0 ? 'inline-flex' : 'none'};">${charPhotoCur} / ${charPhotoTotal}</span>
                                <div class="st-chatu8-lite-photo-empty" data-role="lite-char-photo-empty" style="display:${snap.charPhoto.hasImage ? 'none' : 'flex'};">
                                    <i class="fa-solid fa-image"></i>
                                    <span>暂无角色预览图</span>
                                </div>
                            </div>
                            <div class="st-chatu8-lite-photo-subbtns">
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="char_photo_upload" data-skip-flush="1">
                                    <i class="fa-solid fa-upload"></i> 上传
                                </button>
                                <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-photo-inline-del="char" style="display:${charPhotoTotal > 0 ? 'inline-flex' : 'none'};" title="删除当前这张角色预览图">
                                    <i class="fa-solid fa-trash-can"></i> 删图
                                </button>
                                <label class="st-chatu8-para-option" title="生图请求时将此照片发给多模态 LLM 参考">
                                    <input type="checkbox" data-char-bind="char_send_photo" ${snap.charSendPhoto ? 'checked' : ''} />
                                    <span>发送图片</span>
                                </label>
                            </div>
                        </div>

                        <div class="st-chatu8-lite-photo-prompt-col">
                            <div class="st-chatu8-lite-photo-gen-btns">
                                <button type="button" class="st-chatu8-para-btn primary" data-char-async-btn="char_photo_generate" style="padding:7px 13px;font-size:12.5px;">
                                    <i class="fa-solid fa-wand-magic-sparkles"></i>
                                    <span>生成图片</span>
                                </button>
                                <button type="button" class="st-chatu8-para-btn cancel" data-char-async-btn="char_photo_generate_prompt" style="padding:7px 11px;font-size:12.5px;">
                                    <i class="fa-solid fa-lightbulb"></i>
                                    <span>生成图片提示词</span>
                                </button>
                            </div>
                            <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                                <summary class="st-chatu8-lite-fold-summary">
                                    <span>✨ 预览图提示词 &amp; AI 工具</span>
                                    <span class="st-chatu8-lite-fold-hint">修改 · 提取 · 翻译</span>
                                </summary>
                                <div class="st-chatu8-lite-fold-body">
                                    <div class="st-chatu8-lite-field">
                                        <label>预览图提示词</label>
                                        <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="char_photo_prompt" placeholder="输入用于生成角色图片的提示词...">${escapeHtml(snap.charPhotoPrompt)}</textarea>
                                    </div>
                                    <div class="st-chatu8-lite-photo-gen-btns" style="margin-top:6px;">
                                        <button type="button" class="st-chatu8-para-mini-btn" data-char-async-btn="char_photo_modify_character_prompt" title="用 AI 根据需求修改下方角色外貌提示词">
                                            <i class="fa-solid fa-pen-to-square"></i>
                                            <span>修改角色提示词</span>
                                        </button>
                                        <button type="button" class="st-chatu8-para-mini-btn" data-char-async-btn="char_photo_character_data" title="从上下文提取生成角色外貌数据">
                                            <i class="fa-solid fa-database"></i>
                                            <span>角色数据</span>
                                        </button>
                                        <button type="button" class="st-chatu8-para-mini-btn" data-char-async-btn="char_photo_prompt_translate" title="将提示词翻译为英文 Tag">
                                            <i class="fa-solid fa-language"></i>
                                            <span>翻译</span>
                                        </button>
                                    </div>
                                    <div class="st-chatu8-lite-field" style="margin-top:6px;">
                                        <label>图片补充说明（可选）</label>
                                        <input type="text" class="st-chatu8-lite-input" data-char-bind="char_photo_description" value="${escapeHtml(snap.charPhotoDesc)}" placeholder="可选：给多模态模型的图片说明" />
                                    </div>
                                </div>
                            </details>
                        </div>
                    </div>
                </div>

                <!-- 角色外貌正背面完整字段 -->
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-card-title" style="margin-bottom:8px;">📝 角色基础设定</div>
                    <div class="st-chatu8-lite-grid-2">
                        <div class="st-chatu8-lite-field">
                            <label>角色中文名</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="char_nameCN" value="${escapeHtml(snap.charNameCN)}" placeholder="例如：穆宁雪" />
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>英文名 / 标签</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="char_nameEN" value="${escapeHtml(snap.charNameEN)}" placeholder="例如：1girl, solo" />
                        </div>
                        <div class="st-chatu8-lite-field full-span">
                            <label>角色特征</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_characterTraits" placeholder="角色的身份、年龄感、标志性特征...">${escapeHtml(snap.charTraits)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-field full-span">
                            <label>五官外貌（正面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_facialFeatures" placeholder="发色、瞳色、正面刘海与脸部特征...">${escapeHtml(snap.charFace)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-field full-span">
                            <label>关联服装</label>
                            ${renderTagBoxEditorHtml({
                                listId: 'char_outfit_list',
                                rawValue: snap.charOutfitList,
                                candidates: charOutfitCandidates,
                                refreshBtnId: 'char_outfit_refresh',
                                itemKind: 'outfit',
                                pickerPlaceholder: '➕ 从服装预设库点选关联到该角色...',
                                inputPlaceholder: '或手动输入服装名回车添加...',
                            })}
                        </div>
                    </div>

                    <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                        <summary class="st-chatu8-lite-fold-summary">
                            <span>🧩 身体 / 背面 / NSFW / 专属负面</span>
                            <span class="st-chatu8-lite-fold-hint">完整 10 个扩展槽位</span>
                        </summary>
                        <div class="st-chatu8-lite-fold-body">
                            <div class="st-chatu8-lite-grid-2">
                                <div class="st-chatu8-lite-field full-span">
                                    <label>五官外貌（背面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_facialFeaturesBack" placeholder="后脑发型、马尾/披发背影、发饰背面...">${escapeHtml(snap.charFaceBack)}</textarea>
                                </div>

                                <div class="st-chatu8-lite-field">
                                    <label>上半身 SFW（正面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_upperBodySFW" placeholder="上半身正面体型/默认常服...">${escapeHtml(snap.charUpperSFW)}</textarea>
                                </div>
                                <div class="st-chatu8-lite-field">
                                    <label>上半身 SFW（背面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_upperBodySFWBack" placeholder="上半身背面特征/披风/后背细节...">${escapeHtml(snap.charUpperSFWBack)}</textarea>
                                </div>

                                <div class="st-chatu8-lite-field">
                                    <label>全身 SFW（正面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_fullBodySFW" placeholder="全身/下半身正面补充特征...">${escapeHtml(snap.charFullSFW)}</textarea>
                                </div>
                                <div class="st-chatu8-lite-field">
                                    <label>全身 SFW（背面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_fullBodySFWBack" placeholder="全身/下半身背面补充特征...">${escapeHtml(snap.charFullSFWBack)}</textarea>
                                </div>

                                <div class="st-chatu8-lite-field">
                                    <label>上半身 NSFW（正面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_upperBodyNSFW">${escapeHtml(snap.charUpperNSFW)}</textarea>
                                </div>
                                <div class="st-chatu8-lite-field">
                                    <label>上半身 NSFW（背面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_upperBodyNSFWBack">${escapeHtml(snap.charUpperNSFWBack)}</textarea>
                                </div>

                                <div class="st-chatu8-lite-field">
                                    <label>全身 NSFW（正面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_fullBodyNSFW">${escapeHtml(snap.charFullNSFW)}</textarea>
                                </div>
                                <div class="st-chatu8-lite-field">
                                    <label>全身 NSFW（背面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_fullBodyNSFWBack">${escapeHtml(snap.charFullNSFWBack)}</textarea>
                                </div>

                                <div class="st-chatu8-lite-field full-span">
                                    <label>角色专属负面提示词</label>
                                    <input type="text" class="st-chatu8-lite-input" data-char-bind="char_negative" value="${escapeHtml(snap.charNeg)}" placeholder="例如：short hair, glasses..." />
                                </div>
                            </div>
                        </div>
                    </details>
                </div>
            ` : ''}

            ${currentCharSubTab === 'outfit' ? `
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-toolbar-row">
                        ${(snap.outfitPreset?.options?.length || 0) > 6 ? `
                            <input type="search" class="st-chatu8-lite-input" data-preset-filter-for="outfit_preset_id" placeholder="🔍 搜索服装..." style="flex:0 1 150px;min-width:115px;" autocomplete="off" />
                        ` : ''}
                        <select class="st-chatu8-lite-select" data-char-bind="outfit_preset_id" data-rerender-on-change="1" style="flex:1 1 160px;">
                            ${renderOptionsHtml(snap.outfitPreset, '暂无服装预设')}
                        </select>
                        <button type="button" class="st-chatu8-para-btn primary" data-char-click="outfit_update" style="padding:6px 12px;font-size:12.5px;">💾 保存</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_visual_select" data-skip-flush="1" title="打开可视化服装选择">🖼️ 可视化</button>
                        ${wrapOverflowMenu(`
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_new" data-skip-flush="1">新建</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_save_as">另存为</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_rename">重命名</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_import" data-skip-flush="1">导入</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_export">导出当前</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_export_all">导出全部</button>
                            <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-char-click="outfit_delete" data-skip-flush="1">删除</button>
                        `, '更多服装预设操作')}
                    </div>
                </div>

                <!-- 服装预览图 & 手动生图专区 -->
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-card-title" style="margin-bottom:8px;">🖼️ 服装预览图</div>
                    <div class="st-chatu8-lite-photo-layout">
                        <div class="st-chatu8-lite-photo-col">
                            <div class="st-chatu8-lite-photo-box" data-role="lite-outfit-photo-zoom" title="点击全屏查看 / 左右滑动切换多张预览图">
                                <button type="button" class="st-chatu8-lite-photo-nav prev" data-photo-nav="outfit:prev" style="display:${outfitPhotoTotal > 1 ? 'inline-flex' : 'none'};" ${outfitPhotoCur <= 1 ? 'disabled' : ''} title="上一张">&lsaquo;</button>
                                <img
                                    data-role="lite-outfit-photo-img"
                                    data-synced-src="${snap.outfitPhoto.hasImage ? escapeHtml(snap.outfitPhoto.src) : ''}"
                                    ${snap.outfitPhoto.hasImage ? `src="${escapeHtml(snap.outfitPhoto.src)}"` : ''}
                                    style="display:${snap.outfitPhoto.hasImage ? 'block' : 'none'};"
                                    alt="服装预览图"
                                />
                                <button type="button" class="st-chatu8-lite-photo-nav next" data-photo-nav="outfit:next" style="display:${outfitPhotoTotal > 1 ? 'inline-flex' : 'none'};" ${outfitPhotoCur >= outfitPhotoTotal ? 'disabled' : ''} title="下一张">&rsaquo;</button>
                                <span class="st-chatu8-lite-photo-count" data-role="lite-outfit-photo-count" style="display:${outfitPhotoTotal > 0 ? 'inline-flex' : 'none'};">${outfitPhotoCur} / ${outfitPhotoTotal}</span>
                                <div class="st-chatu8-lite-photo-empty" data-role="lite-outfit-photo-empty" style="display:${snap.outfitPhoto.hasImage ? 'none' : 'flex'};">
                                    <i class="fa-solid fa-shirt"></i>
                                    <span>暂无服装预览图</span>
                                </div>
                            </div>
                            <div class="st-chatu8-lite-photo-subbtns">
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_photo_upload" data-skip-flush="1">
                                    <i class="fa-solid fa-upload"></i> 上传
                                </button>
                                <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-photo-inline-del="outfit" style="display:${outfitPhotoTotal > 0 ? 'inline-flex' : 'none'};" title="删除当前这张服装预览图">
                                    <i class="fa-solid fa-trash-can"></i> 删图
                                </button>
                                <label class="st-chatu8-para-option">
                                    <input type="checkbox" data-char-bind="outfit_send_photo" ${snap.outfitSendPhoto ? 'checked' : ''} />
                                    <span>发送图片</span>
                                </label>
                            </div>
                        </div>

                        <div class="st-chatu8-lite-photo-prompt-col">
                            <div class="st-chatu8-lite-photo-gen-btns">
                                <button type="button" class="st-chatu8-para-btn primary" data-char-async-btn="outfit_photo_generate" style="padding:7px 13px;font-size:12.5px;">
                                    <i class="fa-solid fa-wand-magic-sparkles"></i>
                                    <span>生成图片</span>
                                </button>
                                <button type="button" class="st-chatu8-para-btn cancel" data-char-async-btn="outfit_photo_generate_prompt" style="padding:7px 11px;font-size:12.5px;">
                                    <i class="fa-solid fa-lightbulb"></i>
                                    <span>生成图片提示词</span>
                                </button>
                            </div>
                            <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                                <summary class="st-chatu8-lite-fold-summary">
                                    <span>✨ 预览图提示词 &amp; AI 工具</span>
                                    <span class="st-chatu8-lite-fold-hint">修改 · 翻译</span>
                                </summary>
                                <div class="st-chatu8-lite-fold-body">
                                    <div class="st-chatu8-lite-field">
                                        <label>服装预览图提示词</label>
                                        <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_photo_prompt" placeholder="输入用于生成服装图片的提示词...">${escapeHtml(snap.outfitPhotoPrompt)}</textarea>
                                    </div>
                                    <div class="st-chatu8-lite-photo-gen-btns" style="margin-top:6px;">
                                        <button type="button" class="st-chatu8-para-mini-btn" data-char-async-btn="outfit_photo_modify_prompt" title="用 AI 修改下方服装提示词">
                                            <i class="fa-solid fa-pen-to-square"></i>
                                            <span>修改服装提示词</span>
                                        </button>
                                        <button type="button" class="st-chatu8-para-mini-btn" data-char-async-btn="outfit_photo_prompt_translate" title="将提示词翻译为英文 Tag">
                                            <i class="fa-solid fa-language"></i>
                                            <span>翻译</span>
                                        </button>
                                    </div>
                                </div>
                            </details>
                        </div>
                    </div>
                </div>

                <!-- 服装正背面完整字段 -->
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-card-title" style="margin-bottom:8px;">👗 服装基础设定</div>
                    <div class="st-chatu8-lite-grid-2">
                        <div class="st-chatu8-lite-field">
                            <label>服装中文名</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="outfit_nameCN" value="${escapeHtml(snap.outfitNameCN)}" />
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>英文名 / 场景说明</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="outfit_nameEN" value="${escapeHtml(snap.outfitNameEN)}" />
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>上半身（正面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_upperBody" placeholder="上半身正面服装标签...">${escapeHtml(snap.outfitUpper)}</textarea>
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>全身（正面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_fullBody" placeholder="裙装/裤装/鞋袜等全身正面标签...">${escapeHtml(snap.outfitFull)}</textarea>
                        </div>
                    </div>

                    <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                        <summary class="st-chatu8-lite-fold-summary">
                            <span>🔙 背面服装细节</span>
                            <span class="st-chatu8-lite-fold-hint">上半身背面 · 全身背面</span>
                        </summary>
                        <div class="st-chatu8-lite-fold-body">
                            <div class="st-chatu8-lite-grid-2">
                                <div class="st-chatu8-lite-field">
                                    <label>上半身（背面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_upperBodyBack" placeholder="上半身背面服装细节标签...">${escapeHtml(snap.outfitUpperBack)}</textarea>
                                </div>
                                <div class="st-chatu8-lite-field">
                                    <label>全身（背面）</label>
                                    <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_fullBodyBack" placeholder="裙摆背面/披风下摆/鞋袜背面等标签...">${escapeHtml(snap.outfitFullBack)}</textarea>
                                </div>
                            </div>
                        </div>
                    </details>
                </div>
            ` : ''}

            ${currentCharSubTab === 'enable' ? `
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-row-between">
                        <div class="st-chatu8-lite-card-title">✅ 当前卡/聊天启用角色名单</div>
                        <div class="st-chatu8-lite-toolbar-row">
                            <button type="button" class="st-chatu8-para-btn primary" data-char-click="character_enable_update" style="padding:5px 12px;font-size:12.5px;">💾 保存</button>
                            ${wrapOverflowMenu(`
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_new" data-skip-flush="1">新建</button>
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_save_as">另存为</button>
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_rename">重命名</button>
                                <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-char-click="character_enable_delete" data-skip-flush="1">删除方案</button>
                            `, '更多方案操作')}
                        </div>
                    </div>

                    <div class="st-chatu8-lite-enable-hero-bar">
                        <span class="st-chatu8-lite-enable-hero-label">当前启用</span>
                        <select class="st-chatu8-lite-select st-chatu8-lite-enable-hero-select" data-char-bind="character_enable_preset_id" data-rerender-on-change="1">
                            ${renderOptionsHtml(snap.enablePreset, '默认启用方案')}
                        </select>
                        <span class="st-chatu8-lite-enable-hero-count">${enableItemsList.length} 人</span>
                    </div>

                    ${variantSwitcherHtml}

                    <div class="st-chatu8-lite-grid-2" style="margin-bottom:10px;">
                        <div class="st-chatu8-lite-field">
                            <label>自动绑定角色卡名称（切卡自动切换此名单）</label>
                            <div class="st-chatu8-lite-secret-row">
                                <input type="text" class="st-chatu8-lite-input" data-char-bind="character_enable_bind_card" value="${escapeHtml(String(snap.bindCard ?? ''))}" placeholder="留空则不限定角色卡" />
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_bind_current_btn" title="一键填入当前聊天角色卡名称">🎯 当前角色</button>
                            </div>
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>自动绑定聊天记录 ID（可选）</label>
                            <div class="st-chatu8-lite-secret-row">
                                <input type="text" class="st-chatu8-lite-input" data-char-bind="character_enable_bind_chat" value="${escapeHtml(String(snap.bindChat ?? ''))}" placeholder="留空则同卡所有聊天生效" />
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_bind_current_chat_btn" title="一键填入当前聊天记录 ID">🎯 当前聊天</button>
                            </div>
                        </div>
                    </div>

                    ${renderTagBoxEditorHtml({
                        listId: 'character_enable_list',
                        rawValue: snap.enableCharList,
                        candidates: enableCharCandidates,
                        refreshBtnId: 'character_enable_refresh',
                        itemKind: 'char',
                        pickerPlaceholder: '➕ 从角色库点选直接启用...',
                        inputPlaceholder: '或输入角色名（支持 角色|别名）回车添加...',
                    })}
                </div>

                <details class="st-chatu8-lite-card st-chatu8-lite-global-fold">
                    <summary class="st-chatu8-lite-fold-summary st-chatu8-lite-global-fold-summary">
                        <span class="st-chatu8-lite-card-title">🌟 全局通用角色启用列表（跨卡常驻角色）</span>
                        <span class="st-chatu8-lite-fold-hint">${escapeHtml(snap.commonCharPreset?.value || '默认')} · ${parseEnableListItems(snap.commonCharList).length} 人</span>
                    </summary>
                    <div class="st-chatu8-lite-global-fold-body">
                        <div class="st-chatu8-lite-row-between" style="justify-content:flex-end;margin-bottom:6px;">
                            <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_common_new" data-skip-flush="1">新建</button>
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_common_delete" data-skip-flush="1">删除方案</button>
                                <button type="button" class="st-chatu8-para-btn cancel" data-char-click="character_common_update" style="padding:5px 12px;font-size:12.5px;">💾 保存通用角色</button>
                            </div>
                        </div>
                        <div class="st-chatu8-lite-secret-row" style="margin:8px 0;">
                            <select class="st-chatu8-lite-select" data-char-bind="character_common_preset_id" data-rerender-on-change="1">
                                ${renderOptionsHtml(snap.commonCharPreset, '默认通用角色方案')}
                            </select>
                        </div>
                        ${renderTagBoxEditorHtml({
                            listId: 'character_common_list',
                            rawValue: snap.commonCharList,
                            candidates: commonCharCandidates,
                            refreshBtnId: 'character_common_refresh',
                            itemKind: 'char',
                            pickerPlaceholder: '➕ 从角色库点选加入跨卡通用角色...',
                            inputPlaceholder: '或手动输入常驻角色名回车添加...',
                        })}
                    </div>
                </details>

                <details class="st-chatu8-lite-card st-chatu8-lite-global-fold">
                    <summary class="st-chatu8-lite-fold-summary st-chatu8-lite-global-fold-summary">
                        <span class="st-chatu8-lite-card-title">👗 通用启用服装列表</span>
                        <span class="st-chatu8-lite-fold-hint">${escapeHtml(snap.enableOutfitPreset?.value || '默认')} · ${parseEnableListItems(snap.enableOutfitList).length} 套</span>
                    </summary>
                    <div class="st-chatu8-lite-global-fold-body">
                        <div class="st-chatu8-lite-row-between" style="justify-content:flex-end;margin-bottom:6px;">
                            <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_enable_new" data-skip-flush="1">新建</button>
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_enable_delete" data-skip-flush="1">删除方案</button>
                                <button type="button" class="st-chatu8-para-btn cancel" data-char-click="outfit_enable_update" style="padding:5px 12px;font-size:12.5px;">💾 保存通用服装</button>
                            </div>
                        </div>
                        <div class="st-chatu8-lite-secret-row" style="margin:8px 0;">
                            <select class="st-chatu8-lite-select" data-char-bind="outfit_enable_preset_id" data-rerender-on-change="1">
                                ${renderOptionsHtml(snap.enableOutfitPreset, '默认通用服装方案')}
                            </select>
                        </div>
                        ${renderTagBoxEditorHtml({
                            listId: 'outfit_enable_list',
                            rawValue: snap.enableOutfitList,
                            candidates: enableOutfitCandidates,
                            refreshBtnId: 'outfit_enable_refresh',
                            itemKind: 'outfit',
                            pickerPlaceholder: '➕ 从服装库点选加入通用服装...',
                            inputPlaceholder: '或手动输入服装名回车添加...',
                        })}
                    </div>
                </details>
            ` : ''}
        `;

        // 多张预览图切换、顺序调整、删除与全屏左右滑动查看器
        const getActivePresetNameForKind = (kind) => {
            const bindId = kind === 'char' ? 'character_preset_id' : 'outfit_preset_id';
            return bodyEl.querySelector(`[data-char-bind="${bindId}"]`)?.value || '';
        };

        const syncSinglePhotoToDom = async (kind, presetName) => {
            const chatu8 = getChatu8Settings();
            const info = getPresetPhotoGalleryInfo(kind, presetName, chatu8);
            const backendImgId = kind === 'char' ? 'char_photo_preview' : 'outfit_photo_preview';
            const backendPhId = kind === 'char' ? 'char_photo_placeholder' : 'outfit_photo_placeholder';
            const liteImgRole = kind === 'char' ? 'lite-char-photo-img' : 'lite-outfit-photo-img';
            const litePhRole = kind === 'char' ? 'lite-char-photo-empty' : 'lite-outfit-photo-empty';

            let dataUrl = '';
            const activeId = info.imageIds[info.currentIndex] || '';
            if (activeId) {
                const map = await exportChatu8ConfigImages([activeId], chatu8);
                dataUrl = map[activeId] || '';
            }

            await withChatu8BackendTab('character', () => {
                const bImg = document.getElementById(backendImgId);
                const bPh = document.getElementById(backendPhId);
                if (bImg && bPh) {
                    if (dataUrl) {
                        bImg.src = dataUrl;
                        bImg.style.display = 'block';
                        bPh.style.display = 'none';
                    } else {
                        bImg.removeAttribute('src');
                        bImg.style.display = 'none';
                        bPh.style.display = 'flex';
                    }
                }
                if (kind === 'char' && info.preset) {
                    const mediaObj = Array.isArray(info.preset.photoMedia)
                        ? info.preset.photoMedia.find((m) => m && m.id === activeId)
                        : null;
                    const descVal = mediaObj?.description || '';
                    const bDesc = document.getElementById('char_photo_description');
                    if (bDesc) bDesc.value = descVal;
                    const lDesc = bodyEl.querySelector('[data-char-bind="char_photo_description"]');
                    if (lDesc && document.activeElement !== lDesc) lDesc.value = descVal;
                }
            });

            const lImg = bodyEl.querySelector(`[data-role="${liteImgRole}"]`);
            const lPh = bodyEl.querySelector(`[data-role="${litePhRole}"]`);
            if (lImg && lPh) {
                if (dataUrl) {
                    lImg.src = dataUrl;
                    lImg.dataset.syncedSrc = dataUrl;
                    lImg.style.display = 'block';
                    lPh.style.display = 'none';
                } else {
                    lImg.removeAttribute('src');
                    lImg.dataset.syncedSrc = '';
                    lImg.style.display = 'none';
                    lPh.style.display = 'flex';
                }
            }

            const total = info.imageIds.length;
            const cur = total > 0 ? info.currentIndex + 1 : 0;
            const countBadge = bodyEl.querySelector(`[data-role="lite-${kind}-photo-count"]`);
            if (countBadge) {
                countBadge.style.display = total > 0 ? 'inline-flex' : 'none';
                countBadge.textContent = `${cur} / ${total}`;
            }
            const prevBtn = bodyEl.querySelector(`[data-photo-nav="${kind}:prev"]`);
            const nextBtn = bodyEl.querySelector(`[data-photo-nav="${kind}:next"]`);
            if (prevBtn) {
                prevBtn.style.display = total > 1 ? 'inline-flex' : 'none';
                prevBtn.disabled = cur <= 1;
            }
            if (nextBtn) {
                nextBtn.style.display = total > 1 ? 'inline-flex' : 'none';
                nextBtn.disabled = cur >= total;
            }
            const delBtn = bodyEl.querySelector(`[data-photo-inline-del="${kind}"]`);
            if (delBtn) {
                delBtn.style.display = total > 0 ? 'inline-flex' : 'none';
            }

            return { info, dataUrl };
        };

        const commitPresetPhotoOrderAndSelection = async (kind, presetName, nextIds, nextIndex) => {
            const chatu8 = getChatu8Settings();
            const { preset } = getPresetPhotoGalleryInfo(kind, presetName, chatu8);
            if (!preset) return { info: { imageIds: [], currentIndex: 0 }, dataUrl: '' };

            const safeIdx = nextIds.length > 0 ? Math.max(0, Math.min(nextIds.length - 1, nextIndex)) : 0;
            preset.photoImageIds = [...nextIds];
            preset.selectedPhotoIndex = safeIdx;

            if (kind === 'char') {
                const oldMediaMap = new Map();
                if (Array.isArray(preset.photoMedia)) {
                    for (const item of preset.photoMedia) {
                        if (item?.id) oldMediaMap.set(item.id, item);
                    }
                }
                preset.photoMedia = nextIds.map((id) => oldMediaMap.get(id) || { id, description: '' });
                preset.selectedPhotoId = nextIds[safeIdx] || null;
            }

            await saveAllSettings();
            return await syncSinglePhotoToDom(kind, presetName);
        };

        const stepInlinePhoto = async (kind, delta) => {
            const presetName = getActivePresetNameForKind(kind);
            const info = getPresetPhotoGalleryInfo(kind, presetName, getChatu8Settings());
            if (info.imageIds.length <= 1) return;
            const targetIdx = info.currentIndex + delta;
            if (targetIdx < 0 || targetIdx >= info.imageIds.length) return;
            await commitPresetPhotoOrderAndSelection(kind, presetName, info.imageIds, targetIdx);
        };

        const deleteCurrentInlinePhoto = async (kind) => {
            const presetName = getActivePresetNameForKind(kind);
            const chatu8 = getChatu8Settings();
            const info = getPresetPhotoGalleryInfo(kind, presetName, chatu8);
            if (!info.imageIds.length) return false;
            if (!window.confirm('确定要删除当前这张预览图吗？此操作不可撤销。')) return false;

            const delId = info.imageIds[info.currentIndex];
            await deleteChatu8ConfigImageById(delId, chatu8);
            const nextIds = info.imageIds.filter((_, i) => i !== info.currentIndex);
            const nextIdx = Math.min(info.currentIndex, Math.max(0, nextIds.length - 1));
            await commitPresetPhotoOrderAndSelection(kind, presetName, nextIds, nextIdx);
            toastr.success('已删除该预览图', '预览图管理');
            return true;
        };

        const openInteractivePhotoViewer = async (kind) => {
            const presetName = getActivePresetNameForKind(kind);
            const chatu8 = getChatu8Settings();
            let { imageIds, currentIndex } = getPresetPhotoGalleryInfo(kind, presetName, chatu8);
            const liteImgRole = kind === 'char' ? 'lite-char-photo-img' : 'lite-outfit-photo-img';
            const fallbackSrc = bodyEl.querySelector(`[data-role="${liteImgRole}"]`)?.getAttribute('src') || '';
            if (!imageIds.length && !fallbackSrc) return;

            const displayTitle =
                (kind === 'char'
                    ? bodyEl.querySelector('[data-char-bind="char_nameCN"]')?.value
                    : bodyEl.querySelector('[data-char-bind="outfit_nameCN"]')?.value) ||
                presetName ||
                (kind === 'char' ? '角色预览图' : '服装预览图');

            document.querySelector('.st-chatu8-lite-lightbox')?.remove();
            const box = document.createElement('div');
            box.className = 'st-chatu8-lite-lightbox';
            box.innerHTML = `
                <div class="st-chatu8-lite-lightbox-inner" data-role="lb-inner">
                    <div class="st-chatu8-lite-lightbox-top">
                        <span class="st-chatu8-lite-lightbox-title" data-role="lb-title"></span>
                        <button type="button" class="st-chatu8-lite-lightbox-close" data-role="lb-close" title="关闭">&times;</button>
                    </div>
                    <div class="st-chatu8-lite-lightbox-stage" data-role="lb-stage">
                        <button type="button" class="st-chatu8-lite-lightbox-arrow prev" data-role="lb-prev" title="上一张 (←)">&lsaquo;</button>
                        <img data-role="lb-img" alt="${escapeHtml(displayTitle)}" />
                        <button type="button" class="st-chatu8-lite-lightbox-arrow next" data-role="lb-next" title="下一张 (→)">&rsaquo;</button>
                    </div>
                    <div class="st-chatu8-lite-lightbox-toolbar" data-role="lb-toolbar">
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="lb-move-left" title="把这张图往前挪一位">⬅️ 前移顺序</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="lb-move-right" title="把这张图往后挪一位">➡️ 后移顺序</button>
                        <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-role="lb-del-cur">🗑️ 删除此图</button>
                        <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-role="lb-del-others">🧹 仅留此图（删其他）</button>
                    </div>
                    <div class="st-chatu8-lite-lightbox-caption">提示：支持手机左右滑动、点击两侧箭头或键盘 ← → 切换，停留在哪张即自动设为当前展示图</div>
                </div>
            `;

            const imgNode = box.querySelector('[data-role="lb-img"]');
            const titleNode = box.querySelector('[data-role="lb-title"]');
            const prevNode = box.querySelector('[data-role="lb-prev"]');
            const nextNode = box.querySelector('[data-role="lb-next"]');
            const moveLeftNode = box.querySelector('[data-role="lb-move-left"]');
            const moveRightNode = box.querySelector('[data-role="lb-move-right"]');
            const delCurNode = box.querySelector('[data-role="lb-del-cur"]');
            const delOthersNode = box.querySelector('[data-role="lb-del-others"]');

            const closeLb = () => {
                document.removeEventListener('keydown', onLbKey);
                box.remove();
            };

            const renderViewerFrame = async () => {
                const latest = getPresetPhotoGalleryInfo(kind, presetName, chatu8);
                imageIds = latest.imageIds;
                currentIndex = latest.currentIndex;

                if (!imageIds.length) {
                    if (fallbackSrc) {
                        imgNode.src = fallbackSrc;
                        titleNode.textContent = `${displayTitle}（1 / 1）`;
                        prevNode.style.display = 'none';
                        nextNode.style.display = 'none';
                        moveLeftNode.style.display = 'none';
                        moveRightNode.style.display = 'none';
                        delCurNode.style.display = 'none';
                        delOthersNode.style.display = 'none';
                        return;
                    }
                    closeLb();
                    return;
                }

                const total = imageIds.length;
                titleNode.textContent = `${displayTitle}（第 ${currentIndex + 1} / ${total} 张）`;
                prevNode.style.display = total > 1 ? 'inline-flex' : 'none';
                nextNode.style.display = total > 1 ? 'inline-flex' : 'none';
                prevNode.disabled = currentIndex <= 0;
                nextNode.disabled = currentIndex >= total - 1;

                moveLeftNode.style.display = total > 1 ? 'inline-flex' : 'none';
                moveRightNode.style.display = total > 1 ? 'inline-flex' : 'none';
                moveLeftNode.disabled = currentIndex <= 0;
                moveRightNode.disabled = currentIndex >= total - 1;
                delOthersNode.style.display = total > 1 ? 'inline-flex' : 'none';
                delCurNode.style.display = 'inline-flex';

                const activeId = imageIds[currentIndex];
                const map = await exportChatu8ConfigImages([activeId], chatu8);
                if (map[activeId]) {
                    imgNode.src = map[activeId];
                }
            };

            const goDelta = async (delta) => {
                if (imageIds.length <= 1) return;
                const nextIdx = currentIndex + delta;
                if (nextIdx < 0 || nextIdx >= imageIds.length) return;
                await commitPresetPhotoOrderAndSelection(kind, presetName, imageIds, nextIdx);
                await renderViewerFrame();
            };

            const moveOrder = async (delta) => {
                if (imageIds.length <= 1) return;
                const targetIdx = currentIndex + delta;
                if (targetIdx < 0 || targetIdx >= imageIds.length) return;
                const swapped = [...imageIds];
                const [moved] = swapped.splice(currentIndex, 1);
                swapped.splice(targetIdx, 0, moved);
                await commitPresetPhotoOrderAndSelection(kind, presetName, swapped, targetIdx);
                await renderViewerFrame();
            };

            const onLbKey = (e) => {
                if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    goDelta(-1);
                } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    goDelta(1);
                }
            };
            document.addEventListener('keydown', onLbKey);

            box.addEventListener('click', (e) => {
                if (e.target === box) closeLb();
            });
            box.querySelector('[data-role="lb-close"]')?.addEventListener('click', closeLb);
            prevNode?.addEventListener('click', (e) => {
                e.stopPropagation();
                goDelta(-1);
            });
            nextNode?.addEventListener('click', (e) => {
                e.stopPropagation();
                goDelta(1);
            });
            moveLeftNode?.addEventListener('click', (e) => {
                e.stopPropagation();
                moveOrder(-1);
            });
            moveRightNode?.addEventListener('click', (e) => {
                e.stopPropagation();
                moveOrder(1);
            });
            delCurNode?.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (!imageIds.length) return;
                if (!window.confirm('确定要删除当前这张预览图吗？此操作不可撤销。')) return;
                const delId = imageIds[currentIndex];
                await deleteChatu8ConfigImageById(delId, chatu8);
                const nextIds = imageIds.filter((_, i) => i !== currentIndex);
                const nextIdx = Math.min(currentIndex, Math.max(0, nextIds.length - 1));
                await commitPresetPhotoOrderAndSelection(kind, presetName, nextIds, nextIdx);
                toastr.success('已删除该预览图', '预览图管理');
                if (!nextIds.length) {
                    closeLb();
                } else {
                    await renderViewerFrame();
                }
            });
            delOthersNode?.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (imageIds.length <= 1) return;
                if (!window.confirm(`确定仅保留当前这张，并删除其余 ${imageIds.length - 1} 张预览图吗？`)) return;
                const keepId = imageIds[currentIndex];
                for (const id of imageIds) {
                    if (id !== keepId) {
                        await deleteChatu8ConfigImageById(id, chatu8);
                    }
                }
                await commitPresetPhotoOrderAndSelection(kind, presetName, [keepId], 0);
                toastr.success('已清理其他预览图，仅保留当前图', '预览图管理');
                await renderViewerFrame();
            });

            // 手机触摸左右滑动翻页支持
            let touchStartX = 0;
            let touchStartY = 0;
            const stageEl = box.querySelector('[data-role="lb-stage"]');
            stageEl?.addEventListener('touchstart', (e) => {
                const t = e.changedTouches?.[0];
                if (!t) return;
                touchStartX = t.clientX;
                touchStartY = t.clientY;
            }, { passive: true });
            stageEl?.addEventListener('touchend', (e) => {
                const t = e.changedTouches?.[0];
                if (!t) return;
                const dx = t.clientX - touchStartX;
                const dy = t.clientY - touchStartY;
                if (Math.abs(dx) >= 38 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                    if (dx < 0) goDelta(1);
                    else goDelta(-1);
                }
            }, { passive: true });

            document.body.appendChild(box);
            await renderViewerFrame();
        };

        // 绑定内联预览框的左右箭头、触摸滑动、删除与点击全屏查看
        bodyEl.querySelectorAll('[data-photo-nav]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const [kind, dir] = btn.dataset.photoNav.split(':');
                stepInlinePhoto(kind, dir === 'prev' ? -1 : 1);
            });
        });

        bodyEl.querySelectorAll('[data-photo-inline-del]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                deleteCurrentInlinePhoto(btn.dataset.photoInlineDel);
            });
        });

        for (const [roleName, kind] of [['lite-char-photo-zoom', 'char'], ['lite-outfit-photo-zoom', 'outfit']]) {
            const boxEl = bodyEl.querySelector(`[data-role="${roleName}"]`);
            if (!boxEl) continue;
            let startX = 0;
            let startY = 0;
            let swiped = false;
            boxEl.addEventListener('touchstart', (e) => {
                const t = e.changedTouches?.[0];
                if (!t) return;
                startX = t.clientX;
                startY = t.clientY;
                swiped = false;
            }, { passive: true });
            boxEl.addEventListener('touchend', (e) => {
                const t = e.changedTouches?.[0];
                if (!t) return;
                const dx = t.clientX - startX;
                const dy = t.clientY - startY;
                if (Math.abs(dx) >= 34 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                    swiped = true;
                    if (dx < 0) stepInlinePhoto(kind, 1);
                    else stepInlinePhoto(kind, -1);
                }
            }, { passive: true });
            boxEl.addEventListener('click', (e) => {
                if (swiped) {
                    swiped = false;
                    return;
                }
                if (e.target.closest('button')) return;
                openInteractivePhotoViewer(kind);
            });
        }

        bodyEl.querySelectorAll('[data-char-sub]').forEach((btn) => {
            btn.addEventListener('click', () => {
                currentCharSubTab = btn.dataset.charSub;
                renderCharacterTab({ force: false });
            });
        });

        attachDirtyTracking(bodyEl, 'data-char-bind');

        bodyEl.querySelectorAll('[data-char-bind]').forEach((el) => {
            el.addEventListener('change', async () => {
                const id = el.dataset.charBind;
                const val = el.type === 'checkbox' ? el.checked : el.value;
                await withChatu8BackendTab('character', async () => {
                    writeInput(id, val);
                    delete el.dataset.userDirty;
                    await delay(55);
                });
                liteTabSnapCache.delete('character');
                if (el.dataset.rerenderOnChange) {
                    await renderCharacterTab();
                }
            });
        });

        const charPresetSwitcherIds = new Set([
            'character_preset_id',
            'outfit_preset_id',
            'character_enable_preset_id',
            'character_common_preset_id',
            'outfit_enable_preset_id',
        ]);

        // 同步类快捷操作按钮（保存/新建/另存为/导入/导出/可视化等）
        bodyEl.querySelectorAll('[data-char-click]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.charClick;
                const skipFlush = Boolean(btn.dataset.skipFlush);
                await withChatu8BackendTab('character', async () => {
                    if (!skipFlush) {
                        flushBoundInputsToBackend(bodyEl, 'data-char-bind', charPresetSwitcherIds);
                        await delay(30);
                    }
                    document.getElementById(id)?.click();
                    await delay(220);
                });
                // 上传文件或打开可视化选人时保留当前视图，由实时轮询捕获选图/选人变化
                if (id !== 'char_photo_upload' && id !== 'outfit_photo_upload' && id !== 'character_visual_select' && id !== 'outfit_visual_select') {
                    await renderCharacterTab();
                }
            });
        });

        // 异步生图 / AI 提示词生成按钮（触发后台任务后不整页重绘，由 startCharacterLiveSync 实时同步进度与产出图片）
        bodyEl.querySelectorAll('[data-char-async-btn]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.charAsyncBtn;
                await withChatu8BackendTab('character', async () => {
                    flushBoundInputsToBackend(bodyEl, 'data-char-bind', charPresetSwitcherIds);
                    await delay(35);
                    document.getElementById(id)?.click();
                });
            });
        });

        // 格子化角色/服装启用列表交互（点选即添加为格子、点右侧 × 一键移除、回车手动批量添加）
        bodyEl.querySelectorAll('[data-tag-editor]').forEach((editorEl) => {
            const listId = editorEl.dataset.tagEditor;
            const textarea = editorEl.querySelector(`textarea[data-char-bind="${listId}"]`);
            if (!textarea) return;

            const commitItems = async (nextItems) => {
                const nextText = nextItems.join('\n');
                textarea.value = nextText;
                textarea.dataset.userDirty = '1';
                refreshTagBoxEditorDom(editorEl, { markDirty: true });
                await withChatu8BackendTab('character', async () => {
                    writeInput(listId, nextText);
                    delete textarea.dataset.userDirty;
                    await delay(35);
                });
            };

            const appendNames = async (rawInput) => {
                const incoming = parseEnableListItems(rawInput);
                if (!incoming.length) return;
                const current = parseEnableListItems(textarea.value);
                const existingSet = new Set(current);
                let addedCount = 0;
                for (const name of incoming) {
                    if (!existingSet.has(name)) {
                        existingSet.add(name);
                        current.push(name);
                        addedCount += 1;
                    }
                }
                if (addedCount === 0) {
                    toastr.info(`「${incoming[0]}」已在列表中`, '无需重复添加');
                    return;
                }
                await commitItems(current);
            };

            // 1. 常驻多选批量点选面板（点一个不关闭，可连续点选 / 搜索 / 一键全选匹配）
            const mpTrigger = editorEl.querySelector(`[data-mp-trigger="${listId}"]`);
            const mpPanel = editorEl.querySelector(`[data-mp-panel="${listId}"]`);
            const mpSearch = editorEl.querySelector(`[data-mp-search="${listId}"]`);
            const mpList = editorEl.querySelector(`[data-mp-list="${listId}"]`);
            const mpSelectAll = editorEl.querySelector(`[data-mp-select-all="${listId}"]`);
            const mpUnselectAll = editorEl.querySelector(`[data-mp-unselect-all="${listId}"]`);
            const mpDone = editorEl.querySelector(`[data-mp-done="${listId}"]`);

            const getCandidates = () => {
                try {
                    return JSON.parse(editorEl.dataset.candidates || '[]');
                } catch {
                    return [];
                }
            };

            const setMpOpen = (open) => {
                if (!mpPanel || !mpTrigger) return;
                mpPanel.style.display = open ? 'flex' : 'none';
                mpTrigger.classList.toggle('is-open', open);
                mpTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
                if (open) {
                    refreshTagBoxEditorDom(editorEl);
                }
            };

            mpTrigger?.addEventListener('click', () => {
                const isOpen = mpPanel?.style.display !== 'none';
                setMpOpen(!isOpen);
            });
            mpDone?.addEventListener('click', () => setMpOpen(false));

            let mpComposing = false;
            mpSearch?.addEventListener('compositionstart', () => { mpComposing = true; });
            mpSearch?.addEventListener('compositionend', () => {
                mpComposing = false;
                refreshTagBoxEditorDom(editorEl);
            });
            mpSearch?.addEventListener('input', () => {
                refreshTagBoxEditorDom(editorEl);
            });
            mpSearch?.addEventListener('search', () => {
                refreshTagBoxEditorDom(editorEl);
            });
            mpSearch?.addEventListener('keydown', async (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (mpSearch.value) {
                        mpSearch.value = '';
                        refreshTagBoxEditorDom(editorEl);
                    } else {
                        setMpOpen(false);
                    }
                    return;
                }
                if (e.key === 'Enter' && !mpComposing && !e.isComposing) {
                    e.preventDefault();
                    const kw = (mpSearch.value || '').trim();
                    if (!kw) return;
                    const candidates = getCandidates();
                    const matched = candidates.filter((name) => matchesTagSearchQuery(name, kw));
                    // 精确匹配/唯一命中/无匹配时直接加入并保持面板打开
                    if (candidates.includes(kw)) {
                        await appendNames(kw);
                    } else if (matched.length === 1) {
                        await appendNames(matched[0]);
                    } else if (matched.length === 0) {
                        mpSearch.value = '';
                        await appendNames(kw);
                    }
                }
            });

            mpList?.addEventListener('click', async (e) => {
                const itemBtn = e.target.closest('[data-mp-toggle]');
                if (!itemBtn) return;
                const name = itemBtn.dataset.mpToggle || '';
                if (!name) return;
                const current = parseEnableListItems(textarea.value);
                const idx = current.indexOf(name);
                if (idx >= 0) {
                    current.splice(idx, 1);
                } else {
                    current.push(name);
                }
                await commitItems(current);
            });

            mpSelectAll?.addEventListener('click', async () => {
                const candidates = getCandidates();
                const q = mpSearch ? mpSearch.value || '' : '';
                const matched = candidates.filter((name) => matchesTagSearchQuery(name, q));
                if (matched.length) {
                    await appendNames(matched.join('\n'));
                }
            });

            mpUnselectAll?.addEventListener('click', async () => {
                const candidates = getCandidates();
                const q = mpSearch ? mpSearch.value || '' : '';
                const matchedSet = new Set(candidates.filter((name) => matchesTagSearchQuery(name, q)));
                const current = parseEnableListItems(textarea.value);
                const next = current.filter((name) => !matchedSet.has(name));
                if (next.length !== current.length) {
                    await commitItems(next);
                }
            });

            // 2. 筛选已启用格子（条目 >= 6 时自动显示）
            const searchInput = editorEl.querySelector(`[data-tag-search="${listId}"]`);
            const searchClearBtn = editorEl.querySelector(`[data-tag-search-clear="${listId}"]`);
            searchInput?.addEventListener('input', () => {
                refreshTagBoxEditorDom(editorEl);
            });
            searchInput?.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && searchInput.value) {
                    e.preventDefault();
                    e.stopPropagation();
                    searchInput.value = '';
                    refreshTagBoxEditorDom(editorEl);
                }
            });
            searchClearBtn?.addEventListener('click', () => {
                if (!searchInput) return;
                searchInput.value = '';
                refreshTagBoxEditorDom(editorEl);
                searchInput.focus();
            });

            // 3. 点击格子右侧 × 立即删除对应项（事件委托，带筛选时仍按真实索引精准删除）
            const gridEl = editorEl.querySelector(`[data-tag-grid="${listId}"]`);
            gridEl?.addEventListener('click', async (e) => {
                const delBtn = e.target.closest('[data-tag-del-idx]');
                if (!delBtn) return;
                const idx = Number(delBtn.dataset.tagDelIdx);
                const current = parseEnableListItems(textarea.value);
                if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return;
                current.splice(idx, 1);
                await commitItems(current);
            });

            // 4. 清空全部（多条目防误触确认）
            const clearBtn = editorEl.querySelector(`[data-tag-clear="${listId}"]`);
            clearBtn?.addEventListener('click', async () => {
                const current = parseEnableListItems(textarea.value);
                if (!current.length) return;
                if (current.length >= 3 && !window.confirm(`确定要清空当前列表中的全部 ${current.length} 个已启用条目吗？`)) {
                    return;
                }
                await commitItems([]);
            });
        });

        // 多形态 / 互斥平行角色一键切换 & 自定义分组管理弹窗
        if (currentCharSubTab === 'enable') {
            const openVariantGroupsManagerModal = () => {
                document.querySelector('.st-chatu8-lite-vg-overlay')?.remove();

                const vgOverlay = document.createElement('div');
                vgOverlay.className = 'st-chatu8-para-overlay st-chatu8-lite-vg-overlay';
                const vgModal = document.createElement('div');
                vgModal.className = 'st-chatu8-para-modal st-chatu8-lite-vg-modal';
                vgModal.dataset.liteTheme = liteTheme;
                vgOverlay.appendChild(vgModal);

                let editingGroup = null; // null = list view, object = edit/create view
                let isClosing = false;

                const closeVg = async (shouldRerender = false) => {
                    if (isClosing) return;
                    isClosing = true;
                    vgOverlay.remove();
                    if (shouldRerender) {
                        await renderCharacterTab({ force: false });
                    }
                };

                const ensureParaArrays = () => {
                    const ps = getParaSettings();
                    if (!Array.isArray(ps.charVariantGroups)) ps.charVariantGroups = [];
                    if (!Array.isArray(ps.hiddenAutoVariantKeys)) ps.hiddenAutoVariantKeys = [];
                    return ps;
                };

                const renderListView = () => {
                    const presets = getChatu8Settings()?.characterPresets || {};
                    const ps = ensureParaArrays();
                    const data = computeEffectiveVariantGroups(presets, ps);

                    const renderGroupRow = (g) => {
                        const memberPreview = g.members
                            .map((m) => getVariantShortLabel(m, g.name, g.members))
                            .join(' / ');
                        return `
                            <div class="st-chatu8-lite-vg-item">
                                <div class="st-chatu8-lite-vg-item-info">
                                    <div class="st-chatu8-lite-vg-item-head">
                                        <span class="st-chatu8-lite-vg-item-name">${escapeHtml(g.name)}</span>
                                        <span class="st-chatu8-lite-vg-tag ${g.source === 'custom' ? 'is-custom' : ''}">${g.source === 'custom' ? '自定义' : '自动'} · ${g.members.length} 项</span>
                                    </div>
                                    <div class="st-chatu8-lite-vg-item-members" title="${escapeHtml(g.members.join('、'))}">${escapeHtml(memberPreview)}</div>
                                </div>
                                <div class="st-chatu8-lite-vg-item-actions">
                                    <button type="button" class="st-chatu8-para-mini-btn" data-vg-edit="${escapeHtml(g.id)}">${g.source === 'custom' ? '编辑' : '合并/编辑'}</button>
                                    ${g.source === 'custom'
                                        ? `<button type="button" class="st-chatu8-para-mini-btn danger-mini" data-vg-delete="${escapeHtml(g.id)}">删除</button>`
                                        : `<button type="button" class="st-chatu8-para-mini-btn" data-vg-hide="${escapeHtml(g.id)}">隐藏</button>`}
                                </div>
                            </div>
                        `;
                    };

                    vgModal.innerHTML = `
                        <div class="st-chatu8-para-modal-header">
                            <div class="st-chatu8-para-modal-title">
                                <span>🔄 多形态 / 互斥角色分组管理</span>
                                <span class="st-chatu8-para-modal-subtitle">可把平行时空角色（如 唐舞琳+唐舞灵、霍雨儿+霍雨瞳）合并为一组</span>
                            </div>
                            <div class="st-chatu8-para-modal-header-actions">
                                <button type="button" class="st-chatu8-para-close-btn" data-vg-close="1" title="关闭">&times;</button>
                            </div>
                        </div>
                        <div class="st-chatu8-para-modal-body st-chatu8-lite-vg-body">
                            <div class="st-chatu8-lite-vg-toolbar">
                                <button type="button" class="st-chatu8-para-btn primary" data-vg-new="1" style="padding:6px 12px;font-size:12.5px;">➕ 新建自定义分组</button>
                                ${data.hiddenAutoKeys.length > 0
                                    ? `<button type="button" class="st-chatu8-para-mini-btn" data-vg-restore-auto="1">↺ 恢复隐藏的自动分组 (${data.hiddenAutoKeys.length})</button>`
                                    : ''}
                            </div>
                            ${data.customGroups.length > 0 ? `
                                <div class="st-chatu8-lite-vg-section-title">自定义分组（${data.customGroups.length}）</div>
                                <div class="st-chatu8-lite-vg-list">${data.customGroups.map(renderGroupRow).join('')}</div>
                            ` : ''}
                            <div class="st-chatu8-lite-vg-section-title">自动识别分组（${data.autoGroups.length}）</div>
                            ${data.autoGroups.length > 0
                                ? `<div class="st-chatu8-lite-vg-list">${data.autoGroups.map(renderGroupRow).join('')}</div>`
                                : `<div class="st-chatu8-lite-variant-empty">暂无剩余自动识别分组</div>`}
                        </div>
                        <div class="st-chatu8-para-modal-footer">
                            <span class="st-chatu8-para-selection-status">分组仅保存在本插件配置，不改动角色预设</span>
                            <div class="st-chatu8-para-footer-btns">
                                <button type="button" class="st-chatu8-para-btn cancel" data-vg-close="1">完成</button>
                            </div>
                        </div>
                    `;

                    vgModal.querySelectorAll('[data-vg-close]').forEach((b) => b.addEventListener('click', () => closeVg(true)));
                    vgModal.querySelector('[data-vg-new]')?.addEventListener('click', () => {
                        editingGroup = {
                            isNew: true,
                            originalCustomId: null,
                            name: '',
                            members: new Set(),
                            search: '',
                        };
                        renderEditView();
                    });
                    vgModal.querySelector('[data-vg-restore-auto]')?.addEventListener('click', async () => {
                        ps.hiddenAutoVariantKeys = [];
                        await saveAllSettings();
                        renderListView();
                    });
                    vgModal.querySelectorAll('[data-vg-edit]').forEach((btn) => {
                        btn.addEventListener('click', () => {
                            const id = btn.dataset.vgEdit;
                            const found = data.groups.find((g) => g.id === id);
                            if (!found) return;
                            editingGroup = {
                                isNew: found.source !== 'custom',
                                originalCustomId: found.source === 'custom' ? found.id : null,
                                name: found.name,
                                members: new Set(found.members),
                                search: '',
                            };
                            renderEditView();
                        });
                    });
                    vgModal.querySelectorAll('[data-vg-delete]').forEach((btn) => {
                        btn.addEventListener('click', async () => {
                            const id = btn.dataset.vgDelete;
                            const found = ps.charVariantGroups.find((g) => g.id === id);
                            if (!found) return;
                            if (!window.confirm(`确定删除自定义分组「${found.name}」吗？\n删除后其中角色会恢复为默认自动识别。`)) return;
                            ps.charVariantGroups = ps.charVariantGroups.filter((g) => g.id !== id);
                            await saveAllSettings();
                            renderListView();
                        });
                    });
                    vgModal.querySelectorAll('[data-vg-hide]').forEach((btn) => {
                        btn.addEventListener('click', async () => {
                            const id = btn.dataset.vgHide;
                            if (!ps.hiddenAutoVariantKeys.includes(id)) {
                                ps.hiddenAutoVariantKeys.push(id);
                                await saveAllSettings();
                            }
                            renderListView();
                        });
                    });
                };

                const renderEditView = () => {
                    const presets = getChatu8Settings()?.characterPresets || {};
                    const allKeys = Object.keys(presets).sort((a, b) => a.localeCompare(b, 'zh-CN'));
                    const draft = editingGroup;

                    vgModal.innerHTML = `
                        <div class="st-chatu8-para-modal-header">
                            <div class="st-chatu8-para-modal-title">
                                <span>${draft.originalCustomId ? '✏️ 编辑自定义分组' : '➕ 新建 / 合并形态分组'}</span>
                                <span class="st-chatu8-para-modal-subtitle">至少勾选 2 个角色，切形态时它们会自动互斥替换</span>
                            </div>
                            <div class="st-chatu8-para-modal-header-actions">
                                <button type="button" class="st-chatu8-para-close-btn" data-vg-close="1" title="关闭">&times;</button>
                            </div>
                        </div>
                        <div class="st-chatu8-para-modal-body st-chatu8-lite-vg-body">
                            <div class="st-chatu8-lite-field" style="margin-bottom:10px;">
                                <label>分组名称（例如：唐舞琳/唐舞灵 或 霍雨儿/霍雨瞳）</label>
                                <input type="text" class="st-chatu8-lite-input" data-vg-name-input="1" value="${escapeHtml(draft.name)}" placeholder="输入易识别的组名..." />
                            </div>
                            <div class="st-chatu8-lite-vg-picked-bar">
                                <span class="st-chatu8-lite-vg-picked-label">已选（<span data-vg-count="1">${draft.members.size}</span>）：</span>
                                <div class="st-chatu8-lite-vg-picked-chips" data-vg-chips="1"></div>
                            </div>
                            <div class="st-chatu8-lite-field" style="margin:8px 0;">
                                <input type="search" class="st-chatu8-lite-input" data-vg-search="1" value="${escapeHtml(draft.search)}" placeholder="🔍 搜索角色名（如 唐舞灵 / 霍雨瞳）勾选加入同组..." autocomplete="off" />
                            </div>
                            <div class="st-chatu8-lite-vg-picker-list" data-vg-picker-list="1"></div>
                        </div>
                        <div class="st-chatu8-para-modal-footer">
                            <button type="button" class="st-chatu8-para-btn cancel" data-vg-back="1">← 返回列表</button>
                            <div class="st-chatu8-para-footer-btns">
                                <button type="button" class="st-chatu8-para-btn primary" data-vg-save="1">💾 保存分组</button>
                            </div>
                        </div>
                    `;

                    const nameInput = vgModal.querySelector('[data-vg-name-input]');
                    const searchInput = vgModal.querySelector('[data-vg-search]');
                    const chipsEl = vgModal.querySelector('[data-vg-chips]');
                    const countEl = vgModal.querySelector('[data-vg-count]');
                    const listEl = vgModal.querySelector('[data-vg-picker-list]');

                    const syncChips = () => {
                        countEl.textContent = String(draft.members.size);
                        if (draft.members.size === 0) {
                            chipsEl.innerHTML = '<span style="opacity:0.55;font-size:12px;">请从下方勾选至少 2 个角色</span>';
                            return;
                        }
                        chipsEl.innerHTML = [...draft.members]
                            .map((m) => `<span class="st-chatu8-lite-vg-chip">${escapeHtml(m)} <button type="button" data-vg-unpick="${escapeHtml(m)}" title="移除">&times;</button></span>`)
                            .join('');
                    };

                    const syncList = () => {
                        const q = (draft.search || '').trim();
                        const matched = q
                            ? allKeys.filter((k) => matchesTagSearchQuery(k, q) || matchesTagSearchQuery(presets[k]?.nameCN || '', q))
                            : allKeys;
                        // 已选中的排前面方便查看
                        matched.sort((a, b) => {
                            const am = draft.members.has(a) ? 0 : 1;
                            const bm = draft.members.has(b) ? 0 : 1;
                            if (am !== bm) return am - bm;
                            return a.localeCompare(b, 'zh-CN');
                        });
                        if (!matched.length) {
                            listEl.innerHTML = '<div class="st-chatu8-lite-variant-empty">没有匹配的角色</div>';
                            return;
                        }
                        listEl.innerHTML = matched
                            .map((k) => {
                                const checked = draft.members.has(k);
                                return `
                                    <label class="st-chatu8-lite-vg-pick-row ${checked ? 'is-checked' : ''}">
                                        <input type="checkbox" data-vg-pick="${escapeHtml(k)}" ${checked ? 'checked' : ''} />
                                        <span class="st-chatu8-lite-vg-pick-name">${escapeHtml(k)}</span>
                                    </label>
                                `;
                            })
                            .join('');
                    };

                    syncChips();
                    syncList();

                    let isComposing = false;
                    searchInput?.addEventListener('compositionstart', () => { isComposing = true; });
                    searchInput?.addEventListener('compositionend', () => {
                        isComposing = false;
                        draft.search = searchInput.value;
                        syncList();
                    });
                    searchInput?.addEventListener('input', () => {
                        if (isComposing) return;
                        draft.search = searchInput.value;
                        syncList();
                    });
                    nameInput?.addEventListener('input', () => { draft.name = nameInput.value; });

                    chipsEl?.addEventListener('click', (e) => {
                        const btn = e.target.closest('[data-vg-unpick]');
                        if (!btn) return;
                        draft.members.delete(btn.dataset.vgUnpick);
                        syncChips();
                        syncList();
                    });
                    listEl?.addEventListener('change', (e) => {
                        const chk = e.target.closest('[data-vg-pick]');
                        if (!chk) return;
                        const k = chk.dataset.vgPick;
                        if (chk.checked) draft.members.add(k);
                        else draft.members.delete(k);
                        chk.closest('.st-chatu8-lite-vg-pick-row')?.classList.toggle('is-checked', chk.checked);
                        syncChips();
                    });

                    vgModal.querySelector('[data-vg-close]')?.addEventListener('click', () => closeVg(true));
                    vgModal.querySelector('[data-vg-back]')?.addEventListener('click', () => {
                        editingGroup = null;
                        renderListView();
                    });
                    vgModal.querySelector('[data-vg-save]')?.addEventListener('click', async () => {
                        const finalName = (draft.name || '').trim();
                        const finalMembers = [...draft.members];
                        if (!finalName) {
                            toastr.warning('请输入分组名称。', '提示');
                            nameInput?.focus();
                            return;
                        }
                        if (finalMembers.length < 2) {
                            toastr.warning('至少需要勾选 2 个角色才能组成互斥形态组。', '提示');
                            return;
                        }

                        const ps = ensureParaArrays();
                        const memberSet = new Set(finalMembers);
                        // 若某个成员原本在别的自定义组里，先移出避免同一角色同时属两组冲突
                        ps.charVariantGroups = ps.charVariantGroups
                            .map((g) => {
                                if (draft.originalCustomId && g.id === draft.originalCustomId) return g;
                                return { ...g, members: (g.members || []).filter((m) => !memberSet.has(m)) };
                            })
                            .filter((g) => (draft.originalCustomId && g.id === draft.originalCustomId) || g.members.length >= 2);

                        if (draft.originalCustomId) {
                            const hit = ps.charVariantGroups.find((g) => g.id === draft.originalCustomId);
                            if (hit) {
                                hit.name = finalName;
                                hit.members = finalMembers;
                            } else {
                                ps.charVariantGroups.push({ id: draft.originalCustomId, name: finalName, members: finalMembers });
                            }
                        } else {
                            ps.charVariantGroups.push({
                                id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                                name: finalName,
                                members: finalMembers,
                            });
                        }

                        await saveAllSettings();
                        toastr.success(`已保存互斥分组「${finalName}」（${finalMembers.length} 个形态）`, '分组已更新');
                        editingGroup = null;
                        renderListView();
                    });
                };

                vgOverlay.addEventListener('click', (e) => {
                    if (e.target === vgOverlay) closeVg(true);
                });

                renderListView();
                document.body.appendChild(vgOverlay);
            };

            bodyEl.querySelector('[data-action="manage-variant-groups"]')?.addEventListener('click', () => {
                hideVariantPreviewPopover();
                openVariantGroupsManagerModal();
            });

            // 懒加载多形态胶囊的小圆头像（仅取激活封面，内存缓存避免重复读库）
            hideVariantPreviewPopover();
            const thumbEls = [...bodyEl.querySelectorAll('.st-chatu8-lite-variant-thumb[data-variant-thumb-id]')];
            if (thumbEls.length > 0) {
                const applyThumbSrc = (imgEl, url) => {
                    if (!url) return;
                    imgEl.src = url;
                    imgEl.classList.add('is-loaded');
                };
                const uncachedIds = new Set();
                for (const imgEl of thumbEls) {
                    const id = imgEl.dataset.variantThumbId;
                    if (!id) continue;
                    if (variantThumbCache.has(id)) {
                        applyThumbSrc(imgEl, variantThumbCache.get(id));
                    } else {
                        uncachedIds.add(id);
                    }
                }
                if (uncachedIds.size > 0) {
                    exportChatu8ConfigImages(uncachedIds, getChatu8Settings())
                        .then((loadedMap) => {
                            for (const [id, dataUrl] of Object.entries(loadedMap || {})) {
                                if (dataUrl) variantThumbCache.set(id, dataUrl);
                            }
                            if (!bodyEl.isConnected) return;
                            bodyEl.querySelectorAll('.st-chatu8-lite-variant-thumb[data-variant-thumb-id]').forEach((imgEl) => {
                                const url = variantThumbCache.get(imgEl.dataset.variantThumbId);
                                if (url) applyThumbSrc(imgEl, url);
                            });
                        })
                        .catch((err) => {
                            console.warn('[st-chatu8-lite] 加载形态预览头像失败:', err);
                        });
                }
            }

            // 滚动时收起悬浮立绘预览
            bodyEl.addEventListener('scroll', hideVariantPreviewPopover, { passive: true, once: false });

            bodyEl.querySelectorAll('[data-variant-group-id]').forEach((pillBtn) => {
                const coverId = pillBtn.dataset.variantCoverId || '';
                const targetName = pillBtn.dataset.variantTarget || '';
                const thumbEl = pillBtn.querySelector('.st-chatu8-lite-variant-thumb');

                if (coverId) {
                    pillBtn.addEventListener('pointerenter', (e) => {
                        if (e.pointerType !== 'mouse') return;
                        const url = variantThumbCache.get(coverId);
                        if (url) {
                            showVariantPreviewPopover(pillBtn, url, targetName);
                            if (activeVariantPopoverEl) activeVariantPopoverEl.dataset.liteTheme = liteTheme;
                        }
                    });
                    pillBtn.addEventListener('pointerleave', (e) => {
                        if (e.pointerType !== 'mouse') return;
                        hideVariantPreviewPopover();
                    });
                }

                thumbEl?.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const url = variantThumbCache.get(coverId);
                    if (!url) return;
                    if (activeVariantPopoverEl && activeVariantPopoverEl.dataset.anchorKey === targetName) {
                        hideVariantPreviewPopover();
                        return;
                    }
                    showVariantPreviewPopover(thumbEl, url, targetName);
                    if (activeVariantPopoverEl) {
                        activeVariantPopoverEl.dataset.liteTheme = liteTheme;
                        activeVariantPopoverEl.dataset.anchorKey = targetName;
                        const onOutside = (ev) => {
                            if (!activeVariantPopoverEl) {
                                document.removeEventListener('pointerdown', onOutside, true);
                                return;
                            }
                            if (!activeVariantPopoverEl.contains(ev.target) && !thumbEl.contains(ev.target)) {
                                hideVariantPreviewPopover();
                                document.removeEventListener('pointerdown', onOutside, true);
                            }
                        };
                        setTimeout(() => document.addEventListener('pointerdown', onOutside, true), 0);
                    }
                });

                pillBtn.addEventListener('click', async () => {
                    hideVariantPreviewPopover();
                    const groupId = pillBtn.dataset.variantGroupId;
                    const targetKey = pillBtn.dataset.variantTarget;
                    const latestData = computeEffectiveVariantGroups(getChatu8Settings()?.characterPresets || {}, getParaSettings());
                    const group = latestData.groups.find((g) => g.id === groupId);
                    if (!group || !targetKey) return;

                    const enableTextarea = bodyEl.querySelector('textarea[data-char-bind="character_enable_list"]');
                    const current = parseEnableListItems(enableTextarea ? enableTextarea.value : '');
                    const activeInGroup = group.members.filter((m) => current.includes(m));
                    if (activeInGroup.length === 1 && activeInGroup[0] === targetKey) {
                        return;
                    }

                    pillBtn.disabled = true;
                    const { nextItems, replaced } = applyVariantSwitchToList(current, group.members, targetKey);
                    const nextText = nextItems.join('\n');

                    await withChatu8BackendTab('character', async () => {
                        writeInput('character_enable_list', nextText);
                        await delay(30);
                        document.getElementById('character_enable_update')?.click();
                        await delay(180);
                    });

                    const shortLabel = getVariantShortLabel(targetKey, group.name, group.members);
                    toastr.success(
                        replaced.length > 0
                            ? `「${group.name}」已切换为 ${shortLabel}（已替换 ${replaced.length} 个旧形态）`
                            : `已将「${group.name}」切换为 ${shortLabel}`,
                        '形态已切换',
                    );
                    await renderCharacterTab();
                });
            });
        }

        // 角色/服装主预设下拉实时搜索筛选（回车可直接跳到首个匹配项）
        bodyEl.querySelectorAll('[data-preset-filter-for]').forEach((filterEl) => {
            const targetBind = filterEl.dataset.presetFilterFor;
            const selEl = bodyEl.querySelector(`select[data-char-bind="${targetBind}"]`);
            if (!selEl) return;
            const allOpts = [...selEl.options].map((o) => ({
                value: o.value,
                label: (o.textContent || o.value || '').trim(),
            }));
            selEl.dataset.fullOptionCount = String(allOpts.length);
            let isComposing = false;

            const applySelectFilter = () => {
                const q = (filterEl.value || '').trim();
                const currentVal = selEl.value;
                if (!q) {
                    selEl.innerHTML = allOpts
                        .map((o) => `<option value="${escapeHtml(o.value)}" ${o.value === currentVal ? 'selected' : ''}>${escapeHtml(o.label)}</option>`)
                        .join('');
                    return allOpts.filter((o) => o.value);
                }
                const matched = allOpts.filter((o) => o.value && (matchesTagSearchQuery(o.label, q) || matchesTagSearchQuery(o.value, q)));
                const currentObj = allOpts.find((o) => o.value === currentVal);
                const htmlParts = [];
                if (currentObj && !matched.some((m) => m.value === currentVal)) {
                    htmlParts.push(
                        `<option value="${escapeHtml(currentObj.value)}" selected>${escapeHtml(currentObj.label)}（当前·下拉选匹配 ${matched.length} 项）</option>`,
                    );
                }
                if (!matched.length) {
                    htmlParts.push('<option value="" disabled>（无匹配预设）</option>');
                } else {
                    for (const o of matched) {
                        htmlParts.push(
                            `<option value="${escapeHtml(o.value)}" ${o.value === currentVal ? 'selected' : ''}>${escapeHtml(o.label)}</option>`,
                        );
                    }
                }
                selEl.innerHTML = htmlParts.join('');
                return matched;
            };

            filterEl.addEventListener('compositionstart', () => {
                isComposing = true;
            });
            filterEl.addEventListener('compositionend', () => {
                isComposing = false;
                applySelectFilter();
            });
            filterEl.addEventListener('input', () => {
                applySelectFilter();
            });
            filterEl.addEventListener('search', () => {
                applySelectFilter();
            });
            filterEl.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && filterEl.value) {
                    e.preventDefault();
                    e.stopPropagation();
                    filterEl.value = '';
                    applySelectFilter();
                    return;
                }
                if (e.key === 'Enter' && !isComposing && !e.isComposing) {
                    e.preventDefault();
                    const matched = applySelectFilter();
                    if (matched.length > 0 && matched[0].value && selEl.value !== matched[0].value) {
                        selEl.value = matched[0].value;
                        selEl.dispatchEvent(new Event('change', { bubbles: true }));
                    }
                }
            });
        });

        // 直接从 IndexedDB / 服务端配置图库水合当前选中角色或服装预览图，不依赖后台隐藏弹窗异步加载时机
        if (currentCharSubTab === 'char') {
            const activeChar = getActivePresetNameForKind('char');
            if (activeChar && !snap.charPhoto.hasImage) {
                syncSinglePhotoToDom('char', activeChar).catch(() => {});
            }
        } else if (currentCharSubTab === 'outfit') {
            const activeOutfit = getActivePresetNameForKind('outfit');
            if (activeOutfit && !snap.outfitPhoto.hasImage) {
                syncSinglePhotoToDom('outfit', activeOutfit).catch(() => {});
            }
        }

        startCharacterLiveSync();
    }

    // ------------------------------------------------------------------------
    // Tab 4: 🤖 LLM 识图生词配置（精简版）
    // ------------------------------------------------------------------------
    async function renderLlmTab({ force = true, preloadOnly = false } = {}) {
        if (!isBackendDomMounted()) {
            if (!preloadOnly) bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

        const readLlmSnap = () => withChatu8BackendTab('llm', () => ({
            profile: readSelect('ch-llm_profile_select'),
            url: readInput('ch-llm_api_url', ''),
            apiKey: readInput('ch-llm_api_key', ''),
            modelSelect: readSelect('ch-llm_model_select'),
            modelInput: readInput('ch-llm_model_input', ''),
            reasoning: readSelect('ch-llm_reasoning_effort'),
            stream: readInput('ch-llm_stream', false),
            bypassProxy: readInput('ch-llm_bypass_proxy', false),
            contextPreset: readSelect('ch-test_context_select'),
            historyDepth: readInput('ch-llm_history_depth', '2'),
            retryCount: readInput('ch-llm_retry_count', '0'),
        }));
        lastSnapReaders.llm = readLlmSnap;

        let snap = !force && liteTabSnapCache.has('llm') ? liteTabSnapCache.get('llm') : null;
        if (!snap) {
            snap = await readLlmSnap();
            if (snap) liteTabSnapCache.set('llm', snap);
        }

        if (!snap) {
            if (!preloadOnly) bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }
        if (preloadOnly) return;

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between">
                    <div class="st-chatu8-lite-card-title">🔌 LLM 接口连接</div>
                    <button type="button" class="st-chatu8-para-btn primary" data-llm-click="ch-save_llm_profile_button" style="padding:5px 12px;font-size:12.5px;">💾 保存</button>
                </div>

                <div class="st-chatu8-lite-toolbar-row" style="margin:8px 0;">
                    <select class="st-chatu8-lite-select" data-llm-bind="ch-llm_profile_select" data-rerender-on-change="1" style="flex:1 1 160px;">
                        ${renderOptionsHtml(snap.profile, '默认 LLM 档案')}
                    </select>
                    ${wrapOverflowMenu(`
                        <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-new_llm_profile_button" data-skip-flush="1">新建</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-rename_llm_profile_button">重命名</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-import_llm_profile_button" data-skip-flush="1">导入</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-export_llm_profile_button">导出</button>
                        <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-llm-click="ch-delete_llm_profile_button" data-skip-flush="1">删除</button>
                    `, '更多 LLM 档案操作')}
                </div>

                <div class="st-chatu8-lite-grid-2">
                    <div class="st-chatu8-lite-field full-span">
                        <label>API 地址</label>
                        <input type="text" class="st-chatu8-lite-input" data-llm-bind="ch-llm_api_url" value="${escapeHtml(snap.url)}" placeholder="https://.../v1" />
                    </div>

                    <div class="st-chatu8-lite-field full-span">
                        <label>API 密钥</label>
                        <div class="st-chatu8-lite-secret-row">
                            <input type="password" class="st-chatu8-lite-input" data-llm-bind="ch-llm_api_key" value="${escapeHtml(snap.apiKey)}" placeholder="sk-..." autocomplete="off" />
                            <button type="button" class="st-chatu8-para-mini-btn" data-action="toggle-llm-pwd">显示</button>
                        </div>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>模型名称</label>
                        <input type="text" class="st-chatu8-lite-input" data-llm-bind="ch-llm_model_input" value="${escapeHtml(snap.modelInput)}" placeholder="例如 claude-sonnet-4-5" />
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>拉取模型列表</label>
                        <div class="st-chatu8-lite-secret-row">
                            <select class="st-chatu8-lite-select" data-llm-bind="ch-llm_model_select" data-rerender-on-change="1">
                                ${renderOptionsHtml(snap.modelSelect, '点右侧获取列表')}
                            </select>
                            <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-llm_fetch_models_button" data-wait-ms="1200">🔄 获取</button>
                        </div>
                    </div>

                    <div class="st-chatu8-lite-field full-span">
                        <button type="button" class="st-chatu8-para-btn cancel" data-llm-click="ch-llm_test_button" style="width:100%;">
                            <i class="fa-solid fa-bolt"></i>
                            <span>发送测试请求验证连接</span>
                        </button>
                    </div>
                </div>

                <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                    <summary class="st-chatu8-lite-fold-summary">
                        <span>⚙️ 连接进阶参数</span>
                        <span class="st-chatu8-lite-fold-hint">思考强度 · 流式 · 浏览器直连</span>
                    </summary>
                    <div class="st-chatu8-lite-fold-body">
                        <div class="st-chatu8-lite-field" style="margin-bottom:8px;">
                            <label>思考强度（Reasoning Effort）</label>
                            <select class="st-chatu8-lite-select" data-llm-bind="ch-llm_reasoning_effort">
                                ${renderOptionsHtml(snap.reasoning, '默认')}
                            </select>
                        </div>
                        <div class="st-chatu8-para-options-grid" style="padding:4px 2px;">
                            <label class="st-chatu8-para-option">
                                <input type="checkbox" data-llm-bind="ch-llm_stream" ${snap.stream ? 'checked' : ''} />
                                <span>启用流式传输（防超时断连）</span>
                            </label>
                            <label class="st-chatu8-para-option">
                                <input type="checkbox" data-llm-bind="ch-llm_bypass_proxy" ${snap.bypassProxy ? 'checked' : ''} />
                                <span>浏览器直连（不走酒馆代理）</span>
                            </label>
                        </div>
                    </div>
                </details>
            </div>

            <div class="st-chatu8-lite-card">
                <details class="st-chatu8-lite-fold" ${getFoldOpenAttr()}>
                    <summary class="st-chatu8-lite-fold-summary">
                        <span>📜 上下文预设、历史楼层与重试</span>
                        <span class="st-chatu8-lite-fold-hint">历史 ${escapeHtml(snap.historyDepth)} 层 · 重试 ${escapeHtml(snap.retryCount)} 次</span>
                    </summary>
                    <div class="st-chatu8-lite-fold-body">
                        <div class="st-chatu8-lite-toolbar-row" style="margin:0 0 8px;">
                            <select class="st-chatu8-lite-select" data-llm-bind="ch-test_context_select" data-rerender-on-change="1" style="flex:1 1 160px;">
                                ${renderOptionsHtml(snap.contextPreset, '默认上下文预设')}
                            </select>
                            <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-save_test_context_button">保存</button>
                            ${wrapOverflowMenu(`
                                <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-import_test_context_button" data-skip-flush="1">导入</button>
                                <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-export_test_context_button">导出当前</button>
                                <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-export_all_test_context_button">导出全部</button>
                            `, '更多上下文预设操作')}
                        </div>

                        <div class="st-chatu8-lite-grid-2">
                            <div class="st-chatu8-lite-field">
                                <label>携带历史楼层数</label>
                                <input type="number" class="st-chatu8-lite-input" data-llm-bind="ch-llm_history_depth" value="${escapeHtml(snap.historyDepth)}" min="0" max="30" />
                            </div>
                            <div class="st-chatu8-lite-field">
                                <label>失败自动重试次数</label>
                                <input type="number" class="st-chatu8-lite-input" data-llm-bind="ch-llm_retry_count" value="${escapeHtml(snap.retryCount)}" min="0" max="5" />
                            </div>
                        </div>
                    </div>
                </details>
            </div>
        `;

        bodyEl.querySelector('[data-action="toggle-llm-pwd"]')?.addEventListener('click', (e) => {
            const btn = e.currentTarget;
            const input = bodyEl.querySelector('[data-llm-bind="ch-llm_api_key"]');
            if (!input) return;
            input.type = input.type === 'password' ? 'text' : 'password';
            btn.textContent = input.type === 'password' ? '显示' : '隐藏';
        });

        attachDirtyTracking(bodyEl, 'data-llm-bind');

        bodyEl.querySelectorAll('[data-llm-bind]').forEach((el) => {
            el.addEventListener('change', async () => {
                const id = el.dataset.llmBind;
                const val = el.type === 'checkbox' ? el.checked : el.value;
                await withChatu8BackendTab('llm', async () => {
                    writeInput(id, val);
                    if (id === 'ch-llm_model_select' && val) {
                        writeInput('ch-llm_model_input', val);
                    }
                    delete el.dataset.userDirty;
                    await delay(60);
                });
                liteTabSnapCache.delete('llm');
                if (el.dataset.rerenderOnChange) {
                    await renderLlmTab();
                }
            });
        });

        const llmPresetIds = new Set(['ch-llm_profile_select', 'ch-test_context_select', 'ch-llm_model_select']);
        bodyEl.querySelectorAll('[data-llm-click]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.llmClick;
                if (id === 'ch-llm_fetch_models_button') {
                    const typedUrl = bodyEl.querySelector('[data-llm-bind="ch-llm_api_url"]')?.value?.trim() || '';
                    const typedKey = bodyEl.querySelector('[data-llm-bind="ch-llm_api_key"]')?.value?.trim() || '';
                    const origText = btn.textContent;
                    btn.disabled = true;
                    btn.textContent = '⏳ 拉取中...';
                    try {
                        const models = await fetchLlmModelsSmart({
                            apiUrl: typedUrl,
                            apiKey: typedKey,
                            getRequestHeaders,
                        });
                        quickstartPulledModels = models;
                        toastr.success(`成功获取 ${models.length} 个模型，可在下拉框直接选择！`, '🔄 获取模型成功');
                    } catch (err) {
                        toastr.error(err?.message || String(err), '获取模型失败');
                    } finally {
                        btn.disabled = false;
                        btn.textContent = origText;
                    }
                    await renderLlmTab();
                    return;
                }
                const waitMs = Number(btn.dataset.waitMs) || 240;
                const skipFlush = Boolean(btn.dataset.skipFlush);
                btn.disabled = true;
                await withChatu8BackendTab('llm', async () => {
                    if (!skipFlush) {
                        flushBoundInputsToBackend(bodyEl, 'data-llm-bind', llmPresetIds);
                        await delay(30);
                    }
                    document.getElementById(id)?.click();
                    await delay(waitMs);
                });
                btn.disabled = false;
                await renderLlmTab();
            });
        });
    }

    // ------------------------------------------------------------------------
    // Tab 5: 🧹 正则过滤、自动触发与插图显示
    // ------------------------------------------------------------------------
    async function renderRegexTab({ force = true, preloadOnly = false } = {}) {
        if (!isBackendDomMounted()) {
            if (!preloadOnly) bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

        const mem = getChatu8Settings() || {};
        const memBool = (v, fallback = false) => {
            if (v === undefined || v === null || v === '') return fallback;
            return v === true || v === 'true';
        };
        const scaleOptionsFallback = [
            { value: '50', label: '50%' }, { value: '75', label: '75%' },
            { value: '100', label: '100%' }, { value: '125', label: '125%' },
            { value: '150', label: '150%' },
        ];
        const alignOptionsFallback = [
            { value: 'left', label: '左对齐' }, { value: 'center', label: '居中' }, { value: 'right', label: '右对齐' },
        ];
        const domScale = document.getElementById('imageSizeScale');
        const domAlign = document.getElementById('imageAlignment');
        const mainSnap = {
            scriptEnabled: memBool(mem.scriptEnabled, true),
            autoLLMImageGen: memBool(mem.autoLLMImageGen, false),
            zidongdianji: memBool(mem.zidongdianji, false),
            insertOriginalText: memBool(mem.insertOriginalText, false),
            collapseImage: memBool(mem.collapseImage, false),
            imageSizeScale: domScale && domScale.options?.length > 0
                ? readSelect('imageSizeScale')
                : { value: String(mem.imageSizeScale || '100'), options: scaleOptionsFallback },
            imageAlignment: domAlign && domAlign.options?.length > 0
                ? readSelect('imageAlignment')
                : { value: String(mem.imageAlignment || 'center'), options: alignOptionsFallback },
        };

        const readRegexSnap = () => withChatu8BackendTab('regex', () => ({
            profile: readSelect('ch-regex-profile-select'),
            beforeAfter: readInput('ch-regex-before-after-editor', ''),
            textRegex: readInput('ch-regex-text-editor', ''),
            clickTrigger: readInput('ch-click-trigger-enabled', true),
            demandPopup: readInput('ch-image-gen-demand-enabled', false),
        }));
        lastSnapReaders.regex = readRegexSnap;

        let regexSnap = !force && liteTabSnapCache.has('regex') ? liteTabSnapCache.get('regex') : null;
        if (!regexSnap) {
            regexSnap = await readRegexSnap();
            if (regexSnap) liteTabSnapCache.set('regex', regexSnap);
        }

        if (!mainSnap || !regexSnap) {
            if (!preloadOnly) bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }
        if (preloadOnly) return;

        const chatu8 = getChatu8Settings() || {};
        const activeRegexName = regexSnap.profile.value || chatu8.current_regex_profile || '默认';
        const activeProfileObj = chatu8.regex_profiles?.[activeRegexName] || null;
        const regexEntries = Array.isArray(activeProfileObj?.regexEntries) ? activeProfileObj.regexEntries : [];
        const paraSettings = getParaSettings();

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-card st-chatu8-lite-master-card ${mainSnap.scriptEnabled ? 'is-on' : 'is-off'}" data-role="master-switch-card">
                <div class="st-chatu8-lite-master-row">
                    <div class="st-chatu8-lite-master-info">
                        <div class="st-chatu8-lite-master-title-row">
                            <span class="st-chatu8-lite-card-title">🔌 智绘姬插件总开关</span>
                            <span class="st-chatu8-lite-master-badge ${mainSnap.scriptEnabled ? 'is-on' : 'is-off'}" data-role="master-switch-badge">
                                ${mainSnap.scriptEnabled ? '已启用' : '已关闭'}
                            </span>
                        </div>
                        <div class="st-chatu8-lite-card-desc">
                            全局总控开关：关闭后将暂停所有自动生图、双击正文气泡与段落选段生图
                        </div>
                    </div>
                    <label class="st-chatu8-lite-switch" title="开启或关闭智绘姬插件总开关">
                        <input type="checkbox" data-main-bind="scriptEnabled" data-role="master-switch-input" ${mainSnap.scriptEnabled ? 'checked' : ''} />
                        <span class="st-chatu8-lite-switch-slider"></span>
                    </label>
                </div>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-title">⚡ 自动触发与插图显示设置</div>
                <div class="st-chatu8-para-options-grid" style="margin-top:8px;padding:8px 10px;">
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-main-bind="autoLLMImageGen" ${mainSnap.autoLLMImageGen ? 'checked' : ''} />
                        <span>AI 回复后自动请求 LLM 生图</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-main-bind="zidongdianji" ${mainSnap.zidongdianji ? 'checked' : ''} />
                        <span>出提示词后自动调用 NAI 生图</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-main-bind="insertOriginalText" ${mainSnap.insertOriginalText ? 'checked' : ''} />
                        <span>将配图标签写入楼层原文（推荐）</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-regex-bind="ch-click-trigger-enabled" ${regexSnap.clickTrigger ? 'checked' : ''} />
                        <span>允许双击/三击正文唤起操作气泡</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-main-bind="collapseImage" ${mainSnap.collapseImage ? 'checked' : ''} />
                        <span>默认折叠生成的配图</span>
                    </label>
                </div>

                <div class="st-chatu8-lite-grid-2" style="margin-top:8px;">
                    <div class="st-chatu8-lite-field">
                        <label>聊天内插图显示大小比例</label>
                        <select class="st-chatu8-lite-select" data-main-bind="imageSizeScale">
                            ${renderOptionsHtml(mainSnap.imageSizeScale, '100%')}
                        </select>
                    </div>
                    <div class="st-chatu8-lite-field">
                        <label>插图对齐方式</label>
                        <select class="st-chatu8-lite-select" data-main-bind="imageAlignment">
                            ${renderOptionsHtml(mainSnap.imageAlignment, '居中')}
                        </select>
                    </div>
                </div>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between">
                    <div class="st-chatu8-lite-card-title">🧹 正则过滤预设（过滤思维链 / 状态栏非正文）</div>
                    <button type="button" class="st-chatu8-para-btn primary" data-regex-click="ch-save-regex-profile-button" style="padding:5px 12px;font-size:12.5px;">💾 保存正则预设</button>
                </div>

                <div class="st-chatu8-lite-secret-row" style="margin:8px 0;flex-wrap:wrap;">
                    <select class="st-chatu8-lite-select" data-regex-bind="ch-regex-profile-select" data-rerender-on-change="1" style="flex:1 1 180px;">
                        ${renderOptionsHtml(regexSnap.profile, '默认正则预设')}
                    </select>
                    <button type="button" class="st-chatu8-para-mini-btn" data-regex-click="ch-new-regex-profile-button" data-skip-flush="1">新建</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-regex-click="ch-save-as-regex-profile-button">另存为</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-regex-click="ch-rename-regex-profile-button">重命名</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-regex-click="ch-import-regex-profile-button" data-skip-flush="1">导入</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-regex-click="ch-export-regex-profile-button">导出</button>
                </div>

                ${regexEntries.length > 0 ? `
                    <div class="st-chatu8-lite-field" style="margin-bottom:8px;">
                        <label>当前预设内置正则条目开关（共 ${regexEntries.length} 条）</label>
                        <div class="st-chatu8-lite-regex-list">
                            ${regexEntries.map((entry, idx) => `
                                <label class="st-chatu8-para-option st-chatu8-lite-regex-item">
                                    <input type="checkbox" data-regex-entry-idx="${idx}" ${!entry?.disabled ? 'checked' : ''} />
                                    <span class="st-chatu8-lite-regex-name">${escapeHtml(entry?.scriptName || entry?.name || `正则规则 #${idx + 1}`)}</span>
                                    <code class="st-chatu8-lite-regex-pat">${escapeHtml(String(entry?.findRegex || '').slice(0, 46))}</code>
                                </label>
                            `).join('')}
                        </div>
                    </div>
                ` : ''}

                <div class="st-chatu8-lite-grid-2">
                    <div class="st-chatu8-lite-field">
                        <label>前后边界提取（格式 <code>前边界|后边界</code>，可选）</label>
                        <textarea class="st-chatu8-para-demand-input" rows="2" data-regex-bind="ch-regex-before-after-editor" placeholder="例如：<content>|</content>">${escapeHtml(regexSnap.beforeAfter)}</textarea>
                    </div>
                    <div class="st-chatu8-lite-field">
                        <label>按行剔除正则（每行一条正则或 <code>起|止</code>，可选）</label>
                        <textarea class="st-chatu8-para-demand-input" rows="2" data-regex-bind="ch-regex-text-editor" placeholder="例如：<think>|<\\/think>">${escapeHtml(regexSnap.textRegex)}</textarea>
                    </div>
                </div>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-title">🖍️ 段落选段生图快捷开关</div>
                <div class="st-chatu8-para-options-grid" style="margin-top:8px;padding:8px 10px;">
                    <label class="st-chatu8-para-option" style="grid-column: 1 / -1;">
                        <input type="checkbox" data-para-opt="inlineReadSelectMode" ${paraSettings.inlineReadSelectMode !== false ? 'checked' : ''} />
                        <span>默认使用「原楼层内联边看边滑」模式（关闭则使用经典选段弹窗，两种模式也可随时一键互切）</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-para-opt="selectionBarEnabled" ${paraSettings.selectionBarEnabled ? 'checked' : ''} />
                        <span>划词/长按弹出「段落生图」浮窗</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-para-opt="messageButtonEnabled" ${paraSettings.messageButtonEnabled ? 'checked' : ''} />
                        <span>每楼右上角显示「段落生图」图标</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-para-opt="inlineTagDeleteEnabled" ${paraSettings.inlineTagDeleteEnabled !== false ? 'checked' : ''} />
                        <span>「生成图片」按钮旁显示快捷删 Tag「×」</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-para-opt="keepExistingImages" ${paraSettings.keepExistingImages ? 'checked' : ''} />
                        <span>选段生图保留同楼层已有旧图</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-para-opt="lockAnchor" ${paraSettings.lockAnchor ? 'checked' : ''} />
                        <span>强制插在所选段落末尾</span>
                    </label>
                </div>
            </div>
        `;

        bodyEl.querySelectorAll('[data-main-bind]').forEach((el) => {
            el.addEventListener('change', async () => {
                const id = el.dataset.mainBind;
                const val = el.type === 'checkbox' ? el.checked : el.value;
                if (id === 'scriptEnabled') {
                    const card = bodyEl.querySelector('[data-role="master-switch-card"]');
                    const badge = bodyEl.querySelector('[data-role="master-switch-badge"]');
                    if (card) {
                        card.classList.toggle('is-on', Boolean(val));
                        card.classList.toggle('is-off', !val);
                    }
                    if (badge) {
                        badge.classList.toggle('is-on', Boolean(val));
                        badge.classList.toggle('is-off', !val);
                        badge.textContent = val ? '已启用' : '已关闭';
                    }
                }
                await withChatu8BackendTab('main', () => {
                    writeInput(id, val);
                });
                if (id === 'scriptEnabled') {
                    await refreshFooterStatus();
                }
            });
        });

        attachDirtyTracking(bodyEl, 'data-regex-bind');

        bodyEl.querySelectorAll('[data-regex-bind]').forEach((el) => {
            el.addEventListener('change', async () => {
                const id = el.dataset.regexBind;
                const val = el.type === 'checkbox' ? el.checked : el.value;
                await withChatu8BackendTab('regex', async () => {
                    writeInput(id, val);
                    delete el.dataset.userDirty;
                    await delay(60);
                });
                liteTabSnapCache.delete('regex');
                if (el.dataset.rerenderOnChange) {
                    await renderRegexTab();
                }
            });
        });

        const regexPresetIds = new Set(['ch-regex-profile-select']);
        bodyEl.querySelectorAll('[data-regex-click]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.regexClick;
                const skipFlush = Boolean(btn.dataset.skipFlush);
                await withChatu8BackendTab('regex', async () => {
                    if (!skipFlush) {
                        flushBoundInputsToBackend(bodyEl, 'data-regex-bind', regexPresetIds);
                        await delay(30);
                    }
                    document.getElementById(id)?.click();
                    await delay(220);
                });
                await renderRegexTab();
            });
        });

        bodyEl.querySelectorAll('[data-regex-entry-idx]').forEach((chk) => {
            chk.addEventListener('change', async () => {
                const idx = Number(chk.dataset.regexEntryIdx);
                if (activeProfileObj && Array.isArray(activeProfileObj.regexEntries) && activeProfileObj.regexEntries[idx]) {
                    activeProfileObj.regexEntries[idx].disabled = !chk.checked;
                    await saveAllSettings();
                }
            });
        });

        bodyEl.querySelectorAll('[data-para-opt]').forEach((chk) => {
            chk.addEventListener('change', async () => {
                const key = chk.dataset.paraOpt;
                paraSettings[key] = chk.checked;
                syncParaSettingsUI?.();
                if (key === 'inlineTagDeleteEnabled') {
                    onInlineTagDeleteToggle?.();
                }
                await saveAllSettings();
            });
        });
    }

    function renderMissingBackendHtml() {
        return `
            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-title">⚠️ 未检测到原版智绘姬 (st-chatu8) 设置面板</div>
                <div class="st-chatu8-lite-card-desc" style="margin-top:6px;">
                    本极简前端通过无侵入转接方式驱动原版智绘姬。请确认已在酒馆中安装并启用 <b>st-chatu8</b>，刷新页面等待 2~3 秒后再打开；您目前仍可在「🚀 快速上手 &amp; 配置包」页导入或导出配置文件。
                </div>
            </div>
        `;
    }

    function bindPasswordToggles(container) {
        container.querySelectorAll('[data-action="toggle-pwd"]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const targetKey = btn.dataset.target;
                const input = container.querySelector(`[data-field="${targetKey}"]`);
                if (!input) return;
                input.type = input.type === 'password' ? 'text' : 'password';
                btn.textContent = input.type === 'password' ? '显示' : '隐藏';
            });
        });
    }

    // ------------------------------------------------------------------------
    // Tab 6: 🗂️ 图片缓存按角色卡分组管理（兼容全量平铺 / 跨页批量无损下载与清理）
    // ------------------------------------------------------------------------
    const UNGROUPED_CHAR_LABEL = '未归类 / 历史缓存';

    function computeChatu8Md5(str) {
        const lib = window.stChatu8CryptoJS || (typeof window.CryptoJS !== 'undefined' ? window.CryptoJS : null);
        if (!lib || typeof lib.MD5 !== 'function') return '';
        try {
            return lib.MD5(String(str)).toString();
        } catch {
            return '';
        }
    }

    function extractCharNameFromServerPath(imgPath) {
        const raw = String(imgPath || '').replace(/\\/g, '/');
        const m = raw.match(/(?:^|\/)user\/images\/([^/]+)\//i);
        if (!m || !m[1]) return '';
        try {
            return decodeURIComponent(m[1]).trim();
        } catch {
            return m[1].trim();
        }
    }

    function indexChatMessagesIntoCharMap(messages, charName, targetMap, chatu8Settings) {
        if (!Array.isArray(messages) || !charName) return 0;
        const startTag = String(chatu8Settings?.startTag || 'image###');
        const endTag = String(chatu8Settings?.endTag || '###');
        const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const tagRe = new RegExp(`${esc(startTag)}([\\s\\S]*?)${esc(endTag)}`, 'g');
        const imgBlockRe = /<image\b[^>]*>([\s\S]*?)<\/image>/gi;
        let added = 0;

        const recordTag = (rawTag) => {
            const clean = String(rawTag || '').replace(/^\s*regex\s*[:：][^\n]*\n?/i, '').trim();
            if (!clean) return;
            const variants = new Set([clean, clean.replace(/\r?\n/g, '').trim()]);
            for (const v of variants) {
                const hash = computeChatu8Md5(v);
                if (hash && targetMap[hash] !== charName) {
                    targetMap[hash] = charName;
                    added++;
                }
            }
        };

        for (const msg of messages) {
            if (!msg || typeof msg !== 'object') continue;
            const mes = String(msg.mes || '');
            if (mes) {
                let m;
                tagRe.lastIndex = 0;
                while ((m = tagRe.exec(mes)) !== null) {
                    recordTag(m[1]);
                }
                imgBlockRe.lastIndex = 0;
                while ((m = imgBlockRe.exec(mes)) !== null) {
                    const inner = m[1];
                    const innerTagMatch = inner.match(new RegExp(`${esc(startTag)}([\\s\\S]*?)${esc(endTag)}`));
                    recordTag(innerTagMatch ? innerTagMatch[1] : inner);
                }
            }
            const extraImages = msg.extra?.images;
            if (extraImages && typeof extraImages === 'object') {
                for (const swipeList of Object.values(extraImages)) {
                    if (!Array.isArray(swipeList)) continue;
                    for (const imgObj of swipeList) {
                        if (imgObj?.tag) recordTag(imgObj.tag);
                    }
                }
            }
        }
        return added;
    }

    function persistGalleryCharMap() {
        try {
            localStorage.setItem(GALLERY_CHAR_MAP_KEY, JSON.stringify(cacheViewState.md5ToCharMap));
        } catch {
            // ignore quota errors
        }
    }

    function indexActiveChatIntoCharMap() {
        try {
            const ctx = window.SillyTavern?.getContext?.();
            if (!ctx || !Array.isArray(ctx.chat)) return 0;
            const activeChar = String(ctx.name2 || '').trim();
            if (!activeChar || activeChar === 'SillyTavern System') return 0;
            const added = indexChatMessagesIntoCharMap(ctx.chat, activeChar, cacheViewState.md5ToCharMap, getChatu8Settings());
            if (added > 0) persistGalleryCharMap();
            return added;
        } catch {
            return 0;
        }
    }

    function resolveItemCharName(item) {
        if (item.path) {
            const fromPath = extractCharNameFromServerPath(item.path);
            if (fromPath) return fromPath;
        }
        if (item.md5 && cacheViewState.md5ToCharMap[item.md5]) {
            return cacheViewState.md5ToCharMap[item.md5];
        }
        return UNGROUPED_CHAR_LABEL;
    }

    async function scanAllChatsForGalleryCharMap(onProgress) {
        const headers = {
            ...(typeof getRequestHeaders === 'function' ? getRequestHeaders() : {}),
            'Content-Type': 'application/json',
        };
        const chatu8Settings = getChatu8Settings();
        const charsResp = await fetch('/api/characters/all', { method: 'POST', headers, body: '{}' });
        if (!charsResp.ok) throw new Error(`获取角色列表失败 (HTTP ${charsResp.status})`);
        const characters = await charsResp.json();
        if (!Array.isArray(characters)) return 0;

        let totalMapped = 0;
        for (let i = 0; i < characters.length; i++) {
            const ch = characters[i];
            const charName = String(ch?.name || '').trim();
            const avatarUrl = String(ch?.avatar || '').trim();
            if (!charName || !avatarUrl) continue;
            onProgress?.(i + 1, characters.length, charName);

            try {
                const listResp = await fetch('/api/characters/chats', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ avatar_url: avatarUrl }),
                });
                if (!listResp.ok) continue;
                const chatsList = await listResp.json();
                if (!Array.isArray(chatsList) || chatsList.length === 0) continue;

                // 每个角色扫描最近 5 个聊天文件，兼顾覆盖面与速度
                for (const cInfo of chatsList.slice(0, 5)) {
                    const fileName = String(cInfo?.file_name || '').replace(/\.jsonl$/i, '');
                    if (!fileName) continue;
                    const chatResp = await fetch('/api/chats/get', {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ ch_name: charName, file_name: fileName, avatar_url: avatarUrl }),
                    });
                    if (!chatResp.ok) continue;
                    const messages = await chatResp.json();
                    if (Array.isArray(messages)) {
                        totalMapped += indexChatMessagesIntoCharMap(messages, charName, cacheViewState.md5ToCharMap, chatu8Settings);
                    }
                }
            } catch {
                // 单张角色读取失败跳过
            }
        }
        persistGalleryCharMap();
        return totalMapped;
    }

    function getFilteredCacheItems() {
        const now = Date.now();
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const todayMs = startOfToday.getTime();
        const dayMs = 86400000;

        return cacheViewState.allItems.filter((item) => {
            if (cacheViewState.timeFilter === 'today' && item.timestamp < todayMs) return false;
            if (cacheViewState.timeFilter === 'older3d' && item.timestamp > now - 3 * dayMs) return false;
            if (cacheViewState.timeFilter === 'older7d' && item.timestamp > now - 7 * dayMs) return false;
            if (cacheViewState.timeFilter === 'older30d' && item.timestamp > now - 30 * dayMs) return false;

            if (cacheViewState.statusFilter === 'drafts' && item.isCurrentInSlot) return false;
            if (cacheViewState.statusFilter === 'active' && !item.isCurrentInSlot) return false;
            if (cacheViewState.statusFilter === 'video' && !item.isVideo) return false;
            if (cacheViewState.statusFilter === 'db' && item.source !== 'db') return false;
            if (cacheViewState.statusFilter === 'server' && item.source !== 'server') return false;

            return true;
        });
    }

    async function renderImageCacheTab({
        reloadFromDb = !cacheViewState.loadedOnce,
        preserveScroll = false,
    } = {}) {
        const savedScrollTop = bodyEl.scrollTop;
        const wasPinnedBottom =
            preserveScroll &&
            bodyEl.scrollHeight > bodyEl.clientHeight &&
            bodyEl.scrollHeight - bodyEl.clientHeight - savedScrollTop <= 6;
        revokeCacheThumbUrls();

        if (reloadFromDb) {
            bodyEl.innerHTML = '<div class="st-chatu8-lite-loading"><i class="fa-solid fa-spinner fa-spin"></i> 正在扫描智绘姬图片缓存库...</div>';
            cacheViewState.allItems = await listAllChatu8GalleryItems(getChatu8Settings());
            cacheViewState.loadedOnce = true;
            indexActiveChatIntoCharMap();
            const validSet = new Set(cacheViewState.allItems.map((it) => it.uuid));
            for (const u of [...cacheViewState.selectedUuids]) {
                if (!validSet.has(u)) cacheViewState.selectedUuids.delete(u);
            }
        }

        const allItems = cacheViewState.allItems;
        const baseFiltered = getFilteredCacheItems();

        // 按角色卡分组
        const groupMap = new Map();
        for (const it of baseFiltered) {
            const gName = resolveItemCharName(it);
            if (!groupMap.has(gName)) groupMap.set(gName, []);
            groupMap.get(gName).push(it);
        }
        const searchKw = (cacheViewState.charSearch || '').trim().toLowerCase();
        const allGroups = [...groupMap.entries()]
            .map(([name, list]) => ({
                name,
                items: list,
                count: list.length,
                draftCount: list.filter((x) => !x.isCurrentInSlot).length,
                bytes: list.reduce((acc, x) => acc + (typeof x.size === 'number' ? x.size : 0), 0),
                isUngrouped: name === UNGROUPED_CHAR_LABEL,
            }))
            .sort((a, b) => {
                if (a.isUngrouped !== b.isUngrouped) return a.isUngrouped ? 1 : -1;
                return b.count - a.count || a.name.localeCompare(b.name, 'zh-CN');
            });

        const visibleGroups = searchKw
            ? allGroups.filter((g) => g.name.toLowerCase().includes(searchKw))
            : allGroups;

        const namedGroupCount = allGroups.filter((g) => !g.isUngrouped).length;
        const isByChar = cacheViewState.viewMode === 'byChar';
        const activeGroup = isByChar && cacheViewState.expandedChar
            ? visibleGroups.find((g) => g.name === cacheViewState.expandedChar) || null
            : null;
        if (isByChar && cacheViewState.expandedChar && !activeGroup) {
            cacheViewState.expandedChar = null;
        }

        // 当前用于分页展示与缩放查看器的列表
        const filtered = isByChar ? (activeGroup ? activeGroup.items : []) : baseFiltered;
        const totalPages = Math.max(1, Math.ceil(filtered.length / cacheViewState.pageSize));
        cacheViewState.page = Math.max(1, Math.min(totalPages, cacheViewState.page));
        const startIdx = (cacheViewState.page - 1) * cacheViewState.pageSize;
        const pageItems = filtered.slice(startIdx, startIdx + cacheViewState.pageSize);

        let totalKnownBytes = 0;
        let unmeasuredCount = 0;
        let totalDraftCount = 0;
        const itemByUuid = new Map();
        for (const it of allItems) {
            itemByUuid.set(it.uuid, it);
            if (typeof it.size === 'number') totalKnownBytes += it.size;
            else unmeasuredCount++;
            if (!it.isCurrentInSlot) totalDraftCount++;
        }

        let selectedKnownBytes = 0;
        for (const u of cacheViewState.selectedUuids) {
            const hit = itemByUuid.get(u);
            if (hit && typeof hit.size === 'number') selectedKnownBytes += hit.size;
        }

        const selCount = cacheViewState.selectedUuids.size;
        const showSelBar = cacheViewState.selectMode || selCount > 0 || !isByChar;
        const ungroupedCount = groupMap.get(UNGROUPED_CHAR_LABEL)?.length || 0;

        const renderThumbGridHtml = () => `
            ${pageItems.length === 0 ? `
                <div class="st-chatu8-lite-tag-empty" style="padding:20px 12px;">
                    当前筛选条件下没有匹配的缓存图片
                </div>
            ` : `
                <div class="st-chatu8-lite-cache-grid" data-role="cache-grid">
                    ${pageItems.map((it, idxOnPage) => {
                        const globalFilteredIdx = startIdx + idxOnPage;
                        const checked = cacheViewState.selectedUuids.has(it.uuid);
                        return `
                            <div class="st-chatu8-lite-cache-item ${checked ? 'is-selected' : ''}" data-cache-uuid="${escapeHtml(it.uuid)}" data-cache-fidx="${globalFilteredIdx}">
                                <div class="st-chatu8-lite-cache-thumb-wrap">
                                    <label class="st-chatu8-lite-cache-chk-wrap" title="勾选/取消（电脑端按住 Shift 可区间连选）">
                                        <input type="checkbox" class="st-chatu8-lite-cache-chk" data-cache-chk="${escapeHtml(it.uuid)}" ${checked ? 'checked' : ''} />
                                    </label>
                                    <span class="st-chatu8-lite-cache-slot-tag ${it.isCurrentInSlot ? 'is-active' : 'is-draft'}">
                                        ${it.isCurrentInSlot ? '当前图' : '重绘旧稿'}
                                    </span>
                                    <button type="button" class="st-chatu8-lite-cache-zoom-btn" data-cache-zoom="${globalFilteredIdx}" title="查看无损原图">
                                        <i class="fa-solid fa-magnifying-glass-plus"></i>
                                    </button>
                                    ${it.isVideo ? '<div class="st-chatu8-lite-cache-video-ph"><i class="fa-solid fa-film"></i><span>视频</span></div>' : `<img data-cache-thumb="${escapeHtml(it.uuid)}" alt="缓存缩略图" loading="lazy" />`}
                                </div>
                                <div class="st-chatu8-lite-cache-meta">
                                    <span>${escapeHtml(formatShortTimestamp(it.timestamp))}</span>
                                    <span>${typeof it.size === 'number' ? escapeHtml(formatByteSize(it.size)) : (it.source === 'server' ? '服务端' : '本地库')}</span>
                                </div>
                            </div>
                        `;
                    }).join('')}
                </div>

                ${totalPages > 1 ? `
                    <div class="st-chatu8-lite-cache-pager">
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-page="first" ${cacheViewState.page <= 1 ? 'disabled' : ''}>⏮</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-page="prev" ${cacheViewState.page <= 1 ? 'disabled' : ''}>‹ 上一页</button>
                        <span class="st-chatu8-lite-cache-page-info">第 <b>${cacheViewState.page}</b> / <b>${totalPages}</b> 页（共 ${filtered.length} 张）</span>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-page="next" ${cacheViewState.page >= totalPages ? 'disabled' : ''}>下一页 ›</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-page="last" ${cacheViewState.page >= totalPages ? 'disabled' : ''}>⏭</button>
                    </div>
                ` : ''}
            `}
        `;

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between" style="margin-bottom:8px;">
                    <div class="st-chatu8-lite-card-title">图库</div>
                    <div class="st-chatu8-lite-toolbar-row">
                        <div class="st-chatu8-lite-mode-switch" role="group" aria-label="图库视图">
                            <button type="button" class="st-chatu8-lite-mode-btn ${isByChar ? 'active' : ''}" data-cache-view="byChar">按角色</button>
                            <button type="button" class="st-chatu8-lite-mode-btn ${!isByChar ? 'active' : ''}" data-cache-view="all">全部</button>
                        </div>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="reload" title="刷新缓存">
                            <i class="fa-solid fa-arrows-rotate"></i>
                        </button>
                    </div>
                </div>

                <div class="st-chatu8-lite-gallery-bar">
                    ${isByChar ? `
                        <input
                            type="search"
                            class="st-chatu8-lite-input st-chatu8-lite-gallery-search"
                            data-cache-char-search="1"
                            value="${escapeHtml(cacheViewState.charSearch)}"
                            placeholder="搜索角色名"
                            autocomplete="off"
                        />
                    ` : ''}
                    <button type="button" class="st-chatu8-para-mini-btn ${cacheViewState.selectMode ? 'chip-active' : ''}" data-cache-action="toggle-select-mode">
                        <i class="fa-solid fa-list-check"></i>
                        <span>${cacheViewState.selectMode ? '完成选择' : '选择'}</span>
                    </button>
                    <span class="st-chatu8-lite-gallery-stats">
                        ${isByChar ? `${namedGroupCount} 位角色 · ` : ''}${baseFiltered.length} 张${totalKnownBytes > 0 ? ` · ${formatByteSize(totalKnownBytes)}` : ''}
                    </span>
                </div>

                ${isByChar && ungroupedCount > 0 ? `
                    <div class="st-chatu8-lite-gallery-scan-row">
                        <span>有 <b>${ungroupedCount}</b> 张本地缓存尚未关联角色卡</span>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="scan-all-chats" ${cacheViewState.scanningChats ? 'disabled' : ''}>
                            <i class="fa-solid ${cacheViewState.scanningChats ? 'fa-spinner fa-spin' : 'fa-wand-magic-sparkles'}"></i>
                            <span>扫描聊天自动归类</span>
                        </button>
                    </div>
                ` : ''}

                <details class="st-chatu8-lite-fold st-chatu8-lite-inner-fold" ${getFoldOpenAttr()}>
                    <summary class="st-chatu8-lite-fold-summary">
                        <span>筛选与工具</span>
                        <span class="st-chatu8-lite-fold-hint">时间 · 旧稿 · 视频 · 补算体积</span>
                    </summary>
                    <div class="st-chatu8-lite-fold-body">
                        <div class="st-chatu8-lite-cache-filters" style="margin-top:0;">
                            <select class="st-chatu8-lite-select" data-cache-filter="time">
                                <option value="all" ${cacheViewState.timeFilter === 'all' ? 'selected' : ''}>🕒 全部时间</option>
                                <option value="today" ${cacheViewState.timeFilter === 'today' ? 'selected' : ''}>今天生成</option>
                                <option value="older3d" ${cacheViewState.timeFilter === 'older3d' ? 'selected' : ''}>3 天以前</option>
                                <option value="older7d" ${cacheViewState.timeFilter === 'older7d' ? 'selected' : ''}>7 天以前</option>
                                <option value="older30d" ${cacheViewState.timeFilter === 'older30d' ? 'selected' : ''}>30 天以前</option>
                            </select>

                            <select class="st-chatu8-lite-select" data-cache-filter="status">
                                <option value="all" ${cacheViewState.statusFilter === 'all' ? 'selected' : ''}>📂 全部缓存 (${allItems.length})</option>
                                <option value="drafts" ${cacheViewState.statusFilter === 'drafts' ? 'selected' : ''}>🧹 仅重绘历史旧稿 (${totalDraftCount})</option>
                                <option value="active" ${cacheViewState.statusFilter === 'active' ? 'selected' : ''}>📌 仅楼层当前展示图 (${allItems.length - totalDraftCount})</option>
                                <option value="video" ${cacheViewState.statusFilter === 'video' ? 'selected' : ''}>🎬 仅视频缓存</option>
                                <option value="db" ${cacheViewState.statusFilter === 'db' ? 'selected' : ''}>🗄️ 浏览器数据库 (IndexedDB)</option>
                                <option value="server" ${cacheViewState.statusFilter === 'server' ? 'selected' : ''}>🖥️ 酒馆服务端存储</option>
                            </select>

                            <select class="st-chatu8-lite-select" data-cache-filter="pageSize" style="flex:0 1 118px;">
                                <option value="24" ${cacheViewState.pageSize === 24 ? 'selected' : ''}>每页 24</option>
                                <option value="48" ${cacheViewState.pageSize === 48 ? 'selected' : ''}>每页 48</option>
                                <option value="96" ${cacheViewState.pageSize === 96 ? 'selected' : ''}>每页 96</option>
                            </select>
                        </div>
                        <div class="st-chatu8-lite-toolbar-row" style="margin-top:8px;">
                            <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="select-all-drafts">
                                🧹 选全部重绘旧稿 (${baseFiltered.filter((x) => !x.isCurrentInSlot).length})
                            </button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="select-all-filtered">
                                ✅ 全选当前筛选 (${baseFiltered.length})
                            </button>
                            ${unmeasuredCount > 0 ? `<button type="button" class="st-chatu8-para-mini-btn" data-cache-action="recalc-sizes">📐 补算体积 (${unmeasuredCount})</button>` : ''}
                            <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="scan-all-chats" ${cacheViewState.scanningChats ? 'disabled' : ''}>
                                🔍 重新扫描归类
                            </button>
                        </div>
                    </div>
                </details>

                ${showSelBar ? `
                    <div class="st-chatu8-lite-cache-actionbar" style="margin-top:8px;">
                        <div class="st-chatu8-lite-cache-selinfo" data-role="cache-sel-summary">
                            已选 <b>${selCount}</b> 张${selectedKnownBytes > 0 ? `（约 <b>${formatByteSize(selectedKnownBytes)}</b>）` : ''}
                        </div>
                        <div class="st-chatu8-lite-toolbar-row">
                            <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="clear-selection" style="${selCount > 0 ? '' : 'display:none;'}">清空</button>
                            <button type="button" class="st-chatu8-para-btn primary" data-cache-action="download-selected" ${selCount === 0 ? 'disabled' : ''} style="padding:5px 11px;font-size:12.5px;">
                                <i class="fa-solid fa-download"></i>
                                <span>打包下载 (${selCount})</span>
                            </button>
                            <button type="button" class="st-chatu8-para-btn cancel danger-mini" data-cache-action="delete-selected" ${selCount === 0 ? 'disabled' : ''} style="padding:5px 11px;font-size:12.5px;">
                                <i class="fa-solid fa-trash-can"></i>
                                <span>删除 (${selCount})</span>
                            </button>
                        </div>
                    </div>
                ` : ''}

                <div class="st-chatu8-lite-cache-progress" data-role="cache-progress-wrap" style="display:none;">
                    <div class="st-chatu8-lite-row-between" style="font-size:12px;margin-bottom:4px;">
                        <span data-role="cache-progress-text">正在处理...</span>
                        <span data-role="cache-progress-pct">0%</span>
                    </div>
                    <div class="st-chatu8-lite-quota-track">
                        <div class="st-chatu8-lite-quota-bar" data-role="cache-progress-bar" style="width:0%;"></div>
                    </div>
                </div>
            </div>

            ${isByChar ? `
                <div class="st-chatu8-lite-gallery-groups" data-role="cache-char-groups">
                    ${visibleGroups.length === 0 ? `
                        <div class="st-chatu8-lite-card">
                            <div class="st-chatu8-lite-tag-empty" style="padding:22px 12px;">
                                ${searchKw ? `未找到包含「${escapeHtml(cacheViewState.charSearch)}」的角色分组` : '当前筛选条件下没有缓存图片'}
                            </div>
                        </div>
                    ` : visibleGroups.map((g) => {
                        const isOpen = activeGroup && activeGroup.name === g.name;
                        const groupSelCount = g.items.reduce((acc, it) => acc + (cacheViewState.selectedUuids.has(it.uuid) ? 1 : 0), 0);
                        const allGroupSelected = g.count > 0 && groupSelCount === g.count;
                        return `
                            <div class="st-chatu8-lite-gallery-group ${isOpen ? 'is-open' : ''} ${g.isUngrouped ? 'is-ungrouped' : ''}" data-group-name="${escapeHtml(g.name)}">
                                <div class="st-chatu8-lite-gallery-group-row" data-group-toggle="${escapeHtml(g.name)}">
                                    ${cacheViewState.selectMode ? `
                                        <input type="checkbox" class="st-chatu8-lite-group-chk" data-group-chk="${escapeHtml(g.name)}" ${allGroupSelected ? 'checked' : ''} title="全选/取消该角色卡全部图片" />
                                    ` : ''}
                                    <i class="fa-solid fa-chevron-right st-chatu8-lite-gallery-chevron"></i>
                                    <span class="st-chatu8-lite-gallery-group-name">${escapeHtml(g.name)}</span>
                                    <span class="st-chatu8-lite-gallery-count">${groupSelCount > 0 && groupSelCount < g.count ? `${groupSelCount}/` : ''}${g.count}</span>
                                </div>
                                ${isOpen ? `
                                    <div class="st-chatu8-lite-gallery-group-body">
                                        <div class="st-chatu8-lite-toolbar-row" style="margin-bottom:8px;">
                                            <button type="button" class="st-chatu8-para-mini-btn" data-group-sel="all" data-group-target="${escapeHtml(g.name)}">全选本组 (${g.count})</button>
                                            ${g.draftCount > 0 ? `<button type="button" class="st-chatu8-para-mini-btn" data-group-sel="drafts" data-group-target="${escapeHtml(g.name)}">选本组旧稿 (${g.draftCount})</button>` : ''}
                                            <label class="st-chatu8-para-option" style="margin-left:auto;">
                                                <input type="checkbox" data-cache-opt="tapToSelect" ${cacheViewState.tapToSelect ? 'checked' : ''} />
                                                <span>点图直选</span>
                                            </label>
                                        </div>
                                        ${renderThumbGridHtml()}
                                    </div>
                                ` : ''}
                            </div>
                        `;
                    }).join('')}
                </div>
            ` : `
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-toolbar-row" style="margin-bottom:8px;">
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="select-page">全选本页 (${pageItems.length})</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="invert-filtered">反选</button>
                        <label class="st-chatu8-para-option" style="margin-left:auto;">
                            <input type="checkbox" data-cache-opt="tapToSelect" ${cacheViewState.tapToSelect ? 'checked' : ''} />
                            <span>点图直选</span>
                        </label>
                    </div>
                    ${renderThumbGridHtml()}
                </div>
            `}
        `;

        if (preserveScroll) {
            bodyEl.scrollTop = wasPinnedBottom
                ? Math.max(0, bodyEl.scrollHeight - bodyEl.clientHeight)
                : savedScrollTop;
        }

        // 异步加载当页缩略图（不影响已选跨页集合，且翻页时自动释放上一页 ObjectURL）
        let cancelled = false;
        (async () => {
            for (const it of pageItems) {
                if (cancelled || currentTab !== 'cache' || !document.body.contains(overlay)) return;
                if (it.isVideo) continue;
                const imgEl = bodyEl.querySelector(`img[data-cache-thumb="${CSS.escape ? CSS.escape(it.uuid) : it.uuid}"]`);
                if (!imgEl) continue;
                const blob = await readChatu8GalleryMediaBlob(it, { preferThumbnail: true });
                if (!blob) continue;
                if (cancelled || currentTab !== 'cache' || !document.body.contains(overlay)) return;
                const objUrl = URL.createObjectURL(blob);
                cacheViewState.activeObjectUrls.push(objUrl);
                imgEl.src = objUrl;
            }
        })();

        const updateSelectionBarFast = () => {
            const count = cacheViewState.selectedUuids.size;
            let bytes = 0;
            for (const u of cacheViewState.selectedUuids) {
                const hit = itemByUuid.get(u);
                if (hit && typeof hit.size === 'number') bytes += hit.size;
            }
            const sumEl = bodyEl.querySelector('[data-role="cache-sel-summary"]');
            if (sumEl) {
                sumEl.innerHTML = `已选 <b>${count}</b> 张${bytes > 0 ? `（约 <b>${formatByteSize(bytes)}</b>）` : ''}`;
            }
            const dlBtn = bodyEl.querySelector('[data-cache-action="download-selected"]');
            if (dlBtn) {
                dlBtn.disabled = count === 0;
                const sp = dlBtn.querySelector('span');
                if (sp) sp.textContent = `打包下载 (${count})`;
            }
            const delBtn = bodyEl.querySelector('[data-cache-action="delete-selected"]');
            if (delBtn) {
                delBtn.disabled = count === 0;
                const sp = delBtn.querySelector('span');
                if (sp) sp.textContent = `删除 (${count})`;
            }
            const clearSelBtn = bodyEl.querySelector('[data-cache-action="clear-selection"]');
            if (clearSelBtn) {
                clearSelBtn.style.display = count > 0 ? '' : 'none';
            }
            // 同步角色分组行计数与复选框状态
            bodyEl.querySelectorAll('.st-chatu8-lite-gallery-group').forEach((gEl) => {
                const gName = gEl.dataset.groupName;
                const gObj = allGroups.find((x) => x.name === gName);
                if (!gObj) return;
                const gSel = gObj.items.reduce((acc, it) => acc + (cacheViewState.selectedUuids.has(it.uuid) ? 1 : 0), 0);
                const countBadge = gEl.querySelector('.st-chatu8-lite-gallery-count');
                if (countBadge) countBadge.textContent = gSel > 0 && gSel < gObj.count ? `${gSel}/${gObj.count}` : String(gObj.count);
                const gChk = gEl.querySelector('.st-chatu8-lite-group-chk');
                if (gChk) gChk.checked = gObj.count > 0 && gSel === gObj.count;
            });
            bodyEl.querySelectorAll('.st-chatu8-lite-cache-item').forEach((card) => {
                const u = card.dataset.cacheUuid;
                const on = cacheViewState.selectedUuids.has(u);
                card.classList.toggle('is-selected', on);
                const chk = card.querySelector('.st-chatu8-lite-cache-chk');
                if (chk && chk.checked !== on) chk.checked = on;
            });
        };

        const setProgress = (visible, label = '', pct = 0) => {
            const wrap = bodyEl.querySelector('[data-role="cache-progress-wrap"]');
            if (!wrap) return;
            wrap.style.display = visible ? 'block' : 'none';
            if (!visible) return;
            const txtEl = wrap.querySelector('[data-role="cache-progress-text"]');
            const pctEl = wrap.querySelector('[data-role="cache-progress-pct"]');
            const barEl = wrap.querySelector('[data-role="cache-progress-bar"]');
            const clamped = Math.max(0, Math.min(100, Math.round(pct)));
            if (txtEl) txtEl.textContent = label;
            if (pctEl) pctEl.textContent = `${clamped}%`;
            if (barEl) barEl.style.width = `${clamped}%`;
        };

        const downloadSingleOriginalItem = async (item) => {
            const blob = await readChatu8GalleryMediaBlob(item, { preferThumbnail: false });
            if (!blob || blob.size === 0) {
                toastr.error('未能读取到该图片的原图数据', '原图下载失败');
                return;
            }
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `智绘姬原图_${formatExportFileStamp(item.timestamp)}_${String(item.uuid).slice(0, 8)}.${item.ext}`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
        };

        const openCacheOriginalViewer = async (startFilteredIdx) => {
            if (!filtered.length) return;
            let curIdx = Math.max(0, Math.min(filtered.length - 1, startFilteredIdx));
            let activeViewerUrl = '';

            const revokeViewerUrl = () => {
                if (activeViewerUrl) {
                    try {
                        URL.revokeObjectURL(activeViewerUrl);
                    } catch {
                        // ignore
                    }
                    activeViewerUrl = '';
                }
            };

            document.querySelector('.st-chatu8-lite-lightbox')?.remove();
            const box = document.createElement('div');
            box.className = 'st-chatu8-lite-lightbox';
            box.innerHTML = `
                <div class="st-chatu8-lite-lightbox-inner">
                    <div class="st-chatu8-lite-lightbox-top">
                        <span class="st-chatu8-lite-lightbox-title" data-role="cv-title">正在加载原图...</span>
                        <button type="button" class="st-chatu8-lite-lightbox-close" data-role="cv-close" title="关闭">&times;</button>
                    </div>
                    <div class="st-chatu8-lite-lightbox-stage" data-role="cv-stage">
                        <button type="button" class="st-chatu8-lite-lightbox-arrow prev" data-role="cv-prev" title="上一张">&lsaquo;</button>
                        <img data-role="cv-img" alt="缓存无损原图" />
                        <video data-role="cv-video" controls style="display:none;max-width:100%;max-height:calc(92dvh - 135px);border-radius:12px;"></video>
                        <button type="button" class="st-chatu8-lite-lightbox-arrow next" data-role="cv-next" title="下一张">&rsaquo;</button>
                    </div>
                    <div class="st-chatu8-lite-lightbox-toolbar">
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="cv-toggle-sel">☑️ 勾选此图</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-role="cv-download">⬇️ 下载无损原图</button>
                        <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-role="cv-delete">🗑️ 删除此图</button>
                    </div>
                    <div class="st-chatu8-lite-lightbox-caption" data-role="cv-meta"></div>
                </div>
            `;

            const titleNode = box.querySelector('[data-role="cv-title"]');
            const imgNode = box.querySelector('[data-role="cv-img"]');
            const videoNode = box.querySelector('[data-role="cv-video"]');
            const prevNode = box.querySelector('[data-role="cv-prev"]');
            const nextNode = box.querySelector('[data-role="cv-next"]');
            const selBtnNode = box.querySelector('[data-role="cv-toggle-sel"]');
            const dlBtnNode = box.querySelector('[data-role="cv-download"]');
            const delBtnNode = box.querySelector('[data-role="cv-delete"]');
            const metaNode = box.querySelector('[data-role="cv-meta"]');

            const closeViewer = () => {
                document.removeEventListener('keydown', onKey);
                revokeViewerUrl();
                box.remove();
            };

            const loadFrame = async () => {
                if (!filtered.length) {
                    closeViewer();
                    return;
                }
                curIdx = Math.max(0, Math.min(filtered.length - 1, curIdx));
                const item = filtered[curIdx];
                const checked = cacheViewState.selectedUuids.has(item.uuid);
                titleNode.textContent = `无损原图预览（第 ${curIdx + 1} / ${filtered.length} 张 · ${item.isCurrentInSlot ? '当前展示图' : '重绘历史旧稿'}）`;
                selBtnNode.textContent = checked ? '✅ 已勾选（点击取消）' : '☑️ 加入批量勾选';
                prevNode.disabled = curIdx <= 0;
                nextNode.disabled = curIdx >= filtered.length - 1;

                revokeViewerUrl();
                const blob = await readChatu8GalleryMediaBlob(item, { preferThumbnail: false });
                if (!blob) {
                    metaNode.textContent = '原图数据读取失败';
                    return;
                }
                activeViewerUrl = URL.createObjectURL(blob);
                if (item.isVideo) {
                    imgNode.style.display = 'none';
                    videoNode.style.display = 'block';
                    videoNode.src = activeViewerUrl;
                } else {
                    videoNode.pause?.();
                    videoNode.removeAttribute('src');
                    videoNode.style.display = 'none';
                    imgNode.style.display = 'block';
                    imgNode.src = activeViewerUrl;
                }
                metaNode.textContent = `${formatShortTimestamp(item.timestamp)} · 原图大小 ${formatByteSize(blob.size)} · 存储位置：${item.source === 'server' ? '酒馆服务端' : '浏览器 IndexedDB'}`;
            };

            const step = (delta) => {
                const next = curIdx + delta;
                if (next < 0 || next >= filtered.length) return;
                curIdx = next;
                loadFrame();
            };

            const onKey = (e) => {
                if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    step(-1);
                } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    step(1);
                }
            };
            document.addEventListener('keydown', onKey);

            box.addEventListener('click', (e) => {
                if (e.target === box) closeViewer();
            });
            box.querySelector('[data-role="cv-close"]')?.addEventListener('click', closeViewer);
            prevNode?.addEventListener('click', (e) => {
                e.stopPropagation();
                step(-1);
            });
            nextNode?.addEventListener('click', (e) => {
                e.stopPropagation();
                step(1);
            });
            selBtnNode?.addEventListener('click', (e) => {
                e.stopPropagation();
                const item = filtered[curIdx];
                if (!item) return;
                if (cacheViewState.selectedUuids.has(item.uuid)) cacheViewState.selectedUuids.delete(item.uuid);
                else cacheViewState.selectedUuids.add(item.uuid);
                selBtnNode.textContent = cacheViewState.selectedUuids.has(item.uuid)
                    ? '✅ 已勾选（点击取消）'
                    : '☑️ 加入批量勾选';
                updateSelectionBarFast();
            });
            dlBtnNode?.addEventListener('click', (e) => {
                e.stopPropagation();
                const item = filtered[curIdx];
                if (item) downloadSingleOriginalItem(item);
            });
            delBtnNode?.addEventListener('click', async (e) => {
                e.stopPropagation();
                const item = filtered[curIdx];
                if (!item) return;
                if (!window.confirm('确定永久删除这张缓存原图吗？此操作不可撤销。')) return;
                await deleteChatu8GalleryItemsByUuids([item.uuid], {
                    chatu8Settings: getChatu8Settings(),
                    getRequestHeaders,
                    saveAllSettings,
                });
                cacheViewState.selectedUuids.delete(item.uuid);
                toastr.success('已删除该缓存图片', '图片缓存管理');
                closeViewer();
                cancelled = true;
                await renderImageCacheTab({ reloadFromDb: true });
            });

            // 手机触摸左右滑动翻看原图
            let sx = 0;
            let sy = 0;
            const stageEl = box.querySelector('[data-role="cv-stage"]');
            stageEl?.addEventListener('touchstart', (e) => {
                const t = e.changedTouches?.[0];
                if (!t) return;
                sx = t.clientX;
                sy = t.clientY;
            }, { passive: true });
            stageEl?.addEventListener('touchend', (e) => {
                const t = e.changedTouches?.[0];
                if (!t) return;
                const dx = t.clientX - sx;
                const dy = t.clientY - sy;
                if (Math.abs(dx) >= 38 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                    if (dx < 0) step(1);
                    else step(-1);
                }
            }, { passive: true });

            document.body.appendChild(box);
            await loadFrame();
        };

        // 视图切换（按角色 / 全部）
        bodyEl.querySelectorAll('[data-cache-view]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const mode = btn.dataset.cacheView;
                if (!mode || mode === cacheViewState.viewMode) return;
                cancelled = true;
                cacheViewState.viewMode = mode;
                cacheViewState.page = 1;
                cacheViewState.lastClickedIdx = -1;
                renderImageCacheTab({ reloadFromDb: false });
            });
        });

        // 角色名搜索（不打断输入焦点）
        const charSearchInput = bodyEl.querySelector('[data-cache-char-search="1"]');
        if (charSearchInput) {
            const filterGroupsDom = () => {
                const kw = (charSearchInput.value || '').trim().toLowerCase();
                cacheViewState.charSearch = charSearchInput.value || '';
                bodyEl.querySelectorAll('.st-chatu8-lite-gallery-group').forEach((gEl) => {
                    const name = String(gEl.dataset.groupName || '').toLowerCase();
                    gEl.style.display = !kw || name.includes(kw) ? '' : 'none';
                });
            };
            charSearchInput.addEventListener('input', filterGroupsDom);
            charSearchInput.addEventListener('search', filterGroupsDom);
        }

        // 角色分组折叠/展开 + 组复选框 + 组内全选/选旧稿
        bodyEl.querySelector('[data-role="cache-char-groups"]')?.addEventListener('click', (e) => {
            const gChk = e.target.closest('[data-group-chk]');
            if (gChk) {
                e.stopPropagation();
                const gName = gChk.dataset.groupChk;
                const gObj = allGroups.find((x) => x.name === gName);
                if (!gObj) return;
                const checked = gChk.checked;
                for (const it of gObj.items) {
                    if (checked) cacheViewState.selectedUuids.add(it.uuid);
                    else cacheViewState.selectedUuids.delete(it.uuid);
                }
                updateSelectionBarFast();
                return;
            }

            const gSelBtn = e.target.closest('[data-group-sel]');
            if (gSelBtn) {
                e.stopPropagation();
                const gName = gSelBtn.dataset.groupTarget;
                const kind = gSelBtn.dataset.groupSel;
                const gObj = allGroups.find((x) => x.name === gName);
                if (!gObj) return;
                for (const it of gObj.items) {
                    if (kind === 'all' || (kind === 'drafts' && !it.isCurrentInSlot)) {
                        cacheViewState.selectedUuids.add(it.uuid);
                    }
                }
                updateSelectionBarFast();
                return;
            }

            const toggleRow = e.target.closest('[data-group-toggle]');
            if (toggleRow) {
                const gName = toggleRow.dataset.groupToggle;
                cancelled = true;
                cacheViewState.expandedChar = cacheViewState.expandedChar === gName ? null : gName;
                cacheViewState.page = 1;
                cacheViewState.lastClickedIdx = -1;
                renderImageCacheTab({ reloadFromDb: false, preserveScroll: true });
            }
        });

        // 筛选器变更
        bodyEl.querySelectorAll('[data-cache-filter]').forEach((sel) => {
            sel.addEventListener('change', () => {
                cancelled = true;
                const kind = sel.dataset.cacheFilter;
                if (kind === 'time') cacheViewState.timeFilter = sel.value;
                else if (kind === 'status') cacheViewState.statusFilter = sel.value;
                else if (kind === 'pageSize') cacheViewState.pageSize = Number(sel.value) || 24;
                cacheViewState.page = 1;
                cacheViewState.lastClickedIdx = -1;
                renderImageCacheTab({ reloadFromDb: false });
            });
        });

        bodyEl.querySelector('[data-cache-opt="tapToSelect"]')?.addEventListener('change', (e) => {
            cacheViewState.tapToSelect = e.target.checked;
        });

        // 分页切换（保留跨页已勾选状态，并锁定当前滚动条位置不漂移！）
        bodyEl.querySelectorAll('[data-cache-page]').forEach((btn) => {
            btn.addEventListener('click', () => {
                cancelled = true;
                const act = btn.dataset.cachePage;
                if (act === 'first') cacheViewState.page = 1;
                else if (act === 'prev') cacheViewState.page = Math.max(1, cacheViewState.page - 1);
                else if (act === 'next') cacheViewState.page = Math.min(totalPages, cacheViewState.page + 1);
                else if (act === 'last') cacheViewState.page = totalPages;
                renderImageCacheTab({ reloadFromDb: false, preserveScroll: true });
            });
        });

        // 卡片点击勾选 / Shift 连选 / 原图放大
        bodyEl.querySelector('[data-role="cache-grid"]')?.addEventListener('click', (e) => {
            const zoomBtn = e.target.closest('[data-cache-zoom]');
            if (zoomBtn) {
                e.stopPropagation();
                openCacheOriginalViewer(Number(zoomBtn.dataset.cacheZoom) || 0);
                return;
            }
            const card = e.target.closest('.st-chatu8-lite-cache-item');
            if (!card) return;
            const uuid = card.dataset.cacheUuid;
            const fIdx = Number(card.dataset.cacheFidx);
            const clickedChk = e.target.closest('.st-chatu8-lite-cache-chk-wrap');

            if (clickedChk || cacheViewState.tapToSelect || e.shiftKey) {
                if (!e.target.classList.contains('st-chatu8-lite-cache-chk')) {
                    e.preventDefault();
                }
                const nextChecked = e.target.classList.contains('st-chatu8-lite-cache-chk')
                    ? e.target.checked
                    : !cacheViewState.selectedUuids.has(uuid);

                if (e.shiftKey && cacheViewState.lastClickedIdx >= 0 && Number.isInteger(fIdx)) {
                    const lo = Math.min(cacheViewState.lastClickedIdx, fIdx);
                    const hi = Math.max(cacheViewState.lastClickedIdx, fIdx);
                    for (let i = lo; i <= hi; i++) {
                        const targetItem = filtered[i];
                        if (!targetItem) continue;
                        if (nextChecked) cacheViewState.selectedUuids.add(targetItem.uuid);
                        else cacheViewState.selectedUuids.delete(targetItem.uuid);
                    }
                } else {
                    if (nextChecked) cacheViewState.selectedUuids.add(uuid);
                    else cacheViewState.selectedUuids.delete(uuid);
                }
                cacheViewState.lastClickedIdx = fIdx;
                updateSelectionBarFast();
                return;
            }

            openCacheOriginalViewer(fIdx);
        });

        // 顶部跨页批量选择与批量操作按钮
        bodyEl.querySelectorAll('[data-cache-action]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const act = btn.dataset.cacheAction;

                if (act === 'reload') {
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: true });
                    return;
                }

                if (act === 'recalc-sizes') {
                    btn.disabled = true;
                    btn.textContent = '正在统计...';
                    const count = await recalculateMissingGallerySizes(getChatu8Settings(), saveAllSettings);
                    toastr.success(`已补齐 ${count} 张图片的体积信息`, '图片缓存管理');
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: true });
                    return;
                }

                if (act === 'toggle-select-mode') {
                    cacheViewState.selectMode = !cacheViewState.selectMode;
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: false, preserveScroll: true });
                    return;
                }

                if (act === 'scan-all-chats') {
                    if (cacheViewState.scanningChats) return;
                    cacheViewState.scanningChats = true;
                    btn.disabled = true;
                    setProgress(true, '正在扫描角色聊天记录以匹配图片归属...', 5);
                    try {
                        const added = await scanAllChatsForGalleryCharMap((done, total, chName) => {
                            setProgress(true, `正在扫描角色 (${done}/${total})：${chName}`, total > 0 ? (done / total) * 100 : 10);
                        });
                        setProgress(false);
                        toastr.success(`扫描完成！新增/更新了 ${added} 条图片归属映射`, '图库归类');
                    } catch (err) {
                        setProgress(false);
                        toastr.error(`扫描失败：${err?.message || err}`, '图库归类');
                    } finally {
                        cacheViewState.scanningChats = false;
                    }
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: false });
                    return;
                }

                if (act === 'select-all-filtered') {
                    for (const it of baseFiltered) cacheViewState.selectedUuids.add(it.uuid);
                    updateSelectionBarFast();
                    toastr.info(`已全选当前筛选的全部 ${baseFiltered.length} 张图片`, '全选');
                    return;
                }

                if (act === 'select-all-drafts') {
                    let added = 0;
                    for (const it of baseFiltered) {
                        if (!it.isCurrentInSlot) {
                            cacheViewState.selectedUuids.add(it.uuid);
                            added++;
                        }
                    }
                    updateSelectionBarFast();
                    toastr.info(`已选中 ${added} 张重绘历史旧稿（当前展示图均已保留）`, '智能选旧稿');
                    return;
                }

                if (act === 'select-page') {
                    for (const it of pageItems) cacheViewState.selectedUuids.add(it.uuid);
                    updateSelectionBarFast();
                    return;
                }

                if (act === 'invert-filtered') {
                    for (const it of filtered) {
                        if (cacheViewState.selectedUuids.has(it.uuid)) cacheViewState.selectedUuids.delete(it.uuid);
                        else cacheViewState.selectedUuids.add(it.uuid);
                    }
                    updateSelectionBarFast();
                    return;
                }

                if (act === 'clear-selection') {
                    cacheViewState.selectedUuids.clear();
                    updateSelectionBarFast();
                    return;
                }

                if (act === 'delete-selected') {
                    const targetUuids = [...cacheViewState.selectedUuids];
                    if (!targetUuids.length) return;
                    let estBytes = 0;
                    for (const u of targetUuids) {
                        const hit = itemByUuid.get(u);
                        if (hit && typeof hit.size === 'number') estBytes += hit.size;
                    }
                    const sizeNote = estBytes > 0 ? `（预计释放约 ${formatByteSize(estBytes)} 空间）` : '';
                    if (!window.confirm(`确定要永久删除跨页选中的 ${targetUuids.length} 张缓存图片吗${sizeNote}？此操作不可撤销。`)) {
                        return;
                    }
                    btn.disabled = true;
                    setProgress(true, `正在批量清理 ${targetUuids.length} 张缓存...`, 5);
                    await deleteChatu8GalleryItemsByUuids(targetUuids, {
                        chatu8Settings: getChatu8Settings(),
                        getRequestHeaders,
                        saveAllSettings,
                        onProgress: (done, total) => {
                            setProgress(true, `正在清理缓存 (${done}/${total})...`, total > 0 ? (done / total) * 100 : 50);
                        },
                    });
                    cacheViewState.selectedUuids.clear();
                    setProgress(false);
                    toastr.success(`已成功清理 ${targetUuids.length} 张缓存媒体${sizeNote}`, '🗑️ 批量清理完成');
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: true });
                    return;
                }

                if (act === 'download-selected') {
                    const selectedList = allItems.filter((it) => cacheViewState.selectedUuids.has(it.uuid));
                    if (!selectedList.length) return;

                    // 仅选 1 张时直接下载无损原图单文件
                    if (selectedList.length === 1) {
                        await downloadSingleOriginalItem(selectedList[0]);
                        return;
                    }

                    btn.disabled = true;
                    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
                    const MAX_VOLUME_BYTES = 420 * 1024 * 1024; // 超过 420MB 自动分卷防止浏览器内存溢出
                    let volumeFiles = [];
                    let volumeBytes = 0;
                    let volumeIndex = 1;
                    let exportedTotal = 0;

                    const flushZipVolume = async (isFinalVolume) => {
                        if (!volumeFiles.length) return;
                        const needPartSuffix = volumeIndex > 1 || !isFinalVolume;
                        const zipName = needPartSuffix
                            ? `智绘姬无损原图_${dateStr}_分卷${volumeIndex}.zip`
                            : `智绘姬无损原图_${dateStr}_共${exportedTotal}张.zip`;
                        const zipBytes = buildLosslessStoreZipBytes(volumeFiles);
                        const zipBlob = new Blob([zipBytes], { type: 'application/zip' });
                        const url = URL.createObjectURL(zipBlob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = zipName;
                        document.body.appendChild(a);
                        a.click();
                        a.remove();
                        setTimeout(() => URL.revokeObjectURL(url), 4000);
                        volumeFiles = [];
                        volumeBytes = 0;
                        volumeIndex++;
                        await delay(250);
                    };

                    try {
                        setProgress(true, `正在读取无损原图 (0 / ${selectedList.length})...`, 2);
                        for (let i = 0; i < selectedList.length; i++) {
                            const item = selectedList[i];
                            const blob = await readChatu8GalleryMediaBlob(item, { preferThumbnail: false });
                            if (blob && blob.size > 0) {
                                const ab = await blob.arrayBuffer();
                                if (volumeFiles.length > 0 && volumeBytes + ab.byteLength > MAX_VOLUME_BYTES) {
                                    setProgress(true, `体积达分卷上限，正在导出第 ${volumeIndex} 卷...`, (i / selectedList.length) * 100);
                                    await flushZipVolume(false);
                                }
                                const seq = String(i + 1).padStart(3, '0');
                                const fname = `${formatExportFileStamp(item.timestamp)}_${seq}_${String(item.uuid).slice(0, 8)}.${item.ext}`;
                                volumeFiles.push({
                                    name: fname,
                                    data: new Uint8Array(ab),
                                    mtime: item.timestamp || Date.now(),
                                });
                                volumeBytes += ab.byteLength;
                                exportedTotal++;
                            }
                            if ((i + 1) % 4 === 0 || i === selectedList.length - 1) {
                                setProgress(
                                    true,
                                    `正在无损打包原图 (${i + 1} / ${selectedList.length})...`,
                                    ((i + 1) / selectedList.length) * 100,
                                );
                                await delay(0);
                            }
                        }

                        if (volumeFiles.length > 0) {
                            await flushZipVolume(true);
                        }

                        if (exportedTotal > 0) {
                            toastr.success(`已无损打包导出 ${exportedTotal} 张原图！`, '📦 原图导出完成');
                        } else {
                            toastr.error('未能读取到任何有效原图文件', '导出失败');
                        }
                    } catch (err) {
                        console.error('[st-chatu8-lite] 批量打包原图异常:', err);
                        toastr.error(`打包原图出错：${err?.message || String(err)}`, '导出失败');
                    } finally {
                        setProgress(false);
                        btn.disabled = false;
                    }
                }
            });
        });
    }

    async function renderActiveTab(force = false) {
        cancelBackgroundRevalidate();
        stopCharLiveSync();
        if (currentTab !== 'cache') {
            revokeCacheThumbUrls();
        }
        const hadCacheHit = !force && liteTabSnapCache.has(currentTab);
        const isInstantTab = currentTab === 'quickstart' || hadCacheHit;
        if (!isInstantTab) {
            bodyEl.innerHTML = '<div class="st-chatu8-lite-loading"><i class="fa-solid fa-spinner fa-spin"></i> 正在同步智绘姬参数...</div>';
        }
        try {
            if (currentTab === 'quickstart') {
                await renderQuickstartTab();
            } else if (currentTab === 'nai') {
                await renderNaiTab({ force });
            } else if (currentTab === 'character') {
                await renderCharacterTab({ force });
            } else if (currentTab === 'llm') {
                await renderLlmTab({ force });
            } else if (currentTab === 'regex') {
                await renderRegexTab({ force });
            } else if (currentTab === 'cache') {
                await renderImageCacheTab();
            }
            await refreshFooterStatus();
            if (hadCacheHit && currentTab !== 'quickstart' && currentTab !== 'cache') {
                scheduleBackgroundRevalidate(currentTab);
            }
        } catch (err) {
            console.error('[st-chatu8-lite] 渲染极简前端页签异常:', err);
            bodyEl.innerHTML = `<div class="st-chatu8-lite-card">读取智绘姬面板时遇到异常：${escapeHtml(err?.message || String(err))}</div>`;
        }
    }

    modal.querySelectorAll('.st-chatu8-lite-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === currentTab);
    });
    let prewarmSeq = 0;
    let prewarmTimer = null;

    const prewarmOtherTabs = () => {
        if (!isBackendDomMounted() || !bodyEl.isConnected) return;
        const myPrewarmSeq = ++prewarmSeq;
        if (prewarmTimer) clearTimeout(prewarmTimer);
        prewarmTimer = setTimeout(async () => {
            prewarmTimer = null;
            // 快页签优先（llm / regex / character 只要几十 ms），最后再预热可能等待下拉水合的 nai
            const order = ['llm', 'regex', 'character', 'nai'].filter((t) => t !== currentTab && !liteTabSnapCache.has(t));
            for (const tabName of order) {
                if (myPrewarmSeq !== prewarmSeq || !bodyEl.isConnected) return;
                if (isUserBusyEditing() || currentTab === tabName || liteTabSnapCache.has(tabName)) continue;
                try {
                    if (tabName === 'nai') await renderNaiTab({ force: false, preloadOnly: true });
                    else if (tabName === 'character') await renderCharacterTab({ force: false, preloadOnly: true });
                    else if (tabName === 'llm') await renderLlmTab({ force: false, preloadOnly: true });
                    else if (tabName === 'regex') await renderRegexTab({ force: false, preloadOnly: true });
                    console.debug(`[st-chatu8-lite] 后台预同步完成: ${tabName}`);
                } catch {
                    // 静默预热失败不打扰用户
                }
                await delay(15);
            }
        }, 60);
    };

    renderActiveTab().then(() => {
        if (triggerFileImport) {
            fileInputEl.value = '';
            fileInputEl.click();
        }
        prewarmOtherTabs();
    });
}