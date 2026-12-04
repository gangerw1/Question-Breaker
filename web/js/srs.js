(function (App) {
  'use strict';

  const EBBINGHAUS_DAYS = [1, 2, 4, 7, 15];
  const DAY_MS = 86400000;

  let _undoSnapshot = null;
  let _undoTimer = null;

  /** 对齐到目标日期凌晨 04:00，避免半夜到期打乱复习节奏 */
  function nextReviewTimestamp(days) {
    const d = new Date(Date.now() + days * DAY_MS);
    d.setHours(4, 0, 0, 0);
    return d.getTime();
  }

  /** 计算以每日 04:00 为界的逾期天数（0 = 今日到期，>=1 = 逾期 N 天，-1 = 尚未到期） */
  function getOverdueDays(nextReviewAt, now) {
    const t = now || Date.now();
    if (!nextReviewAt || nextReviewAt > t) return -1;
    const todayMark = new Date(t);
    todayMark.setHours(4, 0, 0, 0);
    if (t < todayMark.getTime()) todayMark.setTime(todayMark.getTime() - DAY_MS);
    const diff = todayMark.getTime() - nextReviewAt;
    if (diff <= 0) return 0;
    return Math.ceil(diff / DAY_MS);
  }

  /** 格式化最近答错时间 */
  function formatLastWrong(ts, now) {
    if (!ts) return '';
    const t = now || Date.now();
    const today = new Date(t); today.setHours(0, 0, 0, 0);
    const target = new Date(ts); target.setHours(0, 0, 0, 0);
    const diffDays = Math.round((today.getTime() - target.getTime()) / DAY_MS);
    if (diffDays <= 0) return '今天错';
    if (diffDays === 1) return '昨天错';
    if (diffDays <= 7) return diffDays + '天前错';
    return (target.getMonth() + 1) + '月' + target.getDate() + '日错';
  }

  function getRecordPrefs() {
    const p = (App.Store && App.Store.mem && App.Store.mem.prefs) || {};
    return {
      ebbinghaus: p.recordEbbinghaus !== false,
      wrongBook: p.recordWrongBook !== false,
    };
  }

  const SRS = {
    DAYS: EBBINGHAUS_DAYS,
    nextReviewTimestamp: nextReviewTimestamp,
    getOverdueDays: getOverdueDays,
    formatLastWrong: formatLastWrong,

    /** 根据一次判分结果更新长期掌握档案（绝不因重做而丢历史错次，受独立录入开关控制） */
    recordResult: function (qId, isCorrect) {
      const Store = App.Store;
      const gradNeed = (Store.mem.prefs && Store.mem.prefs.graduateStreak) || 2;
      const prev = Store.mem.mastery[qId];
      const now = Date.now();

      // 从未错过的题本次答对，无需额外写 mastery 表，保持轻量
      if (isCorrect) {
        if (!prev) {
          return { mastery: null, graduatedNow: false, nextDays: 0, gradNeed: gradNeed };
        }
        if (!prev.inWrongBook && !(prev.nextReviewAt > 0)) {
          return { mastery: prev, graduatedNow: false, nextDays: 0, gradNeed: gradNeed };
        }

        const m = Object.assign({}, prev);
        let graduatedNow = false;
        let nextDays = 0;

        m.correctStreak = (m.correctStreak || 0) + 1;
        if (prev.inWrongBook && m.correctStreak >= gradNeed) {
          m.inWrongBook = false;
          m.wrongRemoved = false;
          graduatedNow = true;
        }
        if (prev.nextReviewAt > 0) {
          const nextStage = Math.min((m.srsStage || 0) + 1, EBBINGHAUS_DAYS.length - 1);
          m.srsStage = nextStage;
          nextDays = EBBINGHAUS_DAYS[nextStage];
          // 已到最后一阶且连续答对 >= gradNeed + 2 时完全毕业，不再排期
          if (!m.inWrongBook && nextStage >= EBBINGHAUS_DAYS.length - 1 && m.correctStreak >= gradNeed + 2) {
            m.nextReviewAt = 0;
            nextDays = 0;
          } else {
            m.nextReviewAt = nextReviewTimestamp(nextDays);
          }
        }

        m.updatedAt = now;
        Store.put('mastery', m);
        return { mastery: m, graduatedNow: graduatedNow, nextDays: nextDays, gradNeed: gradNeed };
      }

      const rp = getRecordPrefs();
      if (!rp.wrongBook && !rp.ebbinghaus) {
        return {
          mastery: prev || null,
          graduatedNow: false,
          nextDays: 0,
          gradNeed: gradNeed,
          recordedWrong: false,
          recordedEbb: false,
        };
      }

      const m = prev ? Object.assign({}, prev) : {
        id: qId,
        wrongCount: 0,
        correctStreak: 0,
        inWrongBook: false,
        wrongRemoved: false,
        srsStage: 0,
        nextReviewAt: 0,
        lastWrongAt: 0,
        updatedAt: now,
      };

      let nextDays = 0;
      if (rp.wrongBook) {
        m.wrongCount = (m.wrongCount || 0) + 1;
        m.correctStreak = 0;
        m.inWrongBook = true;
        m.wrongRemoved = false;
        m.lastWrongAt = now;
      }
      if (rp.ebbinghaus) {
        m.srsStage = 0;
        nextDays = EBBINGHAUS_DAYS[0];
        m.nextReviewAt = nextReviewTimestamp(nextDays);
        if (!rp.wrongBook) m.correctStreak = 0;
        if (!m.lastWrongAt) m.lastWrongAt = now;
      }

      m.updatedAt = now;
      Store.put('mastery', m);
      return {
        mastery: m,
        graduatedNow: false,
        nextDays: nextDays,
        gradNeed: gradNeed,
        recordedWrong: rp.wrongBook,
        recordedEbb: rp.ebbinghaus,
      };
    },

    /** 手动斩题（移出错题本并清掉待复习排期）或重新加入错题本 */
    setWrongBook: function (qId, inWrong) {
      const Store = App.Store;
      const prev = Store.mem.mastery[qId];
      const now = Date.now();
      const m = prev ? Object.assign({}, prev) : {
        id: qId,
        wrongCount: inWrong ? 1 : 0,
        correctStreak: 0,
        inWrongBook: inWrong,
        wrongRemoved: false,
        srsStage: 0,
        nextReviewAt: 0,
        lastWrongAt: inWrong ? now : 0,
        updatedAt: now,
      };
      m.inWrongBook = !!inWrong;
      m.wrongRemoved = false;
      if (inWrong) {
        if (!m.wrongCount) m.wrongCount = 1;
        m.correctStreak = 0;
        if (getRecordPrefs().ebbinghaus) {
          m.srsStage = 0;
          m.nextReviewAt = nextReviewTimestamp(EBBINGHAUS_DAYS[0]);
        }
      } else {
        m.nextReviewAt = 0; // 彻底斩题不再反复推送
      }
      m.updatedAt = now;
      Store.put('mastery', m);
      return m;
    },

    /** 从艾宾浩斯模块删除复习计划（保留错题本与原题作答记录） */
    removeFromEbbinghaus: function (qId) {
      const Store = App.Store;
      const prev = Store.mem.mastery[qId];
      if (!prev || !(prev.nextReviewAt > 0)) return false;
      const now = Date.now();
      if (!prev.inWrongBook && !(prev.wrongCount > 0)) {
        Store.del('mastery', qId);
      } else {
        Store.put('mastery', Object.assign({}, prev, {
          nextReviewAt: 0,
          srsStage: 0,
          updatedAt: now,
        }));
      }
      return true;
    },

    /** 批量从艾宾浩斯模块删除复习计划 */
    removeBatchFromEbbinghaus: function (qIds) {
      const Store = App.Store;
      const list = Array.isArray(qIds) ? qIds : [];
      const now = Date.now();
      const putList = [];
      const delList = [];
      list.forEach(function (id) {
        const prev = Store.mem.mastery[id];
        if (!prev || !(prev.nextReviewAt > 0)) return;
        if (!prev.inWrongBook && !(prev.wrongCount > 0)) {
          delList.push(id);
        } else {
          putList.push(Object.assign({}, prev, {
            nextReviewAt: 0,
            srsStage: 0,
            updatedAt: now,
          }));
        }
      });
      if (putList.length) Store.putBatch('mastery', putList);
      if (delList.length) Store.delBatch('mastery', delList);
      return putList.length + delList.length;
    },

    /** 从错题本删除记录（不影响错题本身的作答记录、错次历史、艾宾浩斯计划与笔记） */
    removeFromWrongBook: function (qId) {
      const Store = App.Store;
      const prev = Store.mem.mastery[qId];
      if (!prev || !prev.inWrongBook) return false;
      Store.put('mastery', Object.assign({}, prev, {
        inWrongBook: false,
        wrongRemoved: true,
        updatedAt: Date.now(),
      }));
      return true;
    },

    /** 批量从错题本删除记录（不影响错题本身的作答记录） */
    removeBatchFromWrongBook: function (qIds) {
      const Store = App.Store;
      const list = Array.isArray(qIds) ? qIds : [];
      const now = Date.now();
      const putList = [];
      list.forEach(function (id) {
        const prev = Store.mem.mastery[id];
        if (!prev || !prev.inWrongBook) return;
        putList.push(Object.assign({}, prev, {
          inWrongBook: false,
          wrongRemoved: true,
          updatedAt: now,
        }));
      });
      if (putList.length) Store.putBatch('mastery', putList);
      return putList.length;
    },

    /** 返回今日到期的复习队列（智能优先：逾期更久 → 未斩优先 → 记忆阶段低 → 错次多 → 原题序） */
    getDueIds: function () {
      const now = Date.now();
      const list = [];
      const mastery = App.Store.mem.mastery;
      Object.keys(mastery).forEach(function (id) {
        const m = mastery[id];
        if (!m || !App.Pool.byId[id]) return;
        if (m.nextReviewAt && m.nextReviewAt <= now) {
          list.push(m);
        }
      });
      const orderMap = App.Pool.orderMap || {};
      list.sort(function (a, b) {
        const oa = getOverdueDays(a.nextReviewAt, now);
        const ob = getOverdueDays(b.nextReviewAt, now);
        if (ob !== oa) return ob - oa;
        const wa = a.inWrongBook ? 1 : 0;
        const wb = b.inWrongBook ? 1 : 0;
        if (wb !== wa) return wb - wa;
        const sa = a.srsStage || 0;
        const sb = b.srsStage || 0;
        if (sa !== sb) return sa - sb;
        if ((b.wrongCount || 0) !== (a.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
        return (orderMap[a.id] || 0) - (orderMap[b.id] || 0);
      });
      return list.map(function (m) { return m.id; });
    },

    /** 统计今日待复习构成（总数 / 已逾期 / 未斩错题 / 已斩巩固） */
    getDueStats: function (now) {
      const t = now || Date.now();
      const mastery = App.Store.mem.mastery;
      let total = 0, overdue = 0, inWrong = 0, consolidate = 0;
      Object.keys(mastery).forEach(function (id) {
        const m = mastery[id];
        if (!m || !App.Pool.byId[id]) return;
        if (m.nextReviewAt && m.nextReviewAt <= t) {
          total++;
          if (getOverdueDays(m.nextReviewAt, t) > 0) overdue++;
          if (m.inWrongBook) inWrong++;
          else if (m.wrongCount > 0 && !m.wrongRemoved) consolidate++;
        }
      });
      return { total: total, overdue: overdue, inWrong: inWrong, consolidate: consolidate };
    },

    /** 下一次最近的到期时间戳（用于今日已清空时展示预告） */
    getNextUpcoming: function () {
      const now = Date.now();
      let minTs = 0;
      let soonCount = 0;
      const mastery = App.Store.mem.mastery;
      Object.keys(mastery).forEach(function (id) {
        const m = mastery[id];
        if (!m || !App.Pool.byId[id] || !m.nextReviewAt || m.nextReviewAt <= now) return;
        if (!minTs || m.nextReviewAt < minTs) minTs = m.nextReviewAt;
      });
      if (minTs) {
        const dayEnd = minTs + DAY_MS;
        Object.keys(mastery).forEach(function (id) {
          const m = mastery[id];
          if (m && m.nextReviewAt >= minTs && m.nextReviewAt < dayEnd) soonCount++;
        });
      }
      return { ts: minTs, count: soonCount };
    },

    /* ---------- 无痕撤回误点 ---------- */
    captureUndo: function (qId, extra) {
      const Store = App.Store;
      _undoSnapshot = {
        id: qId,
        kind: (extra && extra.kind) || 'answer',
        idx: (extra && extra.idx != null) ? extra.idx : -1,
        attempt: Store.mem.attempts[qId] ? Object.assign({}, Store.mem.attempts[qId]) : null,
        mastery: Store.mem.mastery[qId] ? Object.assign({}, Store.mem.mastery[qId]) : null,
      };
    },

    showUndoBar: function (msg) {
      const bar = document.getElementById('undoBar');
      const mEl = document.getElementById('undoMsg');
      if (!bar || !_undoSnapshot) return;
      if (mEl) mEl.textContent = msg || '已提交答案';
      bar.classList.add('show');
      clearTimeout(_undoTimer);
      _undoTimer = setTimeout(function () {
        SRS.clearUndoBar();
      }, 3600);
    },

    clearUndoBar: function () {
      clearTimeout(_undoTimer);
      const bar = document.getElementById('undoBar');
      if (bar) bar.classList.remove('show');
    },

    rollbackUndoDetail: function () {
      if (!_undoSnapshot) return null;
      const snap = _undoSnapshot;
      _undoSnapshot = null;
      this.clearUndoBar();
      const Store = App.Store;
      const now = Date.now();
      if (snap.kind !== 'delDue' && snap.kind !== 'delWrong') {
        if (snap.attempt) Store.put('attempts', Object.assign({}, snap.attempt, { updatedAt: now }));
        else Store.del('attempts', snap.id);
      }
      if (snap.mastery) Store.put('mastery', Object.assign({}, snap.mastery, { updatedAt: now }));
      else Store.del('mastery', snap.id);
      return { id: snap.id, kind: snap.kind, idx: snap.idx };
    },

    rollbackUndo: function () {
      const res = this.rollbackUndoDetail();
      return res ? res.id : null;
    },

    hasUndoFor: function (qId) {
      return !!(_undoSnapshot && _undoSnapshot.id === qId);
    }
  };

  App.SRS = SRS;
})(window.TTSX = window.TTSX || {});
