(function (App) {
  'use strict';

  App.haptic = function (type) {
    const prefs = App.Store && App.Store.mem && App.Store.mem.prefs;
    if (prefs && prefs.haptic === false) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    try {
      if (type === 'wrong') navigator.vibrate([18, 40, 26]);
      else if (type === 'undo') navigator.vibrate([12, 30, 12]);
      else navigator.vibrate(10);
    } catch (e) {}
  };

  function bindCardPanelDrag() {
    const panel = document.getElementById('cardPanel');
    if (!panel) return;
    const scrim = document.getElementById('cpScrim');
    const grid = document.getElementById('cpGrid');

    let startX = 0, startY = 0, lastDy = 0;
    let tracking = false, dragging = false, fromHandle = false;

    panel.addEventListener('touchstart', function (e) {
      tracking = false;
      dragging = false;
      lastDy = 0;
      if (window.innerWidth >= 1120) return;
      if (!panel.classList.contains('open')) return;
      if (e.touches.length !== 1) return;

      const t = e.target;
      fromHandle = !!(t && t.closest && t.closest('.cp-grab, .cp-head'));
      if (!fromHandle && grid && grid.contains(t) && grid.scrollTop > 0) return;

      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
    }, { passive: true });

    panel.addEventListener('touchmove', function (e) {
      if (!tracking || !e.touches.length) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (!dragging) {
        if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
          tracking = false;
          return;
        }
        if (!fromHandle && grid && grid.scrollTop > 0) {
          tracking = false;
          return;
        }
        dragging = true;
        panel.classList.add('dragging');
      }

      lastDy = Math.max(0, dy);
      panel.style.transform = 'translateY(' + lastDy + 'px)';
      if (e.cancelable) e.preventDefault();
    }, { passive: false });

    function endDrag(e) {
      if (!tracking && !dragging) return;
      const t = (e.changedTouches && e.changedTouches[0]) || null;
      const dy = t ? Math.max(0, t.clientY - startY) : lastDy;
      const wasDragging = dragging;
      tracking = false;
      dragging = false;
      panel.classList.remove('dragging');
      panel.style.transform = '';

      if ((wasDragging || fromHandle) && dy > 72) {
        panel.classList.remove('open');
        if (scrim) scrim.classList.remove('on');
      }
    }

    panel.addEventListener('touchend', endDrag, { passive: true });
    panel.addEventListener('touchcancel', endDrag, { passive: true });
  }

  function bindGestures() {
    bindCardPanelDrag();

    const mainEl = document.getElementById('quizMain');
    if (!mainEl) return;

    let sx = 0, sy = 0, st = 0, tracking = false, moved = false;
    let suppressClickUntil = 0;

    // 不再屏蔽 .opt 选项按钮，仅屏蔽文本输入区域与可横向滚动的胶囊条
    const BLOCK = 'input,textarea,select,.note-ta,.ai-tag-row,.ai-deep-chips,.rb-subjs';

    function canSwipe() {
      const app = document.getElementById('app');
      if (!app || app.classList.contains('hide')) return false;
      if (App.Modal.isOpen()) return false;
      if (App.Draft && App.Draft.isActive()) return false;
      if (document.getElementById('cardPanel').classList.contains('open')) return false;
      if (document.getElementById('sidebar').classList.contains('open')) return false;
      return true;
    }

    mainEl.addEventListener('touchstart', function (e) {
      tracking = false;
      moved = false;
      if (e.touches.length !== 1 || !canSwipe()) return;
      const t = e.target;
      if (t && t.closest && t.closest(BLOCK)) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      st = Date.now();
      tracking = true;
    }, { passive: true });

    mainEl.addEventListener('touchmove', function (e) {
      if (!tracking || !e.touches.length) return;
      const dx = Math.abs(e.touches[0].clientX - sx);
      const dy = Math.abs(e.touches[0].clientY - sy);
      if (dx > 12 || dy > 12) moved = true;
    }, { passive: true });

    function finish(e) {
      if (!tracking) return;
      tracking = false;
      const t = (e.changedTouches && e.changedTouches[0]) || null;
      if (!t) return;
      const dx = t.clientX - sx;
      const dy = t.clientY - sy;
      const dt = Date.now() - st;

      // 只要发生了滑动/滚屏位移，拦截随后可能产生的幽灵 click，防止误选单选
      if (moved) suppressClickUntil = Date.now() + 360;

      if (dt > 850) return;
      const minX = Math.max(48, window.innerWidth * 0.12);
      if (Math.abs(dx) < minX) return;
      if (Math.abs(dx) < Math.abs(dy) * 1.45) return;

      if (dx > 0) App.QuizUI.goPrev();
      else App.QuizUI.goNext();
    }

    mainEl.addEventListener('touchend', finish, { passive: true });
    mainEl.addEventListener('touchcancel', finish, { passive: true });

    // 捕获阶段阻止拖动结束触发选项点击
    mainEl.addEventListener('click', function (e) {
      if (Date.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);

    // 键盘快捷键
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (App.Modal.isOpen()) { App.Modal.close(); return; }
        if (App.Draft && App.Draft.isActive()) { App.Draft.toggle(false); return; }
        App.closeDrawers();
        return;
      }
      if (App.Modal.isOpen()) return;
      const app = document.getElementById('app');
      if (!app || app.classList.contains('hide')) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const k = e.key.toUpperCase();
      const draftOn = !!(App.Draft && App.Draft.isActive());
      if (draftOn && (e.ctrlKey || e.metaKey)) {
        if (!e.shiftKey && k === 'Z') {
          App.Draft.undo();
          e.preventDefault();
          return;
        }
        if ((e.shiftKey && k === 'Z') || k === 'Y') {
          App.Draft.redo();
          e.preventDefault();
          return;
        }
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && k === 'D') {
        if (App.Draft) {
          App.Draft.toggle();
          e.preventDefault();
        }
        return;
      }

      const S = App.Pool.state;
      if ('ABCDE'.includes(k) && k.length === 1 && S.cur && S.cur.type !== 'fill') {
        if (S.cur.options.some(function (o) { return o.k === k; })) {
          App.QuizUI.pick(k);
          e.preventDefault();
        }
      } else if (e.key === 'ArrowRight') {
        App.QuizUI.goNext();
      } else if (e.key === 'ArrowLeft') {
        App.QuizUI.goPrev();
      } else if (e.key === 'Enter') {
        if (S.cur && S.cur.type === 'multi' && !S.locked && S.sel.length) App.QuizUI.submit();
        else if (S.locked) App.QuizUI.goNext();
      } else if (!draftOn && k === 'Z' && S.cur && App.SRS.hasUndoFor(S.cur.id)) {
        App.QuizUI.undoLast();
      }
    });
  }

  App.Gesture = { bind: bindGestures };
})(window.TTSX = window.TTSX || {});
