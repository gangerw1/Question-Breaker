(function (App) {
  'use strict';

  /**
   * 自由格式整卷答案解析器，支持：
   * 1) 区间连续/分隔格式：1-5 ABCDE、136——140 ABCD AC BCD AD ABC、136-165 跨行空格/顿号/逗号/斜杠分隔
   * 2) 题号配对与起始题号顺延：1.A、136.ABCD、137、(A,C,D)、138.【答案】BD、136: AB ACD BD ...
   * 3) Word/PDF 答案表格粘贴：上一行题号列 + 下一行对应单选/多选答案列
   * 4) 纯答案与混合序列：单选连续/5题分组 + 多选空格/换行分隔、仅粘贴本卷多选段、区间+无题号混合录入
   */
  function detectOnlyMultiHeader(raw) {
    const s = String(raw || '');
    const hasMultiHdr = /(?:X\s*型|多\s*项?\s*选)/i.test(s);
    const hasSingleHdr = /(?:[AB]\s*\d?\s*型|单\s*项?\s*选)/i.test(s);
    return hasMultiHdr && !hasSingleHdr;
  }

  function normalizeBatchInput(raw) {
    return String(raw || '')
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g, '')
      .replace(/[\uFF01-\uFF5E]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
      .replace(/[\u24B6-\u24BA]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0x24B6 + 65); })
      .replace(/[\u24D0-\u24D4]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0x24D0 + 65); })
      .replace(/[\u2460-\u2473]/g, function (ch) { return ' ' + (ch.charCodeAt(0) - 0x2460 + 1) + '.'; })
      .replace(/[\u00A0\u3000]/g, ' ')
      .toUpperCase()
      .replace(/(?:[\[【(]\s*(?:解析|详解|分析|考点|点拨|说明)\s*[\]】)]|(?:解析|详解|考点还原)\s*[:=])(?:(?!\s+\d{1,4}\s*(?:小?题\s*)?[.。、:)\]]\s*[([【]*[A-E])[^\r\n])*/g, ' ')
      .replace(/[(（\[【]\s*(?:[ABX]\s*\d?\s*型(?:选择|单选|多选)?题?|(?:单|多)项?选(?:择?题|择)?)\s*[)）\]】]/g, ' ')
      .replace(/(?:[一二三四五六七八九十]+[、.\s]+)?[ABX]\s*\d?(?:\s*[/、,~—–-]\s*[ABX]\s*\d?)*\s*型(?:选择|单选|多选)?题/g, '\n')
      .replace(/(?:^|[\r\n])[ \t]*(?:[一二三四五六七八九十]+[、.\s]+)?[ABX]\s*型(?![A-Z])/g, '\n')
      .replace(/(?:[一二三四五六七八九十]+[、.\s]+)?(?:单|多)项?选(?:择?题|择)?/g, '\n')
      .replace(/[,;，；\s]*(?:每小?题\s*\d+(?:\.\d+)?\s*分|共\s*\d+(?:\.\d+)?\s*分)/g, ' ')
      .replace(/第\s*(\d+(?:\s*(?:[-~—–－至到]+|\.{2,}|…+)\s*\d+)?)\s*小?题/g, '$1 ')
      .replace(/[\[【(]*\s*(?:标准|参考|正确|本题)?答案\s*[\]】)]*\s*[:=是为]?\s*/g, ' ')
      .replace(/全\s*选/g, ' ABCDE ')
      .replace(/(?:故|应)?选(?=[ \t([【]*[A-E])/g, ' ')
      .replace(/([A-E])[ \t]*[和与及][ \t]*(?=[A-E])/g, '$1,');
  }

  function stripAnsPunct(s) {
    return String(s || '').replace(/[,，、+&·.()\[\]【】]/g, '');
  }

  function hasDistinctLetters(s) {
    const seen = {};
    for (let i = 0; i < s.length; i++) {
      if (seen[s[i]]) return false;
      seen[s[i]] = true;
    }
    return true;
  }

  function isStrictlyAscendingAE(s) {
    if (!s || s.length < 1 || s.length > 5) return false;
    for (let i = 1; i < s.length; i++) {
      if (s.charCodeAt(i) <= s.charCodeAt(i - 1)) return false;
    }
    return true;
  }

  function isValidMultiToken(tok, q) {
    if (!tok || !/^[A-E]+$/.test(tok)) return false;
    const maxK = Math.max(4, (q && q.options && q.options.length) ? q.options.length : 4);
    if (tok.length > maxK && !hasDistinctLetters(tok)) return false;
    if (tok.length >= 4 && !hasDistinctLetters(tok)) return false;
    return true;
  }

  /**
   * 将一段纯答案文本切分为按题排列的字母组（如 ['ABCD', 'AC', 'BCD']）。
   * 自动区分题内分隔（"A,B  A,C,D" / "A, B / C, D"）与题间分隔（"AB、ACD、BD" 或跨行列表）；
   * 若文本含非答案杂字或数字则返回 null。
   */
  function tokenizeAnswerBlock(str, hintCount, allMultiHint) {
    const body = String(str || '')
      .replace(/^[ \t:：.。、,，;；()\[\]【】\-—–~=]+|[ \t.。、,，;；!！?？()\[\]【】]+$/g, '')
      .trim();
    if (!body || !/[A-E]/.test(body) || /\d/.test(body)) return null;

    // 1) 若存在显式强题间分隔符（/ ; ； | # 或多行且每行一题），优先尝试按强分隔切分
    if (/[\/;；|#\r\n]/.test(body)) {
      const strongRaw = body.split(/[\/;；|#\r\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
      const strongTokens = [];
      let strongValid = strongRaw.length > 0;
      for (let i = 0; i < strongRaw.length; i++) {
        const piece = strongRaw[i].replace(/^[ \t:：.。、()\[\]【】]+|[ \t.。!！?？()\[\]【】]+$/g, '').trim();
        if (!piece) continue;
        const subWs = piece.split(/[\s,，、]+/).map(stripAnsPunct).filter(Boolean);
        if (!subWs.length || !subWs.every(function (p) { return /^[A-E]+$/.test(p); })) {
          strongValid = false;
          break;
        }
        if (subWs.length === 1) {
          strongTokens.push(subWs[0]);
        } else if (subWs.every(function (p) { return p.length === 1; }) && hasDistinctLetters(subWs.join(''))) {
          strongTokens.push(subWs.join(''));
        } else {
          strongValid = false;
          break;
        }
      }
      if (strongValid && strongTokens.length && (!hintCount || strongTokens.length === hintCount || /[\/;；|#]/.test(body))) {
        if (!hintCount || strongTokens.length === hintCount || strongRaw.length > 1) {
          if (!(/\r|\n/.test(body) && !/[\/;；|#]/.test(body) && hintCount && strongTokens.length !== hintCount)) {
            return strongTokens;
          }
        }
      }
    }

    // 2) 按空白/强分隔切分为外层块，再智能判定块内逗号/顿号属于「题内选项分隔」还是「题间分隔」
    const chunks = body.split(/[\s\/;；|#]+/).filter(Boolean);
    if (!chunks.length) return null;
    const out = [];
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i].replace(/^[()\[\]【】]+|[.。!！?？()\[\]【】]+$/g, '');
      if (!c) continue;
      if (!/[,，、]/.test(c)) {
        const clean = stripAnsPunct(c);
        if (!/^[A-E]+$/.test(clean)) return null;
        out.push(clean);
      } else {
        const subs = c.split(/[,，、]+/).map(stripAnsPunct).filter(Boolean);
        if (!subs.length || !subs.every(function (p) { return /^[A-E]+$/.test(p); })) return null;
        const allSingleDistinct = subs.every(function (p) { return p.length === 1; }) && hasDistinctLetters(subs.join(''));
        if (!allSingleDistinct) {
          for (let j = 0; j < subs.length; j++) out.push(subs[j]);
        } else if (chunks.length > 1) {
          // 外层已有空格/换行分隔不同题（如 "A,B  A,C,D" 或 "AB, ACD"）
          out.push(subs.join(''));
        } else if (hintCount && subs.length === hintCount && !allMultiHint) {
          // 如单选区间 "1-3 A,B,C"
          for (let j = 0; j < subs.length; j++) out.push(subs[j]);
        } else {
          // 如单题多选 "A,B,C" 或多选区间正在输入第 1 题 "136-140 A,B,C"
          out.push(subs.join(''));
        }
      }
    }
    return out.length ? out : null;
  }

  /**
   * 按目标题目序列的题型对齐 token：
   * - token 数与题数相等时直接 1:1 映射
   * - 单选连续字母块（如 5 题一组 ABCDA 或 135 题连写）自动展开到连续单选槽位，多选题每 token 对应 1 题
   */
  function alignTokensToQuestions(tokens, targetQs, allowPartial) {
    if (!tokens || !tokens.length || !targetQs || !targetQs.length) return null;
    if (tokens.length === targetQs.length) {
      const direct = [];
      for (let i = 0; i < tokens.length; i++) {
        if (targetQs[i] && targetQs[i].type === 'multi' && !isValidMultiToken(tokens[i], targetQs[i])) {
          return null;
        }
        direct.push(tokens[i]);
      }
      return direct;
    }

    const expanded = [];
    let qi = 0;
    for (let ti = 0; ti < tokens.length; ti++) {
      if (qi >= targetQs.length) return null;
      const tok = tokens[ti];
      const q = targetQs[qi];
      if (!q || q.type !== 'multi') {
        if (tok.length === 1) {
          expanded.push(tok);
          qi++;
        } else {
          let singleRun = 0;
          while (qi + singleRun < targetQs.length && (!targetQs[qi + singleRun] || targetQs[qi + singleRun].type !== 'multi')) {
            singleRun++;
          }
          if (tok.length <= singleRun) {
            for (let c = 0; c < tok.length; c++) expanded.push(tok[c]);
            qi += tok.length;
          } else {
            return null;
          }
        }
      } else {
        if (!isValidMultiToken(tok, q)) return null;
        expanded.push(tok);
        qi++;
      }
    }

    if (expanded.length === targetQs.length) return expanded;
    if (allowPartial && expanded.length > 0 && expanded.length < targetQs.length) return expanded;
    return null;
  }

  function parseBatchText(raw, paperQuestions) {
    const qs = Array.isArray(paperQuestions) ? paperQuestions : [];
    const onlyMultiHdr = detectOnlyMultiHeader(raw);
    const text = normalizeBatchInput(raw);
    const bySeq = {};
    const byIdx = {};
    const byNo = {};
    const dupNo = {};
    const displayNos = [];
    const multiIdxs = [];
    let minSeq = Infinity;

    qs.forEach(function (q, idx) {
      const seq = q.seq || (idx + 1);
      if (bySeq[seq] === undefined) bySeq[seq] = idx;
      byIdx[idx + 1] = idx;
      if (q.no != null) {
        if (byNo[q.no] === undefined && !dupNo[q.no]) {
          byNo[q.no] = idx;
        } else {
          delete byNo[q.no];
          dupNo[q.no] = true;
        }
      }
      displayNos[idx] = seq;
      if (seq < minSeq) minSeq = seq;
      if (q.type === 'multi') multiIdxs.push(idx);
    });

    let useIdxMap = false;
    if (minSeq > 1 && qs.length > 0) {
      const nums = text.match(/\d+/g);
      if (nums && nums.length) {
        let hitsSeq = 0;
        let hitsIdx = 0;
        let hasBelowMin = false;
        let allInIdxRange = true;
        for (let i = 0; i < nums.length; i++) {
          const n = parseInt(nums[i], 10);
          if (bySeq[n] !== undefined) hitsSeq++;
          if (byIdx[n] !== undefined) hitsIdx++;
          if (n >= 1 && n < minSeq) hasBelowMin = true;
          if (n < 1 || n > qs.length) allInIdxRange = false;
        }
        if ((hasBelowMin && allInIdxRange) || (allInIdxRange && hitsIdx > hitsSeq)) {
          useIdxMap = true;
        }
      }
    }

    function resolveIdx(no) {
      const primary = useIdxMap ? byIdx[no] : bySeq[no];
      if (primary !== undefined) return primary;
      if (!useIdxMap && byNo[no] !== undefined) return byNo[no];
      return undefined;
    }

    const parsedByIdx = {}; // idx -> ['A', ...]
    const warnings = [];
    let firstMatchedTextPos = Infinity;
    let lastMatchedTextPos = -1;
    let firstMatchedQIdx = Infinity;
    let lastMatchedQIdx = -1;

    function recordMatchSpan(textStart, textEnd, qIdx) {
      if (textStart < firstMatchedTextPos) {
        firstMatchedTextPos = textStart;
        firstMatchedQIdx = qIdx;
      }
      if (textEnd >= lastMatchedTextPos) {
        lastMatchedTextPos = textEnd;
        if (qIdx > lastMatchedQIdx) lastMatchedQIdx = qIdx;
      } else if (qIdx > lastMatchedQIdx) {
        lastMatchedQIdx = qIdx;
      }
    }

    function cleanLetters(str, q) {
      const opts = (q && q.options) || [];
      const validKeys = new Set(opts.length ? opts.map(function (o) { return o.k; }) : ['A', 'B', 'C', 'D', 'E']);
      const arr = [];
      const seen = new Set();
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (validKeys.has(ch) && !seen.has(ch)) {
          seen.add(ch);
          arr.push(ch);
        }
      }
      return arr.sort();
    }

    function setParsedAnswer(qIdx, letterStr) {
      if (qIdx === undefined || !qs[qIdx]) return false;
      const ans = cleanLetters(letterStr, qs[qIdx]);
      if (ans.length) {
        parsedByIdx[qIdx] = ans;
        return true;
      }
      return false;
    }

    function blankSpan(src, s, e) {
      let mid = '';
      for (let i = s; i < e; i++) {
        const ch = src.charAt(i);
        mid += (ch === '\n' || ch === '\r') ? ch : ' ';
      }
      return src.slice(0, s) + mid + src.slice(e);
    }

    // 规则 T：识别 Word/PDF/Excel 双行答案表格（上一行题号列，下一行答案列）
    let matchedTable = false;
    const rawLines = text.split(/\r?\n/);
    let lineOffsets = [];
    let accOff = 0;
    for (let li = 0; li < rawLines.length; li++) {
      lineOffsets.push(accOff);
      accOff += rawLines[li].length + 1;
    }
    let workText = rawLines.join('\n');

    for (let li = 0; li < rawLines.length - 1; li++) {
      const numLine = rawLines[li].replace(/^[ \t|]+|[ \t|]+$/g, '');
      if (!/^\d+(?:[ \t|]+\d+)+$/.test(numLine)) continue;
      const rowNos = numLine.split(/[ \t|]+/).map(function (x) { return parseInt(x, 10); });
      if (rowNos.length < 2 || !rowNos.some(function (n) { return resolveIdx(n) !== undefined; })) continue;

      let nextLi = li + 1;
      while (nextLi < rawLines.length && !rawLines[nextLi].trim()) nextLi++;
      if (nextLi >= rawLines.length) break;

      const ansLine = rawLines[nextLi].replace(/^[ \t|]+|[ \t|]+$/g, '');
      const rawCells = ansLine.split(/[ \t|]+/).filter(Boolean);
      if (rawCells.length !== rowNos.length) continue;

      const cleanCells = [];
      let cellsOk = true;
      for (let ci = 0; ci < rawCells.length; ci++) {
        const st = stripAnsPunct(rawCells[ci]);
        if (!/^[A-E]+$/.test(st)) {
          cellsOk = false;
          break;
        }
        cleanCells.push(st);
      }
      if (!cellsOk) continue;

      matchedTable = true;
      const spanStart = lineOffsets[li];
      const spanEnd = lineOffsets[nextLi] + rawLines[nextLi].length;
      for (let ci = 0; ci < rowNos.length; ci++) {
        const qIdx = resolveIdx(rowNos[ci]);
        if (qIdx !== undefined && setParsedAnswer(qIdx, cleanCells[ci])) {
          recordMatchSpan(spanStart, spanEnd, qIdx);
        }
      }
      workText = blankSpan(workText, spanStart, spanEnd);
      li = nextLi;
    }

    // 规则 A：匹配区间格式 "1-5 ABCDE"、"136——140 ABCD AC BCD AD ABC" 或多行多选区间
    const maxRange = Math.max(50, qs.length);
    let matchedRange = false;
    const rangeHdrRe = /[([【]*(\d+)\s*(?:[-~—–－至到]+|\.{2,}|…+)\s*(\d+)(?:\s*小?题)?[ \t:：.。、()\[\]【】]*/g;
    const rangeHeaders = [];
    let rm;
    while ((rm = rangeHdrRe.exec(workText)) !== null) {
      const numPos = rm.index + rm[0].indexOf(rm[1]);
      if (numPos > 0 && /[A-Z\d\-]/.test(workText.charAt(numPos - 1))) continue;
      const s = parseInt(rm[1], 10), e = parseInt(rm[2], 10);
      const count = e - s + 1;
      if (count <= 0 || count > maxRange) continue;
      const targetIdxs = [];
      const targetQs = [];
      let hasAnyTarget = false;
      let hasMulti = false;
      let allMulti = true;
      for (let no = s; no <= e; no++) {
        const qIdx = resolveIdx(no);
        targetIdxs.push(qIdx);
        const qObj = qIdx !== undefined ? qs[qIdx] : null;
        targetQs.push(qObj);
        if (qObj) {
          hasAnyTarget = true;
          if (qObj.type === 'multi') hasMulti = true;
          else allMulti = false;
        }
      }
      if (!hasAnyTarget) continue;
      rangeHeaders.push({
        start: rm.index,
        hdrEnd: rm.index + rm[0].length,
        s: s,
        e: e,
        count: count,
        targetIdxs: targetIdxs,
        targetQs: targetQs,
        hasMulti: hasMulti,
        allMulti: allMulti && hasMulti,
      });
    }

    function tryResolveExactRange(txt, h) {
      const toks = tokenizeAnswerBlock(txt, h.count, h.allMulti);
      if (toks) {
        const aligned = alignTokensToQuestions(toks, h.targetQs, false);
        if (aligned && aligned.length === h.count) return aligned;
      }
      if (!h.hasMulti) {
        const compact = txt.replace(/[^A-E]/g, '');
        if (compact.length === h.count && !/\d/.test(txt)) return compact.split('');
      }
      return null;
    }

    const pairInlineStopRe = /\s+[([【]*\d{1,4}(?:\s*小?题)?[ \t:：.。、()\[\]【】\-—–~=>→]+[([【]*[A-E]/;

    for (let hi = 0; hi < rangeHeaders.length; hi++) {
      const h = rangeHeaders[hi];
      const limitEnd = (hi + 1 < rangeHeaders.length) ? rangeHeaders[hi + 1].start : workText.length;
      const windowStr = workText.slice(h.hdrEnd, limitEnd);

      const nlMatch = /\r?\n/.exec(windowStr);
      let firstLineRaw = nlMatch ? windowStr.slice(0, nlMatch.index) : windowStr;
      const pairStop = pairInlineStopRe.exec(firstLineRaw);
      if (pairStop) {
        firstLineRaw = firstLineRaw.slice(0, pairStop.index);
      }

      let accPayload = '';
      let consumedRelEnd = 0;
      let exactParts = null;

      if (/[A-E]/.test(firstLineRaw) && !/\d/.test(firstLineRaw)) {
        accPayload = firstLineRaw;
        consumedRelEnd = firstLineRaw.length;
        exactParts = tryResolveExactRange(accPayload, h);
      } else if (/\S/.test(firstLineRaw)) {
        // 同行紧跟非答案内容（如其他题号或说明），该区间仅作标题忽略
        continue;
      }

      if (!exactParts && nlMatch && (!pairStop)) {
        let cursor = nlMatch.index + nlMatch[0].length;
        while (cursor < windowStr.length) {
          const nextNl = /\r?\n/.exec(windowStr.slice(cursor));
          const lineLen = nextNl ? nextNl.index : (windowStr.length - cursor);
          const lineStr = windowStr.slice(cursor, cursor + lineLen);
          const trimmed = lineStr.trim();

          if (!trimmed) {
            if (!accPayload) {
              cursor += lineLen + (nextNl ? nextNl[0].length : 0);
              continue;
            }
            break;
          }

          const lineToks = tokenizeAnswerBlock(trimmed, 0, h.allMulti);
          if (!lineToks) break;

          const nextPayload = accPayload ? (accPayload + '\n' + lineStr) : lineStr;
          const nextEnd = cursor + lineLen;
          const tryExact = tryResolveExactRange(nextPayload, h);
          if (tryExact) {
            accPayload = nextPayload;
            consumedRelEnd = nextEnd;
            exactParts = tryExact;
            break;
          }

          // 若累计后已明显超过所需题数且上一状态已有内容，则不再吞入下一行
          const nextToks = tokenizeAnswerBlock(nextPayload, h.count, h.allMulti);
          if (accPayload && nextToks && nextToks.length > h.count) {
            break;
          }

          accPayload = nextPayload;
          consumedRelEnd = nextEnd;
          cursor += lineLen + (nextNl ? nextNl[0].length : 0);
        }
      }

      if (!/[A-E]/.test(accPayload)) continue;

      matchedRange = true;
      const absEnd = h.hdrEnd + consumedRelEnd;
      if (exactParts) {
        for (let i = 0; i < h.count; i++) {
          const qIdx = h.targetIdxs[i];
          if (qIdx !== undefined && setParsedAnswer(qIdx, exactParts[i])) {
            recordMatchSpan(h.start, absEnd, qIdx);
          }
        }
      } else {
        const toks = tokenizeAnswerBlock(accPayload, h.count, h.allMulti);
        const partial = toks ? alignTokensToQuestions(toks, h.targetQs, true) : null;
        const allowLiveMulti = partial && (!h.hasMulti || toks.length >= 2 || (toks.length === 1 && toks[0].length <= 5 && isValidMultiToken(toks[0], h.targetQs[0])));
        if (allowLiveMulti && partial.length < h.count) {
          for (let i = 0; i < partial.length; i++) {
            const qIdx = h.targetIdxs[i];
            if (qIdx !== undefined && setParsedAnswer(qIdx, partial[i])) {
              recordMatchSpan(h.start, absEnd, qIdx);
            }
          }
          warnings.push('区间 ' + h.s + '-' + h.e + ' 共 ' + h.count + ' 题，当前已识别前 ' + partial.length + ' 题答案');
        } else if (h.hasMulti) {
          if (toks && toks.length > h.count) {
            warnings.push('区间 ' + h.s + '-' + h.e + ' 识别到 ' + toks.length + ' 组答案，超出区间题数(' + h.count + ')，请核对分隔符');
          } else {
            warnings.push('区间 ' + h.s + '-' + h.e + ' 含多选题，请用空格、顿号或斜杠分隔每题答案（共 ' + h.count + ' 题）');
          }
        } else {
          const compactLen = accPayload.replace(/[^A-E]/g, '').length;
          warnings.push('区间 ' + h.s + '-' + h.e + ' 字母数(' + compactLen + ')与题数(' + h.count + ')不一致');
        }
      }
      workText = blankSpan(workText, h.start, absEnd);
    }

    // 规则 B：匹配 "题号 + 答案字母"（支持 136.ABCD、136、(A,C,D)、136.ABD解析，以及 "136: AB ACD BD" 起始题号顺延）
    let matchedPair = false;
    let lastPairConsumedEnd = -1;
    const anchorRe = /([([【]*)(\d{1,4})(\s*小?题)?([ \t:：.。、()\[\]【】\-—–~=>→]*)/g;
    const pairSpansToBlank = [];
    let pm;

    while ((pm = anchorRe.exec(workText)) !== null) {
      if (pm.index < lastPairConsumedEnd) continue;
      const leadBr = pm[1] || '';
      const noStr = pm[2];
      const hasTiWord = !!(pm[3] && pm[3].trim());
      const sep = pm[4] || '';
      const numOffset = pm.index + leadBr.length;

      if (!leadBr && numOffset > 0) {
        const prevCh = workText.charAt(numOffset - 1);
        if (/\d/.test(prevCh)) continue;
        if (/[A-Z]/.test(prevCh) && numOffset !== lastPairConsumedEnd) continue;
        if (/[-~—–.]/.test(prevCh) && numOffset >= 2 && /\d/.test(workText.charAt(numOffset - 2))) continue;
      }

      const no = parseInt(noStr, 10);
      const qIdx = resolveIdx(no);
      if (qIdx === undefined) continue;

      let ansStart = pm.index + pm[0].length;
      const hasExplicitSep = leadBr.length > 0 || hasTiWord || /[:：.。、)\]】\-—–~=>→]/.test(sep);

      if (ansStart < workText.length && !/[A-E([【]/.test(workText.charAt(ansStart))) {
        if (hasExplicitSep || /[ \t]/.test(sep)) {
          const nlLead = /^\r?\n[ \t]*([([【]*)(?=[A-E])/.exec(workText.slice(ansStart));
          if (nlLead) {
            ansStart += nlLead[0].length;
          }
        }
      } else if (ansStart < workText.length && /[([【]/.test(workText.charAt(ansStart))) {
        const brLead = /^[([【\s]+(?=[A-E])/.exec(workText.slice(ansStart));
        if (brLead) ansStart += brLead[0].length;
      }

      if (ansStart >= workText.length || !/[A-E]/.test(workText.charAt(ansStart))) continue;

      // 在当前行内扫描答案片段，遇到下一个题号、英文非选项字母或中文说明即停
      let cur = ansStart;
      while (cur < workText.length) {
        const ch = workText.charAt(cur);
        if (ch === '\r' || ch === '\n') break;
        if (/\d/.test(ch)) break;
        if (/[([【]/.test(ch) && /^[([【]+\s*\d/.test(workText.slice(cur))) break;
        if (/[A-E \t,，、\/;；|#+&·.()\[\]【】]/.test(ch)) {
          cur++;
          continue;
        }
        break;
      }

      // Trim 尾部空白与闭括号外的悬挂分隔符
      let rawAns = workText.slice(ansStart, cur);
      const trailTrim = rawAns.replace(/[ \t,，、\/;；|#+&·.([【]+$/, '');
      const ansEnd = ansStart + trailTrim.length;
      rawAns = trailTrim;
      if (!/[A-E]/.test(rawAns)) continue;

      // 校验紧随其后的字符：避免误匹配正文中的 "10DM" / "100MG" / "13C尿素" / "5A级"
      const nextCh = ansEnd < workText.length ? workText.charAt(ansEnd) : '';
      if (/[F-Z]/.test(nextCh)) continue;
      const pureLetters = rawAns.replace(/[^A-E]/g, '');
      if (/[\u4e00-\u9fa5]/.test(nextCh) && !hasExplicitSep && pureLetters.length === 1) {
        continue;
      }

      matchedPair = true;
      lastPairConsumedEnd = ansEnd;
      anchorRe.lastIndex = ansEnd;
      pairSpansToBlank.push([pm.index, ansEnd]);

      const isMultiQ = qs[qIdx] && qs[qIdx].type === 'multi';
      const subTokens = tokenizeAnswerBlock(rawAns, 0, isMultiQ);

      if (subTokens && subTokens.length >= 2) {
        const isSingleMultiSplit = isMultiQ
          && subTokens.every(function (t) { return t.length === 1; })
          && hasDistinctLetters(subTokens.join(''));
        if (isSingleMultiSplit) {
          if (setParsedAnswer(qIdx, subTokens.join(''))) {
            recordMatchSpan(pm.index, ansEnd, qIdx);
          }
        } else {
          const tailQs = qs.slice(qIdx);
          const aligned = alignTokensToQuestions(subTokens, tailQs, true) || subTokens;
          const lim = Math.min(aligned.length, tailQs.length);
          for (let k = 0; k < lim; k++) {
            if (setParsedAnswer(qIdx + k, aligned[k])) {
              recordMatchSpan(pm.index, ansEnd, qIdx + k);
            }
          }
        }
      } else {
        const singleTok = (subTokens && subTokens.length === 1) ? subTokens[0] : pureLetters;
        if (!isMultiQ && singleTok.length >= 5) {
          const tailQs = qs.slice(qIdx);
          const aligned = alignTokensToQuestions([singleTok], tailQs, true);
          if (aligned) {
            for (let k = 0; k < aligned.length; k++) {
              if (setParsedAnswer(qIdx + k, aligned[k])) {
                recordMatchSpan(pm.index, ansEnd, qIdx + k);
              }
            }
            continue;
          }
        }
        if (setParsedAnswer(qIdx, singleTok)) {
          recordMatchSpan(pm.index, ansEnd, qIdx);
        }
      }
    }

    for (let bi = 0; bi < pairSpansToBlank.length; bi++) {
      workText = blankSpan(workText, pairSpansToBlank[bi][0], pairSpansToBlank[bi][1]);
    }

    function stripEmptyNoiseLines(s) {
      return String(s || '')
        .split(/\r?\n/)
        .filter(function (ln) { return /[A-E\d]/.test(ln); })
        .join('\n')
        .trim();
    }

    // 规则 C-1：混合录入补齐（如 1-135 用区间/连写、136-165 直接粘贴无题号多选序列，或反之）
    if (Object.keys(parsedByIdx).length > 0 && /[A-E]/.test(workText)) {
      if (firstMatchedTextPos > 0 && firstMatchedQIdx > 0 && firstMatchedQIdx < Infinity) {
        const preText = stripEmptyNoiseLines(workText.slice(0, firstMatchedTextPos));
        if (preText) {
          const preQs = qs.slice(0, firstMatchedQIdx);
          const preAllMulti = preQs.length > 0 && preQs.every(function (q) { return q.type === 'multi'; });
          const preToks = tokenizeAnswerBlock(preText, preQs.length, preAllMulti);
          const preAligned = preToks ? alignTokensToQuestions(preToks, preQs, false) : null;
          if (preAligned) {
            for (let i = 0; i < preAligned.length; i++) {
              if (parsedByIdx[i] === undefined) setParsedAnswer(i, preAligned[i]);
            }
          } else if (!preQs.some(function (q) { return q.type === 'multi'; }) && !/\d/.test(preText)) {
            const prePure = preText.replace(/[^A-E]/g, '');
            if (prePure.length === preQs.length) {
              for (let i = 0; i < prePure.length; i++) {
                if (parsedByIdx[i] === undefined) setParsedAnswer(i, prePure[i]);
              }
            }
          }
        }
      }

      if (lastMatchedTextPos >= 0 && lastMatchedQIdx >= 0 && lastMatchedQIdx + 1 < qs.length) {
        const postText = stripEmptyNoiseLines(workText.slice(lastMatchedTextPos));
        if (postText) {
          const startIdx = lastMatchedQIdx + 1;
          const postQs = qs.slice(startIdx);
          const postAllMulti = postQs.length > 0 && postQs.every(function (q) { return q.type === 'multi'; });
          const postToks = tokenizeAnswerBlock(postText, postQs.length, postAllMulti);
          const postAligned = postToks ? alignTokensToQuestions(postToks, postQs, true) : null;
          if (postAligned) {
            for (let i = 0; i < postAligned.length; i++) {
              if (parsedByIdx[startIdx + i] === undefined) {
                setParsedAnswer(startIdx + i, postAligned[i]);
              }
            }
          }
        }
      }
    }

    // 规则 C-2：未检测到任何有效题号配对/区间/表格时，按顺序智能映射
    if (!Object.keys(parsedByIdx).length && !matchedPair && !matchedRange && !matchedTable) {
      const cleanBody = stripEmptyNoiseLines(workText);
      const allPaperMulti = qs.length > 0 && multiIdxs.length === qs.length;
      const tokens = tokenizeAnswerBlock(cleanBody, qs.length, allPaperMulti || onlyMultiHdr);
      const multiContiguous = multiIdxs.length > 0
        && (multiIdxs[multiIdxs.length - 1] - multiIdxs[0] + 1 === multiIdxs.length);

      let mapped = false;
      if (tokens && tokens.length && qs.length) {
        // 1) 整卷精确对齐（支持单选连写/5题分组 + 多选空格/换行分隔，或逐题分隔）
        const fullAligned = alignTokensToQuestions(tokens, qs, false);
        if (fullAligned) {
          for (let i = 0; i < fullAligned.length; i++) setParsedAnswer(i, fullAligned[i]);
          mapped = true;
        }

        // 2) 仅粘贴/输入本卷多选题段（带 "X型题/多选" 标题、恰好等于本卷多选题数、或典型递增多选字母组序列）
        if (!mapped && multiIdxs.length > 0 && tokens.length <= multiIdxs.length) {
          const validForMulti = tokens.every(function (t, i) {
            return isValidMultiToken(t, qs[multiIdxs[i]]);
          });
          const exactMultiSection = qs.length > multiIdxs.length
            && tokens.length === multiIdxs.length
            && tokens.some(function (t) { return t.length > 1; })
            && tokens.every(function (t) { return hasDistinctLetters(t); });
          const liveMultiTyping = qs[0].type !== 'multi'
            && multiContiguous
            && tokens.length >= 2
            && tokens.every(function (t) { return t.length >= 1 && t.length <= 4 && isStrictlyAscendingAE(t); })
            && tokens.filter(function (t) { return t.length >= 2; }).length >= Math.ceil(tokens.length * 0.6);

          if (validForMulti && (onlyMultiHdr || exactMultiSection || liveMultiTyping)) {
            for (let i = 0; i < tokens.length; i++) {
              setParsedAnswer(multiIdxs[i], tokens[i]);
            }
            mapped = true;
          }
        }

        // 3) 从第 1 题开始的部分序列对齐（支持边输边预览单选分组 + 多选）
        if (!mapped) {
          const partAligned = alignTokensToQuestions(tokens, qs, true);
          if (partAligned) {
            for (let i = 0; i < partAligned.length; i++) setParsedAnswer(i, partAligned[i]);
            mapped = true;
          }
        }
      }

      if (!mapped) {
        const looksLikeWrongPaperNos = /^\s*[([【]*\d{1,4}\s*(?:[-~—–－至到]+|\.{2,}|…+|\s*[.。、:：)\]])/.test(cleanBody);
        if (looksLikeWrongPaperNos && /\d/.test(cleanBody)) {
          const minNo = displayNos.length ? displayNos[0] : 1;
          const maxNo = displayNos.length ? displayNos[displayNos.length - 1] : qs.length;
          warnings.push('未找到与本卷题号（' + minNo + '-' + maxNo + '）匹配的答案，请确认题号范围或当前试卷');
        } else {
          const pure = cleanBody.replace(/[^A-E]/g, '');
          if (pure.length) {
            const n = Math.min(pure.length, qs.length);
            let hasMultiInPure = false;
            for (let i = 0; i < n; i++) {
              const q = qs[i];
              if (q.type === 'multi') hasMultiInPure = true;
              setParsedAnswer(i, pure[i]);
            }
            if (pure.length > qs.length) {
              warnings.push('输入了 ' + pure.length + ' 个字母，超出本卷题数(' + qs.length + ')，已截断');
            }
            if (hasMultiInPure) {
              warnings.push('检测到本卷含多选题，纯字母连续串仅按每题 1 个字母填入；多选题请用空格/换行/顿号分隔每题答案或带题号录入');
            }
          }
        }
      }
    }

    const multiSingleWarn = [];
    const singleMultiWarn = [];
    const entries = Object.keys(parsedByIdx)
      .map(function (k) { return parseInt(k, 10); })
      .sort(function (a, b) { return a - b; })
      .map(function (idx) {
        const q = qs[idx];
        const no = displayNos[idx];
        const ans = parsedByIdx[idx];
        if (q.type === 'multi' && ans.length === 1) multiSingleWarn.push(no);
        if (q.type === 'single' && ans.length > 1) singleMultiWarn.push(no);
        return { no: no, q: q, answer: ans };
      });

    if (multiSingleWarn.length) {
      const sample = multiSingleWarn.slice(0, 5).join('、') + (multiSingleWarn.length > 5 ? ' 等' + multiSingleWarn.length + '题' : '');
      warnings.push('多选题第 ' + sample + ' 仅识别到 1 个选项，请确认是否漏录');
    }
    if (singleMultiWarn.length) {
      const sample = singleMultiWarn.slice(0, 5).join('、') + (singleMultiWarn.length > 5 ? ' 等' + singleMultiWarn.length + '题' : '');
      warnings.push('单选题第 ' + sample + ' 识别到多个选项，请确认是否题号错位');
    }

    return { entries: entries, warnings: warnings };
  }

  /** 打开整卷批量录答案弹层 */
  function openBatchModal(paperName) {
    const qs = App.Pool.byPaper[paperName] || [];
    if (!qs.length) return;

    const body = App.el('div');
    const tip = App.el('p', 'pref-desc',
      '支持直接粘贴或手动输入多种格式：<br>' +
      '• 区间连写：<code>1-5 ABCDE</code>，多选区间支持空格/顿号/斜杠/换行分隔：<code>136-140 ABCD AC BCD AD ABC</code><br>' +
      '• 题号配对：<code>1.A 136.ABCD 137、(A,C,D) 138.【答案】BD</code>，或表格复制<br>' +
      '• 纯答案/混合序列：单选连写 + 多选空格分隔，或直接输入本卷多选题答案列表');
    tip.style.margin = '0 0 10px';
    body.appendChild(tip);

    const ta = App.el('textarea', 'batch-ta');
    ta.placeholder = '在此粘贴「' + App.shorten(paperName) + '」的答案（共 ' + qs.length + ' 题）…';
    body.appendChild(ta);

    const stat = App.el('div', 'batch-stat', '等待粘贴答案…');
    const preview = App.el('div', 'batch-preview');
    preview.style.display = 'none';
    body.appendChild(stat);
    body.appendChild(preview);

    let lastRes = { entries: [], warnings: [] };

    function refresh() {
      lastRes = parseBatchText(ta.value, qs);
      const okBtn = document.getElementById('batchApplyBtn');
      if (okBtn) okBtn.disabled = !lastRes.entries.length;
      if (!ta.value.trim()) {
        stat.textContent = '等待粘贴答案…';
        preview.style.display = 'none';
        return;
      }
      let msg = '已识别 <b>' + lastRes.entries.length + '</b> / ' + qs.length + ' 题答案';
      if (lastRes.warnings.length) {
        msg += '<br><span style="color:var(--warn)">⚠ ' + App.esc(lastRes.warnings.join('；')) + '</span>';
      }
      stat.innerHTML = msg;
      preview.innerHTML = '';
      if (lastRes.entries.length) {
        preview.style.display = 'grid';
        const show = lastRes.entries.slice(0, 250);
        show.forEach(function (it) {
          preview.appendChild(App.el('div', 'bp-item', it.no + '.<b>' + it.answer.join('') + '</b>'));
        });
        if (lastRes.entries.length > 250) {
          preview.appendChild(App.el('div', 'bp-item', '…共 ' + lastRes.entries.length + ' 题'));
        }
      } else {
        preview.style.display = 'none';
      }
    }

    ta.oninput = refresh;

    App.Modal.open({
      title: '批量录入答案 · ' + App.shorten(paperName),
      body: body,
      buttons: [
        { label: '取消', cls: 'sm', onClick: function () { App.Modal.close(); } },
        {
          id: 'batchApplyBtn',
          label: '保存并自动重判',
          cls: 'pri sm',
          disabled: true,
          onClick: function () {
            if (!lastRes.entries.length) return;
            const ansRows = [];
            let regraded = 0;
            const now = Date.now();
            lastRes.entries.forEach(function (it) {
              ansRows.push({ id: it.q.id, answer: it.answer, updatedAt: now });
              const att = App.Store.mem.attempts[it.q.id];
              if (!it.q.hasAnswer && att && att.locked && att.sel && att.sel.length) {
                const ok = it.answer.slice().sort().join(',') === att.sel.slice().sort().join(',');
                const wasNull = att.ok === null || att.ok === undefined;
                if (wasNull || att.ok !== ok) {
                  App.Store.put('attempts', Object.assign({}, att, { ok: ok, updatedAt: now }));
                  if (wasNull || !ok) App.SRS.recordResult(it.q.id, ok);
                  regraded++;
                }
              }
            });
            App.Store.putBatch('myans', ansRows);
            App.Modal.close();
            App.toast('已录入 ' + ansRows.length + ' 题答案' + (regraded ? '，自动重判 ' + regraded + ' 题' : ''), 2800);
            if (App.QuizUI) {
              if (App.QuizUI.renderTree) App.QuizUI.renderTree();
              App.QuizUI.render();
            }
            if (App.CardUI) App.CardUI.render(true);
            if (App.HomeUI && document.getElementById('homeView').style.display !== 'none') App.HomeUI.render();
          },
        },
      ],
    });
    setTimeout(function () { ta.focus(); }, 60);
  }

  /** 单题触控面板录入答案（取代原生丑陋 prompt()） */
  function openSingleAnswerModal(q) {
    if (!q) return;
    const cur = (App.effAnswer(q) || []).slice();
    const sel = new Set(cur);
    const body = App.el('div');
    body.appendChild(App.el('p', 'pref-desc',
      '点击下方字母（或按键盘 A–E）设置本题参考答案（' + (q.type === 'multi' ? '多选可点多个' : '单选可切换') + '），清空所有高亮即可删除自录答案：'));
    const pad = App.el('div', 'ans-pad');
    const btnMap = {};

    function toggleKey(letter) {
      const btn = btnMap[letter];
      if (!btn) return;
      if (q.type === 'single') {
        if (sel.has(letter)) sel.clear();
        else { sel.clear(); sel.add(letter); }
        pad.querySelectorAll('.ans-key').forEach(function (b) {
          b.classList.toggle('on', sel.has(b.textContent));
        });
      } else {
        if (sel.has(letter)) sel.delete(letter);
        else sel.add(letter);
        btn.classList.toggle('on', sel.has(letter));
      }
    }

    const seenOptKeys = new Set();
    (q.options || []).forEach(function (o) {
      if (!o || !o.k || seenOptKeys.has(o.k)) return;
      seenOptKeys.add(o.k);
      const k = App.el('button', 'ans-key' + (sel.has(o.k) ? ' on' : ''), App.esc(o.k));
      k.type = 'button';
      k.onclick = function () { toggleKey(o.k); };
      btnMap[o.k] = k;
      pad.appendChild(k);
    });
    body.appendChild(pad);

    function saveSingle() {
      const letters = Array.from(sel).sort();
      const now = Date.now();
      const att = App.Store.mem.attempts[q.id];
      if (letters.length) {
        App.Store.put('myans', { id: q.id, answer: letters, updatedAt: now });
        if (!q.hasAnswer && att && att.locked && att.sel && att.sel.length) {
          const ok = letters.join(',') === att.sel.slice().sort().join(',');
          const wasNull = att.ok === null || att.ok === undefined;
          if (wasNull || att.ok !== ok) {
            App.Store.put('attempts', Object.assign({}, att, { ok: ok, updatedAt: now }));
            if (wasNull || !ok) App.SRS.recordResult(q.id, ok);
          }
        }
      } else {
        App.Store.del('myans', q.id);
        if (!q.hasAnswer && att && att.locked && att.ok !== null) {
          App.Store.put('attempts', Object.assign({}, att, { ok: null, updatedAt: now }));
        }
      }
      App.Modal.close();
      if (App.QuizUI) {
        if (App.QuizUI.renderTree) App.QuizUI.renderTree();
        App.QuizUI.render();
      }
      if (App.CardUI) App.CardUI.render(true);
      if (App.HomeUI && document.getElementById('homeView').style.display !== 'none') App.HomeUI.render();
      App.toast(letters.length ? '已保存答案 ' + letters.join('') : '已清除自录答案');
    }

    function onKeyDown(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = String(e.key || '').toUpperCase();
      if (key.length === 1 && btnMap[key]) {
        e.preventDefault();
        toggleKey(key);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        saveSingle();
      }
    }
    document.addEventListener('keydown', onKeyDown);

    App.Modal.open({
      title: '录入参考答案 · 第 ' + (q.seq || q.no) + ' 题',
      body: body,
      onClose: function () {
        document.removeEventListener('keydown', onKeyDown);
      },
      buttons: [
        {
          label: '整卷批量录入',
          cls: 'sm',
          onClick: function () { App.Modal.close(); openBatchModal(q.paper); },
        },
        {
          label: '保存',
          cls: 'pri sm',
          onClick: saveSingle,
        },
      ],
    });
  }

  App.BatchAns = {
    parse: parseBatchText,
    openBatchModal: openBatchModal,
    openSingleModal: openSingleAnswerModal,
  };
})(window.TTSX = window.TTSX || {});
