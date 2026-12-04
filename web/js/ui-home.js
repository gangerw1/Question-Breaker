(function (App) {
  'use strict';

  const CAT_TABS = [
    { id: 'all', label: '全部', cats: null },
    { id: '狂背专用模拟题', label: '狂背', cats: ['狂背专用模拟题'] },
    { id: '病例分析狂背真题', label: '病例', cats: ['病例分析狂背真题'] },
    { id: '基础强化班-考试', label: '基础强化', cats: ['基础强化班-考试', '基础强化班-文件'] },
    { id: '冲刺班-文件', label: '冲刺', cats: ['冲刺班-文件'] },
    { id: '历年真题专用模拟题', label: '真题模拟', cats: ['历年真题专用模拟题'] },
  ];

  const ZHENTI_MODES = [
    { id: 'year', label: '按年份（2007–2026）' },
    { id: 'chapter', label: '按章节（天天师兄序）' },
  ];

  function getActiveBank() {
    const saved = App.Store ? App.Store.treeOpenOf('hbank', 'mock') : 'mock';
    return saved === 'zhenti' ? 'zhenti' : 'mock';
  }

  function getActiveZhentiMode() {
    const saved = App.Store ? App.Store.treeOpenOf('hzmode', 'year') : 'year';
    return saved === 'chapter' ? 'chapter' : 'year';
  }

  function ico(name, size, fallback) {
    return App.ico ? App.ico(name, size) : (fallback || '');
  }

  function getActiveCatTab() {
    const saved = App.Store.treeOpenOf('hcatTab', 'all');
    for (let i = 0; i < CAT_TABS.length; i++) {
      if (CAT_TABS[i].id === saved) return CAT_TABS[i];
    }
    return CAT_TABS[0];
  }

  function renderWeakness(bank) {
    const wrap = document.getElementById('weakWrap');
    if (!wrap) return;
    const rows = App.Pool.weakChapters(6, bank);
    if (!rows.length) {
      wrap.innerHTML = '';
      return;
    }

    const open = App.Store.treeOpenOf('hweak', false);
    const box = App.el('div', 'weak-box' + (open ? ' open' : ''));
    const head = App.el('button', 'weak-head',
      '<span>' + (bank === 'zhenti' ? '真题薄弱章节排行' : '薄弱章节排行') + '</span>' +
      '<span class="sub">共 ' + rows.length + ' 章 · 点击展开</span>' +
      '<span class="carw">' + ico('chevronRight', 14, '▶') + '</span>');
    head.onclick = function () {
      App.Store.setTreeOpen('hweak', box.classList.toggle('open'));
    };
    box.appendChild(head);

    const body = App.el('div', 'weak-body');
    rows.forEach(function (r) {
      const item = App.el('div', 'weak-item');
      const info = App.el('div', 'weak-info');
      info.innerHTML =
        '<div class="weak-name" title="' + App.esc(r.paper) + '">' + App.esc(r.label) + '</div>' +
        '<div class="weak-meta">' + App.esc(r.subject) + ' · 错率 ' + r.errRate + '% · 累计错 ' + r.wrongHits + ' 次' +
        (r.inWrong ? ('（待攻克 ' + r.inWrong + ' 题）') : '') + '</div>' +
        '<div class="weak-bar"><i style="width:' + Math.max(8, r.errRate) + '%"></i></div>';
      const go = App.el('button', 'weak-go', '去攻克');
      go.onclick = function () { App.enterQuiz(r.filterKey || ('paper:' + r.paper)); };
      item.appendChild(info);
      item.appendChild(go);
      body.appendChild(item);
    });
    box.appendChild(body);

    wrap.innerHTML = '';
    wrap.appendChild(box);
  }

  function renderHome() {
    const activeBank = getActiveBank();
    const gSt = App.Pool.globalStats();
    const mockSt = App.Pool.bankStats('mock');
    const ztSt = App.Pool.bankStats('zhenti');
    const curSt = activeBank === 'zhenti' ? ztSt : mockSt;

    // 顶部零级题库统计摘要
    const meta = document.getElementById('homeMeta');
    if (meta) {
      const bankTitle = activeBank === 'zhenti' ? '306 历年真题（2007–2026）' : '27考研西医综合 · 模拟题库';
      meta.innerHTML = bankTitle + ' · 共 <b>' + curSt.total + '</b> 题' +
        (curSt.done ? (' · 已做 <b>' + curSt.done + '</b> · 正确率 <b>' + curSt.pct + '%</b>') : '');
    }

    // 零级题库切换条（模拟题库 vs 历年真题）
    const bankSwitch = document.getElementById('homeBankSwitch');
    if (bankSwitch) {
      const subM = document.getElementById('bankSubMock');
      const subZ = document.getElementById('bankSubZhenti');
      const progM = document.getElementById('bankProgMock');
      const progZ = document.getElementById('bankProgZhenti');
      if (subM) subM.textContent = mockSt.done ? (mockSt.done + '/' + mockSt.total) : (mockSt.total + '题');
      if (subZ) subZ.textContent = ztSt.done ? (ztSt.done + '/' + ztSt.total) : (ztSt.total + '题');
      if (progM) progM.style.width = (mockSt.total ? Math.round(mockSt.done / mockSt.total * 100) : 0) + '%';
      if (progZ) progZ.style.width = (ztSt.total ? Math.round(ztSt.done / ztSt.total * 100) : 0) + '%';

      bankSwitch.querySelectorAll('.bank-tab').forEach(function (btn) {
        const isOn = btn.dataset.bank === activeBank;
        btn.classList.toggle('on', isOn);
        btn.setAttribute('aria-selected', isOn ? 'true' : 'false');
        btn.onclick = function () {
          if (btn.dataset.bank === getActiveBank()) return;
          App.Store.setTreeOpen('hbank', btn.dataset.bank);
          renderHome();
        };
      });
    }

    // 继续上次（按当前零级题库独立记录）
    const lkKey = activeBank === 'zhenti' ? 'lastKeyZhenti' : 'lastKeyMock';
    let lk = App.Store.treeOpenOf(lkKey, '');
    if (!lk && activeBank === 'mock') {
      const legacy = App.Store.mem.lastKey || '';
      if (legacy && !legacy.startsWith('zch:') && !legacy.startsWith('zsubj:') && legacy !== 'bank:zhenti') {
        const pm = legacy.startsWith('paper:') ? App.Pool.paperMeta[legacy.slice(6)] : null;
        if (!pm || pm.bk !== 'z') lk = legacy;
      }
    }
    const ct = document.getElementById('contTitle');
    const csub = document.getElementById('contSub');
    const contBtn = document.getElementById('contBtn');
    if (contBtn) contBtn.dataset.lastKey = lk || (activeBank === 'zhenti' ? 'paper:2026年真题' : 'bank:mock');
    if (lk && App.Pool.countForKey(lk)) {
      const total = App.Pool.countForKey(lk);
      const pos = Math.min((App.Store.mem.pos[lk + '|normal'] || 0) + 1, total);
      ct.textContent = activeBank === 'zhenti' ? '继续刷真题' : '继续上次';
      csub.textContent = App.Pool.keyLabel(lk) + ' · 第 ' + pos + '/' + total + ' 题';
    } else if (activeBank === 'zhenti') {
      ct.textContent = '开始刷近 20 年真题';
      csub.textContent = '从 2026 年 306 真题第 1 题开始 · 共 ' + ztSt.total + ' 题';
    } else {
      ct.textContent = '开始刷题';
      csub.textContent = '从第一题开始 · 共 ' + mockSt.total + ' 题';
    }

    // 艾宾浩斯今日待复习卡片
    const dueStats = App.SRS.getDueStats ? App.SRS.getDueStats() : { total: App.SRS.getDueIds().length, overdue: 0, inWrong: 0, consolidate: 0 };
    const dueCard = document.getElementById('dueBtn');
    const dueSub = document.getElementById('dueSub');
    const dueCnt = document.getElementById('dueCount');
    if (dueCard && dueSub && dueCnt) {
      dueCard.classList.toggle('has-due', dueStats.total > 0);
      dueCnt.textContent = String(dueStats.total);
      if (dueStats.total > 0) {
        const parts = [];
        if (dueStats.overdue > 0) parts.push('逾期 ' + dueStats.overdue);
        if (dueStats.inWrong > 0) parts.push('未斩 ' + dueStats.inWrong);
        if (dueStats.consolidate > 0) parts.push('巩固 ' + dueStats.consolidate);
        if (!parts.length) {
          parts.push('连对 ' + ((App.Store.mem.prefs && App.Store.mem.prefs.graduateStreak) || 2) + ' 次移出');
        }
        dueSub.textContent = parts.join(' · ');
      } else {
        const up = App.SRS.getNextUpcoming();
        const ebbOn = !(App.Store.mem.prefs && App.Store.mem.prefs.recordEbbinghaus === false);
        dueSub.textContent = up.ts
          ? ('下次 ' + App.formatDueDate(up.ts) + '（' + up.count + '题）')
          : (ebbOn ? '艾宾浩斯自动排期' : '已关闭自动录入');
      }
    }

    // 知识点狂背本入口卡片
    const kbCard = document.getElementById('kbBtn');
    const kbSub = document.getElementById('kbSub');
    const kbCnt = document.getElementById('kbCount');
    if (kbCard && kbSub && kbCnt && App.KBUI && App.KBUI.summaryStats) {
      const ks = App.KBUI.summaryStats();
      kbCard.classList.toggle('has-kb', ks.total > 0);
      kbCnt.textContent = String(ks.total);
      if (ks.total > 0) {
        const parts = [];
        if (ks.tagCount > 0) parts.push(ks.tagCount + ' 考点');
        if (ks.wrongLinked > 0) parts.push(ks.wrongLinked + ' 错题');
        if (ks.starred > 0) parts.push(ks.starred + ' 星标');
        kbSub.textContent = parts.length ? parts.join(' · ') : ('已沉淀 ' + ks.total + ' 条解析');
      } else {
        const kbOn = !(App.Store.mem.prefs && App.Store.mem.prefs.recordKB === false);
        kbSub.textContent = kbOn ? 'AI 解析自动沉淀考点' : '已关闭自动录入';
      }
    }

    // 4 个快捷入口计数：全部题目按当前零级题库计数，错题本/收藏夹/已斩全局统一
    const qAllCard = document.querySelector('.qcard[data-key="all"]');
    if (qAllCard) {
      const qtEl = qAllCard.querySelector('.qt');
      if (qtEl) qtEl.textContent = activeBank === 'zhenti' ? '全部真题' : '全部模拟';
    }
    document.getElementById('qAll').textContent = curSt.total;
    document.getElementById('qWrong').textContent = gSt.wrongNow;
    document.getElementById('qFav').textContent = gSt.favCount;
    document.getElementById('qGrad').textContent = gSt.gradCount;

    renderWeakness(activeBank);

    // 每份试卷 / 真题章节已做数与正确率统计
    const pDone = {}, pJudged = {}, pOk = {}, pHasAns = {};
    const zChDone = {}, zChJudged = {}, zChOk = {};
    const attempts = App.Store.mem.attempts;
    DATA.forEach(function (q) {
      const r = attempts[q.id];
      const locked = !!(r && r.locked);
      if (locked) {
        pDone[q.paper] = (pDone[q.paper] || 0) + 1;
        if (r.ok === true) { pJudged[q.paper] = (pJudged[q.paper] || 0) + 1; pOk[q.paper] = (pOk[q.paper] || 0) + 1; }
        else if (r.ok === false) { pJudged[q.paper] = (pJudged[q.paper] || 0) + 1; }
        if (App.isZhenti(q) && q.subject && q.ch) {
          const zk = q.subject + '|' + q.ch;
          zChDone[zk] = (zChDone[zk] || 0) + 1;
          if (r.ok === true) { zChJudged[zk] = (zChJudged[zk] || 0) + 1; zChOk[zk] = (zChOk[zk] || 0) + 1; }
          else if (r.ok === false) { zChJudged[zk] = (zChJudged[zk] || 0) + 1; }
        }
      }
      if (App.effAnswer(q)) pHasAns[q.paper] = (pHasAns[q.paper] || 0) + 1;
    });

    const box = document.getElementById('homeSections');
    if (!box) return;

    function renderZhentiSections(zMode) {
      box.innerHTML = '';
      const zt = (typeof ZHENTI_TREE !== 'undefined' && ZHENTI_TREE) ? ZHENTI_TREE : { byYear: {}, byChapter: {}, subjectOrder: [] };

      if (zMode === 'year') {
        const byYear = zt.byYear || {};
        const names = Object.keys(byYear);
        const grid = App.el('div', 'zt-year-grid');
        names.forEach(function (name) {
          const info = byYear[name];
          const done = pDone[name] || 0;
          const judged = pJudged[name] || 0;
          const ok = pOk[name] || 0;
          const pct = info.count ? (done > 0 ? Math.max(3, Math.min(100, Math.round(done / info.count * 100))) : 0) : 0;
          const fin = done >= info.count && info.count > 0;
          const card = App.el('button', 'zt-ycard' + (fin ? ' fin' : (done ? ' started' : '')));
          card.type = 'button';
          let accHtml = '';
          if (judged >= 3) {
            const acc = Math.round(ok / judged * 100);
            accHtml = '<span class="acc ' + (acc >= 80 ? 'good' : acc < 60 ? 'low' : '') + '">' + acc + '%</span>';
          }
          card.innerHTML =
            '<div class="zt-ytop"><span class="zt-yr">' + App.esc(String(info.year || '')) + '</span><span class="zt-ylbl">306真题</span>' + accHtml + '</div>' +
            '<div class="zt-ymeta"><span class="n ' + (fin ? 'fin' : (done ? 'started' : '')) + '">' + done + ' / ' + info.count + ' 题</span></div>' +
            '<span class="row-prog' + (fin ? ' fin' : '') + '"><i style="width:' + pct + '%"></i></span>';
          card.onclick = function () { App.enterQuiz('paper:' + name); };
          grid.appendChild(card);
        });
        box.appendChild(grid);
        return;
      }

      // 按章节（与按年份同级的一级目录，生理/病理对齐基础强化班课次，生化/内/外/人文对齐狂背章节）
      const subjOrder = zt.subjectOrder || Object.keys(zt.byChapter || {});
      const byChapter = zt.byChapter || {};
      subjOrder.forEach(function (sj) {
        const chMap = byChapter[sj] || {};
        const chNames = Object.keys(chMap);
        if (!chNames.length) return;
        let subTotal = 0, subDone = 0, subJudged = 0, subOk = 0;
        chNames.forEach(function (ch) {
          const zk = sj + '|' + ch;
          subTotal += chMap[ch].count;
          subDone += (zChDone[zk] || 0);
          subJudged += (zChJudged[zk] || 0);
          subOk += (zChOk[zk] || 0);
        });

        const sk = 'hzsub:' + sj;
        const row = App.el('button', 'row' + (App.Store.treeOpenOf(sk, false) ? ' open' : ''));
        const cls = (subDone >= subTotal && subTotal) ? 'fin' : subDone ? 'started' : '';
        let accHtml = '';
        if (subJudged >= 3) {
          const acc = Math.round(subOk / subJudged * 100);
          accHtml = '<span class="acc ' + (acc >= 80 ? 'good' : acc < 60 ? 'low' : '') + '">' + acc + '%</span>';
        }
        const pct = subTotal ? (subDone > 0 ? Math.max(2, Math.min(100, Math.round(subDone / subTotal * 100))) : 0) : 0;
        const progCls = (subDone >= subTotal && subTotal) ? ' fin' : '';
        row.innerHTML = '<span class="nm">' + App.esc(sj) + accHtml + '</span>' +
          '<span class="n ' + cls + '">' + subDone + ' / ' + subTotal + '</span>' +
          '<span class="arw">' + ico('chevronRight', 15, '›') + '</span>' +
          '<span class="row-prog' + progCls + '"><i style="width:' + pct + '%"></i></span>';
        row.onclick = function () { App.Store.setTreeOpen(sk, row.classList.toggle('open')); };
        box.appendChild(row);

        const subBox = App.el('div', 'hsub-body');
        if (chNames.length > 1) {
          const allBtn = App.el('button', 'hp all',
            '<span>刷本科 20 年全部真题</span><span class="n">' + subDone + ' / ' + subTotal + '</span>');
          allBtn.onclick = function () { App.enterQuiz('zsubj:' + sj); };
          subBox.appendChild(allBtn);
        }
        chNames.forEach(function (ch) {
          const info = chMap[ch];
          const zk = sj + '|' + ch;
          const done = zChDone[zk] || 0;
          const c2 = (done >= info.count && info.count) ? 'fin' : done ? 'started' : '';
          const b = App.el('button', 'hp');
          b.innerHTML = '<span class="pt">' + App.esc(ch) + '</span>' +
            '<span class="n ' + c2 + '">' + done + ' / ' + info.count + '</span>';
          b.title = sj + ' · ' + ch;
          b.onclick = function () { App.enterQuiz('zch:' + zk); };
          subBox.appendChild(b);
        });
        box.appendChild(subBox);
      });
    }

    function renderSections(activeTab) {
      box.innerHTML = '';
      const cats = Object.keys(TREE).filter(function (cat) {
        return !activeTab || !activeTab.cats || activeTab.cats.indexOf(cat) !== -1;
      });

      cats.forEach(function (cat) {
        const subjOrder = [];
        const bySubj = {};
        Object.keys(TREE[cat]).forEach(function (name) {
          const info = TREE[cat][name];
          if (!bySubj[info.subject]) {
            bySubj[info.subject] = [];
            subjOrder.push(info.subject);
          }
          bySubj[info.subject].push([name, info]);
        });

        let catTotal = 0, catDone = 0;
        subjOrder.forEach(function (sj) {
          bySubj[sj].forEach(function (x) {
            catTotal += x[1].count;
            catDone += (pDone[x[0]] || 0);
          });
        });

        const secOpen = (activeTab && activeTab.id !== 'all') ? true : App.Store.treeOpenOf('hcat:' + cat, true);
        const sec = App.el('div', 'sec' + (secOpen ? ' open' : ''));
        const head = App.el('button', 'sec-head',
          '<span class="t">' + App.esc(cat) + '</span>' +
          '<span class="n">' + catDone + ' / ' + catTotal + '</span>' +
          '<span class="carw">' + ico('chevronRight', 14, '▶') + '</span>');
        head.onclick = function () { App.Store.setTreeOpen('hcat:' + cat, sec.classList.toggle('open')); };
        sec.appendChild(head);

        const body = App.el('div', 'sec-body');

        subjOrder.forEach(function (sj) {
          const items = bySubj[sj];
          let subTotal = 0, subDone = 0, subJudged = 0, subOk = 0;
          items.forEach(function (x) {
            subTotal += x[1].count;
            subDone += (pDone[x[0]] || 0);
            subJudged += (pJudged[x[0]] || 0);
            subOk += (pOk[x[0]] || 0);
          });
          const sk = 'hsub:' + cat + '|' + sj;
          const row = App.el('button', 'row' + (App.Store.treeOpenOf(sk, false) ? ' open' : ''));
          const cls = (subDone >= subTotal && subTotal) ? 'fin' : subDone ? 'started' : '';
          let accHtml = '';
          if (subJudged >= 3) {
            const acc = Math.round(subOk / subJudged * 100);
            accHtml = '<span class="acc ' + (acc >= 80 ? 'good' : acc < 60 ? 'low' : '') + '">' + acc + '%</span>';
          }
          const pct = subTotal ? (subDone > 0 ? Math.max(2, Math.min(100, Math.round(subDone / subTotal * 100))) : 0) : 0;
          const progCls = (subDone >= subTotal && subTotal) ? ' fin' : '';
          row.innerHTML = '<span class="nm">' + App.esc(sj) + accHtml + '</span>' +
            '<span class="n ' + cls + '">' + subDone + ' / ' + subTotal + '</span>' +
            '<span class="arw">' + ico('chevronRight', 15, '›') + '</span>' +
            '<span class="row-prog' + progCls + '"><i style="width:' + pct + '%"></i></span>';
          row.onclick = function () { App.Store.setTreeOpen(sk, row.classList.toggle('open')); };
          body.appendChild(row);

          const subBox = App.el('div', 'hsub-body');
          if (items.length > 1) {
            const allBtn = App.el('button', 'hp all',
              '<span>刷本科全部</span><span class="n">' + subDone + ' / ' + subTotal + '</span>');
            allBtn.onclick = function () { App.enterQuiz('cs:' + cat + '|' + sj); };
            subBox.appendChild(allBtn);
          }

          items.forEach(function (pair) {
            const name = pair[0], info = pair[1];
            const done = pDone[name] || 0;
            const ansCnt = pHasAns[name] || 0;
            const c2 = (done >= info.count && info.count) ? 'fin' : done ? 'started' : '';
            const b = App.el('button', 'hp');
            let badge = '';
            if (!info.ans) {
              badge = ansCnt
                ? '<span class="pt-badge">已录 ' + ansCnt + '</span>'
                : '<span class="pt-badge">无答案</span>';
            }
            b.innerHTML = '<span class="pt">' + App.esc(App.shorten(name)) + '</span>' +
              badge + '<span class="n ' + c2 + '">' + done + ' / ' + info.count + '</span>';
            b.title = name;
            b.onclick = function () { App.enterQuiz('paper:' + name); };
            subBox.appendChild(b);
          });

          body.appendChild(subBox);
        });

        sec.appendChild(body);
        box.appendChild(sec);
      });
    }

    const tabsEl = document.getElementById('homeCatTabs');
    if (activeBank === 'zhenti') {
      const zMode = getActiveZhentiMode();
      if (tabsEl) {
        tabsEl.innerHTML = '';
        ZHENTI_MODES.forEach(function (m) {
          const isOn = m.id === zMode;
          const btn = App.el('button', 'cat-tab' + (isOn ? ' on' : ''), App.esc(m.label));
          btn.type = 'button';
          btn.setAttribute('role', 'tab');
          btn.setAttribute('aria-selected', isOn ? 'true' : 'false');
          btn.onclick = function () {
            App.Store.setTreeOpen('hzmode', m.id);
            tabsEl.querySelectorAll('.cat-tab').forEach(function (x) {
              const on = x === btn;
              x.classList.toggle('on', on);
              x.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            renderZhentiSections(m.id);
          };
          tabsEl.appendChild(btn);
        });
      }
      renderZhentiSections(zMode);
    } else {
      const activeTab = getActiveCatTab();
      if (tabsEl) {
        tabsEl.innerHTML = '';
        CAT_TABS.forEach(function (tab) {
          const isOn = tab.id === activeTab.id;
          const btn = App.el('button', 'cat-tab' + (isOn ? ' on' : ''), App.esc(tab.label));
          btn.type = 'button';
          btn.setAttribute('role', 'tab');
          btn.setAttribute('aria-selected', isOn ? 'true' : 'false');
          btn.dataset.cat = tab.id;
          btn.onclick = function () {
            App.Store.setTreeOpen('hcatTab', tab.id);
            tabsEl.querySelectorAll('.cat-tab').forEach(function (x) {
              const on = x === btn;
              x.classList.toggle('on', on);
              x.setAttribute('aria-selected', on ? 'true' : 'false');
            });
            renderSections(tab);
          };
          tabsEl.appendChild(btn);
        });
      }
      renderSections(activeTab);
    }
    if (App.Changelog) App.Changelog.refreshUnreadDot();
  }

  function openPrefsModal() {
    const prefs = App.Store.mem.prefs;
    const body = App.el('div');

    // 0. 界面主题（浅色 / 护眼 / 深色）
    const curTheme = document.documentElement.getAttribute('data-theme') || 'light';
    const rTheme = App.el('div', 'pref-row');
    rTheme.innerHTML = '<div><div class="pref-label">界面主题</div><div class="pref-desc">护眼暖纸适合长时间夜间或背题阅读</div></div>';
    const segTheme = App.el('div', 'seg');
    [['light', '浅色'], ['sepia', '护眼'], ['dark', '深色']].forEach(function (pair) {
      const b = App.el('button', curTheme === pair[0] ? 'on' : '', pair[1]);
      b.onclick = function () {
        if (App.setTheme) App.setTheme(pair[0]);
        else {
          document.documentElement.setAttribute('data-theme', pair[0]);
          try { localStorage.setItem('ttsx_theme', pair[0]); } catch (e) {}
        }
        segTheme.querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      };
      segTheme.appendChild(b);
    });
    rTheme.appendChild(segTheme);
    body.appendChild(rTheme);

    // 1. 字号调节
    const r1 = App.el('div', 'pref-row');
    r1.innerHTML = '<div><div class="pref-label">题目与解析字号</div><div class="pref-desc">适配手机长题干阅读，支持划词复制</div></div>';
    const segFs = App.el('div', 'seg');
    [[14, '小'], [16, '标准'], [18, '大'], [20, '特大']].forEach(function (pair) {
      const b = App.el('button', prefs.fontSize === pair[0] ? 'on' : '', pair[1]);
      b.onclick = function () {
        App.Store.setPref({ fontSize: pair[0] });
        App.applyPrefs();
        segFs.querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      };
      segFs.appendChild(b);
    });
    r1.appendChild(segFs);
    body.appendChild(r1);

    // 2. 答对自动跳下一题
    const r2 = App.el('div', 'pref-row');
    r2.innerHTML = '<div><div class="pref-label">答对自动跳下一题</div><div class="pref-desc">单手连刷提速，答错仍会停留在当前题看解析</div></div>';
    const sw = App.el('button', 'sw' + (prefs.autoNext ? ' on' : ''));
    sw.onclick = function () {
      const nextVal = !App.Store.mem.prefs.autoNext;
      App.Store.setPref({ autoNext: nextVal });
      sw.classList.toggle('on', nextVal);
    };
    r2.appendChild(sw);
    body.appendChild(r2);

    // 2.5 轻触震动反馈
    const rHaptic = App.el('div', 'pref-row');
    rHaptic.innerHTML = '<div><div class="pref-label">轻触震动反馈</div><div class="pref-desc">选题、判错与撤回时给予轻微触觉提示</div></div>';
    const swHaptic = App.el('button', 'sw' + (prefs.haptic !== false ? ' on' : ''));
    swHaptic.onclick = function () {
      const nextVal = !(App.Store.mem.prefs.haptic !== false);
      App.Store.setPref({ haptic: nextVal });
      swHaptic.classList.toggle('on', nextVal);
      if (nextVal && App.haptic) App.haptic('tap');
    };
    rHaptic.appendChild(swHaptic);
    body.appendChild(rHaptic);

    // 3. 错题自动移出阈值
    const r3 = App.el('div', 'pref-row');
    r3.innerHTML = '<div><div class="pref-label">错题自动移出条件</div><div class="pref-desc">连续答对指定次数后移出错题本（保留历史错次）</div></div>';
    const segG = App.el('div', 'seg');
    [1, 2, 3].forEach(function (n) {
      const b = App.el('button', prefs.graduateStreak === n ? 'on' : '', n + ' 次');
      b.onclick = function () {
        App.Store.setPref({ graduateStreak: n });
        segG.querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        if (document.getElementById('homeView').style.display !== 'none') renderHome();
      };
      segG.appendChild(b);
    });
    r3.appendChild(segG);
    body.appendChild(r3);

    // 3.1 ~ 3.3 三个模块独立自动录入开关
    [
      {
        key: 'recordWrongBook',
        label: '错题本自动录入',
        desc: '开启后答错题目自动收入错题本；关闭后仅记录本题作答，不自动加入错题本（已有错题不受影响）',
      },
      {
        key: 'recordEbbinghaus',
        label: '艾宾浩斯曲线自动录入',
        desc: '开启后答错题目自动排入艾宾浩斯复习计划；关闭后不再自动新增排期（已有计划不受影响）',
      },
      {
        key: 'recordKB',
        label: '知识点狂背本自动录入',
        desc: '开启后生成 AI 解析时自动沉淀到知识点狂背本；关闭后仅保留单题解析缓存，不自动收入狂背本',
      },
    ].forEach(function (cfg) {
      const row = App.el('div', 'pref-row');
      row.innerHTML = '<div><div class="pref-label">' + cfg.label + '</div><div class="pref-desc">' + cfg.desc + '</div></div>';
      const isOn = prefs[cfg.key] !== false;
      const btn = App.el('button', 'sw' + (isOn ? ' on' : ''));
      btn.setAttribute('aria-pressed', isOn ? 'true' : 'false');
      btn.onclick = function () {
        const nextVal = !(App.Store.mem.prefs[cfg.key] !== false);
        const patch = {};
        patch[cfg.key] = nextVal;
        App.Store.setPref(patch);
        btn.classList.toggle('on', nextVal);
        btn.setAttribute('aria-pressed', nextVal ? 'true' : 'false');
        if (document.getElementById('homeView').style.display !== 'none') renderHome();
      };
      row.appendChild(btn);
      body.appendChild(row);
    });

    // 4. DeepSeek AI 解析 Key 设置
    const rAi = App.el('div', 'pref-row');
    rAi.style.flexDirection = 'column';
    rAi.style.alignItems = 'stretch';
    rAi.innerHTML = '<div><div class="pref-label">DeepSeek AI 解析 Key</div><div class="pref-desc">仅存在本机，用于刷题页「AI 解析」直连生成</div></div>';
    const aiRow = App.el('div');
    aiRow.style.cssText = 'display:flex;gap:8px;margin-top:6px';
    const aiInp = App.el('input', 'ai-key-input');
    aiInp.type = 'password';
    aiInp.placeholder = 'sk-...（留空则清除）';
    aiInp.style.marginTop = '0';
    aiInp.value = App.AI ? App.AI.getKey() : '';
    const aiSave = App.el('button', 'btn sm pri', '保存');
    aiSave.style.flex = 'none';
    aiSave.onclick = function () {
      if (!App.AI) return;
      App.AI.setKey(aiInp.value);
      App.toast(aiInp.value.trim() ? '已保存 DeepSeek Key' : '已清除 DeepSeek Key');
    };
    aiRow.appendChild(aiInp);
    aiRow.appendChild(aiSave);
    rAi.appendChild(aiRow);
    body.appendChild(rAi);

    // 4.1 DeepSeek 模型选择
    const rAiModel = App.el('div', 'pref-row');
    rAiModel.innerHTML = '<div><div class="pref-label">DeepSeek 解析模型</div><div class="pref-desc">标准快答速度快成本低；R1 推理适合疑难病例深挖</div></div>';
    const curModel = (App.AI && App.AI.getModel) ? App.AI.getModel() : 'deepseek-chat';
    const segModel = App.el('div', 'seg');
    [['deepseek-chat', '标准快答'], ['deepseek-reasoner', 'R1 推理']].forEach(function (pair) {
      const b = App.el('button', curModel === pair[0] ? 'on' : '', pair[1]);
      b.onclick = function () {
        if (App.AI && App.AI.setModel) App.AI.setModel(pair[0]);
        else App.Store.setPref({ aiModel: pair[0] });
        segModel.querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      };
      segModel.appendChild(b);
    });
    rAiModel.appendChild(segModel);
    body.appendChild(rAiModel);

    // 4.2 自动展开已缓存的 AI 解析
    const rAiAuto = App.el('div', 'pref-row');
    rAiAuto.innerHTML = '<div><div class="pref-label">自动展开已缓存 AI 解析</div><div class="pref-desc">背题模式或判错后自动显示已有缓存（零费用，未缓存绝不自动请求）</div></div>';
    const swAiAuto = App.el('button', 'sw' + (prefs.aiAutoOpen !== false ? ' on' : ''));
    swAiAuto.onclick = function () {
      const nextVal = !(App.Store.mem.prefs.aiAutoOpen !== false);
      App.Store.setPref({ aiAutoOpen: nextVal });
      swAiAuto.classList.toggle('on', nextVal);
    };
    rAiAuto.appendChild(swAiAuto);
    body.appendChild(rAiAuto);

    // 4.3 自动 AI 解析（进入题目后台分析，提交后呈现）
    const rAiSubmit = App.el('div', 'pref-row');
    rAiSubmit.innerHTML = '<div><div class="pref-label">自动 AI 解析</div><div class="pref-desc">进入题目后在后台静默分析，提交答案后立即呈现（消耗 API 额度）</div></div>';
    const swAiSubmit = App.el('button', 'sw' + (prefs.aiAutoExplain ? ' on' : ''));
    swAiSubmit.onclick = function () {
      const nextVal = !App.Store.mem.prefs.aiAutoExplain;
      App.Store.setPref({ aiAutoExplain: nextVal });
      swAiSubmit.classList.toggle('on', nextVal);
      if (nextVal) {
        if (App.AI && !App.AI.getKey()) {
          App.toast('已开启，请先在上方填写 DeepSeek Key');
        } else if (App.AI && App.AI.prefetch) {
          App.AI.prefetch();
        }
      } else if (App.AI && App.AI.cancelPrefetch) {
        App.AI.cancelPrefetch();
      }
    };
    rAiSubmit.appendChild(swAiSubmit);
    body.appendChild(rAiSubmit);

    // 4.5 多端云同步（手机 / 平板）
    const rSync = App.el('div', 'pref-row');
    rSync.innerHTML = '<div><div class="pref-label">多端云同步（手机/平板）</div><div class="pref-desc" id="prefSyncStatus"></div></div>';
    const syncMgrBtn = App.el('button', 'btn sm', '管理同步');
    syncMgrBtn.onclick = function () {
      if (App.Sync) App.Sync.openModal();
    };
    rSync.appendChild(syncMgrBtn);
    body.appendChild(rSync);

    // 4.6 本机 JSON 备份（导出 / 导入合并）
    const rBackup = App.el('div', 'pref-row pref-row-col');
    rBackup.innerHTML = '<div><div class="pref-label">本机 JSON 备份</div><div class="pref-desc" id="prefBackupTip">导出做题记录、错题与笔记，或导入旧备份按时间戳智能合并</div></div>';
    const backupBtns = App.el('div', 'pref-backup-acts');
    const expBtn = App.el('button', 'btn sm', '导出做题记录');
    expBtn.id = 'prefExpBtn';
    expBtn.onclick = function () {
      if (App.exportData) App.exportData();
    };
    const impBtn = App.el('button', 'btn sm', '导入并合并记录');
    impBtn.id = 'prefImpBtn';
    impBtn.onclick = function () {
      if (App.triggerImport) App.triggerImport();
    };
    backupBtns.appendChild(expBtn);
    backupBtns.appendChild(impBtn);
    rBackup.appendChild(backupBtns);
    body.appendChild(rBackup);

    // 4.8 软件版本与更新
    const rUpd = App.el('div', 'pref-row');
    rUpd.innerHTML = '<div><div class="pref-label">软件版本与更新</div><div class="pref-desc" id="prefUpdateStatus"></div></div>';
    const updBtns = App.el('div', 'upd-pref-acts');
    const updLogBtn = App.el('button', 'btn sm', '更新日志');
    updLogBtn.onclick = function () {
      if (App.Changelog) App.Changelog.openModal();
    };
    const updCfgBtn = App.el('button', 'btn sm', '更新设置');
    updCfgBtn.onclick = function () {
      if (App.Update) App.Update.openSettingsModal();
    };
    const updCheckBtn = App.el('button', 'btn sm pri', '检查更新');
    updCheckBtn.id = 'prefUpdateCheckBtn';
    updCheckBtn.onclick = function () {
      if (App.Update) App.Update.check({ manual: true });
    };
    updBtns.appendChild(updLogBtn);
    updBtns.appendChild(updCfgBtn);
    updBtns.appendChild(updCheckBtn);
    rUpd.appendChild(updBtns);
    body.appendChild(rUpd);

    // 5. 存储状态信息
    const r4 = App.el('div', 'pref-row');
    r4.innerHTML = '<div><div class="pref-label">本地存储引擎</div><div class="pref-desc">' +
      (App.Store.mode === 'idb' ? 'IndexedDB v3（分表异步落盘，高性能）' : 'localStorage 降级模式') +
      ' · ' + Object.keys(App.Store.mem.notes).length + ' 条笔记 · ' +
      Object.keys(App.Store.mem.aiCache || {}).length + ' 条 AI 解析缓存</div></div>';
    body.appendChild(r4);

    App.Modal.open({
      title: '刷题偏好与阅读设置',
      body: body,
      buttons: [{ label: '完成', cls: 'pri sm', onClick: function () { App.Modal.close(); } }],
    });
    if (App.Sync) App.Sync.refreshPrefsRow();
    if (App.Update) App.Update.refreshPrefsRow();
  }

  App.HomeUI = {
    render: renderHome,
    openPrefsModal: openPrefsModal,
  };
})(window.TTSX = window.TTSX || {});
