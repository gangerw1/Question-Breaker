(function (App) {
  'use strict';

  const S = {
    pool: [],
    idx: 0,
    filterKey: 'all',
    keyword: '',
    cur: null,
    sel: [],
    locked: false,
    mode: 'normal', // normal | due | wrong | graduated | fav | search
    recite: false,  // 背题模式（直接显示答案与解析）
  };

  const Pool = {
    state: S,
    byId: {},
    byPaper: {},
    byCatSubj: {},
    paperMeta: {},
    paperKeys: [], // 严格按 TREE 顺序排列的 ['paper:...']
    caseGroupMap: {}, // q.id -> { pos, total }

    initIndex: function () {
      this.byId = {};
      this.byPaper = {};
      this.byCatSubj = {};
      this.paperMeta = {};
      this.paperKeys = [];
      this.caseGroupMap = {};

      const caseBuckets = {};
      DATA.forEach(function (q) {
        Pool.byId[q.id] = q;
        (Pool.byPaper[q.paper] = Pool.byPaper[q.paper] || []).push(q);
        if (q.case) {
          const ck = q.paper + '||' + q.case;
          (caseBuckets[ck] = caseBuckets[ck] || []).push(q.id);
        }
      });
      Object.keys(caseBuckets).forEach(function (ck) {
        const ids = caseBuckets[ck];
        if (ids.length > 1) {
          for (let i = 0; i < ids.length; i++) {
            Pool.caseGroupMap[ids[i]] = { pos: i + 1, total: ids.length };
          }
        }
      });

      Object.keys(TREE).forEach(function (cat) {
        const papers = TREE[cat];
        Object.keys(papers).forEach(function (name) {
          const info = papers[name];
          Pool.paperMeta[name] = Object.assign({ cat: cat }, info);
          Pool.paperKeys.push('paper:' + name);
          const csKey = cat + '|' + info.subject;
          const bucket = Pool.byCatSubj[csKey] = Pool.byCatSubj[csKey] || [];
          const qs = Pool.byPaper[name] || [];
          for (let i = 0; i < qs.length; i++) bucket.push(qs[i]);
        });
      });
    },

    caseGroupInfo: function (q) {
      return (q && this.caseGroupMap[q.id]) || null;
    },

    keyLabel: function (k) {
      if (!k || k === 'all') return '全部题目';
      if (k.startsWith('paper:')) {
        return k.slice(6).replace(/^课后巩固\s*/, '').replace(/\s*课后巩固$/, '').trim();
      }
      if (k.startsWith('cs:')) return k.slice(3).split('|')[1];
      if (k.startsWith('subj:')) return k.slice(5);
      if (k.startsWith('cat:')) return k.slice(4);
      return '全部题目';
    },

    countForKey: function (k) {
      if (!k || k === 'all') return DATA.length;
      if (k.startsWith('paper:')) return (this.byPaper[k.slice(6)] || []).length;
      if (k.startsWith('cs:')) return (this.byCatSubj[k.slice(3)] || []).length;
      if (k.startsWith('subj:')) {
        const s = k.slice(5);
        return DATA.filter(function (q) { return q.subject === s; }).length;
      }
      if (k.startsWith('cat:')) {
        const c = k.slice(4);
        return DATA.filter(function (q) { return q.cat === c; }).length;
      }
      return DATA.length;
    },

    build: function (resetIdx) {
      const Store = App.Store;
      let p = [];

      if (S.mode === 'due') {
        const ids = App.SRS.getDueIds();
        p = ids.map(function (id) { return Pool.byId[id]; }).filter(Boolean);
      } else if (S.mode === 'wrong') {
        const rows = [];
        Object.keys(Store.mem.mastery).forEach(function (id) {
          const m = Store.mem.mastery[id];
          if (m && m.inWrongBook && Pool.byId[id]) rows.push(m);
        });
        rows.sort(function (a, b) {
          if ((b.wrongCount || 0) !== (a.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
          return (b.lastWrongAt || 0) - (a.lastWrongAt || 0);
        });
        p = rows.map(function (m) { return Pool.byId[m.id]; });
      } else if (S.mode === 'graduated') {
        const rows = [];
        Object.keys(Store.mem.mastery).forEach(function (id) {
          const m = Store.mem.mastery[id];
          if (m && !m.inWrongBook && m.wrongCount > 0 && Pool.byId[id]) rows.push(m);
        });
        rows.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
        p = rows.map(function (m) { return Pool.byId[m.id]; });
      } else if (S.mode === 'fav') {
        p = Object.keys(Store.mem.fav)
          .sort(function (a, b) { return (Store.mem.fav[b] || 0) - (Store.mem.fav[a] || 0); })
          .map(function (id) { return Pool.byId[id]; })
          .filter(Boolean);
      } else if (S.mode === 'search') {
        const kw = S.keyword.trim().toLowerCase();
        p = kw ? DATA.filter(function (q) {
          if (q.stem.toLowerCase().includes(kw)) return true;
          if (q.options.some(function (o) { return o.text.toLowerCase().includes(kw); })) return true;
          if ((q.source || '').toLowerCase().includes(kw)) return true;
          const note = Store.mem.notes[q.id];
          if (note && note.text && note.text.toLowerCase().includes(kw)) return true;
          return false;
        }) : [];
      } else if (S.filterKey.startsWith('paper:')) {
        p = (this.byPaper[S.filterKey.slice(6)] || []).slice();
      } else if (S.filterKey.startsWith('cs:')) {
        p = (this.byCatSubj[S.filterKey.slice(3)] || []).slice();
      } else if (S.filterKey.startsWith('subj:')) {
        const s = S.filterKey.slice(5);
        p = DATA.filter(function (q) { return q.subject === s; });
      } else if (S.filterKey.startsWith('cat:')) {
        const c = S.filterKey.slice(4);
        p = DATA.filter(function (q) { return q.cat === c; });
      } else {
        p = DATA.slice();
      }

      S.pool = p;
      if (resetIdx) {
        S.idx = 0;
      } else {
        const saved = Store.mem.pos[S.filterKey + '|' + S.mode] || 0;
        S.idx = Math.min(saved, Math.max(0, p.length - 1));
      }
      return p;
    },

    /** 按 TREE 固定顺序 O(1) 计算下一章 / 上一章 */
    nextPaperKey: function () {
      if (S.mode !== 'normal' || !S.pool.length) return null;
      if (S.filterKey.startsWith('paper:')) {
        const idx = this.paperKeys.indexOf(S.filterKey);
        return (idx >= 0 && idx + 1 < this.paperKeys.length) ? this.paperKeys[idx + 1] : null;
      }
      return null;
    },

    prevPaperKey: function () {
      if (S.mode !== 'normal' || !S.pool.length) return null;
      if (S.filterKey.startsWith('paper:')) {
        const idx = this.paperKeys.indexOf(S.filterKey);
        return idx > 0 ? this.paperKeys[idx - 1] : null;
      }
      return null;
    },

    /** 全局统计（快速计算） */
    globalStats: function () {
      const mem = App.Store.mem;
      let done = 0, judged = 0, ok = 0, wrongNow = 0, gradCount = 0;
      Object.keys(mem.attempts).forEach(function (id) {
        if (!Pool.byId[id]) return;
        const r = mem.attempts[id];
        if (r && r.locked) {
          done++;
          if (r.ok === true) { judged++; ok++; }
          else if (r.ok === false) { judged++; }
        }
      });
      Object.keys(mem.mastery).forEach(function (id) {
        const m = mem.mastery[id];
        if (!m || !Pool.byId[id]) return;
        if (m.inWrongBook) wrongNow++;
        else if (m.wrongCount > 0) gradCount++;
      });
      return {
        total: DATA.length,
        done: done,
        judged: judged,
        ok: ok,
        pct: judged ? Math.round(ok / judged * 100) : 0,
        wrongNow: wrongNow,
        gradCount: gradCount,
        favCount: Object.keys(mem.fav).filter(function (id) { return !!Pool.byId[id]; }).length,
      };
    },

    /** 薄弱章节排行（按错题密度与累计错次综合排序，仅统计有作答记录的试卷） */
    weakChapters: function (limit) {
      const mem = App.Store.mem;
      const rows = [];
      this.paperKeys.forEach(function (pk) {
        const paper = pk.slice(6);
        const qs = Pool.byPaper[paper] || [];
        let judged = 0, ok = 0, wrongHits = 0, inWrong = 0;
        for (let i = 0; i < qs.length; i++) {
          const q = qs[i];
          const a = mem.attempts[q.id];
          if (a && a.locked && a.ok !== null && a.ok !== undefined) {
            judged++;
            if (a.ok) ok++;
          }
          const m = mem.mastery[q.id];
          if (m && m.wrongCount > 0) {
            wrongHits += m.wrongCount;
            if (m.inWrongBook) inWrong++;
          }
        }
        if (wrongHits > 0 || (judged >= 3 && ok < judged)) {
          const errRate = judged ? Math.round((judged - ok) / judged * 100) : 100;
          const score = errRate * 0.65 + Math.min(wrongHits * 8, 40) + inWrong * 4;
          rows.push({
            paper: paper,
            label: App.shorten(paper),
            subject: (Pool.paperMeta[paper] && Pool.paperMeta[paper].subject) || '',
            total: qs.length,
            judged: judged,
            ok: ok,
            errRate: errRate,
            wrongHits: wrongHits,
            inWrong: inWrong,
            score: score,
          });
        }
      });
      rows.sort(function (a, b) { return b.score - a.score; });
      return rows.slice(0, limit || 6);
    },
  };

  App.Pool = Pool;
})(window.TTSX = window.TTSX || {});
