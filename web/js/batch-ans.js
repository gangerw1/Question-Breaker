(function (App) {
  'use strict';

  /**
   * 自由格式整卷答案解析器，支持：
   * 1) 区间连续格式：1-5 ABCDE  或带分隔符多选区间：136-140 ABCD AC BCD AD ABC / 136-140: A,B,C / A,D / ...
   * 2) 题号配对格式：1.A 136.ABCD 137、A,C,D 138）B+D  或逐行 "136 ABCD"
   * 3) 纯答案序列格式：单选连续串 ABCDE... 或按分隔符逐题映射的多选/混合序列
   */
  function normalizeBatchInput(raw) {
    return String(raw || '')
      .replace(/[\uFF10-\uFF19]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
      .replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
      .replace(/[\u00A0\u3000]/g, ' ')
      .toUpperCase()
      .replace(/[ABX]\s*\d?(?:\s*[/、\-~～]\s*[ABX]\s*\d?)*\s*型题/g, ' ')
      .replace(/第\s*(\d+)\s*题/g, '$1 ')
      .replace(/(?:参考|正确)?答案\s*[：:是为]?\s*/g, ' ');
  }

  function parseBatchText(raw, paperQuestions) {
    const qs = Array.isArray(paperQuestions) ? paperQuestions : [];
    const text = normalizeBatchInput(raw);
    const bySeq = {};
    const byIdx = {};
    const displayNos = [];
    let minSeq = Infinity;

    qs.forEach(function (q, idx) {
      const seq = q.seq || (idx + 1);
      if (bySeq[seq] === undefined) bySeq[seq] = idx;
      byIdx[idx + 1] = idx;
      displayNos[idx] = seq;
      if (seq < minSeq) minSeq = seq;
    });

    let useIdxMap = false;
    if (minSeq > 1 && qs.length > 0) {
      const nums = text.match(/\d+/g);
      if (nums && nums.length) {
        let hasBelowMin = false;
        let allInRange = true;
        for (let i = 0; i < nums.length; i++) {
          const n = parseInt(nums[i], 10);
          if (n < minSeq) hasBelowMin = true;
          if (n < 1 || n > qs.length) {
            allInRange = false;
            break;
          }
        }
        if (hasBelowMin && allInRange) useIdxMap = true;
      }
    }

    function resolveIdx(no) {
      return useIdxMap ? byIdx[no] : bySeq[no];
    }

    const parsedByIdx = {}; // idx -> ['A', ...]
    const warnings = [];

    function cleanLetters(str, q) {
      const validKeys = new Set((q.options || []).map(function (o) { return o.k; }));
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

    const maxRange = Math.max(50, qs.length);
    let matchedRange = false;

    // 规则 A：匹配区间格式 "1-5 ABCDE" 或多选带分隔符区间 "136-140 ABCD AC BCD AD ABC"
    const rangeRe = /(\d+)\s*[-~～—–－至到]\s*(\d+)(?:\s*小?题)?[ \t：:.。．、)）\]】]*(?:\r?\n[ \t]*)?([A-E](?:[ \t,，、/;；|#+&·.]*[A-E])*(?:\r?\n[ \t]*[A-E][ \t,，、/;；|#+&·.A-E]*(?=[ \t]*(?:\r?\n|$)))*)/g;
    let rest = text.replace(rangeRe, function (full, sStr, eStr, payload) {
      const s = parseInt(sStr, 10), e = parseInt(eStr, 10);
      const count = e - s + 1;
      if (count <= 0 || count > maxRange) return full;

      const targetIdxs = [];
      let hasAnyTarget = false;
      let hasMulti = false;
      for (let no = s; no <= e; no++) {
        const qIdx = resolveIdx(no);
        targetIdxs.push(qIdx);
        if (qIdx !== undefined) {
          hasAnyTarget = true;
          if (qs[qIdx].type === 'multi') hasMulti = true;
        }
      }
      if (!hasAnyTarget) return full;
      matchedRange = true;

      let parts = null;
      const lvl1 = payload.split(/[/;；|#\r\n]+/).map(function (x) { return x.replace(/[^A-E]/g, ''); }).filter(Boolean);
      if (lvl1.length === count) {
        parts = lvl1;
      } else {
        const lvl2 = payload.split(/[,，、]+/).map(function (x) { return x.replace(/[^A-E]/g, ''); }).filter(Boolean);
        if (lvl2.length === count) {
          parts = lvl2;
        } else {
          const lvl3 = payload.trim().split(/\s+/).map(function (x) { return x.replace(/[^A-E]/g, ''); }).filter(Boolean);
          if (lvl3.length === count) {
            parts = lvl3;
          } else {
            const compact = payload.replace(/[^A-E]/g, '');
            if (!hasMulti && compact.length === count) {
              parts = compact.split('');
            }
          }
        }
      }

      if (parts) {
        for (let i = 0; i < count; i++) {
          const qIdx = targetIdxs[i];
          if (qIdx !== undefined) {
            const ans = cleanLetters(parts[i], qs[qIdx]);
            if (ans.length) parsedByIdx[qIdx] = ans;
          }
        }
      } else {
        const compactLen = payload.replace(/[^A-E]/g, '').length;
        if (hasMulti) {
          warnings.push('区间 ' + s + '-' + e + ' 含多选题，请用空格、顿号或斜杠分隔每题答案（共 ' + count + ' 题）');
        } else {
          warnings.push('区间 ' + s + '-' + e + ' 字母数(' + compactLen + ')与题数(' + count + ')不一致');
        }
      }
      return ' ';
    });

    // 规则 B：匹配 "题号 + 答案字母(支持多选如 ABCD、A,C,D、A+B+C 及换行)"
    let matchedPair = false;
    let lastMatchEnd = -1;
    const pairRe = /(\d+)(?:\s*题)?[ \t：:.。．、)）\]】\-—–－]*(?:\r?\n[ \t]*)?([A-E](?:[ \t,，、/;；|+&·.]*[A-E])*)(?![A-Z\u4e00-\u9fa5])/g;
    rest.replace(pairRe, function (match, noStr, ansStr, offset) {
      if (offset > 0 && /[A-Z]/.test(rest.charAt(offset - 1)) && offset !== lastMatchEnd) {
        return match;
      }
      const no = parseInt(noStr, 10);
      const qIdx = resolveIdx(no);
      if (qIdx === undefined) return match;
      matchedPair = true;
      lastMatchEnd = offset + match.length;
      const compact = ansStr.replace(/[^A-E]/g, '');
      const ans = cleanLetters(compact, qs[qIdx]);
      if (ans.length) parsedByIdx[qIdx] = ans;
      return match;
    });

    // 规则 C：若未检测到任何有效题号配对或区间，按顺序映射（支持分隔的多选/混合列表，或单选纯字母串）
    if (!Object.keys(parsedByIdx).length && !matchedPair && !matchedRange) {
      const rawTokens = text.trim().split(/[\s,，、/;；|#]+/).filter(Boolean);
      const cleanedTokens = [];
      let allAnsTokens = rawTokens.length > 0;
      for (let i = 0; i < rawTokens.length; i++) {
        const stripped = rawTokens[i].replace(/[+&·.]/g, '');
        if (!/^[A-E]+$/.test(stripped)) {
          allAnsTokens = false;
          break;
        }
        cleanedTokens.push(stripped);
      }

      let useTokenMode = false;
      if (allAnsTokens) {
        if (cleanedTokens.length === qs.length) {
          useTokenMode = true;
        } else if (cleanedTokens.length === 1 && qs.length === 1 && qs[0].type === 'multi') {
          useTokenMode = true;
        } else if (cleanedTokens.length > 1 && cleanedTokens.length <= qs.length && cleanedTokens.some(function (t) { return t.length > 1; })) {
          useTokenMode = cleanedTokens.every(function (t, i) {
            return t.length === 1 || qs[i].type === 'multi';
          });
        }
      }

      if (useTokenMode) {
        for (let i = 0; i < cleanedTokens.length; i++) {
          const ans = cleanLetters(cleanedTokens[i], qs[i]);
          if (ans.length) parsedByIdx[i] = ans;
        }
      } else {
        const pure = text.replace(/[^A-E]/g, '');
        if (pure.length) {
          const n = Math.min(pure.length, qs.length);
          let hasMultiInPure = false;
          for (let i = 0; i < n; i++) {
            const q = qs[i];
            if (q.type === 'multi') hasMultiInPure = true;
            const ans = cleanLetters(pure[i], q);
            if (ans.length) parsedByIdx[i] = ans;
          }
          if (pure.length > qs.length) {
            warnings.push('输入了 ' + pure.length + ' 个字母，超出本卷题数(' + qs.length + ')，已截断');
          }
          if (hasMultiInPure) {
            warnings.push('检测到本卷含多选题，纯字母连续串仅按每题 1 个字母填入；多选题请用空格/换行分隔每题答案或带题号录入');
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
      '支持直接粘贴多种格式：<br>' +
      '• 区间连写：<code>1-5 ABCDE</code>，多选区间用空格/顿号/斜杠分隔：<code>136-140 ABCD AC BCD AD ABC</code><br>' +
      '• 题号配对：<code>1.A 136.ABCD 137、A,C,D</code>（支持多选）<br>' +
      '• 纯答案序列：<code>ABCDE...</code> 或按空格/换行逐题分隔的多选列表');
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
            if (App.QuizUI) App.QuizUI.render();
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
      '点击下方字母设置本题参考答案（' + (q.type === 'multi' ? '多选可点多个' : '单选可切换') + '），清空所有高亮即可删除自录答案：'));
    const pad = App.el('div', 'ans-pad');
    (q.options || []).forEach(function (o) {
      const k = App.el('button', 'ans-key' + (sel.has(o.k) ? ' on' : ''), App.esc(o.k));
      k.onclick = function () {
        if (q.type === 'single') {
          if (sel.has(o.k)) sel.clear();
          else { sel.clear(); sel.add(o.k); }
          pad.querySelectorAll('.ans-key').forEach(function (btn) {
            btn.classList.toggle('on', sel.has(btn.textContent));
          });
        } else {
          if (sel.has(o.k)) sel.delete(o.k); else sel.add(o.k);
          k.classList.toggle('on', sel.has(o.k));
        }
      };
      pad.appendChild(k);
    });
    body.appendChild(pad);

    App.Modal.open({
      title: '录入参考答案 · 第 ' + q.no + ' 题',
      body: body,
      buttons: [
        {
          label: '整卷批量录入',
          cls: 'sm',
          onClick: function () { App.Modal.close(); openBatchModal(q.paper); },
        },
        {
          label: '保存',
          cls: 'pri sm',
          onClick: function () {
            const letters = Array.from(sel).sort();
            if (letters.length) {
              App.Store.put('myans', { id: q.id, answer: letters, updatedAt: Date.now() });
              const att = App.Store.mem.attempts[q.id];
              if (att && att.locked && att.sel && att.sel.length) {
                const ok = letters.join(',') === att.sel.slice().sort().join(',');
                App.Store.put('attempts', Object.assign({}, att, { ok: ok, updatedAt: Date.now() }));
                App.SRS.recordResult(q.id, ok);
              }
            } else {
              App.Store.del('myans', q.id);
            }
            App.Modal.close();
            if (App.QuizUI) App.QuizUI.render();
            if (App.CardUI) App.CardUI.render(true);
            App.toast(letters.length ? '已保存答案 ' + letters.join('') : '已清除自录答案');
          },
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
