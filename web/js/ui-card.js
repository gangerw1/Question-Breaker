(function (App) {
  'use strict';

  let _cache = { pool: null, items: [], lastIdx: -1 };
  let _filter = 'all'; // all | wrong | todo | fav

  function isVisible() {
    const p = document.getElementById('cardPanel');
    return window.innerWidth >= 1120 || !!(p && p.classList.contains('open'));
  }

  function scopeTitle() {
    const S = App.Pool.state;
    if (S.filterKey.startsWith('paper:')) return App.shorten(S.filterKey.slice(6));
    if (S.mode === 'due') return '今日待复习';
    if (S.mode === 'wrong') return '错题本';
    if (S.mode === 'graduated') return '已斩错题';
    if (S.mode === 'fav') return '收藏夹';
    if (S.mode === 'search') return '搜索结果';
    if (S.filterKey.startsWith('cs:')) return S.filterKey.slice(3).split('|')[1];
    if (S.filterKey.startsWith('subj:')) return S.filterKey.slice(5);
    return '全部题目';
  }

  function applyDotClass(btn, q, idx, isCur) {
    const att = App.Store.mem.attempts[q.id];
    const mas = App.Store.mem.mastery[q.id];
    const fav = !!App.Store.mem.fav[q.id];

    btn.classList.remove('ok', 'bad', 'done', 'cur', 'hide');
    let state = 'todo';
    if (att && att.locked) {
      if (att.ok === true) { btn.classList.add('ok'); state = 'ok'; }
      else if (att.ok === false) { btn.classList.add('bad'); state = 'bad'; }
      else { btn.classList.add('done'); state = 'done'; }
    }
    if (isCur) btn.classList.add('cur');

    if (_filter === 'wrong' && !(state === 'bad' || (mas && mas.inWrongBook))) btn.classList.add('hide');
    else if (_filter === 'todo' && state !== 'todo') btn.classList.add('hide');
    else if (_filter === 'fav' && !fav) btn.classList.add('hide');
  }

  function renderSummaryAndActions() {
    const S = App.Pool.state;
    const sum = document.getElementById('cpSummary');
    const btnAll = document.getElementById('cpRedoAll');
    const btnWrong = document.getElementById('cpRedoWrong');
    const batchRow = document.getElementById('cpBatchRow');

    if (!S.pool.length) {
      sum.textContent = '';
      if (btnAll) btnAll.disabled = true;
      if (btnWrong) btnWrong.disabled = true;
      if (batchRow) batchRow.style.display = 'none';
      return;
    }

    let done = 0, judged = 0, ok = 0, wrong = 0;
    const attempts = App.Store.mem.attempts;
    for (let i = 0; i < S.pool.length; i++) {
      const r = attempts[S.pool[i].id];
      if (r && r.locked) {
        done++;
        if (r.ok === true) { judged++; ok++; }
        else if (r.ok === false) { judged++; wrong++; }
      }
    }
    const rate = judged ? Math.round(ok / judged * 100) : 0;
    const title = scopeTitle();
    sum.innerHTML =
      '<div class="cp-paper" title="' + App.esc(title) + '">' + App.esc(title) + '</div>' +
      '<b>' + S.pool.length + '</b> 题　已做 <b>' + done + '</b>　正确率 <span class="rate">' + (judged ? rate + '%' : '—') + '</span>';

    if (btnAll) btnAll.disabled = done === 0;
    if (btnWrong) btnWrong.disabled = wrong === 0;

    // 当前范围为无官方答案的试卷时，展示「批量粘贴录入本卷答案」入口
    if (batchRow) {
      const isPaper = S.mode === 'normal' && S.filterKey.startsWith('paper:');
      const pName = isPaper ? S.filterKey.slice(6) : '';
      const meta = pName ? App.Pool.paperMeta[pName] : null;
      const needAns = !!(meta && meta.ans < meta.count);
      batchRow.style.display = needAns ? 'flex' : 'none';
    }
  }

  const CardUI = {
    render: function (force) {
      if (!force && !isVisible()) return;

      const S = App.Pool.state;
      const grid = document.getElementById('cpGrid');
      if (!S.pool.length) {
        grid.innerHTML = '<div class="cp-empty">暂无题目</div>';
        _cache = { pool: null, items: [], lastIdx: -1 };
        renderSummaryAndActions();
        return;
      }

      renderSummaryAndActions();
      const isPaper = S.mode === 'normal' && S.filterKey.startsWith('paper:');

      if (_cache.pool !== S.pool) {
        grid.innerHTML = '';
        const frag = document.createDocumentFragment();
        const items = [];
        S.pool.forEach(function (q, i) {
          const b = document.createElement('button');
          b.className = 'cp-item';
          const num = isPaper ? (q.seq || (i + 1)) : (i + 1);
          b.textContent = num;
          b.title = isPaper ? ('第 ' + num + ' 题' + (q.source ? ' · ' + q.source : '')) : (App.shorten(q.paper) + ' 第 ' + (q.seq || q.no) + ' 题');
          b.onclick = function () { App.QuizUI.gotoIdx(i); };
          applyDotClass(b, q, i, i === S.idx);
          frag.appendChild(b);
          items.push(b);
        });
        grid.appendChild(frag);
        _cache = { pool: S.pool, items: items, lastIdx: S.idx };
      } else {
        for (let i = 0; i < _cache.items.length; i++) {
          applyDotClass(_cache.items[i], S.pool[i], i, i === S.idx);
        }
        _cache.lastIdx = S.idx;
      }

      const cur = _cache.items[S.idx];
      if (cur && !cur.classList.contains('hide')) {
        cur.scrollIntoView({ block: 'nearest' });
      }
    },

    /** O(1) 增量切题高亮，仅修改上一题与当前题 2 个节点 */
    updateCursor: function (newIdx) {
      if (!isVisible()) return;
      const S = App.Pool.state;
      if (_cache.pool !== S.pool) {
        this.render(true);
        return;
      }
      if (_cache.lastIdx >= 0 && _cache.items[_cache.lastIdx]) {
        _cache.items[_cache.lastIdx].classList.remove('cur');
      }
      const cur = _cache.items[newIdx];
      if (cur) {
        cur.classList.add('cur');
        if (!cur.classList.contains('hide')) cur.scrollIntoView({ block: 'nearest' });
      }
      _cache.lastIdx = newIdx;
    },

    /** O(1) 单题状态更新（答题/撤回/收藏后调用） */
    updateSingle: function (idx) {
      if (!isVisible()) return;
      const S = App.Pool.state;
      if (_cache.pool !== S.pool) {
        this.render(true);
        return;
      }
      const btn = _cache.items[idx];
      if (btn && S.pool[idx]) {
        applyDotClass(btn, S.pool[idx], idx, idx === S.idx);
      }
      renderSummaryAndActions();
    },

    setFilter: function (f) {
      _filter = f;
      document.querySelectorAll('#cpFilters .cp-f').forEach(function (b) {
        b.classList.toggle('on', b.dataset.f === f);
      });
      this.render(true);
    },

    /** 安全重做本章：仅清除本轮 attempts，绝不破坏 mastery 错题档案与艾宾浩斯排期 */
    redoChapter: function (onlyWrong) {
      const S = App.Pool.state;
      if (!S.pool.length) return;
      const attempts = App.Store.mem.attempts;
      const targets = S.pool.filter(function (q) {
        const r = attempts[q.id];
        return r && r.locked && (!onlyWrong || r.ok === false);
      });
      if (!targets.length) return;

      const label = onlyWrong ? '答错题目' : '全部题目';
      const body = App.el('p', 'pref-desc',
        '将重置「<b>' + App.esc(scopeTitle()) + '</b>」中 <b>' + targets.length + '</b> 道' + label + '的本轮作答状态。<br><br>' +
        '你的<b>错题本记录、累计错次、艾宾浩斯复习计划与个人笔记均会完整保留</b>，不会丢失。');
      body.style.fontSize = '13.5px';
      body.style.color = 'var(--text)';

      App.Modal.open({
        title: '确认重做' + label,
        body: body,
        buttons: [
          { label: '取消', cls: 'sm', onClick: function () { App.Modal.close(); } },
          {
            label: '确认重做',
            cls: 'pri sm',
            onClick: function () {
              App.Store.delBatch('attempts', targets.map(function (q) { return q.id; }));
              App.Modal.close();
              App.QuizUI.resetSessionFor(targets.map(function (q) { return q.id; }));
              S.idx = 0;
              S.locked = false;
              S.sel = [];
              App.QuizUI.render();
              CardUI.render(true);
              App.toast('已重置 ' + targets.length + ' 题的本轮作答');
            },
          },
        ],
      });
    },

    invalidate: function () {
      _cache = { pool: null, items: [], lastIdx: -1 };
    },
  };

  App.CardUI = CardUI;
})(window.TTSX = window.TTSX || {});
