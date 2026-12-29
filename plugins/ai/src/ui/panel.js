(function () {
  'use strict';

  var STRINGS = {
    en: {
      readOnly: 'Read-Only',
      available: 'Provider ready',
      offline: 'Provider offline',
      disabled: 'Provider not configured',
      checking: 'Checking provider…',
      placeholder: 'Ask a question about your notes… (Enter to send, Ctrl+Enter for newline)',
      scopeAll: 'All notes',
      scopePage: 'Current page',
      subpages: 'Include subpages',
      images: 'Include images',
      ask: 'Ask AI',
      cancel: 'Cancel',
      clear: 'Clear',
      copy: 'Copy answer',
      copied: 'Copied',
      queued: 'Queued (position {{pos}})…',
      thinking: 'Searching notes and generating answer…',
      cancelled: 'Request cancelled.',
      sources: 'Sources',
      recent: 'Recent queries',
      metaSummary: '{{sources}} note(s) · {{images}} image(s) · {{sec}}s · Read-Only',
      errorPrefix: 'Error: ',
    },
    'zh-TW': {
      readOnly: '唯讀模式',
      available: '模型連線正常',
      offline: '模型無法連線',
      disabled: '尚未設定模型',
      checking: '檢查模型連線中…',
      placeholder: '輸入想詢問筆記的問題…（Enter 送出，Ctrl+Enter 換行）',
      scopeAll: '所有可讀筆記',
      scopePage: '目前頁面',
      subpages: '含子頁面',
      images: '包含圖片',
      ask: '詢問 AI',
      cancel: '取消',
      clear: '清除',
      copy: '複製回答',
      copied: '已複製',
      queued: '排隊中（第 {{pos}} 位）…',
      thinking: '正在檢索筆記並生成回答…',
      cancelled: '已取消請求。',
      sources: '參考來源',
      recent: '最近查詢',
      metaSummary: '已檢索 {{sources}} 篇筆記 · {{images}} 張圖片 · {{sec}} 秒 · 唯讀',
      errorPrefix: '錯誤：',
    },
  };

  var metaLocale = document.querySelector('meta[name="colanode-locale"]');
  var state = {
    locale: (metaLocale && metaLocale.getAttribute('content')) || 'en',
    activeNodeId: null,
    scope: 'all',
    maxImages: 0,
    available: false,
    activeJobId: null,
    pollTimer: null,
    pollCount: 0,
    lastAnswer: '',
    recent: [],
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
    readOnly: document.getElementById('readonly-pill'),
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
    askBtn: document.getElementById('ask-btn'),
    cancelBtn: document.getElementById('cancel-btn'),
    clearBtn: document.getElementById('clear-btn'),
    resultCard: document.getElementById('result-card'),
    resultMeta: document.getElementById('result-meta'),
    copyBtn: document.getElementById('copy-btn'),
    answerBody: document.getElementById('answer-body'),
    sourcesWrap: document.getElementById('sources-wrap'),
    sourcesTitle: document.getElementById('sources-title'),
    sourcesList: document.getElementById('sources-list'),
    recentWrap: document.getElementById('recent-wrap'),
    recentTitle: document.getElementById('recent-title'),
    recentList: document.getElementById('recent-list'),
  };

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function applyLabels() {
    el.readOnly.textContent = t('readOnly');
    el.question.placeholder = t('placeholder');
    el.scopeAll.textContent = t('scopeAll');
    el.scopePage.textContent = t('scopePage');
    el.subpagesLabel.textContent = t('subpages');
    el.imagesLabel.textContent = t('images');
    el.askBtn.textContent = t('ask');
    el.cancelBtn.textContent = t('cancel');
    el.clearBtn.textContent = t('clear');
    el.copyBtn.textContent = t('copy');
    el.sourcesTitle.textContent = t('sources');
    el.recentTitle.textContent = t('recent');
    syncScopeButtons();
  }

  function syncScopeButtons() {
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

  function navigateToNode(nodeId) {
    if (!nodeId) return;
    window.parent.postMessage({ type: 'colanode:navigate', nodeId: nodeId }, '*');
  }

  function appendInline(parent, text, sources) {
    var pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[\d+\])/g;
    var last = 0;
    var match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > last) {
        parent.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      var token = match[0];
      if (token.indexOf('**') === 0 && token.lastIndexOf('**') === token.length - 2) {
        var strong = document.createElement('strong');
        strong.textContent = token.slice(2, -2);
        parent.appendChild(strong);
      } else if (token.charAt(0) === '`' && token.charAt(token.length - 1) === '`') {
        var code = document.createElement('code');
        code.textContent = token.slice(1, -1);
        parent.appendChild(code);
      } else if (token.charAt(0) === '[' && token.charAt(token.length - 1) === ']') {
        var num = Number(token.slice(1, -1));
        var source = sources && num >= 1 && num <= sources.length ? sources[num - 1] : null;
        if (source) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'cite-btn';
          btn.textContent = token;
          btn.title = source.title;
          btn.addEventListener('click', function () {
            navigateToNode(source.nodeId);
          });
          parent.appendChild(btn);
        } else {
          parent.appendChild(document.createTextNode(token));
        }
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
      if (line.trim().indexOf('```') === 0) {
        i++;
        var codeLines = [];
        while (i < lines.length && lines[i].trim().indexOf('```') !== 0) {
          codeLines.push(lines[i]);
          i++;
        }
        i++;
        var pre = document.createElement('pre');
        var codeEl = document.createElement('code');
        codeEl.textContent = codeLines.join('\n');
        pre.appendChild(codeEl);
        container.appendChild(pre);
        continue;
      }

      if (line.trim() === '') {
        i++;
        continue;
      }

      var headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
      if (headingMatch) {
        var h = document.createElement(headingMatch[1].length <= 2 ? 'h3' : 'h4');
        appendInline(h, headingMatch[2], sources);
        container.appendChild(h);
        i++;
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

  function renderRecent() {
    clearNode(el.recentList);
    if (state.recent.length === 0) {
      el.recentWrap.classList.add('hidden');
      return;
    }
    el.recentWrap.classList.remove('hidden');
    state.recent.forEach(function (q) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-item';
      btn.textContent = q;
      btn.addEventListener('click', function () {
        el.question.value = q;
        el.question.focus();
      });
      el.recentList.appendChild(btn);
    });
  }

  function stopPolling() {
    if (state.pollTimer) {
      window.clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function setBusy(busy) {
    el.askBtn.disabled = busy || !state.available;
    el.cancelBtn.classList.toggle('hidden', !busy);
    if (busy) {
      el.copyBtn.classList.add('hidden');
      el.clearBtn.classList.add('hidden');
    }
  }

  function refreshStatus() {
    el.statusText.textContent = t('checking');
    fetch('./api/status', { method: 'GET' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        state.maxImages = Number(data.maxImages || 0);
        state.available = Boolean(data.enabled && data.available);
        el.dot.className = 'dot ' + (state.available ? 'ok' : 'offline');
        if (!data.enabled) {
          el.statusText.textContent = t('disabled');
        } else if (data.available) {
          el.statusText.textContent = t('available');
        } else {
          el.statusText.textContent = t('offline');
        }
        el.askBtn.disabled = !state.available || Boolean(state.activeJobId);
        syncScopeButtons();
      })
      .catch(function () {
        state.available = false;
        el.dot.className = 'dot offline';
        el.statusText.textContent = t('offline');
        el.askBtn.disabled = true;
      });
  }

  function showResultError(message) {
    el.resultCard.classList.remove('hidden');
    el.resultMeta.textContent = '';
    el.sourcesWrap.classList.add('hidden');
    el.copyBtn.classList.add('hidden');
    el.clearBtn.classList.remove('hidden');
    clearNode(el.answerBody);
    var p = document.createElement('p');
    p.className = 'error-text';
    p.textContent = t('errorPrefix') + message;
    el.answerBody.appendChild(p);
  }

  function pollJob(jobId) {
    if (state.activeJobId !== jobId) return;
    state.pollCount += 1;
    var delay = state.pollCount <= 3 ? 1000 : state.pollCount <= 8 ? 2000 : 3000;

    state.pollTimer = window.setTimeout(function () {
      fetch('./api/jobs/' + encodeURIComponent(jobId), { method: 'GET' })
        .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (result) {
          if (state.activeJobId !== jobId) return;
          if (!result.ok) {
            state.activeJobId = null;
            setBusy(false);
            showResultError(result.body.message || 'Job failed');
            return;
          }

          var job = result.body;
          if (job.status === 'queued') {
            el.resultMeta.textContent = t('queued', { pos: job.position || 1 });
            pollJob(jobId);
            return;
          }
          if (job.status === 'processing') {
            el.resultMeta.textContent = t('thinking');
            pollJob(jobId);
            return;
          }

          state.activeJobId = null;
          setBusy(false);
          el.clearBtn.classList.remove('hidden');

          if (job.status === 'cancelled') {
            el.resultMeta.textContent = '';
            clearNode(el.answerBody);
            var cp = document.createElement('p');
            cp.textContent = t('cancelled');
            el.answerBody.appendChild(cp);
            el.sourcesWrap.classList.add('hidden');
            return;
          }

          if (job.status === 'failed') {
            showResultError(job.error || 'AI request failed.');
            return;
          }

          state.lastAnswer = job.answer || '';
          var sec = ((job.elapsedMs || 0) / 1000).toFixed(1);
          el.resultMeta.textContent = t('metaSummary', {
            sources: job.sourceCount || 0,
            images: job.imageCount || 0,
            sec: sec,
          });
          renderMarkdown(el.answerBody, state.lastAnswer, job.sources || []);
          el.copyBtn.classList.toggle('hidden', state.lastAnswer.length === 0);

          clearNode(el.sourcesList);
          if (Array.isArray(job.sources) && job.sources.length > 0) {
            el.sourcesWrap.classList.remove('hidden');
            job.sources.forEach(function (src, idx) {
              var chip = document.createElement('button');
              chip.type = 'button';
              chip.className = 'source-chip';
              chip.textContent = '[' + (idx + 1) + '] ' + (src.title || 'Untitled');
              chip.addEventListener('click', function () {
                navigateToNode(src.nodeId);
              });
              el.sourcesList.appendChild(chip);
            });
          } else {
            el.sourcesWrap.classList.add('hidden');
          }
        })
        .catch(function () {
          if (state.activeJobId !== jobId) return;
          pollJob(jobId);
        });
    }, delay);
  }

  el.scopeAll.addEventListener('click', function () {
    state.scope = 'all';
    syncScopeButtons();
  });

  el.scopePage.addEventListener('click', function () {
    if (!state.activeNodeId) return;
    state.scope = 'page';
    syncScopeButtons();
  });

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
    var question = el.question.value.trim();
    if (!question || state.activeJobId || !state.available) return;

    state.recent = [question].concat(state.recent.filter(function (item) { return item !== question; })).slice(0, 8);
    renderRecent();

    el.resultCard.classList.remove('hidden');
    el.resultMeta.textContent = t('thinking');
    clearNode(el.answerBody);
    el.sourcesWrap.classList.add('hidden');
    setBusy(true);
    state.pollCount = 0;

    var payload = {
      question: question,
      locale: state.locale,
      includeSubpages: state.scope === 'page' && el.includeSubpages.checked,
      includeImages: state.maxImages > 0 && el.includeImages.checked,
    };
    if (state.scope === 'page' && state.activeNodeId) {
      payload.nodeId = state.activeNodeId;
    }

    fetch('./api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
      .then(function (result) {
        if (!result.ok) {
          setBusy(false);
          showResultError(result.body.message || 'Request rejected');
          return;
        }
        state.activeJobId = result.body.jobId;
        if (result.body.status === 'queued') {
          el.resultMeta.textContent = t('queued', { pos: result.body.position || 1 });
        }
        pollJob(state.activeJobId);
      })
      .catch(function (err) {
        setBusy(false);
        showResultError(err && err.message ? err.message : 'Network error');
      });
  });

  el.cancelBtn.addEventListener('click', function () {
    var jobId = state.activeJobId;
    if (!jobId) return;
    stopPolling();
    fetch('./api/jobs/' + encodeURIComponent(jobId) + '/cancel', { method: 'POST' })
      .finally(function () {
        state.activeJobId = null;
        setBusy(false);
        el.clearBtn.classList.remove('hidden');
        el.resultMeta.textContent = '';
        clearNode(el.answerBody);
        var p = document.createElement('p');
        p.textContent = t('cancelled');
        el.answerBody.appendChild(p);
      });
  });

  el.clearBtn.addEventListener('click', function () {
    stopPolling();
    state.activeJobId = null;
    state.lastAnswer = '';
    el.resultCard.classList.add('hidden');
    el.clearBtn.classList.add('hidden');
    el.copyBtn.classList.add('hidden');
    clearNode(el.answerBody);
    clearNode(el.sourcesList);
  });

  el.copyBtn.addEventListener('click', function () {
    if (!state.lastAnswer) return;
    var done = function () {
      el.copyBtn.textContent = t('copied');
      window.setTimeout(function () { el.copyBtn.textContent = t('copy'); }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(state.lastAnswer).then(done).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
    function fallbackCopy() {
      var ta = document.createElement('textarea');
      ta.value = state.lastAnswer;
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
    if (typeof data.locale === 'string') {
      state.locale = data.locale;
      applyLabels();
    }
    state.activeNodeId = typeof data.activeNodeId === 'string' ? data.activeNodeId : null;
    syncScopeButtons();
  });

  applyLabels();
  refreshStatus();
  window.parent.postMessage({ type: 'colanode:ready' }, '*');
})();
