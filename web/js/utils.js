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
})(window.TTSX = window.TTSX || {});
