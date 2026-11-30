(function (App) {
  'use strict';

  const CFG_KEY = 'ttsx_webdav_cfg';
  const STATE_KEY = 'ttsx_sync_state';
  const JIANGUOYUN_URL = 'https://dav.jianguoyun.com/dav/';
  const DEFAULT_DIR = '天天师兄题库';
  const SNAP_INDEX_FILE = 'snapshots_index.json';
  const SYNC_FILE = 'sync.json';
  const MAX_SNAPSHOTS = 5;
  const SNAP_INTERVAL_MS = 6 * 3600 * 1000;
  const DEBOUNCE_MS = 15000;
  const RESUME_INTERVAL_MS = 30000;

  let _debounceTimer = null;
  let _running = false;
  let _runPromise = null;
  let _queuedOpts = null;
  let _authBlocked = false;
  let _initialized = false;

  function defaultDeviceName() {
    return (typeof window !== 'undefined' && window.innerWidth >= 720) ? '平板' : '手机';
  }

  function genDeviceId() {
    return 'dev_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  function loadCfg() {
    const def = {
      enabled: false,
      preset: 'jianguoyun',
      url: JIANGUOYUN_URL,
      user: '',
      pass: '',
      dir: DEFAULT_DIR,
      deviceName: defaultDeviceName(),
      autoSync: true,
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
      deviceId: '',
      lastSyncAt: 0,
      lastPushAt: 0,
      lastSnapshotAt: 0,
      lastEtag: '',
      dirty: false,
      pendingDeletes: 0,
      status: 'idle', // idle | syncing | ok | dirty | offline | error
      lastError: '',
    };
    try {
      const raw = localStorage.getItem(STATE_KEY);
      const st = raw ? Object.assign(def, JSON.parse(raw) || {}) : def;
      if (!st.deviceId) {
        st.deviceId = genDeviceId();
        saveState(st);
      }
      return st;
    } catch (e) {
      def.deviceId = genDeviceId();
      return def;
    }
  }

  function saveState(st) {
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(st));
    } catch (e) {}
  }

  function utf8ToBase64(str) {
    if (typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(str)));
  }

  function base64ToUtf8(b64) {
    const bin = atob(b64);
    if (typeof TextDecoder !== 'undefined') {
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
    return decodeURIComponent(escape(bin));
  }

  function authHeader(cfg) {
    return 'Basic ' + utf8ToBase64((cfg.user || '') + ':' + (cfg.pass || ''));
  }

  function cleanDirSegments(dir) {
    return String(dir || DEFAULT_DIR)
      .split('/')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function buildUrl(cfg, filename) {
    const base = String(cfg.url || '').trim().replace(/\/+$/, '');
    const segs = cleanDirSegments(cfg.dir).map(encodeURIComponent);
    let url = base + (segs.length ? '/' + segs.join('/') : '');
    if (filename) url += '/' + encodeURIComponent(filename);
    else url += '/';
    return url;
  }

  /* ---------- 原生 HTTP 桥接与浏览器降级（复用 App.httpRequest） ---------- */
  function davRequest(method, url, headers, body) {
    return App.httpRequest(method, url, headers, body);
  }

  function friendlyErr(res) {
    if (!res) return '网络请求失败';
    if (res.status === 401 || res.status === 403) return '账号或应用密码无效（HTTP ' + res.status + '）';
    if (res.status === 404) return '远端文件或目录不存在（404）';
    if (res.status === 409) return '云端目录尚未创建（409）';
    if (res.status === 412) return '云端有更新冲突（412）';
    if (res.status === 429) return '请求过于频繁，请稍后再试（429）';
    if (res.status >= 500) return '云端服务暂时不可用（HTTP ' + res.status + '）';
    if (res.status === 0) return res.error ? ('网络连接失败：' + res.error) : '当前无网络或连接超时';
    return '同步失败（HTTP ' + res.status + '）';
  }

  async function ensureDir(cfg) {
    const base = String(cfg.url || '').trim().replace(/\/+$/, '');
    const segs = cleanDirSegments(cfg.dir);
    const auth = authHeader(cfg);
    let cur = base;
    for (let i = 0; i < segs.length; i++) {
      cur += '/' + encodeURIComponent(segs[i]);
      const res = await davRequest('MKCOL', cur + '/', { Authorization: auth }, '');
      if (res.status === 401 || res.status === 403) return res;
      if (res.status === 0 || res.status >= 500 || res.status === 429) return res;
      // 201 Created / 405 Already Exists / 200 / 204 / 301 / 302 均可继续
    }
    return { ok: true, status: 201 };
  }

  function formatTime(ts) {
    if (!ts) return '从未同步';
    const d = new Date(ts);
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (sameDay) return '今天 ' + hm;
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
  }

  function snapFileStamp(ts) {
    const d = new Date(ts || Date.now());
    return d.getFullYear() +
      String(d.getMonth() + 1).padStart(2, '0') +
      String(d.getDate()).padStart(2, '0') + '_' +
      String(d.getHours()).padStart(2, '0') +
      String(d.getMinutes()).padStart(2, '0') +
      String(d.getSeconds()).padStart(2, '0');
  }

  function countStatsFromPayload(payload) {
    const root = (payload && payload.data) ? payload.data : (payload || {});
    const attempts = root.attempts || {};
    const mastery = root.mastery || {};
    const notes = root.notes || {};
    let done = 0;
    Object.keys(attempts).forEach(function (id) {
      if (attempts[id] && attempts[id].locked) done++;
    });
    let wrong = 0;
    Object.keys(mastery).forEach(function (id) {
      if (mastery[id] && mastery[id].inWrongBook) wrong++;
    });
    return {
      done: done,
      wrong: wrong,
      notes: Object.keys(notes).length,
    };
  }

  function updateSyncDot() {
    const dot = document.getElementById('syncDot');
    const btn = document.getElementById('homeSyncBtn');
    const cfg = loadCfg();
    const st = loadState();
    if (!dot || !btn) return;

    let cls = 'idle';
    let title = '多端云同步（未配置）';
    if (!cfg.enabled) {
      cls = 'idle';
      title = '多端云同步（未开启）';
    } else if (_running || st.status === 'syncing') {
      cls = 'syncing';
      title = '正在同步…';
    } else if (st.status === 'error') {
      cls = 'error';
      title = '同步出错：' + (st.lastError || '请点开查看');
    } else if (st.dirty) {
      cls = 'dirty';
      title = '有本地改动待同步（上次同步：' + formatTime(st.lastSyncAt) + '）';
    } else if (st.status === 'offline') {
      cls = 'offline';
      title = '离线中（上次同步：' + formatTime(st.lastSyncAt) + '）';
    } else if (st.lastSyncAt) {
      cls = 'ok';
      title = '已同步 · ' + formatTime(st.lastSyncAt);
    }
    dot.className = 'sync-dot ' + cls;
    btn.title = title;
  }

  function refreshPrefsRow() {
    const el = document.getElementById('prefSyncStatus');
    if (!el) return;
    const cfg = loadCfg();
    const st = loadState();
    if (!cfg.enabled || !cfg.user) {
      el.textContent = '未配置 · 支持坚果云等 WebDAV 跨设备自动合并';
    } else {
      el.textContent = (cfg.deviceName || defaultDeviceName()) + ' · ' +
        (st.lastSyncAt ? ('上次同步 ' + formatTime(st.lastSyncAt)) : '已配置，待同步');
    }
  }

  function refreshVisibleUI() {
    const homeEl = document.getElementById('homeView');
    if (homeEl && homeEl.style.display !== 'none') {
      if (App.HomeUI) App.HomeUI.render();
      return;
    }
    if (App.QuizUI) {
      App.QuizUI.renderTree();
      const active = document.activeElement;
      const typing = !!(active && /INPUT|TEXTAREA/.test(active.tagName));
      if (!typing) App.QuizUI.render();
    }
    if (App.CardUI) App.CardUI.render(false);
  }

  /* ---------- 云端历史快照管理 ---------- */
  async function readSnapIndex(cfg) {
    const res = await davRequest('GET', buildUrl(cfg, SNAP_INDEX_FILE), {
      Authorization: authHeader(cfg),
      'Cache-Control': 'no-cache',
    });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(friendlyErr(res));
    try {
      const list = JSON.parse(res.body || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  async function writeSnapIndex(cfg, list) {
    return davRequest('PUT', buildUrl(cfg, SNAP_INDEX_FILE), {
      Authorization: authHeader(cfg),
      'Content-Type': 'application/json; charset=utf-8',
    }, JSON.stringify(list));
  }

  async function saveCloudSnapshot(cfg, payload, reason) {
    if (!payload) return false;
    const mk = await ensureDir(cfg);
    if (mk.status === 401 || mk.status === 403) return false;

    const now = Date.now();
    const file = 'snap_' + snapFileStamp(now) + '_' + Math.random().toString(36).slice(2, 5) + '.json';
    const putSnap = await davRequest('PUT', buildUrl(cfg, file), {
      Authorization: authHeader(cfg),
      'Content-Type': 'application/json; charset=utf-8',
    }, JSON.stringify(payload));
    if (!putSnap.ok) return false;

    let list = [];
    try { list = await readSnapIndex(cfg); } catch (e) { list = []; }

    const item = {
      file: file,
      ts: now,
      iso: new Date(now).toISOString(),
      deviceName: payload.deviceName || cfg.deviceName || '未知设备',
      reason: reason || '自动快照',
      stats: countStatsFromPayload(payload),
    };
    list.unshift(item);

    const removed = list.slice(MAX_SNAPSHOTS);
    list = list.slice(0, MAX_SNAPSHOTS);

    for (let i = 0; i < removed.length; i++) {
      if (removed[i] && removed[i].file) {
        await davRequest('DELETE', buildUrl(cfg, removed[i].file), {
          Authorization: authHeader(cfg),
        });
      }
    }
    await writeSnapIndex(cfg, list);
    return true;
  }

  /* ---------- 同步核心流程 ---------- */
  async function putSyncPayload(cfg, state, payload, etag) {
    const hdrs = {
      Authorization: authHeader(cfg),
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (etag) hdrs['If-Match'] = etag;
    let res = await davRequest('PUT', buildUrl(cfg, SYNC_FILE), hdrs, JSON.stringify(payload));
    if (res.status === 404 || res.status === 409) {
      await ensureDir(cfg);
      res = await davRequest('PUT', buildUrl(cfg, SYNC_FILE), hdrs, JSON.stringify(payload));
    }
    return res;
  }

  async function executeSync(opts) {
    const manual = !!(opts && opts.manual);
    const cfg = loadCfg();
    const state = loadState();

    if (!cfg.enabled || !cfg.url || !cfg.user || !cfg.pass) {
      if (manual) openModal();
      return { ok: false, skipped: true };
    }
    if (_authBlocked && !manual) {
      return { ok: false, skipped: true, error: state.lastError };
    }

    _running = true;
    state.status = 'syncing';
    saveState(state);
    updateSyncDot();
    refreshModalStatus();

    try {
      const url = buildUrl(cfg, SYNC_FILE);
      const auth = authHeader(cfg);
      const getRes = await davRequest('GET', url, {
        Authorization: auth,
        'Cache-Control': 'no-cache',
      });

      if (getRes.status === 401 || getRes.status === 403) {
        _authBlocked = true;
        const msg = friendlyErr(getRes);
        Object.assign(state, { status: 'error', lastError: msg });
        saveState(state);
        if (manual) App.toast(msg, 3400);
        return { ok: false, error: msg };
      }

      if (getRes.status === 0 || getRes.status === 429 || getRes.status >= 500) {
        const msg = friendlyErr(getRes);
        Object.assign(state, {
          status: getRes.status === 0 ? 'offline' : 'error',
          lastError: msg,
        });
        saveState(state);
        if (manual) App.toast(msg, 3200);
        return { ok: false, error: msg };
      }

      const validSet = new Set(DATA.map(function (q) { return q.id; }));
      const metaInfo = { deviceId: state.deviceId, deviceName: cfg.deviceName || defaultDeviceName() };
      const now = Date.now();

      if (getRes.status === 404) {
        const mk = await ensureDir(cfg);
        if (mk.status === 401 || mk.status === 403 || mk.status === 0 || mk.status >= 500) {
          const msg = friendlyErr(mk);
          if (mk.status === 401 || mk.status === 403) _authBlocked = true;
          Object.assign(state, { status: mk.status === 0 ? 'offline' : 'error', lastError: msg });
          saveState(state);
          if (manual) App.toast(msg, 3200);
          return { ok: false, error: msg };
        }
        const payload = App.Store.exportSyncPayload(metaInfo);
        const putRes = await putSyncPayload(cfg, state, payload, '');
        if (!putRes.ok) {
          const msg = friendlyErr(putRes);
          Object.assign(state, { status: putRes.status === 0 ? 'offline' : 'error', lastError: msg });
          saveState(state);
          if (manual) App.toast(msg, 3200);
          return { ok: false, error: msg };
        }
        _authBlocked = false;
        Object.assign(state, {
          lastSyncAt: now,
          lastPushAt: now,
          lastEtag: (putRes.headers && putRes.headers.etag) || '',
          dirty: false,
          pendingDeletes: 0,
          status: 'ok',
          lastError: '',
        });
        saveState(state);
        if (manual) App.toast('云端首次同步完成');
        return { ok: true, pushed: true, pulled: false };
      }

      if (!getRes.ok) {
        const msg = friendlyErr(getRes);
        Object.assign(state, { status: 'error', lastError: msg });
        saveState(state);
        if (manual) App.toast(msg, 3200);
        return { ok: false, error: msg };
      }

      let remote;
      try {
        remote = JSON.parse(getRes.body || '{}');
      } catch (e) {
        const msg = '云端 sync.json 格式损坏，已跳过自动覆盖';
        Object.assign(state, { status: 'error', lastError: msg });
        saveState(state);
        if (manual) App.toast(msg, 3400);
        return { ok: false, error: msg };
      }

      let remoteEtag = (getRes.headers && getRes.headers.etag) || '';
      let mergeRes = App.Store.mergePayload(remote, validSet, { isCloudSync: true });
      let pushed = false;

      const needPush = state.dirty || mergeRes.localAhead || (remote.version || 0) < 3;
      if (needPush) {
        const needSnap = (!state.lastSnapshotAt || (now - state.lastSnapshotAt >= SNAP_INTERVAL_MS)) ||
          ((state.pendingDeletes || 0) >= 10);
        if (needSnap && remote && remote.data) {
          const snapReason = (state.pendingDeletes || 0) >= 10 ? '大量清除前留底' : '定期自动留底';
          const okSnap = await saveCloudSnapshot(cfg, remote, snapReason);
          if (okSnap) state.lastSnapshotAt = now;
        }

        let payload = App.Store.exportSyncPayload(metaInfo);
        let putRes = await putSyncPayload(cfg, state, payload, remoteEtag);

        // 412 并发冲突：重拉云端 -> 再合并 -> 重试一次上传
        if (putRes.status === 412) {
          const retryGet = await davRequest('GET', url, {
            Authorization: auth,
            'Cache-Control': 'no-cache',
          });
          if (retryGet.ok) {
            try {
              const latestRemote = JSON.parse(retryGet.body || '{}');
              const retryMerge = App.Store.mergePayload(latestRemote, validSet, { isCloudSync: true });
              if (retryMerge.remoteApplied) mergeRes.remoteApplied = true;
              remoteEtag = (retryGet.headers && retryGet.headers.etag) || '';
              payload = App.Store.exportSyncPayload(metaInfo);
              putRes = await putSyncPayload(cfg, state, payload, remoteEtag);
            } catch (ignore) {}
          }
        }

        if (!putRes.ok) {
          const msg = friendlyErr(putRes);
          Object.assign(state, { status: putRes.status === 0 ? 'offline' : 'error', lastError: msg });
          saveState(state);
          if (mergeRes.remoteApplied) refreshVisibleUI();
          if (manual) App.toast(msg, 3200);
          return { ok: false, error: msg };
        }
        pushed = true;
        remoteEtag = (putRes.headers && putRes.headers.etag) || remoteEtag;
        state.lastPushAt = now;
      }

      _authBlocked = false;
      Object.assign(state, {
        lastSyncAt: now,
        lastEtag: remoteEtag,
        dirty: false,
        pendingDeletes: 0,
        status: 'ok',
        lastError: '',
      });
      saveState(state);

      if (mergeRes.remoteApplied) refreshVisibleUI();
      if (manual) {
        if (mergeRes.remoteApplied && pushed) App.toast('双向合并并同步完成');
        else if (mergeRes.remoteApplied) App.toast('已从云端拉取最新进度');
        else if (pushed) App.toast('已上传本地最新进度');
        else App.toast('云端已是最新状态');
      }
      return { ok: true, pushed: pushed, pulled: !!mergeRes.remoteApplied, mergeRes: mergeRes };
    } finally {
      _running = false;
      updateSyncDot();
      refreshPrefsRow();
      refreshModalStatus();
      if (_queuedOpts) {
        const nextOpts = _queuedOpts;
        _queuedOpts = null;
        setTimeout(function () { syncNow(nextOpts); }, 120);
      }
    }
  }

  function syncNow(opts) {
    if (_running) {
      _queuedOpts = {
        manual: !!((opts && opts.manual) || (_queuedOpts && _queuedOpts.manual)),
        reason: (opts && opts.reason) || (_queuedOpts && _queuedOpts.reason) || 'queued',
      };
      return _runPromise;
    }
    _runPromise = executeSync(opts);
    return _runPromise;
  }

  /* ---------- 配置码编码 / 解码 ---------- */
  function encodeConfigCode(cfg) {
    const obj = {
      v: 1,
      preset: cfg.preset || 'jianguoyun',
      url: String(cfg.url || '').trim(),
      user: String(cfg.user || '').trim(),
      pass: String(cfg.pass || ''),
      dir: String(cfg.dir || DEFAULT_DIR).trim() || DEFAULT_DIR,
      autoSync: cfg.autoSync !== false,
    };
    return 'TTSX_SYNC_V1:' + utf8ToBase64(JSON.stringify(obj));
  }

  function decodeConfigCode(text) {
    const raw = String(text || '').trim();
    const prefix = 'TTSX_SYNC_V1:';
    const idx = raw.indexOf(prefix);
    if (idx < 0) throw new Error('未识别的配置码格式（需以 TTSX_SYNC_V1: 开头）');
    const b64 = raw.slice(idx + prefix.length).trim().split(/\s+/)[0];
    const obj = JSON.parse(base64ToUtf8(b64));
    if (!obj || typeof obj !== 'object' || !obj.url || !obj.user || !obj.pass) {
      throw new Error('配置码缺少必要账号信息');
    }
    return {
      preset: obj.preset === 'custom' ? 'custom' : 'jianguoyun',
      url: String(obj.url).trim(),
      user: String(obj.user).trim(),
      pass: String(obj.pass),
      dir: String(obj.dir || DEFAULT_DIR).trim() || DEFAULT_DIR,
      autoSync: obj.autoSync !== false,
    };
  }

  async function copyToClipboard(text) {
    if (window.AndroidBridge && typeof AndroidBridge.copyText === 'function') {
      if (AndroidBridge.copyText(text)) return true;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  async function readFromClipboard() {
    if (window.AndroidBridge && typeof AndroidBridge.readClipboard === 'function') {
      const t = AndroidBridge.readClipboard();
      if (t) return t;
    }
    if (navigator.clipboard && navigator.clipboard.readText) {
      try {
        return await navigator.clipboard.readText();
      } catch (e) {}
    }
    return '';
  }

  /* ---------- 自动触发器 ---------- */
  function scheduleDebounce() {
    const cfg = loadCfg();
    if (!cfg.enabled || !cfg.autoSync || _authBlocked) return;
    clearTimeout(_debounceTimer);
    _debounceTimer = setTimeout(function () {
      _debounceTimer = null;
      syncNow({ manual: false, reason: 'debounce' });
    }, DEBOUNCE_MS);
  }

  function init() {
    if (_initialized) return;
    _initialized = true;
    loadState();
    updateSyncDot();

    if (App.Store && App.Store.onChange) {
      App.Store.onChange(function (evt) {
        const st = loadState();
        st.dirty = true;
        if (evt && evt.kind && evt.kind.slice(-4) === ':del') {
          st.pendingDeletes = (st.pendingDeletes || 0) + (evt.count || 1);
        }
        if (st.status === 'ok' || st.status === 'idle') st.status = 'dirty';
        saveState(st);
        updateSyncDot();
        scheduleDebounce();
      });
    }

    document.addEventListener('visibilitychange', function () {
      const cfg = loadCfg();
      if (!cfg.enabled || !cfg.autoSync || _authBlocked) return;
      const st = loadState();
      if (document.visibilityState === 'hidden') {
        if (st.dirty) {
          clearTimeout(_debounceTimer);
          _debounceTimer = null;
          syncNow({ manual: false, reason: 'background' });
        }
      } else if (document.visibilityState === 'visible') {
        if (Date.now() - (st.lastSyncAt || 0) > RESUME_INTERVAL_MS) {
          syncNow({ manual: false, reason: 'resume' });
        }
      }
    });

    const cfg = loadCfg();
    if (cfg.enabled && cfg.autoSync) {
      setTimeout(function () {
        syncNow({ manual: false, reason: 'boot' });
      }, 400);
    }
  }

  function onReturnHome() {
    const cfg = loadCfg();
    if (!cfg.enabled || !cfg.autoSync || _authBlocked) return;
    const st = loadState();
    if (st.dirty && (Date.now() - (st.lastPushAt || 0) > 5000)) {
      clearTimeout(_debounceTimer);
      _debounceTimer = null;
      syncNow({ manual: false, reason: 'home' });
    }
  }

  /* ---------- 同步管理弹窗 UI ---------- */
  function refreshModalStatus() {
    const box = document.getElementById('syncBanner');
    if (!box) return;
    const cfg = loadCfg();
    const st = loadState();
    const dotEl = box.querySelector('.sync-banner-dot');
    const titleEl = box.querySelector('.sync-banner-t');
    const subEl = box.querySelector('.sync-banner-s');
    const btnEl = document.getElementById('syncNowBtn');

    let dotCls = 'idle';
    let title = '未开启云同步';
    let sub = '配置坚果云等 WebDAV 后，手机与平板可自动同步做题记录';

    if (cfg.enabled) {
      if (_running || st.status === 'syncing') {
        dotCls = 'syncing';
        title = '正在同步…';
        sub = '正在与云端核对并合并做题数据';
      } else if (st.status === 'error') {
        dotCls = 'error';
        title = '同步异常';
        sub = st.lastError || '请检查账号或网络';
      } else if (st.status === 'offline') {
        dotCls = 'offline';
        title = '当前离线';
        sub = '有网时会自动重试 · 上次同步：' + formatTime(st.lastSyncAt);
      } else if (st.dirty) {
        dotCls = 'dirty';
        title = '本地有未同步改动';
        sub = (cfg.deviceName || defaultDeviceName()) + ' · 上次同步：' + formatTime(st.lastSyncAt);
      } else if (st.lastSyncAt) {
        dotCls = 'ok';
        title = '已同步到云端';
        sub = (cfg.deviceName || defaultDeviceName()) + ' · 上次同步：' + formatTime(st.lastSyncAt);
      } else {
        dotCls = 'idle';
        title = '已配置，等待首次同步';
        sub = (cfg.deviceName || defaultDeviceName()) + ' · 点击右侧「立即同步」';
      }
    }

    if (dotEl) dotEl.className = 'sync-dot sync-banner-dot ' + dotCls;
    if (titleEl) titleEl.textContent = title;
    if (subEl) subEl.textContent = sub;
    if (btnEl) btnEl.disabled = !cfg.enabled || _running;
  }

  function openConfirmRestore(snap, mode) {
    const isOverwrite = mode === 'overwrite';
    const title = isOverwrite ? '确认覆盖恢复快照？' : '确认合并恢复快照？';
    const msg = isOverwrite
      ? ('将用 <b>' + App.esc(formatTime(snap.ts)) + '</b>（' + App.esc(snap.deviceName) + '）的快照<b>完全覆盖</b>当前本机和云端同步数据（仅保留本机字号/主题/API Key）。')
      : ('将把 <b>' + App.esc(formatTime(snap.ts)) + '</b>（' + App.esc(snap.deviceName) + '）的快照与本机记录按时间戳合并，找回误删内容。');

    App.Modal.open({
      title: title,
      body: '<div style="font-size:13.5px;line-height:1.75">' + msg + '</div>',
      buttons: [
        { label: '返回', cls: 'sm', onClick: function () { openModal(); } },
        {
          label: isOverwrite ? '确认覆盖恢复' : '确认合并恢复',
          cls: isOverwrite ? 'danger sm' : 'pri sm',
          onClick: async function (btn) {
            btn.disabled = true;
            btn.textContent = '恢复中…';
            try {
              const cfg = loadCfg();
              const state = loadState();
              const res = await davRequest('GET', buildUrl(cfg, snap.file), {
                Authorization: authHeader(cfg),
                'Cache-Control': 'no-cache',
              });
              if (!res.ok) throw new Error(friendlyErr(res));
              const parsed = JSON.parse(res.body || '{}');
              const validSet = new Set(DATA.map(function (q) { return q.id; }));

              if (isOverwrite) {
                App.Store.mergePayload(parsed, validSet, { isCloudSync: true, forceOverwrite: true });
                const metaInfo = { deviceId: state.deviceId, deviceName: cfg.deviceName || defaultDeviceName() };
                const pushPayload = App.Store.exportSyncPayload(metaInfo);
                const putRes = await putSyncPayload(cfg, state, pushPayload, '');
                if (!putRes.ok) throw new Error(friendlyErr(putRes));
                state.lastSyncAt = Date.now();
                state.lastPushAt = state.lastSyncAt;
                state.lastEtag = (putRes.headers && putRes.headers.etag) || '';
                state.dirty = false;
                state.pendingDeletes = 0;
                state.status = 'ok';
                state.lastError = '';
                saveState(state);
              } else {
                App.Store.mergePayload(parsed, validSet, { isCloudSync: true, forceOverwrite: false });
                state.dirty = true;
                saveState(state);
                await syncNow({ manual: false, reason: 'restore-merge' });
              }

              refreshVisibleUI();
              updateSyncDot();
              App.Modal.close();
              App.toast(isOverwrite ? '已覆盖恢复快照并同步云端' : '已合并恢复快照');
            } catch (e) {
              App.toast('恢复失败：' + ((e && e.message) || '未知错误'), 3200);
              openModal();
            }
          },
        },
      ],
    });
  }

  function renderSnapshotsList(box, list, errMsg) {
    if (!box) return;
    if (errMsg) {
      box.innerHTML = '<div class="sync-snap-empty">' + App.esc(errMsg) + '</div>';
      return;
    }
    if (!list || !list.length) {
      box.innerHTML = '<div class="sync-snap-empty">暂无云端快照（每 6 小时或批量重做/清除前自动留底，也可手动创建）</div>';
      return;
    }
    box.innerHTML = '';
    list.forEach(function (snap) {
      const row = App.el('div', 'sync-snap-item');
      const st = snap.stats || {};
      const info = App.el('div', 'sync-snap-info');
      info.innerHTML =
        '<div class="sync-snap-t">' + App.esc(formatTime(snap.ts)) + ' · ' + App.esc(snap.deviceName || '设备') +
        '<span class="sync-snap-tag">' + App.esc(snap.reason || '快照') + '</span></div>' +
        '<div class="sync-snap-m">已做 ' + (st.done || 0) + ' 题 · 错题 ' + (st.wrong || 0) + ' · 笔记 ' + (st.notes || 0) + '</div>';

      const acts = App.el('div', 'sync-snap-acts');
      const mBtn = App.el('button', 'btn sm', '合并');
      mBtn.title = '与当前进度合并（找回误删内容）';
      mBtn.onclick = function () { openConfirmRestore(snap, 'merge'); };

      const oBtn = App.el('button', 'btn sm danger', '覆盖');
      oBtn.title = '用该快照完全恢复本机与云端';
      oBtn.onclick = function () { openConfirmRestore(snap, 'overwrite'); };

      acts.appendChild(mBtn);
      acts.appendChild(oBtn);
      row.appendChild(info);
      row.appendChild(acts);
      box.appendChild(row);
    });
  }

  function openModal() {
    const cfg = loadCfg();
    const state = loadState();
    const body = App.el('div', 'sync-modal');

    // 1. 状态栏
    const banner = App.el('div', 'sync-banner');
    banner.id = 'syncBanner';
    banner.innerHTML =
      '<div class="sync-banner-left">' +
      '<div class="sync-banner-head"><span class="sync-dot sync-banner-dot idle"></span><span class="sync-banner-t"></span></div>' +
      '<div class="sync-banner-s"></div>' +
      '</div>' +
      '<button type="button" class="btn pri sm" id="syncNowBtn">立即同步</button>';
    body.appendChild(banner);

    // 2. 预设切换
    const form = App.el('div', 'sync-form');
    const presetRow = App.el('div', 'sync-preset-row');
    presetRow.innerHTML = '<span class="sync-lbl">云盘服务</span>';
    const seg = App.el('div', 'seg');
    [['jianguoyun', '坚果云（推荐）'], ['custom', '自定义 WebDAV']].forEach(function (pair) {
      const b = App.el('button', (cfg.preset || 'jianguoyun') === pair[0] ? 'on' : '', pair[1]);
      b.type = 'button';
      b.onclick = function () {
        seg.querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        presetVal = pair[0];
        if (pair[0] === 'jianguoyun') {
          urlInp.value = JIANGUOYUN_URL;
          guideBox.style.display = '';
        } else {
          guideBox.style.display = 'none';
        }
      };
      seg.appendChild(b);
    });
    let presetVal = cfg.preset || 'jianguoyun';
    presetRow.appendChild(seg);
    form.appendChild(presetRow);

    // 3. 坚果云简明指引
    const guideBox = App.el('details', 'sync-guide');
    if (presetVal !== 'jianguoyun') guideBox.style.display = 'none';
    guideBox.innerHTML =
      '<summary>坚果云应用密码获取指引（3 步，免费版即可）</summary>' +
      '<ol>' +
      '<li>手机/电脑登录坚果云网页版 → 点击右上角用户名 →「账户信息」→「安全选项」；</li>' +
      '<li>在「第三方应用管理」点「添加应用密码」，名称填 <code>天天师兄题库</code>，生成 16 位专用密码；</li>' +
      '<li>下方「账号」填坚果云登录邮箱，「应用密码」填刚刚生成的专用密码（不要填登录密码）。</li>' +
      '</ol>';
    form.appendChild(guideBox);

    // 4. 输入字段
    function makeField(label, placeholder, value, type) {
      const wrap = App.el('div', 'sync-field');
      wrap.innerHTML = '<label class="sync-lbl">' + App.esc(label) + '</label>';
      const inp = App.el('input', 'sync-inp');
      inp.type = type || 'text';
      inp.placeholder = placeholder;
      inp.value = value || '';
      inp.autocomplete = 'off';
      wrap.appendChild(inp);
      return { wrap: wrap, inp: inp };
    }

    const fUrl = makeField('WebDAV 服务器地址', 'https://dav.jianguoyun.com/dav/', cfg.url || JIANGUOYUN_URL);
    const fUser = makeField('账号 / 邮箱', '例如：name@qq.com', cfg.user);

    const passWrap = App.el('div', 'sync-field');
    passWrap.innerHTML = '<label class="sync-lbl">应用密码</label>';
    const passRow = App.el('div', 'sync-pass-row');
    const passInp = App.el('input', 'sync-inp');
    passInp.type = 'password';
    passInp.placeholder = '坚果云第三方应用密码（非登录密码）';
    passInp.value = cfg.pass || '';
    passInp.autocomplete = 'off';
    const eyeBtn = App.el('button', 'btn sm', '显示');
    eyeBtn.type = 'button';
    eyeBtn.onclick = function () {
      const show = passInp.type === 'password';
      passInp.type = show ? 'text' : 'password';
      eyeBtn.textContent = show ? '隐藏' : '显示';
    };
    passRow.appendChild(passInp);
    passRow.appendChild(eyeBtn);
    passWrap.appendChild(passRow);

    const fDir = makeField('云端同步目录', DEFAULT_DIR, cfg.dir || DEFAULT_DIR);
    const fDev = makeField('本机名称（用于区分手机/平板）', defaultDeviceName(), cfg.deviceName || defaultDeviceName());

    const urlInp = fUrl.inp;
    form.appendChild(fUrl.wrap);
    form.appendChild(fUser.wrap);
    form.appendChild(passWrap);
    form.appendChild(fDir.wrap);
    form.appendChild(fDev.wrap);

    // 自动同步开关
    let autoVal = cfg.autoSync !== false;
    const autoRow = App.el('div', 'pref-row');
    autoRow.innerHTML = '<div><div class="pref-label">自动同步</div><div class="pref-desc">启动/切回前台拉取，做题改动约 15 秒或回首页自动上传</div></div>';
    const autoSw = App.el('button', 'sw' + (autoVal ? ' on' : ''));
    autoSw.type = 'button';
    autoSw.onclick = function () {
      autoVal = !autoVal;
      autoSw.classList.toggle('on', autoVal);
    };
    autoRow.appendChild(autoSw);
    form.appendChild(autoRow);

    // 操作按钮区
    function readFormCfg(enabled) {
      return {
        enabled: !!enabled,
        preset: presetVal,
        url: urlInp.value.trim(),
        user: fUser.inp.value.trim(),
        pass: passInp.value,
        dir: fDir.inp.value.trim() || DEFAULT_DIR,
        deviceName: fDev.inp.value.trim() || defaultDeviceName(),
        autoSync: autoVal,
      };
    }

    const actBar = App.el('div', 'sync-act-bar');
    const testSaveBtn = App.el('button', 'btn pri sm', '测试并保存');
    testSaveBtn.type = 'button';
    const copyCodeBtn = App.el('button', 'btn sm', '复制配置码');
    copyCodeBtn.type = 'button';
    const pasteCodeBtn = App.el('button', 'btn sm', '粘贴配置码');
    pasteCodeBtn.type = 'button';
    actBar.appendChild(testSaveBtn);
    actBar.appendChild(copyCodeBtn);
    actBar.appendChild(pasteCodeBtn);
    form.appendChild(actBar);

    const codeHint = App.el('div', 'sync-code-hint', '配置码含账号与应用密码，仅发给自己的另一台设备一键导入');
    form.appendChild(codeHint);

    // 粘贴框降级区（剪贴板无权限时自动展开）
    const pasteBox = App.el('div', 'sync-paste-box');
    pasteBox.style.display = 'none';
    const pasteTa = App.el('textarea', 'sync-inp');
    pasteTa.rows = 2;
    pasteTa.placeholder = '在此粘贴 TTSX_SYNC_V1:... 配置码';
    const pasteApply = App.el('button', 'btn pri sm', '应用配置码');
    pasteApply.type = 'button';
    pasteBox.appendChild(pasteTa);
    pasteBox.appendChild(pasteApply);
    form.appendChild(pasteBox);

    body.appendChild(form);

    // 5. 云端快照区
    const snapSec = App.el('div', 'sync-snap-sec');
    const snapHead = App.el('div', 'sync-snap-head');
    snapHead.innerHTML = '<span>云端历史快照（最多保留 5 份）</span>';
    const snapBtns = App.el('div', 'sync-snap-btns');
    const snapRefBtn = App.el('button', 'btn sm', '刷新');
    snapRefBtn.type = 'button';
    const snapNewBtn = App.el('button', 'btn sm', '手动留底');
    snapNewBtn.type = 'button';
    snapBtns.appendChild(snapRefBtn);
    snapBtns.appendChild(snapNewBtn);
    snapHead.appendChild(snapBtns);
    snapSec.appendChild(snapHead);

    const snapListEl = App.el('div', 'sync-snap-list');
    snapSec.appendChild(snapListEl);
    body.appendChild(snapSec);

    async function loadSnapshotsUI() {
      const curCfg = loadCfg();
      if (!curCfg.enabled || !curCfg.user || !curCfg.pass) {
        renderSnapshotsList(snapListEl, [], '保存 WebDAV 配置后可查看与恢复云端快照');
        return;
      }
      snapListEl.innerHTML = '<div class="sync-snap-empty">正在读取云端快照…</div>';
      try {
        const list = await readSnapIndex(curCfg);
        renderSnapshotsList(snapListEl, list, '');
      } catch (e) {
        renderSnapshotsList(snapListEl, [], (e && e.message) || '读取快照失败');
      }
    }

    function applyDecodedToForm(decoded) {
      presetVal = decoded.preset;
      seg.querySelectorAll('button').forEach(function (x, i) {
        const match = (i === 0 && presetVal === 'jianguoyun') || (i === 1 && presetVal === 'custom');
        x.classList.toggle('on', match);
      });
      guideBox.style.display = presetVal === 'jianguoyun' ? '' : 'none';
      urlInp.value = decoded.url;
      fUser.inp.value = decoded.user;
      passInp.value = decoded.pass;
      fDir.inp.value = decoded.dir;
      autoVal = decoded.autoSync;
      autoSw.classList.toggle('on', autoVal);
    }

    testSaveBtn.onclick = async function () {
      const next = readFormCfg(true);
      if (!next.url || !/^https?:\/\//i.test(next.url)) {
        App.toast('请输入有效的 WebDAV 服务器地址（https://...）');
        return;
      }
      if (!next.user || !next.pass) {
        App.toast('请填写账号与应用密码');
        return;
      }
      testSaveBtn.disabled = true;
      testSaveBtn.textContent = '连接测试中…';
      try {
        const mk = await ensureDir(next);
        if (mk.status === 401 || mk.status === 403 || mk.status === 0 || mk.status >= 500) {
          App.toast('连接失败：' + friendlyErr(mk), 3200);
          return;
        }
        const probe = await davRequest('GET', buildUrl(next, SYNC_FILE), {
          Authorization: authHeader(next),
          'Cache-Control': 'no-cache',
        });
        if (probe.status !== 200 && probe.status !== 404) {
          App.toast('连接失败：' + friendlyErr(probe), 3200);
          return;
        }
        _authBlocked = false;
        saveCfg(next);
        App.toast('连接成功，已保存并开始同步');
        refreshModalStatus();
        await syncNow({ manual: true, reason: 'save' });
        loadSnapshotsUI();
      } finally {
        testSaveBtn.disabled = false;
        testSaveBtn.textContent = '测试并保存';
      }
    };

    copyCodeBtn.onclick = async function () {
      const cur = readFormCfg(true);
      if (!cur.url || !cur.user || !cur.pass) {
        App.toast('请先填好服务器、账号和应用密码再复制');
        return;
      }
      const code = encodeConfigCode(cur);
      const ok = await copyToClipboard(code);
      if (ok) App.toast('已复制配置码，到另一台设备点「粘贴配置码」即可');
      else {
        pasteBox.style.display = 'flex';
        pasteTa.value = code;
        pasteTa.select();
        App.toast('请长按或全选下方配置码手动复制');
      }
    };

    pasteCodeBtn.onclick = async function () {
      const txt = await readFromClipboard();
      if (txt && txt.indexOf('TTSX_SYNC_V1:') >= 0) {
        try {
          applyDecodedToForm(decodeConfigCode(txt));
          App.toast('已填入配置，请点「测试并保存」启用同步');
          return;
        } catch (e) {
          App.toast(e.message);
          return;
        }
      }
      pasteBox.style.display = 'flex';
      pasteTa.focus();
      App.toast('请将配置码粘贴到下方输入框');
    };

    pasteApply.onclick = function () {
      try {
        applyDecodedToForm(decodeConfigCode(pasteTa.value));
        pasteBox.style.display = 'none';
        App.toast('已填入配置，请点「测试并保存」启用同步');
      } catch (e) {
        App.toast(e.message, 3000);
      }
    };

    snapRefBtn.onclick = loadSnapshotsUI;
    snapNewBtn.onclick = async function () {
      const curCfg = loadCfg();
      if (!curCfg.enabled || !curCfg.user) {
        App.toast('请先配置并保存 WebDAV 同步');
        return;
      }
      snapNewBtn.disabled = true;
      snapNewBtn.textContent = '保存中…';
      try {
        const st = loadState();
        const payload = App.Store.exportSyncPayload({
          deviceId: st.deviceId,
          deviceName: curCfg.deviceName || defaultDeviceName(),
        });
        const ok = await saveCloudSnapshot(curCfg, payload, '手动留底');
        if (ok) {
          st.lastSnapshotAt = Date.now();
          saveState(st);
          App.toast('已创建云端快照');
          loadSnapshotsUI();
        } else {
          App.toast('创建快照失败，请检查网络或配置', 3000);
        }
      } finally {
        snapNewBtn.disabled = false;
        snapNewBtn.textContent = '手动留底';
      }
    };

    const buttons = [];
    if (cfg.enabled) {
      buttons.push({
        label: '停用云同步',
        cls: 'danger sm',
        onClick: function () {
          const next = loadCfg();
          next.enabled = false;
          saveCfg(next);
          clearTimeout(_debounceTimer);
          _debounceTimer = null;
          const st = loadState();
          st.status = 'idle';
          st.lastError = '';
          saveState(st);
          updateSyncDot();
          refreshPrefsRow();
          App.Modal.close();
          App.toast('已停用云同步（本地做题记录不受影响）');
        },
      });
    }
    buttons.push({ label: '关闭', cls: 'sm', onClick: function () { App.Modal.close(); } });

    App.Modal.open({
      title: '多端云同步（手机 / 平板）',
      body: body,
      buttons: buttons,
    });

    const syncNowBtn = document.getElementById('syncNowBtn');
    if (syncNowBtn) {
      syncNowBtn.onclick = async function () {
        await syncNow({ manual: true, reason: 'manual' });
        loadSnapshotsUI();
      };
    }
    refreshModalStatus();
    loadSnapshotsUI();
  }

  App.Sync = {
    init: init,
    syncNow: syncNow,
    onReturnHome: onReturnHome,
    openModal: openModal,
    encodeConfigCode: encodeConfigCode,
    decodeConfigCode: decodeConfigCode,
    getConfig: loadCfg,
    getState: loadState,
    refreshPrefsRow: refreshPrefsRow,
    _davRequest: davRequest,
    _buildUrl: buildUrl,
    _saveCloudSnapshot: saveCloudSnapshot,
    _readSnapIndex: readSnapIndex,
  };
})(window.TTSX = window.TTSX || {});
