(function (App) {
  'use strict';

  // 在「错题本 / 今日待复习」模式下，默认给用户干净的二次自测状态，
  // 只有本次会话里实际提交过的题才显示锁定状态，避免每题都要先点「重做本题」。
  // Map<qId, 'ok' | 'bad' | 'done'> 同步提供给答题卡与顶部进度条。
  const _sessionAnswered = new Map();
  let _autoNextTimer = null;
  let _noteSaveTimer = null;
  let _lastCaseText = null;
  let _caseCollapsed = false;
  let _navDir = null; // 'next' | 'prev' | 'fade' | null

  function cancelAutoNext() {
    clearTimeout(_autoNextTimer);
    _autoNextTimer = null;
  }

  function isReviewMode() {
    const m = App.Pool.state.mode;
    return m === 'due' || m === 'wrong';
  }

  function sessionProgress() {
    const pool = App.Pool.state.pool || [];
    let done = 0, ok = 0, bad = 0;
    for (let i = 0; i < pool.length; i++) {
      const r = _sessionAnswered.get(pool[i].id);
      if (r) {
        done++;
        if (r === 'ok') ok++;
        else if (r === 'bad') bad++;
      }
    }
    return { total: pool.length, done: done, ok: ok, bad: bad };
  }

  function buildMetaMasteryHtml(q) {
    const S = App.Pool.state;
    const mas = App.Store.mem.mastery[q.id];
    const parts = [];
    const need = (App.Store.mem.prefs && App.Store.mem.prefs.graduateStreak) || 2;
    const now = Date.now();

    if (S.mode === 'due') {
      if (mas) {
        const od = App.SRS ? App.SRS.getOverdueDays(mas.nextReviewAt, now) : -1;
        if (od > 0) parts.push('<span class="tag bad">逾期 ' + od + ' 天</span>');
        else if (od === 0) parts.push('<span class="tag warn">今日到期</span>');
        else if (mas.nextReviewAt) parts.push('<span class="tag ok">已顺延·' + App.esc(App.formatDueDate(mas.nextReviewAt)) + '</span>');

        const stage = Math.min((mas.srsStage || 0) + 1, (App.SRS && App.SRS.DAYS ? App.SRS.DAYS.length : 5));
        if (mas.inWrongBook) {
          parts.push('<span class="tag grp">第 ' + stage + ' 阶 · 连对 ' + (mas.correctStreak || 0) + '/' + need + '</span>');
          if (mas.wrongCount > 0) parts.push('<span class="tag bad">错 ' + mas.wrongCount + ' 次</span>');
        } else if (mas.wrongCount > 0 && !mas.wrongRemoved) {
          parts.push('<span class="tag ok">已斩 · 第 ' + stage + ' 阶巩固</span>');
        } else {
          parts.push('<span class="tag grp">第 ' + stage + ' 阶复习</span>');
        }
      }
      return parts.join('');
    }

    if (S.mode === 'wrong') {
      if (mas && mas.inWrongBook) {
        parts.push('<span class="tag bad">错 ' + mas.wrongCount + ' 次 · 连对 ' + (mas.correctStreak || 0) + '/' + need + '</span>');
        const od = App.SRS ? App.SRS.getOverdueDays(mas.nextReviewAt, now) : -1;
        if (od > 0) parts.push('<span class="tag warn">逾期 ' + od + ' 天</span>');
        else if (od === 0) parts.push('<span class="tag warn">今日到期</span>');
        else if (mas.nextReviewAt) parts.push('<span class="tag ghost">' + App.esc(App.formatDueDate(mas.nextReviewAt)) + '复习</span>');
        const lw = App.SRS ? App.SRS.formatLastWrong(mas.lastWrongAt, now) : '';
        if (lw) parts.push('<span class="tag ghost">' + App.esc(lw) + '</span>');
      } else if (mas && mas.wrongCount > 0) {
        parts.push('<span class="tag ok">曾错 ' + mas.wrongCount + ' 次·' + (mas.wrongRemoved ? '已移除' : '已斩') + '</span>');
      }
      return parts.join('');
    }

    if (mas && mas.wrongCount > 0) {
      if (mas.inWrongBook) {
        parts.push('<span class="tag bad">错 ' + mas.wrongCount + ' 次</span>');
      } else if (mas.wrongRemoved) {
        parts.push('<span class="tag ghost">曾错 ' + mas.wrongCount + ' 次</span>');
      } else {
        parts.push('<span class="tag ok">曾错 ' + mas.wrongCount + ' 次·已斩</span>');
      }
    }
    return parts.join('');
  }

  function refreshMetaMastery(q) {
    const el = document.getElementById('qmetaSrs');
    if (el && q) el.innerHTML = buildMetaMasteryHtml(q);
  }

  function updateReviewBar() {
    const bar = document.getElementById('reviewBar');
    if (!bar || !isReviewMode()) return;
    const S = App.Pool.state;
    const sp = sessionProgress();
    const prog = document.getElementById('rbProg');
    if (prog) {
      const finished = sp.total > 0 && sp.done >= sp.total;
      prog.className = 'rb-prog' + (finished ? ' fin' : '');
      prog.textContent = finished
        ? ('本轮已刷完 ' + sp.done + '/' + sp.total)
        : ('本轮 ' + sp.done + '/' + sp.total);
    }
    const refBtn = document.getElementById('rbRefresh');
    if (refBtn) {
      const liveRows = App.Pool.getReviewRows(S.mode);
      const liveCnt = S.reviewSubj && S.reviewSubj !== 'all'
        ? liveRows.filter(function (m) { const q = App.Pool.byId[m.id]; return q && (q.subject || '其他') === S.reviewSubj; }).length
        : liveRows.length;
      const needRefresh = (sp.total > 0 && sp.done >= sp.total) || liveCnt !== S.pool.length;
      refBtn.classList.toggle('hi', needRefresh);
    }
  }

  function renderReviewBar() {
    const S = App.Pool.state;
    const bar = App.el('div', 'review-bar');
    bar.id = 'reviewBar';

    const top = App.el('div', 'rb-top');
    const left = App.el('div', 'rb-info');
    const title = S.mode === 'due' ? '艾宾浩斯复习' : '错题库';
    left.appendChild(App.el('span', 'rb-title', title));

    const sp = sessionProgress();
    const finished = sp.total > 0 && sp.done >= sp.total;
    const prog = App.el('span', 'rb-prog' + (finished ? ' fin' : ''),
      finished ? ('本轮已刷完 ' + sp.done + '/' + sp.total) : ('本轮 ' + sp.done + '/' + sp.total));
    prog.id = 'rbProg';
    left.appendChild(prog);

    if (S.mode === 'due' && App.SRS) {
      const ds = App.SRS.getDueStats();
      if (ds.overdue > 0) {
        left.appendChild(App.el('span', 'rb-overdue', '含 ' + ds.overdue + ' 逾期'));
      }
    }
    top.appendChild(left);

    const ctrls = App.el('div', 'rb-ctrls');
    const sorts = App.Pool.REVIEW_SORTS[S.mode] || [];
    if (sorts.length) {
      const curSort = App.Pool.getReviewSort(S.mode);
      const sel = document.createElement('select');
      sel.className = 'rb-sort';
      sel.title = '切换题目排序方式';
      sel.setAttribute('aria-label', '排序方式');
      sorts.forEach(function (opt) {
        const o = document.createElement('option');
        o.value = opt.id;
        o.textContent = opt.label;
        if (opt.id === curSort) o.selected = true;
        sel.appendChild(o);
      });
      sel.onchange = function () {
        App.Pool.setReviewSort(S.mode, sel.value);
        App.Pool.build(true);
        App.CardUI.invalidate();
        QuizUI.render();
        const chosen = sorts.find(function (x) { return x.id === sel.value; });
        if (chosen) App.toast('已按「' + chosen.label + '」重排');
      };
      ctrls.appendChild(sel);
    }

    const refBtn = App.el('button', 'rb-refresh', '刷新队列');
    refBtn.id = 'rbRefresh';
    refBtn.type = 'button';
    refBtn.title = '移除本轮已斩/已顺延的题目并重新排序';
    refBtn.onclick = function () {
      _sessionAnswered.clear();
      App.Pool.build(true);
      App.CardUI.invalidate();
      renderTree();
      QuizUI.render();
      App.toast('已刷新队列（共 ' + App.Pool.state.pool.length + ' 题）');
    };
    ctrls.appendChild(refBtn);

    if (S.pool.length) {
      const clrBtn = App.el('button', 'rb-refresh rb-del', '清空');
      clrBtn.id = 'rbClear';
      clrBtn.type = 'button';
      clrBtn.title = S.mode === 'due'
        ? '清空当前艾宾浩斯复习排期（不影响错题本与原题记录）'
        : '从错题本移除当前列表（不影响错题本身作答记录）';
      clrBtn.onclick = function () {
        const ids = S.pool.map(function (q) { return q.id; });
        if (!ids.length) return;
        const isDue = S.mode === 'due';
        const mBody = App.el('p', 'pref-desc', isDue
          ? ('将清空当前队列中 <b>' + ids.length + '</b> 题的艾宾浩斯复习计划。<br><br>不会影响错题本、已做记录与笔记。')
          : ('将从错题本中移除当前列表的 <b>' + ids.length + '</b> 条记录。<br><br><b>不影响错题本身的作答记录</b>（原试卷错题状态、累计错次、艾宾浩斯计划与个人笔记均保留）。'));
        mBody.style.fontSize = '13.5px';
        mBody.style.color = 'var(--text)';
        App.Modal.open({
          title: isDue ? '清空艾宾浩斯复习记录' : '清空错题本记录',
          body: mBody,
          buttons: [
            { label: '取消', cls: 'sm', onClick: function () { App.Modal.close(); } },
            {
              label: '确认删除 ' + ids.length + ' 条',
              cls: 'danger sm',
              onClick: function () {
                App.Modal.close();
                const cnt = isDue
                  ? App.SRS.removeBatchFromEbbinghaus(ids)
                  : App.SRS.removeBatchFromWrongBook(ids);
                QuizUI.resetSessionFor(ids);
                App.Pool.build(true);
                App.CardUI.invalidate();
                renderTree();
                QuizUI.render();
                App.toast(isDue ? ('已清空 ' + cnt + ' 条复习计划') : ('已从错题本移除 ' + cnt + ' 条记录'));
              },
            },
          ],
        });
      };
      ctrls.appendChild(clrBtn);
    }
    top.appendChild(ctrls);
    bar.appendChild(top);

    // 来源筛选条（模拟题 / 历年真题，当两种来源同时存在或已筛选时展示）
    const bankInfo = App.Pool.reviewBanks ? App.Pool.reviewBanks(S.mode) : { total: 0, mock: 0, zhenti: 0 };
    if ((bankInfo.mock > 0 && bankInfo.zhenti > 0) || (S.reviewBank && S.reviewBank !== 'all')) {
      const brow = App.el('div', 'rb-subjs rb-banks');
      [
        ['all', '全部来源', bankInfo.total],
        ['mock', '模拟题', bankInfo.mock],
        ['zhenti', '历年真题', bankInfo.zhenti],
      ].forEach(function (pair) {
        const bk = pair[0], lbl = pair[1], cnt = pair[2];
        if (bk !== 'all' && cnt === 0 && S.reviewBank !== bk) return;
        const active = (S.reviewBank || 'all') === bk;
        const c = App.el('button', 'rb-chip' + (active ? ' on' : ''), lbl + ' <span class="n">' + cnt + '</span>');
        c.type = 'button';
        c.onclick = function () {
          if ((S.reviewBank || 'all') === bk) return;
          S.reviewBank = bk;
          S.reviewSubj = 'all';
          App.Pool.build(true);
          App.CardUI.invalidate();
          QuizUI.render();
        };
        brow.appendChild(c);
      });
      bar.appendChild(brow);
    }

    // 科目筛选条（存在 2 个及以上科目时展示）
    const subjInfo = App.Pool.reviewSubjects(S.mode);
    if (subjInfo.list.length > 1 || (S.reviewSubj && S.reviewSubj !== 'all')) {
      const row = App.el('div', 'rb-subjs');
      const allChip = App.el('button', 'rb-chip' + ((!S.reviewSubj || S.reviewSubj === 'all') ? ' on' : ''),
        '全部 <span class="n">' + subjInfo.total + '</span>');
      allChip.type = 'button';
      allChip.onclick = function () {
        if (!S.reviewSubj || S.reviewSubj === 'all') return;
        S.reviewSubj = 'all';
        App.Pool.build(true);
        App.CardUI.invalidate();
        QuizUI.render();
      };
      row.appendChild(allChip);

      subjInfo.list.forEach(function (item) {
        const active = S.reviewSubj === item.subj;
        const c = App.el('button', 'rb-chip' + (active ? ' on' : ''),
          App.esc(item.subj) + ' <span class="n">' + item.count + '</span>');
        c.type = 'button';
        c.onclick = function () {
          if (S.reviewSubj === item.subj) return;
          S.reviewSubj = item.subj;
          App.Pool.build(true);
          App.CardUI.invalidate();
          QuizUI.render();
        };
        row.appendChild(c);
      });
      bar.appendChild(row);
    }

    return bar;
  }

  function renderBankFilterBar() {
    const S = App.Pool.state;
    if (S.mode !== 'fav' && S.mode !== 'graduated') return null;
    const bankInfo = App.Pool.reviewBanks ? App.Pool.reviewBanks(S.mode) : { total: 0, mock: 0, zhenti: 0 };
    if (!((bankInfo.mock > 0 && bankInfo.zhenti > 0) || (S.reviewBank && S.reviewBank !== 'all'))) return null;
    const bar = App.el('div', 'review-bar');
    const top = App.el('div', 'rb-top');
    const left = App.el('div', 'rb-info');
    left.appendChild(App.el('span', 'rb-title', S.mode === 'fav' ? '收藏夹' : '已斩错题'));
    left.appendChild(App.el('span', 'rb-prog', '共 ' + S.pool.length + ' 题'));
    top.appendChild(left);
    bar.appendChild(top);
    const brow = App.el('div', 'rb-subjs rb-banks');
    [
      ['all', '全部来源', bankInfo.total],
      ['mock', '模拟题', bankInfo.mock],
      ['zhenti', '历年真题', bankInfo.zhenti],
    ].forEach(function (pair) {
      const bk = pair[0], lbl = pair[1], cnt = pair[2];
      if (bk !== 'all' && cnt === 0 && S.reviewBank !== bk) return;
      const active = (S.reviewBank || 'all') === bk;
      const c = App.el('button', 'rb-chip' + (active ? ' on' : ''), lbl + ' <span class="n">' + cnt + '</span>');
      c.type = 'button';
      c.onclick = function () {
        if ((S.reviewBank || 'all') === bk) return;
        S.reviewBank = bk;
        App.Pool.build(true);
        App.CardUI.invalidate();
        QuizUI.render();
      };
      brow.appendChild(c);
    });
    bar.appendChild(brow);
    return bar;
  }

  function renderTopicBar() {
    const S = App.Pool.state;
    const ret = App.Pool.peekReturn ? App.Pool.peekReturn() : null;
    if (S.mode !== 'topic' && !ret) return null;

    const bar = App.el('div', 'topic-bar');
    const top = App.el('div', 'tb-top');
    const left = App.el('div', 'tb-info');

    if (S.mode === 'topic' && S.topic) {
      left.appendChild(App.el('span', 'tb-badge', '同考点连刷'));
      left.appendChild(App.el('span', 'tb-title', App.esc(S.topic.label || '专题练习')));
    } else if (ret) {
      left.appendChild(App.el('span', 'tb-badge', '来源跳转'));
      left.appendChild(App.el('span', 'tb-title', '查看关联原题'));
    }
    top.appendChild(left);

    if (ret && App.popReturnContext) {
      const backBtn = App.el('button', 'tb-back', '← 返回' + App.esc(ret.label || '原进度'));
      backBtn.type = 'button';
      backBtn.onclick = function () { App.popReturnContext(); };
      top.appendChild(backBtn);
    }
    bar.appendChild(top);

    if (S.mode === 'topic' && S.topic && Array.isArray(S.topic.ids)) {
      const allIds = S.topic.ids;
      let wrongCnt = 0, todoCnt = 0;
      const mastery = App.Store.mem.mastery;
      const attempts = App.Store.mem.attempts;
      for (let i = 0; i < allIds.length; i++) {
        const id = allIds[i];
        if (mastery[id] && mastery[id].inWrongBook) wrongCnt++;
        if (!(attempts[id] && attempts[id].locked)) todoCnt++;
      }
      const curF = S.topic.filter || 'all';
      const row = App.el('div', 'rb-subjs');
      [
        ['all', '全部', allIds.length],
        ['wrong', '错题', wrongCnt],
        ['todo', '未做', todoCnt],
      ].forEach(function (item) {
        const fk = item[0], lbl = item[1], cnt = item[2];
        if (fk !== 'all' && cnt === 0) return;
        const c = App.el('button', 'rb-chip' + (curF === fk ? ' on' : ''), lbl + ' <span class="n">' + cnt + '</span>');
        c.type = 'button';
        c.onclick = function () {
          if ((S.topic.filter || 'all') === fk) return;
          S.topic.filter = fk;
          App.Pool.build(true);
          App.CardUI.invalidate();
          QuizUI.render();
        };
        row.appendChild(c);
      });
      bar.appendChild(row);
    }

    return bar;
  }

  function renderBankFilterBar() {
    const S = App.Pool.state;
    if (S.mode !== 'fav' && S.mode !== 'graduated') return null;
    const bankInfo = App.Pool.reviewBanks ? App.Pool.reviewBanks(S.mode) : { total: 0, mock: 0, zhenti: 0 };
    if (!((bankInfo.mock > 0 && bankInfo.zhenti > 0) || (S.reviewBank && S.reviewBank !== 'all'))) return null;
    const bar = App.el('div', 'review-bar');
    const top = App.el('div', 'rb-top');
    const left = App.el('div', 'rb-info');
    left.appendChild(App.el('span', 'rb-title', S.mode === 'fav' ? '收藏夹' : '已斩错题'));
    left.appendChild(App.el('span', 'rb-prog', '共 ' + S.pool.length + ' 题'));
    top.appendChild(left);
    bar.appendChild(top);
    const brow = App.el('div', 'rb-subjs rb-banks');
    [
      ['all', '全部来源', bankInfo.total],
      ['mock', '模拟题', bankInfo.mock],
      ['zhenti', '历年真题', bankInfo.zhenti],
    ].forEach(function (pair) {
      const bk = pair[0], lbl = pair[1], cnt = pair[2];
      if (bk !== 'all' && cnt === 0 && S.reviewBank !== bk) return;
      const active = (S.reviewBank || 'all') === bk;
      const c = App.el('button', 'rb-chip' + (active ? ' on' : ''), lbl + ' <span class="n">' + cnt + '</span>');
      c.type = 'button';
      c.onclick = function () {
        if ((S.reviewBank || 'all') === bk) return;
        S.reviewBank = bk;
        App.Pool.build(true);
        App.CardUI.invalidate();
        QuizUI.render();
      };
      brow.appendChild(c);
    });
    bar.appendChild(brow);
    return bar;
  }

  function scrollTopInstant() {
    const m = document.getElementById('quizMain');
    if (m) m.scrollTop = 0;
  }

  function revealVerdict() {
    setTimeout(function () {
      const v = document.getElementById('verdict');
      if (!v || !v.classList.contains('show')) return;
      const main = document.getElementById('quizMain');
      const nav = document.querySelector('.navbar');
      const bottomLimit = nav ? nav.getBoundingClientRect().top : main.getBoundingClientRect().bottom;
      const over = v.getBoundingClientRect().bottom - bottomLimit + 14;
      if (over > 0) main.scrollBy({ top: over, behavior: 'smooth' });
    }, 60);
  }

  function updateHStat() {
    const st = App.Pool.globalStats();
    const h = document.getElementById('hstat');
    if (h) {
      h.innerHTML = '共 <b>' + st.total + '</b> 题　已做 <b>' + st.done + '</b>　正确率 <b>' + st.pct + '%</b>';
    }
  }

  function renderTree() {
    const nav = document.getElementById('tree');
    if (!nav) return;
    nav.innerHTML = '';
    const S = App.Pool.state;
    const st = App.Pool.globalStats();
    const dueCnt = App.SRS.getDueIds().length;

    const quick = App.el('div', 'grp open');
    quick.appendChild(App.el('div', 'grphead', '<span class="arw">▶</span>练习与复习'));
    const qb = App.el('div', 'grpbody');
    [
      ['normal', '全部题目', st.total],
      ['due', '今日待复习', dueCnt],
      ['wrong', '错题本', st.wrongNow],
      ['fav', '收藏夹', st.favCount],
      ['graduated', '已斩错题', st.gradCount],
    ].forEach(function (item) {
      const m = item[0], label = item[1], cnt = item[2];
      const active = S.mode === m && (m !== 'normal' || S.filterKey === 'all');
      const d = App.el(
        'div',
        'leaf' + (active ? ' on' : ''),
        '<span class="dot"></span><span>' + label + '</span><span class="n">' + cnt + '</span>'
      );
      d.onclick = function () {
        _sessionAnswered.clear();
        if (App.Pool.clearReturn) App.Pool.clearReturn();
        S.mode = m;
        S.filterKey = 'all';
        S.reviewSubj = 'all';
        S.reviewBank = 'all';
        App.Pool.build(m !== 'normal');
        App.CardUI.invalidate();
        renderTree();
        QuizUI.render();
        App.closeDrawers();
      };
      qb.appendChild(d);
    });
    const kbCnt = Object.keys(App.Store.mem.aiCache || {}).filter(function (id) {
      const rec = App.Store.mem.aiCache[id];
      return !!(App.Pool.byId[id] && rec && rec.text && rec.inKB !== false);
    }).length;
    const kbLeaf = App.el(
      'div',
      'leaf',
      '<span class="dot"></span><span>知识点狂背本</span><span class="n">' + kbCnt + '</span>'
    );
    kbLeaf.onclick = function () {
      App.closeDrawers();
      if (App.showKB) App.showKB();
    };
    qb.appendChild(kbLeaf);
    quick.appendChild(qb);
    nav.appendChild(quick);

    function openTreeKey(key, isZt) {
      if (App.Pool.clearReturn) App.Pool.clearReturn();
      S.mode = 'normal';
      S.filterKey = key;
      App.Store.setMeta('lastKey', key);
      App.Store.setTreeOpen(isZt ? 'lastKeyZhenti' : 'lastKeyMock', key);
      App.Pool.build(false);
      App.CardUI.invalidate();
      renderTree();
      QuizUI.render();
      App.closeDrawers();
    }

    // 零级目录一：模拟题库
    const mockRoot = App.el('div', 'grp grp-root');
    const mockSt = App.Pool.bankStats('mock');
    if (App.Store.treeOpenOf('root:mock', true)) mockRoot.classList.add('open');
    const mockHead = App.el('div', 'grphead grphead-root', '<span class="arw">▶</span>模拟题库<span class="cnt">' + mockSt.total + '</span>');
    mockHead.onclick = function () { App.Store.setTreeOpen('root:mock', mockRoot.classList.toggle('open')); };
    mockRoot.appendChild(mockHead);
    const mockBody = App.el('div', 'grpbody');

    Object.keys(TREE).forEach(function (cat) {
      const papers = TREE[cat];
      const g = App.el('div', 'grp');
      const total = Object.values(papers).reduce(function (a, b) { return a + b.count; }, 0);
      const head = App.el('div', 'grphead', '<span class="arw">▶</span>' + App.esc(cat) + '<span class="cnt">' + total + '</span>');
      const body = App.el('div', 'grpbody');
      const catKey = 'cat:' + cat;
      if (App.Store.treeOpenOf(catKey, false)) g.classList.add('open');
      head.onclick = function (e) { e.stopPropagation(); App.Store.setTreeOpen(catKey, g.classList.toggle('open')); };
      g.appendChild(head);

      const subjOrder = [];
      const groups = {};
      Object.keys(papers).forEach(function (name) {
        const info = papers[name];
        if (!groups[info.subject]) {
          groups[info.subject] = [];
          subjOrder.push(info.subject);
        }
        groups[info.subject].push([name, info]);
      });

      subjOrder.forEach(function (subj) {
        const items = groups[subj];
        const sub = App.el('div', 'grp');
        const subTotal = items.reduce(function (a, b) { return a + b[1].count; }, 0);
        const subHead = App.el('div', 'grphead', '<span class="arw">▶</span>' + App.esc(subj) + '<span class="cnt">' + subTotal + '</span>');
        subHead.style.fontWeight = '400';
        subHead.style.fontSize = '12.5px';
        const subBody = App.el('div', 'grpbody');
        const subKey = 'subj:' + cat + '|' + subj;
        if (App.Store.treeOpenOf(subKey, false)) sub.classList.add('open');
        subHead.onclick = function (e) {
          e.stopPropagation();
          App.Store.setTreeOpen(subKey, sub.classList.toggle('open'));
        };

        items.forEach(function (pair) {
          const name = pair[0], info = pair[1];
          const key = 'paper:' + name;
          const active = S.filterKey === key && S.mode === 'normal';
          const myAnsCnt = (App.Pool.byPaper[name] || []).reduce(function (n, q) {
            return n + (App.effAnswer(q) ? 1 : 0);
          }, 0);
          const badge = myAnsCnt ? (myAnsCnt + '/' + info.count) : '无答案';
          const d = App.el(
            'div',
            'leaf' + (active ? ' on' : ''),
            '<span class="dot"></span><span>' + App.esc(App.shorten(name)) + '</span><span class="n">' + badge + '</span>'
          );
          if (!myAnsCnt) d.style.opacity = '.65';
          d.onclick = function () { openTreeKey(key, false); };
          subBody.appendChild(d);
        });
        sub.appendChild(subHead);
        sub.appendChild(subBody);
        body.appendChild(sub);
      });

      g.appendChild(body);
      mockBody.appendChild(g);
    });
    mockRoot.appendChild(mockBody);
    nav.appendChild(mockRoot);

    // 零级目录二：历年真题（2007–2026），下设同级一级目录「按年份」与「按章节」
    const zt = (typeof ZHENTI_TREE !== 'undefined' && ZHENTI_TREE) ? ZHENTI_TREE : { byYear: {}, byChapter: {}, subjectOrder: [] };
    const ztSt = App.Pool.bankStats('zhenti');
    if (ztSt.total > 0) {
      const ztRoot = App.el('div', 'grp grp-root');
      if (App.Store.treeOpenOf('root:zhenti', true)) ztRoot.classList.add('open');
      const ztHead = App.el('div', 'grphead grphead-root', '<span class="arw">▶</span>历年真题（2007–2026）<span class="cnt">' + ztSt.total + '</span>');
      ztHead.onclick = function () { App.Store.setTreeOpen('root:zhenti', ztRoot.classList.toggle('open')); };
      ztRoot.appendChild(ztHead);
      const ztBody = App.el('div', 'grpbody');

      // 一级目录 1：按年份
      const yrGrp = App.el('div', 'grp');
      if (App.Store.treeOpenOf('zt:byYear', false)) yrGrp.classList.add('open');
      const yrHead = App.el('div', 'grphead', '<span class="arw">▶</span>按年份<span class="cnt">' + Object.keys(zt.byYear || {}).length + ' 卷</span>');
      yrHead.onclick = function (e) { e.stopPropagation(); App.Store.setTreeOpen('zt:byYear', yrGrp.classList.toggle('open')); };
      yrGrp.appendChild(yrHead);
      const yrBody = App.el('div', 'grpbody');
      Object.keys(zt.byYear || {}).forEach(function (name) {
        const info = zt.byYear[name];
        const key = 'paper:' + name;
        const active = S.filterKey === key && S.mode === 'normal';
        const d = App.el('div', 'leaf' + (active ? ' on' : ''),
          '<span class="dot"></span><span>' + App.esc(name) + '</span><span class="n">' + info.count + '</span>');
        d.onclick = function () { openTreeKey(key, true); };
        yrBody.appendChild(d);
      });
      yrGrp.appendChild(yrBody);
      ztBody.appendChild(yrGrp);

      // 一级目录 2：按章节（与按年份同级）
      const chGrp = App.el('div', 'grp');
      if (App.Store.treeOpenOf('zt:byChapter', false)) chGrp.classList.add('open');
      const chHead = App.el('div', 'grphead', '<span class="arw">▶</span>按章节<span class="cnt">' + (zt.subjectOrder || []).length + ' 科</span>');
      chHead.onclick = function (e) { e.stopPropagation(); App.Store.setTreeOpen('zt:byChapter', chGrp.classList.toggle('open')); };
      chGrp.appendChild(chHead);
      const chBody = App.el('div', 'grpbody');
      (zt.subjectOrder || Object.keys(zt.byChapter || {})).forEach(function (subj) {
        const chMap = (zt.byChapter && zt.byChapter[subj]) || {};
        const chNames = Object.keys(chMap);
        if (!chNames.length) return;
        const sub = App.el('div', 'grp');
        const subTotal = chNames.reduce(function (n, c) { return n + chMap[c].count; }, 0);
        const subHead = App.el('div', 'grphead', '<span class="arw">▶</span>' + App.esc(subj) + '<span class="cnt">' + subTotal + '</span>');
        subHead.style.fontWeight = '400';
        subHead.style.fontSize = '12.5px';
        const subKey = 'ztch:' + subj;
        if (App.Store.treeOpenOf(subKey, false)) sub.classList.add('open');
        subHead.onclick = function (e) { e.stopPropagation(); App.Store.setTreeOpen(subKey, sub.classList.toggle('open')); };
        const subBody = App.el('div', 'grpbody');
        chNames.forEach(function (ch) {
          const key = 'zch:' + subj + '|' + ch;
          const active = S.filterKey === key && S.mode === 'normal';
          const d = App.el('div', 'leaf' + (active ? ' on' : ''),
            '<span class="dot"></span><span>' + App.esc(ch) + '</span><span class="n">' + chMap[ch].count + '</span>');
          d.onclick = function () { openTreeKey(key, true); };
          subBody.appendChild(d);
        });
        sub.appendChild(subHead);
        sub.appendChild(subBody);
        chBody.appendChild(sub);
      });
      chGrp.appendChild(chBody);
      ztBody.appendChild(chGrp);

      ztRoot.appendChild(ztBody);
      nav.appendChild(ztRoot);
    }
  }

  function renderFillInputs(q, rec, isLocked) {
    const box = App.el('div', 'fill-grid');
    const blanks = q.blanks || q.answer || [];
    const n = blanks.length;
    for (let i = 0; i < n; i++) {
      const row = App.el('div', 'fill-item');
      row.appendChild(App.el('span', 'fill-idx', String(i + 1)));
      const inp = App.el('input');
      inp.placeholder = '第 ' + (i + 1) + ' 空';
      inp.dataset.i = String(i);
      inp.id = 'fillInp_' + i;
      if (rec && rec.sel && rec.sel[i]) inp.value = rec.sel[i];
      if (isLocked) inp.disabled = true;

      // 实时同步题干里的行内填空芯片
      inp.oninput = function () {
        const chip = document.querySelector('.blank-chip[data-bi="' + i + '"]');
        if (chip) {
          const val = inp.value.trim();
          chip.textContent = (i + 1) + (val ? ' ' + val : '');
          chip.classList.toggle('filled', !!val);
        }
      };
      inp.onfocus = function () {
        document.querySelectorAll('.blank-chip.focus').forEach(function (c) { c.classList.remove('focus'); });
        const chip = document.querySelector('.blank-chip[data-bi="' + i + '"]');
        if (chip) chip.classList.add('focus');
      };
      inp.onblur = function () {
        const chip = document.querySelector('.blank-chip[data-bi="' + i + '"]');
        if (chip) chip.classList.remove('focus');
      };
      row.appendChild(inp);
      box.appendChild(row);
    }
    return box;
  }

  function renderExpAndNotes(q) {
    const box = App.el('div', 'exp-box');
    box.id = 'expBox';
    const S = App.Pool.state;
    if (S.locked || S.recite) box.classList.add('show');

    // 第一层：官方/外部结构化解析（预留字段，支持长解析小屏折叠）
    if (q.exp) {
      const sec1 = App.el('div', 'exp-sec');
      sec1.appendChild(App.el('div', 'exp-title', '<span>考点解析</span>'));
      const isObj = typeof q.exp === 'object' && q.exp !== null;
      const summary = isObj ? (q.exp.summary || '') : '';
      const detail = isObj ? (q.exp.detail || q.exp.text || '') : String(q.exp);
      const kps = isObj && Array.isArray(q.exp.keypoints) ? q.exp.keypoints : [];

      if (summary) {
        sec1.appendChild(App.el('div', 'exp-summary', App.esc(summary).replace(/\n/g, '<br>')));
      }
      if (detail) {
        const longText = detail.length > 120;
        const detEl = App.el('div', 'exp-detail' + (longText ? ' collapsed' : ''), App.esc(detail));
        sec1.appendChild(detEl);
        if (longText) {
          const moreBtn = App.el('button', 'exp-more', '展开完整解析 ▾');
          moreBtn.onclick = function () {
            const c = detEl.classList.toggle('collapsed');
            moreBtn.textContent = c ? '展开完整解析 ▾' : '收起解析 ▴';
          };
          sec1.appendChild(moreBtn);
        }
      }
      if (kps.length) {
        const kr = App.el('div', 'kp-row');
        kps.forEach(function (kp) { kr.appendChild(App.el('span', 'kp', App.esc(kp))); });
        sec1.appendChild(kr);
      }
      box.appendChild(sec1);
    }

    // 第二层：个人错因标签 + 自由笔记（防抖自动保存）
    const note = App.Store.mem.notes[q.id] || { text: '', tags: [] };
    const tagsSet = new Set(note.tags || []);

    const sec2 = App.el('div', 'exp-sec');
    sec2.appendChild(App.el('div', 'exp-title', '<span>我的错因与笔记</span>'));

    const reasonRow = App.el('div', 'reason-row');
    App.REASON_TAGS.forEach(function (tag) {
      const btn = App.el('button', 'rchip' + (tagsSet.has(tag) ? ' on' : ''), App.esc(tag));
      btn.onclick = function () {
        cancelAutoNext();
        if (tagsSet.has(tag)) tagsSet.delete(tag);
        else tagsSet.add(tag);
        btn.classList.toggle('on', tagsSet.has(tag));
        saveNote(q.id, ta.value, Array.from(tagsSet), stEl);
      };
      reasonRow.appendChild(btn);
    });
    sec2.appendChild(reasonRow);

    const ta = App.el('textarea', 'note-ta');
    ta.placeholder = '记录本题易混点、口诀或视频讲解要点（自动保存）…';
    ta.value = note.text || '';
    const stEl = App.el('div', 'note-st', note.text ? '已保存' : '');
    ta.onfocus = cancelAutoNext;
    ta.oninput = function () {
      stEl.textContent = '保存中…';
      clearTimeout(_noteSaveTimer);
      _noteSaveTimer = setTimeout(function () {
        saveNote(q.id, ta.value, Array.from(tagsSet), stEl);
      }, 320);
    };
    sec2.appendChild(ta);
    sec2.appendChild(stEl);
    box.appendChild(sec2);

    return box;
  }

  function saveNote(qId, text, tags, stEl) {
    const trimmed = text.trim();
    if (!trimmed && !tags.length) {
      App.Store.del('notes', qId);
      if (stEl) stEl.textContent = '';
    } else {
      App.Store.put('notes', { id: qId, text: text, tags: tags, updatedAt: Date.now() });
      if (stEl) stEl.textContent = '已自动保存';
    }
  }

  function paintState() {
    const S = App.Pool.state;
    const q = S.cur;
    if (!q) return;
    const eff = App.effAnswer(q);
    // P0 修复：使用 effAnswer(q) 而非 q.answer，修复自录答案标红 Bug！
    const ans = new Set(eff || []);
    const reveal = S.locked || S.recite;
    document.querySelectorAll('.opt').forEach(function (n) {
      const k = n.dataset.k;
      n.classList.remove('sel', 'ok', 'bad', 'locked');
      if (S.sel.includes(k)) n.classList.add('sel');
      if (S.locked) n.classList.add('locked');
      if (reveal && eff) {
        if (ans.has(k)) n.classList.add('ok');
        else if (S.locked && S.sel.includes(k)) n.classList.add('bad');
      }
    });
  }

  function renderVerdict(srsFeedback) {
    const S = App.Pool.state;
    const q = S.cur;
    const v = document.getElementById('verdict');
    if (!v || !q) return;

    const eff = App.effAnswer(q);
    const att = App.Store.mem.attempts[q.id];
    const mas = App.Store.mem.mastery[q.id];

    if (!S.locked && !S.recite) {
      v.className = 'verdict';
      v.innerHTML = '';
      return;
    }

    if (!eff) {
      v.className = 'verdict show info';
      v.innerHTML =
        (S.locked ? '本题所属试卷未提供官方答案，已记录你的作答。' : '本题暂未录入参考答案。') +
        '<div class="verdict-acts">' +
        '<button class="btn sm" id="vMyAnsBtn">录入本题答案</button>' +
        '<button class="btn sm" id="vBatchBtn">整卷批量录答案</button>' +
        '</div>';
      const b1 = document.getElementById('vMyAnsBtn');
      const b2 = document.getElementById('vBatchBtn');
      if (b1) b1.onclick = function () { App.BatchAns.openSingleModal(q); };
      if (b2) b2.onclick = function () { App.BatchAns.openBatchModal(q.paper); };
      return;
    }

    if (q.type === 'fill') {
      v.className = 'verdict show info';
      const list = (q.blanks || q.answer || []).map(function (b, i) {
        return '<b>' + (i + 1) + '.</b> ' + App.esc(b);
      }).join('　　');
      v.innerHTML = '参考答案：<br>' + list;
      return;
    }

    const letters = eff.map(App.esc).join(' ');
    if (S.recite && !S.locked) {
      v.className = 'verdict show info';
      v.innerHTML = '背题模式 · 正确答案：<b>' + letters + '</b>';
      return;
    }

    const ok = att ? att.ok : false;
    v.className = 'verdict show ' + (ok ? 'ok' : 'bad');
    let html = (ok ? '✓ 回答正确' : '✗ 回答错误') +
      '　正确答案：<b>' + letters + '</b>' +
      (ok ? '' : ('　你的答案：<b>' + (S.sel.length ? S.sel.map(App.esc).join(' ') : '未作答') + '</b>'));

    // 艾宾浩斯复习与移出反馈
    const metaParts = [];
    if (srsFeedback && srsFeedback.graduatedNow) {
      metaParts.push('🎉 连续答对 ' + srsFeedback.gradNeed + ' 次，已自动移出错题本！');
    } else if (mas && mas.inWrongBook) {
      const need = (App.Store.mem.prefs && App.Store.mem.prefs.graduateStreak) || 2;
      metaParts.push('累计错 ' + mas.wrongCount + ' 次 · 连续答对 ' + mas.correctStreak + '/' + need + ' 次移出');
      if (mas.nextReviewAt) metaParts.push('下次复习：' + App.formatDueDate(mas.nextReviewAt));
    } else if (mas && mas.wrongCount > 0 && !mas.wrongRemoved) {
      metaParts.push('曾错 ' + mas.wrongCount + ' 次 · 已移出错题本');
      if (mas.nextReviewAt) metaParts.push('巩固复习：' + App.formatDueDate(mas.nextReviewAt));
    } else if (mas && mas.wrongCount > 0 && mas.wrongRemoved) {
      metaParts.push('曾错 ' + mas.wrongCount + ' 次 · 已从错题本删除');
      if (mas.nextReviewAt) metaParts.push('下次复习：' + App.formatDueDate(mas.nextReviewAt));
    } else if (mas && mas.nextReviewAt) {
      metaParts.push('已排入艾宾浩斯复习：' + App.formatDueDate(mas.nextReviewAt));
    }
    if (metaParts.length) {
      html += '<div class="verdict-meta">' + metaParts.map(App.esc).join('　|　') + '</div>';
    }

    // 快捷操作：手动斩题 / 移回错题本 / 修改自录答案
    const acts = [];
    if (mas && mas.inWrongBook) acts.push('<button class="btn sm" id="vGradBtn">手动斩题（移出错题本）</button>');
    else if ((mas && mas.wrongCount > 0) || !ok) acts.push('<button class="btn sm" id="vReAddWrong">' + (mas && mas.wrongCount > 0 ? '放回错题本' : '加入错题本') + '</button>');
    if (!q.hasAnswer) acts.push('<button class="btn sm" id="vEditAnsBtn">修改自录答案</button>');
    if (acts.length) html += '<div class="verdict-acts">' + acts.join('') + '</div>';

    v.innerHTML = html;

    const gradBtn = document.getElementById('vGradBtn');
    if (gradBtn) {
      gradBtn.onclick = function () {
        cancelAutoNext();
        App.SRS.setWrongBook(q.id, false);
        App.toast('已移出错题本，历史错次已保留');
        refreshMetaMastery(q);
        updateReviewBar();
        renderVerdict();
        App.CardUI.updateSingle(S.idx);
        renderTree();
      };
    }
    const reAddBtn = document.getElementById('vReAddWrong');
    if (reAddBtn) {
      reAddBtn.onclick = function () {
        App.SRS.setWrongBook(q.id, true);
        const ebbOn = !(App.Store.mem.prefs && App.Store.mem.prefs.recordEbbinghaus === false);
        App.toast(ebbOn ? '已重新加入错题本并排入明日复习' : '已加入错题本');
        refreshMetaMastery(q);
        updateReviewBar();
        renderVerdict();
        App.CardUI.updateSingle(S.idx);
        renderTree();
      };
    }
    const editBtn = document.getElementById('vEditAnsBtn');
    if (editBtn) {
      editBtn.onclick = function () { App.BatchAns.openSingleModal(q); };
    }
  }

  function syncToolbar() {
    const S = App.Pool.state;
    const sub = document.getElementById('submitBtn');
    const redo = document.getElementById('redoBtn');
    const exp = document.getElementById('expBox');
    if (sub) sub.style.display = S.locked ? 'none' : '';
    if (redo) redo.style.display = S.locked ? '' : 'none';
    if (exp) exp.classList.toggle('show', S.locked || S.recite);
  }

  const QuizUI = {
    renderTree: renderTree,
    updateHStat: updateHStat,
    isReviewMode: isReviewMode,
    sessionResult: function (qId) {
      return _sessionAnswered.get(qId) || null;
    },
    resetSessionFor: function (ids) {
      ids.forEach(function (id) { _sessionAnswered.delete(id); });
    },
    clearSession: function () {
      _sessionAnswered.clear();
    },

    render: function () {
      cancelAutoNext();
      const S = App.Pool.state;
      const wrap = document.getElementById('wrap');
      updateHStat();

      const bar = document.getElementById('progBar');
      bar.style.width = S.pool.length ? (((S.idx + 1) / S.pool.length) * 100) + '%' : '0';

      if (!S.pool.length) {
        let icon = '◌', msg = '该分类下暂无题目', extra = '';
        if (S.mode === 'due') {
          icon = '✓';
          const up = App.SRS.getNextUpcoming();
          msg = '今日艾宾浩斯复习已全部清空！';
          if (up.ts) {
            extra = '<p style="margin-top:8px;font-size:12.5px">下次复习：<b>' + App.formatDueDate(up.ts) + '</b>（预计 ' + up.count + ' 题）</p>';
          }
          extra += '<div style="margin-top:16px"><button class="btn pri sm" id="emptyGoWrong">去刷错题本</button></div>';
        } else if (S.mode === 'wrong') {
          icon = '✓'; msg = '错题本是空的 —— 继续保持！';
        } else if (S.mode === 'graduated') {
          icon = '☆'; msg = '还没有已斩错题，连续答对 2 次的错题会自动归档到这里';
        } else if (S.mode === 'fav') {
          icon = '☆'; msg = '还没有收藏任何题目';
        } else if (S.mode === 'topic') {
          icon = '✓'; msg = '当前筛选下没有符合条件的同考点题目';
        } else if (S.mode === 'search') {
          msg = S.keyword ? '没有找到包含「' + App.esc(S.keyword) + '」的题目、笔记或 AI 解析' : '输入关键词搜索题干、选项、笔记或 AI 解析';
        }
        wrap.innerHTML = '';
        const emptyTopicBar = renderTopicBar();
        if (emptyTopicBar) wrap.appendChild(emptyTopicBar);
        wrap.appendChild(App.el('div', 'empty', '<div class="big">' + icon + '</div><div>' + msg + '</div>' + extra));
        const gw = document.getElementById('emptyGoWrong');
        if (gw) {
          gw.onclick = function () {
            S.mode = 'wrong'; S.filterKey = 'all';
            App.Pool.build(true); App.CardUI.invalidate(); renderTree(); QuizUI.render();
          };
        }
        document.getElementById('posInfo').textContent = '—';
        document.getElementById('prevBtn').disabled = true;
        document.getElementById('nextBtn').disabled = true;
        App.CardUI.render(false);
        if (App.Draft) App.Draft.onQuestionChange(null);
        return;
      }

      S.idx = Math.max(0, Math.min(S.idx, S.pool.length - 1));
      const q = S.pool[S.idx];
      S.cur = q;

      const att = App.Store.mem.attempts[q.id];
      const freshReview = isReviewMode() && !_sessionAnswered.has(q.id);
      if (freshReview) {
        S.sel = [];
        S.locked = false;
      } else {
        S.sel = (att && att.sel) ? att.sel.slice() : [];
        S.locked = !!(att && att.locked);
      }

      // 底部导航与跨章按钮（修复 P0：首题存在上一章时不禁用）
      document.getElementById('posInfo').textContent = (S.idx + 1) + ' / ' + S.pool.length;
      const pb = document.getElementById('prevBtn');
      const hasPrevChap = S.mode === 'normal' && S.idx === 0 && !!App.Pool.prevPaperKey();
      pb.disabled = S.idx === 0 && !hasPrevChap;
      pb.textContent = hasPrevChap ? '← 上一章' : '← 上一题';

      const nb = document.getElementById('nextBtn');
      const atEnd = S.idx >= S.pool.length - 1;
      const hasNextChap = S.mode === 'normal' && atEnd && !!App.Pool.nextPaperKey();
      nb.disabled = atEnd && !hasNextChap;
      nb.textContent = hasNextChap ? '下一章 →' : '下一题 →';

      wrap.innerHTML = '';
      const topicBar = renderTopicBar();
      if (topicBar) {
        wrap.appendChild(topicBar);
      }
      if (isReviewMode()) {
        wrap.appendChild(renderReviewBar());
      } else {
        const bfBar = renderBankFilterBar();
        if (bfBar) wrap.appendChild(bfBar);
      }
      const animDir = _navDir;
      _navDir = null;
      const animCls = animDir === 'next' ? ' anim-next' : animDir === 'prev' ? ' anim-prev' : animDir === 'fade' ? ' anim-fade' : '';
      const card = App.el('div', 'card' + animCls);

      // 题卡头信息
      const meta = App.el('div', 'qmeta');
      meta.appendChild(App.el('span', 'tag' + (q.type === 'multi' ? ' multi' : ''), App.TYPENAME[q.type] || '单选'));

      // O(1) 题组标记（如：题组 1/3）
      const grpInfo = App.Pool.caseGroupInfo(q);
      if (grpInfo) {
        meta.appendChild(App.el('span', 'tag grp', '题组 ' + grpInfo.pos + '/' + grpInfo.total));
      }

      // 优先显示真题/模拟出处 chip，无出处则显示所属试卷名
      const srcText = q.source || App.shorten(q.paper);
      const srcChip = App.el('span', 'src-chip', App.esc(srcText));
      srcChip.title = srcText;
      meta.appendChild(srcChip);

      const eff = App.effAnswer(q);
      if (!q.hasAnswer) {
        meta.appendChild(eff ? App.el('span', 'tag ghost', '自录答案') : App.el('span', 'tag warn', '无官方答案'));
      }
      const srsSpan = App.el('span', 'qmeta-srs', buildMetaMasteryHtml(q));
      srsSpan.id = 'qmetaSrs';
      meta.appendChild(srsSpan);
      if (q.shared) meta.appendChild(App.el('span', 'tag ghost', '共用选项'));

      function favIconHtml(on) {
        return App.ico ? App.ico(on ? 'starFill' : 'star', 18) : (on ? '★' : '☆');
      }
      const isFav = !!App.Store.mem.fav[q.id];
      const favB = App.el('button', 'fav-mini' + (isFav ? ' on' : ''), favIconHtml(isFav));
      favB.title = '收藏本题';
      favB.onclick = function (e) {
        e.stopPropagation();
        const nowFav = App.Store.toggleFav(q.id);
        favB.innerHTML = favIconHtml(nowFav);
        favB.classList.toggle('on', nowFav);
        App.CardUI.updateSingle(S.idx);
      };
      meta.appendChild(favB);
      card.appendChild(meta);

      if (q.shared) {
        card.appendChild(App.el('div', 'shared-tip', '提示：本题为 B 型共用选项题，相邻题共用同一组备选答案。'));
      }

      const kw = S.mode === 'search' ? S.keyword : '';
      let askText = q.stem;
      let hasCaseBox = false;
      if (q.case && q.stem.startsWith(q.case)) {
        const rest = q.stem.slice(q.case.length).trim();
        if (rest) {
          hasCaseBox = true;
          if (_lastCaseText !== q.case) {
            _lastCaseText = q.case;
            _caseCollapsed = false;
          }
          const cb = App.el('div', 'case-box' + (_caseCollapsed ? ' collapsed' : ''));
          const hd = App.el('div', 'case-hd');
          hd.appendChild(App.el('span', '', '病例资料'));
          const toggleBtn = App.el('button', 'case-toggle', _caseCollapsed ? '展开' : '收起');
          toggleBtn.type = 'button';
          toggleBtn.onclick = function () {
            _caseCollapsed = cb.classList.toggle('collapsed');
            toggleBtn.textContent = _caseCollapsed ? '展开' : '收起';
            if (App.Draft) App.Draft.redraw();
          };
          hd.appendChild(toggleBtn);
          cb.appendChild(hd);
          cb.appendChild(App.el('div', 'case-body', App.highlightText(q.case, kw).replace(/\n/g, '<br>')));
          card.appendChild(cb);
          askText = rest;
        }
      }
      if (!hasCaseBox) {
        _lastCaseText = null;
        _caseCollapsed = false;
      }

      // 题干（短题干加粗突出，长题干恢复正常字重；填空题渲染可点击交互的编号芯片）
      const stem = App.el('div', 'stem' + (askText.length > 42 ? ' long' : ''));
      let stemHtml = App.highlightText(askText, kw).replace(/\n/g, '<br>');
      if (q.type === 'fill') {
        let bi = 0;
        stemHtml = stemHtml.replace(/#_#/g, function () {
          const idx = bi++;
          const val = (S.sel && S.sel[idx]) ? S.sel[idx].trim() : '';
          return '<button type="button" class="blank-chip' + (val ? ' filled' : '') + '" data-bi="' + idx + '">' +
            (idx + 1) + (val ? (' ' + App.esc(val)) : '') + '</button>';
        });
      }
      stem.innerHTML = '<span class="num">' + (S.idx + 1) + '.</span>' + stemHtml;
      if (q.type === 'fill') {
        stem.onclick = function (e) {
          const chip = e.target.closest && e.target.closest('.blank-chip');
          if (!chip) return;
          const inp = document.getElementById('fillInp_' + chip.dataset.bi);
          if (inp) {
            inp.scrollIntoView({ behavior: 'smooth', block: 'center' });
            inp.focus();
          }
        };
      }
      card.appendChild(stem);
      if (q.type === 'multi') {
        card.appendChild(App.el('div', 'multi-tip', '多选题 · 选出所有正确选项'));
      }

      // 选项 / 填空区
      if (q.type === 'fill') {
        card.appendChild(renderFillInputs(q, freshReview ? null : att, S.locked));
      } else {
        const box = App.el('div', 'opts');
        q.options.forEach(function (o) {
          const b = App.el('button', 'opt');
          b.dataset.k = o.k;
          b.innerHTML = '<span class="k">' + App.esc(o.k) + '</span><span class="t">' + App.highlightText(o.text, kw) + '</span>';
          b.onclick = function () { QuizUI.pick(o.k); };
          box.appendChild(b);
        });
        card.appendChild(box);
      }

      // 工具栏
      const tb = App.el('div', 'toolbar');
      if (freshReview) {
        tb.appendChild(App.el('span', 'left-tip', '复习自测中 · 重新作答不丢历史'));
      }
      const ztBtn = App.el('button', 'btn sm zr-btn', '题目检索');
      ztBtn.id = 'zhentiBtn';
      ztBtn.title = '按细分知识点检索同考点真题与模拟题';
      ztBtn.onclick = function () { if (App.ZhentiSearch) App.ZhentiSearch.toggle(q); };
      tb.appendChild(ztBtn);
      const aiBtn = App.el('button', 'btn sm ai-btn' + (App.AI && App.AI.hasCache(q.id) ? ' has-cache' : ''), 'AI 解析');
      aiBtn.id = 'aiBtn';
      aiBtn.onclick = function () { if (App.AI) App.AI.toggle(q); };
      tb.appendChild(aiBtn);
      if (q.type === 'multi' || q.type === 'fill') {
        const sub = App.el('button', 'btn pri', '提交答案');
        sub.id = 'submitBtn';
        sub.style.display = S.locked ? 'none' : '';
        sub.onclick = function () {
          if (q.type === 'fill' || S.sel.length) QuizUI.submit();
          else App.toast('请先选择至少一个选项');
        };
        tb.appendChild(sub);
      }
      if (!q.hasAnswer && !eff) {
        const ba = App.el('button', 'btn sm', '录答案');
        ba.onclick = function () { App.BatchAns.openSingleModal(q); };
        tb.appendChild(ba);
      }
      const redo = App.el('button', 'btn sm', '重做本题');
      redo.id = 'redoBtn';
      redo.style.display = S.locked ? '' : 'none';
      redo.onclick = function () {
        cancelAutoNext();
        if (App.AI && App.AI.close) App.AI.close();
        // 复习模式仅重置本轮自测状态，普通模式清除本轮 attempt，均不删除 mastery 历史
        if (!isReviewMode()) App.Store.del('attempts', q.id);
        _sessionAnswered.delete(q.id);
        S.locked = false;
        S.sel = [];
        QuizUI.render();
        App.CardUI.updateSingle(S.idx);
      };
      tb.appendChild(redo);

      if (S.mode === 'due' || S.mode === 'wrong') {
        const delRec = App.el('button', 'btn sm btn-del-rec', '删除记录');
        delRec.id = 'delRecBtn';
        delRec.title = S.mode === 'due'
          ? '从艾宾浩斯模块删除本题复习计划（不影响错题本与原题记录）'
          : '从错题本删除本题记录（不影响错题本身的作答记录）';
        delRec.onclick = function () {
          cancelAutoNext();
          if (App.AI && App.AI.close) App.AI.close();
          const isDue = S.mode === 'due';
          const curIdx = S.idx;
          App.SRS.captureUndo(q.id, { kind: isDue ? 'delDue' : 'delWrong', idx: curIdx });
          if (isDue) App.SRS.removeFromEbbinghaus(q.id);
          else App.SRS.removeFromWrongBook(q.id);
          _sessionAnswered.delete(q.id);
          S.pool.splice(curIdx, 1);
          if (!S.pool.length) {
            App.Pool.build(true);
          } else {
            S.idx = Math.min(curIdx, S.pool.length - 1);
          }
          App.CardUI.invalidate();
          renderTree();
          QuizUI.render();
          App.SRS.showUndoBar(isDue ? '已删除该复习记录 · 误点可撤回' : '已从错题本删除（保留原题记录）');
        };
        tb.appendChild(delRec);
      }

      const next = App.el('button', 'btn sm tb-next', hasNextChap ? '下一章 →' : '下一题 →');
      next.onclick = QuizUI.goNext;
      tb.appendChild(next);
      card.appendChild(tb);

      // 判定区 + 题目检索区 + AI 解析区 + 双层解析笔记区
      const v = App.el('div', 'verdict');
      v.id = 'verdict';
      card.appendChild(v);
      const zrWrap = App.el('div', 'zr-inline');
      zrWrap.id = 'zrInline';
      card.appendChild(zrWrap);
      const aiWrap = App.el('div', 'ai-inline');
      aiWrap.id = 'aiInline';
      card.appendChild(aiWrap);
      const aiAnchorWrap = App.el('div', 'ai-anchor-slot');
      aiAnchorWrap.id = 'aiAnchorSlot';
      card.appendChild(aiAnchorWrap);
      card.appendChild(renderExpAndNotes(q));

      wrap.appendChild(card);
      updateReviewBar();
      paintState();
      renderVerdict();
      if (App.ZhentiSearch) App.ZhentiSearch.restore(q);
      if (App.AI) App.AI.restore(q);
      App.CardUI.updateCursor(S.idx);
      if (App.Draft) App.Draft.onQuestionChange(q.id);
    },

    pick: function (k) {
      const S = App.Pool.state;
      if (S.locked || !S.cur) return;
      if (App.haptic) App.haptic('tap');
      const q = S.cur;
      if (q.type === 'multi') {
        const i = S.sel.indexOf(k);
        if (i >= 0) S.sel.splice(i, 1);
        else S.sel.push(k);
        paintState();
        return;
      }
      // 单选点选即判：先拍快照供误点无痕撤回
      App.SRS.captureUndo(q.id);
      S.sel = [k];
      paintState();
      this.submit(true);
    },

    submit: function (fromSingleTap) {
      const S = App.Pool.state;
      const q = S.cur;
      if (!q) return;
      const prefs = App.Store.mem.prefs;

      if (q.type === 'fill') {
        const inputs = Array.from(document.querySelectorAll('.fill-grid input'));
        S.sel = inputs.map(function (i) { return i.value.trim(); });
        S.locked = true;
        _sessionAnswered.set(q.id, 'done');
        App.Store.put('attempts', { id: q.id, sel: S.sel.slice(), ok: null, locked: true, updatedAt: Date.now() });
        inputs.forEach(function (i) { i.disabled = true; });
        syncToolbar();
        renderVerdict();
        revealVerdict();
        updateReviewBar();
        App.CardUI.updateSingle(S.idx);
        updateHStat();
        if (prefs && prefs.aiAutoExplain && App.AI && App.AI.autoExplain) {
          App.AI.autoExplain(q);
        }
        return;
      }

      const eff = App.effAnswer(q);
      S.locked = true;

      if (!eff) {
        _sessionAnswered.set(q.id, 'done');
        App.Store.put('attempts', { id: q.id, sel: S.sel.slice(), ok: null, locked: true, updatedAt: Date.now() });
        paintState();
        renderVerdict();
        syncToolbar();
        revealVerdict();
        updateReviewBar();
        App.CardUI.updateSingle(S.idx);
        updateHStat();
        if (fromSingleTap) App.SRS.showUndoBar('已记录作答 · 误点了？');
        if (prefs && prefs.aiAutoExplain && App.AI && App.AI.autoExplain) {
          App.AI.autoExplain(q);
        }
        return;
      }

      const a = eff.slice().sort().join(',');
      const s = S.sel.slice().sort().join(',');
      const ok = a === s;
      _sessionAnswered.set(q.id, ok ? 'ok' : 'bad');
      if (!ok && App.haptic) App.haptic('wrong');

      App.Store.put('attempts', { id: q.id, sel: S.sel.slice(), ok: ok, locked: true, updatedAt: Date.now() });
      const srsRes = App.SRS.recordResult(q.id, ok);

      paintState();
      refreshMetaMastery(q);
      renderVerdict(srsRes);
      syncToolbar();
      revealVerdict();
      updateReviewBar();
      renderTree();
      App.CardUI.updateSingle(S.idx);
      updateHStat();

      if (fromSingleTap) {
        let undoMsg = '✓ 已提交 · 误点可撤回';
        if (!ok) {
          if (srsRes && srsRes.recordedWrong) undoMsg = '✗ 已记错题 · 误点可撤回';
          else if (srsRes && srsRes.recordedEbb) undoMsg = '✗ 已排入复习 · 误点可撤回';
          else undoMsg = '✗ 回答错误 · 误点可撤回';
        }
        App.SRS.showUndoBar(undoMsg);
      }

      // 提交后自动 AI 解析（优先于仅错题展开缓存；触发时不自动跳下一题以免打断阅读）
      let autoAiTriggered = false;
      if (prefs && prefs.aiAutoExplain && App.AI && App.AI.autoExplain) {
        autoAiTriggered = !!App.AI.autoExplain(q);
      } else if (!ok && (!prefs || prefs.aiAutoOpen !== false) && App.AI && App.AI.hasCache(q.id)) {
        App.AI.openCached(q);
      }

      // 可选：答对自动跳下一题（仅单选/多选答对，且非末题，不打断查看错题或自动 AI 解析）
      if (!autoAiTriggered && ok && prefs && prefs.autoNext && !S.recite && S.idx < S.pool.length - 1) {
        _autoNextTimer = setTimeout(function () {
          QuizUI.goNext();
        }, prefs.autoNextDelay || 650);
      }
    },

    undoLast: function () {
      cancelAutoNext();
      if (App.AI && App.AI.close) App.AI.close();
      const res = App.SRS.rollbackUndoDetail ? App.SRS.rollbackUndoDetail() : null;
      if (!res || !res.id) return;
      if (App.haptic) App.haptic('undo');
      const S = App.Pool.state;
      if (res.kind === 'delDue' || res.kind === 'delWrong') {
        App.Pool.build(true);
        const restoredIdx = S.pool.findIndex(function (x) { return x.id === res.id; });
        if (restoredIdx >= 0) S.idx = restoredIdx;
        else if (res.idx >= 0 && S.pool.length) S.idx = Math.min(res.idx, S.pool.length - 1);
        App.CardUI.invalidate();
        renderTree();
        this.render();
        App.toast('已撤回删除');
        return;
      }
      _sessionAnswered.delete(res.id);
      App.toast('已撤回本次作答（未留下错题记录）');
      renderTree();
      if (S.cur && S.cur.id === res.id) {
        this.render();
        App.CardUI.updateSingle(S.idx);
      }
    },

    remember: function () {
      const S = App.Pool.state;
      App.Store.setPos(S.filterKey + '|' + S.mode, S.idx);
      if (S.mode === 'normal') App.Store.setMeta('lastKey', S.filterKey);
    },

    goNext: function () {
      cancelAutoNext();
      App.SRS.clearUndoBar();
      const S = App.Pool.state;
      if (S.idx < S.pool.length - 1) {
        _navDir = 'next';
        S.idx++;
        QuizUI.remember();
        QuizUI.render();
        scrollTopInstant();
        return;
      }
      if (S.mode !== 'normal') return;
      const nk = App.Pool.nextPaperKey();
      if (!nk) return;
      _navDir = 'next';
      S.filterKey = nk;
      App.Store.setMeta('lastKey', nk);
      App.Pool.build(true);
      App.CardUI.invalidate();
      renderTree();
      QuizUI.render();
      scrollTopInstant();
      App.toast('下一章 · ' + App.shorten(nk.slice(6)), 1500);
    },

    goPrev: function () {
      cancelAutoNext();
      App.SRS.clearUndoBar();
      const S = App.Pool.state;
      if (S.idx > 0) {
        _navDir = 'prev';
        S.idx--;
        QuizUI.remember();
        QuizUI.render();
        scrollTopInstant();
        return;
      }
      if (S.mode !== 'normal') return;
      const pk = App.Pool.prevPaperKey();
      if (!pk) return;
      _navDir = 'prev';
      S.filterKey = pk;
      App.Store.setMeta('lastKey', pk);
      App.Pool.build(false);
      S.idx = Math.max(0, S.pool.length - 1);
      App.CardUI.invalidate();
      renderTree();
      QuizUI.render();
      scrollTopInstant();
      App.toast('上一章 · ' + App.shorten(pk.slice(6)), 1500);
    },

    gotoIdx: function (i) {
      cancelAutoNext();
      App.SRS.clearUndoBar();
      _navDir = 'fade';
      App.Pool.state.idx = i;
      this.remember();
      this.render();
      scrollTopInstant();
      if (window.innerWidth < 1120) {
        document.getElementById('cardPanel').classList.remove('open');
        const cs = document.getElementById('cpScrim');
        if (cs) cs.classList.remove('on');
      }
    },

    toggleRecite: function () {
      const S = App.Pool.state;
      S.recite = !S.recite;
      const btn = document.getElementById('reciteBtn');
      if (btn) btn.classList.toggle('active', S.recite);
      App.toast(S.recite ? '已开启背题模式（直接显示答案与笔记）' : '已切换回刷题模式');
      paintState();
      renderVerdict();
      syncToolbar();
      const prefs = App.Store.mem.prefs;
      if (S.recite && S.cur && (!prefs || prefs.aiAutoOpen !== false) && App.AI && App.AI.hasCache(S.cur.id)) {
        App.AI.openCached(S.cur);
      }
    },
  };

  App.QuizUI = QuizUI;
})(window.TTSX = window.TTSX || {});
