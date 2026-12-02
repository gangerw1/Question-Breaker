(function (App) {
  'use strict';

  const REVIEW_SORTS = {
    due: [
      { id: 'urgent', label: '智能优先' },
      { id: 'chapter', label: '按章节归类' },
      { id: 'wrongCount', label: '错次最多' },
    ],
    wrong: [
      { id: 'wrongCount', label: '高频错题' },
      { id: 'recent', label: '最近答错' },
      { id: 'dueSoon', label: '即将复习' },
      { id: 'chapter', label: '按章节归类' },
    ],
  };

  const SUBJ_ORDER = ['生理', '生化', '生理+生化', '病理', '内科', '内科含诊断', '外科', '综合'];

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
    reviewSubj: 'all', // due / wrong 模式下的科目筛选
  };

  const Pool = {
    state: S,
    REVIEW_SORTS: REVIEW_SORTS,
    byId: {},
    byPaper: {},
    byCatSubj: {},
    paperMeta: {},
    paperKeys: [], // 严格按 TREE 顺序排列的 ['paper:...']
    caseGroupMap: {}, // q.id -> { pos, total }
    caseKeyMap: {},   // q.id -> ck（仅多题病例组）
    orderMap: {},     // q.id -> 按 TREE 与卷内顺序的稳定序号

    initIndex: function () {
      this.byId = {};
      this.byPaper = {};
      this.byCatSubj = {};
      this.paperMeta = {};
      this.paperKeys = [];
      this.caseGroupMap = {};
      this.caseKeyMap = {};
      this.orderMap = {};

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
            Pool.caseKeyMap[ids[i]] = ck;
          }
        }
      });

      let orderSeq = 0;
      Object.keys(TREE).forEach(function (cat) {
        const papers = TREE[cat];
        Object.keys(papers).forEach(function (name) {
          const info = papers[name];
          Pool.paperMeta[name] = Object.assign({ cat: cat }, info);
          Pool.paperKeys.push('paper:' + name);
          const csKey = cat + '|' + info.subject;
          const bucket = Pool.byCatSubj[csKey] = Pool.byCatSubj[csKey] || [];
          const qs = Pool.byPaper[name] || [];
          for (let i = 0; i < qs.length; i++) {
            bucket.push(qs[i]);
            if (Pool.orderMap[qs[i].id] === undefined) Pool.orderMap[qs[i].id] = orderSeq++;
          }
        });
      });
      DATA.forEach(function (q) {
        if (Pool.orderMap[q.id] === undefined) Pool.orderMap[q.id] = orderSeq++;
      });
    },

    getReviewSort: function (mode) {
      const opts = REVIEW_SORTS[mode];
      if (!opts || !opts.length) return '';
      const def = opts[0].id;
      const saved = App.Store ? App.Store.treeOpenOf('rsort:' + mode, def) : def;
      for (let i = 0; i < opts.length; i++) {
        if (opts[i].id === saved) return saved;
      }
      return def;
    },

    setReviewSort: function (mode, sortId) {
      const opts = REVIEW_SORTS[mode];
      if (!opts || !opts.length) return;
      const valid = opts.some(function (o) { return o.id === sortId; }) ? sortId : opts[0].id;
      if (App.Store) App.Store.setTreeOpen('rsort:' + mode, valid);
    },

    /** 收集 due / wrong 模式下的原始 mastery 记录 */
    getReviewRows: function (mode) {
      const mastery = App.Store.mem.mastery;
      const now = Date.now();
      const rows = [];
      Object.keys(mastery).forEach(function (id) {
        const m = mastery[id];
        if (!m || !Pool.byId[id]) return;
        if (mode === 'due') {
          if (m.nextReviewAt && m.nextReviewAt <= now && (m.inWrongBook || m.wrongCount > 0)) rows.push(m);
        } else if (mode === 'wrong') {
          if (m.inWrongBook) rows.push(m);
        }
      });
      return rows;
    },

    /** 统计当前复习模式下各科目题数 */
    reviewSubjects: function (mode) {
      const rows = this.getReviewRows(mode);
      const cntMap = {};
      for (let i = 0; i < rows.length; i++) {
        const q = Pool.byId[rows[i].id];
        const sj = (q && q.subject) || '其他';
        cntMap[sj] = (cntMap[sj] || 0) + 1;
      }
      const list = Object.keys(cntMap).map(function (sj) {
        return { subj: sj, count: cntMap[sj] };
      });
      list.sort(function (a, b) {
        const ia = SUBJ_ORDER.indexOf(a.subj);
        const ib = SUBJ_ORDER.indexOf(b.subj);
        if (ia >= 0 && ib >= 0) return ia - ib;
        if (ia >= 0) return -1;
        if (ib >= 0) return 1;
        return b.count - a.count;
      });
      return { total: rows.length, list: list };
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

    /** 对比两条复习记录的优先级（返回 <0 表示 a 排在 b 前） */
    _compareReview: function (a, b, mode, sortKey, now) {
      const ordA = Pool.orderMap[a.id] || 0;
      const ordB = Pool.orderMap[b.id] || 0;
      if (sortKey === 'chapter') return ordA - ordB;

      if (mode === 'due') {
        if (sortKey === 'wrongCount') {
          if ((b.wrongCount || 0) !== (a.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
          const wa = a.inWrongBook ? 1 : 0, wb = b.inWrongBook ? 1 : 0;
          if (wb !== wa) return wb - wa;
          if ((a.srsStage || 0) !== (b.srsStage || 0)) return (a.srsStage || 0) - (b.srsStage || 0);
          return ordA - ordB;
        }
        // 默认 urgent：逾期更久 → 未斩优先 → 记忆阶段低 → 错次多 → 章节序
        const oa = App.SRS ? App.SRS.getOverdueDays(a.nextReviewAt, now) : 0;
        const ob = App.SRS ? App.SRS.getOverdueDays(b.nextReviewAt, now) : 0;
        if (ob !== oa) return ob - oa;
        const wa = a.inWrongBook ? 1 : 0, wb = b.inWrongBook ? 1 : 0;
        if (wb !== wa) return wb - wa;
        if ((a.srsStage || 0) !== (b.srsStage || 0)) return (a.srsStage || 0) - (b.srsStage || 0);
        if ((b.wrongCount || 0) !== (a.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
        return ordA - ordB;
      }

      // wrong 模式
      if (sortKey === 'recent') {
        if ((b.lastWrongAt || 0) !== (a.lastWrongAt || 0)) return (b.lastWrongAt || 0) - (a.lastWrongAt || 0);
        if ((b.wrongCount || 0) !== (a.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
        return ordA - ordB;
      }
      if (sortKey === 'dueSoon') {
        const ta = a.nextReviewAt || Number.MAX_SAFE_INTEGER;
        const tb = b.nextReviewAt || Number.MAX_SAFE_INTEGER;
        if (ta !== tb) return ta - tb;
        if ((b.wrongCount || 0) !== (a.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
        return ordA - ordB;
      }
      // 默认 wrongCount：错次多 → 连对少（离斩题最远） → 最近答错 → 章节序
      if ((b.wrongCount || 0) !== (a.wrongCount || 0)) return (b.wrongCount || 0) - (a.wrongCount || 0);
      if ((a.correctStreak || 0) !== (b.correctStreak || 0)) return (a.correctStreak || 0) - (b.correctStreak || 0);
      if ((b.lastWrongAt || 0) !== (a.lastWrongAt || 0)) return (b.lastWrongAt || 0) - (a.lastWrongAt || 0);
      return ordA - ordB;
    },

    /** 排序复习队列，并将同一病例题组内的错题自动聚拢且保持原题序 */
    _sortReviewRows: function (rows, mode, sortKey) {
      if (rows.length <= 1) return rows.slice();
      const now = Date.now();
      const groupMap = {};
      const groups = [];
      for (let i = 0; i < rows.length; i++) {
        const m = rows[i];
        const gk = Pool.caseKeyMap[m.id] || ('__s__' + m.id);
        let g = groupMap[gk];
        if (!g) {
          g = { items: [], best: m };
          groupMap[gk] = g;
          groups.push(g);
        }
        g.items.push(m);
        if (Pool._compareReview(m, g.best, mode, sortKey, now) < 0) g.best = m;
      }
      groups.forEach(function (g) {
        if (g.items.length > 1) {
          g.items.sort(function (a, b) {
            return (Pool.orderMap[a.id] || 0) - (Pool.orderMap[b.id] || 0);
          });
        }
      });
      groups.sort(function (ga, gb) {
        return Pool._compareReview(ga.best, gb.best, mode, sortKey, now);
      });
      const out = [];
      for (let i = 0; i < groups.length; i++) {
        const items = groups[i].items;
        for (let j = 0; j < items.length; j++) out.push(items[j]);
      }
      return out;
    },

    build: function (resetIdx) {
      const Store = App.Store;
      let p = [];

      if (S.mode === 'due' || S.mode === 'wrong') {
        const allRows = Pool.getReviewRows(S.mode);
        let rows = allRows;
        if (S.reviewSubj && S.reviewSubj !== 'all') {
          const filtered = allRows.filter(function (m) {
            const q = Pool.byId[m.id];
            return q && (q.subject || '其他') === S.reviewSubj;
          });
          if (filtered.length) rows = filtered;
          else S.reviewSubj = 'all';
        }
        const sortKey = Pool.getReviewSort(S.mode);
        const sorted = Pool._sortReviewRows(rows, S.mode, sortKey);
        p = sorted.map(function (m) { return Pool.byId[m.id]; }).filter(Boolean);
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
