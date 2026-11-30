(function (App) {
  'use strict';

  /**
   * 自由格式整卷答案解析器，支持：
   * 1) 区间连续格式：1-5 ABCDE  6-10 BCDAA  或 1~5: A B C D E
   * 2) 题号配对格式：1.A 2.BC 3、D 4）ACD  或逐行 "1 A"
   * 3) 纯字母串格式：ABCDABCDE...（按本卷题号顺次单选填充）
   */
  function parseBatchText(raw, paperQuestions) {
    const text = String(raw || '').toUpperCase().replace(/[：:、.)）\]】]/g, ' ');
    const byNo = {};
    paperQuestions.forEach(function (q, idx) { byNo[q.seq || (idx + 1)] = q; });
    const parsed = {}; // no -> ['A', ...]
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

    // 规则 A：匹配区间格式 "1-5 ABCDE" 或 "1~5 A B C D E"
    let rest = text.replace(/(\d+)\s*[-~—至到]\s*(\d+)\s*([A-E](?:\s*[A-E])*)/g, function (_, sStr, eStr, letters) {
      const s = parseInt(sStr, 10), e = parseInt(eStr, 10);
      const compact = letters.replace(/\s+/g, '');
      const count = e - s + 1;
      if (count > 0 && count <= 50) {
        if (compact.length === count) {
          for (let i = 0; i < count; i++) {
            const no = s + i;
            if (byNo[no]) {
              const ans = cleanLetters(compact[i], byNo[no]);
              if (ans.length) parsed[no] = ans;
            }
          }
        } else {
          warnings.push('区间 ' + s + '-' + e + ' 字母数(' + compact.length + ')与题数(' + count + ')不一致');
        }
      }
      return ' ';
    });

    // 规则 B：匹配 "题号 + 答案字母(支持多选如 ACD 或 A,C,D)"
    let matchedPair = false;
    rest.replace(/(\d+)\s+([A-E](?:[\s,，/]*[A-E])*)/g, function (_, noStr, ansStr) {
      matchedPair = true;
      const no = parseInt(noStr, 10);
      const q = byNo[no];
      if (!q) return;
      const compact = ansStr.replace(/[^A-E]/g, '');
      const ans = cleanLetters(compact, q);
      if (ans.length) parsed[no] = ans;
    });

    // 规则 C：若未检测到任何题号，且整段基本是字母，则按本卷顺序 1..N 单选映射
    if (!Object.keys(parsed).length && !matchedPair) {
      const pure = raw.toUpperCase().replace(/[^A-E]/g, '');
      if (pure.length) {
        const n = Math.min(pure.length, paperQuestions.length);
        for (let i = 0; i < n; i++) {
          const q = paperQuestions[i];
          const ans = cleanLetters(pure[i], q);
          if (ans.length) parsed[q.no] = ans;
        }
        if (pure.length > paperQuestions.length) {
          warnings.push('输入了 ' + pure.length + ' 个字母，超出本卷题数(' + paperQuestions.length + ')，已截断');
        }
      }
    }

    const entries = Object.keys(parsed)
      .map(function (k) { return parseInt(k, 10); })
      .sort(function (a, b) { return a - b; })
      .map(function (no) { return { no: no, q: byNo[no], answer: parsed[no] }; });

    return { entries: entries, warnings: warnings };
  }

  /** 打开整卷批量录答案弹层 */
  function openBatchModal(paperName) {
    const qs = App.Pool.byPaper[paperName] || [];
    if (!qs.length) return;

    const body = App.el('div');
    const tip = App.el('p', 'pref-desc',
      '支持直接粘贴多种格式：<br>' +
      '• 区间连写：<code>1-5 ABCDE 6-10 BCDAA</code><br>' +
      '• 题号配对：<code>1.A 2.BCD 3、C</code>（支持多选）<br>' +
      '• 纯字母串：<code>ABCDE...</code>（按题号顺次录入）');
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
        const show = lastRes.entries.slice(0, 60);
        show.forEach(function (it) {
          preview.appendChild(App.el('div', 'bp-item', it.no + '.<b>' + it.answer.join('') + '</b>'));
        });
        if (lastRes.entries.length > 60) {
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
              if (att && att.locked && att.sel && att.sel.length && att.ok === null) {
                const ok = it.answer.slice().sort().join(',') === att.sel.slice().sort().join(',');
                App.Store.put('attempts', Object.assign({}, att, { ok: ok, updatedAt: now }));
                App.SRS.recordResult(it.q.id, ok);
                regraded++;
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
