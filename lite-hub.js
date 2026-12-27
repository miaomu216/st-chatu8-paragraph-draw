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
                    await delay(22);
                }
                await delay(45);
            }

            if (!contentEl.querySelector(sentinel)) {
                return null;
            }

            // 等待智绘姬启动阶段的异步 loadSettingsIntoUI()（含 IndexedDB 缓存读取）填充完预设下拉与画师串文本框
            const yusheSelectEl = document.getElementById('yusheid_novelai');
            if (yusheSelectEl && yusheSelectEl.options.length === 0) {
                const hydrateDeadline = Date.now() + 4500;
                while (Date.now() < hydrateDeadline) {
                    if (yusheSelectEl.options.length > 0) break;
                    await delay(40);
                }
                await delay(30);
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
        .map((opt) => `<option value="${escapeHtml(opt.value)}" ${opt.selected ? 'selected' : ''}>${escapeHtml(opt.label || opt.value)}</option>`)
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
        if (el.dataset.userDirty !== '1') return;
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

function renderTagPickerOptionsHtml(candidates, activeSet, placeholderText) {
    const opts = [`<option value="">${escapeHtml(placeholderText)}</option>`];
    for (const name of candidates) {
        const isAdded = activeSet.has(name);
        const label = isAdded ? `✓ ${name}（已添加）` : name;
        opts.push(`<option value="${escapeHtml(name)}">${escapeHtml(label)}</option>`);
    }
    return opts.join('');
}

function renderTagBoxGridItemsHtml(items, itemKind = 'char') {
    const noun = itemKind === 'outfit' ? '服装' : '角色';
    if (!items.length) {
        return `<div class="st-chatu8-lite-tag-empty">暂无已启用${noun}，从上方下拉点选或输入名称即可生成${noun}条目</div>`;
    }
    const iconCls = itemKind === 'outfit' ? 'fa-shirt' : 'fa-user';
    const kindCls = itemKind === 'outfit' ? 'is-outfit' : '';
    return items
        .map(
            (name, idx) => `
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
}

function renderTagBoxEditorHtml({
    listId,
    rawValue,
    candidates,
    refreshBtnId,
    itemKind = 'char',
    pickerPlaceholder = '➕ 从预设库点选直接添加...',
    inputPlaceholder = '或手动输入名称回车添加...',
}) {
    const items = parseEnableListItems(rawValue);
    const activeSet = new Set(items);
    const noun = itemKind === 'outfit' ? '套服装' : '个角色';
    const safeCandidatesAttr = escapeHtml(JSON.stringify(candidates));

    return `
        <div class="st-chatu8-lite-tag-editor" data-tag-editor="${escapeHtml(listId)}" data-tag-kind="${escapeHtml(itemKind)}" data-candidates="${safeCandidatesAttr}">
            <textarea data-char-bind="${escapeHtml(listId)}" data-tag-box-source="1" style="display:none;">${escapeHtml(items.join('\n'))}</textarea>

            <div class="st-chatu8-lite-tag-toolbar">
                <div class="st-chatu8-lite-tag-pick-group">
                    <select class="st-chatu8-lite-select" data-tag-picker="${escapeHtml(listId)}" data-placeholder="${escapeHtml(pickerPlaceholder)}">
                        ${renderTagPickerOptionsHtml(candidates, activeSet, pickerPlaceholder)}
                    </select>
                    <button type="button" class="st-chatu8-para-mini-btn" data-char-click="${escapeHtml(refreshBtnId)}" title="刷新候选预设列表">
                        <i class="fa-solid fa-arrows-rotate"></i>
                    </button>
                </div>
                <div class="st-chatu8-lite-tag-manual-group">
                    <input type="text" class="st-chatu8-lite-input" data-tag-input="${escapeHtml(listId)}" placeholder="${escapeHtml(inputPlaceholder)}" autocomplete="off" />
                    <button type="button" class="st-chatu8-para-mini-btn" data-tag-add-btn="${escapeHtml(listId)}">➕ 添加</button>
                </div>
            </div>

            <div class="st-chatu8-lite-tag-meta">
                <span>
                    已添加 <b data-tag-count="${escapeHtml(listId)}">${items.length}</b> ${noun}（点击格子右侧 <b>×</b> 即可移除）
                    <span class="st-chatu8-lite-tag-dirty-tip" data-tag-dirty="${escapeHtml(listId)}" style="display:none;">· 已修改，记得点右上角保存</span>
                </span>
                <button type="button" class="st-chatu8-lite-tag-clear-btn" data-tag-clear="${escapeHtml(listId)}" style="${items.length > 0 ? '' : 'display:none;'}">清空全部</button>
            </div>

            <div class="st-chatu8-lite-tag-grid" data-tag-grid="${escapeHtml(listId)}">
                ${renderTagBoxGridItemsHtml(items, itemKind)}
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

    const items = parseEnableListItems(textarea.value);
    const activeSet = new Set(items);

    let candidates = [];
    if (editorEl.dataset.candidates) {
        try {
            candidates = JSON.parse(editorEl.dataset.candidates);
        } catch {
            candidates = [];
        }
    }

    const gridEl = editorEl.querySelector(`[data-tag-grid="${listId}"]`);
    if (gridEl) {
        gridEl.innerHTML = renderTagBoxGridItemsHtml(items, itemKind);
    }

    const countEl = editorEl.querySelector(`[data-tag-count="${listId}"]`);
    if (countEl) {
        countEl.textContent = String(items.length);
    }

    const clearBtn = editorEl.querySelector(`[data-tag-clear="${listId}"]`);
    if (clearBtn) {
        clearBtn.style.display = items.length > 0 ? '' : 'none';
    }

    const pickerEl = editorEl.querySelector(`[data-tag-picker="${listId}"]`);
    if (pickerEl) {
        const ph = pickerEl.dataset.placeholder || '➕ 从预设库点选直接添加...';
        pickerEl.innerHTML = renderTagPickerOptionsHtml(candidates, activeSet, ph);
        pickerEl.value = '';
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
    modalEl.style.display = 'flex';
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
    pluginVersion = '1.4.0',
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

// ============================================================================
// 云端配置工坊引擎（复用插件仓库独立孤儿分支 workshop-data · 自动分片 · 多线加速 · 插件内一键发包）
// ============================================================================

export const DEFAULT_WORKSHOP_REPO = 'miaomu216/st-chatu8-paragraph-draw';
export const DEFAULT_WORKSHOP_BRANCH = 'workshop-data';
export const WORKSHOP_INDEX_MAGIC = 'st-chatu8-lite-workshop-index-v1';
export const WORKSHOP_PACK_META_MAGIC = 'st-chatu8-lite-workshop-pack-v1';
const WORKSHOP_GH_TOKEN_STORAGE_KEY = 'st_chatu8_lite_workshop_gh_pat_v1';
const DEFAULT_SHARD_MAX_BYTES = Math.floor(5.5 * 1024 * 1024); // 5.5 MB/分片，完美低于 jsDelivr 20MB 与 GitHub API 限制

export function utf8StringToBase64(text) {
    const str = String(text ?? '');
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(str, 'utf8').toString('base64');
    }
    const bytes = new TextEncoder().encode(str);
    return uint8ToBase64(bytes);
}

export function base64ToUtf8String(b64) {
    const clean = String(b64 ?? '').replace(/\s+/g, '');
    if (!clean) return '';
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(clean, 'base64').toString('utf8');
    }
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
}

export function parseWorkshopRepoSpec(rawInput) {
    const raw = String(rawInput || '').trim() || DEFAULT_WORKSHOP_REPO;
    if (/^https?:\/\//i.test(raw)) {
        const ghMatch = raw.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
        if (ghMatch && !raw.endsWith('.json')) {
            return {
                kind: 'github',
                repoSlug: `${ghMatch[1]}/${ghMatch[2].replace(/\.git$/i, '')}`,
                branch: DEFAULT_WORKSHOP_BRANCH,
                directIndexUrl: '',
            };
        }
        return {
            kind: 'direct_url',
            repoSlug: '',
            branch: '',
            directIndexUrl: raw,
        };
    }
    const atParts = raw.split('@');
    const slugPart = atParts[0].replace(/^\/+|\/+$/g, '');
    const branchPart = (atParts[1] || DEFAULT_WORKSHOP_BRANCH).trim() || DEFAULT_WORKSHOP_BRANCH;
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slugPart)) {
        return {
            kind: 'github',
            repoSlug: slugPart,
            branch: branchPart,
            directIndexUrl: '',
        };
    }
    return {
        kind: 'github',
        repoSlug: DEFAULT_WORKSHOP_REPO,
        branch: DEFAULT_WORKSHOP_BRANCH,
        directIndexUrl: '',
    };
}

export function slugifyWorkshopPackId(rawIdOrTitle) {
    const s = String(rawIdOrTitle || '').trim().toLowerCase();
    const ascii = s
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/-{2,}/g, '-')
        .replace(/^-+|-+$/g, '');
    if (ascii.length >= 2) return ascii.slice(0, 48);
    // 中文标题自动生成稳定短哈希 slug
    let hash = 2166136261;
    for (let i = 0; i < s.length; i++) {
        hash ^= s.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    const hex = (hash >>> 0).toString(16).padStart(8, '0');
    return `pack-${hex}`;
}

export function bumpSemverPatch(verStr) {
    const clean = String(verStr || '1.0.0').trim();
    const m = clean.match(/^(v?)(\d+)\.(\d+)\.(\d+)(.*)$/i);
    if (!m) return clean ? `${clean}.1` : '1.0.1';
    return `${m[1]}${m[2]}.${m[3]}.${Number(m[4]) + 1}${m[5]}`;
}

/**
 * 按可选的角色关键词筛选脱敏后的配置（例如只打包「【斗3】」系列角色及其关联服装）
 */
export function filterSanitizedConfigByCharacterKeywords(sanitizedConfig, rawKeywords) {
    const keywords = String(rawKeywords || '')
        .split(/[,，;；\n]+/)
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
    if (!keywords.length || !sanitizedConfig || typeof sanitizedConfig !== 'object') {
        return sanitizedConfig;
    }

    const matchesKw = (text) => {
        const lower = String(text || '').toLowerCase();
        return Boolean(lower) && keywords.some((kw) => lower.includes(kw));
    };

    const keptCharNames = new Set();
    const linkedOutfits = new Set();

    if (sanitizedConfig.characterPresets && typeof sanitizedConfig.characterPresets === 'object') {
        const nextChars = {};
        for (const [charKey, preset] of Object.entries(sanitizedConfig.characterPresets)) {
            if (matchesKw(charKey) || matchesKw(preset?.nameCN) || matchesKw(preset?.nameEN)) {
                nextChars[charKey] = preset;
                keptCharNames.add(charKey);
                if (Array.isArray(preset?.outfits)) {
                    preset.outfits.forEach((o) => {
                        if (typeof o === 'string' && o.trim()) linkedOutfits.add(o.trim());
                    });
                }
            }
        }
        sanitizedConfig.characterPresets = nextChars;
    }

    if (sanitizedConfig.outfitPresets && typeof sanitizedConfig.outfitPresets === 'object') {
        const nextOutfits = {};
        for (const [outfitKey, preset] of Object.entries(sanitizedConfig.outfitPresets)) {
            if (
                linkedOutfits.has(outfitKey) ||
                matchesKw(outfitKey) ||
                matchesKw(preset?.nameCN) ||
                matchesKw(preset?.owner)
            ) {
                nextOutfits[outfitKey] = preset;
            }
        }
        sanitizedConfig.outfitPresets = nextOutfits;
    }

    return sanitizedConfig;
}

/**
 * 将大型预览图字典自动切分为 <= maxShardBytes 的多个 JSON 分片，兼顾 jsDelivr 20MB 限制与下载稳定性
 */
export function shardConfigImagesMap(configImages, maxShardBytes = DEFAULT_SHARD_MAX_BYTES) {
    const entries = Object.entries(configImages || {}).filter(
        ([k, v]) => k && typeof v === 'string' && v.length > 0,
    );
    if (!entries.length) return [];

    const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    const byteLen = (s) => (encoder ? encoder.encode(s).byteLength : Buffer.byteLength(s, 'utf8'));

    const shards = [];
    let currentShard = {};
    let currentBytes = 2; // "{}"

    for (const [imgId, dataUrl] of entries) {
        const entryCost = byteLen(JSON.stringify(imgId)) + byteLen(JSON.stringify(dataUrl)) + 4;
        if (Object.keys(currentShard).length > 0 && currentBytes + entryCost > maxShardBytes) {
            shards.push(currentShard);
            currentShard = {};
            currentBytes = 2;
        }
        currentShard[imgId] = dataUrl;
        currentBytes += entryCost;
    }
    if (Object.keys(currentShard).length > 0) {
        shards.push(currentShard);
    }
    return shards;
}

export function buildWorkshopFetchCandidates(
    repoSlug,
    branch,
    filePath,
    routeMode = 'auto',
    { bustCache = false } = {},
) {
    const cleanPath = String(filePath || '').replace(/^\/+/, '');
    const tsQuery = bustCache ? `${cleanPath.includes('?') ? '&' : '?'}_t=${Date.now()}` : '';
    const rawUrl = `https://raw.githubusercontent.com/${repoSlug}/${branch}/${cleanPath}${tsQuery}`;
    const apiContentsUrl = `https://api.github.com/repos/${repoSlug}/contents/${cleanPath}?ref=${encodeURIComponent(branch)}${bustCache ? `&_t=${Date.now()}` : ''}`;
    const ghfastUrl = `https://ghfast.top/https://raw.githubusercontent.com/${repoSlug}/${branch}/${cleanPath}${tsQuery}`;
    const ghproxyUrl = `https://gh-proxy.com/https://raw.githubusercontent.com/${repoSlug}/${branch}/${cleanPath}${tsQuery}`;
    const cfJsdelivrUrl = `https://testingcf.jsdelivr.net/gh/${repoSlug}@${branch}/${cleanPath}`;
    const fastlyJsdelivrUrl = `https://fastly.jsdelivr.net/gh/${repoSlug}@${branch}/${cleanPath}`;
    const cdnJsdelivrUrl = `https://cdn.jsdelivr.net/gh/${repoSlug}@${branch}/${cleanPath}`;

    if (routeMode === 'mirror') {
        return [
            { url: ghfastUrl, kind: 'raw' },
            { url: ghproxyUrl, kind: 'raw' },
            { url: cfJsdelivrUrl, kind: 'raw' },
            { url: rawUrl, kind: 'raw' },
        ];
    }
    if (routeMode === 'jsdelivr') {
        return bustCache
            ? [
                  { url: apiContentsUrl, kind: 'gh_api_raw' },
                  { url: cfJsdelivrUrl, kind: 'raw' },
                  { url: fastlyJsdelivrUrl, kind: 'raw' },
                  { url: cdnJsdelivrUrl, kind: 'raw' },
              ]
            : [
                  { url: cfJsdelivrUrl, kind: 'raw' },
                  { url: fastlyJsdelivrUrl, kind: 'raw' },
                  { url: cdnJsdelivrUrl, kind: 'raw' },
                  { url: ghfastUrl, kind: 'raw' },
              ];
    }
    if (routeMode === 'github') {
        return bustCache
            ? [
                  { url: apiContentsUrl, kind: 'gh_api_raw' },
                  { url: rawUrl, kind: 'raw' },
              ]
            : [
                  { url: rawUrl, kind: 'raw' },
                  { url: apiContentsUrl, kind: 'gh_api_raw' },
              ];
    }

    // auto 模式：
    // - 目录 index.json 优先走无缓存的 GitHub API / Raw / 镜像，保证作者发包后 1 秒可见；
    // - 带版本时间戳路径的分片文件天然无旧缓存污染，优先走国内直连的 jsDelivr CDN 与镜像！
    if (bustCache) {
        return [
            { url: apiContentsUrl, kind: 'gh_api_raw' },
            { url: rawUrl, kind: 'raw' },
            { url: ghfastUrl, kind: 'raw' },
            { url: ghproxyUrl, kind: 'raw' },
            { url: cfJsdelivrUrl, kind: 'raw' },
            { url: fastlyJsdelivrUrl, kind: 'raw' },
        ];
    }
    return [
        { url: cfJsdelivrUrl, kind: 'raw' },
        { url: fastlyJsdelivrUrl, kind: 'raw' },
        { url: ghfastUrl, kind: 'raw' },
        { url: rawUrl, kind: 'raw' },
        { url: ghproxyUrl, kind: 'raw' },
    ];
}

async function fetchJsonWithWorkshopFallback(candidates, { timeoutMs = 12000, allow404Empty = false } = {}) {
    let lastError = null;
    let saw404 = 0;
    for (const cand of candidates) {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
        try {
            const headers =
                cand.kind === 'gh_api_raw'
                    ? {
                          Accept: 'application/vnd.github.raw+json',
                          'X-GitHub-Api-Version': '2022-11-28',
                      }
                    : { Accept: 'application/json' };
            const resp = await fetch(cand.url, {
                method: 'GET',
                headers,
                cache: 'no-store',
                signal: ctrl ? ctrl.signal : undefined,
            });
            if (timer) clearTimeout(timer);

            if (resp.status === 404) {
                saw404++;
                // 如果 GitHub 官方 API 或 Raw 明确返回 404，说明分支/目录尚未初始化，立即返回空工坊而不必轮询镜像
                if (allow404Empty && (cand.kind === 'gh_api_raw' || cand.url.startsWith('https://raw.githubusercontent.com/') || saw404 >= 2)) {
                    return { notFound: true, data: null };
                }
                lastError = new Error('未找到远程文件 (HTTP 404)');
                continue;
            }
            if (!resp.ok) {
                lastError = new Error(`HTTP ${resp.status}`);
                continue;
            }
            const text = await resp.text();
            const parsed = JSON.parse(text);
            return { notFound: false, data: parsed, sourceUrl: cand.url };
        } catch (err) {
            if (timer) clearTimeout(timer);
            lastError = err;
        }
    }
    if (allow404Empty && saw404 > 0) {
        return { notFound: true, data: null };
    }
    throw lastError || new Error('所有下载线路均连接失败，请切换线路或检查网络');
}

export async function fetchWorkshopCatalog({
    repoSpecInput = DEFAULT_WORKSHOP_REPO,
    routeMode = 'auto',
} = {}) {
    const spec = parseWorkshopRepoSpec(repoSpecInput);
    if (spec.kind === 'direct_url') {
        const sep = spec.directIndexUrl.includes('?') ? '&' : '?';
        const { notFound, data } = await fetchJsonWithWorkshopFallback(
            [{ url: `${spec.directIndexUrl}${sep}_t=${Date.now()}`, kind: 'raw' }],
            { timeoutMs: 12000, allow404Empty: true },
        );
        if (notFound || !data) {
            return { spec, packs: [], updatedAt: '', notInitializedYet: true };
        }
        return {
            spec,
            packs: Array.isArray(data.packs) ? data.packs : [],
            updatedAt: data.updatedAt || '',
            notInitializedYet: false,
        };
    }

    const candidates = buildWorkshopFetchCandidates(spec.repoSlug, spec.branch, 'index.json', routeMode, {
        bustCache: true,
    });
    const { notFound, data } = await fetchJsonWithWorkshopFallback(candidates, {
        timeoutMs: 10000,
        allow404Empty: true,
    });
    if (notFound || !data) {
        return {
            spec,
            packs: [],
            updatedAt: '',
            notInitializedYet: true,
        };
    }
    return {
        spec,
        packs: Array.isArray(data.packs) ? data.packs : [],
        updatedAt: data.updatedAt || '',
        notInitializedYet: false,
    };
}

export async function downloadWorkshopPackFull({
    packEntry,
    repoSpecInput = DEFAULT_WORKSHOP_REPO,
    routeMode = 'auto',
    onProgress = null,
} = {}) {
    if (!packEntry || !packEntry.metaPath) {
        throw new Error('该工坊配置包缺少元数据路径');
    }
    const spec = parseWorkshopRepoSpec(repoSpecInput);
    const shardPaths = Array.isArray(packEntry.imageShardPaths) ? packEntry.imageShardPaths : [];
    const totalSteps = 1 + shardPaths.length;

    const resolveCandidates = (relOrAbsPath) => {
        if (/^https?:\/\//i.test(relOrAbsPath)) {
            return [{ url: relOrAbsPath, kind: 'raw' }];
        }
        if (spec.kind === 'direct_url') {
            const baseDir = spec.directIndexUrl.replace(/\/[^/]*$/, '');
            return [{ url: `${baseDir}/${relOrAbsPath.replace(/^\/+/, '')}`, kind: 'raw' }];
        }
        return buildWorkshopFetchCandidates(spec.repoSlug, spec.branch, relOrAbsPath, routeMode, {
            bustCache: false,
        });
    };

    onProgress?.({ phase: 'meta', step: 0, totalSteps, label: `正在下载配置包主体 (1 / ${totalSteps})...` });
    const metaRes = await fetchJsonWithWorkshopFallback(resolveCandidates(packEntry.metaPath), {
        timeoutMs: 20000,
    });
    const metaJson = metaRes.data;
    if (!metaJson || typeof metaJson !== 'object' || !metaJson.chatu8Settings) {
        throw new Error('下载到的配置包主体格式无效');
    }

    const mergedImages =
        metaJson.configImages && typeof metaJson.configImages === 'object'
            ? { ...metaJson.configImages }
            : {};

    for (let i = 0; i < shardPaths.length; i++) {
        onProgress?.({
            phase: 'shard',
            step: i + 1,
            totalSteps,
            label: `正在下载立绘分片 (${i + 1} / ${shardPaths.length})...`,
        });
        const shardRes = await fetchJsonWithWorkshopFallback(resolveCandidates(shardPaths[i]), {
            timeoutMs: 30000,
        });
        const shardObj = shardRes.data?.images || shardRes.data;
        if (shardObj && typeof shardObj === 'object') {
            Object.assign(mergedImages, shardObj);
        }
    }

    return {
        format: SHARE_BUNDLE_MAGIC,
        exportedAt: packEntry.updatedAt || metaJson.exportedAt || new Date().toISOString(),
        note: packEntry.description || metaJson.note || '',
        securityAudit: { containsApiKeys: false },
        chatu8Settings: metaJson.chatu8Settings,
        configImages: mergedImages,
        paragraphDrawSettings: metaJson.paragraphDrawSettings || null,
    };
}

async function githubApiRequest(path, token, { method = 'GET', body = null, allow404 = false } = {}) {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) {
        throw new Error('请先填写 GitHub Personal Access Token');
    }
    const url = path.startsWith('https://') ? path : `https://api.github.com${path}`;
    const headers = {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${cleanToken}`,
        'X-GitHub-Api-Version': '2022-11-28',
    };
    if (body !== null) {
        headers['Content-Type'] = 'application/json';
    }
    const resp = await fetch(url, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
    });
    if (allow404 && resp.status === 404) {
        return { status: 404, data: null };
    }
    let json = null;
    try {
        json = await resp.json();
    } catch {
        json = null;
    }
    if (!resp.ok) {
        const msg = json?.message || `HTTP ${resp.status}`;
        throw new Error(`GitHub API 请求失败 (${resp.status}): ${msg}`);
    }
    return { status: resp.status, data: json };
}

export async function verifyGithubWorkshopToken({ repoSlug = DEFAULT_WORKSHOP_REPO, token = '' } = {}) {
    const cleanSlug = parseWorkshopRepoSpec(repoSlug).repoSlug || DEFAULT_WORKSHOP_REPO;
    const { data } = await githubApiRequest(`/repos/${cleanSlug}`, token);
    if (data?.permissions && data.permissions.push === false) {
        throw new Error(`该 Token 对仓库 ${cleanSlug} 没有写入权限，请确认已开启 Contents: Read and write`);
    }
    return {
        fullName: data?.full_name || cleanSlug,
        private: Boolean(data?.private),
        canPush: data?.permissions ? Boolean(data.permissions.push) : true,
    };
}

/**
 * 作者在插件内一键将当前配置发布/更新到仓库独立孤儿分支 workshop-data（绝不污染 main 分支，零历史冗余）
 */
export async function publishPackToGithubWorkshop({
    repoSlug = DEFAULT_WORKSHOP_REPO,
    branch = DEFAULT_WORKSHOP_BRANCH,
    token = '',
    packMetaInput,
    sanitizedChatu8,
    configImages = {},
    paragraphDrawSettings = null,
    onProgress = null,
} = {}) {
    const cleanSlug = parseWorkshopRepoSpec(repoSlug).repoSlug || DEFAULT_WORKSHOP_REPO;
    const packId = slugifyWorkshopPackId(packMetaInput?.id || packMetaInput?.title || 'pack');
    const title = String(packMetaInput?.title || '').trim();
    if (!title) {
        throw new Error('请填写配置包标题');
    }
    const version = String(packMetaInput?.version || '1.0.0').trim() || '1.0.0';
    const author = String(packMetaInput?.author || '').trim() || cleanSlug.split('/')[0];
    const description = String(packMetaInput?.description || '').trim();
    const tags = Array.isArray(packMetaInput?.tags)
        ? packMetaInput.tags.map((t) => String(t || '').trim()).filter(Boolean)
        : String(packMetaInput?.tags || '')
              .split(/[,，;；]+/)
              .map((t) => t.trim())
              .filter(Boolean);
    const coverDataUrl = String(packMetaInput?.coverDataUrl || '').trim();

    onProgress?.('正在读取远程工坊分支状态...');
    const refRes = await githubApiRequest(`/repos/${cleanSlug}/git/ref/heads/${branch}`, token, {
        allow404: true,
    });
    const branchExists = refRes.status !== 404 && Boolean(refRes.data?.object?.sha);

    let existingTreeEntries = [];
    let existingPacks = [];

    if (branchExists) {
        const commitSha = refRes.data.object.sha;
        const treeRes = await githubApiRequest(
            `/repos/${cleanSlug}/git/trees/${commitSha}?recursive=1`,
            token,
        );
        existingTreeEntries = (treeRes.data?.tree || []).filter((item) => item.type === 'blob');

        const indexEntry = existingTreeEntries.find((item) => item.path === 'index.json');
        if (indexEntry?.sha) {
            const blobRes = await githubApiRequest(
                `/repos/${cleanSlug}/git/blobs/${indexEntry.sha}`,
                token,
            );
            if (blobRes.data?.content) {
                try {
                    const parsedIdx = JSON.parse(base64ToUtf8String(blobRes.data.content));
                    if (Array.isArray(parsedIdx?.packs)) {
                        existingPacks = parsedIdx.packs;
                    }
                } catch {
                    existingPacks = [];
                }
            }
        }
    }

    const nowTs = Date.now();
    const nowIso = new Date(nowTs).toISOString();
    const versionDir = `packs/${packId}/v_${nowTs}`;

    const shards = shardConfigImagesMap(configImages);
    const metaPayload = {
        format: WORKSHOP_PACK_META_MAGIC,
        id: packId,
        title,
        version,
        author,
        description,
        tags,
        exportedAt: nowIso,
        securityAudit: { containsApiKeys: false },
        chatu8Settings: sanitizedChatu8,
        paragraphDrawSettings,
    };

    const metaJsonText = JSON.stringify(metaPayload);
    const shardTexts = shards.map((sh, idx) => ({
        path: `${versionDir}/images_${String(idx + 1).padStart(3, '0')}.json`,
        text: JSON.stringify({ shardIndex: idx + 1, totalShards: shards.length, images: sh }),
    }));

    const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    const calcBytes = (s) => (encoder ? encoder.encode(s).byteLength : Buffer.byteLength(s, 'utf8'));
    const totalPackBytes =
        calcBytes(metaJsonText) + shardTexts.reduce((acc, item) => acc + calcBytes(item.text), 0);

    const createBlobSha = async (utf8Text) => {
        const res = await githubApiRequest(`/repos/${cleanSlug}/git/blobs`, token, {
            method: 'POST',
            body: {
                content: utf8StringToBase64(utf8Text),
                encoding: 'base64',
            },
        });
        return res.data.sha;
    };

    const totalBlobsToUpload = 1 + shardTexts.length;
    onProgress?.(`正在上传配置主体 (1 / ${totalBlobsToUpload})...`);
    const metaPath = `${versionDir}/meta.json`;
    const metaSha = await createBlobSha(metaJsonText);

    const uploadedShardEntries = [];
    for (let i = 0; i < shardTexts.length; i++) {
        onProgress?.(`正在上传立绘数据分片 (${i + 2} / ${totalBlobsToUpload})...`);
        const sha = await createBlobSha(shardTexts[i].text);
        uploadedShardEntries.push({
            path: shardTexts[i].path,
            mode: '100644',
            type: 'blob',
            sha,
        });
    }

    const stats = {
        characterCount: Object.keys(sanitizedChatu8?.characterPresets || {}).length,
        outfitCount: Object.keys(sanitizedChatu8?.outfitPresets || {}).length,
        styleCount: Object.keys(sanitizedChatu8?.yushe || {}).length,
        imageCount: Object.keys(configImages || {}).length,
        shardCount: shardTexts.length,
        totalBytes: totalPackBytes,
    };

    const existingIdx = existingPacks.findIndex((p) => p.id === packId);
    const prevCreatedAt = existingIdx >= 0 ? existingPacks[existingIdx].createdAt || nowIso : nowIso;
    const newCatalogEntry = {
        id: packId,
        title,
        version,
        author,
        description,
        tags,
        coverDataUrl: coverDataUrl || (existingIdx >= 0 ? existingPacks[existingIdx].coverDataUrl || '' : ''),
        createdAt: prevCreatedAt,
        updatedAt: nowIso,
        stats,
        metaPath,
        imageShardPaths: shardTexts.map((s) => s.path),
    };

    const nextPacks =
        existingIdx >= 0
            ? existingPacks.map((p, idx) => (idx === existingIdx ? newCatalogEntry : p))
            : [newCatalogEntry, ...existingPacks];

    const nextIndexJsonText = JSON.stringify(
        {
            format: WORKSHOP_INDEX_MAGIC,
            repo: cleanSlug,
            branch,
            updatedAt: nowIso,
            packs: nextPacks,
        },
        null,
        2,
    );

    onProgress?.('正在生成工坊索引目录...');
    const indexSha = await createBlobSha(nextIndexJsonText);

    const readmeNote = `# 🎨 智绘姬·NAI 极简前端 — 云端配置工坊数据分支\n\n本分支 (\`${branch}\`) 为独立孤儿数据分支，仅存放脱敏后的配置工坊包与目录 \`index.json\`，与 \`main\` 插件代码分支完全物理隔离，不会增加插件本体安装与更新体积。\n`;
    const existingReadme = existingTreeEntries.find((item) => item.path === 'README.md');
    const readmeSha = existingReadme?.sha || (await createBlobSha(readmeNote));

    // 保留其他未改动配置包的现有 Blob SHA（0 流量复用），自动剔除当前包旧版本的废弃分片
    const preservedOtherBlobs = existingTreeEntries
        .filter(
            (item) =>
                item.path !== 'index.json' &&
                item.path !== 'README.md' &&
                !item.path.startsWith(`packs/${packId}/`),
        )
        .map((item) => ({
            path: item.path,
            mode: item.mode || '100644',
            type: 'blob',
            sha: item.sha,
        }));

    const fullTree = [
        { path: 'README.md', mode: '100644', type: 'blob', sha: readmeSha },
        { path: 'index.json', mode: '100644', type: 'blob', sha: indexSha },
        ...preservedOtherBlobs,
        { path: metaPath, mode: '100644', type: 'blob', sha: metaSha },
        ...uploadedShardEntries,
    ];

    onProgress?.('正在原子提交工坊分支...');
    const newTreeRes = await githubApiRequest(`/repos/${cleanSlug}/git/trees`, token, {
        method: 'POST',
        body: { tree: fullTree },
    });

    // parents: [] 保持单层扁平孤儿提交，永久杜绝历史旧分片堆积膨胀仓库体积
    const commitRes = await githubApiRequest(`/repos/${cleanSlug}/git/commits`, token, {
        method: 'POST',
        body: {
            message: `Workshop publish: ${title} (${packId} v${version})`,
            tree: newTreeRes.data.sha,
            parents: [],
        },
    });

    const newCommitSha = commitRes.data.sha;
    if (branchExists) {
        await githubApiRequest(`/repos/${cleanSlug}/git/refs/heads/${branch}`, token, {
            method: 'PATCH',
            body: { sha: newCommitSha, force: true },
        });
    } else {
        await githubApiRequest(`/repos/${cleanSlug}/git/refs`, token, {
            method: 'POST',
            body: { ref: `refs/heads/${branch}`, sha: newCommitSha },
        });
    }

    return {
        packEntry: newCatalogEntry,
        commitSha: newCommitSha,
        packs: nextPacks,
    };
}

export async function deletePackFromGithubWorkshop({
    repoSlug = DEFAULT_WORKSHOP_REPO,
    branch = DEFAULT_WORKSHOP_BRANCH,
    token = '',
    packId = '',
} = {}) {
    const cleanSlug = parseWorkshopRepoSpec(repoSlug).repoSlug || DEFAULT_WORKSHOP_REPO;
    if (!packId) throw new Error('缺少要下架的配置包 ID');

    const refRes = await githubApiRequest(`/repos/${cleanSlug}/git/ref/heads/${branch}`, token);
    const commitSha = refRes.data.object.sha;
    const treeRes = await githubApiRequest(`/repos/${cleanSlug}/git/trees/${commitSha}?recursive=1`, token);
    const existingTreeEntries = (treeRes.data?.tree || []).filter((item) => item.type === 'blob');

    const indexEntry = existingTreeEntries.find((item) => item.path === 'index.json');
    let existingPacks = [];
    if (indexEntry?.sha) {
        const blobRes = await githubApiRequest(`/repos/${cleanSlug}/git/blobs/${indexEntry.sha}`, token);
        if (blobRes.data?.content) {
            const parsedIdx = JSON.parse(base64ToUtf8String(blobRes.data.content));
            existingPacks = Array.isArray(parsedIdx?.packs) ? parsedIdx.packs : [];
        }
    }

    const nextPacks = existingPacks.filter((p) => p.id !== packId);
    const nowIso = new Date().toISOString();
    const nextIndexJsonText = JSON.stringify(
        {
            format: WORKSHOP_INDEX_MAGIC,
            repo: cleanSlug,
            branch,
            updatedAt: nowIso,
            packs: nextPacks,
        },
        null,
        2,
    );

    const idxBlobRes = await githubApiRequest(`/repos/${cleanSlug}/git/blobs`, token, {
        method: 'POST',
        body: {
            content: utf8StringToBase64(nextIndexJsonText),
            encoding: 'base64',
        },
    });

    const keptBlobs = existingTreeEntries
        .filter((item) => item.path !== 'index.json' && !item.path.startsWith(`packs/${packId}/`))
        .map((item) => ({
            path: item.path,
            mode: item.mode || '100644',
            type: 'blob',
            sha: item.sha,
        }));

    const newTreeRes = await githubApiRequest(`/repos/${cleanSlug}/git/trees`, token, {
        method: 'POST',
        body: {
            tree: [
                { path: 'index.json', mode: '100644', type: 'blob', sha: idxBlobRes.data.sha },
                ...keptBlobs,
            ],
        },
    });

    const commitRes = await githubApiRequest(`/repos/${cleanSlug}/git/commits`, token, {
        method: 'POST',
        body: {
            message: `Workshop remove pack: ${packId}`,
            tree: newTreeRes.data.sha,
            parents: [],
        },
    });

    await githubApiRequest(`/repos/${cleanSlug}/git/refs/heads/${branch}`, token, {
        method: 'PATCH',
        body: { sha: commitRes.data.sha, force: true },
    });

    return { packs: nextPacks, commitSha: commitRes.data.sha };
}

export function openChatu8LiteHub({
    initialTab = 'quickstart',
    triggerFileImport = false,
    pluginVersion = '1.4.0',
    getChatu8Settings,
    getParaSettings,
    saveAllSettings,
    syncParaSettingsUI,
    applyNavFilterClass,
    syncFloatingBall,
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

    const workshopState = {
        loadedOnce: false,
        loading: false,
        errorMsg: '',
        notInitializedYet: false,
        packs: [],
        updatedAt: '',
        searchQuery: '',
        activeTag: 'all',
        publisherOpen: false,
        editingPackId: '',
        customCoverDataUrl: '',
        confirmingDownloadId: '',
    };
    let charLiveSyncTimer = null;
    let naiLiveSyncTimer = null;

    // 跨页图片缓存批量管理持久状态（翻页绝不丢失已选勾选项）
    const cacheViewState = {
        allItems: [],
        loadedOnce: false,
        selectedUuids: new Set(),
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

    modal.innerHTML = `
        <div class="st-chatu8-para-modal-header st-chatu8-lite-header">
            <div class="st-chatu8-para-modal-title">
                <span>🎨 智绘姬·NAI 极简前端</span>
                <span class="st-chatu8-para-modal-subtitle">仅保留 NovelAI 绘图 · 角色 · LLM · 正则核心设置</span>
            </div>
            <div class="st-chatu8-para-modal-header-actions">
                <button type="button" class="st-chatu8-para-mini-btn" data-role="lite-refresh" title="重新从智绘姬读取最新状态">
                    <i class="fa-solid fa-arrows-rotate"></i>
                    <span>同步</span>
                </button>
                <button type="button" class="st-chatu8-para-close-btn" data-role="lite-close" title="关闭">&times;</button>
            </div>
        </div>

        <div class="st-chatu8-lite-tabs" role="tablist">
            <button type="button" class="st-chatu8-lite-tab active" data-tab="quickstart">🚀 快速上手 &amp; 配置包</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="workshop">🏪 配置工坊</button>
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

    const onKeyDown = (e) => {
        if (e.key === 'Escape') {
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
        renderActiveTab();
        toastr.info('已同步智绘姬最新配置状态', '智绘姬·NAI 极简前端');
    });
    modal.querySelector('[data-role="open-native-chatu8"]')?.addEventListener('click', () => {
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
        let scriptOn = true;
        let modeVal = '';
        let modelVal = '';
        await withChatu8BackendTab('main', () => {
            scriptOn = Boolean(readInput('scriptEnabled', true));
            modeVal = String(readInput('mode', ''));
        });
        await withChatu8BackendTab('novelai', () => {
            modelVal = String(readInput('novelaimode', ''));
        });
        if (!scriptOn) {
            statusEl.textContent = '⚪ 智绘姬总开关已关闭（可在「正则与触发」页顶部开启）';
        } else {
            const isNai = modeVal === 'novelai';
            statusEl.textContent = isNai
                ? `🟢 当前渠道：NovelAI${modelVal ? ` · ${modelVal}` : ''}`
                : `🟠 当前渠道为「${modeVal || '未知'}」（可在下方一键切回 NovelAI）`;
        }
        // 若当前停留在角色页或 NAI 页，确保后台停留在对应子页签以维持实时监听
        if (currentTab === 'character') {
            await withChatu8BackendTab('character', () => {});
        } else if (currentTab === 'nai') {
            await withChatu8BackendTab('novelai', () => {});
        }
    }

    // ------------------------------------------------------------------------
    // Tab 1: 🚀 快速上手 & 脱敏配置包
    // ------------------------------------------------------------------------
    async function renderQuickstartTab() {
        let scriptEnabled = true;
        let modeVal = 'novelai';
        let naiKey = '';
        let naiModel = '';
        let naiPreset = '';
        let llmProfile = { value: '', options: [] };
        let llmUrl = '';
        let llmKey = '';
        let llmModel = '';

        if (isBackendDomMounted()) {
            await withChatu8BackendTab('main', () => {
                scriptEnabled = Boolean(readInput('scriptEnabled', true));
                modeVal = String(readInput('mode', 'novelai'));
            });
            await withChatu8BackendTab('novelai', () => {
                const mem = getChatu8Settings() || {};
                naiKey = String(readInput('novelaiApi', '') || mem.novelaiApi || '');
                naiModel = String(readInput('novelaimode', '') || mem.novelaimode || '');
                naiPreset = String(readInput('yusheid_novelai', '') || mem.yusheid_novelai || '');
            });
            await withChatu8BackendTab('llm', () => {
                llmProfile = readSelect('ch-llm_profile_select');
                llmUrl = String(readInput('ch-llm_api_url', ''));
                llmKey = String(readInput('ch-llm_api_key', ''));
                llmModel = String(readInput('ch-llm_model_input', ''));
                const backendModelSel = readSelect('ch-llm_model_select');
                const backendModels = (backendModelSel?.options || [])
                    .map((o) => String(o.value || '').trim())
                    .filter(Boolean);
                if (backendModels.length > 0) {
                    quickstartPulledModels = Array.from(new Set([...backendModels, ...quickstartPulledModels]));
                }
            });
        }

        const hasNaiKey = naiKey.trim().length >= 8;
        const hasLlmKey = llmKey.trim().length >= 6;
        const paraSettings = getParaSettings();

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-card highlight-card">
                <div class="st-chatu8-lite-card-head">
                    <div>
                        <div class="st-chatu8-lite-card-title">📥 一键导入配置包</div>
                        <div class="st-chatu8-lite-card-desc">导入 <code>.json</code> 配置文件（画风串、角色预览图与服装、LLM 预设与正则一步到位，自动保留本地已填密钥不被清空）</div>
                    </div>
                    <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;justify-content:flex-end;">
                        <button type="button" class="st-chatu8-para-btn cancel" data-action="jump-to-workshop" style="padding:7px 12px;font-size:12.5px;">
                            <i class="fa-solid fa-store"></i>
                            <span>🏪 在线配置工坊</span>
                        </button>
                        <button type="button" class="st-chatu8-para-btn primary" data-action="pick-import-file">
                            <i class="fa-solid fa-file-import"></i>
                            <span>本地文件导入</span>
                        </button>
                    </div>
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
                        <div class="st-chatu8-lite-card-desc">用于配置备份或分享：四层递归扫描自动剥离 NAI Token、LLM API Key、Bearer Header 与 Vertex 凭据</div>
                    </div>
                </div>

                <div class="st-chatu8-para-options-grid" style="padding:8px 0;">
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
                        <span>同时清空自定义反代/LLM 接口网址（私人自建反代建议勾选；公共接口可不勾选以保留接口地址）</span>
                    </label>
                </div>

                <div class="st-chatu8-lite-field" style="margin-bottom:6px;">
                    <label>预览立绘导出策略（每个角色/服装仅导出当前选中的那 1 张封面图，默认轻量缩略压缩）</label>
                    <select class="st-chatu8-lite-select" data-exp-opt="previewImageMode">
                        <option value="compressed" selected>🪶 轻量缩略预览图（默认推荐 · 体积缩小约 95%，够清晰看立绘样子）</option>
                        <option value="original">🖼️ 无损高清原图（保留原分辨率，角色多时配置包体积较大）</option>
                        <option value="none">🚫 不导出任何预览图（仅导出纯文本设定，体积最小）</option>
                    </select>
                </div>

                <div class="st-chatu8-lite-secret-row" style="margin-top:6px;">
                    <input type="text" class="st-chatu8-lite-input" data-field="exp-note" placeholder="可选：添加配置备注说明（例如：国漫风 NAI4.5 预设 + 角色立绘与服装）" />
                    <button type="button" class="st-chatu8-para-btn cancel" data-action="do-export-share">
                        <i class="fa-solid fa-box-archive"></i>
                        <span>导出脱敏配置包 (.json)</span>
                    </button>
                </div>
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

        bodyEl.querySelector('[data-action="jump-to-workshop"]')?.addEventListener('click', () => {
            currentTab = 'workshop';
            onTabChange?.(currentTab);
            modal.querySelectorAll('.st-chatu8-lite-tab').forEach((b) => {
                b.classList.toggle('active', b.dataset.tab === 'workshop');
            });
            renderActiveTab();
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

                btn.textContent = '正在保存配置到酒馆...';
                await Promise.race([
                    saveAllSettings(true),
                    delay(10000).then(() => {
                        saveAllSettings(false);
                    }),
                ]);

                pendingImportBundle = null;
                btn.textContent = '✅ 导入完成，正在刷新...';
                const restoredTip = restoredImgCount > 0 ? `（已还原 ${restoredImgCount} 张预览图）` : '';
                toastr.success(`配置导入成功${restoredTip}！即将自动刷新酒馆以完整加载新角色与预设...`, '🎉 导入完成');
                setTimeout(() => {
                    location.reload();
                }, 900);
            } catch (err) {
                console.error('[st-chatu8-lite] 应用导入配置失败:', err);
                toastr.error(`导入过程中出错：${err?.message || String(err)}`, '导入失败');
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
            if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
                toastr.error('该 JSON 文件不是有效的智绘姬配置包。', '文件格式不支持');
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
        }
    });

    // ------------------------------------------------------------------------
    // Tab 2: 🎨 NAI 绘图核心调参
    // ------------------------------------------------------------------------
    async function renderNaiTab() {
        if (!isBackendDomMounted()) {
            bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

        let currentMode = 'novelai';
        await withChatu8BackendTab('main', () => {
            currentMode = String(readInput('mode', 'novelai'));
        });

        const snap = await withChatu8BackendTab('novelai', () => ({
            apiKey: readInput('novelaiApi', ''),
            site: readSelect('novelaisite'),
            otherSite: readInput('novelaiOtherSite', ''),
            profile: readSelect('novelai_profile_id'),
            stylePreset: readSelect('yusheid_novelai'),
            autoLoadPresetParams: readInput('presetParamsAutoLoad_novelai', false),
            model: readSelect('novelaimode'),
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

        if (!snap) {
            bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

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

        const isV5 = String(snap.model.value || '').includes('5');
        const isV3 = String(snap.model.value || '').includes('3');

        bodyEl.innerHTML = `
            ${currentMode !== 'novelai' ? `
                <div class="st-chatu8-lite-banner-warn">
                    <span>⚠️ 当前智绘姬生图渠道处于「<b>${escapeHtml(currentMode)}</b>」，尚未切换到 NovelAI！</span>
                    <button type="button" class="st-chatu8-para-btn primary" data-action="switch-to-nai-now">一键切换为 NovelAI</button>
                </div>
            ` : ''}

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-title">🔑 NovelAI 连接与配置档案</div>
                <div class="st-chatu8-lite-grid-2" style="margin-top:8px;">
                    <div class="st-chatu8-lite-field full-span">
                        <div class="st-chatu8-lite-row-between" style="margin-bottom:2px;">
                            <label>NovelAI API 密钥（<code>pst-...</code>）</label>
                            <button type="button" class="st-chatu8-lite-quota-btn" data-action="check-nai-quota" title="查询 Anlas 点数余额与 V5 额度">
                                <i class="fa-solid fa-arrows-rotate"></i>
                                <span>查询额度</span>
                            </button>
                        </div>
                        <div class="st-chatu8-lite-secret-row">
                            <input type="password" class="st-chatu8-lite-input" data-nai-bind="novelaiApi" value="${escapeHtml(snap.apiKey)}" placeholder="pst-..." autocomplete="off" />
                            <button type="button" class="st-chatu8-para-mini-btn" data-action="toggle-pwd-bind" data-target="novelaiApi">显示</button>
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
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>连接站点</label>
                        <select class="st-chatu8-lite-select" data-nai-bind="novelaisite">
                            ${renderOptionsHtml(snap.site, '官方站点')}
                        </select>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>自定义反代地址（仅切到其他站点时生效）</label>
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

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-title">🖼️ 模型、分辨率与采样参数</div>
                <div class="st-chatu8-lite-grid-2" style="margin-top:8px;">
                    <div class="st-chatu8-lite-field full-span">
                        <label>生成模型（Model）</label>
                        <select class="st-chatu8-lite-select" data-nai-bind="novelaimode" data-rerender-on-change="1">
                            ${renderOptionsHtml(snap.model, 'nai-diffusion-4-5-full')}
                        </select>
                    </div>

                    <div class="st-chatu8-lite-field full-span">
                        <label>常用免点数标准尺寸快捷选择（宽 × 高）</label>
                        <div class="st-chatu8-lite-size-chips">
                            <button type="button" class="st-chatu8-para-mini-btn ${snap.width == 832 && snap.height == 1216 ? 'chip-active' : ''}" data-size-preset="832x1216">📱 竖图 832×1216</button>
                            <button type="button" class="st-chatu8-para-mini-btn ${snap.width == 1216 && snap.height == 832 ? 'chip-active' : ''}" data-size-preset="1216x832">🖥️ 横图 1216×832</button>
                            <button type="button" class="st-chatu8-para-mini-btn ${snap.width == 1024 && snap.height == 1024 ? 'chip-active' : ''}" data-size-preset="1024x1024">⬜ 方图 1024×1024</button>
                            <input type="number" class="st-chatu8-lite-input size-num" data-nai-bind="novelai_width" value="${escapeHtml(snap.width)}" step="64" min="256" max="2048" title="宽度" />
                            <span>×</span>
                            <input type="number" class="st-chatu8-lite-input size-num" data-nai-bind="novelai_height" value="${escapeHtml(snap.height)}" step="64" min="256" max="2048" title="高度" />
                        </div>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>步数（Steps，推荐 23~28）</label>
                        <input type="number" class="st-chatu8-lite-input" data-nai-bind="novelai_steps" value="${escapeHtml(snap.steps)}" min="1" max="50" />
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>引导系数（CFG Scale） / Rescale</label>
                        <div class="st-chatu8-lite-secret-row">
                            <input type="number" class="st-chatu8-lite-input" data-nai-bind="nai3Scale" value="${escapeHtml(snap.scale)}" step="0.1" min="1" max="15" title="Prompt Guidance (Scale)" />
                            <input type="number" class="st-chatu8-lite-input" data-nai-bind="cfg_rescale" value="${escapeHtml(snap.cfgRescale)}" step="0.05" min="0" max="1" title="CFG Rescale" />
                        </div>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>采样器（Sampler）</label>
                        <select class="st-chatu8-lite-select" data-nai-bind="novelai_sampler">
                            ${renderOptionsHtml(snap.sampler, 'k_euler_ancestral')}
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
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-nai-bind="nai3Variety" ${snap.variety ? 'checked' : ''} />
                        <span>开启多样性（Variety+）</span>
                    </label>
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

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between">
                    <div class="st-chatu8-lite-card-title">🖌️ 画师串预设 &amp; 固定正负面提示词</div>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-nai-bind="presetParamsAutoLoad_novelai" ${snap.autoLoadPresetParams ? 'checked' : ''} />
                        <span>切预设时同步加载参数</span>
                    </label>
                </div>

                <div class="st-chatu8-lite-secret-row" style="margin:8px 0;flex-wrap:wrap;">
                    <select class="st-chatu8-lite-select" data-nai-bind="yusheid_novelai" data-rerender-on-change="1" style="flex:1 1 180px;">
                        ${renderOptionsHtml(snap.stylePreset, '默认画风预设')}
                    </select>
                    <button type="button" class="st-chatu8-para-btn primary" data-nai-click="st_chatu8_tishici_update_style_novelai" style="padding:5px 12px;font-size:12.5px;" title="修改画师串会自动实时存入当前预设，也可点此手动确认保存">💾 保存预设</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_visual_select_novelai" data-skip-flush="1" title="打开可视化画师串预设面板">🖼️ 可视化</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_new_novelai" data-skip-flush="1">新建</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_save_style_novelai">另存为</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_rename_novelai" data-skip-flush="1">重命名</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_import_novelai" data-skip-flush="1">导入</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_export_current_novelai" data-skip-flush="1">导出当前</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_export_all_novelai" data-skip-flush="1">导出全部</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-nai-click="st_chatu8_tishici_delete_style_novelai" data-skip-flush="1">删除</button>
                </div>

                <div class="st-chatu8-lite-field">
                    <label>前置固定正面提示词（画师串 / 画风权重串，自动拼在最前）</label>
                    <textarea class="st-chatu8-para-demand-input" rows="3" data-nai-bind="fixedPrompt_novelai" placeholder="例如：1.2::artist:xxx::, masterpiece, very aesthetic...">${escapeHtml(snap.fixedPos)}</textarea>
                </div>

                <div class="st-chatu8-lite-field" style="margin-top:8px;">
                    <label>后置固定正面提示词（质量词 / 光影氛围串，自动拼在末尾）</label>
                    <textarea class="st-chatu8-para-demand-input" rows="2" data-nai-bind="fixedPrompt_end_novelai" placeholder="例如：best quality, absurdres, depth of field...">${escapeHtml(snap.fixedEnd)}</textarea>
                </div>

                <div class="st-chatu8-lite-field" style="margin-top:8px;">
                    <label>固定负面提示词（Negative Prompt / 避雷词）</label>
                    <textarea class="st-chatu8-para-demand-input" rows="3" data-nai-bind="negativePrompt_novelai" placeholder="例如：lowres, bad anatomy, bad hands, worst quality...">${escapeHtml(snap.neg)}</textarea>
                </div>

                <div class="st-chatu8-lite-grid-2" style="margin-top:8px;">
                    <div class="st-chatu8-lite-field">
                        <label>官方正面质量词自动追加</label>
                        <select class="st-chatu8-lite-select" data-nai-bind="AQT_novelai">
                            ${renderOptionsHtml(snap.aqt, '无')}
                        </select>
                    </div>
                    <div class="st-chatu8-lite-field">
                        <label>官方负面质量词预设</label>
                        <select class="st-chatu8-lite-select" data-nai-bind="UCP_novelai">
                            ${renderOptionsHtml(snap.ucp, '无')}
                        </select>
                    </div>
                </div>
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
            if (currentCharSubTab === 'char') {
                const backendSel = document.getElementById('character_preset_id');
                const liteSel = bodyEl.querySelector('[data-char-bind="character_preset_id"]');
                if (backendSel && liteSel && document.activeElement !== liteSel) {
                    if (!backendSel.value && liteSel.value) {
                        writeInput('character_preset_id', liteSel.value);
                    } else if (
                        (backendSel.value && backendSel.value !== liteSel.value) ||
                        backendSel.options.length !== liteSel.options.length
                    ) {
                        renderCharacterTab();
                        return;
                    }
                }
                syncPhotoDom('char', 'char_photo_preview', 'character_preset_id', 'lite-char-photo-img', 'lite-char-photo-empty');
            } else if (currentCharSubTab === 'outfit') {
                const backendSel = document.getElementById('outfit_preset_id');
                const liteSel = bodyEl.querySelector('[data-char-bind="outfit_preset_id"]');
                if (backendSel && liteSel && document.activeElement !== liteSel) {
                    if (!backendSel.value && liteSel.value) {
                        writeInput('outfit_preset_id', liteSel.value);
                    } else if (
                        (backendSel.value && backendSel.value !== liteSel.value) ||
                        backendSel.options.length !== liteSel.options.length
                    ) {
                        renderCharacterTab();
                        return;
                    }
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

    async function renderCharacterTab() {
        stopCharLiveSync();
        if (!isBackendDomMounted()) {
            bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }
        normalizeChatu8PresetPhotoFields(getChatu8Settings(), { pruneToActiveOnly: false });

        const snap = await withChatu8BackendTab('character', () => ({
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

        if (!snap) {
            bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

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

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-subtabs">
                <button type="button" class="st-chatu8-para-mini-btn ${currentCharSubTab === 'char' ? 'chip-active' : ''}" data-char-sub="char">👤 角色外貌设定</button>
                <button type="button" class="st-chatu8-para-mini-btn ${currentCharSubTab === 'outfit' ? 'chip-active' : ''}" data-char-sub="outfit">👗 服装预设库</button>
                <button type="button" class="st-chatu8-para-mini-btn ${currentCharSubTab === 'enable' ? 'chip-active' : ''}" data-char-sub="enable">✅ 启用名单管理</button>
            </div>

            ${currentCharSubTab === 'char' ? `
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                        <select class="st-chatu8-lite-select" data-char-bind="character_preset_id" data-rerender-on-change="1" style="flex:1 1 180px;">
                            ${renderOptionsHtml(snap.charPreset, '暂无角色预设')}
                        </select>
                        <button type="button" class="st-chatu8-para-btn primary" data-char-click="character_update" style="padding:6px 12px;font-size:12.5px;">💾 保存角色</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_visual_select" data-skip-flush="1" title="打开可视化角色卡片选择">🖼️ 可视化</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_new" data-skip-flush="1">新建</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_save_as">另存为</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_rename">重命名</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_import" data-skip-flush="1">导入</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_export">导出当前</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_export_all">导出全部</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_delete" data-skip-flush="1">删除</button>
                    </div>
                </div>

                <!-- 角色预览图 & 手动生图专区 -->
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-card-title" style="margin-bottom:8px;">🖼️ 角色预览图 &amp; 手动生图测试</div>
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
                            <div class="st-chatu8-lite-field">
                                <label>用于生成角色预览图的提示词（可点下方「生成图片提示词」自动组合后手刷预览立绘）</label>
                                <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="char_photo_prompt" placeholder="输入用于生成角色图片的提示词...">${escapeHtml(snap.charPhotoPrompt)}</textarea>
                            </div>
                            <div class="st-chatu8-lite-photo-gen-btns">
                                <button type="button" class="st-chatu8-para-btn primary" data-char-async-btn="char_photo_generate" style="padding:7px 13px;font-size:12.5px;">
                                    <i class="fa-solid fa-wand-magic-sparkles"></i>
                                    <span>生成图片</span>
                                </button>
                                <button type="button" class="st-chatu8-para-btn cancel" data-char-async-btn="char_photo_generate_prompt" style="padding:7px 11px;font-size:12.5px;">
                                    <i class="fa-solid fa-lightbulb"></i>
                                    <span>生成图片提示词</span>
                                </button>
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
                            <div class="st-chatu8-lite-field" style="margin-top:4px;">
                                <label>当前图片补充说明（可选，勾选「发送图片」时附带）</label>
                                <input type="text" class="st-chatu8-lite-input" data-char-bind="char_photo_description" value="${escapeHtml(snap.charPhotoDesc)}" placeholder="可选：给多模态模型的图片说明" />
                            </div>
                        </div>
                    </div>
                </div>

                <!-- 角色外貌正背面完整字段 -->
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-card-title" style="margin-bottom:8px;">📝 角色外貌详细设定（正面 &amp; 背面完整字段）</div>
                    <div class="st-chatu8-lite-grid-2">
                        <div class="st-chatu8-lite-field">
                            <label>角色中文名 / 识别名</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="char_nameCN" value="${escapeHtml(snap.charNameCN)}" placeholder="例如：穆宁雪" />
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>角色英文名 / Danbooru 标签（可选）</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="char_nameEN" value="${escapeHtml(snap.charNameEN)}" placeholder="例如：1girl, solo" />
                        </div>
                        <div class="st-chatu8-lite-field full-span">
                            <label>角色特征（给 AI 识别角色身份、体型与标志性气质）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_characterTraits" placeholder="角色的身份、年龄感、标志性特征...">${escapeHtml(snap.charTraits)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>五官外貌（正面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_facialFeatures" placeholder="发色、瞳色、正面刘海与脸部特征...">${escapeHtml(snap.charFace)}</textarea>
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>五官外貌（背面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_facialFeaturesBack" placeholder="后脑发型、马尾/披发背影、发饰背面...">${escapeHtml(snap.charFaceBack)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>上半身 SFW（正面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_upperBodySFW" placeholder="上半身正面体型/默认常服...">${escapeHtml(snap.charUpperSFW)}</textarea>
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>上半身 SFW（背面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-char-bind="char_upperBodySFWBack" placeholder="上半身背面特征/披风/露背或后背服装细节...">${escapeHtml(snap.charUpperSFWBack)}</textarea>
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
                            <label>角色专属负面提示词（可选，防止画错特征）</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="char_negative" value="${escapeHtml(snap.charNeg)}" placeholder="例如：short hair, glasses..." />
                        </div>

                        <div class="st-chatu8-lite-field full-span">
                            <label>角色关联多套服装列表（点选即添加为服装格子，点右侧 × 移除）</label>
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
                </div>
            ` : ''}

            ${currentCharSubTab === 'outfit' ? `
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                        <select class="st-chatu8-lite-select" data-char-bind="outfit_preset_id" data-rerender-on-change="1" style="flex:1 1 180px;">
                            ${renderOptionsHtml(snap.outfitPreset, '暂无服装预设')}
                        </select>
                        <button type="button" class="st-chatu8-para-btn primary" data-char-click="outfit_update" style="padding:6px 12px;font-size:12.5px;">💾 保存服装</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_visual_select" data-skip-flush="1" title="打开可视化服装选择">🖼️ 可视化</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_new" data-skip-flush="1">新建</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_save_as">另存为</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_rename">重命名</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_import" data-skip-flush="1">导入</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_export">导出当前</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_export_all">导出全部</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_delete" data-skip-flush="1">删除</button>
                    </div>
                </div>

                <!-- 服装预览图 & 手动生图专区 -->
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-card-title" style="margin-bottom:8px;">🖼️ 服装预览图 &amp; 手动生图测试</div>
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
                            <div class="st-chatu8-lite-field">
                                <label>用于生成服装预览图的提示词</label>
                                <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_photo_prompt" placeholder="输入用于生成服装图片的提示词...">${escapeHtml(snap.outfitPhotoPrompt)}</textarea>
                            </div>
                            <div class="st-chatu8-lite-photo-gen-btns">
                                <button type="button" class="st-chatu8-para-btn primary" data-char-async-btn="outfit_photo_generate" style="padding:7px 13px;font-size:12.5px;">
                                    <i class="fa-solid fa-wand-magic-sparkles"></i>
                                    <span>生成图片</span>
                                </button>
                                <button type="button" class="st-chatu8-para-btn cancel" data-char-async-btn="outfit_photo_generate_prompt" style="padding:7px 11px;font-size:12.5px;">
                                    <i class="fa-solid fa-lightbulb"></i>
                                    <span>生成图片提示词</span>
                                </button>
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
                    </div>
                </div>

                <!-- 服装正背面完整字段 -->
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-card-title" style="margin-bottom:8px;">👗 服装标签设定（正面 &amp; 背面完整字段）</div>
                    <div class="st-chatu8-lite-grid-2">
                        <div class="st-chatu8-lite-field">
                            <label>服装中文名（例如：<code>【斗3】娜儿|服装02</code>）</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="outfit_nameCN" value="${escapeHtml(snap.outfitNameCN)}" />
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>服装英文名 / 穿着场景说明（可选）</label>
                            <input type="text" class="st-chatu8-lite-input" data-char-bind="outfit_nameEN" value="${escapeHtml(snap.outfitNameEN)}" />
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>服装 · 上半身（正面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_upperBody" placeholder="上半身正面服装标签...">${escapeHtml(snap.outfitUpper)}</textarea>
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>服装 · 上半身（背面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_upperBodyBack" placeholder="上半身背面服装细节标签...">${escapeHtml(snap.outfitUpperBack)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>服装 · 全身（正面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_fullBody" placeholder="裙装/裤装/鞋袜等全身正面标签...">${escapeHtml(snap.outfitFull)}</textarea>
                        </div>
                        <div class="st-chatu8-lite-field">
                            <label>服装 · 全身（背面）</label>
                            <textarea class="st-chatu8-para-demand-input" rows="3" data-char-bind="outfit_fullBodyBack" placeholder="裙摆背面/披风下摆/鞋袜背面等全身背面标签...">${escapeHtml(snap.outfitFullBack)}</textarea>
                        </div>
                    </div>
                </div>
            ` : ''}

            ${currentCharSubTab === 'enable' ? `
                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-row-between">
                        <div class="st-chatu8-lite-card-title">✅ 当前卡/聊天启用角色名单</div>
                        <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_new" data-skip-flush="1">新建</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_save_as">另存为</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_rename">重命名</button>
                            <button type="button" class="st-chatu8-para-mini-btn" data-char-click="character_enable_delete" data-skip-flush="1">删除方案</button>
                            <button type="button" class="st-chatu8-para-btn primary" data-char-click="character_enable_update" style="padding:5px 12px;font-size:12.5px;">💾 保存启用名单</button>
                        </div>
                    </div>

                    <div class="st-chatu8-lite-secret-row" style="margin:8px 0;">
                        <select class="st-chatu8-lite-select" data-char-bind="character_enable_preset_id" data-rerender-on-change="1">
                            ${renderOptionsHtml(snap.enablePreset, '默认启用方案')}
                        </select>
                    </div>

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

                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-row-between">
                        <div class="st-chatu8-lite-card-title">🌟 全局通用角色启用列表（跨卡常驻角色）</div>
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

                <div class="st-chatu8-lite-card">
                    <div class="st-chatu8-lite-row-between">
                        <div class="st-chatu8-lite-card-title">👗 通用启用服装列表</div>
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
                renderCharacterTab();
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

            // 1. 从下拉框点选后立即变成格子
            const pickerEl = editorEl.querySelector(`[data-tag-picker="${listId}"]`);
            pickerEl?.addEventListener('change', async () => {
                const picked = (pickerEl.value || '').trim();
                pickerEl.value = '';
                if (!picked) return;
                await appendNames(picked);
            });

            // 2. 手动输入名称（回车或点添加按钮，支持一次粘贴多行）
            const manualInput = editorEl.querySelector(`[data-tag-input="${listId}"]`);
            const manualAddBtn = editorEl.querySelector(`[data-tag-add-btn="${listId}"]`);
            const triggerManualAdd = async () => {
                if (!manualInput) return;
                const val = manualInput.value;
                if (!val.trim()) return;
                manualInput.value = '';
                await appendNames(val);
            };
            manualAddBtn?.addEventListener('click', triggerManualAdd);
            manualInput?.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    triggerManualAdd();
                }
            });

            // 3. 点击格子右侧 × 立即删除对应项（事件委托）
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

            // 4. 清空全部
            const clearBtn = editorEl.querySelector(`[data-tag-clear="${listId}"]`);
            clearBtn?.addEventListener('click', async () => {
                const current = parseEnableListItems(textarea.value);
                if (!current.length) return;
                await commitItems([]);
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
    async function renderLlmTab() {
        if (!isBackendDomMounted()) {
            bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

        const snap = await withChatu8BackendTab('llm', () => ({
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

        if (!snap) {
            bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between">
                    <div class="st-chatu8-lite-card-title">🔌 LLM 接口连接与模型</div>
                    <button type="button" class="st-chatu8-para-btn primary" data-llm-click="ch-save_llm_profile_button" style="padding:5px 12px;font-size:12.5px;">💾 保存当前连接</button>
                </div>

                <div class="st-chatu8-lite-secret-row" style="margin:8px 0;flex-wrap:wrap;">
                    <select class="st-chatu8-lite-select" data-llm-bind="ch-llm_profile_select" data-rerender-on-change="1" style="flex:1 1 180px;">
                        ${renderOptionsHtml(snap.profile, '默认 LLM 档案')}
                    </select>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-new_llm_profile_button" data-skip-flush="1">新建</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-rename_llm_profile_button">重命名</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-import_llm_profile_button" data-skip-flush="1">导入</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-export_llm_profile_button">导出</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-delete_llm_profile_button" data-skip-flush="1">删除</button>
                </div>

                <div class="st-chatu8-lite-grid-2">
                    <div class="st-chatu8-lite-field full-span">
                        <label>API 地址（Base URL，OpenAI 兼容格式）</label>
                        <input type="text" class="st-chatu8-lite-input" data-llm-bind="ch-llm_api_url" value="${escapeHtml(snap.url)}" placeholder="https://.../v1" />
                    </div>

                    <div class="st-chatu8-lite-field full-span">
                        <label>API 密钥（API Key）</label>
                        <div class="st-chatu8-lite-secret-row">
                            <input type="password" class="st-chatu8-lite-input" data-llm-bind="ch-llm_api_key" value="${escapeHtml(snap.apiKey)}" placeholder="sk-..." autocomplete="off" />
                            <button type="button" class="st-chatu8-para-mini-btn" data-action="toggle-llm-pwd">显示</button>
                        </div>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>模型名称（可直接手填或右侧拉取选择）</label>
                        <input type="text" class="st-chatu8-lite-input" data-llm-bind="ch-llm_model_input" value="${escapeHtml(snap.modelInput)}" placeholder="例如 claude-sonnet-4-5" />
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>从接口拉取的模型列表</label>
                        <div class="st-chatu8-lite-secret-row">
                            <select class="st-chatu8-lite-select" data-llm-bind="ch-llm_model_select" data-rerender-on-change="1">
                                ${renderOptionsHtml(snap.modelSelect, '点右侧获取列表')}
                            </select>
                            <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-llm_fetch_models_button" data-wait-ms="1200">🔄 获取模型</button>
                        </div>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>思考强度（Reasoning Effort，非推理模型选默认/空）</label>
                        <select class="st-chatu8-lite-select" data-llm-bind="ch-llm_reasoning_effort">
                            ${renderOptionsHtml(snap.reasoning, '默认')}
                        </select>
                    </div>

                    <div class="st-chatu8-lite-field" style="justify-content:flex-end;">
                        <button type="button" class="st-chatu8-para-btn cancel" data-llm-click="ch-llm_test_button" style="width:100%;">
                            <i class="fa-solid fa-bolt"></i>
                            <span>发送测试请求验证连接</span>
                        </button>
                    </div>
                </div>

                <div class="st-chatu8-para-options-grid" style="margin-top:8px;padding:8px 10px;">
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-llm-bind="ch-llm_stream" ${snap.stream ? 'checked' : ''} />
                        <span>启用流式传输（Stream，防超时断连）</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-llm-bind="ch-llm_bypass_proxy" ${snap.bypassProxy ? 'checked' : ''} />
                        <span>浏览器直连（不走酒馆后端代理）</span>
                    </label>
                </div>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-title">📜 生图提示词上下文预设 &amp; 容错</div>
                <div class="st-chatu8-lite-secret-row" style="margin:8px 0;flex-wrap:wrap;">
                    <select class="st-chatu8-lite-select" data-llm-bind="ch-test_context_select" data-rerender-on-change="1" style="flex:1 1 180px;">
                        ${renderOptionsHtml(snap.contextPreset, '默认上下文预设')}
                    </select>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-save_test_context_button">保存</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-import_test_context_button" data-skip-flush="1">导入</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-export_test_context_button">导出当前</button>
                    <button type="button" class="st-chatu8-para-mini-btn" data-llm-click="ch-export_all_test_context_button">导出全部</button>
                </div>

                <div class="st-chatu8-lite-grid-2">
                    <div class="st-chatu8-lite-field">
                        <label>携带最近聊天历史楼层数（默认 2）</label>
                        <input type="number" class="st-chatu8-lite-input" data-llm-bind="ch-llm_history_depth" value="${escapeHtml(snap.historyDepth)}" min="0" max="30" />
                    </div>
                    <div class="st-chatu8-lite-field">
                        <label>未返回配图标签时自动重试次数</label>
                        <input type="number" class="st-chatu8-lite-input" data-llm-bind="ch-llm_retry_count" value="${escapeHtml(snap.retryCount)}" min="0" max="5" />
                    </div>
                </div>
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
    async function renderRegexTab() {
        if (!isBackendDomMounted()) {
            bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

        const mainSnap = await withChatu8BackendTab('main', () => ({
            scriptEnabled: readInput('scriptEnabled', true),
            autoLLMImageGen: readInput('autoLLMImageGen', false),
            zidongdianji: readInput('zidongdianji', false),
            insertOriginalText: readInput('insertOriginalText', false),
            collapseImage: readInput('collapseImage', false),
            imageSizeScale: readSelect('imageSizeScale'),
            imageAlignment: readSelect('imageAlignment'),
        }));

        const regexSnap = await withChatu8BackendTab('regex', () => ({
            profile: readSelect('ch-regex-profile-select'),
            beforeAfter: readInput('ch-regex-before-after-editor', ''),
            textRegex: readInput('ch-regex-text-editor', ''),
            clickTrigger: readInput('ch-click-trigger-enabled', true),
            demandPopup: readInput('ch-image-gen-demand-enabled', false),
        }));

        if (!mainSnap || !regexSnap) {
            bodyEl.innerHTML = renderMissingBackendHtml();
            return;
        }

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
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-para-opt="selectionBarEnabled" ${paraSettings.selectionBarEnabled ? 'checked' : ''} />
                        <span>划词/长按弹出「段落生图」浮窗</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-para-opt="messageButtonEnabled" ${paraSettings.messageButtonEnabled ? 'checked' : ''} />
                        <span>每楼右上角显示「段落生图」图标</span>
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
    // Tab 6: 🗂️ 图片缓存跨页批量管理（支持一键跨页全选 / 筛重绘旧稿 / 批量无损原图打包下载与删除）
    // ------------------------------------------------------------------------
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

    async function renderImageCacheTab({ reloadFromDb = !cacheViewState.loadedOnce } = {}) {
        revokeCacheThumbUrls();

        if (reloadFromDb) {
            bodyEl.innerHTML = '<div class="st-chatu8-lite-loading"><i class="fa-solid fa-spinner fa-spin"></i> 正在扫描智绘姬图片缓存库...</div>';
            cacheViewState.allItems = await listAllChatu8GalleryItems(getChatu8Settings());
            cacheViewState.loadedOnce = true;
            const validSet = new Set(cacheViewState.allItems.map((it) => it.uuid));
            for (const u of [...cacheViewState.selectedUuids]) {
                if (!validSet.has(u)) cacheViewState.selectedUuids.delete(u);
            }
        }

        const allItems = cacheViewState.allItems;
        const filtered = getFilteredCacheItems();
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

        let filteredDraftCount = 0;
        for (const it of filtered) {
            if (!it.isCurrentInSlot) filteredDraftCount++;
        }

        let selectedKnownBytes = 0;
        for (const u of cacheViewState.selectedUuids) {
            const hit = itemByUuid.get(u);
            if (hit && typeof hit.size === 'number') selectedKnownBytes += hit.size;
        }

        const selCount = cacheViewState.selectedUuids.size;

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between">
                    <div>
                        <div class="st-chatu8-lite-card-title">🗂️ 生图缓存跨页批量管理（100% 无损原图预览与导出）</div>
                        <div class="st-chatu8-lite-card-desc">
                            总缓存 <b>${allItems.length}</b> 张（含重绘历史旧稿 <b>${totalDraftCount}</b> 张）· 已统计占用 <b>${formatByteSize(totalKnownBytes)}</b>${unmeasuredCount > 0 ? `（另有 ${unmeasuredCount} 张旧图未计体积）` : ''}
                        </div>
                    </div>
                    <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                        ${unmeasuredCount > 0 ? `<button type="button" class="st-chatu8-para-mini-btn" data-cache-action="recalc-sizes" title="扫描并补齐早期缓存图片的体积数据">📐 补算体积</button>` : ''}
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="reload">
                            <i class="fa-solid fa-arrows-rotate"></i> 刷新缓存
                        </button>
                    </div>
                </div>

                <div class="st-chatu8-lite-cache-filters">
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

                    <select class="st-chatu8-lite-select" data-cache-filter="pageSize" style="flex:0 1 128px;">
                        <option value="24" ${cacheViewState.pageSize === 24 ? 'selected' : ''}>每页 24 张</option>
                        <option value="48" ${cacheViewState.pageSize === 48 ? 'selected' : ''}>每页 48 张</option>
                        <option value="96" ${cacheViewState.pageSize === 96 ? 'selected' : ''}>每页 96 张</option>
                    </select>
                </div>

                <div class="st-chatu8-lite-cache-selbar">
                    <div class="st-chatu8-lite-cache-selbtns">
                        <button type="button" class="st-chatu8-para-mini-btn chip-active" data-cache-action="select-all-filtered" title="一次性勾选当前筛选条件下的所有页全部图片">
                            ✅ 全选所有页 (${filtered.length} 张)
                        </button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="select-all-drafts" title="跨页选中所有重绘替换掉的历史废稿，完整保留每处当前展示的定稿图">
                            🧹 选全部重绘旧稿 (${filteredDraftCount} 张)
                        </button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="select-page">
                            📄 全选本页 (${pageItems.length})
                        </button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="invert-filtered">
                            🔄 跨页反选
                        </button>
                        ${selCount > 0 ? `
                            <button type="button" class="st-chatu8-para-mini-btn" data-cache-action="clear-selection">
                                ✖ 清空已选
                            </button>
                        ` : ''}
                    </div>

                    <label class="st-chatu8-para-option" title="开启后点击图片卡片直接勾选/取消，点卡片右上角放大镜查看原图">
                        <input type="checkbox" data-cache-opt="tapToSelect" ${cacheViewState.tapToSelect ? 'checked' : ''} />
                        <span>点图直选模式</span>
                    </label>
                </div>

                <div class="st-chatu8-lite-cache-actionbar">
                    <div class="st-chatu8-lite-cache-selinfo" data-role="cache-sel-summary">
                        当前已跨页勾选 <b>${selCount}</b> 张${selectedKnownBytes > 0 ? `（约 <b>${formatByteSize(selectedKnownBytes)}</b>）` : ''}
                    </div>
                    <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                        <button type="button" class="st-chatu8-para-btn primary" data-cache-action="download-selected" ${selCount === 0 ? 'disabled' : ''} style="padding:6px 13px;font-size:12.8px;">
                            <i class="fa-solid fa-download"></i>
                            <span>打包下载选中原图 (${selCount})</span>
                        </button>
                        <button type="button" class="st-chatu8-para-btn cancel danger-mini" data-cache-action="delete-selected" ${selCount === 0 ? 'disabled' : ''} style="padding:6px 13px;font-size:12.8px;">
                            <i class="fa-solid fa-trash-can"></i>
                            <span>批量删除选中 (${selCount})</span>
                        </button>
                    </div>
                </div>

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

            <div class="st-chatu8-lite-card">
                ${pageItems.length === 0 ? `
                    <div class="st-chatu8-lite-tag-empty" style="padding:26px 12px;">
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

                    <div class="st-chatu8-lite-cache-pager">
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-page="first" ${cacheViewState.page <= 1 ? 'disabled' : ''}>⏮ 首页</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-page="prev" ${cacheViewState.page <= 1 ? 'disabled' : ''}>‹ 上一页</button>
                        <span class="st-chatu8-lite-cache-page-info">第 <b>${cacheViewState.page}</b> / <b>${totalPages}</b> 页（筛选结果 ${filtered.length} 张）</span>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-page="next" ${cacheViewState.page >= totalPages ? 'disabled' : ''}>下一页 ›</button>
                        <button type="button" class="st-chatu8-para-mini-btn" data-cache-page="last" ${cacheViewState.page >= totalPages ? 'disabled' : ''}>末页 ⏭</button>
                    </div>
                `}
            </div>
        `;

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
                sumEl.innerHTML = `当前已跨页勾选 <b>${count}</b> 张${bytes > 0 ? `（约 <b>${formatByteSize(bytes)}</b>）` : ''}`;
            }
            const dlBtn = bodyEl.querySelector('[data-cache-action="download-selected"]');
            if (dlBtn) {
                dlBtn.disabled = count === 0;
                const sp = dlBtn.querySelector('span');
                if (sp) sp.textContent = `打包下载选中原图 (${count})`;
            }
            const delBtn = bodyEl.querySelector('[data-cache-action="delete-selected"]');
            if (delBtn) {
                delBtn.disabled = count === 0;
                const sp = delBtn.querySelector('span');
                if (sp) sp.textContent = `批量删除选中 (${count})`;
            }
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

        // 分页切换（保留跨页已勾选状态！）
        bodyEl.querySelectorAll('[data-cache-page]').forEach((btn) => {
            btn.addEventListener('click', () => {
                cancelled = true;
                const act = btn.dataset.cachePage;
                if (act === 'first') cacheViewState.page = 1;
                else if (act === 'prev') cacheViewState.page = Math.max(1, cacheViewState.page - 1);
                else if (act === 'next') cacheViewState.page = Math.min(totalPages, cacheViewState.page + 1);
                else if (act === 'last') cacheViewState.page = totalPages;
                renderImageCacheTab({ reloadFromDb: false });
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

                if (act === 'select-all-filtered') {
                    for (const it of filtered) cacheViewState.selectedUuids.add(it.uuid);
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: false });
                    toastr.info(`已跨页全选全部 ${filtered.length} 张匹配图片`, '跨页全选');
                    return;
                }

                if (act === 'select-all-drafts') {
                    let added = 0;
                    for (const it of filtered) {
                        if (!it.isCurrentInSlot) {
                            cacheViewState.selectedUuids.add(it.uuid);
                            added++;
                        }
                    }
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: false });
                    toastr.info(`已跨页选中 ${added} 张重绘历史旧稿（所有楼层当前展示图均已安全保留）`, '智能选旧稿');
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
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: false });
                    return;
                }

                if (act === 'clear-selection') {
                    cacheViewState.selectedUuids.clear();
                    cancelled = true;
                    await renderImageCacheTab({ reloadFromDb: false });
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

    // ------------------------------------------------------------------------
    // Tab 2: 🏪 云端配置工坊（在线浏览下载 + 作者插件内一键发包/更新/下架）
    // ------------------------------------------------------------------------
    async function renderWorkshopTab({ forceRefresh = false } = {}) {
        const paraSettings = getParaSettings() || {};
        const repoSpecStr = String(paraSettings.workshopRepo || DEFAULT_WORKSHOP_REPO).trim() || DEFAULT_WORKSHOP_REPO;
        const routeMode = String(paraSettings.workshopRoute || 'auto');
        const installedMap =
            paraSettings.installedWorkshopPacks && typeof paraSettings.installedWorkshopPacks === 'object'
                ? paraSettings.installedWorkshopPacks
                : {};

        let savedGhToken = '';
        try {
            savedGhToken = localStorage.getItem(WORKSHOP_GH_TOKEN_STORAGE_KEY) || '';
        } catch {
            savedGhToken = '';
        }

        if ((!workshopState.loadedOnce || forceRefresh) && !workshopState.loading) {
            workshopState.loading = true;
            workshopState.errorMsg = '';
            bodyEl.innerHTML = `
                <div class="st-chatu8-lite-loading">
                    <i class="fa-solid fa-spinner fa-spin"></i>
                    <span>正在连接云端配置工坊 (${escapeHtml(repoSpecStr)})...</span>
                </div>
            `;
            try {
                const res = await fetchWorkshopCatalog({
                    repoSpecInput: repoSpecStr,
                    routeMode,
                });
                workshopState.packs = res.packs;
                workshopState.updatedAt = res.updatedAt;
                workshopState.notInitializedYet = res.notInitializedYet;
                workshopState.loadedOnce = true;
            } catch (err) {
                workshopState.errorMsg = err?.message || String(err);
                workshopState.loadedOnce = true;
            } finally {
                workshopState.loading = false;
            }
        }

        const allTags = [];
        const tagSeen = new Set();
        for (const p of workshopState.packs) {
            if (Array.isArray(p?.tags)) {
                for (const t of p.tags) {
                    const clean = String(t || '').trim();
                    if (clean && !tagSeen.has(clean)) {
                        tagSeen.add(clean);
                        allTags.push(clean);
                    }
                }
            }
        }
        if (workshopState.activeTag !== 'all' && !tagSeen.has(workshopState.activeTag)) {
            workshopState.activeTag = 'all';
        }

        const kw = workshopState.searchQuery.trim().toLowerCase();
        const filteredPacks = workshopState.packs.filter((p) => {
            if (workshopState.activeTag !== 'all') {
                const pTags = Array.isArray(p?.tags) ? p.tags : [];
                if (!pTags.includes(workshopState.activeTag)) return false;
            }
            if (!kw) return true;
            const hay = [p?.title, p?.description, p?.author, p?.id, ...(p?.tags || [])]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
            return hay.includes(kw);
        });

        // 收集当前本地拥有预览图的角色候选，供作者发包时一键选作工坊封面
        const chatu8Mem = getChatu8Settings() || {};
        const coverCharCandidates = [];
        if (chatu8Mem.characterPresets && typeof chatu8Mem.characterPresets === 'object') {
            for (const charName of Object.keys(chatu8Mem.characterPresets)) {
                const g = getPresetPhotoGalleryInfo('char', charName, chatu8Mem);
                if (g.imageIds.length > 0) {
                    coverCharCandidates.push({
                        charName,
                        imageId: g.imageIds[g.currentIndex],
                    });
                }
            }
        }

        const editingPack = workshopState.editingPackId
            ? workshopState.packs.find((p) => p.id === workshopState.editingPackId) || null
            : null;
        const pubDefaultTitle = editingPack ? editingPack.title : '';
        const pubDefaultId = editingPack ? editingPack.id : '';
        const pubDefaultVer = editingPack ? bumpSemverPatch(editingPack.version || '1.0.0') : '1.0.0';
        const pubDefaultAuthor = editingPack
            ? editingPack.author || 'miaomu216'
            : parseWorkshopRepoSpec(repoSpecStr).repoSlug.split('/')[0] || 'miaomu216';
        const pubDefaultTags = editingPack && Array.isArray(editingPack.tags) ? editingPack.tags.join(', ') : '';
        const pubDefaultDesc = editingPack ? editingPack.description || '' : '';
        const activeCoverPreview =
            workshopState.customCoverDataUrl || (editingPack ? editingPack.coverDataUrl || '' : '');

        const renderPackCardHtml = (pack) => {
            const pid = String(pack.id || '');
            const installed = installedMap[pid] || null;
            const hasUpdate =
                installed &&
                ((pack.version && installed.version && pack.version !== installed.version) ||
                    (pack.updatedAt && installed.updatedAt && pack.updatedAt > installed.updatedAt));
            const stats = pack.stats || {};
            const dateStr = pack.updatedAt ? String(pack.updatedAt).slice(0, 10) : '';
            const sizeStr = stats.totalBytes ? formatByteSize(stats.totalBytes) : '';
            const isConfirming = workshopState.confirmingDownloadId === pid;

            let statusBadgeHtml = '';
            if (hasUpdate) {
                statusBadgeHtml = `<span class="st-chatu8-lite-ws-badge is-update">🔥 有更新 (${escapeHtml(installed.version || '旧版')} → ${escapeHtml(pack.version || '新版')})</span>`;
            } else if (installed) {
                statusBadgeHtml = `<span class="st-chatu8-lite-ws-badge is-installed">✅ 已安装 v${escapeHtml(installed.version || pack.version || '1.0')}</span>`;
            }

            const coverHtml = pack.coverDataUrl
                ? `<img src="${escapeHtml(pack.coverDataUrl)}" alt="${escapeHtml(pack.title || pid)}" loading="lazy" />`
                : `<div class="st-chatu8-lite-ws-cover-fallback">
                       <i class="fa-solid fa-palette"></i>
                       <span>${escapeHtml((pack.title || '配置包').slice(0, 8))}</span>
                   </div>`;

            return `
                <div class="st-chatu8-lite-ws-card ${hasUpdate ? 'has-update' : ''}" data-ws-card="${escapeHtml(pid)}">
                    <div class="st-chatu8-lite-ws-cover">
                        ${coverHtml}
                        <span class="st-chatu8-lite-ws-ver-tag">v${escapeHtml(pack.version || '1.0.0')}</span>
                        ${sizeStr ? `<span class="st-chatu8-lite-ws-size-tag">${escapeHtml(sizeStr)}</span>` : ''}
                    </div>
                    <div class="st-chatu8-lite-ws-body">
                        <div class="st-chatu8-lite-ws-title-row">
                            <div class="st-chatu8-lite-ws-title">${escapeHtml(pack.title || pid)}</div>
                            ${statusBadgeHtml}
                        </div>
                        <div class="st-chatu8-lite-ws-meta">
                            <span><i class="fa-solid fa-user-pen"></i> ${escapeHtml(pack.author || '匿名')}</span>
                            ${dateStr ? `<span><i class="fa-regular fa-clock"></i> ${escapeHtml(dateStr)}</span>` : ''}
                        </div>
                        <div class="st-chatu8-lite-ws-stats">
                            ${stats.characterCount ? `<span>👤 ${stats.characterCount} 角色</span>` : ''}
                            ${stats.outfitCount ? `<span>👗 ${stats.outfitCount} 服装</span>` : ''}
                            ${stats.styleCount ? `<span>🖌️ ${stats.styleCount} 画风</span>` : ''}
                            ${stats.imageCount ? `<span>🖼️ ${stats.imageCount} 立绘</span>` : ''}
                        </div>
                        ${
                            Array.isArray(pack.tags) && pack.tags.length > 0
                                ? `<div class="st-chatu8-lite-ws-tags">${pack.tags
                                      .map((t) => `<span class="st-chatu8-lite-ws-tag">${escapeHtml(t)}</span>`)
                                      .join('')}</div>`
                                : ''
                        }
                        ${
                            pack.description
                                ? `<div class="st-chatu8-lite-ws-desc">${escapeHtml(pack.description)}</div>`
                                : ''
                        }

                        <div class="st-chatu8-lite-ws-actions">
                            ${
                                isConfirming
                                    ? `
                                <div class="st-chatu8-lite-ws-install-box" data-ws-install-box="${escapeHtml(pid)}">
                                    <div class="st-chatu8-lite-ws-install-hint">自动保护你本地已填的 NAI / LLM 密钥不被覆盖：</div>
                                    <label class="st-chatu8-para-option">
                                        <input type="radio" name="ws_merge_mode_${escapeHtml(pid)}" value="merge" checked />
                                        <span>🔄 智能合并（保留本地其他角色与预设）</span>
                                    </label>
                                    <label class="st-chatu8-para-option">
                                        <input type="radio" name="ws_merge_mode_${escapeHtml(pid)}" value="replace" />
                                        <span>⚡ 完整对齐（与该配置包列表完全一致）</span>
                                    </label>
                                    <div class="st-chatu8-lite-ws-progress" data-ws-prog="${escapeHtml(pid)}" style="display:none;"></div>
                                    <div class="st-chatu8-lite-row-end" style="gap:6px;margin-top:6px;">
                                        <button type="button" class="st-chatu8-para-mini-btn" data-ws-cancel-dl="${escapeHtml(pid)}">取消</button>
                                        <button type="button" class="st-chatu8-para-btn primary" data-ws-do-dl="${escapeHtml(pid)}" style="padding:6px 12px;font-size:12.5px;">
                                            <i class="fa-solid fa-cloud-arrow-down"></i>
                                            <span>确认下载并应用</span>
                                        </button>
                                    </div>
                                </div>
                            `
                                    : `
                                <button type="button" class="st-chatu8-para-btn ${installed && !hasUpdate ? 'cancel' : 'primary'}" data-ws-open-dl="${escapeHtml(pid)}" style="width:100%;justify-content:center;">
                                    <i class="fa-solid ${hasUpdate ? 'fa-arrows-rotate' : 'fa-cloud-arrow-down'}"></i>
                                    <span>${hasUpdate ? '一键更新此配置包' : installed ? '重新下载并应用' : '一键下载并应用'}</span>
                                </button>
                            `
                            }
                        </div>
                    </div>
                </div>
            `;
        };

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-card-head">
                    <div>
                        <div class="st-chatu8-lite-card-title">🏪 云端配置工坊（在线一键拉取 · 免传文件）</div>
                        <div class="st-chatu8-lite-card-desc">
                            直接在线浏览并远程下载画风、角色立绘与服装配置包，自动保留本地 API 密钥；配置数据独立存放在 <code>workshop-data</code> 分支，不占用插件本体更新体积
                        </div>
                    </div>
                    <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;justify-content:flex-end;">
                        <button type="button" class="st-chatu8-para-mini-btn" data-ws-action="refresh">
                            <i class="fa-solid fa-arrows-rotate"></i> 刷新列表
                        </button>
                        <button type="button" class="st-chatu8-para-mini-btn ${workshopState.publisherOpen ? 'chip-active' : ''}" data-ws-action="toggle-publisher">
                            <i class="fa-solid fa-cloud-arrow-up"></i> ${workshopState.publisherOpen ? '收起作者发布台' : '🛠️ 作者发布 / 管理'}
                        </button>
                    </div>
                </div>

                <div class="st-chatu8-lite-ws-toolbar">
                    <div class="st-chatu8-lite-secret-row" style="flex:2 1 220px;">
                        <input type="search" class="st-chatu8-lite-input" data-ws-field="search" value="${escapeHtml(workshopState.searchQuery)}" placeholder="🔍 搜索配置包标题、标签、角色说明..." />
                    </div>
                    <div class="st-chatu8-lite-secret-row" style="flex:1 1 170px;">
                        <select class="st-chatu8-lite-select" data-ws-field="route" title="切换下载加速线路">
                            <option value="auto" ${routeMode === 'auto' ? 'selected' : ''}>⚡ 自动多线竞速（推荐）</option>
                            <option value="mirror" ${routeMode === 'mirror' ? 'selected' : ''}>🌐 国内镜像加速 (ghfast)</option>
                            <option value="jsdelivr" ${routeMode === 'jsdelivr' ? 'selected' : ''}>🚀 jsDelivr CDN 加速</option>
                            <option value="github" ${routeMode === 'github' ? 'selected' : ''}>🐙 GitHub 官方直连</option>
                        </select>
                    </div>
                    <div class="st-chatu8-lite-secret-row" style="flex:1.4 1 220px;">
                        <input type="text" class="st-chatu8-lite-input" data-ws-field="repo" value="${escapeHtml(repoSpecStr)}" placeholder="仓库名 owner/repo 或 index.json 链接" title="默认连接官方工坊仓库，也可切换为其他作者的兼容工坊源" />
                        <button type="button" class="st-chatu8-para-mini-btn" data-ws-action="apply-repo">切换源</button>
                        ${repoSpecStr !== DEFAULT_WORKSHOP_REPO ? `<button type="button" class="st-chatu8-para-mini-btn" data-ws-action="reset-repo" title="恢复默认仓库">默认</button>` : ''}
                    </div>
                </div>

                ${
                    allTags.length > 0
                        ? `<div class="st-chatu8-lite-ws-filter-tags">
                               <button type="button" class="st-chatu8-para-mini-btn ${workshopState.activeTag === 'all' ? 'chip-active' : ''}" data-ws-tag="all">全部 (${workshopState.packs.length})</button>
                               ${allTags
                                   .map(
                                       (t) =>
                                           `<button type="button" class="st-chatu8-para-mini-btn ${workshopState.activeTag === t ? 'chip-active' : ''}" data-ws-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`,
                                   )
                                   .join('')}
                           </div>`
                        : ''
                }
            </div>

            ${
                workshopState.publisherOpen
                    ? `
                <div class="st-chatu8-lite-card highlight-card st-chatu8-lite-ws-pub-card">
                    <div class="st-chatu8-lite-row-between" style="flex-wrap:wrap;gap:8px;">
                        <div>
                            <div class="st-chatu8-lite-card-title">🛠️ 作者云端发包 &amp; 工坊管理台</div>
                            <div class="st-chatu8-lite-card-desc">
                                直接在插件内将当前配置自动脱敏、按 5.5MB 自动分片并推送至仓库独立 <code>workshop-data</code> 分支（GitHub Token 仅保存在你当前浏览器本地 <code>localStorage</code>，绝不写入酒馆配置或随包导出）
                            </div>
                        </div>
                    </div>

                    <details class="st-chatu8-lite-ws-token-guide">
                        <summary>💡 首次发包：如何用 30 秒获取安全的单仓库 GitHub Token？（点此展开）</summary>
                        <ol>
                            <li>登录 GitHub 打开右上角头像 → <b>Settings</b> → 左侧最底部 <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>。</li>
                            <li>在 <b>Repository access</b> 勾选 <b>Only select repositories</b>，只选你的插件仓库 <code>${escapeHtml(parseWorkshopRepoSpec(repoSpecStr).repoSlug || DEFAULT_WORKSHOP_REPO)}</code>。</li>
                            <li>展开 <b>Permissions → Repository permissions</b>，找到 <b>Contents</b> 改为 <b>Read and write</b>，划到底部生成并复制 <code>github_pat_...</code> 粘贴到下方即可。</li>
                        </ol>
                    </details>

                    <div class="st-chatu8-lite-grid-2" style="margin-top:8px;">
                        <div class="st-chatu8-lite-field full-span">
                            <label>GitHub Personal Access Token（仅存本机浏览器，具备该仓库 <code>Contents: Read and write</code> 权限）</label>
                            <div class="st-chatu8-lite-secret-row">
                                <input type="password" class="st-chatu8-lite-input" data-ws-pub="token" value="${escapeHtml(savedGhToken)}" placeholder="粘贴 github_pat_... 或 ghp_... 令牌" autocomplete="off" />
                                <button type="button" class="st-chatu8-para-mini-btn" data-ws-action="toggle-gh-token">显示</button>
                                <button type="button" class="st-chatu8-para-mini-btn" data-ws-action="verify-gh-token">🔍 验证权限</button>
                            </div>
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>发布模式（新建配置包 或 选择已有包推送新版本）</label>
                            <select class="st-chatu8-lite-select" data-ws-pub="edit-target">
                                <option value="">➕ 发布全新配置包</option>
                                ${workshopState.packs
                                    .map(
                                        (p) =>
                                            `<option value="${escapeHtml(p.id)}" ${workshopState.editingPackId === p.id ? 'selected' : ''}>🔄 更新已有包：${escapeHtml(p.title)} (当前 v${escapeHtml(p.version || '1.0.0')})</option>`,
                                    )
                                    .join('')}
                            </select>
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>配置包标题（必填，展示在工坊卡片顶部）</label>
                            <input type="text" class="st-chatu8-lite-input" data-ws-pub="title" value="${escapeHtml(pubDefaultTitle)}" placeholder="例如：斗罗 & 全职国漫风角色立绘整合包" />
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>唯一标识 ID（英文/数字/连字符，留空自动生成）</label>
                            <input type="text" class="st-chatu8-lite-input" data-ws-pub="id" value="${escapeHtml(pubDefaultId)}" ${editingPack ? 'readonly' : ''} placeholder="例如：douluo-pack（留空自动生成）" />
                        </div>

                        <div class="st-chatu8-lite-field">
                            <div class="st-chatu8-lite-grid-2" style="gap:6px;">
                                <div class="st-chatu8-lite-field">
                                    <label>版本号</label>
                                    <input type="text" class="st-chatu8-lite-input" data-ws-pub="version" value="${escapeHtml(pubDefaultVer)}" placeholder="1.0.0" />
                                </div>
                                <div class="st-chatu8-lite-field">
                                    <label>作者署名</label>
                                    <input type="text" class="st-chatu8-lite-input" data-ws-pub="author" value="${escapeHtml(pubDefaultAuthor)}" placeholder="miaomu216" />
                                </div>
                            </div>
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>分类标签（用逗号分隔，支持工坊顶部一键筛选）</label>
                            <input type="text" class="st-chatu8-lite-input" data-ws-pub="tags" value="${escapeHtml(pubDefaultTags)}" placeholder="例如：斗罗大陆, 全职法师, NAI4.5" />
                        </div>

                        <div class="st-chatu8-lite-field">
                            <label>按角色名关键词筛选打包（可选，留空打包全部角色与服装）</label>
                            <input type="text" class="st-chatu8-lite-input" data-ws-pub="char-filter" placeholder="例如填 【斗3】, 【斗4】 则只打包对应角色及其关联服装" />
                        </div>

                        <div class="st-chatu8-lite-field full-span">
                            <label>配置包简介 / 更新说明</label>
                            <textarea class="st-chatu8-para-demand-input" rows="2" data-ws-pub="desc" placeholder="写明包含的角色范围、适用模型（如 NAI 4.5 / NAI 5）或本次更新内容...">${escapeHtml(pubDefaultDesc)}</textarea>
                        </div>

                        <div class="st-chatu8-lite-field full-span">
                            <label>卡片封面预览图（可直接从现有角色立绘点选一张做封面，或上传本地图片）</label>
                            <div class="st-chatu8-lite-ws-cover-picker">
                                <div class="st-chatu8-lite-ws-cover-thumb" data-role="ws-pub-cover-preview">
                                    ${
                                        activeCoverPreview
                                            ? `<img src="${escapeHtml(activeCoverPreview)}" alt="封面预览" />`
                                            : `<span>暂无封面</span>`
                                    }
                                </div>
                                <div style="flex:1;display:flex;flex-direction:column;gap:6px;min-width:0;">
                                    <select class="st-chatu8-lite-select" data-ws-pub="cover-from-char">
                                        <option value="">🖼️ 从当前角色库点选一张角色立绘作为封面...</option>
                                        ${coverCharCandidates
                                            .map(
                                                (c) =>
                                                    `<option value="${escapeHtml(c.imageId)}">${escapeHtml(c.charName)}</option>`,
                                            )
                                            .join('')}
                                    </select>
                                    <div class="st-chatu8-lite-secret-row" style="flex-wrap:wrap;">
                                        <button type="button" class="st-chatu8-para-mini-btn" data-ws-action="upload-cover">📁 上传本地图片做封面</button>
                                        <button type="button" class="st-chatu8-para-mini-btn" data-ws-action="clear-cover">清除封面</button>
                                        <input type="file" accept="image/*" data-role="ws-cover-file-input" style="display:none;" />
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="st-chatu8-para-options-grid" style="margin-top:8px;padding:8px 10px;">
                        <label class="st-chatu8-para-option"><input type="checkbox" data-ws-mod="nai" checked /><span>包含 NAI 参数与画师串</span></label>
                        <label class="st-chatu8-para-option"><input type="checkbox" data-ws-mod="character" checked /><span>包含角色与服装预设库</span></label>
                        <label class="st-chatu8-para-option"><input type="checkbox" data-ws-mod="llm" checked /><span>包含 LLM 提示词预设</span></label>
                        <label class="st-chatu8-para-option"><input type="checkbox" data-ws-mod="regex" checked /><span>包含正则与插图显示设置</span></label>
                        <label class="st-chatu8-para-option"><input type="checkbox" data-ws-mod="para" checked /><span>包含段落生图配置</span></label>
                        <label class="st-chatu8-para-option"><input type="checkbox" data-ws-opt="scrubUrls" checked /><span>清空自定义反代与 LLM 接口网址（公开工坊推荐勾选）</span></label>
                    </div>

                    <div class="st-chatu8-lite-secret-row" style="margin-top:8px;flex-wrap:wrap;justify-content:space-between;">
                        <select class="st-chatu8-lite-select" data-ws-opt="imgMode" style="max-width:360px;">
                            <option value="compressed" selected>🪶 仅打包每个角色/服装当前选中封面（轻量缩略图 · 推荐）</option>
                            <option value="original">🖼️ 仅打包当前选中封面（无损原图）</option>
                            <option value="none">🚫 不打包预览图（纯文本设定）</option>
                        </select>
                        <button type="button" class="st-chatu8-para-btn primary" data-ws-action="do-publish">
                            <i class="fa-solid fa-rocket"></i>
                            <span>${editingPack ? '🚀 推送更新到云端工坊' : '🚀 一键发布到云端工坊'}</span>
                        </button>
                    </div>
                    <div class="st-chatu8-lite-ws-pub-status" data-role="ws-pub-status" style="display:none;"></div>

                    ${
                        workshopState.packs.length > 0
                            ? `
                        <div class="st-chatu8-lite-ws-manage-list">
                            <div class="st-chatu8-lite-muted" style="margin-bottom:6px;font-weight:600;">📋 已上架配置包管理（点击可载入发新版或从云端下架删除）：</div>
                            ${workshopState.packs
                                .map(
                                    (p) => `
                                <div class="st-chatu8-lite-ws-manage-row">
                                    <span><b>${escapeHtml(p.title)}</b> <code>${escapeHtml(p.id)}</code> · v${escapeHtml(p.version || '1.0.0')}</span>
                                    <div class="st-chatu8-lite-secret-row">
                                        <button type="button" class="st-chatu8-para-mini-btn" data-ws-edit-pack="${escapeHtml(p.id)}">📝 编辑/发新版</button>
                                        <button type="button" class="st-chatu8-para-mini-btn danger-mini" data-ws-del-pack="${escapeHtml(p.id)}">🗑️ 下架删除</button>
                                    </div>
                                </div>
                            `,
                                )
                                .join('')}
                        </div>
                    `
                            : ''
                    }
                </div>
            `
                    : ''
            }

            ${
                workshopState.errorMsg
                    ? `
                <div class="st-chatu8-lite-banner-warn">
                    <span>⚠️ 连接配置工坊失败：${escapeHtml(workshopState.errorMsg)}（可尝试在上方切换「国内镜像加速」或「jsDelivr CDN」后点刷新）</span>
                    <button type="button" class="st-chatu8-para-mini-btn" data-ws-action="refresh">重试</button>
                </div>
            `
                    : workshopState.notInitializedYet || workshopState.packs.length === 0
                        ? `
                <div class="st-chatu8-lite-card" style="text-align:center;padding:28px 16px;">
                    <div style="font-size:32px;margin-bottom:8px;">🏪</div>
                    <div class="st-chatu8-lite-card-title" style="justify-content:center;">当前工坊暂未上架配置包</div>
                    <div class="st-chatu8-lite-card-desc" style="max-width:480px;margin:6px auto 14px;">
                        如果你是仓库作者，点击右上角「<b>🛠️ 作者发布 / 管理</b>」填入 Token 即可直接在插件内一键创建工坊分支并上传首个配置包；上传后所有人打开此页即可直接下载。
                    </div>
                    ${
                        !workshopState.publisherOpen
                            ? `<button type="button" class="st-chatu8-para-btn primary" data-ws-action="toggle-publisher"><i class="fa-solid fa-cloud-arrow-up"></i><span>打开作者发布台上传首个配置包</span></button>`
                            : ''
                    }
                </div>
            `
                        : filteredPacks.length === 0
                            ? `<div class="st-chatu8-lite-card" style="text-align:center;padding:22px;"><span class="st-chatu8-lite-muted">没有找到匹配当前搜索词或标签的配置包</span></div>`
                            : `<div class="st-chatu8-lite-ws-grid">${filteredPacks.map(renderPackCardHtml).join('')}</div>`
            }
        `;

        // --- 顶部工具栏事件绑定 ---
        bodyEl.querySelectorAll('[data-ws-action="refresh"]').forEach((btn) => {
            btn.addEventListener('click', () => renderWorkshopTab({ forceRefresh: true }));
        });

        bodyEl.querySelectorAll('[data-ws-action="toggle-publisher"]').forEach((btn) => {
            btn.addEventListener('click', () => {
                workshopState.publisherOpen = !workshopState.publisherOpen;
                renderWorkshopTab({ forceRefresh: false });
            });
        });

        const searchEl = bodyEl.querySelector('[data-ws-field="search"]');
        searchEl?.addEventListener('input', () => {
            workshopState.searchQuery = searchEl.value;
            const pos = searchEl.selectionStart || searchEl.value.length;
            renderWorkshopTab({ forceRefresh: false }).then(() => {
                const nextSearch = bodyEl.querySelector('[data-ws-field="search"]');
                if (nextSearch) {
                    nextSearch.focus();
                    try {
                        nextSearch.setSelectionRange(pos, pos);
                    } catch {
                        // ignore
                    }
                }
            });
        });

        bodyEl.querySelector('[data-ws-field="route"]')?.addEventListener('change', async (e) => {
            paraSettings.workshopRoute = e.target.value;
            await saveAllSettings();
            await renderWorkshopTab({ forceRefresh: true });
        });

        bodyEl.querySelector('[data-ws-action="apply-repo"]')?.addEventListener('click', async () => {
            const nextRepo = bodyEl.querySelector('[data-ws-field="repo"]')?.value?.trim() || DEFAULT_WORKSHOP_REPO;
            paraSettings.workshopRepo = nextRepo;
            await saveAllSettings();
            await renderWorkshopTab({ forceRefresh: true });
        });

        bodyEl.querySelector('[data-ws-action="reset-repo"]')?.addEventListener('click', async () => {
            paraSettings.workshopRepo = DEFAULT_WORKSHOP_REPO;
            await saveAllSettings();
            await renderWorkshopTab({ forceRefresh: true });
        });

        bodyEl.querySelectorAll('[data-ws-tag]').forEach((btn) => {
            btn.addEventListener('click', () => {
                workshopState.activeTag = btn.dataset.wsTag || 'all';
                renderWorkshopTab({ forceRefresh: false });
            });
        });

        // --- 玩家卡片一键远程下载并应用 ---
        bodyEl.querySelectorAll('[data-ws-open-dl]').forEach((btn) => {
            btn.addEventListener('click', () => {
                workshopState.confirmingDownloadId = btn.dataset.wsOpenDl || '';
                renderWorkshopTab({ forceRefresh: false });
            });
        });

        bodyEl.querySelectorAll('[data-ws-cancel-dl]').forEach((btn) => {
            btn.addEventListener('click', () => {
                workshopState.confirmingDownloadId = '';
                renderWorkshopTab({ forceRefresh: false });
            });
        });

        bodyEl.querySelectorAll('[data-ws-do-dl]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const pid = btn.dataset.wsDoDl;
                const pack = workshopState.packs.find((p) => p.id === pid);
                if (!pack) return;

                const chatu8Target = getChatu8Settings();
                if (!chatu8Target) {
                    toastr.error('未检测到智绘姬配置容器，请先确认已启用 st-chatu8。', '安装失败');
                    return;
                }

                const modeRadio = bodyEl.querySelector(`input[name="ws_merge_mode_${CSS.escape(pid)}"]:checked`);
                const mergeMode = modeRadio?.value === 'replace' ? 'replace' : 'merge';
                const progEl = bodyEl.querySelector(`[data-ws-prog="${CSS.escape(pid)}"]`);
                const cancelBtn = bodyEl.querySelector(`[data-ws-cancel-dl="${CSS.escape(pid)}"]`);

                btn.disabled = true;
                if (cancelBtn) cancelBtn.disabled = true;
                if (progEl) {
                    progEl.style.display = 'block';
                    progEl.textContent = '⏳ 正在连接云端拉取配置包...';
                }

                try {
                    const downloadedBundle = await downloadWorkshopPackFull({
                        packEntry: pack,
                        repoSpecInput: repoSpecStr,
                        routeMode,
                        onProgress: ({ label }) => {
                            if (progEl) progEl.textContent = `⬇️ ${label}`;
                            btn.textContent = label;
                        },
                    });

                    const cleanIncoming = JSON.parse(JSON.stringify(downloadedBundle.chatu8Settings || {}));
                    delete cleanIncoming.configImageStorage;
                    delete cleanIncoming.jiuguanStorage;
                    delete cleanIncoming.logState;

                    if (
                        mergeMode === 'replace' &&
                        chatu8Target.configImageStorage &&
                        typeof chatu8Target.configImageStorage === 'object'
                    ) {
                        for (const k of Object.keys(chatu8Target.configImageStorage)) {
                            if (k.startsWith('cfgimg_')) {
                                delete chatu8Target.configImageStorage[k];
                            }
                        }
                    }

                    mergeImportedChatu8Config(chatu8Target, cleanIncoming, { mergeMode });
                    normalizeChatu8PresetPhotoFields(chatu8Target, { pruneToActiveOnly: false });
                    chatu8Target.mode = 'novelai';

                    const imagesMap = downloadedBundle.configImages || {};
                    const imgTotal = Object.keys(imagesMap).length;
                    let restoredCount = 0;
                    if (imgTotal > 0) {
                        restoredCount = await restoreChatu8ConfigImages(imagesMap, chatu8Target, {
                            onProgress: (done, total) => {
                                const txt = `正在写入预览图 (${done} / ${total})...`;
                                if (progEl) progEl.textContent = `🖼️ ${txt}`;
                                btn.textContent = txt;
                            },
                        });
                    }

                    if (
                        downloadedBundle.paragraphDrawSettings &&
                        typeof downloadedBundle.paragraphDrawSettings === 'object'
                    ) {
                        for (const [k, v] of Object.entries(downloadedBundle.paragraphDrawSettings)) {
                            if (
                                v !== undefined &&
                                k !== 'installedWorkshopPacks' &&
                                k !== 'workshopRepo' &&
                                k !== 'workshopRoute'
                            ) {
                                paraSettings[k] = v;
                            }
                        }
                    }

                    if (!paraSettings.installedWorkshopPacks || typeof paraSettings.installedWorkshopPacks !== 'object') {
                        paraSettings.installedWorkshopPacks = {};
                    }
                    paraSettings.installedWorkshopPacks[pid] = {
                        version: pack.version || '1.0.0',
                        updatedAt: pack.updatedAt || '',
                        installedAt: new Date().toISOString(),
                        title: pack.title || pid,
                    };

                    if (progEl) progEl.textContent = '💾 正在保存配置到酒馆...';
                    btn.textContent = '正在保存配置...';
                    await Promise.race([
                        saveAllSettings(true),
                        delay(10000).then(() => saveAllSettings(false)),
                    ]);

                    toastr.success(
                        `已成功安装「${pack.title}」${restoredCount > 0 ? `（含 ${restoredCount} 张预览立绘）` : ''}，即将自动刷新生效！`,
                        '🎉 工坊配置包安装完成',
                    );
                    setTimeout(() => location.reload(), 900);
                } catch (err) {
                    console.error('[st-chatu8-lite] 下载安装工坊配置包失败:', err);
                    toastr.error(err?.message || String(err), '下载或安装失败');
                    if (progEl) progEl.textContent = `❌ 失败：${err?.message || String(err)}`;
                    btn.disabled = false;
                    if (cancelBtn) cancelBtn.disabled = false;
                    btn.innerHTML = '<i class="fa-solid fa-cloud-arrow-down"></i><span>重试下载并应用</span>';
                }
            });
        });

        // --- 作者发布管理台交互 ---
        if (!workshopState.publisherOpen) return;

        const tokenInputEl = bodyEl.querySelector('[data-ws-pub="token"]');
        tokenInputEl?.addEventListener('change', () => {
            try {
                const v = tokenInputEl.value.trim();
                if (v) localStorage.setItem(WORKSHOP_GH_TOKEN_STORAGE_KEY, v);
                else localStorage.removeItem(WORKSHOP_GH_TOKEN_STORAGE_KEY);
            } catch {
                // ignore
            }
        });

        bodyEl.querySelector('[data-ws-action="toggle-gh-token"]')?.addEventListener('click', (e) => {
            if (!tokenInputEl) return;
            tokenInputEl.type = tokenInputEl.type === 'password' ? 'text' : 'password';
            e.currentTarget.textContent = tokenInputEl.type === 'password' ? '显示' : '隐藏';
        });

        bodyEl.querySelector('[data-ws-action="verify-gh-token"]')?.addEventListener('click', async (e) => {
            const vBtn = e.currentTarget;
            const pat = tokenInputEl?.value?.trim() || '';
            const orig = vBtn.textContent;
            vBtn.disabled = true;
            vBtn.textContent = '验证中...';
            try {
                if (pat) localStorage.setItem(WORKSHOP_GH_TOKEN_STORAGE_KEY, pat);
                const info = await verifyGithubWorkshopToken({ repoSlug: repoSpecStr, token: pat });
                toastr.success(`已成功连接仓库 ${info.fullName}（具备写入发布权限）！`, '✅ Token 验证通过');
            } catch (err) {
                toastr.error(err?.message || String(err), 'Token 验证失败');
            } finally {
                vBtn.disabled = false;
                vBtn.textContent = orig;
            }
        });

        bodyEl.querySelector('[data-ws-pub="edit-target"]')?.addEventListener('change', (e) => {
            workshopState.editingPackId = e.target.value || '';
            workshopState.customCoverDataUrl = '';
            renderWorkshopTab({ forceRefresh: false });
        });

        bodyEl.querySelectorAll('[data-ws-edit-pack]').forEach((btn) => {
            btn.addEventListener('click', () => {
                workshopState.editingPackId = btn.dataset.wsEditPack || '';
                workshopState.customCoverDataUrl = '';
                renderWorkshopTab({ forceRefresh: false });
            });
        });

        const refreshCoverThumbDom = (src) => {
            const box = bodyEl.querySelector('[data-role="ws-pub-cover-preview"]');
            if (!box) return;
            box.innerHTML = src ? `<img src="${escapeHtml(src)}" alt="封面预览" />` : '<span>暂无封面</span>';
        };

        bodyEl.querySelector('[data-ws-pub="cover-from-char"]')?.addEventListener('change', async (e) => {
            const imgId = e.target.value;
            if (!imgId) return;
            const map = await exportChatu8ConfigImages([imgId], getChatu8Settings());
            if (map[imgId]) {
                const thumb = await compressImageDataUrlForShare(map[imgId], { maxSide: 400, quality: 0.76 });
                workshopState.customCoverDataUrl = thumb;
                refreshCoverThumbDom(thumb);
            }
        });

        const coverFileInput = bodyEl.querySelector('[data-role="ws-cover-file-input"]');
        bodyEl.querySelector('[data-ws-action="upload-cover"]')?.addEventListener('click', () => {
            if (coverFileInput) {
                coverFileInput.value = '';
                coverFileInput.click();
            }
        });
        coverFileInput?.addEventListener('change', async () => {
            const file = coverFileInput.files?.[0];
            if (!file) return;
            const rawUrl = await rawBinaryToDataUrl(file, file.type || 'image/png');
            if (rawUrl) {
                const thumb = await compressImageDataUrlForShare(rawUrl, { maxSide: 400, quality: 0.76 });
                workshopState.customCoverDataUrl = thumb;
                refreshCoverThumbDom(thumb);
            }
        });

        bodyEl.querySelector('[data-ws-action="clear-cover"]')?.addEventListener('click', () => {
            workshopState.customCoverDataUrl = '';
            if (editingPack) editingPack.coverDataUrl = '';
            refreshCoverThumbDom('');
        });

        bodyEl.querySelector('[data-ws-action="do-publish"]')?.addEventListener('click', async (e) => {
            const pubBtn = e.currentTarget;
            const statusBox = bodyEl.querySelector('[data-role="ws-pub-status"]');
            const pat = tokenInputEl?.value?.trim() || '';
            const title = bodyEl.querySelector('[data-ws-pub="title"]')?.value?.trim() || '';
            const customId = bodyEl.querySelector('[data-ws-pub="id"]')?.value?.trim() || '';
            const version = bodyEl.querySelector('[data-ws-pub="version"]')?.value?.trim() || '1.0.0';
            const author = bodyEl.querySelector('[data-ws-pub="author"]')?.value?.trim() || '';
            const tags = bodyEl.querySelector('[data-ws-pub="tags"]')?.value?.trim() || '';
            const charFilter = bodyEl.querySelector('[data-ws-pub="char-filter"]')?.value?.trim() || '';
            const description = bodyEl.querySelector('[data-ws-pub="desc"]')?.value?.trim() || '';

            if (!pat) {
                toastr.warning('请先填写你的 GitHub Personal Access Token', '缺少 Token');
                tokenInputEl?.focus();
                return;
            }
            if (!title) {
                toastr.warning('请填写配置包标题', '缺少标题');
                bodyEl.querySelector('[data-ws-pub="title"]')?.focus();
                return;
            }

            try {
                localStorage.setItem(WORKSHOP_GH_TOKEN_STORAGE_KEY, pat);
            } catch {
                // ignore
            }

            const rawChatu8 = getChatu8Settings();
            if (!rawChatu8) {
                toastr.error('未读取到智绘姬配置数据', '发布失败');
                return;
            }

            const includeModules = {
                nai: Boolean(bodyEl.querySelector('[data-ws-mod="nai"]')?.checked),
                character: Boolean(bodyEl.querySelector('[data-ws-mod="character"]')?.checked),
                llm: Boolean(bodyEl.querySelector('[data-ws-mod="llm"]')?.checked),
                regex: Boolean(bodyEl.querySelector('[data-ws-mod="regex"]')?.checked),
                para: Boolean(bodyEl.querySelector('[data-ws-mod="para"]')?.checked),
            };
            const scrubUrls = Boolean(bodyEl.querySelector('[data-ws-opt="scrubUrls"]')?.checked);
            const imgMode = bodyEl.querySelector('[data-ws-opt="imgMode"]')?.value || 'compressed';

            const origHtml = pubBtn.innerHTML;
            pubBtn.disabled = true;
            const showProg = (msg) => {
                pubBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i><span>${escapeHtml(msg)}</span>`;
                if (statusBox) {
                    statusBox.style.display = 'block';
                    statusBox.textContent = `⏳ ${msg}`;
                }
            };

            try {
                showProg('正在执行四层密钥脱敏...');
                const liveSecrets = await collectLiveSecretsFromBackend();
                liveSecrets.push(pat);
                const { sanitized } = sanitizeChatu8ConfigForShare(rawChatu8, {
                    liveSecrets,
                    scrubCustomUrls: scrubUrls,
                    stripHeavyMedia: imgMode === 'none',
                    includeModules,
                });

                if (charFilter) {
                    filterSanitizedConfigByCharacterKeywords(sanitized, charFilter);
                }

                let configImages = {};
                if (imgMode !== 'none') {
                    const refIds = collectReferencedConfigImageIds(sanitized, {
                        activeOnly: true,
                        mutatePrune: true,
                    });
                    if (refIds.size > 0) {
                        let done = 0;
                        const total = refIds.size;
                        configImages = await exportChatu8ConfigImages(refIds, rawChatu8, {
                            transformEach: async (dataUrl) => {
                                done++;
                                if (done === 1 || done % 10 === 0 || done === total) {
                                    showProg(`正在提取与压缩预览图 (${done} / ${total})...`);
                                    await delay(0);
                                }
                                return imgMode === 'compressed'
                                    ? await compressImageDataUrlForShare(dataUrl, { maxSide: 600, quality: 0.78 })
                                    : dataUrl;
                            },
                        });
                    }
                } else {
                    normalizeChatu8PresetPhotoFields(sanitized, { pruneToActiveOnly: false });
                }

                // 若作者未手选封面，自动取第一张角色预览图压缩做卡片封面
                let finalCover = activeCoverPreview;
                if (!finalCover) {
                    const firstImgData = Object.values(configImages)[0];
                    if (firstImgData) {
                        finalCover = await compressImageDataUrlForShare(firstImgData, {
                            maxSide: 380,
                            quality: 0.74,
                        });
                    }
                }

                const paraPayload = includeModules.para
                    ? JSON.parse(JSON.stringify(getParaSettings() || {}))
                    : null;
                if (paraPayload) {
                    delete paraPayload.installedWorkshopPacks;
                }

                const pubRes = await publishPackToGithubWorkshop({
                    repoSlug: repoSpecStr,
                    branch: parseWorkshopRepoSpec(repoSpecStr).branch || DEFAULT_WORKSHOP_BRANCH,
                    token: pat,
                    packMetaInput: {
                        id: customId || title,
                        title,
                        version,
                        author,
                        description,
                        tags,
                        coverDataUrl: finalCover,
                    },
                    sanitizedChatu8: sanitized,
                    configImages,
                    paragraphDrawSettings: paraPayload,
                    onProgress: showProg,
                });

                workshopState.packs = pubRes.packs;
                workshopState.notInitializedYet = false;
                workshopState.editingPackId = '';
                workshopState.customCoverDataUrl = '';

                toastr.success(
                    `「${pubRes.packEntry.title} (v${pubRes.packEntry.version})」已成功上架云端工坊！别人打开工坊即可一键下载。`,
                    '🎉 发布成功',
                    { timeOut: 6500 },
                );
                await renderWorkshopTab({ forceRefresh: false });
            } catch (err) {
                console.error('[st-chatu8-lite] 发布配置包到 GitHub 工坊失败:', err);
                toastr.error(err?.message || String(err), '发布失败');
                if (statusBox) {
                    statusBox.style.display = 'block';
                    statusBox.textContent = `❌ 发布失败：${err?.message || String(err)}`;
                }
                pubBtn.disabled = false;
                pubBtn.innerHTML = origHtml;
            }
        });

        bodyEl.querySelectorAll('[data-ws-del-pack]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const pid = btn.dataset.wsDelPack;
                const target = workshopState.packs.find((p) => p.id === pid);
                const pat = tokenInputEl?.value?.trim() || '';
                if (!pat) {
                    toastr.warning('请先在上方填写 GitHub Token 再执行下架删除', '缺少 Token');
                    tokenInputEl?.focus();
                    return;
                }
                if (!window.confirm(`确定要从云端工坊永久下架并删除「${target?.title || pid}」吗？`)) {
                    return;
                }
                btn.disabled = true;
                btn.textContent = '删除中...';
                try {
                    const res = await deletePackFromGithubWorkshop({
                        repoSlug: repoSpecStr,
                        branch: parseWorkshopRepoSpec(repoSpecStr).branch || DEFAULT_WORKSHOP_BRANCH,
                        token: pat,
                        packId: pid,
                    });
                    workshopState.packs = res.packs;
                    if (workshopState.editingPackId === pid) {
                        workshopState.editingPackId = '';
                    }
                    toastr.success(`已从云端工坊下架「${target?.title || pid}」`, '🗑️ 已下架');
                    await renderWorkshopTab({ forceRefresh: false });
                } catch (err) {
                    toastr.error(err?.message || String(err), '下架失败');
                    btn.disabled = false;
                    btn.textContent = '🗑️ 下架删除';
                }
            });
        });
    }

    async function renderActiveTab() {
        stopCharLiveSync();
        if (currentTab !== 'cache') {
            revokeCacheThumbUrls();
        }
        bodyEl.innerHTML = '<div class="st-chatu8-lite-loading"><i class="fa-solid fa-spinner fa-spin"></i> 正在同步智绘姬参数...</div>';
        try {
            if (currentTab === 'quickstart') {
                await renderQuickstartTab();
            } else if (currentTab === 'workshop') {
                await renderWorkshopTab();
            } else if (currentTab === 'nai') {
                await renderNaiTab();
            } else if (currentTab === 'character') {
                await renderCharacterTab();
            } else if (currentTab === 'llm') {
                await renderLlmTab();
            } else if (currentTab === 'regex') {
                await renderRegexTab();
            } else if (currentTab === 'cache') {
                await renderImageCacheTab();
            }
            await refreshFooterStatus();
        } catch (err) {
            console.error('[st-chatu8-lite] 渲染极简前端页签异常:', err);
            bodyEl.innerHTML = `<div class="st-chatu8-lite-card">读取智绘姬面板时遇到异常：${escapeHtml(err?.message || String(err))}</div>`;
        }
    }

    modal.querySelectorAll('.st-chatu8-lite-tab').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === currentTab);
    });
    renderActiveTab().then(() => {
        if (triggerFileImport) {
            fileInputEl.value = '';
            fileInputEl.click();
        }
    });
}