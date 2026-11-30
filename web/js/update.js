(function (App) {
  'use strict';

  const CFG_KEY = 'ttsx_update_cfg';
  const STATE_KEY = 'ttsx_update_state';
  const AUTO_CHECK_INTERVAL_MS = 24 * 3600 * 1000;

  const DEFAULT_META = (typeof APP_META !== 'undefined' && APP_META && typeof APP_META === 'object')
    ? APP_META
    : {
        version: '2.1.0',
        versionCode: 0,
        repo: 'YOUR_USERNAME/YOUR_REPO',
        apkPrefix: 'ttsx-quiz',
        mirrors: ['https://ghfast.top/', 'https://gh-proxy.com/'],
      };

  let _checking = false;
  let _initialized = false;
  let _dlSeq = 0;
  let _activeTaskId = '';
  let _downloading = false;
  let _readyApkPath = '';
  let _activeRelease = null;

  function isAppEnv() {
    return !!(window.AndroidBridge && typeof AndroidBridge.getAppInfo === 'function');
  }

  function cleanVersion(v) {
    return String(v || '').trim().replace(/^[vV]/, '');
  }

  function parseSemver(v) {
    const core = cleanVersion(v).split(/[-+]/)[0];
    if (!core) return null;
    const parts = core.split('.');
    const nums = [];
    for (let i = 0; i < parts.length; i++) {
      if (!/^\d+$/.test(parts[i])) return null;
      nums.push(parseInt(parts[i], 10));
    }
    return nums.length ? nums : null;
  }

  function compareVersion(remoteVer, remoteCode, localVer, localCode) {
    const r = parseSemver(remoteVer);
    const l = parseSemver(localVer);
    if (r && l) {
      const len = Math.max(r.length, l.length);
      for (let i = 0; i < len; i++) {
        const rv = r[i] || 0;
        const lv = l[i] || 0;
        if (rv > lv) return 1;
        if (rv < lv) return -1;
      }
    } else if (cleanVersion(remoteVer) && cleanVersion(remoteVer) !== cleanVersion(localVer)) {
      return 1;
    }
    const rc = Number(remoteCode) || 0;
    const lc = Number(localCode) || 0;
    if (rc > 0 && lc > 0) {
      if (rc > lc) return 1;
      if (rc < lc) return -1;
    }
    return 0;
  }

  function isNewer(remoteVer, remoteCode, localVer, localCode) {
    return compareVersion(remoteVer, remoteCode, localVer, localCode) > 0;
  }

  function getLocalInfo() {
    const fallbackVer = cleanVersion(DEFAULT_META.version || '2.1.0') || '2.1.0';
    const fallbackCode = Number(DEFAULT_META.versionCode) || 0;
    if (isAppEnv()) {
      try {
        const raw = AndroidBridge.getAppInfo();
        const info = JSON.parse(raw || '{}');
        return {
          version: cleanVersion(info.versionName) || fallbackVer,
          versionCode: Number(info.versionCode) || fallbackCode,
          packageName: info.packageName || 'com.ttsx.quiz',
          sdkInt: Number(info.sdkInt) || 0,
          isApp: true,
        };
      } catch (e) {}
    }
    return {
      version: fallbackVer,
      versionCode: fallbackCode,
      packageName: 'com.ttsx.quiz',
      sdkInt: 0,
      isApp: false,
    };
  }

  function loadCfg() {
    const def = {
      repoOverride: '',
      customProxy: '',
      useMirrors: true,
      autoCheck: true,
    };
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (!raw) return def;
      return Object.assign(def, JSON.parse(raw) || {});
    } catch (e) {
      return def;
    }
  }

  function saveCfg(cfg) {
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    } catch (e) {}
  }

  function loadState() {
    const def = {
      lastCheckAt: 0,
      skippedVersion: '',
      lastRelease: null,
    };
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return def;
      return Object.assign(def, JSON.parse(raw) || {});
    } catch (e) {
      return def;
    }
  }

  function saveState(st) {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(st));
    } catch (e) {}
  }

  function isValidRepo(repo) {
    const r = String(repo || '').trim();
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r)) return false;
    if (r.indexOf('YOUR_USERNAME') >= 0 || r.indexOf('YOUR_REPO') >= 0) return false;
    return true;
  }

  function getEffectiveRepo(cfg) {
    const over = cfg && cfg.repoOverride ? String(cfg.repoOverride).trim() : '';
    if (over) return over;
    return String(DEFAULT_META.repo || '').trim();
  }

  function normalizeProxy(p) {
    let s = String(p || '').trim();
    if (!s) return '';
    if (!/^https:\/\//i.test(s)) return '';
    if (!s.endsWith('/')) s += '/';
    return s;
  }

  function proxyHost(proxy) {
    try {
      return new URL(proxy).host;
    } catch (e) {
      return proxy;
    }
  }

  function getMirrorList(cfg) {
    if (cfg && cfg.useMirrors === false) return [];
    const out = [];
    const seen = {};
    const add = function (p) {
      const norm = normalizeProxy(p);
      if (norm && !seen[norm]) {
        seen[norm] = true;
        out.push(norm);
      }
    };
    if (cfg && cfg.customProxy) add(cfg.customProxy);
    const builtins = Array.isArray(DEFAULT_META.mirrors) ? DEFAULT_META.mirrors : [];
    for (let i = 0; i < builtins.length; i++) add(builtins[i]);
    return out;
  }

  function normalizeSha256(raw) {
    if (!raw) return '';
    let s = String(raw).trim().toLowerCase();
    if (s.startsWith('sha256:')) s = s.slice(7).trim();
    return /^[0-9a-f]{64}$/.test(s) ? s : '';
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function formatSpeed(bps) {
    const n = Number(bps) || 0;
    if (n <= 0) return '';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB/s';
    return (n / (1024 * 1024)).toFixed(2) + ' MB/s';
  }

  function buildDownloadCandidates(rawApkUrl, cfg) {
    const url = String(rawApkUrl || '').trim();
    if (!/^https:\/\//i.test(url)) return [];
    if (cfg && cfg.useMirrors === false) {
      return [{ label: 'GitHub 直连', url: url }];
    }
    const list = [];
    const seen = {};
    const pushItem = function (label, u) {
      if (!u || seen[u]) return;
      seen[u] = true;
      list.push({ label: label, url: u });
    };

    const custom = normalizeProxy(cfg && cfg.customProxy);
    if (custom) pushItem('自定义代理', custom + url);
    pushItem('GitHub 直连', url);

    const builtins = Array.isArray(DEFAULT_META.mirrors) ? DEFAULT_META.mirrors : [];
    for (let i = 0; i < builtins.length; i++) {
      const m = normalizeProxy(builtins[i]);
      if (m) pushItem('镜像 ' + proxyHost(m), m + url);
    }
    return list;
  }

  async function fetchJson(url, headers, timeoutMs) {
    const res = await App.httpRequest('GET', url, headers || {}, '', { timeoutMs: timeoutMs || 12000 });
    if (!res.ok) {
      return { ok: false, status: res.status || 0, error: res.error || ('HTTP ' + res.status) };
    }
    try {
      const data = JSON.parse(res.body || '{}');
      return { ok: true, status: res.status, data: data };
    } catch (e) {
      return { ok: false, status: res.status, error: '返回内容不是有效的 JSON' };
    }
  }

  function pickApkAsset(assets) {
    if (!Array.isArray(assets)) return null;
    const prefix = String(DEFAULT_META.apkPrefix || 'ttsx-quiz').toLowerCase();
    let fallback = null;
    for (let i = 0; i < assets.length; i++) {
      const a = assets[i];
      if (!a || !a.name || !a.browser_download_url) continue;
      const lower = String(a.name).toLowerCase();
      if (!lower.endsWith('.apk')) continue;
      if (lower.startsWith(prefix)) return a;
      if (!fallback) fallback = a;
    }
    return fallback;
  }

  function pickMetaAsset(assets) {
    if (!Array.isArray(assets)) return null;
    for (let i = 0; i < assets.length; i++) {
      const a = assets[i];
      if (a && String(a.name || '').toLowerCase() === 'update.json' && a.browser_download_url) {
        return a;
      }
    }
    return null;
  }

  function buildReleaseFromApi(data, meta, repo, sourceLabel) {
    const assets = Array.isArray(data && data.assets) ? data.assets : [];
    const apkAsset = pickApkAsset(assets);
    const m = (meta && typeof meta === 'object') ? meta : {};
    const tag = String((data && data.tag_name) || m.tag || '').trim();
    const version = cleanVersion(m.version || tag);
    const apkName = String((apkAsset && apkAsset.name) || m.apkName || '').trim();
    const apkUrl = String((apkAsset && apkAsset.browser_download_url) || m.apkUrl || '').trim();
    const releaseUrl = String((data && data.html_url) || m.releaseUrl || ('https://github.com/' + repo + '/releases/latest')).trim();
    const sha256 = normalizeSha256(m.sha256 || (apkAsset && apkAsset.digest) || '');
    return {
      version: version,
      tag: tag || ('v' + version),
      versionCode: Number(m.versionCode) || 0,
      apkName: apkName || ('ttsx-quiz-v' + version + '.apk'),
      apkUrl: apkUrl,
      releaseUrl: releaseUrl,
      size: Number((apkAsset && apkAsset.size) || m.size) || 0,
      sha256: sha256,
      force: !!m.force,
      notes: String(m.notes || (data && data.body) || '').trim(),
      publishedAt: String((data && data.published_at) || m.publishedAt || ''),
      source: sourceLabel,
    };
  }

  function buildReleaseFromMeta(meta, repo, sourceLabel) {
    const version = cleanVersion(meta.version || meta.tag);
    const tag = String(meta.tag || ('v' + version)).trim();
    const apkName = String(meta.apkName || ('ttsx-quiz-v' + version + '.apk')).trim();
    const apkUrl = String(meta.apkUrl || ('https://github.com/' + repo + '/releases/download/' + encodeURIComponent(tag) + '/' + encodeURIComponent(apkName))).trim();
    return {
      version: version,
      tag: tag,
      versionCode: Number(meta.versionCode) || 0,
      apkName: apkName,
      apkUrl: apkUrl,
      releaseUrl: String(meta.releaseUrl || ('https://github.com/' + repo + '/releases/tag/' + encodeURIComponent(tag))).trim(),
      size: Number(meta.size) || 0,
      sha256: normalizeSha256(meta.sha256 || ''),
      force: !!meta.force,
      notes: String(meta.notes || '').trim(),
      publishedAt: String(meta.publishedAt || ''),
      source: sourceLabel,
    };
  }

  async function fetchLatestRelease(repo, cfg) {
    const apiUrl = 'https://api.github.com/repos/' + repo + '/releases/latest';
    const metaDownloadUrl = 'https://github.com/' + repo + '/releases/latest/download/update.json';
    const apiHeaders = { Accept: 'application/vnd.github+json', 'Cache-Control': 'no-cache' };
    const mirrors = getMirrorList(cfg);
    const errors = [];

    // 1. 优先直连 GitHub Releases API
    const directRes = await fetchJson(apiUrl, apiHeaders, 12000);
    if (directRes.ok && directRes.data && directRes.data.tag_name) {
      let extraMeta = null;
      const metaAsset = pickMetaAsset(directRes.data.assets);
      if (metaAsset) {
        const mRes = await fetchJson(metaAsset.browser_download_url, { 'Cache-Control': 'no-cache' }, 7000);
        if (mRes.ok && mRes.data && mRes.data.version) extraMeta = mRes.data;
      }
      return buildReleaseFromApi(directRes.data, extraMeta, repo, 'GitHub 直连');
    }
    errors.push('GitHub 直连: ' + (directRes.error || ('HTTP ' + directRes.status)));

    // 2. 直连失败/限流时，依次尝试代理拉取 update.json 或代理 API
    for (let i = 0; i < mirrors.length; i++) {
      const proxy = mirrors[i];
      const host = proxyHost(proxy);
      const mRes = await fetchJson(proxy + metaDownloadUrl, { 'Cache-Control': 'no-cache' }, 10000);
      if (mRes.ok && mRes.data && (mRes.data.version || mRes.data.tag)) {
        return buildReleaseFromMeta(mRes.data, repo, '镜像 ' + host);
      }
      errors.push(host + ' update.json: ' + (mRes.error || ('HTTP ' + mRes.status)));

      const aRes = await fetchJson(proxy + apiUrl, apiHeaders, 10000);
      if (aRes.ok && aRes.data && aRes.data.tag_name) {
        return buildReleaseFromApi(aRes.data, null, repo, '镜像 ' + host);
      }
      errors.push(host + ' API: ' + (aRes.error || ('HTTP ' + aRes.status)));
    }

    const err = new Error('无法连接到 GitHub 检查更新，请检查网络或配置加速代理');
    err.details = errors.join('\n');
    err.releaseUrl = 'https://github.com/' + repo + '/releases/latest';
    throw err;
  }

  function renderNotesHtml(notes) {
    const txt = String(notes || '').trim();
    if (!txt) return '<div class="upd-notes-empty">作者未填写本次更新说明。</div>';
    const lines = txt.split(/\r?\n/);
    let html = '';
    let inList = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) {
        if (inList) { html += '</ul>'; inList = false; }
        continue;
      }
      const li = line.match(/^[-*•]\s+(.+)$/);
      if (li) {
        if (!inList) { html += '<ul>'; inList = true; }
        html += '<li>' + App.esc(li[1]) + '</li>';
      } else {
        if (inList) { html += '</ul>'; inList = false; }
        html += '<p>' + App.esc(line) + '</p>';
      }
    }
    if (inList) html += '</ul>';
    return html;
  }

  function openExternal(url) {
    if (!url) return;
    if (window.AndroidBridge && typeof AndroidBridge.openExternalUrl === 'function') {
      AndroidBridge.openExternalUrl(url);
    } else {
      window.open(url, '_blank', 'noopener');
    }
  }

  function refreshPrefsRow() {
    const el = document.getElementById('prefUpdateStatus');
    if (!el) return;
    const local = getLocalInfo();
    const cfg = loadCfg();
    const st = loadState();
    const repo = getEffectiveRepo(cfg);
    const verTxt = '当前 v' + local.version + (local.versionCode ? (' (' + local.versionCode + ')') : '');
    if (!isValidRepo(repo)) {
      el.textContent = verTxt + ' · 未配置更新仓库';
      return;
    }
    const rel = st.lastRelease;
    if (rel && rel.version && isNewer(rel.version, rel.versionCode, local.version, local.versionCode)) {
      el.textContent = verTxt + ' · 发现新版 v' + rel.version;
    } else if (st.lastCheckAt) {
      el.textContent = verTxt + ' · 已检查更新';
    } else {
      el.textContent = verTxt + ' · 支持 GitHub 镜像加速更新';
    }
  }

  function setFooterButtons(buttons) {
    const foot = document.getElementById('modalFoot');
    if (!foot) return;
    foot.innerHTML = '';
    (buttons || []).forEach(function (cfg) {
      const b = App.el('button', 'btn ' + (cfg.cls || ''), App.esc(cfg.label));
      if (cfg.id) b.id = cfg.id;
      if (cfg.disabled) b.disabled = true;
      b.onclick = function () { if (cfg.onClick) cfg.onClick(b); };
      foot.appendChild(b);
    });
  }

  function openUpdateModal(release) {
    const local = getLocalInfo();
    const cfg = loadCfg();
    const appMode = isAppEnv();
    _activeRelease = release;
    _downloading = false;
    _readyApkPath = '';

    const body = App.el('div', 'upd-modal');

    const headCard = App.el('div', 'upd-head-card');
    const verRow = App.el('div', 'upd-ver-row');
    verRow.innerHTML =
      '<span class="upd-ver-old">v' + App.esc(local.version) + '</span>' +
      '<span class="upd-ver-arrow">→</span>' +
      '<span class="upd-ver-new">v' + App.esc(release.version) + '</span>' +
      (release.force ? '<span class="upd-tag-force">重要更新</span>' : '');
    headCard.appendChild(verRow);

    const metaParts = [];
    if (release.size > 0) metaParts.push('安装包 ' + formatBytes(release.size));
    if (release.source) metaParts.push('来源：' + release.source);
    if (release.sha256) metaParts.push('SHA-256 校验已启用');
    const metaEl = App.el('div', 'upd-meta', App.esc(metaParts.join(' · ') || 'GitHub Releases'));
    headCard.appendChild(metaEl);
    body.appendChild(headCard);

    const notesBox = App.el('div', 'upd-notes', renderNotesHtml(release.notes));
    body.appendChild(notesBox);

    const progBox = App.el('div', 'upd-prog-box');
    progBox.style.display = 'none';
    progBox.innerHTML =
      '<div class="upd-prog-head"><span id="updProgText">准备下载…</span><span id="updProgPct">0%</span></div>' +
      '<div class="upd-prog-track"><i id="updProgBar" style="width:0%"></i></div>' +
      '<div class="upd-prog-sub" id="updProgSub"></div>';
    body.appendChild(progBox);

    const msgBox = App.el('div', 'upd-msg-box');
    msgBox.style.display = 'none';
    body.appendChild(msgBox);

    function showMsg(kind, text) {
      msgBox.style.display = '';
      msgBox.className = 'upd-msg-box ' + kind;
      msgBox.textContent = text;
    }

    function hideMsg() {
      msgBox.style.display = 'none';
      msgBox.textContent = '';
    }

    function tryInstallNow() {
      if (!_readyApkPath || !window.AndroidBridge || !AndroidBridge.installApk) return;
      const res = String(AndroidBridge.installApk(_readyApkPath) || '');
      if (res === 'started') {
        showMsg('ok', '已调起系统安装界面，请确认安装。更新后你的做题进度与笔记会完整保留。');
        renderReadyButtons();
      } else if (res === 'need_permission') {
        showMsg('warn', '请在系统设置中允许「天天师兄题库」安装未知应用；授权返回后将自动继续，或点击下方「立即安装」。');
        renderReadyButtons();
      } else {
        showMsg('err', res.replace(/^error:/, '') || '调起安装失败，请尝试重新下载或前往浏览器下载');
        renderErrorButtons();
      }
    }

    function renderIdleButtons() {
      const btns = [];
      if (!release.force) {
        btns.push({
          label: '跳过此版本',
          cls: 'sm',
          onClick: function () {
            const st = loadState();
            st.skippedVersion = release.version;
            saveState(st);
            App.Modal.close();
            App.toast('已跳过 v' + release.version + '，可在偏好设置中手动检查');
          },
        });
      }
      btns.push({
        label: '稍后再说',
        cls: 'sm',
        onClick: function () { App.Modal.close(); },
      });
      if (appMode && release.apkUrl) {
        btns.push({
          label: '立即更新',
          cls: 'pri sm',
          onClick: function () { startDownload(); },
        });
      } else {
        btns.push({
          label: '前往 Release 下载',
          cls: 'pri sm',
          onClick: function () { openExternal(release.releaseUrl); },
        });
      }
      setFooterButtons(btns);
    }

    function renderDownloadingButtons() {
      setFooterButtons([
        {
          label: '取消下载',
          cls: 'danger sm',
          onClick: function () {
            if (_activeTaskId && window.AndroidBridge && AndroidBridge.cancelApkDownload) {
              AndroidBridge.cancelApkDownload(_activeTaskId);
            }
          },
        },
      ]);
    }

    function renderReadyButtons() {
      setFooterButtons([
        { label: '关闭', cls: 'sm', onClick: function () { App.Modal.close(); } },
        { label: '立即安装', cls: 'pri sm', onClick: function () { tryInstallNow(); } },
      ]);
    }

    function renderErrorButtons() {
      const btns = [
        { label: '浏览器打开', cls: 'sm', onClick: function () { openExternal(release.releaseUrl); } },
        { label: '关闭', cls: 'sm', onClick: function () { App.Modal.close(); } },
      ];
      if (appMode && release.apkUrl) {
        btns.push({ label: '重试下载', cls: 'pri sm', onClick: function () { startDownload(); } });
      }
      setFooterButtons(btns);
    }

    function startDownload() {
      if (!appMode || !window.AndroidBridge || !AndroidBridge.downloadApk) {
        openExternal(release.releaseUrl);
        return;
      }
      const candidates = buildDownloadCandidates(release.apkUrl, cfg);
      if (!candidates.length) {
        showMsg('err', '该版本未附带有效的 HTTPS 安装包链接');
        renderErrorButtons();
        return;
      }
      _downloading = true;
      _readyApkPath = '';
      _activeTaskId = 'upd_' + (++_dlSeq) + '_' + Date.now();
      hideMsg();
      progBox.style.display = '';
      const txtEl = document.getElementById('updProgText');
      const pctEl = document.getElementById('updProgPct');
      const barEl = document.getElementById('updProgBar');
      const subEl = document.getElementById('updProgSub');
      if (txtEl) txtEl.textContent = '正在连接下载线路…';
      if (pctEl) pctEl.textContent = '0%';
      if (barEl) barEl.style.width = '0%';
      if (subEl) subEl.textContent = '';

      renderDownloadingButtons();
      AndroidBridge.downloadApk(
        _activeTaskId,
        JSON.stringify(candidates),
        release.sha256 || '',
        release.apkName || ('ttsx-quiz-v' + release.version + '.apk')
      );
    }

    App.Modal.open({
      title: '发现新版本',
      body: body,
      buttons: [],
      onClose: function () {
        if (_downloading && _activeTaskId && window.AndroidBridge && AndroidBridge.cancelApkDownload) {
          AndroidBridge.cancelApkDownload(_activeTaskId);
        }
        _downloading = false;
        _activeRelease = null;
      },
    });
    renderIdleButtons();
  }

  window.__onAndroidUpdate = function (evt) {
    if (!evt || typeof evt !== 'object') return;
    if (evt.taskId && _activeTaskId && evt.taskId !== _activeTaskId) return;

    const modalOpen = App.Modal && App.Modal.isOpen() && !!document.getElementById('updProgBar');
    const txtEl = document.getElementById('updProgText');
    const pctEl = document.getElementById('updProgPct');
    const barEl = document.getElementById('updProgBar');
    const subEl = document.getElementById('updProgSub');
    const msgEl = document.querySelector('.upd-msg-box');

    const showMsgInDom = function (kind, text) {
      if (!msgEl) return;
      msgEl.style.display = '';
      msgEl.className = 'upd-msg-box ' + kind;
      msgEl.textContent = text;
    };

    if (evt.event === 'progress') {
      if (!modalOpen) return;
      const pct = Number(evt.percent);
      const recv = Number(evt.received) || 0;
      const total = Number(evt.total) || (_activeRelease && _activeRelease.size) || 0;
      const label = evt.sourceLabel || '下载中';
      if (txtEl) txtEl.textContent = '正在下载（' + label + '）';
      if (pct >= 0) {
        if (pctEl) pctEl.textContent = pct + '%';
        if (barEl) barEl.style.width = pct + '%';
      } else if (total > 0 && recv > 0) {
        const est = Math.min(99, Math.round((recv * 100) / total));
        if (pctEl) pctEl.textContent = est + '%';
        if (barEl) barEl.style.width = est + '%';
      } else {
        if (pctEl) pctEl.textContent = formatBytes(recv) || '…';
      }
      const subParts = [];
      if (recv > 0 && total > 0) subParts.push(formatBytes(recv) + ' / ' + formatBytes(total));
      else if (recv > 0) subParts.push('已下载 ' + formatBytes(recv));
      const spd = formatSpeed(evt.speedBps);
      if (spd) subParts.push(spd);
      if (subEl) subEl.textContent = subParts.join(' · ');
      return;
    }

    if (evt.event === 'ready') {
      _downloading = false;
      _readyApkPath = evt.path || '';
      if (modalOpen) {
        if (txtEl) txtEl.textContent = '下载与校验完成（' + (evt.sourceLabel || '已验证') + '）';
        if (pctEl) pctEl.textContent = '100%';
        if (barEl) barEl.style.width = '100%';
        if (subEl) subEl.textContent = 'SHA-256 与包名校验通过';
      }
      if (window.AndroidBridge && AndroidBridge.installApk && _readyApkPath) {
        const res = String(AndroidBridge.installApk(_readyApkPath) || '');
        if (modalOpen) {
          if (res === 'started') {
            showMsgInDom('ok', '已调起系统安装界面，请确认安装。更新后你的做题进度与笔记会完整保留。');
          } else if (res === 'need_permission') {
            showMsgInDom('warn', '请在系统设置中允许「天天师兄题库」安装未知应用；授权返回后将自动继续。');
          } else {
            showMsgInDom('err', res.replace(/^error:/, '') || '调起安装失败');
          }
          setFooterButtons([
            { label: '关闭', cls: 'sm', onClick: function () { App.Modal.close(); } },
            {
              label: '立即安装',
              cls: 'pri sm',
              onClick: function () {
                if (_readyApkPath && AndroidBridge.installApk) {
                  const r2 = String(AndroidBridge.installApk(_readyApkPath) || '');
                  if (r2 === 'started') showMsgInDom('ok', '已调起系统安装界面，请确认安装。');
                  else if (r2 === 'need_permission') showMsgInDom('warn', '请先允许安装未知应用权限。');
                  else showMsgInDom('err', r2.replace(/^error:/, '') || '调起安装失败');
                }
              },
            },
          ]);
        }
      }
      return;
    }

    if (evt.event === 'install_launched') {
      if (modalOpen) showMsgInDom('ok', '权限已授予，正在调起系统安装器…');
      return;
    }

    if (evt.event === 'install_permission_denied') {
      if (modalOpen) showMsgInDom('warn', '尚未开启「安装未知应用」权限，开启后可点下方「立即安装」。');
      else App.toast('尚未开启安装未知应用权限', 3000);
      return;
    }

    if (evt.event === 'cancelled') {
      _downloading = false;
      if (modalOpen) {
        const progBox = document.querySelector('.upd-prog-box');
        if (progBox) progBox.style.display = 'none';
        showMsgInDom('warn', '下载已取消');
        if (_activeRelease) {
          const rel = _activeRelease;
          const btns = [];
          if (!rel.force) {
            btns.push({
              label: '跳过此版本',
              cls: 'sm',
              onClick: function () {
                const st = loadState();
                st.skippedVersion = rel.version;
                saveState(st);
                App.Modal.close();
              },
            });
          }
          btns.push({ label: '稍后再说', cls: 'sm', onClick: function () { App.Modal.close(); } });
          btns.push({
            label: '立即更新',
            cls: 'pri sm',
            onClick: function () { openUpdateModal(rel); },
          });
          setFooterButtons(btns);
        }
      }
      return;
    }

    if (evt.event === 'error') {
      _downloading = false;
      if (modalOpen) {
        if (txtEl) txtEl.textContent = '下载失败';
        showMsgInDom('err', evt.message || '下载失败，请重试或前往浏览器下载');
        const rel = _activeRelease;
        const btns = [];
        if (rel && rel.releaseUrl) {
          btns.push({ label: '浏览器打开', cls: 'sm', onClick: function () { openExternal(rel.releaseUrl); } });
        }
        btns.push({ label: '关闭', cls: 'sm', onClick: function () { App.Modal.close(); } });
        if (rel) {
          btns.push({
            label: '重试下载',
            cls: 'pri sm',
            onClick: function () { openUpdateModal(rel); },
          });
        }
        setFooterButtons(btns);
      } else {
        App.toast(evt.message || '下载更新失败', 3200);
      }
    }
  };

  function openSettingsModal(hintMsg) {
    const cfg = loadCfg();
    const local = getLocalInfo();
    const body = App.el('div', 'upd-cfg-modal');

    const verBanner = App.el('div', 'upd-cfg-banner');
    verBanner.innerHTML =
      '<div class="upd-cfg-ver">当前版本 <b>v' + App.esc(local.version) + '</b>' +
      (local.versionCode ? ('<span>（Build ' + local.versionCode + '）</span>') : '') + '</div>' +
      '<div class="upd-cfg-env">' + (local.isApp ? 'Android 应用端 · 支持包内下载与 SHA-256 校验安装' : '网页端 · 支持手动检查并跳转 Release 下载') + '</div>';
    body.appendChild(verBanner);

    if (hintMsg) {
      const hint = App.el('div', 'upd-msg-box warn', App.esc(hintMsg));
      body.appendChild(hint);
    }

    const repoWrap = App.el('div', 'sync-field');
    repoWrap.innerHTML = '<label class="sync-lbl">GitHub 仓库（owner/repo）</label>';
    const repoInp = App.el('input', 'sync-inp');
    repoInp.type = 'text';
    repoInp.placeholder = isValidRepo(DEFAULT_META.repo) ? ('默认：' + DEFAULT_META.repo) : '例如：zhangsan/ttsx-quiz';
    repoInp.value = cfg.repoOverride || '';
    repoWrap.appendChild(repoInp);
    const repoDesc = App.el('div', 'pref-desc', '留空则使用构建时写入 version.json 的默认仓库');
    repoWrap.appendChild(repoDesc);
    body.appendChild(repoWrap);

    if (local.isApp) {
      const rAuto = App.el('div', 'pref-row');
      rAuto.innerHTML = '<div><div class="pref-label">启动时自动检查更新</div><div class="pref-desc">每 24 小时最多静默检查一次，不影响离线刷题</div></div>';
      const swAuto = App.el('button', 'sw' + (cfg.autoCheck !== false ? ' on' : ''));
      swAuto.type = 'button';
      let autoVal = cfg.autoCheck !== false;
      swAuto.onclick = function () {
        autoVal = !autoVal;
        swAuto.classList.toggle('on', autoVal);
      };
      rAuto.appendChild(swAuto);
      body.appendChild(rAuto);

      var getAutoVal = function () { return autoVal; };
    }

    const rMir = App.el('div', 'pref-row');
    rMir.innerHTML = '<div><div class="pref-label">启用国内镜像加速</div><div class="pref-desc">优先直连 GitHub，失败后自动回退内置加速代理</div></div>';
    const swMir = App.el('button', 'sw' + (cfg.useMirrors !== false ? ' on' : ''));
    swMir.type = 'button';
    let mirVal = cfg.useMirrors !== false;
    swMir.onclick = function () {
      mirVal = !mirVal;
      swMir.classList.toggle('on', mirVal);
    };
    rMir.appendChild(swMir);
    body.appendChild(rMir);

    const proxyWrap = App.el('div', 'sync-field');
    proxyWrap.innerHTML = '<label class="sync-lbl">自定义加速代理前缀（可选，需 HTTPS）</label>';
    const proxyInp = App.el('input', 'sync-inp');
    proxyInp.type = 'url';
    proxyInp.placeholder = '例如：https://ghfast.top/';
    proxyInp.value = cfg.customProxy || '';
    proxyWrap.appendChild(proxyInp);
    proxyWrap.appendChild(App.el('div', 'pref-desc', '填写后会优先尝试该代理，失败再回退直连与内置镜像'));
    body.appendChild(proxyWrap);

    const btns = [
      {
        label: '恢复默认',
        cls: 'sm',
        onClick: function () {
          saveCfg({ repoOverride: '', customProxy: '', useMirrors: true, autoCheck: true });
          const st = loadState();
          st.skippedVersion = '';
          saveState(st);
          refreshPrefsRow();
          App.toast('已恢复默认更新设置');
          openSettingsModal();
        },
      },
    ];

    const effRepo = getEffectiveRepo(cfg);
    if (isValidRepo(effRepo)) {
      btns.push({
        label: 'Release 页',
        cls: 'sm',
        onClick: function () { openExternal('https://github.com/' + effRepo + '/releases'); },
      });
    }

    btns.push({
      label: '保存',
      cls: 'pri sm',
      onClick: function () {
        const nextRepo = repoInp.value.trim();
        if (nextRepo && !isValidRepo(nextRepo)) {
          App.toast('仓库格式应为 owner/repo', 2600);
          return;
        }
        const rawProxy = proxyInp.value.trim();
        if (rawProxy && !/^https:\/\//i.test(rawProxy)) {
          App.toast('自定义代理必须以 https:// 开头', 2600);
          return;
        }
        const nextCfg = {
          repoOverride: nextRepo,
          customProxy: normalizeProxy(rawProxy),
          useMirrors: mirVal,
          autoCheck: local.isApp ? getAutoVal() : true,
        };
        saveCfg(nextCfg);
        refreshPrefsRow();
        App.Modal.close();
        App.toast('已保存更新设置');
      },
    });

    App.Modal.open({
      title: '更新源与版本设置',
      body: body,
      buttons: btns,
    });
  }

  function openCheckErrorModal(err, repo) {
    const body = App.el('div', 'upd-modal');
    body.appendChild(App.el('div', 'upd-msg-box err', App.esc(err.message || '检查更新失败')));
    if (err.details) {
      const det = App.el('details', 'upd-err-details');
      det.innerHTML = '<summary>查看线路诊断详情</summary><pre>' + App.esc(err.details) + '</pre>';
      body.appendChild(det);
    }
    const releaseUrl = err.releaseUrl || ('https://github.com/' + repo + '/releases/latest');
    App.Modal.open({
      title: '检查更新失败',
      body: body,
      buttons: [
        { label: '更新设置', cls: 'sm', onClick: function () { openSettingsModal(); } },
        { label: '浏览器查看', cls: 'sm', onClick: function () { openExternal(releaseUrl); } },
        { label: '重试', cls: 'pri sm', onClick: function () { App.Modal.close(); check({ manual: true }); } },
      ],
    });
  }

  async function check(opts) {
    const manual = !!(opts && opts.manual);
    if (_checking) {
      if (manual) App.toast('正在检查更新…');
      return { ok: false, skipped: true };
    }

    const cfg = loadCfg();
    const repo = getEffectiveRepo(cfg);
    if (!isValidRepo(repo)) {
      if (manual) {
        openSettingsModal('尚未配置有效的 GitHub 仓库（owner/repo），请先填写后再检查更新。');
      }
      return { ok: false, unconfigured: true };
    }

    _checking = true;
    const checkBtn = document.getElementById('prefUpdateCheckBtn');
    if (checkBtn) {
      checkBtn.disabled = true;
      checkBtn.textContent = '检查中…';
    }

    try {
      const local = getLocalInfo();
      const release = await fetchLatestRelease(repo, cfg);
      const st = loadState();
      st.lastCheckAt = Date.now();
      st.lastRelease = release;
      saveState(st);
      refreshPrefsRow();

      const hasNew = isNewer(release.version, release.versionCode, local.version, local.versionCode);
      if (!hasNew) {
        if (manual) App.toast('当前已是最新版本 v' + local.version);
        return { ok: true, hasUpdate: false, release: release };
      }

      if (manual || release.force || st.skippedVersion !== release.version) {
        openUpdateModal(release);
      }
      return { ok: true, hasUpdate: true, release: release };
    } catch (e) {
      if (manual) openCheckErrorModal(e, repo);
      return { ok: false, error: (e && e.message) || '检查失败' };
    } finally {
      _checking = false;
      const btn = document.getElementById('prefUpdateCheckBtn');
      if (btn) {
        btn.disabled = false;
        btn.textContent = '检查更新';
      }
    }
  }

  function init() {
    if (_initialized) return;
    _initialized = true;
    if (!isAppEnv()) return;

    const cfg = loadCfg();
    if (cfg.autoCheck === false) return;
    const repo = getEffectiveRepo(cfg);
    if (!isValidRepo(repo)) return;

    const st = loadState();
    if (st.lastCheckAt && (Date.now() - st.lastCheckAt < AUTO_CHECK_INTERVAL_MS)) return;

    setTimeout(function () {
      if (App.Modal && App.Modal.isOpen()) return;
      check({ manual: false });
    }, 2500);
  }

  App.Update = {
    init: init,
    check: check,
    openUpdateModal: openUpdateModal,
    openSettingsModal: openSettingsModal,
    refreshPrefsRow: refreshPrefsRow,
    getLocalInfo: getLocalInfo,
    getRepoContext: function () {
      const cfg = loadCfg();
      const repo = getEffectiveRepo(cfg);
      return { repo: repo, valid: isValidRepo(repo), mirrors: getMirrorList(cfg) };
    },
    openExternal: openExternal,
    renderNotesHtml: renderNotesHtml,
    // 导出纯函数供单元测试与外部调用
    _compareVersion: compareVersion,
    _isNewer: isNewer,
    _isValidRepo: isValidRepo,
    _buildDownloadCandidates: buildDownloadCandidates,
  };
})(window.TTSX = window.TTSX || {});
