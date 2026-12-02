(function (App) {
  'use strict';

  const CAT_TABS = [
    { id: 'all', label: '全部', cats: null },
    { id: '狂背专用模拟题', label: '狂背', cats: ['狂背专用模拟题'] },
    { id: '病例分析狂背真题', label: '病例', cats: ['病例分析狂背真题'] },
    { id: '基础强化班-考试', label: '基础强化', cats: ['基础强化班-考试', '基础强化班-文件'] },
    { id: '冲刺班-文件', label: '冲刺', cats: ['冲刺班-文件'] },
    { id: '历年真题专用模拟题', label: '历年真题', cats: ['历年真题专用模拟题'] },
  ];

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

  function renderWeakness() {
    const wrap = document.getElementById('weakWrap');
    if (!wrap) return;
    const rows = App.Pool.weakChapters(6);
    if (!rows.length) {
      wrap.innerHTML = '';
      return;
    }

    const open = App.Store.treeOpenOf('hweak', true);
    const box = App.el('div', 'weak-box' + (open ? ' open' : ''));
    const head = App.el('button', 'weak-head',
      '<span>薄弱章节排行</span>' +
      '<span class="sub">按错题率与累计错次排序</span>' +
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
      go.onclick = function () { App.enterQuiz('paper:' + r.paper); };
      item.appendChild(info);
      item.appendChild(go);
      body.appendChild(item);
    });
    box.appendChild(body);

    wrap.innerHTML = '';
    wrap.appendChild(box);
  }

  function renderHome() {
    const st = App.Pool.globalStats();
    const meta = document.getElementById('homeMeta');
    if (meta) {
      meta.innerHTML = '27考研西医综合 · 共 <b>' + st.total + '</b> 题' +
        (st.done ? (' · 已做 <b>' + st.done + '</b> · 正确率 <b>' + st.pct + '%</b>') : '');
    }

    // 继续上次
    const lk = App.Store.mem.lastKey;
    const ct = document.getElementById('contTitle');
    const csub = document.getElementById('contSub');
    if (lk && App.Pool.countForKey(lk)) {
      const total = App.Pool.countForKey(lk);
      const pos = Math.min((App.Store.mem.pos[lk + '|normal'] || 0) + 1, total);
      ct.textContent = '继续上次';
      csub.textContent = App.Pool.keyLabel(lk) + ' · 第 ' + pos + '/' + total + ' 题';
    } else {
      ct.textContent = '开始刷题';
      csub.textContent = '从第一题开始 · 共 ' + DATA.length + ' 题';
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
        if (dueStats.overdue > 0) parts.push('含 ' + dueStats.overdue + ' 题已逾期');
        if (dueStats.inWrong > 0) parts.push('未斩 ' + dueStats.inWrong + ' 题');
        if (dueStats.consolidate > 0) parts.push('巩固 ' + dueStats.consolidate + ' 题');
        if (!dueStats.overdue) {
          parts.push('连对 ' + ((App.Store.mem.prefs && App.Store.mem.prefs.graduateStreak) || 2) + ' 次移出');
        }
        dueSub.textContent = parts.join(' · ');
      } else {
        const up = App.SRS.getNextUpcoming();
        dueSub.textContent = up.ts
          ? ('今日已清空 · 下次复习：' + App.formatDueDate(up.ts) + '（' + up.count + ' 题）')
          : '答错题将按 1/2/4/7/15 天自动排入复习队列';
      }
    }

    // 4 个快捷入口计数
    document.getElementById('qAll').textContent = st.total;
    document.getElementById('qWrong').textContent = st.wrongNow;
    document.getElementById('qFav').textContent = st.favCount;
    document.getElementById('qGrad').textContent = st.gradCount;

    renderWeakness();

    // 每份试卷已做数 / 正确率统计
    const pDone = {}, pJudged = {}, pOk = {}, pHasAns = {};
    const attempts = App.Store.mem.attempts;
    DATA.forEach(function (q) {
      const r = attempts[q.id];
      if (r && r.locked) {
        pDone[q.paper] = (pDone[q.paper] || 0) + 1;
        if (r.ok === true) { pJudged[q.paper] = (pJudged[q.paper] || 0) + 1; pOk[q.paper] = (pOk[q.paper] || 0) + 1; }
        else if (r.ok === false) { pJudged[q.paper] = (pJudged[q.paper] || 0) + 1; }
      }
      if (App.effAnswer(q)) pHasAns[q.paper] = (pHasAns[q.paper] || 0) + 1;
    });

    const box = document.getElementById('homeSections');
    if (!box) return;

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

    // 4.5 多端云同步（手机 / 平板）
    const rSync = App.el('div', 'pref-row');
    rSync.innerHTML = '<div><div class="pref-label">多端云同步（手机/平板）</div><div class="pref-desc" id="prefSyncStatus"></div></div>';
    const syncMgrBtn = App.el('button', 'btn sm', '管理同步');
    syncMgrBtn.onclick = function () {
      if (App.Sync) App.Sync.openModal();
    };
    rSync.appendChild(syncMgrBtn);
    body.appendChild(rSync);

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
