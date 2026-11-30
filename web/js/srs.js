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

  const SRS = {
    DAYS: EBBINGHAUS_DAYS,
    nextReviewTimestamp: nextReviewTimestamp,

    /** 根据一次判分结果更新长期掌握档案（绝不因重做而丢历史错次） */
    recordResult: function (qId, isCorrect) {
      const Store = App.Store;
      const gradNeed = (Store.mem.prefs && Store.mem.prefs.graduateStreak) || 2;
      const prev = Store.mem.mastery[qId];
      const now = Date.now();

      // 从未错过的题本次答对，无需额外写 mastery 表，保持轻量
      if (isCorrect && !prev) {
        return { mastery: null, graduatedNow: false, nextDays: 0, gradNeed: gradNeed };
      }

      const m = prev ? Object.assign({}, prev) : {
        id: qId,
        wrongCount: 0,
        correctStreak: 0,
        inWrongBook: false,
        srsStage: 0,
        nextReviewAt: 0,
        lastWrongAt: 0,
        updatedAt: now,
      };

      let graduatedNow = false;
      let nextDays = 0;

      if (!isCorrect) {
        m.wrongCount += 1;
        m.correctStreak = 0;
        m.inWrongBook = true;
        m.srsStage = 0;
        m.lastWrongAt = now;
        nextDays = EBBINGHAUS_DAYS[0];
        m.nextReviewAt = nextReviewTimestamp(nextDays);
      } else {
        const wasWrong = !!m.inWrongBook;
        m.correctStreak += 1;
        const nextStage = Math.min((m.srsStage || 0) + 1, EBBINGHAUS_DAYS.length - 1);
        m.srsStage = nextStage;
        nextDays = EBBINGHAUS_DAYS[nextStage];
        if (wasWrong && m.correctStreak >= gradNeed) {
          m.inWrongBook = false;
          graduatedNow = true;
        }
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
        srsStage: 0,
        nextReviewAt: 0,
        lastWrongAt: inWrong ? now : 0,
        updatedAt: now,
      };
      m.inWrongBook = !!inWrong;
      if (inWrong) {
        if (!m.wrongCount) m.wrongCount = 1;
        m.correctStreak = 0;
        m.srsStage = 0;
        m.nextReviewAt = nextReviewTimestamp(EBBINGHAUS_DAYS[0]);
      } else {
        m.nextReviewAt = 0; // 彻底斩题不再反复推送
      }
      m.updatedAt = now;
      Store.put('mastery', m);
      return m;
    },

    /** 返回今日到期的复习队列（按到期越久 + 累计错次越多优先） */
    getDueIds: function () {
      const now = Date.now();
      const list = [];
      const mastery = App.Store.mem.mastery;
      Object.keys(mastery).forEach(function (id) {
        const m = mastery[id];
        if (!m || !App.Pool.byId[id]) return;
        if (m.nextReviewAt && m.nextReviewAt <= now && (m.inWrongBook || m.wrongCount > 0)) {
          list.push(m);
        }
      });
      list.sort(function (a, b) {
        if (a.nextReviewAt !== b.nextReviewAt) return a.nextReviewAt - b.nextReviewAt;
        return (b.wrongCount || 0) - (a.wrongCount || 0);
      });
      return list.map(function (m) { return m.id; });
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
    captureUndo: function (qId) {
      const Store = App.Store;
      _undoSnapshot = {
        id: qId,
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

    rollbackUndo: function () {
      if (!_undoSnapshot) return null;
      const snap = _undoSnapshot;
      _undoSnapshot = null;
      this.clearUndoBar();
      const Store = App.Store;
      const now = Date.now();
      if (snap.attempt) Store.put('attempts', Object.assign({}, snap.attempt, { updatedAt: now }));
      else Store.del('attempts', snap.id);
      if (snap.mastery) Store.put('mastery', Object.assign({}, snap.mastery, { updatedAt: now }));
      else Store.del('mastery', snap.id);
      return snap.id;
    },

    hasUndoFor: function (qId) {
      return !!(_undoSnapshot && _undoSnapshot.id === qId);
    }
  };

  App.SRS = SRS;
})(window.TTSX = window.TTSX || {});
