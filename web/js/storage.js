(function (App) {
  'use strict';

  const DB_NAME = 'ttsx_quiz_db';
  const DB_VER = 3;
  const LEGACY_KEY = 'ttsx_quiz_v1';
  const FALLBACK_KEY = 'ttsx_quiz_v2_fb';
  const STORES = ['attempts', 'mastery', 'notes', 'myans', 'aiCache', 'meta'];
  const TOMBSTONE_STORES = ['attempts', 'mastery', 'notes', 'myans'];
  const SYNC_META_STORES = ['attempts', 'mastery', 'notes', 'myans', 'fav'];

  const DEFAULT_PREFS = {
    fontSize: 16,
    autoNext: false,
    autoNextDelay: 650,
    graduateStreak: 2,
    haptic: true,
    aiModel: 'deepseek-chat',
    aiAutoOpen: true,
    aiAutoExplain: false,
    recordEbbinghaus: true,
    recordKB: true,
    recordWrongBook: true,
  };

  function emptyTombstones() {
    return { attempts: {}, mastery: {}, notes: {}, myans: {}, fav: {} };
  }

  let _fbTimer = null;
  let _listeners = [];
  let _suppressNotify = false;

  function idbOpen() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) return resolve(null);
      try {
        const req = indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = function (e) {
          const db = e.target.result;
          ['attempts', 'notes', 'myans', 'aiCache'].forEach(function (name) {
            if (!db.objectStoreNames.contains(name)) {
              db.createObjectStore(name, { keyPath: 'id' });
            }
          });
          if (!db.objectStoreNames.contains('mastery')) {
            const ms = db.createObjectStore('mastery', { keyPath: 'id' });
            ms.createIndex('by_due', 'nextReviewAt');
            ms.createIndex('by_wrong', 'inWrongBook');
          }
          if (!db.objectStoreNames.contains('meta')) {
            db.createObjectStore('meta', { keyPath: 'k' });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (err) {
        resolve(null);
      }
    });
  }

  function idbGetAll(db, storeName) {
    return new Promise(function (resolve) {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        if (store.getAll) {
          const req = store.getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { resolve([]); };
        } else {
          const rows = [];
          const cur = store.openCursor();
          cur.onsuccess = function (e) {
            const c = e.target.result;
            if (c) { rows.push(c.value); c.continue(); }
            else resolve(rows);
          };
          cur.onerror = function () { resolve(rows); };
        }
      } catch (e) {
        resolve([]);
      }
    });
  }

  const Store = {
    db: null,
    mode: 'memory', // 'idb' | 'fallback'
    aiRev: 0,
    mem: {
      attempts: {},
      mastery: {},
      notes: {},
      myans: {},
      aiCache: {},
      fav: {},
      pos: {},
      posTs: {},
      treeOpen: {},
      prefs: Object.assign({}, DEFAULT_PREFS),
      lastKey: '',
      lastKeyTs: 0,
      tombstones: emptyTombstones(),
      migratedV1: false,
      migratedAi: false,
    },

    onChange(fn) {
      if (typeof fn === 'function' && _listeners.indexOf(fn) < 0) {
        _listeners.push(fn);
      }
      return function () {
        _listeners = _listeners.filter(function (f) { return f !== fn; });
      };
    },

    _emitChange(kind, count) {
      if (_suppressNotify || !_listeners.length) return;
      const evt = { kind: kind, count: count == null ? 1 : count, ts: Date.now() };
      _listeners.slice().forEach(function (fn) {
        try { fn(evt); } catch (e) {}
      });
    },

    _ensureSyncMeta() {
      if (!this.mem.pos || typeof this.mem.pos !== 'object') this.mem.pos = {};
      if (!this.mem.posTs || typeof this.mem.posTs !== 'object') this.mem.posTs = {};
      if (!this.mem.fav || typeof this.mem.fav !== 'object') this.mem.fav = {};
      if (typeof this.mem.lastKeyTs !== 'number') this.mem.lastKeyTs = 0;
      const tb = (this.mem.tombstones && typeof this.mem.tombstones === 'object') ? this.mem.tombstones : {};
      const nextTb = emptyTombstones();
      SYNC_META_STORES.forEach(function (s) {
        if (tb[s] && typeof tb[s] === 'object') nextTb[s] = Object.assign({}, tb[s]);
      });
      this.mem.tombstones = nextTb;
    },

    async init() {
      this.db = await idbOpen();
      if (this.db) {
        this.mode = 'idb';
        await this._loadAllFromIDB();
      } else {
        this.mode = 'fallback';
        this._loadFallback();
      }
      this._ensureSyncMeta();
      _suppressNotify = true;
      try {
        this._migrateLegacyV1();
        this._migrateLegacyAiCache();
      } finally {
        _suppressNotify = false;
      }
      this.mem.prefs = Object.assign({}, DEFAULT_PREFS, this.mem.prefs || {});
    },

    async _loadAllFromIDB() {
      const results = await Promise.all(STORES.map(function (s) {
        return idbGetAll(Store.db, s);
      }));
      ['attempts', 'mastery', 'notes', 'myans', 'aiCache'].forEach(function (name, idx) {
        const map = {};
        (results[idx] || []).forEach(function (row) {
          if (row && row.id) map[row.id] = row;
        });
        Store.mem[name] = map;
      });
      (results[5] || []).forEach(function (row) {
        if (!row || !row.k) return;
        if (row.k === 'prefs') Store.mem.prefs = Object.assign({}, DEFAULT_PREFS, row.v || {});
        else Store.mem[row.k] = row.v;
      });
    },

    _loadFallback() {
      try {
        const raw = localStorage.getItem(FALLBACK_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          Object.assign(this.mem, parsed);
        }
      } catch (e) {}
    },

    _flushFallbackNow() {
      if (!_fbTimer) return;
      clearTimeout(_fbTimer);
      _fbTimer = null;
      try {
        localStorage.setItem(FALLBACK_KEY, JSON.stringify(this.mem));
      } catch (e) {}
    },

    _scheduleFallbackSave() {
      clearTimeout(_fbTimer);
      _fbTimer = setTimeout(function () {
        _fbTimer = null;
        try {
          localStorage.setItem(FALLBACK_KEY, JSON.stringify(Store.mem));
        } catch (e) {}
      }, 280);
    },

    _migrateLegacyV1() {
      if (this.mem.migratedV1) return;
      let raw = null;
      try { raw = localStorage.getItem(LEGACY_KEY); } catch (e) {}
      if (!raw) {
        this.setMeta('migratedV1', true);
        return;
      }
      try {
        const old = JSON.parse(raw);
        const now = Date.now();
        const tomorrow4 = App.SRS ? App.SRS.nextReviewTimestamp(1) : (now + 86400000);
        if (old && old.rec) {
          Object.keys(old.rec).forEach(function (id) {
            const r = old.rec[id];
            if (!r) return;
            const ts = r.ts || now;
            if (!Store.mem.attempts[id]) {
              Store.put('attempts', {
                id: id,
                sel: Array.isArray(r.sel) ? r.sel.slice() : [],
                ok: r.ok === undefined ? null : r.ok,
                locked: !!r.locked,
                updatedAt: ts,
              });
            }
            if (r.ok === false && !Store.mem.mastery[id]) {
              Store.put('mastery', {
                id: id,
                wrongCount: 1,
                correctStreak: 0,
                inWrongBook: true,
                srsStage: 0,
                nextReviewAt: tomorrow4,
                lastWrongAt: ts,
                updatedAt: ts,
              });
            }
          });
        }
        if (old && old.myans) {
          Object.keys(old.myans).forEach(function (id) {
            const a = old.myans[id];
            if (Array.isArray(a) && a.length && !Store.mem.myans[id]) {
              Store.put('myans', { id: id, answer: a.slice(), updatedAt: now });
            }
          });
        }
        if (old && old.fav && !Object.keys(Store.mem.fav).length) {
          this.setMeta('fav', Object.assign({}, old.fav));
        }
        if (old && old.pos && !Object.keys(Store.mem.pos).length) {
          this.setMeta('pos', Object.assign({}, old.pos));
        }
        if (old && old.treeOpen && !Object.keys(Store.mem.treeOpen).length) {
          this.setMeta('treeOpen', Object.assign({}, old.treeOpen));
        }
        if (old && old.lastKey && !Store.mem.lastKey) {
          this.setMeta('lastKey', old.lastKey);
        }
        this.setMeta('migratedV1', true);
      } catch (e) {}
    },

    /** 迁移旧版 localStorage 中 ttsx_ai_* 解析缓存到 IndexedDB，释放 localStorage 配额 */
    _migrateLegacyAiCache() {
      if (this.mem.migratedAi) return;
      try {
        const batch = [];
        const rmKeys = [];
        const now = Date.now();
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (!k || k === 'ttsx_ai_key' || !k.startsWith('ttsx_ai_')) continue;
          const qid = k.slice(8);
          const txt = localStorage.getItem(k);
          if (qid && txt && !this.mem.aiCache[qid]) {
            batch.push({ id: qid, text: txt, updatedAt: now });
          }
          if (this.mode === 'idb') rmKeys.push(k);
        }
        if (batch.length) this.putBatch('aiCache', batch);
        rmKeys.forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
        this.setMeta('migratedAi', true);
      } catch (e) {}
    },

    _clearStore(storeName) {
      this.mem[storeName] = {};
      if (storeName === 'aiCache') this.aiRev++;
      if (this.db) {
        try {
          const tx = this.db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).clear();
        } catch (e) {}
      } else {
        this._scheduleFallbackSave();
      }
    },

    _clearTombstoneIfStale(storeName, id, liveTs) {
      if (TOMBSTONE_STORES.indexOf(storeName) < 0) return false;
      const tb = this.mem.tombstones && this.mem.tombstones[storeName];
      if (tb && tb[id] && tb[id] <= liveTs) {
        delete tb[id];
        return true;
      }
      return false;
    },

    put(storeName, record) {
      const ts = record.updatedAt || Date.now();
      const row = Object.assign({}, record, { updatedAt: ts });
      this.mem[storeName][row.id] = row;
      if (this.db) {
        try {
          const tx = this.db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(row);
        } catch (e) {}
      } else {
        this._scheduleFallbackSave();
      }
      if (this._clearTombstoneIfStale(storeName, row.id, ts)) {
        this.setMeta('tombstones', this.mem.tombstones);
      }
      if (storeName === 'aiCache') this.aiRev++;
      this._emitChange(storeName, 1);
      return row;
    },

    putBatch(storeName, records) {
      if (!records || !records.length) return;
      const now = Date.now();
      let tbDirty = false;
      const rows = records.map(function (r) {
        const ts = r.updatedAt || now;
        const row = Object.assign({}, r, { updatedAt: ts });
        Store.mem[storeName][row.id] = row;
        if (Store._clearTombstoneIfStale(storeName, row.id, ts)) tbDirty = true;
        return row;
      });
      if (this.db) {
        try {
          const tx = this.db.transaction(storeName, 'readwrite');
          const os = tx.objectStore(storeName);
          rows.forEach(function (row) { os.put(row); });
        } catch (e) {}
      } else {
        this._scheduleFallbackSave();
      }
      if (tbDirty) this.setMeta('tombstones', this.mem.tombstones);
      if (storeName === 'aiCache') this.aiRev++;
      this._emitChange(storeName, rows.length);
    },

    del(storeName, id) {
      delete this.mem[storeName][id];
      if (this.db) {
        try {
          const tx = this.db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).delete(id);
        } catch (e) {}
      } else {
        this._scheduleFallbackSave();
      }
      if (TOMBSTONE_STORES.indexOf(storeName) >= 0) {
        this._ensureSyncMeta();
        this.mem.tombstones[storeName][id] = Date.now();
        this.setMeta('tombstones', this.mem.tombstones);
      }
      this._emitChange(storeName + ':del', 1);
    },

    delBatch(storeName, ids) {
      if (!ids || !ids.length) return;
      ids.forEach(function (id) { delete Store.mem[storeName][id]; });
      if (this.db) {
        try {
          const tx = this.db.transaction(storeName, 'readwrite');
          const os = tx.objectStore(storeName);
          ids.forEach(function (id) { os.delete(id); });
        } catch (e) {}
      } else {
        this._scheduleFallbackSave();
      }
      if (TOMBSTONE_STORES.indexOf(storeName) >= 0) {
        this._ensureSyncMeta();
        const now = Date.now();
        ids.forEach(function (id) { Store.mem.tombstones[storeName][id] = now; });
        this.setMeta('tombstones', this.mem.tombstones);
      }
      this._emitChange(storeName + ':del', ids.length);
    },

    setMeta(key, val) {
      this.mem[key] = val;
      const now = Date.now();
      if (this.db) {
        try {
          const tx = this.db.transaction('meta', 'readwrite');
          const os = tx.objectStore('meta');
          os.put({ k: key, v: val, updatedAt: now });
          if (key === 'lastKey') {
            this.mem.lastKeyTs = now;
            os.put({ k: 'lastKeyTs', v: now, updatedAt: now });
          }
        } catch (e) {}
      } else {
        if (key === 'lastKey') this.mem.lastKeyTs = now;
        this._scheduleFallbackSave();
      }
      if (key === 'lastKey') this._emitChange('lastKey', 1);
    },

    treeOpenOf(key, def) {
      return (key in this.mem.treeOpen) ? this.mem.treeOpen[key] : def;
    },

    setTreeOpen(key, val) {
      this.mem.treeOpen[key] = val;
      this.setMeta('treeOpen', this.mem.treeOpen);
    },

    toggleFav(id) {
      this._ensureSyncMeta();
      const now = Date.now();
      let added = false;
      if (this.mem.fav[id]) {
        delete this.mem.fav[id];
        this.mem.tombstones.fav[id] = now;
      } else {
        this.mem.fav[id] = now;
        if (this.mem.tombstones.fav[id] && this.mem.tombstones.fav[id] <= now) {
          delete this.mem.tombstones.fav[id];
        }
        added = true;
      }
      this.setMeta('fav', this.mem.fav);
      this.setMeta('tombstones', this.mem.tombstones);
      this._emitChange(added ? 'fav' : 'fav:del', 1);
      return added;
    },

    setPos(key, idx) {
      this._ensureSyncMeta();
      const now = Date.now();
      this.mem.pos[key] = idx;
      this.mem.posTs[key] = now;
      this.setMeta('pos', this.mem.pos);
      this.setMeta('posTs', this.mem.posTs);
      this._emitChange('pos', 1);
    },

    setPref(patch) {
      this.mem.prefs = Object.assign({}, this.mem.prefs, patch);
      this.setMeta('prefs', this.mem.prefs);
    },

    exportPayload() {
      this._ensureSyncMeta();
      return {
        app: 'ttsx-quiz',
        version: 3,
        exportedAt: new Date().toISOString(),
        questionCount: DATA.length,
        data: {
          attempts: this.mem.attempts,
          mastery: this.mem.mastery,
          notes: this.mem.notes,
          myans: this.mem.myans,
          aiCache: this.mem.aiCache,
          fav: this.mem.fav,
          pos: this.mem.pos,
          posTs: this.mem.posTs,
          treeOpen: this.mem.treeOpen,
          prefs: this.mem.prefs,
          lastKey: this.mem.lastKey,
          lastKeyTs: this.mem.lastKeyTs,
          tombstones: this.mem.tombstones,
        },
      };
    },

    /** 仅导出多端云同步学习数据（不包含本机偏好、目录折叠状态与 API Key） */
    exportSyncPayload(metaInfo) {
      this._ensureSyncMeta();
      const info = metaInfo || {};
      const now = Date.now();
      return {
        app: 'ttsx-quiz',
        version: 3,
        deviceId: info.deviceId || '',
        deviceName: info.deviceName || '',
        syncedAt: new Date(now).toISOString(),
        updatedAt: now,
        questionCount: typeof DATA !== 'undefined' ? DATA.length : 0,
        data: {
          attempts: this.mem.attempts,
          mastery: this.mem.mastery,
          notes: this.mem.notes,
          myans: this.mem.myans,
          aiCache: this.mem.aiCache,
          fav: this.mem.fav,
          pos: this.mem.pos,
          posTs: this.mem.posTs,
          lastKey: this.mem.lastKey,
          lastKeyTs: this.mem.lastKeyTs,
          tombstones: this.mem.tombstones,
        },
      };
    },

    /**
     * 兼容 v1 / v2 / v3 数据合并（支持本地导入与云端墓碑同步）
     * @param {Object} parsed
     * @param {Set<string>} validSet
     * @param {{isCloudSync?: boolean, forceOverwrite?: boolean}} [opts]
     */
    mergePayload(parsed, validSet, opts) {
      const options = opts || {};
      const isCloudSync = !!options.isCloudSync;
      const forceOverwrite = !!options.forceOverwrite;
      const root = (parsed && parsed.data) ? parsed.data : parsed;
      if (!root || typeof root !== 'object') throw new Error('不是有效的记录文件');

      const isV2 = !!(root.attempts || root.mastery || root.notes || root.myans || root.aiCache || root.fav || root.tombstones);
      const isV1 = !!root.rec;
      if (!isV2 && !isV1) throw new Error('文件里没有可识别的作答记录');

      this._ensureSyncMeta();
      const now = Date.now();
      const tomorrow4 = App.SRS ? App.SRS.nextReviewTimestamp(1) : (now + 86400000);
      let mergedAttempts = 0, mergedMastery = 0, mergedNotes = 0, mergedAns = 0;
      let mergedAi = 0, mergedFav = 0, deletedCount = 0, dropped = 0;
      let remoteApplied = false, localAhead = false;

      // 1. 归一化远端/导入对象
      const inAttempts = {};
      const inMastery = {};
      const inNotes = root.notes || {};
      const inMyans = {};
      const inAi = root.aiCache || {};
      const inFav = root.fav || {};
      const inPos = root.pos || {};
      const inPosTs = root.posTs || {};
      const inTombs = emptyTombstones();
      if (root.tombstones && typeof root.tombstones === 'object') {
        SYNC_META_STORES.forEach(function (s) {
          if (root.tombstones[s] && typeof root.tombstones[s] === 'object') {
            inTombs[s] = root.tombstones[s];
          }
        });
      }

      if (isV2) {
        Object.assign(inAttempts, root.attempts || {});
        Object.assign(inMastery, root.mastery || {});
        Object.keys(root.myans || {}).forEach(function (id) {
          const v = root.myans[id];
          inMyans[id] = Array.isArray(v) ? { id: id, answer: v, updatedAt: now } : v;
        });
      } else {
        Object.keys(root.rec || {}).forEach(function (id) {
          const r = root.rec[id];
          if (!r) return;
          const ts = r.ts || now;
          inAttempts[id] = { id: id, sel: r.sel || [], ok: r.ok === undefined ? null : r.ok, locked: !!r.locked, updatedAt: ts };
          if (r.ok === false) {
            inMastery[id] = {
              id: id, wrongCount: 1, correctStreak: 0, inWrongBook: true,
              srsStage: 0, nextReviewAt: tomorrow4, lastWrongAt: ts, updatedAt: ts,
            };
          }
        });
        Object.keys(root.myans || {}).forEach(function (id) {
          const a = root.myans[id];
          if (Array.isArray(a) && a.length) inMyans[id] = { id: id, answer: a, updatedAt: now };
        });
      }

      _suppressNotify = true;
      try {
        if (forceOverwrite) {
          ['attempts', 'mastery', 'notes', 'myans', 'aiCache'].forEach(function (s) {
            Store._clearStore(s);
          });
          this.mem.fav = {};
          this.mem.pos = {};
          this.mem.posTs = {};
          this.mem.lastKey = '';
          this.mem.lastKeyTs = 0;
          this.mem.tombstones = emptyTombstones();
          this.setMeta('fav', this.mem.fav);
          this.setMeta('pos', this.mem.pos);
          this.setMeta('posTs', this.mem.posTs);
          this.setMeta('lastKey', '');
          this.setMeta('lastKeyTs', 0);
          this.setMeta('tombstones', this.mem.tombstones);
          remoteApplied = true;
        }

        const nextTombs = emptyTombstones();
        SYNC_META_STORES.forEach(function (s) {
          nextTombs[s] = Object.assign({}, Store.mem.tombstones[s]);
        });
        let tombsDirty = false;

        function mergeSimpleStore(storeName, remMap, validateItem, onMergedCount) {
          const locMap = Store.mem[storeName] || {};
          const locTb = nextTombs[storeName] || {};
          const remTb = inTombs[storeName] || {};
          const ids = new Set(
            Object.keys(locMap)
              .concat(Object.keys(remMap || {}))
              .concat(Object.keys(locTb))
              .concat(Object.keys(remTb))
          );
          const putList = [];
          const delList = [];

          ids.forEach(function (id) {
            const loc = locMap[id];
            const remRaw = remMap ? remMap[id] : null;
            const rem = (remRaw && (!validateItem || validateItem(remRaw))) ? remRaw : null;
            const locDel = locTb[id] || 0;
            const remDel = remTb[id] || 0;

            if (validSet && !validSet.has(id)) {
              if (rem || remDel) dropped++;
              return;
            }

            const locTs = loc ? (loc.updatedAt || 0) : 0;
            const remTs = rem ? (rem.updatedAt || 0) : 0;
            const maxLive = Math.max(locTs, remTs);
            const maxDel = Math.max(locDel, remDel);

            if (maxDel > maxLive) {
              if (loc) {
                delList.push(id);
                deletedCount++;
                remoteApplied = true;
              }
              if (locTb[id] !== maxDel) {
                locTb[id] = maxDel;
                tombsDirty = true;
                remoteApplied = true;
              }
              if ((rem && maxDel > remTs) || locDel > remDel) {
                localAhead = true;
              }
              return;
            }

            if (locTb[id] && locTb[id] <= maxLive) {
              delete locTb[id];
              tombsDirty = true;
            }

            if (rem && (!loc || remTs > locTs)) {
              putList.push(Object.assign({}, rem, { id: id }));
              onMergedCount();
              remoteApplied = true;
            } else if (loc && (!rem || locTs > remTs || remDel > 0)) {
              localAhead = true;
            }
          });

          if (putList.length) Store.putBatch(storeName, putList);
          if (delList.length) Store.delBatch(storeName, delList);
        }

        // 2. 合并 attempts / notes / myans
        mergeSimpleStore('attempts', inAttempts, null, function () { mergedAttempts++; });
        mergeSimpleStore('notes', inNotes, null, function () { mergedNotes++; });
        mergeSimpleStore('myans', inMyans, function (x) { return x && x.answer && x.answer.length; }, function () { mergedAns++; });

        // 3. 合并 mastery（支持墓碑 + 保留较大累计错次）
        (function mergeMastery() {
          const locMap = Store.mem.mastery || {};
          const locTb = nextTombs.mastery || {};
          const remTb = inTombs.mastery || {};
          const ids = new Set(
            Object.keys(locMap)
              .concat(Object.keys(inMastery))
              .concat(Object.keys(locTb))
              .concat(Object.keys(remTb))
          );
          const putList = [];
          const delList = [];

          ids.forEach(function (id) {
            const loc = locMap[id];
            const rem = inMastery[id] || null;
            const locDel = locTb[id] || 0;
            const remDel = remTb[id] || 0;

            if (validSet && !validSet.has(id)) {
              if (rem || remDel) dropped++;
              return;
            }

            const locTs = loc ? (loc.updatedAt || 0) : 0;
            const remTs = rem ? (rem.updatedAt || 0) : 0;
            const maxLive = Math.max(locTs, remTs);
            const maxDel = Math.max(locDel, remDel);

            if (maxDel > maxLive) {
              if (loc) {
                delList.push(id);
                deletedCount++;
                remoteApplied = true;
              }
              if (locTb[id] !== maxDel) {
                locTb[id] = maxDel;
                tombsDirty = true;
                remoteApplied = true;
              }
              if ((rem && maxDel > remTs) || locDel > remDel) {
                localAhead = true;
              }
              return;
            }

            if (locTb[id] && locTb[id] <= maxLive) {
              delete locTb[id];
              tombsDirty = true;
            }

            if (rem && !loc) {
              putList.push(Object.assign({}, rem, { id: id }));
              mergedMastery++;
              remoteApplied = true;
            } else if (loc && !rem) {
              localAhead = true;
            } else if (loc && rem) {
              const maxWrong = Math.max(loc.wrongCount || 0, rem.wrongCount || 0);
              const newer = remTs >= locTs ? rem : loc;
              if (remTs > locTs || maxWrong > (loc.wrongCount || 0)) {
                putList.push(Object.assign({}, newer, { id: id, wrongCount: maxWrong }));
                mergedMastery++;
                remoteApplied = true;
              }
              if (locTs > remTs || maxWrong > (rem.wrongCount || 0) || remDel > 0) {
                localAhead = true;
              }
            }
          });

          if (putList.length) Store.putBatch('mastery', putList);
          if (delList.length) Store.delBatch('mastery', delList);
        })();

        // 4. 合并 aiCache（增量合并正文、深挖追问列表与狂背本星标，不丢任一端追问）
        (function mergeAi() {
          const locMap = Store.mem.aiCache || {};
          const aiBatch = [];
          const allIds = new Set(Object.keys(locMap).concat(Object.keys(inAi)));

          function mergeFollowups(curRec, incRec) {
            const curList = Array.isArray(curRec && curRec.followups) ? curRec.followups : [];
            const incList = Array.isArray(incRec && incRec.followups) ? incRec.followups : [];
            const curDel = (curRec && curRec.deletedFollowups && typeof curRec.deletedFollowups === 'object') ? curRec.deletedFollowups : {};
            const incDel = (incRec && incRec.deletedFollowups && typeof incRec.deletedFollowups === 'object') ? incRec.deletedFollowups : {};
            const curById = {}, incById = {};
            curList.forEach(function (f) { if (f && f.id) curById[f.id] = f; });
            incList.forEach(function (f) { if (f && f.id) incById[f.id] = f; });
            const fids = new Set(
              Object.keys(curById).concat(Object.keys(incById))
                .concat(Object.keys(curDel)).concat(Object.keys(incDel))
            );
            const nextList = [];
            const nextDel = {};
            let changedFromCur = false;
            let curAhead = false;

            fids.forEach(function (fid) {
              const cf = curById[fid] || null;
              const inf = incById[fid] || null;
              const cTs = cf ? (cf.updatedAt || 0) : 0;
              const iTs = inf ? (inf.updatedAt || 0) : 0;
              const cDel = curDel[fid] || 0;
              const iDel = incDel[fid] || 0;
              const maxLive = Math.max(cTs, iTs);
              const maxDel = Math.max(cDel, iDel);

              if (maxDel > maxLive) {
                nextDel[fid] = maxDel;
                if (cf || cDel !== maxDel) changedFromCur = true;
                if (inf || cDel > iDel) curAhead = true;
                return;
              }
              if (cDel > 0 && cDel <= maxLive) changedFromCur = true;
              if (inf && (!cf || iTs > cTs)) {
                nextList.push(Object.assign({}, inf));
                changedFromCur = true;
              } else if (cf) {
                nextList.push(Object.assign({}, cf));
                if (!inf || cTs > iTs || iDel > 0) curAhead = true;
              }
            });

            nextList.sort(function (a, b) { return (a.updatedAt || 0) - (b.updatedAt || 0); });
            return { list: nextList, del: nextDel, changedFromCur: changedFromCur, curAhead: curAhead };
          }

          allIds.forEach(function (id) {
            if (validSet && !validSet.has(id)) return;
            const inc = inAi[id];
            const cur = locMap[id];
            if (inc && inc.text && !cur) {
              aiBatch.push(Object.assign({}, inc, { id: id }));
              mergedAi++;
              remoteApplied = true;
              return;
            }
            if (cur && cur.text && (!inc || !inc.text)) {
              localAhead = true;
              return;
            }
            if (!cur || !inc || !inc.text) return;

            const curTextTs = cur.textUpdatedAt || cur.updatedAt || 0;
            const incTextTs = inc.textUpdatedAt || inc.updatedAt || 0;
            const useIncText = incTextTs > curTextTs;
            const textCurAhead = curTextTs > incTextTs;

            const curStarTs = cur.starredAt || 0;
            const incStarTs = inc.starredAt || 0;
            const useIncStar = incStarTs > curStarTs;
            const starCurAhead = curStarTs > incStarTs;

            const curKbTs = cur.kbUpdatedAt || 0;
            const incKbTs = inc.kbUpdatedAt || 0;
            const useIncKb = incKbTs > curKbTs;
            const kbCurAhead = curKbTs > incKbTs;

            const fu = mergeFollowups(cur, inc);

            if (useIncText || useIncStar || useIncKb || fu.changedFromCur) {
              const merged = {
                id: id,
                text: useIncText ? inc.text : cur.text,
                textUpdatedAt: Math.max(curTextTs, incTextTs),
                updatedAt: Math.max(cur.updatedAt || 0, inc.updatedAt || 0, curTextTs, incTextTs, curStarTs, incStarTs, curKbTs, incKbTs),
              };
              const src = useIncText ? inc : cur;
              if (src.reasoning) merged.reasoning = src.reasoning;
              if (src.model) merged.model = src.model;
              if (fu.list.length) merged.followups = fu.list;
              if (Object.keys(fu.del).length) merged.deletedFollowups = fu.del;
              const finalStar = useIncStar ? !!inc.starred : !!cur.starred;
              const finalStarTs = Math.max(curStarTs, incStarTs);
              if (finalStar || finalStarTs) {
                merged.starred = finalStar;
                merged.starredAt = finalStarTs;
              }
              const finalInKB = useIncKb ? (inc.inKB !== false) : (cur.inKB !== false);
              const finalKbTs = Math.max(curKbTs, incKbTs);
              if (!finalInKB || finalKbTs) {
                merged.inKB = finalInKB;
                merged.kbUpdatedAt = finalKbTs;
              }
              aiBatch.push(merged);
              mergedAi++;
              remoteApplied = true;
            }
            if (textCurAhead || starCurAhead || kbCurAhead || fu.curAhead) {
              localAhead = true;
            }
          });
          if (aiBatch.length) Store.putBatch('aiCache', aiBatch);
        })();

        // 5. 合并收藏夹（含取消收藏墓碑）
        (function mergeFav() {
          const locFav = Store.mem.fav || {};
          const locTb = nextTombs.fav || {};
          const remTb = inTombs.fav || {};
          const nextFav = Object.assign({}, locFav);
          let favChanged = false;
          const allIds = new Set(
            Object.keys(locFav)
              .concat(Object.keys(inFav))
              .concat(Object.keys(locTb))
              .concat(Object.keys(remTb))
          );

          allIds.forEach(function (id) {
            if (validSet && !validSet.has(id)) return;
            const locVal = locFav[id];
            const remVal = inFav[id];
            const locTs = locVal ? (typeof locVal === 'number' ? locVal : 1) : 0;
            const remTs = remVal ? (typeof remVal === 'number' ? remVal : 1) : 0;
            const locDel = locTb[id] || 0;
            const remDel = remTb[id] || 0;
            const maxLive = Math.max(locTs, remTs);
            const maxDel = Math.max(locDel, remDel);

            if (maxDel > maxLive) {
              if (nextFav[id]) {
                delete nextFav[id];
                favChanged = true;
                deletedCount++;
                remoteApplied = true;
              }
              if (locTb[id] !== maxDel) {
                locTb[id] = maxDel;
                tombsDirty = true;
                remoteApplied = true;
              }
              if ((remVal && maxDel > remTs) || locDel > remDel) {
                localAhead = true;
              }
              return;
            }

            if (locTb[id] && locTb[id] <= maxLive) {
              delete locTb[id];
              tombsDirty = true;
            }

            if (remVal && (!locVal || remTs > locTs)) {
              nextFav[id] = typeof remVal === 'number' ? remVal : now;
              favChanged = true;
              mergedFav++;
              remoteApplied = true;
            } else if (locVal && (!remVal || locTs > remTs || remDel > 0)) {
              localAhead = true;
            }
          });

          if (favChanged) Store.setMeta('fav', nextFav);
        })();

        // 6. 合并刷题位置 pos & lastKey
        (function mergePosAndLastKey() {
          const locPos = Store.mem.pos || {};
          const locPosTs = Store.mem.posTs || {};
          const nextPos = Object.assign({}, locPos);
          const nextPosTs = Object.assign({}, locPosTs);
          let posChanged = false;

          const allKeys = new Set(Object.keys(locPos).concat(Object.keys(inPos)));
          allKeys.forEach(function (k) {
            const hasLoc = k in locPos;
            const hasRem = k in inPos;
            const lTs = locPosTs[k] || 0;
            const rTs = inPosTs[k] || 0;
            if (hasRem && (rTs > lTs || (!hasLoc && rTs === 0 && lTs === 0))) {
              if (!hasLoc || nextPos[k] !== inPos[k]) {
                nextPos[k] = inPos[k];
                posChanged = true;
                remoteApplied = true;
              }
              if (rTs > 0 && nextPosTs[k] !== rTs) {
                nextPosTs[k] = rTs;
                posChanged = true;
              } else if (!nextPosTs[k]) {
                nextPosTs[k] = now;
                posChanged = true;
              }
            } else if (hasLoc && (!hasRem || lTs > rTs)) {
              localAhead = true;
            }
          });

          if (posChanged) {
            Store.setMeta('pos', nextPos);
            Store.setMeta('posTs', nextPosTs);
          }

          const lLast = Store.mem.lastKey || '';
          const lLastTs = Store.mem.lastKeyTs || 0;
          const rLast = root.lastKey || '';
          const rLastTs = root.lastKeyTs || 0;

          if (rLast && (rLastTs > lLastTs || (!lLast && rLastTs === 0))) {
            if (rLast !== lLast) remoteApplied = true;
            Store.mem.lastKey = rLast;
            Store.mem.lastKeyTs = rLastTs || now;
            Store.setMeta('lastKey', rLast);
            Store.setMeta('lastKeyTs', Store.mem.lastKeyTs);
          } else if (lLast && (!rLast || lLastTs > rLastTs)) {
            localAhead = true;
          }
        })();

        // 7. 若为强覆盖快照（恢复时云端可能存在旧墓碑），写入远端墓碑
        if (forceOverwrite) {
          SYNC_META_STORES.forEach(function (s) {
            Object.keys(inTombs[s] || {}).forEach(function (id) {
              if (!validSet || validSet.has(id)) {
                nextTombs[s][id] = inTombs[s][id];
              }
            });
          });
          tombsDirty = true;
        }

        if (tombsDirty) {
          this.setMeta('tombstones', nextTombs);
        }

        // 8. 仅本地手工导入时合并目录折叠状态（云同步保持每端独立）
        if (!isCloudSync && root.treeOpen) {
          this.setMeta('treeOpen', Object.assign({}, this.mem.treeOpen, root.treeOpen));
        }
      } finally {
        _suppressNotify = false;
      }

      return {
        mergedAttempts,
        mergedMastery,
        mergedNotes,
        mergedAns,
        mergedAi,
        mergedFav,
        deletedCount,
        dropped,
        remoteApplied,
        localAhead,
      };
    },

    /** 兼容 v1 / v2 / v3 备份导入，按 updatedAt 智能合并，防止旧备份覆盖新进度 */
    importPayload(parsed, validSet) {
      return this.mergePayload(parsed, validSet, { isCloudSync: false, forceOverwrite: false });
    },
  };

  window.addEventListener('pagehide', function () { Store._flushFallbackNow(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') Store._flushFallbackNow();
  });

  App.Store = Store;
})(window.TTSX = window.TTSX || {});
