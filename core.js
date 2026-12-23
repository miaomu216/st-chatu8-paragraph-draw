// ============================================================================
// 智绘姬·段落生图助手 - 纯逻辑核心模块 (core.js)
// 无浏览器 DOM 依赖，便于单元测试与跨模式复用
// ============================================================================

export const DEFAULT_PROMPT_TEMPLATE = [
    '【指定段落生图模式 - 最高优先级指令】',
    '请仅针对下方 <target_paragraph> 中用户选定的这一段正文内容，生成 1 张精准贴合该段描写（人物动作、表情、构图、环境氛围）的配图提示词；其余楼层正文仅作为人物外貌、服装与场景连贯性的参考，严禁为其他段落额外生图。',
    '<target_paragraph>',
    '{{selected}}',
    '</target_paragraph>',
    '【定位锚点要求】请将输出中的 regex 定位文本严格设为：{{anchor}}',
    '{{demand}}',
].join('\n');

export function escapeRegExp(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 去除思考块（<think>/<thinking>），与 st-chatu8 保持一致的清洗策略
 */
export function stripThinkingBlocks(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let text = raw.replace(/<think(?:ing)?\b[^>]*>[\s\S]*?<\/think(?:ing)?>/gi, '');
    // 兼容只有结尾 </think> 的情况
    const orphanClose = text.match(/^[\s\S]*<\/think(?:ing)?>/i);
    if (orphanClose) {
        text = text.slice(orphanClose[0].length);
    }
    return text;
}

/**
 * 将原始 Markdown / HTML 行清洗为便于展示和与选区对比的纯文本
 */
export function stripMarkupForCompare(line) {
    if (!line || typeof line !== 'string') return '';
    return line
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<image>[\s\S]*?<\/image>/gi, '')
        .replace(/<[^>]+>/g, '')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[*_~`#>]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * 判断某行是否仅为结构标签或分割线（不可作为正文段落）
 */
export function isStructuralLine(rawLine) {
    const trimmed = String(rawLine || '').trim();
    if (!trimmed) return true;
    if (/^<\/?(?:content|story|body|div|section|article|details|summary|p|br|hr|table|tr|td|th|style|script)\b[^>]*>$/i.test(trimmed)) {
        return true;
    }
    if (/^[-*_]{3,}$/.test(trimmed)) {
        return true;
    }
    if (/^<!--[\s\S]*-->$/.test(trimmed)) {
        return true;
    }
    const plain = stripMarkupForCompare(trimmed);
    return plain.length === 0;
}

/**
 * 解析智绘姬的正则字面量（如 `/pattern/gi`）或普通正则字符串
 */
export function compileChatu8Regex(rawPattern, ensureGlobal = true) {
    const str = String(rawPattern || '').trim();
    if (!str) return null;
    try {
        const literalMatch = str.match(/^\/(.+)\/([gimsuy]*)$/);
        if (literalMatch) {
            let flags = literalMatch[2] || '';
            if (ensureGlobal && !flags.includes('g')) {
                flags += 'g';
            }
            return new RegExp(literalMatch[1], flags);
        }
        return new RegExp(str, ensureGlobal ? 'g' : '');
    } catch {
        return null;
    }
}

/**
 * 按智绘姬「正则预设」规则过滤文本（保留 <image> 标记以便识别已有配图）
 * 兼容：
 *  1) regexEntries（正则预设编辑器里的启用条目）
 *  2) beforeAfterRegex（前后边界提取 `前边界|后边界`）
 *  3) textRegex（正文过滤正则，支持 `/regex/flags` 与 `前|后` 区间删除）
 * @param {string} rawText
 * @param {{regexEntries?: Array, beforeAfterRegex?: string, textRegex?: string}|null} regexProfile
 * @returns {string}
 */
export function applyChatu8RegexProfile(rawText, regexProfile) {
    if (!rawText || typeof rawText !== 'string' || !regexProfile || typeof regexProfile !== 'object') {
        return rawText || '';
    }

    // 1. 临时保护 <image>...</image> 块，确保后续段落解析仍能识别「已有配图」
    const protectedImages = [];
    const tokenPrefix = '@@CHATU8_PARA_PROTECT_IMG_';
    let text = rawText.replace(/<image\b[^>]*>[\s\S]*?<\/image>/gi, (match) => {
        const token = `${tokenPrefix}${protectedImages.length}@@`;
        protectedImages.push({ token, original: match });
        return token;
    });

    // 2. 依次执行「正则预设编辑器」中启用的 regexEntries
    if (Array.isArray(regexProfile.regexEntries)) {
        for (const entry of regexProfile.regexEntries) {
            if (!entry || entry.disabled || !entry.findRegex) continue;
            const re = compileChatu8Regex(entry.findRegex, true);
            if (!re) continue;
            try {
                text = text.replace(re, entry.replaceString ?? '');
            } catch {
                // 单条异常正则跳过，不影响其他条目
            }
        }
    }

    // 3. 处理旧版前后边界正则（before|after）
    const beforeAfter = String(regexProfile.beforeAfterRegex || '').trim();
    if (beforeAfter.includes('|')) {
        const parts = beforeAfter.split('|');
        if (parts.length === 2) {
            const before = parts[0] === '^' ? '^' : escapeRegExp(parts[0]);
            const after = parts[1] === '$' ? '$' : escapeRegExp(parts[1]);
            try {
                const m = text.match(new RegExp(`${before}([\\s\\S]*?)${after}`, 'i'));
                if (m && typeof m[1] === 'string') {
                    text = m[1];
                }
            } catch {
                // 忽略异常模式
            }
        }
    }

    // 4. 处理旧版 textRegex（按行删除匹配内容）
    const textRegex = String(regexProfile.textRegex || '').trim();
    if (textRegex) {
        for (const line of textRegex.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
                if (/^\/(.+)\/([gimsuy]*)$/.test(trimmed)) {
                    const re = compileChatu8Regex(trimmed, true);
                    if (re) text = text.replace(re, '');
                } else if (trimmed.includes('|')) {
                    const parts = trimmed.split('|');
                    if (parts.length === 2 && (parts[0] || parts[1])) {
                        const start = parts[0] === '^' ? '^' : escapeRegExp(parts[0]);
                        const end = parts[1] === '$' ? '$' : escapeRegExp(parts[1]);
                        text = text.replace(new RegExp(`${start}[\\s\\S]*?${end}`, 'gi'), '');
                    }
                } else {
                    const re = compileChatu8Regex(trimmed, true);
                    if (re) text = text.replace(re, '');
                }
            } catch {
                // 忽略异常模式
            }
        }
    }

    // 5. 还原受保护的 <image>...</image> 块
    for (const item of protectedImages) {
        text = text.replaceAll(item.token, item.original);
    }

    return text;
}

/**
 * 从 chat[mesId].mes 解析自然段列表，并标记每个段落后是否已有 <image> 配图
 * @param {string} rawMes
 * @param {Array<{regex?: string}>} [extraImages]
 * @param {object|null} [regexProfile] 可选：智绘姬当前启用的正则预设对象
 * @returns {Array<{index: number, rawLine: string, displayText: string, hasExistingImage: boolean}>}
 */
export function parseMessageParagraphs(rawMes, extraImages = [], regexProfile = null) {
    if (!rawMes || typeof rawMes !== 'string') return [];

    // 0. 若提供了智绘姬正则预设，优先按智绘姬正则过滤（自动去除 <erii_draft> 等自定义思维链并仅保留正文）
    let cleaned = regexProfile ? applyChatu8RegexProfile(rawMes, regexProfile) : rawMes;

    // 1. 兜底移除 <think>/<thinking> 思考块与 HTML 注释
    cleaned = stripThinkingBlocks(cleaned).replace(/<!--[\s\S]*?-->/g, '');

    // 2. 用占位符标记原有 <image>...</image> 位置，便于记录「该段已有配图」
    const IMAGE_MARKER = '\n__CHATU8_PARA_EXISTING_IMAGE__\n';
    cleaned = cleaned.replace(/<image>[\s\S]*?<\/image>/gi, IMAGE_MARKER);

    const lines = cleaned.split(/\r?\n/);
    const paragraphs = [];

    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (trimmed === '__CHATU8_PARA_EXISTING_IMAGE__') {
            if (paragraphs.length > 0) {
                paragraphs[paragraphs.length - 1].hasExistingImage = true;
            }
            continue;
        }

        if (isStructuralLine(trimmed)) continue;

        const displayText = stripMarkupForCompare(trimmed);
        if (!displayText) continue;

        paragraphs.push({
            index: paragraphs.length,
            rawLine: trimmed,
            displayText,
            hasExistingImage: false,
        });
    }

    // 3. 若使用 extra.images 模式，也根据 regex 标记已有配图
    if (Array.isArray(extraImages) && extraImages.length > 0 && paragraphs.length > 0) {
        for (const img of extraImages) {
            const target = String(img?.regex || '').trim();
            if (!target) continue;
            const matched = findBestMatchingParagraph(paragraphs, target);
            if (matched) {
                matched.hasExistingImage = true;
            }
        }
    }

    return paragraphs;
}

/**
 * 简单字符重合 + 子串相似度计算（0 ~ 1）
 */
export function computeTextSimilarity(a, b) {
    const na = String(a || '').trim().toLowerCase();
    const nb = String(b || '').trim().toLowerCase();
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (na.includes(nb)) return 0.9 + 0.1 * (nb.length / na.length);
    if (nb.includes(na) && na.length >= 6) return 0.9 + 0.08 * (na.length / nb.length);

    const freq = new Map();
    const charsA = [...na.replace(/\s+/g, '')];
    const charsB = [...nb.replace(/\s+/g, '')];
    if (charsA.length === 0 || charsB.length === 0) return 0;

    for (const ch of charsA) {
        freq.set(ch, (freq.get(ch) || 0) + 1);
    }
    let common = 0;
    for (const ch of charsB) {
        const count = freq.get(ch) || 0;
        if (count > 0) {
            common++;
            freq.set(ch, count - 1);
        }
    }
    return (2 * common) / (charsA.length + charsB.length);
}

/**
 * 在段落列表中找到与目标片段最匹配的段落
 */
export function findBestMatchingParagraph(paragraphs, snippet) {
    if (!Array.isArray(paragraphs) || paragraphs.length === 0) return null;
    const cleanSnippet = stripMarkupForCompare(snippet);
    if (!cleanSnippet) return null;

    let best = null;
    let bestScore = 0;

    for (const p of paragraphs) {
        const s1 = computeTextSimilarity(p.displayText, cleanSnippet);
        const s2 = computeTextSimilarity(p.rawLine, snippet);
        const score = Math.max(s1, s2);
        if (score > bestScore) {
            bestScore = score;
            best = p;
        }
    }

    return bestScore >= 0.45 ? best : null;
}

/**
 * 从选定文本中计算最适合 st-chatu8 fuzzyMatchLine 的锚点文本（regex）
 * - insertOriginalText=true 时优先映射回 chat[mesId].mes 中的真实原行，保证 100% 精准插入段落末尾
 * - insertOriginalText=false 时返回 DOM 文本的最后有效行片段
 */
export function resolveAnchorLine({
    selectedText,
    rawMes = '',
    preferOriginalLine = true,
    explicitRawLine = '',
    regexProfile = null,
}) {
    const cleanSelectedLines = String(selectedText || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !isStructuralLine(l));

    const lastSelectedLine = cleanSelectedLines[cleanSelectedLines.length - 1] || String(selectedText || '').trim();

    let candidate = '';
    if (preferOriginalLine && explicitRawLine) {
        candidate = explicitRawLine.trim();
    } else if (preferOriginalLine && rawMes) {
        const paragraphs = parseMessageParagraphs(rawMes, [], regexProfile);
        const matched = findBestMatchingParagraph(paragraphs, lastSelectedLine);
        if (matched) {
            candidate = matched.rawLine;
        }
    }

    if (!candidate) {
        candidate = lastSelectedLine;
    }

    // 单行化并截取末尾最多 60 个字符（足够唯一且稳定通过 fuzzyMatchLine 子串满分匹配）
    candidate = candidate.replace(/[\r\n]+/g, ' ').trim();
    if (candidate.length > 60) {
        candidate = candidate.slice(-60).trim();
    }
    return candidate;
}

/**
 * 构建发送给智绘姬 LLM 的段落聚焦需求文本
 */
export function buildParagraphDirective({
    selectedText,
    anchorLine,
    userDemand = '',
    template = DEFAULT_PROMPT_TEMPLATE,
    singleImageOnly = true,
}) {
    const trimmedSelected = String(selectedText || '').trim();
    const trimmedAnchor = String(anchorLine || '').trim();
    const trimmedDemand = String(userDemand || '').trim();
    const demandBlock = trimmedDemand ? `【用户额外画面需求】${trimmedDemand}` : '';

    let tpl = String(template || DEFAULT_PROMPT_TEMPLATE);
    if (!singleImageOnly) {
        tpl = tpl.replace(/生成\s*1\s*张/, '仅围绕该段生成');
    }

    return tpl
        .replaceAll('{{selected}}', trimmedSelected)
        .replaceAll('{{anchor}}', trimmedAnchor)
        .replaceAll('{{demand}}', demandBlock)
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * 从 chat[mesId].mes 中提取所有现有 <image>...</image> 的规范化 pureTag
 * 用于临时加入 chat[mesId].extra.lockedTags，防止 st-chatu8 删除已有未锁定配图
 */
export function extractExistingPureTags(rawMes, startTag = 'image###', endTag = '###') {
    if (!rawMes || typeof rawMes !== 'string') return [];
    const escapedStart = escapeRegExp(startTag);
    const escapedEnd = escapeRegExp(endTag);
    const pureTagRegex = new RegExp(`${escapedStart}([\\s\\S]*?)${escapedEnd}`);
    const imageBlockRegex = /<image>([\s\S]*?)<\/image>/gi;

    const tags = [];
    let match;
    while ((match = imageBlockRegex.exec(rawMes)) !== null) {
        const content = match[1];
        const pureMatch = content.match(pureTagRegex);
        if (pureMatch && pureMatch[1]) {
            const normalized = pureMatch[1]
                .trim()
                .replaceAll('《', '<')
                .replaceAll('》', '>')
                .replaceAll('\n', '');
            if (normalized) {
                tags.push(normalized);
            }
        }
    }
    return tags;
}

/**
 * 检查 LLM 响应中是否包含至少一个 <image>...</image> 块
 */
export function hasImageBlockInResponse(reply) {
    return typeof reply === 'string' && /<image\b[^>]*>[\s\S]*?<\/image>/i.test(reply);
}

/**
 * 改写 LLM 响应：
 * 1) 当 singleImageOnly=true 时，仅保留第一个 <image>...</image> 块
 * 2) 当 lockAnchor=true 且提供了 anchorLine 时，强制将 regex 定位锚点改写为所选段落末尾
 * 同时兼容智绘姬「新版 XML 格式 (<regex>/<prompts>)」与「经典格式 (regex: ...)」
 */
export function rewriteLlmImageResponse(reply, { anchorLine = '', singleImageOnly = true, lockAnchor = true } = {}) {
    if (!reply || typeof reply !== 'string') return reply;
    if (!hasImageBlockInResponse(reply)) return reply;

    const cleanAnchor = String(anchorLine || '').replace(/[\r\n]+/g, ' ').trim();
    const isNewXml = /<prompts>|<title_styled>/i.test(reply);

    const rewriteSingleImageInner = (imageInner) => {
        if (!lockAnchor || !cleanAnchor) return imageInner;

        if (isNewXml) {
            if (/<regex>[\s\S]*?<\/regex>/i.test(imageInner)) {
                return imageInner.replace(/<regex>[\s\S]*?<\/regex>/i, `<regex>${cleanAnchor}</regex>`);
            }
            return `\n<regex>${cleanAnchor}</regex>\n${imageInner.trim()}\n`;
        }

        // 经典格式：regex: xxx 或 regex：xxx
        if (/(^|\n)\s*regex\s*[:：][^\n]*/i.test(imageInner)) {
            return imageInner.replace(/(^|\n)(\s*)regex\s*[:：][^\n]*/i, `$1$2regex: ${cleanAnchor}`);
        }
        return `\nregex: ${cleanAnchor}\n${imageInner.trim()}\n`;
    };

    let imageCount = 0;
    const processChunk = (chunk) => {
        return chunk.replace(/<image\b[^>]*>([\s\S]*?)<\/image>/gi, (fullMatch, inner) => {
            imageCount++;
            if (singleImageOnly && imageCount > 1) {
                return '';
            }
            const nextInner = rewriteSingleImageInner(inner);
            return `<image>${nextInner}</image>`;
        });
    };

    // 如果包含 <images>...</images>，仅改写最后一个 <images> 容器（与 st-chatu8 解析逻辑完全一致）
    const containerMatches = [...reply.matchAll(/<images\b[^>]*>([\s\S]*?)<\/images>/gi)];
    if (containerMatches.length > 0) {
        const last = containerMatches[containerMatches.length - 1];
        const startIdx = last.index;
        const endIdx = startIdx + last[0].length;
        const rewrittenInner = processChunk(last[1]);
        return `${reply.slice(0, startIdx)}<images>${rewrittenInner}</images>${reply.slice(endIdx)}`;
    }

    return processChunk(reply);
}
