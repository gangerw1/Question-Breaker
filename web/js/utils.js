(function (App) {
  'use strict';

  App.TYPENAME = { single: '单选', multi: '多选', fill: '填空' };
  App.REASON_TAGS = ['概念混淆', '记忆盲区', '审题粗心', '考点未学', '高频必背'];

  App.el = function (tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  };

  App.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  };

  App.shorten = function (name) {
    return String(name || '')
      .replace(/^课后巩固\s*/, '')
      .replace(/^生理\+?生化\s*/, '')
      .replace(/^生理\s*/, '')
      .replace(/^病理\s*/, '')
      .replace(/\s*课后巩固$/, '')
      .trim() || name;
  };

  App.effAnswer = function (q) {
    if (!q) return null;
    if (q.answer && q.answer.length) return q.answer;
    const rec = App.Store && App.Store.mem.myans[q.id];
    if (!rec) return null;
    if (Array.isArray(rec)) return rec.length ? rec : null;
    return (rec.answer && rec.answer.length) ? rec.answer : null;
  };

  App.highlightText = function (text, keyword) {
    const safe = App.esc(text);
    const kw = (keyword || '').trim();
    if (!kw) return safe;
    const escapedKw = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return safe.replace(new RegExp(escapedKw, 'gi'), function (m) {
      return '<mark>' + m + '</mark>';
    });
  };

  let _toastTimer = null;
  App.toast = function (msg, ms) {
    const t = document.getElementById('toast');
    if (!t) return;
    const ub = document.getElementById('undoBar');
    t.classList.toggle('above-undo', !!(ub && ub.classList.contains('show')));
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 2200);
  };

  App.formatDueDate = function (ts) {
    if (!ts) return '—';
    const now = Date.now();
    if (ts <= now) return '已到期';
    const d = new Date(ts);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const target = new Date(ts); target.setHours(0, 0, 0, 0);
    const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
    if (diffDays <= 0) return '今天';
    if (diffDays === 1) return '明天';
    if (diffDays <= 7) return diffDays + ' 天后';
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  };

  const _pendingHttp = {};
  let _httpSeq = 0;

  window.__onAndroidHttp = function (reqId) {
    const entry = _pendingHttp[reqId];
    if (!entry) return;
    delete _pendingHttp[reqId];
    clearTimeout(entry.timer);
    try {
      const raw = window.AndroidBridge.takeHttpResult(reqId);
      entry.resolve(raw ? JSON.parse(raw) : { ok: false, status: 0, body: '', headers: {}, error: '空响应' });
    } catch (e) {
      entry.resolve({ ok: false, status: 0, body: '', headers: {}, error: (e && e.message) || '解析响应失败' });
    }
  };

  /** 原生 HTTP 桥接与浏览器 fetch 统一请求封装 */
  App.httpRequest = function (method, url, headers, body, opts) {
    const m = String(method || 'GET').toUpperCase();
    const hdrs = headers || {};
    const timeoutMs = (opts && opts.timeoutMs) || 35000;

    if (window.AndroidBridge && typeof AndroidBridge.httpRequest === 'function') {
      return new Promise(function (resolve) {
        const reqId = 'r_' + (++_httpSeq) + '_' + Date.now();
        const timer = setTimeout(function () {
          if (_pendingHttp[reqId]) {
            delete _pendingHttp[reqId];
            resolve({ ok: false, status: 0, body: '', headers: {}, error: '请求超时（' + Math.round(timeoutMs / 1000) + 's）' });
          }
        }, timeoutMs);
        _pendingHttp[reqId] = { resolve: resolve, timer: timer };
        try {
          AndroidBridge.httpRequest(reqId, m, url, JSON.stringify(hdrs), body == null ? '' : String(body));
        } catch (e) {
          clearTimeout(timer);
          delete _pendingHttp[reqId];
          resolve({ ok: false, status: 0, body: '', headers: {}, error: (e && e.message) || '原生请求异常' });
        }
      });
    }

    const fetchOpts = { method: m, headers: hdrs };
    if (m === 'PUT' || m === 'POST') fetchOpts.body = body == null ? '' : String(body);
    let ctrl = null;
    let timer = null;
    if (typeof AbortController !== 'undefined' && timeoutMs > 0) {
      ctrl = new AbortController();
      fetchOpts.signal = ctrl.signal;
      timer = setTimeout(function () {
        try { ctrl.abort(); } catch (e) {}
      }, timeoutMs);
    }
    return fetch(url, fetchOpts).then(function (resp) {
      const outHdrs = {};
      resp.headers.forEach(function (v, k) {
        outHdrs[String(k).toLowerCase()] = v;
      });
      if (m === 'HEAD') {
        if (timer) clearTimeout(timer);
        return { ok: resp.ok, status: resp.status, body: '', headers: outHdrs, error: '' };
      }
      return resp.text().then(function (txt) {
        if (timer) clearTimeout(timer);
        return { ok: resp.ok, status: resp.status, body: txt, headers: outHdrs, error: '' };
      });
    }).catch(function (err) {
      if (timer) clearTimeout(timer);
      const msg = (err && err.name === 'AbortError')
        ? ('请求超时（' + Math.round(timeoutMs / 1000) + 's）')
        : ((err && err.message) || '网络异常');
      return { ok: false, status: 0, body: '', headers: {}, error: msg };
    });
  };

  let _modalOnClose = null;

  App.Modal = {
    isOpen: function () {
      const m = document.getElementById('modalMask');
      return !!(m && m.classList.contains('open'));
    },
    open: function (opts) {
      const mask = document.getElementById('modalMask');
      const title = document.getElementById('modalTitle');
      const body = document.getElementById('modalBody');
      const foot = document.getElementById('modalFoot');
      _modalOnClose = typeof opts.onClose === 'function' ? opts.onClose : null;
      title.textContent = opts.title || '';
      body.innerHTML = '';
      foot.innerHTML = '';
      if (typeof opts.body === 'string') body.innerHTML = opts.body;
      else if (opts.body) body.appendChild(opts.body);
      (opts.buttons || []).forEach(function (cfg) {
        const b = App.el('button', 'btn ' + (cfg.cls || ''), App.esc(cfg.label));
        if (cfg.id) b.id = cfg.id;
        if (cfg.disabled) b.disabled = true;
        b.onclick = function () { if (cfg.onClick) cfg.onClick(b); };
        foot.appendChild(b);
      });
      mask.classList.add('open');
      mask.setAttribute('aria-hidden', 'false');
    },
    close: function () {
      const mask = document.getElementById('modalMask');
      if (!mask) return;
      const cb = _modalOnClose;
      _modalOnClose = null;
      mask.classList.remove('open');
      mask.setAttribute('aria-hidden', 'true');
      if (cb) {
        try { cb(); } catch (e) {}
      }
    }
  };

  /* ---------- 跨卷原题去重判定（供题目检索与狂背本复用） ---------- */
  const DUP_SUB_FROM = '₀₁₂₃₄₅₆₇₈₉⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹（）';
  const DUP_SUB_TO = '0123456789+-0123456789()';
  const DUP_ROMAN = {
    'Ⅰ': 'I', 'Ⅱ': 'II', 'Ⅲ': 'III', 'Ⅳ': 'IV', 'Ⅴ': 'V', 'Ⅵ': 'VI',
    'Ⅶ': 'VII', 'Ⅷ': 'VIII', 'Ⅸ': 'IX', 'Ⅹ': 'X', 'Ⅺ': 'XI', 'Ⅻ': 'XII',
    'ⅰ': 'i', 'ⅱ': 'ii', 'ⅲ': 'iii', 'ⅳ': 'iv', 'ⅴ': 'v', 'ⅵ': 'vi',
    'ⅶ': 'vii', 'ⅷ': 'viii', 'ⅸ': 'ix', 'ⅹ': 'x', 'ⅺ': 'xi', 'ⅻ': 'xii',
  };
  const DUP_PREFIX_RE = /^\s*[（(]\s*(?:\d+\s*分|接上题|\d+\s*[-~～]\s*\d+\s*题共用题干)\s*[)）]\s*/;
  const _qPrintCache = {};

  function dupNorm(s) {
    if (!s) return '';
    let str = String(s).replace(DUP_PREFIX_RE, '');
    let mapped = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str.charAt(i);
      const si = DUP_SUB_FROM.indexOf(ch);
      if (si >= 0) mapped += DUP_SUB_TO.charAt(si);
      else if (DUP_ROMAN[ch]) mapped += DUP_ROMAN[ch];
      else if (ch === '粘') mapped += '黏';
      else mapped += ch;
    }
    return mapped.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
  }

  function buildStrBigrams(s) {
    const map = {};
    let count = 0;
    if (!s) return { map: map, count: 0 };
    if (s.length < 2) {
      map[s] = 1;
      return { map: map, count: 1 };
    }
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      if (!map[bg]) {
        map[bg] = 1;
        count++;
      }
    }
    return { map: map, count: count };
  }

  function getBigrams(fp) {
    if (!fp.bigrams) fp.bigrams = buildStrBigrams(fp.stem);
    return fp.bigrams;
  }

  function bigramStats(fa, fb) {
    const ba = getBigrams(fa);
    const bb = getBigrams(fb);
    if (!ba.count || !bb.count) return { jacc: 0, overlap: 0 };
    let inter = 0;
    const keys = Object.keys(ba.map);
    for (let i = 0; i < keys.length; i++) {
      if (bb.map[keys[i]]) inter++;
    }
    const union = ba.count + bb.count - inter;
    const minCnt = ba.count < bb.count ? ba.count : bb.count;
    return {
      jacc: union > 0 ? inter / union : 0,
      overlap: minCnt > 0 ? inter / minCnt : 0,
    };
  }

  function bigramJaccardStr(sa, sb) {
    const ba = buildStrBigrams(sa);
    const bb = buildStrBigrams(sb);
    if (!ba.count || !bb.count) return 0;
    let inter = 0;
    const keys = Object.keys(ba.map);
    for (let i = 0; i < keys.length; i++) {
      if (bb.map[keys[i]]) inter++;
    }
    const union = ba.count + bb.count - inter;
    return union > 0 ? inter / union : 0;
  }

  function getQPrint(q) {
    const id = q && q.id;
    if (id && _qPrintCache[id]) return _qPrintCache[id];
    const opts = [];
    if (q && Array.isArray(q.options)) {
      for (let i = 0; i < q.options.length; i++) {
        const t = dupNorm(q.options[i] && q.options[i].text);
        if (t) opts.push(t);
      }
    }
    const fp = {
      stem: dupNorm(q && q.stem),
      opts: opts,
      isZt: !!(q && (q.bk === 'z' || String(q.id || '').charAt(0) === 'z')),
      type: (q && q.type) || 'single',
      paper: (q && q.paper) || '',
      bigrams: null,
    };
    if (id) _qPrintCache[id] = fp;
    return fp;
  }

  function optOverlap(oa, ob) {
    if (!oa.length || !ob.length) return { ratio: 0, hits: 0 };
    let hits = 0;
    const used = {};
    for (let i = 0; i < oa.length; i++) {
      const a = oa[i];
      for (let j = 0; j < ob.length; j++) {
        if (used[j]) continue;
        const b = ob[j];
        if (a === b || (a.length >= 4 && b.length >= 4 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0))) {
          hits++;
          used[j] = true;
          break;
        }
      }
    }
    const minLen = oa.length < ob.length ? oa.length : ob.length;
    return { ratio: minLen > 0 ? hits / minLen : 0, hits: hits };
  }

  function ansTextsOf(q, eff) {
    const out = [];
    if (!q || !Array.isArray(q.options) || !eff || !eff.length) return out;
    for (let i = 0; i < q.options.length; i++) {
      const o = q.options[i];
      if (eff.indexOf(o.k) >= 0) {
        const t = dupNorm(o.text);
        if (t) out.push(t);
      }
    }
    out.sort();
    return out;
  }

  function hasDupOptKeys(q) {
    if (!q || !Array.isArray(q.options)) return false;
    const seen = {};
    for (let i = 0; i < q.options.length; i++) {
      const k = q.options[i] && q.options[i].k;
      if (k) {
        if (seen[k]) return true;
        seen[k] = true;
      }
    }
    return false;
  }

  function ansTextMatches(x, y) {
    return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0 || bigramJaccardStr(x, y) >= 0.45;
  }

  function hasAnsConflict(qa, qb) {
    const aa = App.effAnswer ? App.effAnswer(qa) : (qa && qa.answer);
    const ab = App.effAnswer ? App.effAnswer(qb) : (qb && qb.answer);
    if (!aa || !aa.length || !ab || !ab.length) return false;
    const ta = ansTextsOf(qa, aa);
    const tb = ansTextsOf(qb, ab);
    if (!ta.length || !tb.length) return false;
    if (ta.length !== tb.length) {
      if (!(hasDupOptKeys(qa) || hasDupOptKeys(qb))) return true;
      const shorter = ta.length < tb.length ? ta : tb;
      const longer = ta.length < tb.length ? tb : ta;
      for (let i = 0; i < shorter.length; i++) {
        let matched = false;
        for (let j = 0; j < longer.length; j++) {
          if (ansTextMatches(shorter[i], longer[j])) {
            matched = true;
            break;
          }
        }
        if (!matched) return true;
      }
      return false;
    }
    for (let i = 0; i < ta.length; i++) {
      if (!ansTextMatches(ta[i], tb[i])) return true;
    }
    return false;
  }

  App.isSameQuestion = function (qa, qb) {
    if (!qa || !qb) return false;
    if (qa.id === qb.id) return true;
    const fa = getQPrint(qa);
    const fb = getQPrint(qb);
    // 历年真题不同年份/题号的历史原题重现属于同考点真题演进，予以保留
    if (fa.isZt && fb.isZt) return false;
    if (!fa.stem || !fb.stem) return false;

    if (fa.type === 'fill' || fb.type === 'fill') {
      if (fa.type !== fb.type) return false;
      if (fa.stem === fb.stem) return true;
      const minL = fa.stem.length < fb.stem.length ? fa.stem.length : fb.stem.length;
      return minL >= 15 && bigramStats(fa, fb).jacc >= 0.85;
    }

    const ov = optOverlap(fa.opts, fb.opts);
    if (fa.stem === fb.stem) {
      if (ov.ratio >= 0.75 && ov.hits >= 2) return !hasAnsConflict(qa, qb);
      if (ov.ratio >= 0.5 && ov.hits >= 2 && fa.stem.length >= 16) return !hasAnsConflict(qa, qb);
      if (fa.stem.length >= 32) return !hasAnsConflict(qa, qb);
      return false;
    }

    if (fa.paper && fa.paper === fb.paper) return false;

    if (ov.ratio >= 0.75 && ov.hits >= 3) {
      if (hasAnsConflict(qa, qb)) return false;
      const sim = bigramStats(fa, fb);
      if (sim.jacc >= 0.72) return true;
      const minLen = fa.stem.length < fb.stem.length ? fa.stem.length : fb.stem.length;
      if (minLen >= 18 && sim.overlap >= 0.82) return true;
      if (minLen >= 20 && sim.jacc >= 0.55) return true;
    }
    return false;
  };
})(window.TTSX = window.TTSX || {});
