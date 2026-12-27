// ============================================================================
// 智绘姬·NAI 极简前端 & 群友脱敏配置分享模块 (lite-hub.js)
// 无侵入式转接 st-chatu8：仅暴露「快速上手/分享包 · NAI绘图 · 角色服装 · LLM · 正则触发」五大核心板块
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

// 2. 自定义接口网址 / 反代地址属性名匹配（可选脱敏，导入时若为空绝不覆盖群友本地网址）
const URL_KEY_NAME_RE = /(?:api[_-]?url|base[_-]?url|other[_-]?site|novelaiOtherSite|proxy[_-]?url|cloudQueueUrl|sdUrl|comfyuiUrl|runninghub.*url|banana.*url)/i;

// 3. 非 NAI 绘图的第三方后端地址属性（导出分享包时顺手清空作者本地 SD/ComfyUI 局域网地址）
const NON_NAI_ENDPOINT_KEY_RE = /^(sdUrl|comfyuiUrl|runninghub.*url|st[-_]chatu8[-_]banana[-_]api[-_]url)$/i;

// 4. 常见真实 API Token 值特征匹配（即便存在未知键名或自定义 Header 字符串中也会被强制抹除）
const TOKEN_VALUE_PATTERNS = [
    /\bpst-[A-Za-z0-9_-]{12,}\b/g,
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

    // 剥离作者本地酒馆服务端图片路径映射表（本地 /user/images/... 路径在群友电脑上不存在，且会阻断智绘姬回退读取 IndexedDB）
    delete clone.configImageStorage;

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
 * 将群友导入的分享包安全合并进本地智绘姬配置（严格保留群友本地已填好的密钥与非空反代地址）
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

    mergeNode(targetChatu8Settings, incomingChatu8Settings, 0);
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
            if (!contentEl.querySelector(sentinel)) {
                const navBtn = root.querySelector(`.st-chatu8-nav [data-tab="${tabName}"]`);
                if (navBtn) {
                    navBtn.click();
                }

                const deadline = Date.now() + 1800;
                while (Date.now() < deadline) {
                    if (contentEl.querySelector(sentinel)) break;
                    await delay(22);
                }
                await delay(35);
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
        return `<div class="st-chatu8-lite-tag-empty">暂无已启用${noun}，从上方下拉点选或输入名称即可生成${noun}格子</div>`;
    }
    const iconCls = itemKind === 'outfit' ? 'fa-shirt' : 'fa-user';
    const kindCls = itemKind === 'outfit' ? 'is-outfit' : '';
    return items
        .map(
            (name, idx) => `
            <div class="st-chatu8-lite-tag-box ${kindCls}">
                <div class="st-chatu8-lite-tag-box-main" title="${escapeHtml(name)}">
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

/**
 * 点击角色/服装预览图放大查看全尺寸大图
 */
function openPhotoLightbox(src, title = '预览图') {
    if (!src) return;
    const existing = document.querySelector('.st-chatu8-lite-lightbox');
    if (existing) existing.remove();

    const box = document.createElement('div');
    box.className = 'st-chatu8-lite-lightbox';
    box.innerHTML = `
        <div class="st-chatu8-lite-lightbox-inner">
            <img src="${escapeHtml(src)}" alt="${escapeHtml(title)}" />
            <div class="st-chatu8-lite-lightbox-caption">${escapeHtml(title)}（点击任意处关闭）</div>
        </div>
    `;
    box.addEventListener('click', () => box.remove());
    document.body.appendChild(box);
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
 * 收集脱敏后配置中引用的全部角色预览图、服装预览图与画师串预设预览图 ID
 */
export function collectReferencedConfigImageIds(sanitizedConfig) {
    const ids = new Set();
    if (!sanitizedConfig || typeof sanitizedConfig !== 'object') return ids;

    const addId = (candidate) => {
        if (typeof candidate !== 'string') return;
        const trimmed = candidate.trim();
        if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('cfgfile_')) return;
        ids.add(trimmed);
    };

    // 1. 显式提取角色预设预览图 (photoMedia / photoImageIds / selectedPhotoId / avatarId)
    const charPresets = sanitizedConfig.characterPresets;
    if (charPresets && typeof charPresets === 'object') {
        for (const preset of Object.values(charPresets)) {
            if (!preset || typeof preset !== 'object') continue;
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

    // 2. 显式提取服装预设预览图 (photoImageIds / photoImageId)
    const outfitPresets = sanitizedConfig.outfitPresets;
    if (outfitPresets && typeof outfitPresets === 'object') {
        for (const preset of Object.values(outfitPresets)) {
            if (!preset || typeof preset !== 'object') continue;
            if (Array.isArray(preset.photoImageIds)) {
                preset.photoImageIds.forEach(addId);
            }
            addId(preset.photoImageId);
        }
    }

    // 3. 显式提取画师串预设预览图 (yushe[*].previewImageId)
    const yushePresets = sanitizedConfig.yushe;
    if (yushePresets && typeof yushePresets === 'object') {
        for (const preset of Object.values(yushePresets)) {
            if (preset && typeof preset === 'object') {
                addId(preset.previewImageId);
            }
        }
    }

    // 4. 递归兜底扫描所有其余 cfgimg_* 引用（如配置档案或其他图像槽位）
    const scanTree = (node) => {
        if (!node) return;
        if (typeof node === 'string') {
            const t = node.trim();
            if (CFG_IMG_ID_RE.test(t)) ids.add(t);
            return;
        }
        if (Array.isArray(node)) {
            node.forEach(scanTree);
            return;
        }
        if (typeof node === 'object') {
            for (const [k, v] of Object.entries(node)) {
                if (k === 'configImageStorage') continue;
                scanTree(v);
            }
        }
    };
    scanTree(sanitizedConfig);

    return ids;
}

function openChatu8ImageDB() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined' || !indexedDB) {
            reject(new Error('IndexedDB 不可用'));
            return;
        }
        const req = indexedDB.open(CHATU8_IMG_DB_NAME, CHATU8_IMG_DB_VERSION);
        req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(CHATU8_IMG_STORE_NAME)) {
                db.createObjectStore(CHATU8_IMG_STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onsuccess = (ev) => resolve(ev.target.result);
        req.onerror = () => {
            // 若未来智绘姬升级了更高版本的 IndexedDB，无版本号打开当前最高版本
            const fallbackReq = indexedDB.open(CHATU8_IMG_DB_NAME);
            fallbackReq.onsuccess = (ev2) => resolve(ev2.target.result);
            fallbackReq.onerror = (ev2) => reject(ev2.target.error);
        };
    });
}

async function rawBinaryToDataUrl(rawData, mimeType = 'image/png') {
    if (!rawData) return null;
    if (typeof rawData === 'string') {
        const trimmed = rawData.trim();
        if (!trimmed) return null;
        return trimmed.startsWith('data:') ? trimmed : `data:${mimeType};base64,${trimmed}`;
    }

    let blob = null;
    if (typeof Blob !== 'undefined' && rawData instanceof Blob) {
        blob = rawData.type ? rawData : new Blob([rawData], { type: mimeType });
    } else if (rawData instanceof ArrayBuffer || ArrayBuffer.isView(rawData)) {
        const buf = rawData instanceof ArrayBuffer
            ? rawData
            : rawData.buffer.slice(rawData.byteOffset, rawData.byteOffset + rawData.byteLength);
        if (typeof Blob !== 'undefined' && typeof FileReader !== 'undefined') {
            blob = new Blob([buf], { type: mimeType });
        } else if (typeof Buffer !== 'undefined') {
            return `data:${mimeType};base64,${Buffer.from(buf).toString('base64')}`;
        }
    }

    if (!blob) return null;
    if (typeof FileReader !== 'undefined') {
        return await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }
    if (typeof Buffer !== 'undefined') {
        const ab = await blob.arrayBuffer();
        return `data:${blob.type || mimeType};base64,${Buffer.from(ab).toString('base64')}`;
    }
    return null;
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

    let arrayBuffer = null;
    if (typeof atob === 'function') {
        const bin = atob(b64);
        const len = bin.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        arrayBuffer = bytes.buffer;
    } else if (typeof Buffer !== 'undefined') {
        const buf = Buffer.from(b64, 'base64');
        arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    }

    if (!arrayBuffer || arrayBuffer.byteLength === 0) return null;
    const ext = ((mimeType.split('/')[1] || 'png').split('+')[0]).replace(/[^a-z0-9]/gi, '') || 'png';
    return {
        arrayBuffer,
        mimeType,
        ext,
        size: arrayBuffer.byteLength,
    };
}

/**
 * 从智绘姬服务端路径 (configImageStorage) 或 IndexedDB (chatu8_config_images) 批量导出预览图 Base64
 */
export async function exportChatu8ConfigImages(imageIds, rawChatu8Settings) {
    const out = {};
    const idList = [...imageIds];
    if (!idList.length) return out;

    const serverMap = rawChatu8Settings?.configImageStorage || {};
    const remainingForIdb = [];

    // 1. 优先尝试从酒馆服务端配置图片路径读取（若作者开启了“缓存图片到酒馆”）
    for (const id of idList) {
        const serverEntry = serverMap?.[id];
        if (serverEntry?.path && typeof fetch === 'function') {
            try {
                const res = await fetch(serverEntry.path);
                if (res.ok) {
                    const blob = await res.blob();
                    const kind = serverEntry.kind || (id.startsWith('cfgfile_') ? 'audio' : 'image');
                    if (kind !== 'audio') {
                        const dataUrl = await rawBinaryToDataUrl(blob, serverEntry.mimeType || blob.type || 'image/png');
                        if (dataUrl) {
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

    // 2. 从 IndexedDB chatu8_config_images -> config_images 批量读取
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
                    !(entry.data instanceof ArrayBuffer) &&
                    !ArrayBuffer.isView(entry.data) &&
                    'data' in entry.data
                ) {
                    target = entry.data;
                }

                const kind = target.kind || entry.kind || (id.startsWith('cfgfile_') ? 'audio' : 'image');
                if (kind === 'audio') continue;

                const mimeType = target.mimeType || entry.mimeType || 'image/png';
                const rawData = target.data !== undefined ? target.data : entry.data;
                const dataUrl = await rawBinaryToDataUrl(rawData, mimeType);
                if (dataUrl) {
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
 * 将分享包内携带的预览图批量还原至群友本地 IndexedDB (chatu8_config_images -> config_images)
 */
export async function restoreChatu8ConfigImages(imagesMap, targetChatu8Settings) {
    if (!imagesMap || typeof imagesMap !== 'object') return 0;
    const entries = Object.entries(imagesMap).filter(([id, val]) => id && typeof val === 'string' && val.trim());
    if (!entries.length) return 0;

    const prepared = [];
    for (const [id, dataUrl] of entries) {
        try {
            const payload = dataUrlToImageRecordPayload(dataUrl);
            if (!payload) continue;
            prepared.push({
                id,
                data: payload.arrayBuffer,
                kind: 'image',
                mimeType: payload.mimeType,
                fileName: `${id}.${payload.ext}`,
                size: payload.size,
                date: Date.now(),
            });
        } catch (err) {
            console.warn(`[st-chatu8-lite] 解析导入预览图 ${id} 失败:`, err);
        }
    }

    if (!prepared.length) return 0;

    let db = null;
    let writtenCount = 0;
    try {
        db = await openChatu8ImageDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction([CHATU8_IMG_STORE_NAME], 'readwrite');
            const store = tx.objectStore(CHATU8_IMG_STORE_NAME);
            for (const rec of prepared) {
                store.put(rec);
                writtenCount++;
            }
            tx.oncomplete = () => resolve();
            tx.onerror = (ev) => reject(ev.target.error);
            tx.onabort = (ev) => reject(ev.target.error || new Error('IndexedDB 写入事务中断'));
        });

        // 若目标配置中残留有失效的服务端路径记录，清理对应条目以确保智绘姬读取 IndexedDB 中的新图
        const serverStorage = targetChatu8Settings?.configImageStorage;
        if (serverStorage && typeof serverStorage === 'object') {
            for (const rec of prepared) {
                const existingServer = serverStorage[rec.id];
                if (existingServer?.path && typeof fetch === 'function') {
                    const ok = await fetch(existingServer.path, { method: 'HEAD' })
                        .then((r) => r.ok)
                        .catch(() => false);
                    if (!ok) {
                        delete serverStorage[rec.id];
                    }
                }
            }
        }
    } catch (err) {
        console.error('[st-chatu8-lite] 写入预览图到 IndexedDB 失败:', err);
        writtenCount = 0;
    } finally {
        try {
            db?.close();
        } catch {
            // ignore
        }
    }

    return writtenCount;
}

export async function exportDesensitizedBundle({
    getChatu8Settings,
    getParaSettings,
    pluginVersion = '1.2.7',
    scrubCustomUrls = false,
    stripHeavyMedia = false,
    includeModules = { nai: true, character: true, llm: true, regex: true, para: true },
    shareNote = '',
}) {
    const rawChatu8 = getChatu8Settings();
    if (!rawChatu8 || typeof rawChatu8 !== 'object') {
        toastr.error('未读取到智绘姬 (st-chatu8) 配置数据，请确认智绘姬已安装启用。', '智绘姬·NAI 极简前端');
        return null;
    }

    const liveSecrets = await collectLiveSecretsFromBackend();
    const { sanitized, stats } = sanitizeChatu8ConfigForShare(rawChatu8, {
        liveSecrets,
        scrubCustomUrls,
        stripHeavyMedia,
        includeModules,
    });

    // 从智绘姬 IndexedDB (chatu8_config_images) 或酒馆服务端读取角色/服装/画师串预览图打包进分享包
    let configImages = {};
    if (!stripHeavyMedia) {
        const referencedImageIds = collectReferencedConfigImageIds(sanitized);
        if (referencedImageIds.size > 0) {
            configImages = await exportChatu8ConfigImages(referencedImageIds, rawChatu8);
        }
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
        },
        chatu8Settings: sanitized,
        configImages,
        paragraphDrawSettings: includeModules.para ? JSON.parse(JSON.stringify(getParaSettings() || {})) : null,
    };

    const jsonText = JSON.stringify(bundle, null, 2);
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const filename = `智绘姬NAI群友分享包_${dateTag}.json`;

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);

    const imgTip = stripHeavyMedia
        ? '（已按勾选跳过预览图）'
        : `，并打包 ${exportedImageCount} 张角色/服装/画风预览图`;
    toastr.success(
        `已自动剥离 ${stats.scrubbedSecretCount} 处密钥字段${imgTip}，文件已开始下载！`,
        '📦 脱敏配置包导出成功',
        { timeOut: 6500 },
    );

    return { filename, stats, exportedImageCount, sizeBytes: blob.size };
}

// ============================================================================
// UI 主体：智绘姬·NAI 极简工作台弹窗
// ============================================================================

export function openChatu8LiteHub({
    initialTab = 'quickstart',
    triggerFileImport = false,
    pluginVersion = '1.2.7',
    getChatu8Settings,
    getParaSettings,
    saveAllSettings,
    syncParaSettingsUI,
    applyNavFilterClass,
    bindOverlayVisualViewport,
}) {
    const existing = document.querySelector('.st-chatu8-lite-overlay');
    if (existing) existing.remove();

    let currentTab = initialTab;
    let currentCharSubTab = 'char'; // 'char' | 'outfit' | 'enable'
    let pendingImportBundle = null;
    let charLiveSyncTimer = null;
    let naiLiveSyncTimer = null;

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
            <button type="button" class="st-chatu8-lite-tab active" data-tab="quickstart">🚀 快速上手 &amp; 分享包</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="nai">🎨 NAI 绘图</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="character">👥 角色与服装</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="llm">🤖 LLM 生词</button>
            <button type="button" class="st-chatu8-lite-tab" data-tab="regex">🧹 正则与触发</button>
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
    // Tab 1: 🚀 快速上手 & 脱敏分享包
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
            });
        }

        const hasNaiKey = naiKey.trim().length >= 8;
        const hasLlmKey = llmKey.trim().length >= 6;
        const paraSettings = getParaSettings();

        bodyEl.innerHTML = `
            <div class="st-chatu8-lite-card highlight-card">
                <div class="st-chatu8-lite-card-head">
                    <div>
                        <div class="st-chatu8-lite-card-title">📥 群友一键导入大佬配置包</div>
                        <div class="st-chatu8-lite-card-desc">导入群内分享的 <code>.json</code> 配置（画风串、角色预览图与服装、LLM 预设与正则一步到位，自动保护你本地填好的密钥不被清空）</div>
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
                        <label>当前 LLM 配置档案</label>
                        <select class="st-chatu8-lite-select" data-field="qs-llm-profile">
                            ${renderOptionsHtml(llmProfile, '默认档案')}
                        </select>
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>LLM 模型名称（如 <code>claude-sonnet-4-5</code> / <code>gemini-2.5-pro</code>）</label>
                        <input type="text" class="st-chatu8-lite-input" data-field="qs-llm-model" value="${escapeHtml(llmModel)}" placeholder="输入或去「LLM 生词」页拉取模型列表" />
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>LLM 接口地址（OpenAI 兼容 Base URL，通常以 <code>/v1</code> 结尾）</label>
                        <input type="text" class="st-chatu8-lite-input" data-field="qs-llm-url" value="${escapeHtml(llmUrl)}" placeholder="例如 https://api.openai.com/v1" />
                    </div>

                    <div class="st-chatu8-lite-field">
                        <label>LLM API 密钥（<code>sk-...</code>）</label>
                        <div class="st-chatu8-lite-secret-row">
                            <input type="password" class="st-chatu8-lite-input" data-field="qs-llm-key" value="${escapeHtml(llmKey)}" placeholder="粘贴你的 LLM API Key" autocomplete="off" />
                            <button type="button" class="st-chatu8-para-mini-btn" data-action="toggle-pwd" data-target="qs-llm-key">显示</button>
                        </div>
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
                        <div class="st-chatu8-lite-card-title">📦 一键导出群友分享包（自动脱敏 · 不含任何密钥）</div>
                        <div class="st-chatu8-lite-card-desc">专为发群分享设计：四层递归扫描自动剥离 NAI Token、LLM API Key、Bearer Header 与 Vertex 凭据，绝不漏号</div>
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
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-exp-opt="stripHeavyMedia" />
                        <span>剔除角色/服装/画风预览图（默认不勾，自动从数据库打包全部预览立绘）</span>
                    </label>
                    <label class="st-chatu8-para-option" style="grid-column: 1 / -1;">
                        <input type="checkbox" data-exp-opt="scrubCustomUrls" />
                        <span>同时清空自定义反代/LLM 接口网址（私人自建反代建议勾选；公共接口不勾选可让群友免填网址只填 Key）</span>
                    </label>
                </div>

                <div class="st-chatu8-lite-secret-row" style="margin-top:6px;">
                    <input type="text" class="st-chatu8-lite-input" data-field="exp-note" placeholder="可选：写一句给群友的配置说明（例如：斗罗/全职国漫风 NAI4.5 预设 + 主角团立绘与服装）" />
                    <button type="button" class="st-chatu8-para-btn cancel" data-action="do-export-share">
                        <i class="fa-solid fa-box-archive"></i>
                        <span>导出脱敏分享包 (.json)</span>
                    </button>
                </div>
            </div>

            <div class="st-chatu8-lite-card">
                <div class="st-chatu8-lite-row-between">
                    <div>
                        <div class="st-chatu8-lite-card-title">✨ 界面精简增强</div>
                        <div class="st-chatu8-lite-card-desc">即使打开原版智绘姬后台，也自动隐藏 SD / ComfyUI / RunningHub / 视频 / Banana 等无关页签</div>
                    </div>
                    <label class="st-chatu8-para-option">
                        <input type="checkbox" data-field="hide-complex-tabs" ${paraSettings.hideComplexChatu8Tabs ? 'checked' : ''} />
                        <span>隐藏原版非 NAI 页签</span>
                    </label>
                </div>
            </div>
        `;

        bindPasswordToggles(bodyEl);

        bodyEl.querySelector('[data-field="qs-llm-profile"]')?.addEventListener('change', async (e) => {
            const val = e.target.value;
            await withChatu8BackendTab('llm', async () => {
                writeInput('ch-llm_profile_select', val);
                await delay(60);
                bodyEl.querySelector('[data-field="qs-llm-url"]').value = String(readInput('ch-llm_api_url', ''));
                bodyEl.querySelector('[data-field="qs-llm-key"]').value = String(readInput('ch-llm_api_key', ''));
                bodyEl.querySelector('[data-field="qs-llm-model"]').value = String(readInput('ch-llm_model_input', ''));
            });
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
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>正在打包配置与预览图...</span>';
            try {
                const includeModules = {
                    nai: bodyEl.querySelector('[data-exp-mod="nai"]').checked,
                    character: bodyEl.querySelector('[data-exp-mod="character"]').checked,
                    llm: bodyEl.querySelector('[data-exp-mod="llm"]').checked,
                    regex: bodyEl.querySelector('[data-exp-mod="regex"]').checked,
                    para: bodyEl.querySelector('[data-exp-mod="para"]').checked,
                };
                const stripHeavyMedia = bodyEl.querySelector('[data-exp-opt="stripHeavyMedia"]').checked;
                const scrubCustomUrls = bodyEl.querySelector('[data-exp-opt="scrubCustomUrls"]').checked;
                const shareNote = bodyEl.querySelector('[data-field="exp-note"]').value;

                await exportDesensitizedBundle({
                    getChatu8Settings,
                    getParaSettings,
                    pluginVersion,
                    scrubCustomUrls,
                    stripHeavyMedia,
                    includeModules,
                    shareNote,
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
        const incomingChatu8 = isLiteBundle ? parsed.chatu8Settings : parsed;
        const incomingImagesMap =
            (isLiteBundle && parsed.configImages && typeof parsed.configImages === 'object' ? parsed.configImages : null) ||
            (parsed && parsed.images && typeof parsed.images === 'object' ? parsed.images : null) ||
            {};
        const incomingImageCount = Object.keys(incomingImagesMap).length;
        const imgCountBadge = incomingImageCount > 0
            ? ` · 含 ${incomingImageCount} 张预览立绘`
            : '';
        const noteHtml = isLiteBundle && parsed.note
            ? `<div class="st-chatu8-lite-import-note">📝 分享者备注：${escapeHtml(parsed.note)}</div>`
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
                    导入过程会<b>自动保留你本地已填写的 NAI 密钥和 LLM 密钥</b>，绝不会被分享包里的空值覆盖。请选择导入方式：
                </div>
                <div class="st-chatu8-lite-radio-row">
                    <label class="st-chatu8-para-option">
                        <input type="radio" name="chatu8_lite_import_mode" value="merge" checked />
                        <span>🔄 智能合并（推荐：保留我原有的其他角色/预设，合并并更新大佬的配置）</span>
                    </label>
                    <label class="st-chatu8-para-option">
                        <input type="radio" name="chatu8_lite_import_mode" value="replace" />
                        <span>⚡ 完整对齐（除保留我的密钥外，其余预设列表完全与分享包保持一致）</span>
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
            btn.disabled = true;
            btn.textContent = '正在写入配置并保存...';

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
                return;
            }

            if (isBackendDomMounted()) {
                await withChatu8BackendTab('novelai', async () => {
                    if (typedNaiKey) writeInput('novelaiApi', typedNaiKey);
                    await delay(80);
                });
                await withChatu8BackendTab('llm', async () => {
                    if (typedLlmKey) writeInput('ch-llm_api_key', typedLlmKey);
                    await delay(80);
                });
            }

            if (typedNaiKey || typedLlmKey) {
                try {
                    sessionStorage.setItem(PENDING_KEYS_STORAGE_KEY, JSON.stringify({
                        naiKey: typedNaiKey,
                        llmKey: typedLlmKey,
                        llmUrl: typedLlmUrl,
                        llmModel: typedLlmModel,
                    }));
                } catch {
                    // 忽略 sessionStorage 限制
                }
            }

            if (incomingImageCount > 0) {
                btn.textContent = `正在写入配置与还原 ${incomingImageCount} 张预览图...`;
            }

            const { sanitized: cleanIncoming } = sanitizeChatu8ConfigForShare(incomingChatu8, {
                scrubCustomUrls: false,
                stripHeavyMedia: false,
            });

            mergeImportedChatu8Config(chatu8Target, cleanIncoming, { mergeMode });
            chatu8Target.mode = 'novelai';

            let restoredImgCount = 0;
            if (incomingImageCount > 0) {
                restoredImgCount = await restoreChatu8ConfigImages(incomingImagesMap, chatu8Target);
            }

            if (isLiteBundle && parsed.paragraphDrawSettings && typeof parsed.paragraphDrawSettings === 'object') {
                const paraTarget = getParaSettings();
                for (const [k, v] of Object.entries(parsed.paragraphDrawSettings)) {
                    if (v !== undefined) paraTarget[k] = v;
                }
            }

            await saveAllSettings(true);
            pendingImportBundle = null;
            const restoredTip = restoredImgCount > 0 ? `（含 ${restoredImgCount} 张预览图）` : '';
            toastr.success(`配置导入成功${restoredTip}！即将自动刷新酒馆以完整加载新角色与预设...`, '🎉 导入完成');
            setTimeout(() => {
                location.reload();
            }, 1000);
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
                toastr.error('该 JSON 文件不是有效的智绘姬配置分享包。', '文件格式不支持');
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

        const syncPhotoDom = (backendImgId, liteImgRole, litePlaceholderRole) => {
            const liteImg = bodyEl.querySelector(`[data-role="${liteImgRole}"]`);
            const litePh = bodyEl.querySelector(`[data-role="${litePlaceholderRole}"]`);
            if (!liteImg || !litePh) return;

            const state = readPhotoPreviewState(backendImgId);
            const prevSynced = liteImg.dataset.syncedSrc || '';
            if (state.hasImage) {
                if (prevSynced !== state.src) {
                    liteImg.src = state.src;
                    liteImg.dataset.syncedSrc = state.src;
                }
                liteImg.style.display = 'block';
                litePh.style.display = 'none';
            } else {
                if (prevSynced !== '') {
                    liteImg.removeAttribute('src');
                    liteImg.dataset.syncedSrc = '';
                }
                liteImg.style.display = 'none';
                litePh.style.display = 'flex';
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
                    if (backendSel.value !== liteSel.value || backendSel.options.length !== liteSel.options.length) {
                        renderCharacterTab();
                        return;
                    }
                }
                syncPhotoDom('char_photo_preview', 'lite-char-photo-img', 'lite-char-photo-empty');
            } else if (currentCharSubTab === 'outfit') {
                const backendSel = document.getElementById('outfit_preset_id');
                const liteSel = bodyEl.querySelector('[data-char-bind="outfit_preset_id"]');
                if (backendSel && liteSel && document.activeElement !== liteSel) {
                    if (backendSel.value !== liteSel.value || backendSel.options.length !== liteSel.options.length) {
                        renderCharacterTab();
                        return;
                    }
                }
                syncPhotoDom('outfit_photo_preview', 'lite-outfit-photo-img', 'lite-outfit-photo-empty');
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
                            <div class="st-chatu8-lite-photo-box" data-role="lite-char-photo-zoom" title="点击放大查看预览图">
                                <img
                                    data-role="lite-char-photo-img"
                                    data-synced-src="${snap.charPhoto.hasImage ? escapeHtml(snap.charPhoto.src) : ''}"
                                    ${snap.charPhoto.hasImage ? `src="${escapeHtml(snap.charPhoto.src)}"` : ''}
                                    style="display:${snap.charPhoto.hasImage ? 'block' : 'none'};"
                                    alt="角色预览图"
                                />
                                <div class="st-chatu8-lite-photo-empty" data-role="lite-char-photo-empty" style="display:${snap.charPhoto.hasImage ? 'none' : 'flex'};">
                                    <i class="fa-solid fa-image"></i>
                                    <span>暂无角色预览图</span>
                                </div>
                            </div>
                            <div class="st-chatu8-lite-photo-subbtns">
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="char_photo_upload" data-skip-flush="1">
                                    <i class="fa-solid fa-upload"></i> 上传照片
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
                            <div class="st-chatu8-lite-photo-box" data-role="lite-outfit-photo-zoom" title="点击放大查看服装预览图">
                                <img
                                    data-role="lite-outfit-photo-img"
                                    data-synced-src="${snap.outfitPhoto.hasImage ? escapeHtml(snap.outfitPhoto.src) : ''}"
                                    ${snap.outfitPhoto.hasImage ? `src="${escapeHtml(snap.outfitPhoto.src)}"` : ''}
                                    style="display:${snap.outfitPhoto.hasImage ? 'block' : 'none'};"
                                    alt="服装预览图"
                                />
                                <div class="st-chatu8-lite-photo-empty" data-role="lite-outfit-photo-empty" style="display:${snap.outfitPhoto.hasImage ? 'none' : 'flex'};">
                                    <i class="fa-solid fa-shirt"></i>
                                    <span>暂无服装预览图</span>
                                </div>
                            </div>
                            <div class="st-chatu8-lite-photo-subbtns">
                                <button type="button" class="st-chatu8-para-mini-btn" data-char-click="outfit_photo_upload" data-skip-flush="1">
                                    <i class="fa-solid fa-upload"></i> 上传照片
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

        // 点击角色/服装预览图放大查看
        bodyEl.querySelector('[data-role="lite-char-photo-zoom"]')?.addEventListener('click', () => {
            const img = bodyEl.querySelector('[data-role="lite-char-photo-img"]');
            if (img && img.style.display !== 'none' && img.getAttribute('src')) {
                const name = bodyEl.querySelector('[data-char-bind="char_nameCN"]')?.value || '角色预览图';
                openPhotoLightbox(img.src, name);
            }
        });
        bodyEl.querySelector('[data-role="lite-outfit-photo-zoom"]')?.addEventListener('click', () => {
            const img = bodyEl.querySelector('[data-role="lite-outfit-photo-img"]');
            if (img && img.style.display !== 'none' && img.getAttribute('src')) {
                const name = bodyEl.querySelector('[data-char-bind="outfit_nameCN"]')?.value || '服装预览图';
                openPhotoLightbox(img.src, name);
            }
        });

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
                    本极简前端通过无侵入转接方式驱动原版智绘姬。请确认已在酒馆中安装并启用 <b>st-chatu8</b>，刷新页面等待 2~3 秒后再打开；您目前仍可在「🚀 快速上手 &amp; 分享包」页导入或导出配置文件。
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

    async function renderActiveTab() {
        stopCharLiveSync();
        bodyEl.innerHTML = '<div class="st-chatu8-lite-loading"><i class="fa-solid fa-spinner fa-spin"></i> 正在同步智绘姬参数...</div>';
        try {
            if (currentTab === 'quickstart') {
                await renderQuickstartTab();
            } else if (currentTab === 'nai') {
                await renderNaiTab();
            } else if (currentTab === 'character') {
                await renderCharacterTab();
            } else if (currentTab === 'llm') {
                await renderLlmTab();
            } else if (currentTab === 'regex') {
                await renderRegexTab();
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
