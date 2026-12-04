(function (App) {
  'use strict';

  const VIEW_KEY = 'ttsx_view';
  const THEMES = ['light', 'sepia', 'dark'];
  const THEME_ICONS = { light: 'sun', sepia: 'book', dark: 'moon' };
  const THEME_LABELS = { light: '浅色模式', sepia: '护眼模式', dark: '深色模式' };

  function applySafeArea() {
    if (!(window.AndroidBridge && AndroidBridge.statusBarHeight)) return;
    const px = AndroidBridge.statusBarHeight();
    const dpr = window.devicePixelRatio || 3;
    document.documentElement.style.setProperty('--sat', (px / dpr) + 'px');
  }

  function updateThemeIcons(mode) {
    const icoName = THEME_ICONS[mode] || 'sun';
    const title = '切换主题（当前：' + (THEME_LABELS[mode] || '浅色模式') + '）';
    const svg = App.ico ? App.ico(icoName, 19) : '';
    ['themeBtn', 'homeTheme', 'kbThemeBtn'].forEach(function (id) {
      const btn = document.getElementById(id);
      if (!btn) return;
      if (svg) btn.innerHTML = svg;
      btn.title = title;
    });
  }

  function syncSystemBars() {
    applySafeArea();
    const mode = document.documentElement.getAttribute('data-theme') || 'light';
    if (window.AndroidBridge) {
      if (AndroidBridge.setThemeMode) AndroidBridge.setThemeMode(mode);
      else if (AndroidBridge.setDark) AndroidBridge.setDark(mode === 'dark');
    }
  }

  App.setTheme = function (mode) {
    const next = THEMES.indexOf(mode) >= 0 ? mode : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('ttsx_theme', next); } catch (e) {}
    updateThemeIcons(next);
    syncSystemBars();
    if (App.Draft) App.Draft.onThemeChange();
  };

  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') || 'light';
    const idx = THEMES.indexOf(cur);
    const next = THEMES[(idx + 1) % THEMES.length];
    App.setTheme(next);
    App.toast('已切换：' + THEME_LABELS[next]);
  }

  App.applyPrefs = function () {
    const fs = (App.Store.mem.prefs && App.Store.mem.prefs.fontSize) || 16;
    document.documentElement.style.setProperty('--q-fs', fs + 'px');
    if (App.Draft) App.Draft.syncLayout();
  };

  App.closeDrawers = function () {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('scrim').classList.remove('on');
    if (window.innerWidth < 1120) {
      document.getElementById('cardPanel').classList.remove('open');
      const cs = document.getElementById('cpScrim');
      if (cs) cs.classList.remove('on');
    }
  };

  App.showHome = function () {
    try { sessionStorage.setItem(VIEW_KEY, 'home'); } catch (e) {}
    App.SRS.clearUndoBar();
    if (App.AI && App.AI.cancelPrefetch) App.AI.cancelPrefetch();
    if (App.Draft) App.Draft.onLeaveQuiz();
    if (App.Pool && App.Pool.clearReturn) App.Pool.clearReturn();
    App.closeDrawers();
    document.getElementById('homeView').style.display = '';
    document.getElementById('app').classList.add('hide');
    const kbv = document.getElementById('kbView');
    if (kbv) kbv.classList.add('hide');
    App.HomeUI.render();
    document.getElementById('homeView').scrollTop = 0;
    if (App.Sync) App.Sync.onReturnHome();
  };

  App.showQuiz = function () {
    try { sessionStorage.setItem(VIEW_KEY, 'quiz'); } catch (e) {}
    document.getElementById('homeView').style.display = 'none';
    const kbv = document.getElementById('kbView');
    if (kbv) kbv.classList.add('hide');
    document.getElementById('app').classList.remove('hide');
    if (App.Draft) App.Draft.syncLayout();
  };

  App.showKB = function () {
    try { sessionStorage.setItem(VIEW_KEY, 'kb'); } catch (e) {}
    App.SRS.clearUndoBar();
    if (App.AI && App.AI.cancelPrefetch) App.AI.cancelPrefetch();
    if (App.Draft) App.Draft.onLeaveQuiz();
    App.closeDrawers();
    document.getElementById('homeView').style.display = 'none';
    document.getElementById('app').classList.add('hide');
    const kbv = document.getElementById('kbView');
    if (kbv) {
      kbv.classList.remove('hide');
      if (App.KBUI) App.KBUI.render();
      kbv.scrollTop = 0;
    }
  };

  function captureQuizReturnSnapshot() {
    const S = App.Pool.state;
    let label = '原进度';
    if (S.mode === 'due') label = '待复习';
    else if (S.mode === 'wrong') label = '错题本';
    else if (S.mode === 'fav') label = '收藏夹';
    else if (S.mode === 'graduated') label = '已斩错题';
    else if (S.mode === 'topic' && S.topic) label = S.topic.label || '上个专题';
    else if (S.mode === 'search') label = '搜索结果';
    else label = App.Pool.keyLabel(S.filterKey).slice(0, 10) || '原章节';
    return {
      view: 'quiz',
      label: label,
      mode: S.mode,
      filterKey: S.filterKey,
      reviewSubj: S.reviewSubj,
      reviewBank: S.reviewBank,
      keyword: S.keyword,
      idx: S.idx,
      curId: S.cur ? S.cur.id : '',
      topic: S.topic ? Object.assign({}, S.topic, { ids: (S.topic.ids || []).slice(), tags: (S.topic.tags || []).slice() }) : null,
    };
  }

  App.enterTopicDrill = function (cfg) {
    if (!cfg || !Array.isArray(cfg.ids) || !cfg.ids.length) return;
    if (cfg.fromView === 'kb') {
      App.Pool.pushReturn({ view: 'kb', label: '狂背本' });
    } else if (cfg.fromView === 'home') {
      App.Pool.pushReturn({ view: 'home', label: '首页' });
    } else {
      App.Pool.pushReturn(captureQuizReturnSnapshot());
    }
    const S = App.Pool.state;
    S.mode = 'topic';
    S.topic = {
      label: cfg.label || '同考点专题',
      tags: Array.isArray(cfg.tags) ? cfg.tags.slice() : [],
      ids: cfg.ids.slice(),
      filter: 'all',
      sourceQid: cfg.sourceQid || '',
    };
    App.Pool.build(true);
    App.CardUI.invalidate();
    App.QuizUI.renderTree();
    App.QuizUI.render();
    App.showQuiz();
    const m = document.getElementById('quizMain');
    if (m) m.scrollTop = 0;
    App.toast('已进入「' + S.topic.label + '」专题（' + S.pool.length + ' 题）');
  };

  App.enterSingleQuestion = function (qid, fromLabel, fromView) {
    const q = App.Pool.byId[qid];
    if (!q) return;
    if (fromView === 'kb') {
      App.Pool.pushReturn({ view: 'kb', label: fromLabel || '狂背本' });
    } else {
      App.Pool.pushReturn(captureQuizReturnSnapshot());
    }
    const S = App.Pool.state;
    S.mode = 'normal';
    S.filterKey = 'paper:' + q.paper;
    App.Pool.build(true);
    const foundIdx = S.pool.findIndex(function (x) { return x.id === qid; });
    if (foundIdx >= 0) S.idx = foundIdx;
    App.CardUI.invalidate();
    App.QuizUI.renderTree();
    App.QuizUI.render();
    App.showQuiz();
    if (App.AI && App.AI.hasCache(qid)) App.AI.openCached(q);
    const m = document.getElementById('quizMain');
    if (m) m.scrollTop = 0;
  };

  App.popReturnContext = function () {
    const snap = App.Pool.popReturn();
    if (!snap) {
      App.showHome();
      return;
    }
    if (snap.view === 'kb') {
      App.showKB();
      return;
    }
    if (snap.view === 'home') {
      App.showHome();
      return;
    }
    const S = App.Pool.state;
    S.mode = snap.mode || 'normal';
    S.filterKey = snap.filterKey || 'all';
    S.reviewSubj = snap.reviewSubj || 'all';
    S.reviewBank = snap.reviewBank || 'all';
    S.keyword = snap.keyword || '';
    S.topic = snap.topic || null;
    App.Pool.build(true);
    if (snap.curId) {
      const idxById = S.pool.findIndex(function (x) { return x.id === snap.curId; });
      S.idx = idxById >= 0 ? idxById : Math.min(snap.idx || 0, Math.max(0, S.pool.length - 1));
    } else {
      S.idx = Math.min(snap.idx || 0, Math.max(0, S.pool.length - 1));
    }
    App.CardUI.invalidate();
    App.QuizUI.renderTree();
    App.QuizUI.render();
    App.showQuiz();
    const m = document.getElementById('quizMain');
    if (m) m.scrollTop = 0;
  };

  App.enterQuiz = function (key) {
    const S = App.Pool.state;
    if (App.Pool.clearReturn) App.Pool.clearReturn();
    S.mode = 'normal';
    S.filterKey = key;
    App.Store.setMeta('lastKey', key);
    const isZtKey = key === 'bank:zhenti' || key.startsWith('zch:') || key.startsWith('zsubj:') ||
      (key.startsWith('paper:') && App.Pool.paperMeta[key.slice(6)] && App.Pool.paperMeta[key.slice(6)].bk === 'z');
    App.Store.setTreeOpen(isZtKey ? 'lastKeyZhenti' : 'lastKeyMock', key);
    App.Pool.build(false);
    App.CardUI.invalidate();
    App.QuizUI.renderTree();
    App.QuizUI.render();
    App.showQuiz();
    const m = document.getElementById('quizMain');
    if (m) m.scrollTop = 0;
  };

  App.enterMode = function (mode) {
    const S = App.Pool.state;
    if (App.Pool.clearReturn) App.Pool.clearReturn();
    App.QuizUI.clearSession();
    S.mode = mode;
    S.filterKey = 'all';
    S.reviewSubj = 'all';
    S.reviewBank = 'all';
    App.Pool.build(true);
    App.CardUI.invalidate();
    App.QuizUI.renderTree();
    App.QuizUI.render();
    App.showQuiz();
    const m = document.getElementById('quizMain');
    if (m) m.scrollTop = 0;
  };

  /* ---------- 记录导出 / 导入 ---------- */
  function setBackupTip(msg) {
    const tip = document.getElementById('dataTip');
    if (tip) tip.textContent = msg;
    const prefTip = document.getElementById('prefBackupTip');
    if (prefTip) prefTip.textContent = msg;
  }

  function exportData() {
    const payload = App.Store.exportPayload();
    const d = new Date();
    const stamp = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    const json = JSON.stringify(payload);

    if (window.AndroidBridge && AndroidBridge.saveBackup) {
      const path = AndroidBridge.saveBackup(json);
      const msg = path ? ('已保存到 ' + path) : '保存失败，请检查存储权限';
      setBackupTip(msg);
      if (path && AndroidBridge.toast) AndroidBridge.toast('备份已保存到 ' + path);
      else App.toast(msg, path ? 2400 : 3000);
      return;
    }

    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '天天师兄刷题记录_' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    const cnt = Object.keys(App.Store.mem.attempts).length;
    setBackupTip('已导出 v2 备份（含 ' + cnt + ' 条作答、错题档案与笔记）');
    App.toast('备份文件已下载');
  }

  function triggerImport() {
    const impFile = document.getElementById('impFile');
    if (impFile) impFile.click();
  }

  function importData(file) {
    if (!file) return;
    const rd = new FileReader();
    rd.onload = function (ev) {
      try {
        const parsed = JSON.parse(ev.target.result);
        const valid = new Set(DATA.map(function (q) { return q.id; }));
        const res = App.Store.importPayload(parsed, valid);
        App.HomeUI.render();
        const st = App.Pool.globalStats();
        const lines = [
          '智能合并完成（旧记录不会覆盖较新进度）',
          '• 合并作答：' + res.mergedAttempts + ' 条',
          '• 合并错题/复习档案：' + res.mergedMastery + ' 条',
          '• 合并笔记：' + res.mergedNotes + ' 条　自录答案：' + res.mergedAns + ' 条',
        ];
        if (res.dropped) lines.push('• 跳过已失效题目：' + res.dropped + ' 条');
        lines.push('当前总计：已做 ' + st.done + ' · 错题本 ' + st.wrongNow + ' · 收藏 ' + st.favCount);

        App.Modal.open({
          title: '记录导入成功',
          body: '<div style="font-size:13.5px;line-height:1.8">' + lines.map(App.esc).join('<br>') + '</div>',
          buttons: [{ label: '知道了', cls: 'pri sm', onClick: function () { App.Modal.close(); } }],
        });
        setBackupTip('导入成功，双端记录已按时间戳合并');
      } catch (err) {
        App.toast('导入失败：' + err.message, 3200);
      }
    };
    rd.readAsText(file);
  }

  App.exportData = exportData;
  App.triggerImport = triggerImport;

  /* ---------- 事件装配 ---------- */
  function bindEvents() {
    document.getElementById('themeBtn').onclick = toggleTheme;
    document.getElementById('homeTheme').onclick = toggleTheme;
    const homeSyncBtn = document.getElementById('homeSyncBtn');
    if (homeSyncBtn) homeSyncBtn.onclick = function () { if (App.Sync) App.Sync.openModal(); };
    const homeChangelogBtn = document.getElementById('homeChangelogBtn');
    if (homeChangelogBtn) homeChangelogBtn.onclick = function () { if (App.Changelog) App.Changelog.openModal(); };
    const homeVerLogBtn = document.getElementById('homeVerLogBtn');
    if (homeVerLogBtn) homeVerLogBtn.onclick = function () { if (App.Changelog) App.Changelog.openModal(); };
    document.getElementById('homePrefBtn').onclick = App.HomeUI.openPrefsModal;
    document.getElementById('fontBtn').onclick = App.HomeUI.openPrefsModal;
    document.getElementById('reciteBtn').onclick = App.QuizUI.toggleRecite;
    const draftBtn = document.getElementById('draftBtn');
    if (draftBtn) draftBtn.onclick = function () { if (App.Draft) App.Draft.toggle(); };

    document.getElementById('homeBtn').onclick = App.showHome;
    document.getElementById('contBtn').onclick = function () {
      const ds = this.dataset && this.dataset.lastKey;
      const k = (ds && App.Pool.countForKey(ds)) ? ds : ((App.Store.mem.lastKey && App.Pool.countForKey(App.Store.mem.lastKey)) ? App.Store.mem.lastKey : 'bank:mock');
      App.enterQuiz(k);
    };
    document.getElementById('dueBtn').onclick = function () { App.enterMode('due'); };
    const kbBtn = document.getElementById('kbBtn');
    if (kbBtn) kbBtn.onclick = App.showKB;
    const kbBackBtn = document.getElementById('kbBackBtn');
    if (kbBackBtn) kbBackBtn.onclick = App.showHome;
    const kbClozeBtn = document.getElementById('kbClozeBtn');
    if (kbClozeBtn) kbClozeBtn.onclick = function () { if (App.KBUI) App.KBUI.toggleCloze(); };
    const kbThemeBtn = document.getElementById('kbThemeBtn');
    if (kbThemeBtn) kbThemeBtn.onclick = toggleTheme;

    document.querySelectorAll('.qcard').forEach(function (b) {
      b.onclick = function () {
        const k = b.dataset.key;
        if (k === 'all') {
          const curBank = App.Store.treeOpenOf('hbank', 'mock') === 'zhenti' ? 'bank:zhenti' : 'bank:mock';
          App.enterQuiz(curBank);
        } else {
          App.enterMode(k);
        }
      };
    });

    const expBtn = document.getElementById('expBtn');
    if (expBtn) expBtn.onclick = exportData;
    const impBtn = document.getElementById('impBtn');
    if (impBtn) impBtn.onclick = triggerImport;
    const impFile = document.getElementById('impFile');
    if (impFile) {
      impFile.onchange = function (e) {
        importData(e.target.files && e.target.files[0]);
        e.target.value = '';
      };
    }

    document.getElementById('menuBtn').onclick = function () {
      document.getElementById('sidebar').classList.toggle('open');
      document.getElementById('scrim').classList.toggle('on');
    };
    document.getElementById('scrim').onclick = App.closeDrawers;

    // 答题卡底部抽屉呼出（点击底栏中央页码胶囊 + 遮罩联动）
    function setCardOpen(open) {
      const p = document.getElementById('cardPanel');
      const cs = document.getElementById('cpScrim');
      p.classList.toggle('open', !!open);
      if (cs) cs.classList.toggle('on', !!open && window.innerWidth < 1120);
      if (open) App.CardUI.render(true);
    }
    document.getElementById('posInfo').onclick = function () {
      if (window.innerWidth >= 1120) return;
      const p = document.getElementById('cardPanel');
      setCardOpen(!p.classList.contains('open'));
    };
    document.getElementById('cpClose').onclick = function () { setCardOpen(false); };
    const cpScrim = document.getElementById('cpScrim');
    if (cpScrim) cpScrim.onclick = function () { setCardOpen(false); };

    document.getElementById('cpRedoAll').onclick = function () { App.CardUI.redoChapter(false); };
    document.getElementById('cpRedoWrong').onclick = function () { App.CardUI.redoChapter(true); };
    document.getElementById('cpBatchBtn').onclick = function () {
      const fk = App.Pool.state.filterKey;
      if (fk.startsWith('paper:')) {
        if (window.innerWidth < 1120) setCardOpen(false);
        App.BatchAns.openBatchModal(fk.slice(6));
      }
    };
    document.querySelectorAll('#cpFilters .cp-f').forEach(function (b) {
      b.onclick = function () { App.CardUI.setFilter(b.dataset.f); };
    });

    document.addEventListener('click', function (e) {
      const p = document.getElementById('cardPanel');
      if (!p || !p.classList.contains('open')) return;
      if (p.contains(e.target) || e.target.closest('#posInfo')) return;
      setCardOpen(false);
    });

    function jumpRandom() {
      const S = App.Pool.state;
      if (!S.pool.length) return;
      if (window.innerWidth < 1120) setCardOpen(false);
      App.QuizUI.gotoIdx(Math.floor(Math.random() * S.pool.length));
    }
    document.getElementById('prevBtn').onclick = App.QuizUI.goPrev;
    document.getElementById('nextBtn').onclick = App.QuizUI.goNext;
    document.getElementById('jumpBtn').onclick = jumpRandom;
    const cpRandBtn = document.getElementById('cpRandBtn');
    if (cpRandBtn) cpRandBtn.onclick = jumpRandom;

    document.getElementById('undoBtn').onclick = function () { App.QuizUI.undoLast(); };

    // 弹层关闭
    document.getElementById('modalClose').onclick = App.Modal.close;
    document.getElementById('modalMask').onclick = function (e) {
      if (e.target === e.currentTarget) App.Modal.close();
    };

    // 首页全局搜索
    const homeSearchInput = document.getElementById('homeSearchInput');
    const homeSearchClear = document.getElementById('homeSearchClear');
    if (homeSearchInput) {
      homeSearchInput.addEventListener('input', function () {
        if (homeSearchClear) homeSearchClear.style.display = homeSearchInput.value ? '' : 'none';
      });
      homeSearchInput.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.keyCode !== 13) return;
        e.preventDefault();
        const kw = homeSearchInput.value.trim();
        if (!kw) {
          App.toast('请输入搜索关键词');
          return;
        }
        const S = App.Pool.state;
        S.keyword = kw;
        S.mode = 'search';
        S.filterKey = 'all';
        const sbSearch = document.getElementById('search');
        if (sbSearch) sbSearch.value = kw;
        App.QuizUI.clearSession();
        App.Pool.build(true);
        App.CardUI.invalidate();
        App.QuizUI.renderTree();
        App.QuizUI.render();
        App.showQuiz();
        const m = document.getElementById('quizMain');
        if (m) m.scrollTop = 0;
      });
    }
    if (homeSearchClear && homeSearchInput) {
      homeSearchClear.onclick = function () {
        homeSearchInput.value = '';
        homeSearchClear.style.display = 'none';
        homeSearchInput.focus();
      };
    }

    // 搜索防抖
    let searchTimer = null;
    document.getElementById('search').oninput = function (e) {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        const S = App.Pool.state;
        S.keyword = e.target.value;
        S.mode = S.keyword.trim() ? 'search' : 'normal';
        if (!S.keyword.trim()) S.filterKey = 'all';
        App.Pool.build(true);
        App.CardUI.invalidate();
        App.QuizUI.renderTree();
        App.QuizUI.render();
      }, 220);
    };

    // 平板横竖屏旋转时确保宽屏常驻答题卡同步渲染，并清理移动端遮罩
    window.addEventListener('resize', function () {
      if (window.innerWidth >= 1120) {
        const cs = document.getElementById('cpScrim');
        if (cs) cs.classList.remove('on');
        App.CardUI.render(true);
      }
      if (App.Draft) App.Draft.syncLayout();
    });
  }

  /* ---------- Android 物理/手势返回键 ---------- */
  window.androidBack = function () {
    if (App.Modal.isOpen()) { App.Modal.close(); return 'handled'; }
    if (App.Draft && App.Draft.isActive()) { App.Draft.toggle(false); return 'handled'; }
    const sb = document.getElementById('sidebar');
    const cp = document.getElementById('cardPanel');
    if ((sb && sb.classList.contains('open')) || (window.innerWidth < 1120 && cp && cp.classList.contains('open'))) {
      App.closeDrawers();
      return 'handled';
    }
    const kbv = document.getElementById('kbView');
    if (kbv && !kbv.classList.contains('hide')) {
      App.showHome();
      return 'handled';
    }
    const app = document.getElementById('app');
    if (app && !app.classList.contains('hide')) {
      if (App.Pool && App.Pool.peekReturn && App.Pool.peekReturn()) {
        App.popReturnContext();
        return 'handled';
      }
      App.showHome();
      return 'handled';
    }
    return 'exit';
  };

  /* ---------- 启动引导 ---------- */
  async function boot() {
    let savedTheme = 'light';
    try {
      const t = localStorage.getItem('ttsx_theme');
      if (THEMES.indexOf(t) >= 0) savedTheme = t;
    } catch (e) {}
    App.setTheme(savedTheme);

    App.Pool.initIndex();
    await App.Store.init();
    App.applyPrefs();
    bindEvents();
    App.Gesture.bind();
    if (App.Draft) App.Draft.init();
    syncSystemBars();

    const S = App.Pool.state;
    S.mode = 'normal';
    S.filterKey = App.Store.mem.lastKey || 'all';
    App.Pool.build(false);
    App.QuizUI.renderTree();

    let v = 'home';
    try { v = sessionStorage.getItem(VIEW_KEY) || 'home'; } catch (e) {}
    if (v === 'quiz') {
      App.QuizUI.render();
      App.CardUI.render(false);
      document.getElementById('homeView').style.display = 'none';
      document.getElementById('app').classList.remove('hide');
    } else if (v === 'kb') {
      App.showKB();
    } else {
      App.showHome();
    }
    if (App.Sync) App.Sync.init();
    if (App.Changelog) App.Changelog.init();
    if (App.Update) App.Update.init();
  }

  boot();
})(window.TTSX = window.TTSX || {});
