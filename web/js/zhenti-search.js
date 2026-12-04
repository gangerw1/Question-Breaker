(function (App) {
  'use strict';

  const AI_ENDPOINT = 'https://api.deepseek.com/chat/completions';
  const SUBJ_BITS = { '生理': 1, '生化': 2, '病理': 4, '内科': 8, '外科': 16, '医学人文': 32 };
  const STOP_CHARS = '的了是在有和与及或为对由从以而则若如但因故所这那某各该此其并均常多最不无非未可使被将';
  const STOP_ASCII = { MMHG: 1, WBC: 1, RBC: 1, HB: 1, BP: 1, HR: 1, ECG: 1, CT: 1, MRI: 1, DNA: 1, RNA: 1, ATP: 1, ML: 1, MG: 1, MMOL: 1 };

  const SUB_FROM = '₀₁₂₃₄₅₆₇₈₉⁺⁻⁰¹²³⁴⁵⁶⁷⁸⁹（）';
  const SUB_TO = '0123456789+-0123456789()';
  const MAX_LOCAL_ITEMS = 30;

  const STATE = {
    qid: null,
    open: false,
    mode: 'local', // 'local' | 'ai'
    activeTag: '', // 非空时处于「按标签检索」模式
    expanded: false,
    busy: false,
    error: '',
    ctrl: null,
    localRes: null, // { kpNames, activeTag, itemsAll, itemsZhenti, wideAll, wideZhenti, items, wideItems }
    aiRes: null,    // { scope, tag?, kpSummary, items: [{ id, rel }] }
    cardState: {},  // zid -> { revealed: bool, sel: [], graded: bool }
  };

  let _idxBuilt = false;
  let _allList = [];
  let _isZt = [];
  let _kpInv = {};      // cid -> [idx, ...]
  let _tokInv = {};     // rareTerm -> [idx, ...]
  let _tokIdf = {};     // term -> idf
  let _allToks = [];    // idx -> { term: weight }
  let _aliasCompiled = null;

  function isZhentiQ(q) {
    if (!q) return false;
    return App.isZhenti ? App.isZhenti(q) : !!(q.bk === 'z' || String(q.id || '').charAt(0) === 'z');
  }

  function isSameQ(qa, qb) {
    if (!qa || !qb) return false;
    if (qa.id === qb.id) return true;
    return App.isSameQuestion ? App.isSameQuestion(qa, qb) : false;
  }

  function preferBetterEntry(kept, cand) {
    if (!!cand.isZt !== !!kept.isZt) return !!cand.isZt;
    const ko = kept.q && kept.q.options ? kept.q.options.length : 0;
    const co = cand.q && cand.q.options ? cand.q.options.length : 0;
    const kClean = ko > 0 && ko <= 5;
    const cClean = co > 0 && co <= 5;
    if (cClean !== kClean) return cClean;
    const kAns = !!(kept.q && kept.q.hasAnswer);
    const cAns = !!(cand.q && cand.q.hasAnswer);
    if (cAns !== kAns) return cAns;
    return false;
  }

  function dedupeEntries(list) {
    if (!list || list.length <= 1) return list ? list.slice() : [];
    const kept = [];
    let replaced = false;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || !item.q) continue;
      let dupIdx = -1;
      for (let j = 0; j < kept.length; j++) {
        if (isSameQ(kept[j].q, item.q)) {
          dupIdx = j;
          break;
        }
      }
      if (dupIdx >= 0) {
        if (preferBetterEntry(kept[dupIdx], item)) {
          kept[dupIdx] = Object.assign({}, item, {
            score: Math.max(kept[dupIdx].score || 0, item.score || 0),
          });
          replaced = true;
        }
        continue;
      }
      kept.push(item);
    }
    if (replaced) kept.sort(cmpEntry);
    return kept;
  }

  function getScope() {
    const v = (App.Store && App.Store.treeOpenOf) ? App.Store.treeOpenOf('zrScope', 'all') : 'all';
    return v === 'zhenti' ? 'zhenti' : 'all';
  }

  function setScope(next) {
    const val = next === 'zhenti' ? 'zhenti' : 'all';
    if (App.Store && App.Store.setTreeOpen) App.Store.setTreeOpen('zrScope', val);
    return val;
  }

  function normText(s) {
    if (!s) return '';
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s.charAt(i);
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\u3000') continue;
      const idx = SUB_FROM.indexOf(ch);
      out += idx >= 0 ? SUB_TO.charAt(idx) : ch;
    }
    return out;
  }

  function subjectMaskOf(q) {
    if (!q) return 0;
    const p = String(q.paper || '');
    if (p.indexOf('人文') >= 0) return SUBJ_BITS['医学人文'];
    const s = String(q.subject || '');
    if (!s || s === '综合') return 0;
    let m = 0;
    if (s.indexOf('生理') >= 0) m |= SUBJ_BITS['生理'];
    if (s.indexOf('生化') >= 0) m |= SUBJ_BITS['生化'];
    if (s.indexOf('病理') >= 0) m |= SUBJ_BITS['病理'];
    if (s.indexOf('内科') >= 0) m |= SUBJ_BITS['内科'];
    if (s.indexOf('外科') >= 0) m |= SUBJ_BITS['外科'];
    if (s.indexOf('人文') >= 0) m |= SUBJ_BITS['医学人文'];
    return m;
  }

  function hasStopChar(str) {
    for (let i = 0; i < str.length; i++) {
      if (STOP_CHARS.indexOf(str.charAt(i)) >= 0) return true;
    }
    return false;
  }

  function extractTokens(stem, ansText) {
    const map = {};
    const mAsk = String(stem || '').match(/[。！？]([^。！？]{4,80})$/);
    const ask = mAsk ? mAsk[1] : String(stem || '');
    const zones = [
      [normText(ask + ' ' + (ansText || '')), 2.4],
      [normText(stem || ''), 1.0],
    ];
    for (let zi = 0; zi < zones.length; zi++) {
      const txt = zones[zi][0];
      const w = zones[zi][1];
      if (!txt) continue;
      // ASCII 医学缩写/标志物
      const asc = txt.match(/[A-Za-z][A-Za-z0-9\-\+]{1,12}/g);
      if (asc) {
        for (let i = 0; i < asc.length; i++) {
          const t = asc[i].toUpperCase();
          if (!STOP_ASCII[t] && (!map[t] || map[t] < w)) map[t] = w;
        }
      }
      // 2~4 字中文片段（用于同一原子知识点下的精确子考点排序）
      const segs = txt.match(/[\u4e00-\u9fa5]{2,}/g);
      if (segs) {
        for (let i = 0; i < segs.length; i++) {
          const seg = segs[i];
          const sl = seg.length;
          for (let L = 2; L <= 4; L++) {
            if (sl < L) break;
            const lw = w * (1 + 0.35 * (L - 2));
            for (let k = 0; k <= sl - L; k++) {
              const g = seg.slice(k, k + L);
              if (hasStopChar(g)) continue;
              if (!map[g] || map[g] < lw) map[g] = lw;
            }
          }
        }
      }
    }
    return map;
  }

  function ensureAliases() {
    if (_aliasCompiled) return _aliasCompiled;
    const kd = (typeof KP_DICT !== 'undefined' && KP_DICT) ? KP_DICT : { n: [], w: [], m: [], a: [] };
    const raw = kd.a || [];
    _aliasCompiled = raw.map(function (row) {
      const alias = row[0];
      const cid = row[1];
      const isAscii = !!row[2];
      let re = null;
      if (isAscii) {
        const esc = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        re = new RegExp('(?:^|[^A-Za-z0-9])' + esc + '(?:$|[^A-Za-z0-9])', 'i');
      }
      return { alias: alias, cid: cid, isAscii: isAscii, re: re };
    });
    return _aliasCompiled;
  }

  function ensureIndex() {
    if (_idxBuilt) return;
    _idxBuilt = true;
    _allList = (typeof DATA !== 'undefined' && Array.isArray(DATA))
      ? DATA
      : ((App.Pool && App.Pool.zhentiList) ? App.Pool.zhentiList : []);
    _isZt = new Array(_allList.length);
    _kpInv = {};
    _tokInv = {};
    _tokIdf = {};
    _allToks = new Array(_allList.length);

    const df = {};
    for (let i = 0; i < _allList.length; i++) {
      const q = _allList[i];
      _isZt[i] = isZhentiQ(q);
      const kpis = q.kpi || [];
      for (let j = 0; j < kpis.length; j++) {
        const cid = kpis[j];
        (_kpInv[cid] = _kpInv[cid] || []).push(i);
      }
      const ans = q.answer || [];
      let ansTxt = '';
      if (ans.length && q.options && q.options.length) {
        for (let k = 0; k < q.options.length; k++) {
          if (ans.indexOf(q.options[k].k) >= 0) ansTxt += ' ' + (q.options[k].text || '');
        }
      }
      if (q.type === 'fill' && q.blanks && q.blanks.length) {
        ansTxt += ' ' + q.blanks.join(' ');
      }
      const toks = extractTokens(q.stem, ansTxt);
      _allToks[i] = toks;
      const keys = Object.keys(toks);
      for (let k = 0; k < keys.length; k++) {
        const t = keys[k];
        df[t] = (df[t] || 0) + 1;
      }
    }

    const N = _allList.length || 1;
    const maxIdfDf = Math.max(95, Math.round(N * 0.028));
    const maxInvDf = Math.max(30, Math.round(N * 0.009));
    const allTerms = Object.keys(df);
    for (let i = 0; i < allTerms.length; i++) {
      const t = allTerms[i];
      const c = df[t];
      if (c >= 1 && c <= maxIdfDf) {
        _tokIdf[t] = Math.log((N + 1) / (c + 1));
      }
    }
    // 为高区分度稀缺词建立倒排，供冷门题精准兜底
    for (let i = 0; i < _allList.length; i++) {
      const toks = _allToks[i];
      const keys = Object.keys(toks);
      for (let k = 0; k < keys.length; k++) {
        const t = keys[k];
        if (t.length >= 3 && df[t] >= 1 && df[t] <= maxInvDf) {
          (_tokInv[t] = _tokInv[t] || []).push(i);
        }
      }
    }
  }

  /** 动态提取当前题的细粒度知识点 ID（合并预标注 + 用户自录答案 + AI 解析缓存知识坐标） */
  function extractQueryKps(q) {
    const kd = (typeof KP_DICT !== 'undefined' && KP_DICT) ? KP_DICT : { n: [], w: [], m: [], a: [] };
    const idf = kd.w || [];
    const masks = kd.m || [];
    const aliases = ensureAliases();
    const qMask = subjectMaskOf(q);

    const eff = App.effAnswer ? App.effAnswer(q) : (q.answer || []);
    const hasCustomAns = !q.hasAnswer && !!(eff && eff.length);
    const aiRec = (App.Store && App.Store.mem && App.Store.mem.aiCache && App.Store.mem.aiCache[q.id]) || null;
    const hasAi = !!(aiRec && aiRec.text);

    // 若题目自带有效预标注、且无新增自录答案/AI解析，直接沿用预标注，零额外开销
    if (q.kpi && q.kpi.length && !hasCustomAns && !hasAi) {
      return q.kpi.slice();
    }

    const scores = {};
    if (q.kpi && q.kpi.length) {
      for (let i = 0; i < q.kpi.length; i++) {
        scores[q.kpi[i]] = (scores[q.kpi[i]] || 0) + (i === 0 ? 5.0 : 3.2);
      }
    }

    let ansText = '';
    let otherText = '';
    if (q.options && q.options.length) {
      for (let i = 0; i < q.options.length; i++) {
        const o = q.options[i];
        if (eff && eff.length && eff.indexOf(o.k) >= 0) ansText += ' ' + (o.text || '');
        else otherText += ' ' + (o.text || '');
      }
    }
    if (q.type === 'fill' && q.blanks && q.blanks.length) {
      ansText += ' ' + q.blanks.join(' ');
    }

    let aiAnchorText = '';
    if (hasAi) {
      if (App.AI && App.AI.parse) {
        const parsed = App.AI.parse(aiRec.text, q);
        if (parsed) {
          aiAnchorText = (parsed.coord || '') + ' ' + (parsed.tags || []).join(' ');
        }
      }
      aiAnchorText += ' ' + String(aiRec.text || '').slice(0, 320);
    }

    const stem = String(q.stem || '');
    const mAsk = stem.match(/[。！？]([^。！？]{4,80})$/);
    const askPart = mAsk ? mAsk[1] : stem;
    const bodyPart = mAsk ? stem.slice(0, mAsk.index + 1) : '';
    const mainBody = bodyPart.replace(/既往[^。；！？]{2,60}[。；]?/g, '');
    const isCaseOrDiag = stem.length >= 55 || /最可能的诊断|应考虑诊断|初步诊断|最可能的疾病|最可能的病因|最可能的原因/.test(askPart);

    function scan(rawText, weight) {
      const txt = normText(rawText);
      if (!txt) return;
      const seen = {};
      for (let i = 0; i < aliases.length; i++) {
        const item = aliases[i];
        const cid = item.cid;
        if (seen[cid]) continue;
        const cm = masks[cid] || 0;
        if (cm && qMask && !(cm & qMask)) continue;
        const matched = item.isAscii ? item.re.test(txt) : (txt.indexOf(item.alias) >= 0);
        if (matched) {
          scores[cid] = (scores[cid] || 0) + weight;
          seen[cid] = true;
        }
      }
    }

    if (isCaseOrDiag) {
      scan(ansText, 5.2);
      scan(askPart, 3.6);
      scan(aiAnchorText, 4.2);
      scan(mainBody, 2.2);
      scan(otherText, (!eff || !eff.length) ? 1.15 : 0.45);
    } else {
      scan(askPart, 5.8);
      scan(aiAnchorText, 3.8);
      scan(ansText, 2.6);
      scan(mainBody, 2.0);
      scan(otherText, 0.45);
    }

    const keys = Object.keys(scores);
    if (!keys.length) return [];
    keys.sort(function (a, b) {
      const wa = scores[a] * (idf[a] || 1);
      const wb = scores[b] * (idf[b] || 1);
      return wb - wa;
    });
    const topSc = scores[keys[0]];
    const out = [];
    for (let i = 0; i < keys.length && out.length < 4; i++) {
      const cid = Number(keys[i]);
      if (scores[cid] >= 1.8 && scores[cid] >= topSc * 0.35) out.push(cid);
    }
    if (!out.length && scores[keys[0]] >= 0.9) out.push(Number(keys[0]));
    return out;
  }

  /** 排序规则：细分知识点精准度优先 → 同精准度分档内真题始终排在模拟题之前 → 真题按年份倒序（2026→2007） */
  function cmpEntry(a, b) {
    const ba = Math.round(a.score / 2.2);
    const bb = Math.round(b.score / 2.2);
    if (bb !== ba) return bb - ba;
    if (a.isZt !== b.isZt) return a.isZt ? -1 : 1;
    if (a.isZt && b.isZt && (b.q.year || 0) !== (a.q.year || 0)) {
      return (b.q.year || 0) - (a.q.year || 0);
    }
    if (b.score !== a.score) return b.score - a.score;
    return (a.q.no || 0) - (b.q.no || 0);
  }

  function extractTagKps(cleanTag, qMask) {
    const kd = (typeof KP_DICT !== 'undefined' && KP_DICT) ? KP_DICT : { n: [], w: [], m: [], a: [] };
    const names = kd.n || [];
    const masks = kd.m || [];
    const aliases = ensureAliases();
    const nTag = normText(cleanTag);
    const nLow = nTag.toLowerCase();
    const out = {};
    if (!nTag) return out;

    for (let i = 0; i < aliases.length; i++) {
      const item = aliases[i];
      const cid = item.cid;
      if (out[cid]) continue;
      const cm = masks[cid] || 0;
      if (cm && qMask && !(cm & qMask)) continue;
      const matched = item.isAscii
        ? item.re.test(nTag)
        : (nTag.indexOf(item.alias) >= 0 || (nTag.length >= 2 && item.alias.indexOf(nTag) >= 0));
      if (matched) out[cid] = true;
    }

    for (let cid = 0; cid < names.length; cid++) {
      if (out[cid]) continue;
      const nm = normText(names[cid] || '');
      if (!nm) continue;
      const nmLow = nm.toLowerCase();
      if (nmLow === nLow || (nLow.length >= 2 && nmLow.indexOf(nLow) >= 0) || (nmLow.length >= 2 && nLow.indexOf(nmLow) >= 0)) {
        const cm = masks[cid] || 0;
        if (cm && qMask && !(cm & qMask)) continue;
        out[cid] = true;
      }
    }
    return out;
  }

  /** 执行全库（真题 + 模拟题）按标签增强的统一知识点检索 */
  function runTagSearch(q, cleanTag) {
    const kd = (typeof KP_DICT !== 'undefined' && KP_DICT) ? KP_DICT : { n: [], w: [] };
    const names = kd.n || [];
    const idf = kd.w || [];

    const eff = App.effAnswer ? App.effAnswer(q) : (q.answer || []);
    let ansTxt = '';
    if (eff && eff.length && q.options) {
      for (let i = 0; i < q.options.length; i++) {
        if (eff.indexOf(q.options[i].k) >= 0) ansTxt += ' ' + (q.options[i].text || '');
      }
    }
    if (q.type === 'fill' && q.blanks && q.blanks.length) ansTxt += ' ' + q.blanks.join(' ');

    const qKps = extractQueryKps(q);
    const qKpSet = {};
    for (let i = 0; i < qKps.length; i++) qKpSet[qKps[i]] = i === 0 ? 1.3 : 0.9;
    const qToks = extractTokens(q.stem, ansTxt);
    const qTokKeys = Object.keys(qToks);
    const qMask = subjectMaskOf(q);

    const normTag = normText(cleanTag);
    const lowTag = cleanTag.toLowerCase();
    const lowNormTag = normTag.toLowerCase();
    const needNormCheck = !!(lowNormTag && lowNormTag !== lowTag);
    const tagKpSet = extractTagKps(cleanTag, qMask);
    const tagToks = extractTokens(cleanTag, '');
    const tagTokKeys = Object.keys(tagToks);

    const searchIdx = (App.Pool && App.Pool.searchIdx) || {};
    const aiMap = (App.Store && App.Store.mem && App.Store.mem.aiCache) || {};

    let scored = [];
    const fallbackScored = [];

    for (let zi = 0; zi < _allList.length; zi++) {
      const z = _allList[zi];
      if (!z || z.id === q.id) continue;

      const sIdx = searchIdx[z.id];
      let inStem = sIdx
        ? (sIdx.stem.indexOf(lowTag) >= 0)
        : (String(z.stem || '').toLowerCase().indexOf(lowTag) >= 0);
      if (!inStem && needNormCheck) {
        inStem = normText(z.stem || '').toLowerCase().indexOf(lowNormTag) >= 0;
      }

      let inAnsOpt = false;
      let inOtherOpt = false;
      const optsQuickHit = sIdx ? (sIdx.opts.indexOf(lowTag) >= 0) : true;
      if (optsQuickHit || needNormCheck) {
        if (z.options && z.options.length) {
          const zEff = App.effAnswer ? App.effAnswer(z) : (z.answer || []);
          for (let k = 0; k < z.options.length; k++) {
            const o = z.options[k];
            const rawLow = String(o.text || '').toLowerCase();
            const hit = rawLow.indexOf(lowTag) >= 0 || (needNormCheck && normText(o.text || '').toLowerCase().indexOf(lowNormTag) >= 0);
            if (hit) {
              if (zEff && zEff.indexOf(o.k) >= 0) inAnsOpt = true;
              else inOtherOpt = true;
            }
          }
        }
      }
      if (!inAnsOpt && z.type === 'fill' && z.blanks && z.blanks.length) {
        const bStr = z.blanks.join(' ');
        if (bStr.toLowerCase().indexOf(lowTag) >= 0 || (needNormCheck && normText(bStr).toLowerCase().indexOf(lowNormTag) >= 0)) {
          inAnsOpt = true;
        }
      }

      const inMeta = sIdx
        ? (sIdx.meta.indexOf(lowTag) >= 0)
        : (((z.paper || '') + ' ' + (z.source || '') + ' ' + (z.ch || '')).toLowerCase().indexOf(lowTag) >= 0);
      const aiRec = aiMap[z.id];
      const inAi = !!(aiRec && aiRec.text && aiRec.text.toLowerCase().indexOf(lowTag) >= 0);

      let directScore = 0;
      if (inStem) directScore += 18;
      if (inAnsOpt) directScore += 14;
      else if (inOtherOpt) directScore += 8.5;
      if (inMeta) directScore += 5;
      if (inAi) directScore += 6.5;

      const zKps = z.kpi || [];
      let tagKpScore = 0;
      let qKpOverlap = 0;
      const hitKps = [];
      for (let j = 0; j < zKps.length; j++) {
        const cid = zKps[j];
        const wCid = idf[cid] || 4.0;
        if (tagKpSet[cid]) {
          tagKpScore += wCid * (j === 0 ? 1.45 : 1.0);
          if (names[cid] && hitKps.indexOf(names[cid]) < 0) hitKps.push(names[cid]);
        }
        if (qKpSet[cid]) {
          qKpOverlap += wCid * qKpSet[cid] * (j === 0 ? 1.15 : 0.82);
          if (names[cid] && hitKps.indexOf(names[cid]) < 0) hitKps.push(names[cid]);
        }
      }

      if (directScore === 0 && tagKpScore === 0 && qKpOverlap === 0) continue;
      if (isSameQ(q, z)) continue;

      const ztT = _allToks[zi] || {};
      let rawTagSub = 0;
      let tagTokHits = 0;
      for (let k = 0; k < tagTokKeys.length; k++) {
        const t = tagTokKeys[k];
        if (ztT[t] && _tokIdf[t]) {
          rawTagSub += _tokIdf[t] * Math.min(tagToks[t], ztT[t]) * 0.35;
          if (t.length >= 2) tagTokHits++;
        }
      }

      let rawQSub = 0;
      for (let k = 0; k < qTokKeys.length; k++) {
        const t = qTokKeys[k];
        if (ztT[t] && _tokIdf[t]) {
          rawQSub += _tokIdf[t] * Math.min(qToks[t], ztT[t]) * 0.25;
        }
      }

      const zm = subjectMaskOf(z);
      const subjMul = (qMask && zm && (qMask & zm)) ? 1.16 : 1.0;
      const total = (
        directScore +
        tagKpScore * 1.15 +
        qKpOverlap * 0.35 +
        Math.log(1 + rawQSub) * 2.2 +
        Math.log(1 + rawTagSub) * 2.8
      ) * subjMul;

      const entry = {
        q: z,
        isZt: _isZt[zi],
        score: Math.round(total * 10) / 10,
        kpScore: tagKpScore + qKpOverlap,
        subScore: Math.log(1 + rawTagSub) * 2.8,
        hitKps: hitKps,
        hasPrimary: directScore > 0 || tagKpScore > 0,
        rareCount: tagTokHits,
      };

      if (directScore > 0 || tagKpScore >= 4.5) {
        scored.push(entry);
      } else if (qKpOverlap > 0 && tagTokHits >= 1 && rawTagSub >= 3.2) {
        fallbackScored.push(entry);
      }
    }

    scored.sort(cmpEntry);
    scored = dedupeEntries(scored);
    if (scored.length < 3 && fallbackScored.length) {
      fallbackScored.sort(cmpEntry);
      for (let i = 0; i < fallbackScored.length && scored.length < 8; i++) {
        const fb = fallbackScored[i];
        const exists = scored.some(function (s) { return isSameQ(s.q, fb.q); });
        if (!exists) scored.push(fb);
      }
      scored = dedupeEntries(scored);
    }

    const scoredZt = scored.filter(function (e) { return e.isZt; });
    const itemsAll = scored.slice(0, MAX_LOCAL_ITEMS);
    const itemsZhenti = scoredZt.slice(0, MAX_LOCAL_ITEMS);

    return {
      kpNames: qKps.map(function (cid) { return names[cid]; }).filter(Boolean),
      activeTag: cleanTag,
      itemsAll: itemsAll,
      itemsZhenti: itemsZhenti,
      wideAll: scored.slice(0, 28),
      wideZhenti: scoredZt.slice(0, 25),
      items: itemsAll,
      wideItems: scored.slice(0, 28),
    };
  }

  /** 执行本地 100% 离线毫秒级全库（真题 + 模拟题）细粒度知识点检索 */
  function runLocalSearch(q, activeTag) {
    ensureIndex();
    const cleanTag = String(activeTag || '').replace(/^[#＃]+/, '').trim();
    if (cleanTag) {
      return runTagSearch(q, cleanTag);
    }

    const kd = (typeof KP_DICT !== 'undefined' && KP_DICT) ? KP_DICT : { n: [], w: [] };
    const names = kd.n || [];
    const idf = kd.w || [];

    const eff = App.effAnswer ? App.effAnswer(q) : (q.answer || []);
    let ansTxt = '';
    if (eff && eff.length && q.options) {
      for (let i = 0; i < q.options.length; i++) {
        if (eff.indexOf(q.options[i].k) >= 0) ansTxt += ' ' + (q.options[i].text || '');
      }
    }
    if (q.type === 'fill' && q.blanks && q.blanks.length) ansTxt += ' ' + q.blanks.join(' ');

    const qKps = extractQueryKps(q);
    const qToks = extractTokens(q.stem, ansTxt);
    const qMask = subjectMaskOf(q);

    const candMap = {}; // allIdx -> { kp, sub, rareHits, hitKps, hasPrimary }

    // 1. 原子知识点倒排召回（全库真题 + 模拟题）
    for (let r = 0; r < qKps.length; r++) {
      const cid = qKps[r];
      const posW = r === 0 ? 1.4 : (r === 1 ? 1.0 : 0.72);
      const list = _kpInv[cid] || [];
      for (let i = 0; i < list.length; i++) {
        const zi = list[i];
        const z = _allList[zi];
        if (!z || z.id === q.id) continue;
        const zKps = z.kpi || [];
        const zPosW = (zKps.length && zKps[0] === cid) ? 1.25 : 0.88;
        let rec = candMap[zi];
        if (!rec) rec = candMap[zi] = { kp: 0, sub: 0, rareHits: 0, hitKps: [], hasPrimary: false };
        rec.kp += (idf[cid] || 4.0) * posW * zPosW;
        if (r === 0) rec.hasPrimary = true;
        if (names[cid] && rec.hitKps.indexOf(names[cid]) < 0) rec.hitKps.push(names[cid]);
      }
    }

    // 2. 冷门微考点稀缺词兜底召回（当原子知识点未覆盖或召回极少时）
    const tokKeys = Object.keys(qToks);
    if (Object.keys(candMap).length < 10) {
      for (let i = 0; i < tokKeys.length; i++) {
        const t = tokKeys[i];
        const inv = _tokInv[t];
        if (!inv) continue;
        for (let j = 0; j < inv.length; j++) {
          const zi = inv[j];
          const z = _allList[zi];
          if (!z || z.id === q.id) continue;
          const zm = subjectMaskOf(z);
          if (qMask && zm && !(qMask & zm)) continue;
          let rec = candMap[zi];
          if (!rec) rec = candMap[zi] = { kp: 0, sub: 0, rareHits: 0, hitKps: [], hasPrimary: false };
          rec.rareHits++;
        }
      }
    }

    // 3. 二阶子考点精细打分 + 宁缺毋滥阈值过滤
    const scored = [];
    const wideScored = [];
    const candIndices = Object.keys(candMap);
    for (let i = 0; i < candIndices.length; i++) {
      const zi = Number(candIndices[i]);
      const rec = candMap[zi];
      const z = _allList[zi];
      if (!z || isSameQ(q, z)) continue;
      const ztT = _allToks[zi] || {};

      let rawSub = 0;
      let rareCount = 0;
      for (let k = 0; k < tokKeys.length; k++) {
        const t = tokKeys[k];
        if (ztT[t] && _tokIdf[t]) {
          rawSub += _tokIdf[t] * Math.min(qToks[t], ztT[t]) * 0.28;
          if (t.length >= 3 && _tokIdf[t] >= 4.2) rareCount++;
        }
      }
      rec.sub = Math.log(1 + rawSub) * 4.4;
      const zm = subjectMaskOf(z);
      const subjMul = (qMask && zm && (qMask & zm)) ? 1.18 : 1.0;
      const total = (rec.kp + rec.sub) * subjMul;
      const entry = {
        q: z,
        isZt: _isZt[zi],
        score: Math.round(total * 10) / 10,
        kpScore: rec.kp,
        subScore: rec.sub,
        hitKps: rec.hitKps,
        hasPrimary: rec.hasPrimary,
        rareCount: rareCount,
      };
      wideScored.push(entry);

      // 严格精度门控（宁缺毋滥）：
      // (a) 命中原子知识点且分数达标，或 (b) 无原子知识点命中但共享 >=2 个高 IDF 稀缺医学词且总分高
      const passStrict = (rec.kp >= 5.2 && (rec.hasPrimary || rec.kp >= 10.0)) ||
        (rec.kp === 0 && rareCount >= 2 && rec.sub >= 13.5);
      if (passStrict) scored.push(entry);
    }

    scored.sort(cmpEntry);
    wideScored.sort(cmpEntry);

    const cleanScored = dedupeEntries(scored);
    const cleanWide = dedupeEntries(wideScored);

    const scoredZt = cleanScored.filter(function (e) { return e.isZt; });
    const wideZt = cleanWide.filter(function (e) { return e.isZt; });
    const itemsAll = cleanScored.slice(0, MAX_LOCAL_ITEMS);
    const itemsZhenti = scoredZt.slice(0, MAX_LOCAL_ITEMS);

    return {
      kpNames: qKps.map(function (cid) { return names[cid]; }).filter(Boolean),
      activeTag: '',
      itemsAll: itemsAll,
      itemsZhenti: itemsZhenti,
      wideAll: cleanWide.slice(0, 28),
      wideZhenti: wideZt.slice(0, 25),
      items: itemsAll,
      wideItems: cleanWide.slice(0, 28),
    };
  }

  /* ---------- AI 深度精筛（按范围隔离缓存，复用 DeepSeek Key） ---------- */
  function aiCacheKey(qid, scope) {
    const sc = scope === 'zhenti' ? 'zhenti' : 'all';
    return sc === 'zhenti' ? ('zr:' + qid) : ('zr:all:' + qid);
  }

  function getAiCache(qid, scope) {
    const sc = scope === 'zhenti' ? 'zhenti' : 'all';
    const rec = App.Store && App.Store.mem && App.Store.mem.aiCache && App.Store.mem.aiCache[aiCacheKey(qid, sc)];
    if (!rec || !rec.text) return null;
    try {
      const parsed = JSON.parse(rec.text);
      if (parsed && Array.isArray(parsed.items)) {
        if (!parsed.scope) parsed.scope = sc;
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  function setAiCache(qid, scope, obj) {
    if (!qid || !obj || !App.Store) return;
    const sc = scope === 'zhenti' ? 'zhenti' : 'all';
    App.Store.put('aiCache', {
      id: aiCacheKey(qid, sc),
      text: JSON.stringify(Object.assign({}, obj, { scope: sc })),
      updatedAt: Date.now(),
    });
  }

  function isFileBlocked() {
    if (window.AndroidBridge) return false;
    return location.protocol === 'file:';
  }

  async function callDeepSeekJson(messages, apiKey, signal) {
    const bodyStr = JSON.stringify({
      model: 'deepseek-chat',
      messages: messages,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      stream: false,
    });
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + apiKey,
    };

    if (window.AndroidBridge && AndroidBridge.httpPost) {
      const resStr = AndroidBridge.httpPost(AI_ENDPOINT, JSON.stringify(headers), bodyStr);
      const res = JSON.parse(resStr || '{}');
      if (res.status < 200 || res.status >= 300) {
        throw new Error('HTTP ' + res.status + ' ' + String(res.body || '').slice(0, 120));
      }
      const data = JSON.parse(res.body || '{}');
      return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    }

    const resp = await fetch(AI_ENDPOINT, {
      method: 'POST',
      headers: headers,
      body: bodyStr,
      signal: signal,
    });
    if (!resp.ok) {
      const errTxt = await resp.text().catch(function () { return ''; });
      throw new Error('HTTP ' + resp.status + ' ' + errTxt.slice(0, 120));
    }
    const data = await resp.json();
    return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
  }

  function sourceLabelOf(z) {
    if (!z) return '';
    if (isZhentiQ(z)) {
      return z.source || ((z.year ? (z.year + '年') : '真题') + (z.no ? ('#' + z.no) : ''));
    }
    return z.source || (App.shorten ? App.shorten(z.paper) : z.paper) || '模拟题';
  }

  async function runAiRefine(q, force) {
    if (!q) return;
    const scope = getScope();
    const curTag = STATE.activeTag || '';

    if (!force && !curTag) {
      const cached = getAiCache(q.id, scope);
      if (cached) {
        STATE.aiRes = cached;
        STATE.mode = 'ai';
        STATE.error = '';
        paint();
        return;
      }
    }
    if (isFileBlocked()) {
      STATE.error = '直接双击本地网页时无法联网，请在安卓 App 或通过「启动网页.bat」打开后使用 AI 深度精筛';
      STATE.mode = 'ai';
      paint();
      return;
    }
    const apiKey = App.AI && App.AI.getKey ? App.AI.getKey() : '';
    if (!apiKey) {
      STATE.error = '请先在右上角「设置」中填入 DeepSeek API Key，即可一键启用 AI 深度精筛';
      STATE.mode = 'ai';
      paint();
      return;
    }

    if (!STATE.localRes || STATE.localRes.activeTag !== curTag) {
      STATE.localRes = runLocalSearch(q, curTag);
    }
    const cands = scope === 'zhenti'
      ? (STATE.localRes.wideZhenti || []).slice(0, 25)
      : (STATE.localRes.wideAll || []).slice(0, 28);

    if (!cands.length) {
      STATE.aiRes = {
        scope: scope,
        tag: curTag,
        kpSummary: scope === 'zhenti' ? '未检索到相关候选真题' : '未检索到相关候选题目',
        items: [],
      };
      STATE.mode = 'ai';
      STATE.error = '';
      paint();
      return;
    }

    if (STATE.ctrl) {
      try { STATE.ctrl.abort(); } catch (e) {}
    }
    STATE.ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    STATE.busy = true;
    STATE.error = '';
    STATE.mode = 'ai';
    paint();

    const eff = App.effAnswer ? App.effAnswer(q) : (q.answer || []);
    let curDesc = '【当前题】\n科目：' + (q.subject || '') + '\n题干：' + String(q.stem || '').replace(/#_#/g, '___') + '\n';
    if (q.options && q.options.length) {
      curDesc += '选项：' + q.options.map(function (o) { return o.k + '.' + o.text; }).join(' ') + '\n';
    }
    if (eff && eff.length) curDesc += '参考答案：' + eff.join('') + '\n';
    if (curTag) curDesc += '聚焦考点标签：#' + curTag + '\n';

    const candLines = cands.map(function (c) {
      const z = c.q;
      const isZt = isZhentiQ(z);
      const kindTag = isZt ? '[真题]' : '[模拟]';
      const srcLbl = sourceLabelOf(z);
      const zEff = App.effAnswer ? App.effAnswer(z) : (z.answer || []);
      let ansOpt = '';
      if (z.type === 'fill') {
        ansOpt = (z.blanks && z.blanks.length) ? ('填空:' + z.blanks.slice(0, 4).join('/')) : '填空题';
      } else if (zEff && zEff.length && z.options && z.options.length) {
        ansOpt = z.options.filter(function (o) { return zEff.indexOf(o.k) >= 0; })
          .map(function (o) { return o.k + '.' + o.text; }).join(' / ');
      } else {
        ansOpt = '暂无答案';
      }
      const stemClip = String(z.stem || '').replace(/#_#/g, '___').replace(/\s+/g, ' ').slice(0, 110);
      return z.id + ' ' + kindTag + ' (' + srcLbl + ')：' + stemClip + ' [答案:' + ansOpt + ']';
    }).join('\n');

    const sysPrompt = scope === 'zhenti'
      ? [
          '你是 306 西医综合考研命题研究专家。任务：从候选历年真题中，严格筛选出与【当前题】考查「完全相同或高度孪生的细分知识点（微考点）」的真题。',
          '铁律：必须精确到具体知识点（例如同考“主动脉瓣狭窄杂音/机制”或同考“呋塞米抑制NKCC2”），严禁把仅属于同一大章节但考不同病种/不同机制的题目选进来！宁缺毋滥，若无真正同知识点真题则返回空数组。',
          '严格输出 JSON：{"kp":"1~2个极简精准微考点名","items":[{"id":"候选真题id","rel":"15~32字说明两题考点关联或考法演变"}]}，最多选 8 题，按精准度从高到低、同精准度按年份由新到旧排序。',
        ].join('\n')
      : [
          '你是 306 西医综合考研命题研究专家。任务：从候选题目（含 [真题] 与 [模拟]）中，严格筛选出与【当前题】考查「完全相同或高度孪生的细分知识点（微考点）」的题目。',
          '铁律：必须精确到具体知识点（例如同考“主动脉瓣狭窄杂音/机制”或同考“呋塞米抑制NKCC2”），严禁把仅属于同一大章节但考不同病种/不同机制的题目选进来！宁缺毋滥，若无真正同知识点题目则返回空数组。',
          '严格输出 JSON：{"kp":"1~2个极简精准微考点名","items":[{"id":"候选题目id","rel":"15~32字说明两题考点关联或考法演变"}]}，最多选 10 题，按精准度从高到低排序；同一精准度下 [真题] 优先排在 [模拟] 之前，[真题] 按年份由新到旧排序。',
        ].join('\n');

    const userPrompt = curDesc + (scope === 'zhenti' ? '\n【候选近20年真题】\n' : '\n【候选真题与模拟题】\n') + candLines;

    try {
      const content = await callDeepSeekJson(
        [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: userPrompt },
        ],
        apiKey,
        STATE.ctrl ? STATE.ctrl.signal : undefined
      );
      if (STATE.qid !== q.id || getScope() !== scope || STATE.activeTag !== curTag) return;
      const jsonMatch = String(content || '').match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : content);
      const validIds = {};
      cands.forEach(function (c) { validIds[c.q.id] = true; });
      const cleanItems = [];
      const seen = {};
      (Array.isArray(parsed.items) ? parsed.items : []).forEach(function (it) {
        if (!it || !it.id || !validIds[it.id] || seen[it.id]) return;
        const zq = App.Pool && App.Pool.byId ? App.Pool.byId[it.id] : null;
        if (!zq || isSameQ(q, zq)) return;
        if (scope === 'zhenti' && !isZhentiQ(zq)) return;
        if (cleanItems.some(function (prev) {
          const pq = App.Pool && App.Pool.byId ? App.Pool.byId[prev.id] : null;
          return pq && isSameQ(pq, zq);
        })) return;
        seen[it.id] = true;
        cleanItems.push({ id: it.id, rel: String(it.rel || '').trim() });
      });
      const result = {
        scope: scope,
        tag: curTag,
        kpSummary: String(parsed.kp || '').trim(),
        items: cleanItems.slice(0, scope === 'zhenti' ? 8 : 10),
      };
      if (!curTag) {
        setAiCache(q.id, scope, result);
      }
      STATE.aiRes = result;
      STATE.busy = false;
      STATE.error = '';
      refreshBtn(q);
      paint();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (STATE.qid !== q.id || getScope() !== scope) return;
      STATE.busy = false;
      STATE.error = (err && err.message) ? err.message : '网络请求失败';
      paint();
    }
  }

  /* ---------- UI 渲染与卡片内联自测 ---------- */
  function boxEl() {
    return document.getElementById('zrInline');
  }

  function refreshBtn(q) {
    const btn = document.getElementById('zhentiBtn');
    if (!btn || !q) return;
    const isOn = STATE.open && STATE.qid === q.id;
    const hasAi = !!(getAiCache(q.id, getScope()));
    btn.classList.toggle('on', isOn);
    btn.classList.toggle('has-cache', hasAi);
  }

  function getCardState(zid) {
    if (!STATE.cardState[zid]) {
      STATE.cardState[zid] = { revealed: false, sel: [], graded: false };
    }
    return STATE.cardState[zid];
  }

  function renderCard(entry, isAi) {
    const z = entry.q;
    const cs = getCardState(z.id);
    const isZt = isZhentiQ(z);
    const isFill = z.type === 'fill';
    const isFav = !!(App.Store && App.Store.mem && App.Store.mem.fav && App.Store.mem.fav[z.id]);
    const eff = App.effAnswer ? App.effAnswer(z) : (z.answer || []);
    const hasEff = !!(eff && eff.length);
    const ans = hasEff ? eff : [];

    const card = App.el('div', 'zr-card' + (isZt ? ' is-zt' : ' is-mk'));

    // 卡片顶栏：真题/模拟徽章 + 来源 + 题型 + 科目 + 命中考点 + 操作按钮
    const head = App.el('div', 'zr-card-hd');
    const left = App.el('div', 'zr-card-meta');

    left.appendChild(App.el('span', 'zr-kind ' + (isZt ? 'zt' : 'mk'), isZt ? '真题' : '模拟'));

    const srcLbl = sourceLabelOf(z);
    const srcEl = App.el('span', 'zr-src' + (isZt ? '' : ' mk'), App.esc(srcLbl));
    srcEl.title = isZt ? srcLbl : (z.paper || srcLbl);
    left.appendChild(srcEl);

    const typeLbl = isFill ? '填空' : (z.type === 'multi' ? '多选' : (z.shared ? 'B型单选' : '单选'));
    const typeCls = 'zr-type' + (z.type === 'multi' ? ' multi' : (isFill ? ' fill' : ''));
    left.appendChild(App.el('span', typeCls, typeLbl));

    if (z.subject) left.appendChild(App.el('span', 'zr-subj', App.esc(z.subject)));
    if (!isAi && entry.hitKps && entry.hitKps.length) {
      left.appendChild(App.el('span', 'zr-hit-kp', App.esc(entry.hitKps[0])));
    }
    head.appendChild(left);

    const acts = App.el('div', 'zr-card-acts');
    const favBtn = App.el('button', 'zr-act-btn' + (isFav ? ' fav-on' : ''), isFav ? '★ 已收藏' : '☆ 收藏');
    favBtn.type = 'button';
    favBtn.onclick = function () {
      const nowFav = App.Store.toggleFav(z.id);
      favBtn.classList.toggle('fav-on', nowFav);
      favBtn.textContent = nowFav ? '★ 已收藏' : '☆ 收藏';
    };
    acts.appendChild(favBtn);

    const goBtn = App.el('button', 'zr-act-btn pri', '跳转刷此题');
    goBtn.type = 'button';
    goBtn.onclick = function () {
      if (App.enterSingleQuestion) App.enterSingleQuestion(z.id, '题目检索');
    };
    acts.appendChild(goBtn);
    head.appendChild(acts);
    card.appendChild(head);

    // AI 精筛关联说明
    if (isAi && entry.rel) {
      card.appendChild(App.el('div', 'zr-rel', '<b>考点关联：</b>' + App.esc(entry.rel)));
    }

    // 病例资料（若有）+ 题干
    let askText = String(z.stem || '');
    if (z.case && askText.indexOf(z.case) === 0) {
      const rest = askText.slice(z.case.length).trim();
      if (rest) {
        card.appendChild(App.el('div', 'zr-case', '<span class="zr-case-lbl">病例</span>' + App.esc(z.case)));
        askText = rest;
      }
    }
    if (isFill) {
      let fillStem = askText.replace(/#_#/g, '（___）');
      if (fillStem.length > 260) fillStem = fillStem.slice(0, 260) + '…';
      card.appendChild(App.el('div', 'zr-stem fill', App.esc(fillStem)));
    } else {
      card.appendChild(App.el('div', 'zr-stem', App.esc(askText)));
    }

    // 填空题：无选项区，底部提示「填空题 · 跳转作答」（若有标准填空答案可按需展开）
    if (isFill) {
      const blanks = (z.blanks && z.blanks.length) ? z.blanks : (hasEff ? ans : []);
      if (cs.revealed && blanks.length) {
        const listHtml = blanks.map(function (b, idx) {
          return '<b>' + (idx + 1) + '.</b> ' + App.esc(b);
        }).join('　');
        card.appendChild(App.el('div', 'zr-fill-ans', listHtml));
      }
      const foot = App.el('div', 'zr-card-foot');
      if (blanks.length) {
        const ansBtn = App.el('button', 'zr-ans-btn', cs.revealed ? '隐藏答案' : '查看参考答案');
        ansBtn.type = 'button';
        ansBtn.onclick = function () {
          cs.revealed = !cs.revealed;
          paint();
        };
        foot.appendChild(ansBtn);
      }
      foot.appendChild(App.el('span', 'zr-hint', '填空题 · 跳转作答'));
      card.appendChild(foot);
      return card;
    }

    // 选择题选项区
    if (z.options && z.options.length) {
      const optsBox = App.el('div', 'zr-opts');
      z.options.forEach(function (o) {
        const isRight = hasEff && ans.indexOf(o.k) >= 0;
        const isPicked = cs.sel.indexOf(o.k) >= 0;
        let cls = 'zr-opt';
        if (hasEff && (cs.revealed || cs.graded)) {
          if (isRight) cls += ' ok';
          else if (isPicked) cls += ' bad';
        } else if (isPicked) {
          cls += ' picked';
        }
        const b = App.el('button', cls, '<span class="k">' + App.esc(o.k) + '</span><span class="t">' + App.esc(o.text) + '</span>');
        b.type = 'button';
        b.onclick = function () {
          if (!hasEff) {
            App.toast('本题暂无参考答案，点「跳转刷此题」可录答案或 AI 解析');
            return;
          }
          if (cs.graded || cs.revealed) return;
          if (z.type === 'multi') {
            const idx = cs.sel.indexOf(o.k);
            if (idx >= 0) cs.sel.splice(idx, 1);
            else cs.sel.push(o.k);
            paint();
          } else {
            cs.sel = [o.k];
            cs.graded = true;
            cs.revealed = true;
            paint();
          }
        };
        optsBox.appendChild(b);
      });
      card.appendChild(optsBox);
    }

    // 底部自测/查看答案栏
    const foot = App.el('div', 'zr-card-foot');
    if (!hasEff) {
      foot.appendChild(App.el('span', 'zr-hint warn', '暂无参考答案 · 跳转后可录答案或 AI 解析'));
      card.appendChild(foot);
      return card;
    }

    if (z.type === 'multi' && !cs.graded && !cs.revealed) {
      const checkBtn = App.el('button', 'zr-ans-btn pri', '核对多选');
      checkBtn.type = 'button';
      checkBtn.onclick = function () {
        if (!cs.sel.length) { App.toast('请先点选选项，或直接点「查看答案」'); return; }
        cs.graded = true;
        cs.revealed = true;
        paint();
      };
      foot.appendChild(checkBtn);
    }

    const ansBtn = App.el('button', 'zr-ans-btn', cs.revealed ? '隐藏答案' : '查看答案');
    ansBtn.type = 'button';
    ansBtn.onclick = function () {
      cs.revealed = !cs.revealed;
      if (!cs.revealed) {
        cs.graded = false;
        cs.sel = [];
      }
      paint();
    };
    foot.appendChild(ansBtn);

    if (cs.revealed) {
      const isCustom = !z.hasAnswer;
      let verdictTxt = (isCustom ? '自录答案：' : '标准答案：') + ans.join('');
      let verdictCls = 'zr-ans-tag';
      if (cs.graded && cs.sel.length) {
        const sortedSel = cs.sel.slice().sort().join('');
        const sortedAns = ans.slice().sort().join('');
        if (sortedSel === sortedAns) {
          verdictTxt = '✓ 自测正确 · 答案 ' + ans.join('');
          verdictCls += ' ok';
        } else {
          verdictTxt = '✗ 你选 ' + sortedSel + ' · 正确答案 ' + ans.join('');
          verdictCls += ' bad';
        }
      }
      foot.appendChild(App.el('span', verdictCls, App.esc(verdictTxt)));
    } else {
      foot.appendChild(App.el('span', 'zr-hint', '可直接点选选项自测'));
    }

    card.appendChild(foot);
    return card;
  }

  function switchScope(q, nextScope) {
    const curScope = getScope();
    if (curScope === nextScope) return;
    setScope(nextScope);
    STATE.expanded = false;
    STATE.error = '';
    if (STATE.busy && STATE.ctrl) {
      try { STATE.ctrl.abort(); } catch (e) {}
      STATE.busy = false;
    }
    // 切换范围时绝不复用另一范围的 AI 缓存结果
    if (STATE.mode === 'ai') {
      const cached = (!STATE.activeTag && q) ? getAiCache(q.id, nextScope) : null;
      if (cached) {
        STATE.aiRes = cached;
      } else {
        STATE.aiRes = null;
        STATE.mode = 'local';
      }
    } else if (q) {
      STATE.aiRes = !STATE.activeTag ? getAiCache(q.id, nextScope) : null;
    }
    paint();
  }

  function paint() {
    const box = boxEl();
    const q = App.Pool && App.Pool.state && App.Pool.state.cur;
    if (!box) return;
    refreshBtn(q);

    if (!STATE.open || !q || STATE.qid !== q.id) {
      box.classList.remove('on');
      box.innerHTML = '';
      return;
    }

    box.classList.add('on');
    box.innerHTML = '';

    const scope = getScope();
    const localRes = STATE.localRes || { kpNames: [], activeTag: '', itemsAll: [], itemsZhenti: [], wideAll: [], wideZhenti: [] };
    const localAll = localRes.itemsAll || [];
    const localZt = localRes.itemsZhenti || [];
    const aiMatchesScope = !!(STATE.aiRes && STATE.aiRes.scope === scope && (STATE.aiRes.tag || '') === (STATE.activeTag || ''));
    const isAiView = STATE.mode === 'ai' && (STATE.busy || STATE.error || aiMatchesScope);
    const hasAiCached = !STATE.activeTag && !!getAiCache(q.id, scope);

    // 顶栏
    const head = App.el('div', 'zr-head');
    const hLeft = App.el('div', 'zr-head-left');
    hLeft.appendChild(App.el(
      'span',
      'zr-badge' + (isAiView ? ' ai' : ''),
      isAiView
        ? (scope === 'zhenti' ? 'AI 精筛真题' : 'AI 深度精筛')
        : (scope === 'zhenti' ? '历年真题检索' : '同考点题目检索')
    ));

    let displayItems = [];
    if (isAiView && aiMatchesScope) {
      const rawAi = (STATE.aiRes.items || []).map(function (it) {
        const zq = App.Pool.byId[it.id];
        if (!zq || isSameQ(q, zq)) return null;
        if (scope === 'zhenti' && !isZhentiQ(zq)) return null;
        return { q: zq, rel: it.rel || '' };
      }).filter(Boolean);
      for (let i = 0; i < rawAi.length; i++) {
        const cur = rawAi[i];
        if (!displayItems.some(function (prev) { return isSameQ(prev.q, cur.q); })) {
          displayItems.push(cur);
        }
      }
    } else {
      displayItems = scope === 'zhenti' ? localZt : localAll;
    }

    // 范围切换胶囊：全部 / 只看真题（持久化）
    const scopeSeg = App.el('div', 'zr-scope-seg');
    scopeSeg.setAttribute('role', 'tablist');
    scopeSeg.setAttribute('aria-label', '检索范围');
    [
      ['all', isAiView ? '全部' : ('全部 (' + localAll.length + ')')],
      ['zhenti', isAiView ? '只看真题' : ('只看真题 (' + localZt.length + ')')],
    ].forEach(function (pair) {
      const val = pair[0];
      const lbl = pair[1];
      const sb = App.el('button', 'zr-scope-btn' + (scope === val ? ' on' : ''), lbl);
      sb.type = 'button';
      sb.setAttribute('role', 'tab');
      sb.setAttribute('aria-selected', scope === val ? 'true' : 'false');
      sb.onclick = function () { switchScope(q, val); };
      scopeSeg.appendChild(sb);
    });
    hLeft.appendChild(scopeSeg);

    if (!STATE.busy && isAiView) {
      hLeft.appendChild(App.el('span', 'zr-cnt-badge', '命中 ' + displayItems.length + ' 题'));
    }
    head.appendChild(hLeft);

    const hActs = App.el('div', 'zr-head-acts');
    if (isAiView && !STATE.busy) {
      const swLocal = App.el('button', 'ai-mini-btn', '看离线结果');
      swLocal.type = 'button';
      swLocal.onclick = function () { STATE.mode = 'local'; STATE.error = ''; paint(); };
      hActs.appendChild(swLocal);

      const reAi = App.el('button', 'ai-mini-btn', '重新精筛');
      reAi.type = 'button';
      reAi.onclick = function () { runAiRefine(q, true); };
      hActs.appendChild(reAi);
    } else if (!STATE.busy) {
      const aiGo = App.el('button', 'ai-mini-btn zr-ai-trigger', hasAiCached ? '查看 AI 精筛' : 'AI 深度精筛');
      aiGo.type = 'button';
      aiGo.title = '调用 DeepSeek 语义剔除干扰题并解释考点演变（按当前范围自动缓存）';
      aiGo.onclick = function () { runAiRefine(q, false); };
      hActs.appendChild(aiGo);
    }

    const closeBtn = App.el('button', 'ai-mini-btn', '收起');
    closeBtn.type = 'button';
    closeBtn.onclick = function () { close(); };
    hActs.appendChild(closeBtn);
    head.appendChild(hActs);
    box.appendChild(head);

    // 未作答轻剧透提示
    const S = App.Pool.state;
    if (!S.locked && !S.recite) {
      box.appendChild(App.el('div', 'zr-spoiler', '提示：当前题尚未作答，查看同考点题目可能会提示本题思路'));
    }

    // 标签筛选条 / 命中的细粒度知识点标签行 + 专题连刷按钮
    const kpLabels = (isAiView && aiMatchesScope && STATE.aiRes.kpSummary)
      ? [STATE.aiRes.kpSummary]
      : (localRes.kpNames || []);
    if (STATE.activeTag || kpLabels.length || displayItems.length >= 2) {
      const kpRow = App.el('div', 'zr-kp-row');
      if (STATE.activeTag) {
        const tagPill = App.el(
          'button',
          'zr-tag-filter',
          '<span>按标签：#' + App.esc(STATE.activeTag) + '</span><span class="zr-tag-x" aria-hidden="true">×</span>'
        );
        tagPill.id = 'zrClearTag';
        tagPill.type = 'button';
        tagPill.title = '清除标签筛选，恢复默认同考点题目检索';
        tagPill.onclick = function () {
          STATE.activeTag = '';
          STATE.expanded = false;
          STATE.mode = 'local';
          STATE.error = '';
          STATE.aiRes = getAiCache(q.id, getScope());
          STATE.localRes = runLocalSearch(q, '');
          paint();
        };
        kpRow.appendChild(tagPill);
      } else if (kpLabels.length) {
        kpRow.appendChild(App.el('span', 'zr-kp-lbl', '精确考点'));
        kpLabels.forEach(function (name) {
          kpRow.appendChild(App.el('span', 'zr-kp-pill', App.esc(name)));
        });
      }
      if (!STATE.busy && displayItems.length >= 2 && App.enterTopicDrill) {
        const drillText = scope === 'zhenti'
          ? ('连刷这 ' + displayItems.length + ' 道真题')
          : ('连刷这 ' + displayItems.length + ' 题');
        const drillBtn = App.el('button', 'zr-drill-btn', drillText);
        drillBtn.type = 'button';
        drillBtn.onclick = function () {
          const baseLbl = STATE.activeTag ? ('#' + STATE.activeTag) : (kpLabels[0] || '同考点');
          App.enterTopicDrill({
            label: baseLbl + (scope === 'zhenti' ? ' · 真题' : ' · 同考点'),
            tags: STATE.activeTag ? [STATE.activeTag] : kpLabels,
            ids: displayItems.map(function (x) { return x.q.id; }),
            sourceQid: q.id,
          });
        };
        kpRow.appendChild(drillBtn);
      }
      box.appendChild(kpRow);
    }

    // 加载态 / 错误态
    if (STATE.busy) {
      const loadingTxt = scope === 'zhenti'
        ? '正在调用 DeepSeek 按微考点深度筛查历年真题…'
        : '正在调用 DeepSeek 按微考点深度筛查真题与模拟题…';
      const loading = App.el('div', 'zr-empty', loadingTxt);
      const stopBtn = App.el('button', 'btn sm', '取消');
      stopBtn.type = 'button';
      stopBtn.style.marginTop = '10px';
      stopBtn.onclick = function () {
        if (STATE.ctrl) { try { STATE.ctrl.abort(); } catch (e) {} }
        STATE.busy = false;
        STATE.mode = 'local';
        paint();
      };
      loading.appendChild(document.createElement('br'));
      loading.appendChild(stopBtn);
      box.appendChild(loading);
      return;
    }

    if (STATE.error && isAiView) {
      const errEl = App.el('div', 'zr-err', 'AI 深度精筛失败：' + App.esc(STATE.error));
      box.appendChild(errEl);
      return;
    }

    // 空状态（宁缺毋滥）
    if (!displayItems.length) {
      let emptyTitle = '';
      if (STATE.activeTag) {
        emptyTitle = scope === 'zhenti'
          ? ('近 20 年真题中未检出包含「#' + App.esc(STATE.activeTag) + '」的题目')
          : ('题库中未检出与「#' + App.esc(STATE.activeTag) + '」匹配的题目');
      } else {
        emptyTitle = scope === 'zhenti'
          ? '近 20 年（2007–2026）306 真题中未检出高度吻合该细分知识点的题目'
          : '题库（真题 + 模拟题）中未检出高度吻合该细分知识点的题目';
      }
      const empty = App.el(
        'div',
        'zr-empty',
        emptyTitle + '<br><span class="zr-empty-sub">坚持宁缺毋滥，绝不以同章节无关题凑数</span>'
      );

      const emptyActs = App.el('div', 'zr-empty-acts');
      if (scope === 'zhenti' && localAll.length > 0) {
        const swAll = App.el('button', 'btn sm pri', '切换到「全部」查看模拟题 (' + localAll.length + ')');
        swAll.type = 'button';
        swAll.onclick = function () { switchScope(q, 'all'); };
        emptyActs.appendChild(swAll);
      }
      const widePool = scope === 'zhenti' ? (localRes.wideZhenti || []) : (localRes.wideAll || []);
      if (!isAiView && widePool.length > 0) {
        const tryAi = App.el('button', 'btn sm' + (emptyActs.childNodes.length ? '' : ' pri'), '试试 AI 深度精筛');
        tryAi.type = 'button';
        tryAi.onclick = function () { runAiRefine(q, false); };
        emptyActs.appendChild(tryAi);
      }
      if (emptyActs.childNodes.length) {
        empty.appendChild(emptyActs);
      }
      box.appendChild(empty);
      return;
    }

    // 渲染题目卡片列表（默认展示前 8 题，可展开更多）
    const limit = STATE.expanded ? displayItems.length : Math.min(8, displayItems.length);
    const listWrap = App.el('div', 'zr-list');
    for (let i = 0; i < limit; i++) {
      listWrap.appendChild(renderCard(displayItems[i], isAiView));
    }
    box.appendChild(listWrap);

    if (displayItems.length > 8) {
      const moreBtn = App.el(
        'button',
        'zr-more-btn',
        STATE.expanded ? '收起多余题目' : ('展开其余 ' + (displayItems.length - 8) + ' 道同考点题目')
      );
      moreBtn.type = 'button';
      moreBtn.onclick = function () {
        STATE.expanded = !STATE.expanded;
        paint();
      };
      box.appendChild(moreBtn);
    }
  }

  function scrollPanelIntoView() {
    const box = boxEl();
    if (!box) return;
    setTimeout(function () {
      try { box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
    }, 40);
  }

  function close() {
    if (!STATE.open && !STATE.busy) return;
    if (STATE.ctrl) { try { STATE.ctrl.abort(); } catch (e) {} }
    STATE.busy = false;
    STATE.open = false;
    paint();
  }

  function open(q) {
    if (!q) q = App.Pool && App.Pool.state && App.Pool.state.cur;
    if (!q) return;
    if (App.AI && App.AI.close) App.AI.close();

    if (STATE.qid !== q.id) {
      if (STATE.ctrl) { try { STATE.ctrl.abort(); } catch (e) {} }
      STATE.qid = q.id;
      STATE.cardState = {};
    }
    STATE.activeTag = '';
    STATE.expanded = false;
    STATE.busy = false;
    STATE.error = '';
    STATE.mode = 'local';
    STATE.aiRes = getAiCache(q.id, getScope());
    STATE.localRes = runLocalSearch(q, '');
    STATE.open = true;
    paint();
    scrollPanelIntoView();
  }

  function openWithTag(q, tag) {
    if (!q) q = App.Pool && App.Pool.state && App.Pool.state.cur;
    if (!q) return;
    const cleanTag = String(tag || '').replace(/^[#＃]+/, '').trim();
    if (!cleanTag) {
      open(q);
      return;
    }
    if (App.AI && App.AI.close) App.AI.close();

    if (STATE.qid !== q.id) {
      if (STATE.ctrl) { try { STATE.ctrl.abort(); } catch (e) {} }
      STATE.qid = q.id;
      STATE.cardState = {};
    }
    STATE.activeTag = cleanTag;
    STATE.expanded = false;
    STATE.busy = false;
    STATE.error = '';
    STATE.mode = 'local';
    STATE.aiRes = null;
    STATE.localRes = runLocalSearch(q, cleanTag);
    STATE.open = true;
    paint();
    scrollPanelIntoView();
  }

  function toggle(q) {
    if (!q) q = App.Pool && App.Pool.state && App.Pool.state.cur;
    if (!q) return;
    if (STATE.open && STATE.qid === q.id) {
      close();
      return;
    }
    open(q);
  }

  function restore(q) {
    if (!q) return;
    if (STATE.qid !== q.id) {
      if (STATE.ctrl) { try { STATE.ctrl.abort(); } catch (e) {} }
      STATE.qid = q.id;
      STATE.open = false;
      STATE.activeTag = '';
      STATE.busy = false;
      STATE.error = '';
      STATE.expanded = false;
      STATE.localRes = null;
      STATE.aiRes = getAiCache(q.id, getScope());
      STATE.mode = 'local';
      STATE.cardState = {};
    }
    refreshBtn(q);
    paint();
  }

  App.ZhentiSearch = {
    toggle: toggle,
    open: open,
    openWithTag: openWithTag,
    close: close,
    restore: restore,
    searchLocal: runLocalSearch,
  };
})(window.TTSX = window.TTSX || {});
