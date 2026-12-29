import sharp from 'sharp';

import {
  type ColanodePluginClient,
  type FetchLike,
  mapWithConcurrency,
  type PluginFileSummary,
  type PluginPageDetail,
  type PluginPageSummary,
  type PluginSpaceSummary,
} from './colanode-client.js';
import type { AiPluginConfig } from './config.js';
import {
  callLlm,
  type LlmImageInput,
  parseRouterIndices,
} from './llm.js';

const SMALL_WORKSPACE_PAGE_THRESHOLD = 6;
const MAX_TITLE_ROUTER_PAGES = 200;
const MAX_CANDIDATE_PAGES = 500;
const FULL_FETCH_THRESHOLD = 25;
const MAX_IMAGE_SOURCE_BYTES = 20 * 1024 * 1024;
const DEFAULT_EXCERPT_CHARS = 180;
const MAX_TITLE_CHARS = 200;
const API_FETCH_CONCURRENCY = 6;

const ENGLISH_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'could', 'did', 'do',
  'does', 'for', 'from', 'get', 'give', 'had', 'has', 'have', 'how', 'in', 'is',
  'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'please', 'show', 'some',
  'summarize', 'summary', 'tell', 'that', 'the', 'their', 'there', 'these',
  'this', 'those', 'to', 'us', 'was', 'we', 'were', 'what', 'when', 'where',
  'which', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
]);

const CJK_PARTICLES = /[的了嗎呢在是有和與跟把被讓給從到為以於]+/g;

const CJK_STOP_BIGRAMS = new Set([
  '請問', '我的', '什麼', '甚麼', '要做', '要作', '事情', '怎麼', '如何',
  '哪裡', '哪些', '可以', '幫我', '一下', '關於', '有關', '是否', '沒有',
  '這個', '那個', '裡面', '告訴', '說明', '尋找', '找出', '查詢', '摘要',
  '總結', '整理',
]);

export type QueryIntent = 'task' | 'overview' | 'specific';

const CJK_TASK_INTENT_REGEX =
  /(待辦|代辦|要做|要作|任務|工作清單|清單|未完成|進度|今天.{0,4}做|今日.{0,4}做|這週.{0,4}做|本週.{0,4}做|行程|排程)/;
const EN_TASK_INTENT_REGEX =
  /\b(todo|to-do|todos|task|tasks|checklist|action items?|pending|unfinished|what should i do|what to do|work on today|today'?s plan)\b/i;

const CJK_OVERVIEW_INTENT_REGEX =
  /(整理.{0,4}筆記|摘要.{0,4}筆記|總結.{0,4}筆記|最近.{0,4}筆記|近期.{0,4}筆記|所有筆記|全部筆記|有哪些(筆記|資料|頁面|空間|東西|內容|檔案|專案)|有(什麼|甚麼)(筆記|資料|頁面|空間|東西|內容)|這個.{0,12}(有哪些|有什麼|有甚麼)|工作區.{0,8}(有哪些|有什麼|有甚麼|資料|清單|目錄|內容)|空間.{0,8}(有哪些|有什麼|有甚麼|資料|清單)|列出.{0,8}(所有|全部|目前)|最近.{0,4}在做|幫我整理|幫我總結|幫我摘要|整體概覽)/i;
const EN_OVERVIEW_INTENT_REGEX =
  /\b(summarize|summary|overview|recent notes|all notes|my notes|what notes do i have|what('?s| is) in (this|my|the) (workspace|space)|list (all )?(spaces|pages|notes)|workspace (overview|contents|summary)|available (spaces|pages|notes)|catch me up|what have i been working on)\b/i;

const HAN_SCRIPT_REGEX = /[\p{Script=Han}]/u;

export interface AiSource {
  nodeId: string;
  title: string;
  spaceId: string;
  excerpt: string;
}

interface CandidatePage {
  nodeId: string;
  spaceId: string;
  spaceName: string;
  title: string;
  body: string;
  updatedAt: number;
  level: number;
  score: number;
  hasImages?: boolean;
}

export const detectQueryIntent = (question: string): QueryIntent => {
  if (
    CJK_TASK_INTENT_REGEX.test(question) ||
    EN_TASK_INTENT_REGEX.test(question)
  ) {
    return 'task';
  }

  if (
    CJK_OVERVIEW_INTENT_REGEX.test(question) ||
    EN_OVERVIEW_INTENT_REGEX.test(question)
  ) {
    return 'overview';
  }

  return 'specific';
};

export const formatLocalDate = (date: Date): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: process.env.TZ || 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
};

export const getTodayDateVariants = (isoDate: string): string[] => {
  const variants = new Set<string>([isoDate]);
  const parts = isoDate.split('-');
  if (parts.length === 3) {
    const mm = parts[1]!;
    const dd = parts[2]!;
    variants.add(`${mm}/${dd}`);
    variants.add(`${mm}-${dd}`);
    variants.add(`${Number(mm)}/${Number(dd)}`);
  }
  return Array.from(variants);
};

export const countUncheckedTasks = (body: string): number => {
  if (!body) {
    return 0;
  }

  const matches = body.match(/(?:^|\n)\s*(?:[-*]\s*)?\[\s\]\s+/g);
  return matches ? matches.length : 0;
};

const addUniqueTokens = (
  target: string[],
  seen: Set<string>,
  items: string[]
) => {
  for (const item of items) {
    if (item.length > 0 && !seen.has(item)) {
      seen.add(item);
      target.push(item);
    }
  }
};

export const tokenizeQuery = (question: string): string[] => {
  const lower = question.toLowerCase();

  const rawLatin: string[] = [];
  const filteredLatin: string[] = [];
  const latinMatches = lower.match(/[a-z0-9][a-z0-9._-]*/g) ?? [];
  for (const token of latinMatches) {
    rawLatin.push(token);
    if (token.length === 1 && !/^\d$/.test(token)) {
      continue;
    }
    if (!ENGLISH_STOP_WORDS.has(token)) {
      filteredLatin.push(token);
    }
  }

  const rawCjk: string[] = [];
  const filteredCjk: string[] = [];
  const cjkRuns =
    lower.match(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu
    ) ?? [];

  for (const run of cjkRuns) {
    const segments = run.split(CJK_PARTICLES).filter((seg) => seg.length > 0);
    for (const seg of segments) {
      if (seg.length === 1) {
        rawCjk.push(seg);
        filteredCjk.push(seg);
        continue;
      }

      for (let i = 0; i < seg.length - 1; i++) {
        const bigram = seg.slice(i, i + 2);
        rawCjk.push(bigram);
        if (!CJK_STOP_BIGRAMS.has(bigram)) {
          filteredCjk.push(bigram);
        }
      }
    }
  }

  const tokens: string[] = [];
  const seen = new Set<string>();
  addUniqueTokens(tokens, seen, filteredLatin);
  addUniqueTokens(tokens, seen, filteredCjk);

  if (tokens.length === 0) {
    addUniqueTokens(tokens, seen, rawLatin);
    addUniqueTokens(tokens, seen, rawCjk);
  }

  return tokens;
};

const countOccurrences = (
  haystack: string,
  needle: string,
  limit: number
): number => {
  if (needle.length === 0) {
    return 0;
  }

  let count = 0;
  let index = 0;
  while (count < limit) {
    const found = haystack.indexOf(needle, index);
    if (found === -1) {
      break;
    }
    count++;
    index = found + needle.length;
  }

  return count;
};

export const scoreNote = (
  title: string,
  body: string,
  tokens: string[]
): number => {
  if (tokens.length === 0) {
    return 0;
  }

  const titleLower = title.toLowerCase();
  const bodyLower = body.toLowerCase();

  let score = 0;
  for (const token of tokens) {
    if (titleLower.includes(token)) {
      score += 3;
    }

    const bodyHits = countOccurrences(bodyLower, token, 3);
    if (bodyHits > 0) {
      score += 1 + Math.min(bodyHits - 1, 2) * 0.25;
    }
  }

  return score;
};

const findBestWindowStart = (
  bodyLower: string,
  tokens: string[],
  windowLength: number
): number | null => {
  if (tokens.length === 0) {
    return null;
  }

  const hitPositions: number[] = [];
  const maxHits = 200;

  for (const token of tokens) {
    if (token.length === 0) {
      continue;
    }

    let searchFrom = 0;
    while (hitPositions.length < maxHits) {
      const idx = bodyLower.indexOf(token, searchFrom);
      if (idx === -1) {
        break;
      }
      hitPositions.push(idx);
      searchFrom = idx + Math.max(1, token.length);
    }
  }

  if (hitPositions.length === 0) {
    return null;
  }

  hitPositions.sort((a, b) => a - b);

  let bestCount = 0;
  let bestStartHit = hitPositions[0]!;
  let bestEndHit = hitPositions[0]!;
  let left = 0;

  for (let right = 0; right < hitPositions.length; right++) {
    while (hitPositions[right]! - hitPositions[left]! > windowLength) {
      left++;
    }

    const count = right - left + 1;
    if (count > bestCount) {
      bestCount = count;
      bestStartHit = hitPositions[left]!;
      bestEndHit = hitPositions[right]!;
    }
  }

  const center = Math.floor((bestStartHit + bestEndHit) / 2);
  const rawStart = Math.max(0, center - Math.floor(windowLength / 2));
  return Math.min(rawStart, Math.max(0, bodyLower.length - windowLength));
};

export const buildNoteSnippet = (
  body: string,
  tokens: string[],
  maxChars: number
): string => {
  if (maxChars <= 0 || body.length === 0) {
    return '';
  }

  if (body.length <= maxChars) {
    return body;
  }

  const bodyLower = body.toLowerCase();
  const reserveForEllipsis = maxChars > 6 ? 6 : 0;
  const innerMax = Math.max(1, maxChars - reserveForEllipsis);
  const hitStart = findBestWindowStart(bodyLower, tokens, innerMax);
  const start = hitStart ?? 0;
  const end = Math.min(body.length, start + innerMax);
  const slice = body.slice(start, end).trim();

  const prefix = start > 0 ? '...' : '';
  const suffix = end < body.length ? '...' : '';
  return `${prefix}${slice}${suffix}`;
};

export const buildSourceExcerpt = (
  body: string,
  tokens: string[],
  maxChars = DEFAULT_EXCERPT_CHARS
): string => {
  const flat = body.replace(/\s+/g, ' ').trim();
  if (flat.length === 0) {
    return '';
  }

  return buildNoteSnippet(flat, tokens, maxChars);
};

const waterFill = (lengths: number[], budget: number): number[] => {
  const result = lengths.map(() => 0);
  const remainingIndices = lengths
    .map((len, idx) => (len > 0 ? idx : -1))
    .filter((idx) => idx >= 0);

  let remainingBudget = Math.max(0, budget);

  while (remainingBudget > 0 && remainingIndices.length > 0) {
    const share = Math.floor(remainingBudget / remainingIndices.length);
    if (share === 0) {
      for (const idx of remainingIndices) {
        if (remainingBudget <= 0) {
          break;
        }
        if (result[idx]! < lengths[idx]!) {
          result[idx] = result[idx]! + 1;
          remainingBudget--;
        }
      }
      break;
    }

    let satisfiedAny = false;
    const nextIndices: number[] = [];

    for (const idx of remainingIndices) {
      const need = lengths[idx]! - result[idx]!;
      if (need <= share) {
        result[idx] = lengths[idx]!;
        remainingBudget -= need;
        satisfiedAny = true;
      } else {
        nextIndices.push(idx);
      }
    }

    if (!satisfiedAny) {
      for (const idx of remainingIndices) {
        result[idx] = result[idx]! + share;
        remainingBudget -= share;
      }

      for (const idx of remainingIndices) {
        if (remainingBudget <= 0) {
          break;
        }
        if (result[idx]! < lengths[idx]!) {
          result[idx] = result[idx]! + 1;
          remainingBudget--;
        }
      }
      break;
    }

    remainingIndices.length = 0;
    remainingIndices.push(...nextIndices);
  }

  return result;
};

export const allocateContextBudgets = (
  lengths: number[],
  maxContextChars: number,
  primaryPriority: boolean
): number[] => {
  if (lengths.length === 0) {
    return [];
  }

  const safeBudget = Math.max(0, maxContextChars);
  const totalLength = lengths.reduce((sum, len) => sum + Math.max(0, len), 0);
  if (totalLength <= safeBudget) {
    return lengths.map((len) => Math.max(0, len));
  }

  if (primaryPriority && lengths.length > 1) {
    const mainLength = Math.max(0, lengths[0]!);
    const subLengths = lengths.slice(1).map((len) => Math.max(0, len));
    const subTotal = subLengths.reduce((sum, len) => sum + len, 0);
    const mainTarget = Math.min(
      mainLength,
      Math.max(Math.floor(safeBudget * 0.6), safeBudget - subTotal)
    );
    const subAllocations = waterFill(subLengths, safeBudget - mainTarget);
    const usedBySub = subAllocations.reduce((sum, len) => sum + len, 0);
    const finalMain = Math.min(mainLength, safeBudget - usedBySub);

    return [finalMain, ...subAllocations];
  }

  return waterFill(
    lengths.map((len) => Math.max(0, len)),
    safeBudget
  );
};

export const escapeNoteTitle = (title: string): string => {
  const cleaned = title
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim();

  if (cleaned.length === 0) {
    return 'Untitled';
  }

  return cleaned.length > MAX_TITLE_CHARS
    ? cleaned.slice(0, MAX_TITLE_CHARS)
    : cleaned;
};

export const escapeNoteBody = (body: string): string => {
  return body.replace(/<\/note\s*>/gi, '<\\/note>');
};

export const resolveLanguage = (
  locale?: string,
  question?: string
): {
  locale: string;
  targetLanguage: string;
  isTraditionalChinese: boolean;
} => {
  const rawLocale = locale?.trim() || 'en';
  const normalized = rawLocale.toLowerCase();

  if (
    normalized === 'zh-tw' ||
    normalized === 'zh-hant' ||
    normalized.startsWith('zh-hant-')
  ) {
    return {
      locale: rawLocale,
      targetLanguage: 'Traditional Chinese (繁體中文)',
      isTraditionalChinese: true,
    };
  }

  if (normalized === 'en' || normalized.startsWith('en-')) {
    if (question && HAN_SCRIPT_REGEX.test(question)) {
      return {
        locale: 'zh-TW',
        targetLanguage: 'Traditional Chinese (繁體中文)',
        isTraditionalChinese: true,
      };
    }

    return {
      locale: rawLocale,
      targetLanguage: 'English',
      isTraditionalChinese: false,
    };
  }

  return {
    locale: rawLocale,
    targetLanguage: rawLocale,
    isTraditionalChinese: false,
  };
};

export const getShortCircuitMessage = (
  kind: 'empty_page' | 'no_accessible_pages' | 'no_matching_content',
  isTraditionalChinese: boolean,
  accessibleCount = 0
): string => {
  if (kind === 'empty_page') {
    return isTraditionalChinese
      ? '此頁面目前沒有可分析的文字或圖片內容。'
      : 'This page currently has no text or image content to analyze.';
  }

  if (kind === 'no_accessible_pages') {
    return isTraditionalChinese
      ? '此工作區目前沒有您有權限存取的頁面。'
      : 'There are no pages you have access to in this workspace.';
  }

  return isTraditionalChinese
    ? `在您的 ${accessibleCount} 篇可讀頁面中找不到符合的內容，請嘗試換個關鍵字，或切換至「目前頁面」直接提問。`
    : `Could not find matching content across your ${accessibleCount} accessible page(s). Try different keywords or switch to "Current page" scope.`;
};

const toTimestamp = (updatedAt: string | null, createdAt: string): number => {
  const ts = Date.parse(updatedAt ?? createdAt);
  return Number.isFinite(ts) ? ts : 0;
};

const pageDetailToCandidate = (
  detail: PluginPageDetail,
  level = 0
): CandidatePage => ({
  nodeId: detail.id,
  spaceId: detail.spaceId,
  spaceName: detail.spaceName?.trim() || '',
  title: detail.title.trim() || 'Untitled',
  body: detail.text.trim(),
  updatedAt: toTimestamp(detail.updatedAt, detail.createdAt),
  level,
  score: 0,
});

const summaryToCandidate = (summary: PluginPageSummary): CandidatePage => ({
  nodeId: summary.id,
  spaceId: summary.spaceId,
  spaceName: summary.spaceName?.trim() || '',
  title: summary.title.trim() || 'Untitled',
  body: '',
  updatedAt: toTimestamp(summary.updatedAt, summary.createdAt),
  level: 0,
  score: 0,
});

export const buildWorkspaceIndexBlock = (
  spaces: PluginSpaceSummary[],
  summaries: PluginPageSummary[]
): string => {
  const spaceNames = new Map<string, string>();
  for (const sp of spaces) {
    spaceNames.set(sp.id, escapeNoteTitle(sp.name));
  }
  for (const page of summaries) {
    if (!spaceNames.has(page.spaceId) && page.spaceName) {
      spaceNames.set(page.spaceId, escapeNoteTitle(page.spaceName));
    }
  }

  if (spaceNames.size === 0 && summaries.length === 0) {
    return '';
  }

  const pagesBySpace = new Map<string, string[]>();
  for (const spaceId of spaceNames.keys()) {
    pagesBySpace.set(spaceId, []);
  }
  for (const page of summaries.slice(0, 100)) {
    const list = pagesBySpace.get(page.spaceId) ?? [];
    list.push(escapeNoteTitle(page.title));
    pagesBySpace.set(page.spaceId, list);
  }

  const lines: string[] = [
    `<workspace_index total_spaces="${spaceNames.size}" total_pages="${summaries.length}">`,
  ];
  for (const [spaceId, name] of spaceNames) {
    const titles = pagesBySpace.get(spaceId) ?? [];
    if (titles.length === 0) {
      lines.push(`<space name="${name}">(no pages)</space>`);
    } else {
      lines.push(`<space name="${name}">${titles.join(', ')}</space>`);
    }
  }
  lines.push('</workspace_index>');
  return lines.join('\n');
};

export const loadAndCompressPageImages = async ({
  client,
  pageIds,
  maxImages,
  imageMaxEdge,
  imageQuality,
  signal,
}: {
  client: ColanodePluginClient;
  pageIds: string[];
  maxImages: number;
  imageMaxEdge: number;
  imageQuality: number;
  signal: AbortSignal;
}): Promise<LlmImageInput[]> => {
  if (maxImages <= 0 || pageIds.length === 0) {
    return [];
  }

  const fileRefs: PluginFileSummary[] = [];
  for (const pageId of pageIds) {
    if (signal.aborted || fileRefs.length >= Math.max(maxImages * 3, 12)) {
      break;
    }

    try {
      const files = await client.getPageFiles(pageId, signal);
      for (const file of files) {
        if (file.subtype === 'image') {
          fileRefs.push(file);
        }
      }
    } catch {
      // Skip page image listing failures so text Q&A continues.
    }
  }

  const images: LlmImageInput[] = [];
  for (const file of fileRefs) {
    if (signal.aborted || images.length >= maxImages) {
      break;
    }

    try {
      const rawBuffer = await client.downloadFileBytes(
        file.id,
        MAX_IMAGE_SOURCE_BYTES,
        signal
      );
      const compressed = await sharp(rawBuffer)
        .rotate()
        .resize({
          width: imageMaxEdge,
          height: imageMaxEdge,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: imageQuality })
        .toBuffer();

      images.push({
        dataUrl: `data:image/jpeg;base64,${compressed.toString('base64')}`,
      });
    } catch {
      // Skip individual corrupt or unreadable images.
    }
  }

  return images;
};

const selectPagesWithTitleRouter = async ({
  candidates,
  question,
  maxSources,
  config,
  signal,
  fetchFn,
}: {
  candidates: CandidatePage[];
  question: string;
  maxSources: number;
  config: AiPluginConfig;
  signal: AbortSignal;
  fetchFn: FetchLike;
}): Promise<CandidatePage[]> => {
  const list = candidates.slice(0, MAX_TITLE_ROUTER_PAGES);
  if (list.length === 0) {
    return [];
  }

  const catalog = list
    .map((page, idx) => {
      const safeTitle = escapeNoteTitle(page.title);
      const dateStr =
        page.updatedAt > 0
          ? ` (updated: ${formatLocalDate(new Date(page.updatedAt))})`
          : '';
      return `[${idx + 1}] ${safeTitle}${dateStr}`;
    })
    .join('\n');

  const routerSystemPrompt = [
    'You are a note selector for Colanode.',
    'Given a list of accessible page titles and a user question, choose the most relevant page numbers.',
    `Reply strictly with a JSON array of up to ${maxSources} 1-based integers, e.g. [1, 3].`,
    'If none seem relevant, reply with [].',
    'Do not include any explanation.',
  ].join('\n');

  const routerUserPrompt = [
    'Accessible page titles:',
    catalog,
    '',
    `Question: ${question}`,
  ].join('\n');

  try {
    const raw = await callLlm({
      config,
      systemPrompt: routerSystemPrompt,
      userPrompt: routerUserPrompt,
      temperatureOverride: 0,
      maxTokensOverride: 128,
      signal,
      fetchFn,
    });

    const indices = parseRouterIndices(raw, list.length, maxSources);
    return indices.map((idx) => list[idx]!).filter(Boolean);
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return [];
  }
};

const formatNoteBlocks = (
  pages: CandidatePage[],
  budgets: number[],
  tokens: string[]
): { formattedNotes: string; sources: AiSource[] } => {
  const blocks: string[] = [];
  const sources: AiSource[] = [];

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i]!;
    const budget = budgets[i] ?? 0;
    const rawSnippet =
      page.body.length > 0
        ? buildNoteSnippet(page.body, tokens, budget)
        : '(Title only — no body text)';
    const escapedTitle = escapeNoteTitle(page.title);
    const escapedBody = escapeNoteBody(rawSnippet);
    const updatedAttr =
      page.updatedAt > 0
        ? ` updated="${formatLocalDate(new Date(page.updatedAt))}"`
        : '';

    const spaceAttr = page.spaceName
      ? ` space="${escapeNoteTitle(page.spaceName)}"`
      : '';

    blocks.push(
      `<note index="${i + 1}"${spaceAttr} title="${escapedTitle}"${updatedAttr}>\n${escapedBody}\n</note>`
    );

    sources.push({
      nodeId: page.nodeId,
      title: page.title,
      spaceId: page.spaceId,
      excerpt: buildSourceExcerpt(page.body, tokens),
    });
  }

  return {
    formattedNotes: blocks.join('\n\n'),
    sources,
  };
};

export type RetrieveResult =
  | {
      ok: true;
      kind: 'notes';
      formattedNotes: string;
      sources: AiSource[];
      images: LlmImageInput[];
    }
  | {
      ok: true;
      kind: 'empty_page' | 'no_accessible_pages' | 'no_matching_content';
      accessibleCount?: number;
    }
  | {
      ok: false;
      error: string;
    };

export const retrieveNotesAndImages = async ({
  client,
  question,
  nodeId,
  includeSubpages,
  includeImages,
  config,
  signal,
  fetchFn = fetch,
}: {
  client: ColanodePluginClient;
  question: string;
  nodeId?: string;
  includeSubpages: boolean;
  includeImages: boolean;
  config: AiPluginConfig;
  signal: AbortSignal;
  fetchFn?: FetchLike;
}): Promise<RetrieveResult> => {
  const { maxSources, maxContextChars, maxImages, imageMaxEdge, imageQuality } =
    config;
  const tokens = tokenizeQuery(question);
  const shouldLoadImages = includeImages && maxImages > 0;

  // 1. Current page mode
  if (nodeId) {
    const mainDetail = await client.getPage(nodeId, signal);
    if (!mainDetail) {
      return { ok: false, error: 'Access to the requested page was revoked.' };
    }

    const selected: CandidatePage[] = [pageDetailToCandidate(mainDetail, 0)];

    if (includeSubpages && maxSources > 1) {
      const seen = new Set<string>([mainDetail.id]);
      const queue: Array<{ id: string; level: number }> = mainDetail.childPageIds.map(
        (id) => ({ id, level: 1 })
      );

      while (queue.length > 0 && selected.length < maxSources) {
        const next = queue.shift()!;
        if (seen.has(next.id)) {
          continue;
        }
        seen.add(next.id);

        const detail = await client.getPage(next.id, signal);
        if (!detail) {
          continue;
        }

        const candidate = pageDetailToCandidate(detail, next.level);
        candidate.score = scoreNote(candidate.title, candidate.body, tokens);
        selected.push(candidate);

        for (const childId of detail.childPageIds) {
          if (!seen.has(childId)) {
            queue.push({ id: childId, level: next.level + 1 });
          }
        }
      }
    }

    const images = shouldLoadImages
      ? await loadAndCompressPageImages({
          client,
          pageIds: selected.map((page) => page.nodeId),
          maxImages,
          imageMaxEdge,
          imageQuality,
          signal,
        })
      : [];

    const hasText = selected.some((page) => page.body.length > 0);
    if (!hasText && images.length === 0) {
      return { ok: true, kind: 'empty_page' };
    }

    const budgets = allocateContextBudgets(
      selected.map((page) => page.body.length),
      maxContextChars,
      true
    );
    const { formattedNotes, sources } = formatNoteBlocks(selected, budgets, tokens);
    return { ok: true, kind: 'notes', formattedNotes, sources, images };
  }

  // 2. Workspace mode
  const [spaces, summaries] = await Promise.all([
    client.listAccessibleSpaces(signal).catch(() => [] as PluginSpaceSummary[]),
    client.listAccessiblePages({
      maxPages: MAX_CANDIDATE_PAGES,
      signal,
    }),
  ]);

  if (summaries.length === 0 && spaces.length === 0) {
    return { ok: true, kind: 'no_accessible_pages' };
  }

  const workspaceIndexBlock = buildWorkspaceIndexBlock(spaces, summaries);
  if (summaries.length === 0 && spaces.length > 0) {
    return {
      ok: true,
      kind: 'notes',
      formattedNotes: workspaceIndexBlock,
      sources: [],
      images: [],
    };
  }

  const intent = detectQueryIntent(question);
  const todayIso = formatLocalDate(new Date());
  const todayVariants = getTodayDateVariants(todayIso);

  const scoreWithIntent = (page: CandidatePage): number => {
    let score = scoreNote(page.title, page.body, tokens);
    if (intent === 'task') {
      const openTasks = countUncheckedTasks(page.body);
      if (openTasks > 0) {
        score += 4 + Math.min(openTasks, 5) * 0.5;
      }
      const lower = `${page.title}\n${page.body}`.toLowerCase();
      if (todayVariants.some((variant) => lower.includes(variant.toLowerCase()))) {
        score += 3;
      }
    } else if (intent === 'overview' && page.body.length > 0) {
      score += 1;
    }
    return score;
  };

  let selected: CandidatePage[] = [];

  if (summaries.length <= FULL_FETCH_THRESHOLD) {
    const details = await mapWithConcurrency(
      summaries,
      API_FETCH_CONCURRENCY,
      (summary) => client.getPage(summary.id, signal)
    );
    const candidates = details
      .filter((item): item is PluginPageDetail => item !== null)
      .map((detail) => {
        const page = pageDetailToCandidate(detail, 0);
        page.score = scoreWithIntent(page);
        return page;
      });

    const scoredHits = candidates
      .filter((page) => page.score > 0)
      .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);

    if (scoredHits.length > 0) {
      selected = scoredHits.slice(0, maxSources);
    } else {
      const imageBearingIds = new Set<string>();
      if (shouldLoadImages) {
        const emptyPages = candidates.filter((page) => page.body.length === 0);
        const fileLists = await mapWithConcurrency(
          emptyPages,
          API_FETCH_CONCURRENCY,
          (page) => client.getPageFiles(page.nodeId, signal)
        );
        emptyPages.forEach((page, idx) => {
          const files = fileLists[idx] ?? [];
          if (files.some((f) => f.subtype === 'image')) {
            imageBearingIds.add(page.nodeId);
            page.hasImages = true;
          }
        });
      }

      const readable = candidates
        .filter((page) => page.body.length > 0 || imageBearingIds.has(page.nodeId))
        .sort((a, b) => b.updatedAt - a.updatedAt);

      if (readable.length > 0 && readable.length <= SMALL_WORKSPACE_PAGE_THRESHOLD) {
        selected = readable.slice(0, maxSources);
      } else if (readable.length > SMALL_WORKSPACE_PAGE_THRESHOLD) {
        selected = await selectPagesWithTitleRouter({
          candidates: readable,
          question,
          maxSources,
          config,
          signal,
          fetchFn,
        });
      }
    }
  } else {
    const titleCandidates = summaries
      .map(summaryToCandidate)
      .sort((a, b) => b.updatedAt - a.updatedAt);

    if (intent === 'task' || intent === 'overview') {
      const recent = titleCandidates.slice(0, FULL_FETCH_THRESHOLD);
      const details = await mapWithConcurrency(
        recent,
        API_FETCH_CONCURRENCY,
        (page) => client.getPage(page.nodeId, signal)
      );
      const fetched = details
        .filter((item): item is PluginPageDetail => item !== null)
        .map((detail) => {
          const page = pageDetailToCandidate(detail, 0);
          page.score = scoreWithIntent(page);
          return page;
        })
        .filter((page) => page.score > 0)
        .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);

      selected = fetched.slice(0, maxSources);
    }

    if (selected.length === 0) {
      const titleHits = titleCandidates
        .map((page) => ({
          ...page,
          score: scoreNote(page.title, '', tokens),
        }))
        .filter((page) => page.score > 0)
        .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);

      let chosenSummaries: CandidatePage[] = titleHits.slice(0, maxSources);
      if (chosenSummaries.length === 0) {
        chosenSummaries = await selectPagesWithTitleRouter({
          candidates: titleCandidates,
          question,
          maxSources,
          config,
          signal,
          fetchFn,
        });
      }

      if (chosenSummaries.length > 0) {
        const details = await mapWithConcurrency(
          chosenSummaries,
          API_FETCH_CONCURRENCY,
          (page) => client.getPage(page.nodeId, signal)
        );
        selected = details
          .filter((item): item is PluginPageDetail => item !== null)
          .map((detail) => pageDetailToCandidate(detail, 0));
      }
    }
  }

  if (selected.length === 0) {
    return {
      ok: true,
      kind: 'no_matching_content',
      accessibleCount: summaries.length,
    };
  }

  const images = shouldLoadImages
    ? await loadAndCompressPageImages({
        client,
        pageIds: selected.map((page) => page.nodeId),
        maxImages,
        imageMaxEdge,
        imageQuality,
        signal,
      })
    : [];

  const budgets = allocateContextBudgets(
    selected.map((page) => page.body.length),
    maxContextChars,
    false
  );
  const { formattedNotes, sources } = formatNoteBlocks(selected, budgets, tokens);
  const combinedNotes =
    workspaceIndexBlock.length > 0
      ? `${workspaceIndexBlock}\n\n${formattedNotes}`
      : formattedNotes;
  return { ok: true, kind: 'notes', formattedNotes: combinedNotes, sources, images };
};
