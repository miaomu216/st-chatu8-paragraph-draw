// ============================================================================
// 智绘姬·段落生图助手 - 纯逻辑核心模块 (core.js)
// 无浏览器 DOM 依赖，便于单元测试与跨模式复用
// ============================================================================

export const DEFAULT_PROMPT_TEMPLATE = [
    '请为以下段落生成 1 张图片：',
    '<target_paragraph>',
    '{{selected}}',
    '</target_paragraph>',
    '插入位置（regex）：{{anchor}}',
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
 */
export function parseMessageParagraphs(rawMes, extraImages = [], regexProfile = null) {
    if (!rawMes || typeof rawMes !== 'string') return [];

    let cleaned = regexProfile ? applyChatu8RegexProfile(rawMes, regexProfile) : rawMes;
    cleaned = stripThinkingBlocks(cleaned).replace(/<!--[\s\S]*?-->/g, '');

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

    candidate = candidate.replace(/[\r\n]+/g, ' ').trim();
    if (candidate.length > 160) {
        // 尽量从句读边界截取末尾完整片段，避免从 HTML/Markdown 标签中间硬切导致模糊匹配漂移
        let tail = candidate.slice(-120).trim();
        const tagBreak = tail.indexOf('>');
        const openBefore = tail.indexOf('<');
        if (tagBreak !== -1 && (openBefore === -1 || tagBreak < openBefore)) {
            tail = tail.slice(tagBreak + 1).trim();
        }
        const punctMatch = tail.match(/[。！？!?；;…]\s*(?:<\/[^>]+>\s*)*(.+)$/);
        if (punctMatch && punctMatch[1] && punctMatch[1].trim().length >= 16) {
            tail = punctMatch[1].trim();
        }
        // 去除开头残留的孤立闭合标签（如 </span>）
        tail = tail.replace(/^(?:\s*<\/[^>]+>)+/, '').trim();
        if (tail.length >= 8) {
            candidate = tail;
        } else {
            candidate = candidate.slice(-120).trim();
        }
    }
    return candidate;
}

/**
 * 统计文本中的 <image>...</image> 标签数量
 */
export function countImageTagsInMessage(rawMes) {
    if (!rawMes || typeof rawMes !== 'string') return 0;
    const matches = rawMes.match(/<image\b[^>]*>[\s\S]*?<\/image>/gi);
    return matches ? matches.length : 0;
}

/**
 * 一键移除正文中的全部 <image>...</image> 生图标签，保留正文文字与段落结构
 */
export function stripImageTagsFromMessage(rawMes) {
    if (!rawMes || typeof rawMes !== 'string') {
        return { cleaned: rawMes || '', removedCount: 0 };
    }
    let removedCount = 0;
    let cleaned = rawMes.replace(/[ \t]*<image\b[^>]*>[\s\S]*?<\/image>[ \t]*(?:\r?\n)?/gi, () => {
        removedCount++;
        return '';
    });
    if (removedCount > 0) {
        cleaned = cleaned.replace(/\r?\n{3,}/g, '\n\n').trimEnd();
    }
    return { cleaned, removedCount };
}

/**
 * 规范化 tag 文本以便与 st-chatu8 按钮的 dataset.link / extra.lockedTags 精确对比
 */
export function normalizeTagForMatch(raw) {
    return String(raw || '')
        .trim()
        .replaceAll('《', '<')
        .replaceAll('》', '>')
        .replace(/\r?\n/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractShortTextPreview(raw, maxLen = 72) {
    const clean = String(raw || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!clean) return '';
    return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

/**
 * 提取正文中所有 <image>...</image> 标签的元数据，供单条管理与精确删除使用
 */
export function extractImageTagsInfo(rawMes, startTag = 'image###', endTag = '###') {
    if (!rawMes || typeof rawMes !== 'string') return [];

    const escapedStart = escapeRegExp(startTag);
    const escapedEnd = escapeRegExp(endTag);
    const pureTagRegex = new RegExp(`${escapedStart}([\\s\\S]*?)${escapedEnd}`);
    const imageBlockRegex = /[ \t]*<image\b[^>]*>([\s\S]*?)<\/image>[ \t]*(?:\r?\n)?/gi;

    const results = [];
    let match;
    let index = 0;
    while ((match = imageBlockRegex.exec(rawMes)) !== null) {
        const inner = match[1] || '';
        const pureMatch = inner.match(pureTagRegex);
        const pureTag = pureMatch && pureMatch[1] ? pureMatch[1].trim() : '';
        const normalizedPureTag = normalizeTagForMatch(pureTag);

        let anchorText = extractRegexTextFromImageInner(inner)
            .replace(/<\/imgthink>[\s\S]*$/i, '')
            .replace(new RegExp(`${escapedStart}[\\s\\S]*$`), '')
            .trim();
        if (!anchorText) {
            // 回退取该 <image> 之前最近的一段非标签正文
            const before = rawMes
                .slice(Math.max(0, match.index - 220), match.index)
                .replace(/<image\b[^>]*>[\s\S]*?<\/image>/gi, '')
                .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '');
            const lines = before
                .split(/\r?\n+/)
                .map((l) => extractShortTextPreview(l, 56))
                .filter(Boolean);
            anchorText = lines.length > 0 ? lines[lines.length - 1] : '';
        } else {
            anchorText = extractShortTextPreview(anchorText, 64);
        }

        const promptSource = pureTag || inner.replace(/<imgthink\b[^>]*>[\s\S]*?<\/imgthink>/gi, '').replace(/<regex\b[^>]*>[\s\S]*?<\/regex>/gi, '');
        const promptPreview = extractShortTextPreview(promptSource, 96);

        results.push({
            index,
            start: match.index,
            end: match.index + match[0].length,
            pureTag,
            normalizedPureTag,
            anchorText,
            promptPreview,
        });
        index++;
    }

    return results;
}

/**
 * 精确移除正文中的单个 <image>...</image> 标签（按 targetTag 优先精确匹配，其次按 index），保留其余标签与全部正文
 */
export function removeSingleImageTagFromMessage(rawMes, {
    index = -1,
    targetTag = '',
    startTag = 'image###',
    endTag = '###',
} = {}) {
    if (!rawMes || typeof rawMes !== 'string') {
        return { cleaned: rawMes || '', removedCount: 0, removedPureTag: '', removedNormalizedTag: '', removedIndex: -1 };
    }

    const items = extractImageTagsInfo(rawMes, startTag, endTag);
    if (items.length === 0) {
        return { cleaned: rawMes, removedCount: 0, removedPureTag: '', removedNormalizedTag: '', removedIndex: -1 };
    }

    const normalizedTarget = normalizeTagForMatch(targetTag);
    let hit = null;

    if (normalizedTarget) {
        // 1) 若同时给了 index 且该位置正好匹配 targetTag，优先命中它（兼容同文重复 tag）
        if (Number.isInteger(index) && index >= 0 && index < items.length && items[index].normalizedPureTag === normalizedTarget) {
            hit = items[index];
        }
        // 2) 全文精确匹配 normalizedPureTag
        if (!hit) {
            hit = items.find((item) => item.normalizedPureTag && item.normalizedPureTag === normalizedTarget) || null;
        }
        // 3) 兼容 st-chatu8 可能对结尾标点/包裹字符做轻微裁剪的情况（仅当唯一命中时才删，避免误删）
        if (!hit && normalizedTarget.length >= 16) {
            const prefix = normalizedTarget.slice(0, Math.min(48, normalizedTarget.length));
            const fuzzyHits = items.filter((item) => {
                if (!item.normalizedPureTag) return false;
                return item.normalizedPureTag.includes(normalizedTarget)
                    || normalizedTarget.includes(item.normalizedPureTag)
                    || item.normalizedPureTag.startsWith(prefix);
            });
            if (fuzzyHits.length === 1) {
                hit = fuzzyHits[0];
            }
        }
    }

    // 4) 若未提供 targetTag，则按有效 index 移除
    if (!hit && !normalizedTarget && Number.isInteger(index) && index >= 0 && index < items.length) {
        hit = items[index];
    }

    if (!hit) {
        return { cleaned: rawMes, removedCount: 0, removedPureTag: '', removedNormalizedTag: '', removedIndex: -1 };
    }

    let cleaned = rawMes.slice(0, hit.start) + rawMes.slice(hit.end);
    cleaned = cleaned.replace(/\r?\n{3,}/g, '\n\n').trimEnd();

    return {
        cleaned,
        removedCount: 1,
        removedPureTag: hit.pureTag,
        removedNormalizedTag: hit.normalizedPureTag,
        removedIndex: hit.index,
    };
}

/**
 * 构建发送给智绘姬 LLM 的段落聚焦需求文本：
 * - singleImageOnly = true（每组合成单图）：
 *   * 若仅 1 组连续段落：合并生成 1 张单图，锚点锁定在该组最后一段末尾（兼容用户自定义模板）；
 *   * 若选了 K 组不连续段落（如 组1: L3-L4, 组2: L7-L8）：每组连选段落各自合并生成 1 张单图（共 K 张），并分别定位在每一组的末尾！
 * - singleImageOnly = false（自由多图）：
 *   * 为选中的各段落分别提供各自的独立定位锚点，要求每张图插在对应段落末尾，绝不全堆在最后一段！
 */
export function buildParagraphDirective({
    selectedText,
    anchorLine,
    userDemand = '',
    template = DEFAULT_PROMPT_TEMPLATE,
    singleImageOnly = true,
    groups = null,
    paragraphItems = null,
}) {
    const trimmedSelected = String(selectedText || '').trim();
    const trimmedAnchor = String(anchorLine || '').trim();
    const trimmedDemand = String(userDemand || '').trim();
    const demandBlock = trimmedDemand ? `补充需求：${trimmedDemand}` : '';

    const validGroups = Array.isArray(groups)
        ? groups.filter((g) => g && String(g.combinedText || '').trim())
        : [];
    const validParas = Array.isArray(paragraphItems)
        ? paragraphItems.filter((p) => p && String(p.displayText || '').trim())
        : [];

    // 情况 A：开启「每组合成单图」且选了 2 组及以上不相连段落 -> 每组各合成 1 张单图并插在各组末尾
    if (singleImageOnly && validGroups.length >= 2) {
        const groupBlocks = validGroups
            .map((g, idx) => {
                const gLabel = g.label || `组${idx + 1}`;
                const gText = String(g.combinedText || '').trim();
                const gAnchor = String(g.anchorLine || '').replace(/[\r\n]+/g, ' ').trim();
                return [
                    `<target_group index="${idx + 1}" label="${gLabel}">`,
                    gText,
                    `插入位置（regex）：${gAnchor}`,
                    `</target_group>`,
                ].join('\n');
            })
            .join('\n\n');

        return [
            `请为以下 ${validGroups.length} 组段落各生成 1 张图片：`,
            groupBlocks,
            demandBlock,
        ]
            .filter(Boolean)
            .join('\n\n')
            .trim();
    }

    // 情况 B：关闭「每组合成单图」（自由多图）且选中了 >= 2 个自然段 -> 每段提供各自独立锚点
    if (!singleImageOnly && validParas.length >= 2) {
        const paraBlocks = validParas
            .map((p, idx) => {
                const pLabel = p.label || `段落${idx + 1}`;
                const pText = String(p.displayText || '').trim();
                const pAnchor = String(p.anchorLine || '').replace(/[\r\n]+/g, ' ').trim();
                return [
                    `[${pLabel}]`,
                    pText,
                    `插入位置（regex）：${pAnchor}`,
                ].join('\n');
            })
            .join('\n\n');

        return [
            `请为以下段落生成图片：`,
            `<selected_paragraphs>`,
            paraBlocks,
            `</selected_paragraphs>`,
            demandBlock,
        ]
            .filter(Boolean)
            .join('\n\n')
            .trim();
    }

    // 情况 C：仅 1 组连续段落合生 1 张单图（或仅选了 1 个单段） -> 兼容用户自定义模板
    const effectiveAnchor =
        (singleImageOnly && validGroups.length === 1 && validGroups[0].anchorLine)
            ? String(validGroups[0].anchorLine).trim()
            : trimmedAnchor;

    let tpl = String(template || DEFAULT_PROMPT_TEMPLATE);
    if (!singleImageOnly) {
        tpl = tpl.replace(/生成\s*1\s*张图片/, '生成图片').replace(/生成\s*1\s*张/, '仅围绕该段生成');
    }

    return tpl
        .replaceAll('{{selected}}', trimmedSelected)
        .replaceAll('{{anchor}}', effectiveAnchor)
        .replaceAll('{{demand}}', demandBlock)
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * 从 chat[mesId].mes 中提取所有现有 <image>...</image> 的规范化 pureTag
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

function extractRegexTextFromImageInner(imageInner) {
    if (!imageInner || typeof imageInner !== 'string') return '';
    const xmlMatch = imageInner.match(/<regex>([\s\S]*?)<\/regex>/i);
    if (xmlMatch && xmlMatch[1]) {
        return xmlMatch[1].replace(/[\r\n]+/g, ' ').trim();
    }
    const lineMatch = imageInner.match(/(?:^|\n)\s*regex\s*[:：]([^\n]*)/i);
    if (lineMatch && lineMatch[1]) {
        return lineMatch[1].replace(/[\r\n]+/g, ' ').trim();
    }
    return '';
}

function applyAnchorToImageInner(imageInner, targetAnchor, fallbackIsNewXml = false) {
    const clean = String(targetAnchor || '').replace(/[\r\n]+/g, ' ').trim();
    if (!clean) return imageInner;

    let out = String(imageInner || '');
    let replaced = false;

    // 1) 新版 XML 格式：<regex>...</regex>（使用回调避免 clean 含 $& / $$ 被误当正则反向引用）
    if (/<regex\b[^>]*>[\s\S]*?<\/regex>/i.test(out)) {
        out = out.replace(/<regex\b[^>]*>[\s\S]*?<\/regex>/gi, () => `<regex>${clean}</regex>`);
        replaced = true;
    }

    // 2) 旧版 / <imgthink> 格式：regex: ...（兼容 <imgthink>regex:... 同行无换行以及多行场景，
    //    防止 st-chatu8 parseImagesFromPrompt 优先命中 <imgthink> 里的旧 regex: 导致按钮跳回第一段/开头）
    if (/(^|\n|>)[ \t]*regex[ \t]*[:：][^\n<]*/i.test(out)) {
        out = out.replace(
            /(^|\n|>)([ \t]*)regex[ \t]*[:：][^\n<]*/gi,
            (_m, lead, indent) => `${lead}${indent}regex: ${clean}`,
        );
        replaced = true;
    }

    if (replaced) {
        return out;
    }

    // 3) 仅当 block 自身确实没有任何 regex 标记时，按该 block 自身结构补写（而非全篇 reply 的正则）
    const blockIsNewXml = /<prompts\b|<title_styled\b|<scene_composition\b/i.test(out) || fallbackIsNewXml;
    return blockIsNewXml
        ? `\n<regex>${clean}</regex>\n${out.trim()}\n`
        : `\nregex: ${clean}\n${out.trim()}\n`;
}

function scoreImageAgainstCandidate(rawRegex, imageInner, candidate) {
    if (!candidate) return 0;
    const anchor = String(candidate.anchorLine || '');
    const raw = String(candidate.rawLine || '');
    const disp = String(candidate.displayText || candidate.combinedText || '');
    let best = 0;

    if (rawRegex) {
        const sAnchor = computeTextSimilarity(rawRegex, anchor);
        const sRaw = computeTextSimilarity(rawRegex, raw);
        const sDisp = computeTextSimilarity(rawRegex, disp);
        best = Math.max(sAnchor, sRaw, sDisp);
        if (
            best < 0.78 &&
            rawRegex.length >= 5 &&
            (anchor.includes(rawRegex) || raw.includes(rawRegex) || disp.includes(rawRegex))
        ) {
            best = 0.86;
        }
    }

    const plainInner = stripMarkupForCompare(imageInner);
    if (plainInner && disp) {
        const sDesc = computeTextSimilarity(plainInner, disp);
        best = Math.max(best, sDesc * 0.92);
    }

    return best;
}

function findBestCandidateAnchorIndex(rawRegex, imageInner, candidates) {
    if (!Array.isArray(candidates) || candidates.length === 0) return -1;
    let bestIdx = -1;
    let bestScore = 0;

    if (rawRegex) {
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            const sAnchor = computeTextSimilarity(rawRegex, c.anchorLine || '');
            const sRaw = computeTextSimilarity(rawRegex, c.rawLine || '');
            const sDisp = computeTextSimilarity(rawRegex, c.displayText || c.combinedText || '');
            let score = Math.max(sAnchor, sRaw, sDisp);
            if (
                score < 0.78 &&
                rawRegex.length >= 5 &&
                (String(c.anchorLine || '').includes(rawRegex) ||
                    String(c.rawLine || '').includes(rawRegex) ||
                    String(c.displayText || c.combinedText || '').includes(rawRegex))
            ) {
                score = 0.86;
            }
            if (score > bestScore) {
                bestScore = score;
                bestIdx = i;
            }
        }
        if (bestIdx >= 0 && bestScore >= 0.36) {
            return bestIdx;
        }
    }

    // 若 LLM 漏写 regex，尝试用 <image> 内部中文标题/描述匹配对应段落
    const plainInner = stripMarkupForCompare(imageInner);
    if (plainInner) {
        for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            const score = computeTextSimilarity(plainInner, c.displayText || c.combinedText || '');
            if (score > bestScore) {
                bestScore = score;
                bestIdx = i;
            }
        }
        if (bestIdx >= 0 && bestScore >= 0.28) {
            return bestIdx;
        }
    }

    return -1;
}

/**
 * 改写 LLM 响应：
 * 1) singleImageOnly = true（每组合成单图）：
 *    - 若传入 K 个连续段落组（groups）：最多保留 K 张图，且每张图的 regex 严格锁定在对应那一组最后一段的末尾！
 *    - 若仅 1 组（或未传 groups）：严格保留 1 张图并锁定在 anchorLine 末尾。
 * 2) singleImageOnly = false（自由多图）：
 *    - 绝不用单一末尾锚点覆盖所有图！
 *    - 将每张图的 regex 校准到它所匹配的那一段的专属末尾锚点；若 LLM 给多张图写了同一个重复锚点导致全部堆在末尾，自动按阅读顺序分配到各选中段落末尾！
 */
export function rewriteLlmImageResponse(
    reply,
    {
        anchorLine = '',
        singleImageOnly = true,
        lockAnchor = true,
        groups = null,
        paragraphItems = null,
    } = {},
) {
    if (!reply || typeof reply !== 'string') return reply;
    if (!hasImageBlockInResponse(reply)) return reply;

    // 临时保护完整思考块（严格使用反向引用 \1 匹配同名闭合标签，避免 `<Tag_think>` 被正文里的 `</think>` 提前截断）
    // 以及 HTML 注释块，防止注释/思考示例中的 `<images>` / `<image>` / `</Tag_think>` 干扰真实容器匹配
    const THINK_PAIR_RE = /<(thinking|think|motion_trajectory|video_asset_think|Tag_think|pipeline_trace|latent_analysis)\b[^>]*>[\s\S]*?<\/\1>/gi;
    const THINK_CLOSE_RE = /<\/(?:thinking|think|motion_trajectory|video_asset_think|Tag_think|pipeline_trace|latent_analysis)>/gi;
    const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
    const protectedBlocks = [];
    const tokenPrefix = '@@CHATU8_PARA_PROTECT_BLOCK_';
    const maskBlock = (match) => {
        const token = `${tokenPrefix}${protectedBlocks.length}@@`;
        protectedBlocks.push({ token, original: match });
        return token;
    };

    let workingReply = reply.replace(THINK_PAIR_RE, maskBlock).replace(HTML_COMMENT_RE, maskBlock);

    // 兼容思考块正文内引用了 `</Tag_think>` 反引号示例或嵌套思考块导致的孤立闭合标签：
    // 若残留的闭合思考标签之后仍存在真实 <image>...</image> 块，仅对最后一个孤立闭合标签之后的内容执行重写
    let headPrefix = '';
    const closeMatches = [...workingReply.matchAll(THINK_CLOSE_RE)];
    if (closeMatches.length > 0) {
        const lastClose = closeMatches[closeMatches.length - 1];
        const splitPos = lastClose.index + lastClose[0].length;
        const tailAfterClose = workingReply.slice(splitPos);
        if (hasImageBlockInResponse(tailAfterClose)) {
            headPrefix = workingReply.slice(0, splitPos);
            workingReply = tailAfterClose;
        }
    }

    const stripMaskTokens = (text) => String(text || '').replace(/@@CHATU8_PARA_PROTECT_BLOCK_\d+@@/g, ' ');

    const restoreProtectedBlocks = (text) => {
        let out = text;
        for (let i = protectedBlocks.length - 1; i >= 0; i--) {
            const item = protectedBlocks[i];
            out = out.replaceAll(item.token, () => item.original);
        }
        return out;
    };

    const ensureSafeResult = (candidate) => {
        const restored = restoreProtectedBlocks(candidate);
        if (!hasImageBlockInResponse(restored)) {
            return reply;
        }
        return restored;
    };

    const cleanFallbackAnchor = String(anchorLine || '').replace(/[\r\n]+/g, ' ').trim();
    const isNewXml = /<prompts>|<title_styled>|<regex>/i.test(workingReply);

    const validGroups = Array.isArray(groups)
        ? groups.filter((g) => g && String(g.anchorLine || '').trim())
        : [];
    const validParas = Array.isArray(paragraphItems)
        ? paragraphItems.filter((p) => p && String(p.anchorLine || '').trim())
        : [];

    const rewriteChunk = (chunk) => {
        const matches = [...chunk.matchAll(/<image\b[^>]*>([\s\S]*?)<\/image>/gi)];
        if (matches.length === 0) return chunk;

        // 模式 1：每组合成单图（若模型仍返回多于目标组数的图，按匹配度择优保留，绝不盲留 index 0）
        if (singleImageOnly) {
            const maxImages = validGroups.length >= 1 ? validGroups.length : 1;
            const keptCount = Math.min(matches.length, maxImages);

            const targetPool =
                validGroups.length >= 1
                    ? validGroups
                    : validParas.length >= 1
                        ? [{
                            anchorLine: cleanFallbackAnchor,
                            displayText: validParas.map((p) => p.displayText || '').join(' '),
                        }]
                        : cleanFallbackAnchor
                            ? [{ anchorLine: cleanFallbackAnchor, displayText: cleanFallbackAnchor }]
                            : [];

            const keptMatchIndices = [];
            const assignedAnchorByMatchIdx = new Map();

            if (matches.length === keptCount) {
                for (let i = 0; i < keptCount; i++) keptMatchIndices.push(i);
                if (lockAnchor) {
                    if (validGroups.length <= 1) {
                        const target = validGroups[0]?.anchorLine || cleanFallbackAnchor;
                        for (let i = 0; i < keptCount; i++) assignedAnchorByMatchIdx.set(i, target);
                    } else {
                        const matchedGroupSet = new Set();
                        const tentative = new Map();
                        let conflict = false;
                        for (let i = 0; i < keptCount; i++) {
                            const rawRx = extractRegexTextFromImageInner(matches[i][1]);
                            const gIdx = findBestCandidateAnchorIndex(rawRx, stripMaskTokens(matches[i][1]), validGroups);
                            if (gIdx < 0 || matchedGroupSet.has(gIdx)) {
                                conflict = true;
                                break;
                            }
                            matchedGroupSet.add(gIdx);
                            tentative.set(i, validGroups[gIdx].anchorLine);
                        }
                        for (let i = 0; i < keptCount; i++) {
                            assignedAnchorByMatchIdx.set(
                                i,
                                conflict ? validGroups[i].anchorLine : tentative.get(i),
                            );
                        }
                    }
                }
            } else if (targetPool.length <= 1) {
                // 单组但模型返回多张：挑匹配得分最高的那 1 张
                const target = targetPool[0] || { anchorLine: cleanFallbackAnchor, displayText: cleanFallbackAnchor };
                let bestIdx = 0;
                let bestScore = -1;
                for (let i = 0; i < matches.length; i++) {
                    const rawRx = extractRegexTextFromImageInner(matches[i][1]);
                    const s = scoreImageAgainstCandidate(rawRx, stripMaskTokens(matches[i][1]), target);
                    if (s > bestScore) {
                        bestScore = s;
                        bestIdx = i;
                    }
                }
                keptMatchIndices.push(bestIdx);
                if (lockAnchor) {
                    assignedAnchorByMatchIdx.set(bestIdx, validGroups[0]?.anchorLine || cleanFallbackAnchor);
                }
            } else {
                // 多组且模型返回更多张：按 (group, match) 相似度全局贪心择优一一配对
                const pairScores = [];
                for (let gIdx = 0; gIdx < targetPool.length; gIdx++) {
                    for (let mIdx = 0; mIdx < matches.length; mIdx++) {
                        const rawRx = extractRegexTextFromImageInner(matches[mIdx][1]);
                        pairScores.push({
                            gIdx,
                            mIdx,
                            score: scoreImageAgainstCandidate(rawRx, stripMaskTokens(matches[mIdx][1]), targetPool[gIdx]),
                        });
                    }
                }
                pairScores.sort((a, b) => (b.score - a.score) || (a.gIdx - b.gIdx) || (a.mIdx - b.mIdx));
                const usedGroups = new Set();
                const usedMatches = new Set();
                const chosenPairs = [];
                for (const p of pairScores) {
                    if (chosenPairs.length >= keptCount) break;
                    if (usedGroups.has(p.gIdx) || usedMatches.has(p.mIdx)) continue;
                    usedGroups.add(p.gIdx);
                    usedMatches.add(p.mIdx);
                    chosenPairs.push(p);
                }
                chosenPairs.sort((a, b) => a.gIdx - b.gIdx);
                for (const p of chosenPairs) {
                    keptMatchIndices.push(p.mIdx);
                    if (lockAnchor) {
                        assignedAnchorByMatchIdx.set(p.mIdx, targetPool[p.gIdx].anchorLine || cleanFallbackAnchor);
                    }
                }
            }

            const keptSet = new Set(keptMatchIndices);
            let idxCounter = 0;
            return chunk.replace(/<image\b[^>]*>([\s\S]*?)<\/image>/gi, (_full, inner) => {
                const cur = idxCounter++;
                if (!keptSet.has(cur)) return '';
                const nextInner = lockAnchor
                    ? applyAnchorToImageInner(inner, assignedAnchorByMatchIdx.get(cur) || cleanFallbackAnchor, isNewXml)
                    : inner;
                return `<image>${nextInner}</image>`;
            });
        }

        // 模式 2：自由多图（singleImageOnly === false）
        if (!lockAnchor) {
            return chunk;
        }

        const candidatePool =
            validParas.length >= 1
                ? validParas
                : validGroups.length >= 1
                    ? validGroups
                    : cleanFallbackAnchor
                        ? [{ anchorLine: cleanFallbackAnchor, displayText: cleanFallbackAnchor }]
                        : [];

        if (candidatePool.length === 0) {
            return chunk;
        }

        const totalImgs = matches.length;
        const matchedIndices = matches.map((m) => {
            const rawRx = extractRegexTextFromImageInner(m[1]);
            return findBestCandidateAnchorIndex(rawRx, stripMaskTokens(m[1]), candidatePool);
        });

        // 检测是否发生了「多张图全部撞到同一个末尾锚点 / 未匹配」的堆叠情况
        const uniqueValidHits = new Set(matchedIndices.filter((idx) => idx >= 0));
        const allPiledOnSingleAnchor =
            totalImgs > 1 && candidatePool.length > 1 && uniqueValidHits.size <= 1;

        const finalAnchors = new Array(totalImgs).fill('');
        if (allPiledOnSingleAnchor) {
            // 按阅读顺序均匀映射回所选各段落末尾，彻底杜绝多张图全部堆叠在最后一段
            for (let i = 0; i < totalImgs; i++) {
                const mappedIdx =
                    totalImgs === candidatePool.length
                        ? i
                        : Math.min(
                            candidatePool.length - 1,
                            Math.floor((i * candidatePool.length) / totalImgs),
                        );
                finalAnchors[i] = candidatePool[mappedIdx].anchorLine;
            }
        } else {
            const usedCounts = new Map();
            for (let i = 0; i < totalImgs; i++) {
                let pIdx = matchedIndices[i];
                if (pIdx < 0) {
                    pIdx = Math.min(
                        candidatePool.length - 1,
                        Math.floor((i * candidatePool.length) / totalImgs),
                    );
                } else if ((usedCounts.get(pIdx) || 0) >= 1 && candidatePool.length >= totalImgs) {
                    // 若前面某张图已占用该段且存在空闲选中段落，顺延到下一个未占用选中段落防止两图叠罗汉
                    let nextFree = -1;
                    for (let step = 1; step < candidatePool.length; step++) {
                        const probe = (pIdx + step) % candidatePool.length;
                        if (!usedCounts.has(probe)) {
                            nextFree = probe;
                            break;
                        }
                    }
                    if (nextFree >= 0) pIdx = nextFree;
                }
                usedCounts.set(pIdx, (usedCounts.get(pIdx) || 0) + 1);
                finalAnchors[i] = candidatePool[pIdx].anchorLine;
            }
        }

        let imgIdx = 0;
        return chunk.replace(/<image\b[^>]*>([\s\S]*?)<\/image>/gi, (_full, inner) => {
            const targetAnchor = finalAnchors[imgIdx++];
            const nextInner = targetAnchor ? applyAnchorToImageInner(inner, targetAnchor, isNewXml) : inner;
            return `<image>${nextInner}</image>`;
        });
    };

    const containerMatches = [...workingReply.matchAll(/<images\b[^>]*>([\s\S]*?)<\/images>/gi)];
    const validContainers = containerMatches.filter((m) => hasImageBlockInResponse(m[1]));
    if (validContainers.length > 0) {
        const last = validContainers[validContainers.length - 1];
        const startIdx = last.index;
        const endIdx = startIdx + last[0].length;
        const rewrittenInner = rewriteChunk(last[1]);
        return ensureSafeResult(
            `${headPrefix}${workingReply.slice(0, startIdx)}<images>${rewrittenInner}</images>${workingReply.slice(endIdx)}`,
        );
    }

    return ensureSafeResult(`${headPrefix}${rewriteChunk(workingReply)}`);
}

const SETTINGS_SAVE_URL_RE = /\/api\/settings\/save(?:[?#]|$)/i;
let saveConfirmSeq = 0;

/**
 * 兼容 SillyTavern 全版本的设置持久化确认器：
 * - 新版酒馆（>= 1.13 / TauriTavern）：`saveSettings()` 内部 `await fetch('/api/settings/save')` 并 `await eventSource.emit(SETTINGS_UPDATED)`；
 *   TauriTavern 失败时还会显式返回 `false`。
 * - 老版酒馆（<= 1.12.14，手机 Termux/酒馆常见）：`saveSettings()` 内部调用 `jQuery.ajax('/api/settings/save')` 但未 `await`/`return`，
 *   导致 `await saveSettings()` 0ms 即返回而 POST 仍在后台上传。必须继续监听 `SETTINGS_UPDATED` 与该次 `jqXHR` 的完成/失败回调，
 *   防止提前判死刑或提前 `location.reload()` 掐断上传。
 */
export async function persistSettingsWithConfirmation({
    immediate = false,
    throwOnError = false,
    saveSettingsFn = null,
    saveSettingsDebouncedFn = null,
    eventSourceObj = null,
    settingsUpdatedEvent = null,
    jQueryFn = null,
    docObj = null,
    ajaxTimeoutMs = 45000,
    nonThrowingAjaxTimeoutMs = 15000,
    debouncedGraceMs = 4500,
} = {}) {
    if (!immediate || typeof saveSettingsFn !== 'function') {
        if (typeof saveSettingsDebouncedFn === 'function') {
            saveSettingsDebouncedFn();
        }
        return false;
    }

    const canListenEvent = Boolean(
        eventSourceObj
        && settingsUpdatedEvent
        && typeof eventSourceObj.on === 'function'
        && typeof eventSourceObj.removeListener === 'function',
    );
    const hasJqueryHook = Boolean(
        typeof jQueryFn === 'function'
        && docObj,
    );

    const ns = `.stChatu8ParaSave_${++saveConfirmSeq}`;
    let settled = false;
    let confirmed = false;
    let ajaxStarted = false;
    let ajaxInFlight = false;
    let trackedJqXHR = null;
    let ajaxErrorMessage = '';
    let waitTimer = null;
    let resolveWait = null;

    const waitPromise = new Promise((resolve) => {
        resolveWait = resolve;
    });

    const settle = (outcome) => {
        if (settled) return;
        settled = true;
        if (waitTimer) {
            clearTimeout(waitTimer);
            waitTimer = null;
        }
        resolveWait?.(outcome);
    };

    const scheduleWaitTimeout = (ms) => {
        if (settled) return;
        if (waitTimer) {
            clearTimeout(waitTimer);
        }
        waitTimer = setTimeout(() => {
            settle({ ok: false, reason: 'timeout' });
        }, Math.max(50, ms));
    };

    const matchesSaveUrl = (ajaxSettings) => {
        const url = String(ajaxSettings?.url || '');
        return SETTINGS_SAVE_URL_RE.test(url);
    };

    const isTrackedXhr = (jqXHR) => !trackedJqXHR || jqXHR === trackedJqXHR;

    const onSettingsUpdated = () => {
        // 若老版酒馆已捕获到本次发起的 jqXHR 且该请求尚未结束，说明此事件来自更早之前的旧保存请求，忽略之
        if (
            trackedJqXHR
            && typeof trackedJqXHR.readyState === 'number'
            && trackedJqXHR.readyState > 0
            && trackedJqXHR.readyState < 4
        ) {
            return;
        }
        confirmed = true;
        settle({ ok: true, reason: 'event' });
    };

    const onAjaxSend = (_event, jqXHR, ajaxSettings) => {
        if (!matchesSaveUrl(ajaxSettings)) return;
        if (!trackedJqXHR) {
            trackedJqXHR = jqXHR;
        }
        ajaxStarted = true;
        ajaxInFlight = true;
        if (waitTimer && !settled) {
            scheduleWaitTimeout(throwOnError ? ajaxTimeoutMs : nonThrowingAjaxTimeoutMs);
        }
    };

    const onAjaxSuccess = (_event, jqXHR, ajaxSettings) => {
        if (!matchesSaveUrl(ajaxSettings) || !isTrackedXhr(jqXHR)) return;
        ajaxInFlight = false;
        confirmed = true;
        settle({ ok: true, reason: 'ajaxSuccess' });
    };

    const onAjaxError = (_event, jqXHR, ajaxSettings, thrownError) => {
        if (!matchesSaveUrl(ajaxSettings) || !isTrackedXhr(jqXHR)) return;
        ajaxInFlight = false;
        const status = jqXHR?.status;
        const statusText = String(thrownError || jqXHR?.statusText || '').trim();
        ajaxErrorMessage = status
            ? `HTTP ${status}${statusText ? ` ${statusText}` : ''}`
            : (statusText || '网络请求失败');
        settle({ ok: false, reason: 'ajaxError', detail: ajaxErrorMessage });
    };

    const onAjaxComplete = (_event, jqXHR, ajaxSettings) => {
        if (!matchesSaveUrl(ajaxSettings) || !isTrackedXhr(jqXHR)) return;
        ajaxInFlight = false;
    };

    let jqDoc = null;
    if (canListenEvent) {
        eventSourceObj.on(settingsUpdatedEvent, onSettingsUpdated);
    }
    if (hasJqueryHook) {
        try {
            const wrapped = jQueryFn(docObj);
            if (wrapped && typeof wrapped.on === 'function' && typeof wrapped.off === 'function') {
                jqDoc = wrapped;
                jqDoc.on(`ajaxSend${ns}`, onAjaxSend);
                jqDoc.on(`ajaxSuccess${ns}`, onAjaxSuccess);
                jqDoc.on(`ajaxError${ns}`, onAjaxError);
                jqDoc.on(`ajaxComplete${ns}`, onAjaxComplete);
            }
        } catch {
            jqDoc = null;
        }
    }

    const cleanup = () => {
        if (waitTimer) {
            clearTimeout(waitTimer);
            waitTimer = null;
        }
        if (canListenEvent) {
            try {
                eventSourceObj.removeListener(settingsUpdatedEvent, onSettingsUpdated);
            } catch {
                // ignore
            }
        }
        if (jqDoc) {
            try {
                jqDoc.off(ns);
            } catch {
                // ignore
            }
            jqDoc = null;
        }
    };

    try {
        let saveRet;
        try {
            saveRet = await saveSettingsFn();
        } catch (err) {
            if (throwOnError) {
                throw err;
            }
            if (typeof saveSettingsDebouncedFn === 'function') {
                saveSettingsDebouncedFn();
            }
            return false;
        }

        // TauriTavern 在写入失败（含 409 冲突）时会显式返回 false
        if (saveRet === false) {
            if (throwOnError) {
                throw new Error('酒馆设置未能成功写入服务器（酒馆返回保存失败，可能是并发冲突或配置无法写入，请刷新页面后重试）');
            }
            if (typeof saveSettingsDebouncedFn === 'function') {
                saveSettingsDebouncedFn();
            }
            return false;
        }

        if (confirmed) {
            return true;
        }

        if (ajaxErrorMessage) {
            if (throwOnError) {
                throw new Error(`酒馆设置未能成功写入服务器（${ajaxErrorMessage}）`);
            }
            return false;
        }

        if (ajaxInFlight || (ajaxStarted && !settled)) {
            // 老版酒馆（<= 1.12.14）jQuery.ajax 仍在后台上传，真正等待它完成或报错
            scheduleWaitTimeout(throwOnError ? ajaxTimeoutMs : nonThrowingAjaxTimeoutMs);
            const outcome = await waitPromise;
            if (outcome?.ok || confirmed) {
                return true;
            }
            if (throwOnError) {
                const detail = outcome?.detail || ajaxErrorMessage;
                if (detail) {
                    throw new Error(`酒馆设置未能成功写入服务器（${detail}）`);
                }
                throw new Error('酒馆保存超时（手机端或配置包较大时上传耗时较长，请检查酒馆后台日志后重试）');
            }
            return false;
        }

        if (!throwOnError) {
            return true;
        }

        if (!canListenEvent) {
            return true;
        }

        // 走到这里可能是：
        // 1) 新版酒馆触发了 !settingsReady / TempResponseLength 延后防抖保存（saveSettingsDebounced 约 1s 后触发）
        // 2) 非标准分支未 await fetch/ajax
        // 3) 新版酒馆 fetch 确实失败并被内部 catch 吞掉
        // 留出短暂缓冲窗口；若期间启动了 jQuery.ajax 会由 onAjaxSend 自动延长至 ajaxTimeoutMs
        scheduleWaitTimeout(debouncedGraceMs);
        const graceOutcome = await waitPromise;
        if (graceOutcome?.ok || confirmed) {
            return true;
        }
        const detail = graceOutcome?.detail || ajaxErrorMessage;
        if (detail) {
            throw new Error(`酒馆设置未能成功写入服务器（${detail}）`);
        }
        throw new Error('酒馆设置未能成功写入服务器（可能是配置包过大、网络中断、响应被拦截或服务器报错，请检查浏览器控制台）');
    } finally {
        cleanup();
    }
}
