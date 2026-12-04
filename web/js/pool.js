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

  const SUBJ_ORDER = ['生理', '生化', '生理+生化', '病理', '内科', '内科含诊断', '外科', '医学人文', '综合'];

  App.isZhenti = function (q) {
    return !!(q && (q.bk === 'z' || String(q.id || '').charAt(0) === 'z'));
  };

  const S = {
    pool: [],
    idx: 0,
    filterKey: 'all',
    keyword: '',
    cur: null,
    sel: [],
    locked: false,
    mode: 'normal', // normal | due | wrong | graduated | fav | search | topic
    recite: false,  // 背题模式（直接显示答案与解析）
    reviewSubj: 'all', // due / wrong 模式下的科目筛选
    reviewBank: 'all', // due / wrong / fav / graduated 模式下的来源筛选：all | mock | zhenti
    topic: null,    // { label, tags, ids, filter, sourceQid }
    returnStack: [], // 专题连刷/狂背本/真题检索跳原题的无损返回栈
  };

  let _tagMatchCacheRev = -1;
  let _tagMatchCache = {};

  function subjectCompatible(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (a === '综合' || b === '综合') return true;
    if (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) return true;
    return false;
  }

  const Pool = {
    state: S,
    REVIEW_SORTS: REVIEW_SORTS,
    byId: {},
    byPaper: {},
    byCatSubj: {},
    byZhentiCh: {},   // 'subj|ch' -> [q, ...] (按年份倒序、卷内题号升序)
    byZhentiSubj: {}, // 'subj' -> [q, ...]
    mockList: [],
    zhentiList: [],
    paperMeta: {},
    paperKeys: [],       // 模拟题库按 TREE 顺序排列的 ['paper:...']
    zhentiPaperKeys: [], // 历年真题按年份 2026→2007 排列的 ['paper:2026年真题', ...]
    zhentiChKeys: [],    // 历年真题按章节顺序排列的 ['zch:生理|绪论、跨膜转运', ...]
    caseGroupMap: {}, // q.id -> { pos, total }
    caseKeyMap: {},   // q.id -> ck（仅多题病例组）
    orderMap: {},     // q.id -> 按 TREE 与卷内顺序的稳定序号
    searchIdx: {},    // q.id -> { stem, opts, meta }（预计算小写文本供毫秒级检索）

    initIndex: function () {
      this.byId = {};
      this.byPaper = {};
      this.byCatSubj = {};
      this.byZhentiCh = {};
      this.byZhentiSubj = {};
      this.mockList = [];
      this.zhentiList = [];
      this.paperMeta = {};
      this.paperKeys = [];
      this.zhentiPaperKeys = [];
      this.zhentiChKeys = [];
      this.caseGroupMap = {};
      this.caseKeyMap = {};
      this.orderMap = {};
      this.searchIdx = {};
      _tagMatchCacheRev = -1;
      _tagMatchCache = {};

      const caseBuckets = {};
      DATA.forEach(function (q) {
        Pool.byId[q.id] = q;
        (Pool.byPaper[q.paper] = Pool.byPaper[q.paper] || []).push(q);
        if (App.isZhenti(q)) {
          Pool.zhentiList.push(q);
          if (q.subject) {
            (Pool.byZhentiSubj[q.subject] = Pool.byZhentiSubj[q.subject] || []).push(q);
            if (q.ch) {
              const zk = q.subject + '|' + q.ch;
              (Pool.byZhentiCh[zk] = Pool.byZhentiCh[zk] || []).push(q);
            }
          }
        } else {
          Pool.mockList.push(q);
        }
        Pool.searchIdx[q.id] = {
          stem: String(q.stem || '').toLowerCase(),
          opts: (q.options || []).map(function (o) { return o.text || ''; }).join('\n').toLowerCase(),
          meta: ((q.paper || '') + ' ' + (q.source || '') + ' ' + (q.ch || '')).toLowerCase(),
        };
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
          Pool.paperMeta[name] = Object.assign({ cat: cat, bk: 'm' }, info);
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

      // 索引历年真题零级目录（按年份 + 按章节）
      const zt = (typeof ZHENTI_TREE !== 'undefined' && ZHENTI_TREE) ? ZHENTI_TREE : { byYear: {}, byChapter: {}, subjectOrder: [] };
      const byYear = zt.byYear || {};
      Object.keys(byYear).forEach(function (name) {
        const info = byYear[name];
        Pool.paperMeta[name] = Object.assign({ cat: '历年真题', bk: 'z' }, info);
        Pool.zhentiPaperKeys.push('paper:' + name);
        const qs = Pool.byPaper[name] || [];
        for (let i = 0; i < qs.length; i++) {
          if (Pool.orderMap[qs[i].id] === undefined) Pool.orderMap[qs[i].id] = orderSeq++;
        }
      });

      const subjOrder = zt.subjectOrder || Object.keys(zt.byChapter || {});
      subjOrder.forEach(function (subj) {
        const chMap = (zt.byChapter && zt.byChapter[subj]) || {};
        Object.keys(chMap).forEach(function (ch) {
          Pool.zhentiChKeys.push('zch:' + subj + '|' + ch);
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
          if (m.nextReviewAt && m.nextReviewAt <= now) rows.push(m);
        } else if (mode === 'wrong') {
          if (m.inWrongBook) rows.push(m);
        }
      });
      return rows;
    },

    /** 统计当前复习/全局集合模式下「模拟题 / 历年真题」来源分布 */
    reviewBanks: function (mode) {
      let ids = [];
      const mem = App.Store.mem;
      if (mode === 'due' || mode === 'wrong') {
        ids = this.getReviewRows(mode).map(function (m) { return m.id; });
      } else if (mode === 'graduated') {
        Object.keys(mem.mastery).forEach(function (id) {
          const m = mem.mastery[id];
          if (m && !m.inWrongBook && m.wrongCount > 0 && !m.wrongRemoved && Pool.byId[id]) ids.push(id);
        });
      } else if (mode === 'fav') {
        ids = Object.keys(mem.fav).filter(function (id) { return !!Pool.byId[id]; });
      }
      let mock = 0, zhenti = 0;
      for (let i = 0; i < ids.length; i++) {
        if (App.isZhenti(Pool.byId[ids[i]])) zhenti++;
        else mock++;
      }
      return { total: ids.length, mock: mock, zhenti: zhenti };
    },

    /** 统计当前复习模式下各科目题数（受当前来源筛选约束） */
    reviewSubjects: function (mode) {
      let rows = this.getReviewRows(mode);
      if (S.reviewBank === 'mock') {
        rows = rows.filter(function (m) { return !App.isZhenti(Pool.byId[m.id]); });
      } else if (S.reviewBank === 'zhenti') {
        rows = rows.filter(function (m) { return App.isZhenti(Pool.byId[m.id]); });
      }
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
      if (k === 'bank:mock') return '模拟题库（全部）';
      if (k === 'bank:zhenti') return '历年真题（2007–2026）';
      if (k.startsWith('paper:')) {
        return k.slice(6).replace(/^课后巩固\s*/, '').replace(/\s*课后巩固$/, '').trim();
      }
      if (k.startsWith('zch:')) {
        const parts = k.slice(4).split('|');
        return '真题 · ' + (parts[1] || parts[0]);
      }
      if (k.startsWith('zsubj:')) return '历年真题 · ' + k.slice(6);
      if (k.startsWith('cs:')) return k.slice(3).split('|')[1];
      if (k.startsWith('subj:')) return k.slice(5);
      if (k.startsWith('cat:')) return k.slice(4);
      return '全部题目';
    },

    countForKey: function (k) {
      if (!k || k === 'all') return DATA.length;
      if (k === 'bank:mock') return this.mockList.length;
      if (k === 'bank:zhenti') return this.zhentiList.length;
      if (k.startsWith('paper:')) return (this.byPaper[k.slice(6)] || []).length;
      if (k.startsWith('zch:')) return (this.byZhentiCh[k.slice(4)] || []).length;
      if (k.startsWith('zsubj:')) return (this.byZhentiSubj[k.slice(6)] || []).length;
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

    /** 本地 3,481 题库同考点毫秒级检索（错题 / 未做优先，同病例题组聚拢） */
    matchByTags: function (tags, sourceQ, opts) {
      const options = opts || {};
      const list = (Array.isArray(tags) ? tags : [tags])
        .map(function (t) { return String(t || '').replace(/^#/, '').trim().toLowerCase(); })
        .filter(function (t) { return t.length >= 2; });
      if (!list.length) return [];

      const uniq = [];
      list.forEach(function (t) { if (uniq.indexOf(t) < 0) uniq.push(t); });

      const excludeId = options.includeSelf ? '' : (sourceQ && sourceQ.id ? sourceQ.id : '');
      const subjHint = options.subject || (sourceQ && sourceQ.subject) || '';
      const rev = (App.Store && App.Store.aiRev) || 0;
      const cacheKey = uniq.join('|') + '||' + excludeId + '||' + subjHint + '||' + (options.limit || 0);
      if (_tagMatchCacheRev !== rev) {
        _tagMatchCacheRev = rev;
        _tagMatchCache = {};
      }
      if (_tagMatchCache[cacheKey]) {
        return _tagMatchCache[cacheKey].slice();
      }

      const aiMap = (App.Store && App.Store.mem && App.Store.mem.aiCache) || {};
      const mastery = (App.Store && App.Store.mem && App.Store.mem.mastery) || {};
      const attempts = (App.Store && App.Store.mem && App.Store.mem.attempts) || {};
      const scored = [];

      for (let i = 0; i < DATA.length; i++) {
        const q = DATA[i];
        if (excludeId && q.id === excludeId) continue;
        const idx = Pool.searchIdx[q.id];
        if (!idx) continue;
        const aiRec = aiMap[q.id];
        const aiLow = (aiRec && aiRec.text) ? aiRec.text.toLowerCase() : '';

        let score = 0;
        let hitTags = 0;
        for (let j = 0; j < uniq.length; j++) {
          const kw = uniq[j];
          let tScore = 0;
          if (idx.stem.indexOf(kw) >= 0) tScore += 5;
          if (idx.opts.indexOf(kw) >= 0) tScore += 3;
          if (idx.meta.indexOf(kw) >= 0) tScore += 2;
          if (aiLow && aiLow.indexOf(kw) >= 0) tScore += 4;
          if (tScore > 0) {
            hitTags++;
            score += tScore;
          }
        }
        if (score <= 0) continue;
        if (!options.includeSelf && sourceQ && App.isSameQuestion && App.isSameQuestion(sourceQ, q)) continue;
        if (subjHint && subjectCompatible(q.subject, subjHint)) score += 2;

        const m = mastery[q.id];
        const a = attempts[q.id];
        const pri = (m && m.inWrongBook) ? 0 : (!(a && a.locked) ? 1 : 2);
        scored.push({ q: q, score: score, hitTags: hitTags, pri: pri, ord: Pool.orderMap[q.id] || 0 });
      }

      scored.sort(function (a, b) {
        if (b.hitTags !== a.hitTags) return b.hitTags - a.hitTags;
        const bucketA = Math.floor(a.score / 4);
        const bucketB = Math.floor(b.score / 4);
        if (bucketB !== bucketA) return bucketB - bucketA;
        if (a.pri !== b.pri) return a.pri - b.pri;
        if (b.score !== a.score) return b.score - a.score;
        return a.ord - b.ord;
      });

      const limit = options.limit || 60;
      const deduped = [];
      for (let i = 0; i < scored.length; i++) {
        const cur = scored[i];
        let dupIdx = -1;
        if (App.isSameQuestion) {
          for (let j = 0; j < deduped.length; j++) {
            if (App.isSameQuestion(deduped[j].q, cur.q)) {
              dupIdx = j;
              break;
            }
          }
        }
        if (dupIdx >= 0) {
          if (App.isZhenti && App.isZhenti(cur.q) && !App.isZhenti(deduped[dupIdx].q)) {
            deduped[dupIdx] = cur;
          }
          continue;
        }
        deduped.push(cur);
      }
      const out = deduped.slice(0, limit).map(function (x) { return x.q; });
      _tagMatchCache[cacheKey] = out;
      return out.slice();
    },

    pushReturn: function (snap) {
      if (!snap) return;
      S.returnStack.push(snap);
      if (S.returnStack.length > 6) S.returnStack.shift();
    },

    popReturn: function () {
      return S.returnStack.pop() || null;
    },

    peekReturn: function () {
      return S.returnStack.length ? S.returnStack[S.returnStack.length - 1] : null;
    },

    clearReturn: function () {
      S.returnStack = [];
    },

    build: function (resetIdx) {
      const Store = App.Store;
      let p = [];

      if (S.mode === 'due' || S.mode === 'wrong') {
        const allRows = Pool.getReviewRows(S.mode);
        let rows = allRows;
        if (S.reviewBank === 'mock' || S.reviewBank === 'zhenti') {
          const wantZ = S.reviewBank === 'zhenti';
          const bFiltered = rows.filter(function (m) {
            return App.isZhenti(Pool.byId[m.id]) === wantZ;
          });
          if (bFiltered.length) rows = bFiltered;
          else S.reviewBank = 'all';
        }
        if (S.reviewSubj && S.reviewSubj !== 'all') {
          const filtered = rows.filter(function (m) {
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
          if (m && !m.inWrongBook && m.wrongCount > 0 && !m.wrongRemoved && Pool.byId[id]) rows.push(m);
        });
        rows.sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
        p = rows.map(function (m) { return Pool.byId[m.id]; });
        if (S.reviewBank === 'mock' || S.reviewBank === 'zhenti') {
          const wantZ = S.reviewBank === 'zhenti';
          const bf = p.filter(function (q) { return App.isZhenti(q) === wantZ; });
          if (bf.length) p = bf;
          else S.reviewBank = 'all';
        }
      } else if (S.mode === 'fav') {
        p = Object.keys(Store.mem.fav)
          .sort(function (a, b) { return (Store.mem.fav[b] || 0) - (Store.mem.fav[a] || 0); })
          .map(function (id) { return Pool.byId[id]; })
          .filter(Boolean);
        if (S.reviewBank === 'mock' || S.reviewBank === 'zhenti') {
          const wantZ = S.reviewBank === 'zhenti';
          const bf = p.filter(function (q) { return App.isZhenti(q) === wantZ; });
          if (bf.length) p = bf;
          else S.reviewBank = 'all';
        }
      } else if (S.mode === 'topic') {
        const ids = (S.topic && Array.isArray(S.topic.ids)) ? S.topic.ids : [];
        const allQs = ids.map(function (id) { return Pool.byId[id]; }).filter(Boolean);
        const f = (S.topic && S.topic.filter) || 'all';
        if (f === 'wrong') {
          p = allQs.filter(function (q) {
            const m = Store.mem.mastery[q.id];
            return !!(m && m.inWrongBook);
          });
        } else if (f === 'todo') {
          p = allQs.filter(function (q) {
            const a = Store.mem.attempts[q.id];
            return !(a && a.locked);
          });
        } else {
          p = allQs;
        }
      } else if (S.mode === 'search') {
        const kw = S.keyword.trim().toLowerCase();
        p = kw ? DATA.filter(function (q) {
          if (q.stem.toLowerCase().includes(kw)) return true;
          if (q.options.some(function (o) { return o.text.toLowerCase().includes(kw); })) return true;
          if ((q.source || '').toLowerCase().includes(kw)) return true;
          if ((q.ch || '').toLowerCase().includes(kw)) return true;
          const note = Store.mem.notes[q.id];
          if (note && note.text && note.text.toLowerCase().includes(kw)) return true;
          const ai = Store.mem.aiCache && Store.mem.aiCache[q.id];
          if (ai && ai.text && ai.text.toLowerCase().includes(kw)) return true;
          return false;
        }) : [];
      } else if (S.filterKey === 'bank:mock') {
        p = this.mockList.slice();
      } else if (S.filterKey === 'bank:zhenti') {
        p = this.zhentiList.slice();
      } else if (S.filterKey.startsWith('paper:')) {
        p = (this.byPaper[S.filterKey.slice(6)] || []).slice();
      } else if (S.filterKey.startsWith('zch:')) {
        p = (this.byZhentiCh[S.filterKey.slice(4)] || []).slice();
      } else if (S.filterKey.startsWith('zsubj:')) {
        p = (this.byZhentiSubj[S.filterKey.slice(6)] || []).slice();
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

    /** 按目录固定顺序 O(1) 计算下一章 / 上一章（支持模拟卷、历年年份卷、真题按章节） */
    nextPaperKey: function () {
      if (S.mode !== 'normal' || !S.pool.length) return null;
      if (S.filterKey.startsWith('paper:')) {
        let idx = this.paperKeys.indexOf(S.filterKey);
        if (idx >= 0) return (idx + 1 < this.paperKeys.length) ? this.paperKeys[idx + 1] : null;
        idx = this.zhentiPaperKeys.indexOf(S.filterKey);
        if (idx >= 0) return (idx + 1 < this.zhentiPaperKeys.length) ? this.zhentiPaperKeys[idx + 1] : null;
      } else if (S.filterKey.startsWith('zch:')) {
        const idx = this.zhentiChKeys.indexOf(S.filterKey);
        if (idx >= 0) return (idx + 1 < this.zhentiChKeys.length) ? this.zhentiChKeys[idx + 1] : null;
      }
      return null;
    },

    prevPaperKey: function () {
      if (S.mode !== 'normal' || !S.pool.length) return null;
      if (S.filterKey.startsWith('paper:')) {
        let idx = this.paperKeys.indexOf(S.filterKey);
        if (idx >= 0) return idx > 0 ? this.paperKeys[idx - 1] : null;
        idx = this.zhentiPaperKeys.indexOf(S.filterKey);
        if (idx >= 0) return idx > 0 ? this.zhentiPaperKeys[idx - 1] : null;
      } else if (S.filterKey.startsWith('zch:')) {
        const idx = this.zhentiChKeys.indexOf(S.filterKey);
        if (idx >= 0) return idx > 0 ? this.zhentiChKeys[idx - 1] : null;
      }
      return null;
    },

    /** 指定零级题库统计（mock | zhenti | all） */
    bankStats: function (bank) {
      const list = bank === 'zhenti' ? this.zhentiList : (bank === 'mock' ? this.mockList : DATA);
      const mem = App.Store.mem;
      let done = 0, judged = 0, ok = 0;
      for (let i = 0; i < list.length; i++) {
        const r = mem.attempts[list[i].id];
        if (r && r.locked) {
          done++;
          if (r.ok === true) { judged++; ok++; }
          else if (r.ok === false) { judged++; }
        }
      }
      return {
        total: list.length,
        done: done,
        judged: judged,
        ok: ok,
        pct: judged ? Math.round(ok / judged * 100) : 0,
      };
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
        else if (m.wrongCount > 0 && !m.wrongRemoved) gradCount++;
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

    /** 薄弱章节排行（支持按零级题库 mock / zhenti 各自独立统计） */
    weakChapters: function (limit, bank) {
      const mem = App.Store.mem;
      const rows = [];
      const keys = bank === 'zhenti' ? this.zhentiChKeys : this.paperKeys;
      keys.forEach(function (fk) {
        let qs, label, subject;
        if (fk.startsWith('zch:')) {
          const parts = fk.slice(4).split('|');
          subject = parts[0] || '';
          label = parts[1] || '';
          qs = Pool.byZhentiCh[fk.slice(4)] || [];
        } else {
          const paper = fk.slice(6);
          qs = Pool.byPaper[paper] || [];
          label = App.shorten(paper);
          subject = (Pool.paperMeta[paper] && Pool.paperMeta[paper].subject) || '';
        }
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
            filterKey: fk,
            paper: fk.startsWith('paper:') ? fk.slice(6) : label,
            label: label,
            subject: subject,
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
