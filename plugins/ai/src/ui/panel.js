(function () {
  'use strict';

  var MAX_CHARS = 1000;
  var CHAR_WARN_AT = 800;
  var MAX_ACTIVE_JOBS = 2;
  var MAX_HISTORY = 12;

  var STRINGS = {
    en: {
      readOnly: 'Read-Only',
      available: 'Provider ready',
      offline: 'Provider offline',
      disabled: 'Provider not configured',
      checking: 'Checking provider…',
      offlineBanner: 'AI provider is currently unavailable.',
      retryConn: 'Recheck',
      newQuestion: '+ New',
      emptyTitle: 'Ask about your notes',
      emptyDesc: 'Answers strictly use notes you have access to and cite sources.',
      placeholder: 'Ask a question about your notes…',
      shortcutHint: 'Enter to send · Ctrl+Enter for newline',
      charCount: '{{count}} / {{max}}',
      scopeAll: 'All notes',
      scopePage: 'Current page',
      subpages: 'Include subpages',
      images: 'Include images (max {{max}})',
      ask: 'Ask AI',
      joinQueue: 'Join queue',
      cancel: 'Cancel',
      retry: 'Retry',
      copy: 'Copy answer',
      copied: 'Copied',
      queued: 'Queued (position {{pos}})…',
      thinking: 'Searching notes and generating answer… ({{sec}}s)',
      cancelled: 'Request cancelled.',
      sources: 'Sources',
      history: 'Recent queries',
      metaSummary: '{{sources}} note(s) · {{images}} image(s) · {{sec}}s · Read-Only',
      errorPrefix: 'Error: ',
      statusQueued: 'Queued',
      statusBusy: 'Running',
      statusFailed: 'Failed',
      statusCancelled: 'Cancelled',
    },
    'zh-TW': {
      readOnly: '唯讀模式',
      available: '模型連線正常',
      offline: '模型無法連線',
      disabled: '尚未設定模型',
      checking: '檢查模型連線中…',
      offlineBanner: 'AI 模型目前無法連線或尚未設定。',
      retryConn: '重新檢查',
      newQuestion: '+ 新問題',
      emptyTitle: '詢問你的筆記內容',
      emptyDesc: '僅依據您有權限存取的筆記回答，並附上參考來源。',
      placeholder: '輸入想詢問筆記的問題…',
      shortcutHint: 'Enter 送出 · Ctrl+Enter 換行',
      charCount: '{{count}} / {{max}}',
      scopeAll: '所有可讀筆記',
      scopePage: '目前頁面',
      subpages: '含子頁面',
      images: '包含圖片（最多 {{max}} 張）',
      ask: '詢問 AI',
      joinQueue: '加入排隊',
      cancel: '取消',
      retry: '重試',
      copy: '複製回答',
      copied: '已複製',
      queued: '排隊中（第 {{pos}} 位）…',
      thinking: '正在檢索筆記並生成回答…（{{sec}} 秒）',
      cancelled: '已取消請求。',
      sources: '參考來源',
      history: '最近查詢',
      metaSummary: '已檢索 {{sources}} 篇筆記 · {{images}} 張圖片 · {{sec}} 秒 · 唯讀',
      errorPrefix: '錯誤：',
      statusQueued: '排隊中',
      statusBusy: '生成中',
      statusFailed: '失敗',
      statusCancelled: '已取消',
    },
  };

  var metaLocale = document.querySelector('meta[name="colanode-locale"]');
  var state = {
    locale: (metaLocale && metaLocale.getAttribute('content')) || 'en',
    activeNodeId: null,
    scope: 'all',
    maxImages: 0,
    available: false,
    enabled: false,
    submitting: false,
    entries: [],
    selectedJobId: null,
    pollTimers: {},
    pollCounts: {},
    tickTimer: null,
  };

  function normLocale(raw) {
    if (!raw) return 'en';
    var lower = String(raw).toLowerCase();
    if (lower === 'zh-tw' || lower === 'zh-hant' || lower.indexOf('zh-hant-') === 0) {
      return 'zh-TW';
    }
    return 'en';
  }

  function t(key, vars) {
    var dict = STRINGS[normLocale(state.locale)] || STRINGS.en;
    var text = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : (STRINGS.en[key] || key);
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        text = text.replace('{{' + k + '}}', String(vars[k]));
      });
    }
    return text;
  }

  var el = {
    dot: document.getElementById('status-dot'),
    statusText: document.getElementById('status-text'),
    statusRefreshBtn: document.getElementById('status-refresh-btn'),
    readOnly: document.getElementById('readonly-pill'),
    newBtn: document.getElementById('new-btn'),
    offlineBanner: document.getElementById('offline-banner'),
    offlineText: document.getElementById('offline-text'),
    offlineRetryBtn: document.getElementById('offline-retry-btn'),
    viewport: document.getElementById('viewport'),
    emptyState: document.getElementById('empty-state'),
    emptyTitle: document.getElementById('empty-title'),
    emptyDesc: document.getElementById('empty-desc'),
    activeView: document.getElementById('active-view'),
    questionScopeBadge: document.getElementById('question-scope-badge'),
    questionText: document.getElementById('question-text'),
    loadingBox: document.getElementById('loading-box'),
    loadingText: document.getElementById('loading-text'),
    cancelBtn: document.getElementById('cancel-btn'),
    errorBox: document.getElementById('error-box'),
    errorText: document.getElementById('error-text'),
    retryBtn: document.getElementById('retry-btn'),
    answerWrap: document.getElementById('answer-wrap'),
    resultMeta: document.getElementById('result-meta'),
    copyBtn: document.getElementById('copy-btn'),
    answerBody: document.getElementById('answer-body'),
    sourcesWrap: document.getElementById('sources-wrap'),
    sourcesTitle: document.getElementById('sources-title'),
    sourcesList: document.getElementById('sources-list'),
    historyWrap: document.getElementById('history-wrap'),
    historyTitle: document.getElementById('history-title'),
    historyList: document.getElementById('history-list'),
    form: document.getElementById('ask-form'),
    question: document.getElementById('question'),
    scopeAll: document.getElementById('scope-all'),
    scopePage: document.getElementById('scope-page'),
    subpagesWrap: document.getElementById('subpages-wrap'),
    includeSubpages: document.getElementById('include-subpages'),
    subpagesLabel: document.getElementById('subpages-label'),
    imagesWrap: document.getElementById('images-wrap'),
    includeImages: document.getElementById('include-images'),
    imagesLabel: document.getElementById('images-label'),
    composerHint: document.getElementById('composer-hint'),
    askBtn: document.getElementById('ask-btn'),
  };

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function findEntry(jobId) {
    for (var i = 0; i < state.entries.length; i++) {
      if (state.entries[i].jobId === jobId) return state.entries[i];
    }
    return null;
  }

  function countActiveJobs() {
    var n = 0;
    for (var i = 0; i < state.entries.length; i++) {
      var st = state.entries[i].status;
      if (st === 'queued' || st === 'processing') n++;
    }
    return n;
  }

  function navigateToNode(nodeId) {
    if (!nodeId) return;
    window.parent.postMessage({ type: 'colanode:navigate', nodeId: nodeId }, '*');
  }

  function appendInline(parent, text, sources) {
    var pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*|\[\d+\])/g;
    var last = 0;
    var match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > last) {
        parent.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      var token = match[0];
      if (token.indexOf('**') === 0 && token.lastIndexOf('**') === token.length - 2 && token.length > 4) {
        var strong = document.createElement('strong');
        strong.textContent = token.slice(2, -2);
        parent.appendChild(strong);
      } else if (token.charAt(0) === '`' && token.charAt(token.length - 1) === '`' && token.length > 2) {
        var code = document.createElement('code');
        code.textContent = token.slice(1, -1);
        parent.appendChild(code);
      } else if (token.charAt(0) === '*' && token.charAt(token.length - 1) === '*' && token.length > 2) {
        var em = document.createElement('em');
        em.textContent = token.slice(1, -1);
        parent.appendChild(em);
      } else if (token.charAt(0) === '[' && token.charAt(token.length - 1) === ']') {
        var num = Number(token.slice(1, -1));
        var source = sources && num >= 1 && num <= sources.length ? sources[num - 1] : null;
        if (source) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'cite-btn';
          btn.textContent = token;
          btn.title = source.title;
          btn.addEventListener('click', (function (nid) {
            return function () { navigateToNode(nid); };
          })(source.nodeId));
          parent.appendChild(btn);
        } else {
          parent.appendChild(document.createTextNode(token));
        }
      } else {
        parent.appendChild(document.createTextNode(token));
      }
      last = pattern.lastIndex;
    }
    if (last < text.length) {
      parent.appendChild(document.createTextNode(text.slice(last)));
    }
  }

  function renderMarkdown(container, markdown, sources) {
    clearNode(container);
    var lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      var trimmed = line.trim();
      if (trimmed.indexOf('```') === 0) {
        var lang = trimmed.slice(3).trim();
        i++;
        var codeLines = [];
        while (i < lines.length && lines[i].trim().indexOf('```') !== 0) {
          codeLines.push(lines[i]);
          i++;
        }
        i++;
        var wrap = document.createElement('div');
        wrap.className = 'code-block';
        if (lang) {
          var langEl = document.createElement('div');
          langEl.className = 'code-lang';
          langEl.textContent = lang;
          wrap.appendChild(langEl);
        }
        var pre = document.createElement('pre');
        var codeEl = document.createElement('code');
        codeEl.textContent = codeLines.join('\n');
        pre.appendChild(codeEl);
        wrap.appendChild(pre);
        container.appendChild(wrap);
        continue;
      }

      if (trimmed === '') {
        i++;
        continue;
      }

      var headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
      if (headingMatch) {
        var h = document.createElement(headingMatch[1].length <= 2 ? 'h3' : 'h4');
        appendInline(h, headingMatch[2], sources);
        container.appendChild(h);
        i++;
        continue;
      }

      if (/^>\s?/.test(trimmed)) {
        var bq = document.createElement('blockquote');
        var qLines = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        appendInline(bq, qLines.join(' '), sources);
        container.appendChild(bq);
        continue;
      }

      if (/^\s*[-*]\s+/.test(line)) {
        var ul = document.createElement('ul');
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          var li = document.createElement('li');
          appendInline(li, lines[i].replace(/^\s*[-*]\s+/, ''), sources);
          ul.appendChild(li);
          i++;
        }
        container.appendChild(ul);
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        var ol = document.createElement('ol');
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          var oli = document.createElement('li');
          appendInline(oli, lines[i].replace(/^\s*\d+\.\s+/, ''), sources);
          ol.appendChild(oli);
          i++;
        }
        container.appendChild(ol);
        continue;
      }

      var p = document.createElement('p');
      appendInline(p, line, sources);
      container.appendChild(p);
      i++;
    }
  }

  function updateComposerState() {
    var activeCount = countActiveJobs();
    var len = el.question.value.length;
    el.composerHint.textContent = len >= CHAR_WARN_AT
      ? t('charCount', { count: len, max: MAX_CHARS })
      : t('shortcutHint');

    var disabled = !state.available || state.submitting || activeCount >= MAX_ACTIVE_JOBS;
    el.askBtn.disabled = disabled || el.question.value.trim().length === 0;
    el.askBtn.textContent = activeCount > 0 ? t('joinQueue') : t('ask');

    var hasPage = Boolean(state.activeNodeId);
    el.scopePage.disabled = !hasPage;
    if (!hasPage && state.scope === 'page') {
      state.scope = 'all';
    }
    el.scopeAll.classList.toggle('active', state.scope === 'all');
    el.scopePage.classList.toggle('active', state.scope === 'page');
    el.subpagesWrap.classList.toggle('hidden', state.scope !== 'page');
    el.imagesWrap.classList.toggle('hidden', state.maxImages <= 0);
  }

  function ensureTicker() {
    var hasProcessing = state.entries.some(function (e) { return e.status === 'processing'; });
    if (hasProcessing && !state.tickTimer) {
      state.tickTimer = window.setInterval(function () {
        renderActiveEntry();
      }, 1000);
    } else if (!hasProcessing && state.tickTimer) {
      window.clearInterval(state.tickTimer);
      state.tickTimer = null;
    }
  }

  function renderActiveEntry() {
    var entry = state.selectedJobId ? findEntry(state.selectedJobId) : null;
    el.newBtn.classList.toggle('hidden', state.entries.length === 0);

    if (!entry) {
      el.emptyState.classList.remove('hidden');
      el.activeView.classList.add('hidden');
      return;
    }

    el.emptyState.classList.add('hidden');
    el.activeView.classList.remove('hidden');
    el.questionScopeBadge.textContent = entry.scope === 'page' ? t('scopePage') : t('scopeAll');
    el.questionText.textContent = entry.question;

    el.loadingBox.classList.add('hidden');
    el.errorBox.classList.add('hidden');
    el.answerWrap.classList.add('hidden');
    el.sourcesWrap.classList.add('hidden');

    if (entry.status === 'queued' || entry.status === 'processing') {
      el.loadingBox.classList.remove('hidden');
      if (entry.status === 'queued') {
        el.loadingText.textContent = t('queued', { pos: entry.position || 1 });
      } else {
        var secs = Math.max(0, Math.floor((Date.now() - entry.createdAt) / 1000));
        el.loadingText.textContent = t('thinking', { sec: secs });
      }
      return;
    }

    if (entry.status === 'failed' || entry.status === 'cancelled') {
      el.errorBox.classList.remove('hidden');
      el.errorText.textContent = entry.status === 'cancelled'
        ? t('cancelled')
        : t('errorPrefix') + (entry.error || 'AI request failed.');
      return;
    }

    el.answerWrap.classList.remove('hidden');
    var secStr = ((entry.elapsedMs || 0) / 1000).toFixed(1);
    el.resultMeta.textContent = t('metaSummary', {
      sources: entry.sourceCount || 0,
      images: entry.imageCount || 0,
      sec: secStr,
    });
    renderMarkdown(el.answerBody, entry.answer || '', entry.sources || []);
    el.copyBtn.classList.toggle('hidden', !entry.answer);

    clearNode(el.sourcesList);
    if (Array.isArray(entry.sources) && entry.sources.length > 0) {
      el.sourcesWrap.classList.remove('hidden');
      entry.sources.forEach(function (src, idx) {
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'source-chip';

        var titleEl = document.createElement('span');
        titleEl.className = 'source-title';
        titleEl.textContent = '[' + (idx + 1) + '] ' + (src.title || 'Untitled');
        chip.appendChild(titleEl);

        if (src.excerpt) {
          var excerptEl = document.createElement('span');
          excerptEl.className = 'source-excerpt';
          excerptEl.textContent = src.excerpt;
          chip.appendChild(excerptEl);
        }

        chip.addEventListener('click', function () {
          navigateToNode(src.nodeId);
        });
        el.sourcesList.appendChild(chip);
      });
    }
  }

  function renderHistory() {
    clearNode(el.historyList);
    if (state.entries.length === 0) {
      el.historyWrap.classList.add('hidden');
      return;
    }
    el.historyWrap.classList.remove('hidden');
    state.entries.forEach(function (entry) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'history-item' + (entry.jobId === state.selectedJobId ? ' active' : '');

      var dot = document.createElement('span');
      dot.className = 'dot ' + (
        entry.status === 'completed' ? 'ok' :
        entry.status === 'failed' ? 'offline' :
        entry.status === 'processing' || entry.status === 'queued' ? 'busy' : ''
      );
      btn.appendChild(dot);

      var qEl = document.createElement('span');
      qEl.className = 'history-q';
      qEl.textContent = entry.question;
      btn.appendChild(qEl);

      var metaEl = document.createElement('span');
      metaEl.className = 'history-meta';
      if (entry.status === 'completed') {
        metaEl.textContent = ((entry.elapsedMs || 0) / 1000).toFixed(1) + 's';
      } else if (entry.status === 'processing') {
        metaEl.textContent = t('statusBusy');
      } else if (entry.status === 'queued') {
        metaEl.textContent = t('statusQueued');
      } else if (entry.status === 'cancelled') {
        metaEl.textContent = t('statusCancelled');
      } else {
        metaEl.textContent = t('statusFailed');
      }
      btn.appendChild(metaEl);

      btn.addEventListener('click', function () {
        state.selectedJobId = entry.jobId;
        renderActiveEntry();
        renderHistory();
        el.viewport.scrollTop = 0;
      });
      el.historyList.appendChild(btn);
    });
  }

  function applyLabels() {
    el.readOnly.textContent = t('readOnly');
    el.newBtn.textContent = t('newQuestion');
    el.offlineText.textContent = t('offlineBanner');
    el.offlineRetryBtn.textContent = t('retryConn');
    el.emptyTitle.textContent = t('emptyTitle');
    el.emptyDesc.textContent = t('emptyDesc');
    el.question.placeholder = t('placeholder');
    el.scopeAll.textContent = t('scopeAll');
    el.scopePage.textContent = t('scopePage');
    el.subpagesLabel.textContent = t('subpages');
    el.imagesLabel.textContent = t('images', { max: state.maxImages || 3 });
    el.cancelBtn.textContent = t('cancel');
    el.retryBtn.textContent = t('retry');
    el.copyBtn.textContent = t('copy');
    el.sourcesTitle.textContent = t('sources');
    el.historyTitle.textContent = t('history');
    renderActiveEntry();
    renderHistory();
    updateComposerState();
  }

  function stopPolling(jobId) {
    if (state.pollTimers[jobId]) {
      window.clearTimeout(state.pollTimers[jobId]);
      delete state.pollTimers[jobId];
    }
    delete state.pollCounts[jobId];
  }

  function pollJob(jobId) {
    var entry = findEntry(jobId);
    if (!entry || (entry.status !== 'queued' && entry.status !== 'processing')) {
      stopPolling(jobId);
      ensureTicker();
      return;
    }

    var count = (state.pollCounts[jobId] || 0) + 1;
    state.pollCounts[jobId] = count;
    var delay = count <= 3 ? 1000 : count <= 8 ? 2000 : 3000;

    state.pollTimers[jobId] = window.setTimeout(function () {
      fetch('./api/jobs/' + encodeURIComponent(jobId), { method: 'GET' })
        .then(function (res) {
          return res.json().then(function (body) { return { ok: res.ok, body: body }; });
        })
        .then(function (result) {
          var current = findEntry(jobId);
          if (!current) return;

          if (!result.ok) {
            current.status = 'failed';
            current.error = result.body.message || 'Job failed';
            stopPolling(jobId);
          } else {
            var job = result.body;
            current.status = job.status;
            current.position = job.position || 0;
            current.answer = job.answer || null;
            current.sources = job.sources || [];
            current.sourceCount = job.sourceCount || 0;
            current.imageCount = job.imageCount || 0;
            current.elapsedMs = job.elapsedMs;
            current.error = job.error || null;
          }

          ensureTicker();
          renderActiveEntry();
          renderHistory();
          updateComposerState();

          if (current.status === 'queued' || current.status === 'processing') {
            pollJob(jobId);
          } else {
            stopPolling(jobId);
          }
        })
        .catch(function () {
          pollJob(jobId);
        });
    }, delay);
  }

  function submitRequest(opts) {
    if (!opts.question || state.submitting || !state.available || countActiveJobs() >= MAX_ACTIVE_JOBS) {
      return;
    }

    state.submitting = true;
    updateComposerState();

    var payload = {
      question: opts.question,
      locale: state.locale,
      includeSubpages: opts.scope === 'page' && Boolean(opts.includeSubpages),
      includeImages: state.maxImages > 0 && Boolean(opts.includeImages),
    };
    if (opts.scope === 'page' && opts.nodeId) {
      payload.nodeId = opts.nodeId;
    }

    fetch('./api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (res) {
        return res.json().then(function (body) { return { ok: res.ok, body: body }; });
      })
      .then(function (result) {
        state.submitting = false;
        if (!result.ok) {
          var errId = 'err-' + Date.now();
          state.entries.unshift({
            jobId: errId,
            question: opts.question,
            scope: opts.scope,
            nodeId: opts.nodeId || null,
            includeSubpages: opts.includeSubpages,
            includeImages: opts.includeImages,
            status: 'failed',
            position: 0,
            answer: null,
            sources: [],
            sourceCount: 0,
            imageCount: 0,
            elapsedMs: 0,
            createdAt: Date.now(),
            error: result.body.message || 'Request rejected',
          });
          state.entries = state.entries.slice(0, MAX_HISTORY);
          state.selectedJobId = errId;
          renderActiveEntry();
          renderHistory();
          updateComposerState();
          return;
        }

        var jobId = result.body.jobId;
        state.entries.unshift({
          jobId: jobId,
          question: opts.question,
          scope: opts.scope,
          nodeId: opts.nodeId || null,
          includeSubpages: opts.includeSubpages,
          includeImages: opts.includeImages,
          status: result.body.status || 'processing',
          position: result.body.position || 0,
          answer: null,
          sources: [],
          sourceCount: 0,
          imageCount: 0,
          elapsedMs: null,
          createdAt: Date.now(),
          error: null,
        });
        state.entries = state.entries.slice(0, MAX_HISTORY);
        state.selectedJobId = jobId;
        ensureTicker();
        renderActiveEntry();
        renderHistory();
        updateComposerState();
        el.viewport.scrollTop = 0;
        pollJob(jobId);
      })
      .catch(function (err) {
        state.submitting = false;
        var errId = 'err-' + Date.now();
        state.entries.unshift({
          jobId: errId,
          question: opts.question,
          scope: opts.scope,
          nodeId: opts.nodeId || null,
          includeSubpages: opts.includeSubpages,
          includeImages: opts.includeImages,
          status: 'failed',
          position: 0,
          answer: null,
          sources: [],
          sourceCount: 0,
          imageCount: 0,
          elapsedMs: 0,
          createdAt: Date.now(),
          error: err && err.message ? err.message : 'Network error',
        });
        state.entries = state.entries.slice(0, MAX_HISTORY);
        state.selectedJobId = errId;
        renderActiveEntry();
        renderHistory();
        updateComposerState();
      });
  }

  function refreshStatus() {
    el.statusText.textContent = t('checking');
    fetch('./api/status', { method: 'GET' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        state.maxImages = Number(data.maxImages || 0);
        state.enabled = Boolean(data.enabled);
        state.available = Boolean(data.enabled && data.available);
        el.dot.className = 'dot ' + (state.available ? 'ok' : 'offline');
        if (!data.enabled) {
          el.statusText.textContent = t('disabled');
        } else if (data.available) {
          el.statusText.textContent = t('available');
        } else {
          el.statusText.textContent = t('offline');
        }
        el.offlineBanner.classList.toggle('hidden', state.available);
        el.imagesLabel.textContent = t('images', { max: state.maxImages || 3 });
        updateComposerState();
      })
      .catch(function () {
        state.available = false;
        el.dot.className = 'dot offline';
        el.statusText.textContent = t('offline');
        el.offlineBanner.classList.remove('hidden');
        updateComposerState();
      });
  }

  el.statusRefreshBtn.addEventListener('click', refreshStatus);
  el.offlineRetryBtn.addEventListener('click', refreshStatus);

  el.newBtn.addEventListener('click', function () {
    state.selectedJobId = null;
    renderActiveEntry();
    renderHistory();
    el.question.focus();
  });

  el.scopeAll.addEventListener('click', function () {
    state.scope = 'all';
    updateComposerState();
  });

  el.scopePage.addEventListener('click', function () {
    if (!state.activeNodeId) return;
    state.scope = 'page';
    updateComposerState();
  });

  el.question.addEventListener('input', updateComposerState);

  el.question.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') {
      return;
    }
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      var start = el.question.selectionStart;
      var end = el.question.selectionEnd;
      var value = el.question.value;
      el.question.value = value.slice(0, start) + '\n' + value.slice(end);
      el.question.selectionStart = el.question.selectionEnd = start + 1;
      updateComposerState();
      return;
    }
    if (event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    if (!el.askBtn.disabled) {
      if (typeof el.form.requestSubmit === 'function') {
        el.form.requestSubmit();
      } else {
        el.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      }
    }
  });

  el.form.addEventListener('submit', function (event) {
    event.preventDefault();
    var q = el.question.value.trim();
    if (!q) return;
    var opts = {
      question: q,
      scope: state.scope,
      nodeId: state.scope === 'page' ? state.activeNodeId : null,
      includeSubpages: el.includeSubpages.checked,
      includeImages: el.includeImages.checked,
    };
    el.question.value = '';
    updateComposerState();
    submitRequest(opts);
  });

  el.cancelBtn.addEventListener('click', function () {
    var entry = state.selectedJobId ? findEntry(state.selectedJobId) : null;
    if (!entry) return;
    stopPolling(entry.jobId);
    fetch('./api/jobs/' + encodeURIComponent(entry.jobId) + '/cancel', { method: 'POST' })
      .finally(function () {
        entry.status = 'cancelled';
        ensureTicker();
        renderActiveEntry();
        renderHistory();
        updateComposerState();
      });
  });

  el.retryBtn.addEventListener('click', function () {
    var entry = state.selectedJobId ? findEntry(state.selectedJobId) : null;
    if (!entry) return;
    submitRequest({
      question: entry.question,
      scope: entry.scope,
      nodeId: entry.nodeId,
      includeSubpages: entry.includeSubpages,
      includeImages: entry.includeImages,
    });
  });

  el.copyBtn.addEventListener('click', function () {
    var entry = state.selectedJobId ? findEntry(state.selectedJobId) : null;
    if (!entry || !entry.answer) return;
    var textToCopy = entry.answer;
    var done = function () {
      el.copyBtn.textContent = t('copied');
      window.setTimeout(function () { el.copyBtn.textContent = t('copy'); }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(textToCopy).then(done).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
    function fallbackCopy() {
      var ta = document.createElement('textarea');
      ta.value = textToCopy;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch (_) {}
      ta.remove();
      done();
    }
  });

  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || typeof data !== 'object' || data.type !== 'colanode:context') {
      return;
    }
    if (typeof data.theme === 'string' && (data.theme === 'light' || data.theme === 'dark')) {
      document.documentElement.setAttribute('data-theme', data.theme);
    }
    if (typeof data.locale === 'string') {
      state.locale = data.locale;
      applyLabels();
    }
    state.activeNodeId = typeof data.activeNodeId === 'string' ? data.activeNodeId : null;
    updateComposerState();
  });

  applyLabels();
  refreshStatus();
  window.parent.postMessage({ type: 'colanode:ready' }, '*');
})();
