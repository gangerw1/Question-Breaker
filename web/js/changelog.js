(function (App) {
  'use strict';

  const SEEN_KEY = 'ttsx_changelog_seen';
  const REMOTE_KEY = 'ttsx_changelog_remote';
  const TAG_LABELS = { feat: '新增', opt: '优化', fix: '修复', data: '题库' };

  let _syncing = false;

  function cleanVer(v) {
    return String(v || '').trim().replace(/^[vV]/, '');
  }

  function compareVer(a, b) {
    if (App.Update && typeof App.Update._compareVersion === 'function') {
      return App.Update._compareVersion(a, 0, b, 0);
    }
    const pa = cleanVer(a).split(/[-+]/)[0].split('.').map(function (n) { return parseInt(n, 10) || 0; });
    const pb = cleanVer(b).split(/[-+]/)[0].split('.').map(function (n) { return parseInt(n, 10) || 0; });
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const va = pa[i] || 0;
      const vb = pb[i] || 0;
      if (va > vb) return 1;
      if (va < vb) return -1;
    }
    return 0;
  }

  function getLocalVersion() {
    if (App.Update && typeof App.Update.getLocalInfo === 'function') {
      const info = App.Update.getLocalInfo();
      return {
        version: cleanVer(info.version) || '2.2.0',
        versionCode: Number(info.versionCode) || 0,
      };
    }
    const meta = (typeof APP_META !== 'undefined' && APP_META) ? APP_META : {};
    return {
      version: cleanVer(meta.version) || '2.2.0',
      versionCode: Number(meta.versionCode) || 0,
    };
  }

  function getSeenVersion() {
    try { return cleanVer(localStorage.getItem(SEEN_KEY) || ''); } catch (e) { return ''; }
  }

  function markSeen(ver) {
    const clean = cleanVer(ver);
    if (!clean) return;
    try { localStorage.setItem(SEEN_KEY, clean); } catch (e) {}
  }

  function hasUnread() {
    const cur = getLocalVersion().version;
    if (!cur) return false;
    return getSeenVersion() !== cur;
  }

  function loadRemoteCache() {
    try {
      const raw = localStorage.getItem(REMOTE_KEY);
      if (!raw) return { fetchedAt: 0, items: [] };
      const parsed = JSON.parse(raw);
      return {
        fetchedAt: Number(parsed && parsed.fetchedAt) || 0,
        items: Array.isArray(parsed && parsed.items) ? parsed.items : [],
      };
    } catch (e) {
      return { fetchedAt: 0, items: [] };
    }
  }

  function saveRemoteCache(items) {
    try {
      localStorage.setItem(REMOTE_KEY, JSON.stringify({
        fetchedAt: Date.now(),
        items: Array.isArray(items) ? items : [],
      }));
    } catch (e) {}
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return mm + '-' + dd + ' ' + hh + ':' + mi;
  }

  function cloneLocalItem(raw) {
    return {
      version: cleanVer(raw.version),
      date: String(raw.date || '').trim(),
      title: String(raw.title || '').trim(),
      changes: Array.isArray(raw.changes) ? raw.changes.slice() : [],
      body: String(raw.body || '').trim(),
      url: String(raw.url || '').trim(),
      remoteOnly: false,
    };
  }

  function getEntries() {
    const localList = (typeof APP_CHANGELOG !== 'undefined' && Array.isArray(APP_CHANGELOG)) ? APP_CHANGELOG : [];
    const remoteList = loadRemoteCache().items || [];
    const byVer = {};

    for (let i = 0; i < localList.length; i++) {
      const item = localList[i];
      if (!item || !item.version) continue;
      const ver = cleanVer(item.version);
      if (!ver) continue;
      byVer[ver] = cloneLocalItem(item);
    }

    for (let j = 0; j < remoteList.length; j++) {
      const r = remoteList[j];
      if (!r || !r.version) continue;
      const ver = cleanVer(r.version);
      if (!ver) continue;
      if (byVer[ver]) {
        if (r.url && !byVer[ver].url) byVer[ver].url = String(r.url).trim();
        if (r.date && !byVer[ver].date) byVer[ver].date = String(r.date).trim();
      } else {
        byVer[ver] = {
          version: ver,
          date: String(r.date || '').trim(),
          title: String(r.title || '').trim(),
          changes: [],
          body: String(r.body || '').trim(),
          url: String(r.url || '').trim(),
          remoteOnly: true,
        };
      }
    }

    return Object.keys(byVer)
      .map(function (k) { return byVer[k]; })
      .sort(function (a, b) { return compareVer(b.version, a.version); });
  }

  function stripReleaseTitle(rawTitle, ver) {
    let t = String(rawTitle || '').trim();
    t = t.replace(/^天天师兄题库\s*/i, '').trim();
    if (!t) return '';
    if (cleanVer(t) === cleanVer(ver)) return '';
    return t;
  }

  async function fetchRemoteReleases() {
    const repoCtx = (App.Update && App.Update.getRepoContext)
      ? App.Update.getRepoContext()
      : { repo: '', valid: false, mirrors: [] };
    if (!repoCtx.valid) {
      throw new Error('尚未配置有效的 GitHub 仓库');
    }

    const apiUrl = 'https://api.github.com/repos/' + repoCtx.repo + '/releases?per_page=20';
    const headers = { Accept: 'application/vnd.github+json', 'Cache-Control': 'no-cache' };
    const candidates = [apiUrl];
    const mirrors = Array.isArray(repoCtx.mirrors) ? repoCtx.mirrors : [];
    for (let i = 0; i < mirrors.length; i++) {
      candidates.push(mirrors[i] + apiUrl);
    }

    let lastErr = '网络异常';
    for (let i = 0; i < candidates.length; i++) {
      const res = await App.httpRequest('GET', candidates[i], headers, '', { timeoutMs: 12000 });
      if (!res.ok) {
        lastErr = res.error || ('HTTP ' + res.status);
        continue;
      }
      try {
        const arr = JSON.parse(res.body || '[]');
        if (!Array.isArray(arr)) {
          lastErr = '返回格式无效';
          continue;
        }
        const list = [];
        for (let k = 0; k < arr.length; k++) {
          const rel = arr[k];
          if (!rel || rel.draft) continue;
          const ver = cleanVer(rel.tag_name || rel.name);
          if (!ver) continue;
          list.push({
            version: ver,
            tag: String(rel.tag_name || ('v' + ver)),
            date: String(rel.published_at || rel.created_at || '').slice(0, 10),
            title: stripReleaseTitle(rel.name, ver),
            body: String(rel.body || '').trim(),
            url: String(rel.html_url || '').trim(),
          });
        }
        saveRemoteCache(list);
        return list;
      } catch (e) {
        lastErr = '解析 GitHub 返回失败';
      }
    }
    throw new Error(lastErr);
  }

  function renderEntriesInto(listEl, entries, curVer) {
    listEl.innerHTML = '';
    if (!entries.length) {
      listEl.appendChild(App.el('div', 'upd-notes-empty', '暂无更新日志记录，可点击右上角「同步云端」拉取 GitHub Releases。'));
      return;
    }

    entries.forEach(function (entry) {
      const cmp = compareVer(entry.version, curVer);
      const isCur = cmp === 0;
      const isNew = cmp > 0;
      const card = App.el('div', 'cl-card' + (isCur ? ' is-cur' : ''));

      const head = App.el('div', 'cl-card-head');
      const left = App.el('div', 'cl-head-left');
      left.appendChild(App.el('span', 'cl-ver', 'v' + App.esc(entry.version)));
      if (isCur) {
        left.appendChild(App.el('span', 'cl-badge cur', '当前版本'));
      } else if (isNew) {
        left.appendChild(App.el('span', 'cl-badge new', '发现新版'));
      }
      head.appendChild(left);

      const right = App.el('div', 'cl-head-right');
      if (entry.date) {
        right.appendChild(App.el('span', 'cl-date', App.esc(entry.date)));
      }
      if (entry.url && App.Update && App.Update.openExternal) {
        const linkBtn = App.el('button', 'cl-link', 'Release ↗');
        linkBtn.type = 'button';
        linkBtn.onclick = function () { App.Update.openExternal(entry.url); };
        right.appendChild(linkBtn);
      }
      if (isNew && App.Update && App.Update.check) {
        const updBtn = App.el('button', 'cl-link', '检查更新');
        updBtn.type = 'button';
        updBtn.onclick = function () {
          App.Modal.close();
          App.Update.check({ manual: true });
        };
        right.appendChild(updBtn);
      }
      head.appendChild(right);
      card.appendChild(head);

      if (entry.title) {
        card.appendChild(App.el('div', 'cl-title', App.esc(entry.title)));
      }

      if (entry.changes && entry.changes.length) {
        const ul = App.el('ul', 'cl-items');
        entry.changes.forEach(function (ch) {
          if (!ch || !ch.text) return;
          const t = TAG_LABELS[ch.type] ? ch.type : 'opt';
          const li = App.el('li', 'cl-item');
          li.appendChild(App.el('span', 'cl-tag cl-tag-' + t, TAG_LABELS[t]));
          li.appendChild(App.el('span', 'cl-text', App.esc(ch.text)));
          ul.appendChild(li);
        });
        card.appendChild(ul);
      } else {
        const notesHtml = (App.Update && App.Update.renderNotesHtml)
          ? App.Update.renderNotesHtml(entry.body)
          : ('<p>' + App.esc(entry.body || '暂无详细说明') + '</p>');
        const bodyBox = App.el('div', 'cl-remote-body', notesHtml);
        card.appendChild(bodyBox);
      }

      listEl.appendChild(card);
    });
  }

  function refreshUnreadDot() {
    const unread = hasUnread();
    const dot = document.getElementById('changelogDot');
    if (dot) dot.classList.toggle('show', unread);
    const verBtn = document.getElementById('homeVerLogBtn');
    if (verBtn) {
      const local = getLocalVersion();
      verBtn.textContent = '当前 v' + local.version + ' · 更新日志';
      verBtn.classList.toggle('has-new', unread);
    }
  }

  function openModal(opts) {
    const local = getLocalVersion();
    markSeen(local.version);
    refreshUnreadDot();

    const body = App.el('div', 'cl-modal');
    const banner = App.el('div', 'cl-banner');
    const info = App.el('div', 'cl-banner-info');
    const subEl = App.el('div', 'cl-banner-sub');

    const verLine = App.el('div', 'cl-banner-ver');
    verLine.innerHTML = '当前版本 <b>v' + App.esc(local.version) + '</b>' +
      (local.versionCode ? ('<span>（Build ' + local.versionCode + '）</span>') : '');
    info.appendChild(verLine);
    info.appendChild(subEl);
    banner.appendChild(info);

    const repoCtx = (App.Update && App.Update.getRepoContext)
      ? App.Update.getRepoContext()
      : { repo: '', valid: false, mirrors: [] };

    const listEl = App.el('div', 'cl-list');

    function updateBannerAndList() {
      const entries = getEntries();
      const cache = loadRemoteCache();
      let sub = '共 ' + entries.length + ' 个版本记录';
      if (cache.fetchedAt) sub += ' · 已同步云端（' + formatTime(cache.fetchedAt) + '）';
      subEl.textContent = sub;
      renderEntriesInto(listEl, entries, local.version);
    }

    if (repoCtx.valid) {
      const syncBtn = App.el('button', 'btn sm', '同步云端');
      syncBtn.id = 'clSyncBtn';
      syncBtn.type = 'button';
      syncBtn.onclick = async function () {
        if (_syncing) return;
        _syncing = true;
        syncBtn.disabled = true;
        syncBtn.textContent = '同步中…';
        try {
          const list = await fetchRemoteReleases();
          updateBannerAndList();
          App.toast('已同步 ' + list.length + ' 条 GitHub 发布记录');
        } catch (err) {
          App.toast('同步失败：' + ((err && err.message) || '网络异常'), 2800);
        } finally {
          _syncing = false;
          if (document.body.contains(syncBtn)) {
            syncBtn.disabled = false;
            syncBtn.textContent = '同步云端';
          }
        }
      };
      banner.appendChild(syncBtn);
    }

    body.appendChild(banner);

    if (opts && opts.upgraded) {
      body.appendChild(App.el('div', 'cl-upgrade-tip', '已更新至 v' + App.esc(local.version) + '，以下是本次与历史更新内容'));
    }

    updateBannerAndList();
    body.appendChild(listEl);

    const btns = [];
    if (repoCtx.valid && App.Update && App.Update.openExternal) {
      btns.push({
        label: 'GitHub Releases',
        cls: 'sm',
        onClick: function () { App.Update.openExternal('https://github.com/' + repoCtx.repo + '/releases'); },
      });
    }
    if (repoCtx.valid && App.Update && App.Update.check) {
      btns.push({
        label: '检查更新',
        cls: 'sm',
        onClick: function () {
          App.Modal.close();
          App.Update.check({ manual: true });
        },
      });
    }
    btns.push({
      label: '知道了',
      cls: 'pri sm',
      onClick: function () { App.Modal.close(); },
    });

    App.Modal.open({
      title: '更新日志',
      body: body,
      buttons: btns,
    });
  }

  function init() {
    refreshUnreadDot();
    const seen = getSeenVersion();
    const cur = getLocalVersion().version;
    if (seen && cur && compareVer(cur, seen) > 0) {
      setTimeout(function () {
        if (App.Modal && App.Modal.isOpen()) return;
        openModal({ upgraded: true });
      }, 900);
    }
  }

  App.Changelog = {
    init: init,
    openModal: openModal,
    refreshUnreadDot: refreshUnreadDot,
    getEntries: getEntries,
    hasUnread: hasUnread,
  };
})(window.TTSX = window.TTSX || {});
