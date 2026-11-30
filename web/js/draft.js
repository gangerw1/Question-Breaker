(function (App) {
  'use strict';

  const MAX_HISTORY = 50;
  const SIZES = [
    { label: '细', width: 2.2, hlWidth: 14, dot: 5 },
    { label: '中', width: 3.8, hlWidth: 18, dot: 8 },
    { label: '粗', width: 6.2, hlWidth: 24, dot: 11 },
  ];
  const BG_MODES = ['transparent', 'tinted', 'solid'];
  const BG_LABELS = { transparent: '透明', tinted: '半透', solid: '纯色' };
  const COLOR_KEYS = ['ink', 'red', 'blue'];
  const COLOR_TITLES = { ink: '墨色', red: '红色', blue: '蓝色' };

  const THEME_COLORS = {
    light: {
      ink: '#1e293b',
      red: '#dc2626',
      blue: '#2563eb',
      hl: '#facc15',
      hlAlpha: 0.36,
      tinted: 'rgba(255, 255, 255, 0.72)',
      solid: '#ffffff',
      grid: 'rgba(100, 116, 139, 0.18)',
    },
    sepia: {
      ink: '#2b2520',
      red: '#c82828',
      blue: '#2558b5',
      hl: '#f5c222',
      hlAlpha: 0.34,
      tinted: 'rgba(255, 253, 249, 0.76)',
      solid: '#fffdf9',
      grid: 'rgba(122, 111, 100, 0.18)',
    },
    dark: {
      ink: '#f1f5f9',
      red: '#f87171',
      blue: '#60a5fa',
      hl: '#facc15',
      hlAlpha: 0.28,
      tinted: 'rgba(13, 15, 18, 0.72)',
      solid: '#16191e',
      grid: 'rgba(255, 255, 255, 0.11)',
    },
  };

  // 按题目 ID 仅在当次会话内存暂存笔迹
  const _drafts = Object.create(null);

  let _active = false;
  let _curId = null;
  let _tool = 'pen'; // 'pen' | 'highlighter' | 'eraser'
  let _penColor = 'ink';
  let _sizeIdx = 1;
  let _bgMode = 'transparent';
  let _shownHint = false;

  let _mainEl = null;
  let _wrapEl = null;
  let _layerEl = null;
  let _canvas = null;
  let _ctx = null;
  let _toolbarEl = null;
  let _btnEl = null;

  let _cssW = 0;
  let _cssH = 0;
  let _dpr = 1;
  let _rafId = 0;

  let _activePointerId = null;
  let _drawingStroke = null;
  let _erasing = false;
  let _erasedBatch = [];
  let _eraserPos = null;

  const _touchPointers = new Map();
  let _panning = false;
  let _lastMidY = 0;

  let _ui = {};

  function getThemePalette() {
    const mode = document.documentElement.getAttribute('data-theme') || 'light';
    return THEME_COLORS[mode] || THEME_COLORS.light;
  }

  function resolveColor(colorKey, palette) {
    if (colorKey === 'hl') return palette.hl;
    return palette[colorKey] || palette.ink;
  }

  function getDraft(qId, create) {
    if (!qId) return null;
    if (!_drafts[qId] && create) {
      _drafts[qId] = { strokes: [], undoStack: [], redoStack: [] };
    }
    return _drafts[qId] || null;
  }

  function hasStrokes(qId) {
    const d = getDraft(qId, false);
    return !!(d && d.strokes.length);
  }

  function pushUndo(draft, action) {
    draft.undoStack.push(action);
    if (draft.undoStack.length > MAX_HISTORY) draft.undoStack.shift();
    draft.redoStack.length = 0;
  }

  function clientToContent(clientX, clientY) {
    if (!_wrapEl) return { x: 0, y: 0 };
    const r = _wrapEl.getBoundingClientRect();
    return { x: clientX - r.left, y: clientY - r.top };
  }

  function distToSegment(px, py, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(px - a.x, py - a.y);
    let t = ((px - a.x) * dx + (py - a.y) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const projX = a.x + t * dx;
    const projY = a.y + t * dy;
    return Math.hypot(px - projX, py - projY);
  }

  function strokeHitsPoint(stroke, cx, cy) {
    const r = Math.max(12, stroke.width / 2 + 8);
    const bb = stroke.bbox;
    if (cx < bb.minX - r || cx > bb.maxX + r || cy < bb.minY - r || cy > bb.maxY + r) {
      return false;
    }
    const pts = stroke.points;
    if (!pts.length) return false;
    if (pts.length === 1) {
      return Math.hypot(cx - pts[0].x, cy - pts[0].y) <= r;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      if (distToSegment(cx, cy, pts[i], pts[i + 1]) <= r) return true;
    }
    return false;
  }

  function eraseAt(cx, cy) {
    const draft = getDraft(_curId, false);
    if (!draft || !draft.strokes.length) return false;
    let changed = false;
    for (let i = draft.strokes.length - 1; i >= 0; i--) {
      const s = draft.strokes[i];
      if (strokeHitsPoint(s, cx, cy)) {
        draft.strokes.splice(i, 1);
        _erasedBatch.push({ index: i, stroke: s });
        changed = true;
      }
    }
    return changed;
  }

  function drawStroke(ctx, s, palette) {
    const pts = s.points;
    if (!pts || !pts.length) return;
    ctx.save();
    ctx.globalAlpha = s.alpha != null ? s.alpha : 1;
    ctx.strokeStyle = resolveColor(s.colorKey, palette);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = s.width;

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, s.width / 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (pts.length === 2) {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawDotGrid(ctx, offsetX, offsetY, palette) {
    const step = 24;
    const startX = ((offsetX % step) + step) % step;
    const startY = ((offsetY % step) + step) % step;
    ctx.save();
    ctx.fillStyle = palette.grid;
    for (let x = startX; x < _cssW; x += step) {
      for (let y = startY; y < _cssH; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function scheduleRedraw() {
    if (_rafId) return;
    _rafId = requestAnimationFrame(function () {
      _rafId = 0;
      redrawNow();
    });
  }

  function redrawNow() {
    if (!_ctx || !_canvas || _cssW <= 0 || _cssH <= 0) return;
    const palette = getThemePalette();
    const ctx = _ctx;
    ctx.setTransform(_dpr, 0, 0, _dpr, 0, 0);
    ctx.clearRect(0, 0, _cssW, _cssH);

    let offsetX = 0;
    let offsetY = 0;
    if (_mainEl && _wrapEl) {
      const mr = _mainEl.getBoundingClientRect();
      const wr = _wrapEl.getBoundingClientRect();
      offsetX = wr.left - mr.left;
      offsetY = wr.top - mr.top;
    }

    if (_active && _bgMode !== 'transparent') {
      ctx.fillStyle = _bgMode === 'solid' ? palette.solid : palette.tinted;
      ctx.fillRect(0, 0, _cssW, _cssH);
      if (_bgMode === 'solid') {
        drawDotGrid(ctx, offsetX, offsetY, palette);
      }
    }

    const draft = getDraft(_curId, false);
    const hasPending = !!_drawingStroke;
    if ((draft && draft.strokes.length) || hasPending) {
      ctx.save();
      ctx.translate(offsetX, offsetY);
      if (draft) {
        for (let i = 0; i < draft.strokes.length; i++) {
          drawStroke(ctx, draft.strokes[i], palette);
        }
      }
      if (_drawingStroke) {
        drawStroke(ctx, _drawingStroke, palette);
      }
      ctx.restore();
    }

    if (_active && _tool === 'eraser' && _eraserPos) {
      ctx.save();
      ctx.strokeStyle = palette.ink;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(_eraserPos.x, _eraserPos.y, 12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function updateButtonStates() {
    const hasInk = hasStrokes(_curId);
    const draft = getDraft(_curId, false);
    const canUndo = !!(draft && draft.undoStack.length);
    const canRedo = !!(draft && draft.redoStack.length);

    if (_btnEl) {
      _btnEl.classList.toggle('active', _active);
      _btnEl.classList.toggle('has-ink', hasInk);
      _btnEl.setAttribute('aria-pressed', _active ? 'true' : 'false');
    }

    if (_ui.penBtn) _ui.penBtn.classList.toggle('on', _tool === 'pen');
    if (_ui.hlBtn) _ui.hlBtn.classList.toggle('on', _tool === 'highlighter');
    if (_ui.eraserBtn) _ui.eraserBtn.classList.toggle('on', _tool === 'eraser');

    const palette = getThemePalette();
    if (_ui.colorDots) {
      COLOR_KEYS.forEach(function (ck) {
        const dot = _ui.colorDots[ck];
        if (!dot) return;
        dot.style.setProperty('--dot-c', palette[ck]);
        dot.classList.toggle('on', _tool === 'pen' && _penColor === ck);
      });
    }

    if (_ui.sizeDot) {
      const sz = SIZES[_sizeIdx];
      _ui.sizeDot.style.width = sz.dot + 'px';
      _ui.sizeDot.style.height = sz.dot + 'px';
    }
    if (_ui.sizeBtn) {
      _ui.sizeBtn.title = '笔迹粗细：' + SIZES[_sizeIdx].label + '（点击切换）';
    }

    if (_ui.undoBtn) _ui.undoBtn.disabled = !canUndo;
    if (_ui.redoBtn) _ui.redoBtn.disabled = !canRedo;
    if (_ui.clearBtn) _ui.clearBtn.disabled = !hasInk;

    if (_ui.bgBtn) {
      _ui.bgBtn.classList.toggle('on', _bgMode !== 'transparent');
      if (_ui.bgLabel) _ui.bgLabel.textContent = BG_LABELS[_bgMode];
      _ui.bgBtn.title = '底色模式：' + BG_LABELS[_bgMode] + '（点击切换）';
    }
  }

  function syncLayout() {
    if (!_mainEl || !_layerEl || !_canvas) return;
    const appEl = document.getElementById('app');
    const inQuiz = appEl && !appEl.classList.contains('hide');
    const hasInk = hasStrokes(_curId);
    const visible = !!inQuiz && (_active || hasInk);

    _layerEl.classList.toggle('visible', visible);
    _layerEl.classList.toggle('active', !!inQuiz && _active);
    _layerEl.classList.toggle('tool-eraser', !!inQuiz && _active && _tool === 'eraser');
    _layerEl.setAttribute('aria-hidden', _active ? 'false' : 'true');

    if (_toolbarEl) {
      _toolbarEl.classList.toggle('show', !!inQuiz && _active);
    }

    const r = _mainEl.getBoundingClientRect();
    const w = Math.max(0, Math.floor(_mainEl.clientWidth));
    const h = Math.max(0, Math.floor(r.height));

    if (_toolbarEl && w > 0) {
      _toolbarEl.style.left = (r.left + w / 2) + 'px';
    }

    if (!visible || w <= 0 || h <= 0) {
      updateButtonStates();
      return;
    }

    _layerEl.style.top = r.top + 'px';
    _layerEl.style.left = r.left + 'px';
    _layerEl.style.width = w + 'px';
    _layerEl.style.height = h + 'px';

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (_canvas.width !== pw || _canvas.height !== ph) {
      _canvas.width = pw;
      _canvas.height = ph;
    }
    _cssW = w;
    _cssH = h;
    _dpr = dpr;

    updateButtonStates();
    scheduleRedraw();
  }

  function buildToolbar() {
    if (!_toolbarEl) return;
    _toolbarEl.innerHTML = '';

    function iconHtml(name, size) {
      return App.ico ? App.ico(name, size || 16) : '';
    }

    const penBtn = App.el('button', 'dt-btn', iconHtml('pen', 16));
    penBtn.type = 'button';
    penBtn.title = '画笔';
    penBtn.onclick = function () {
      _tool = 'pen';
      syncLayout();
    };

    const colorDots = {};
    const colorWrap = App.el('div', 'dt-colors');
    COLOR_KEYS.forEach(function (ck) {
      const b = App.el('button', 'dt-dot');
      b.type = 'button';
      b.title = COLOR_TITLES[ck] + '画笔';
      b.onclick = function () {
        _penColor = ck;
        _tool = 'pen';
        syncLayout();
      };
      colorDots[ck] = b;
      colorWrap.appendChild(b);
    });

    const sizeDot = App.el('span', 'dt-size-dot');
    const sizeBtn = App.el('button', 'dt-btn dt-size');
    sizeBtn.type = 'button';
    sizeBtn.appendChild(sizeDot);
    sizeBtn.onclick = function () {
      _sizeIdx = (_sizeIdx + 1) % SIZES.length;
      if (_tool === 'eraser') _tool = 'pen';
      updateButtonStates();
    };

    const hlBtn = App.el('button', 'dt-btn', iconHtml('highlighter', 16));
    hlBtn.type = 'button';
    hlBtn.title = '荧光笔标注';
    hlBtn.onclick = function () {
      _tool = 'highlighter';
      syncLayout();
    };

    const eraserBtn = App.el('button', 'dt-btn', iconHtml('eraser', 16));
    eraserBtn.type = 'button';
    eraserBtn.title = '橡皮擦（按笔擦除）';
    eraserBtn.onclick = function () {
      _tool = 'eraser';
      syncLayout();
    };

    const undoBtn = App.el('button', 'dt-btn', iconHtml('undo', 16));
    undoBtn.type = 'button';
    undoBtn.title = '撤销（Ctrl+Z）';
    undoBtn.onclick = function () { Draft.undo(); };

    const redoBtn = App.el('button', 'dt-btn', iconHtml('redo', 16));
    redoBtn.type = 'button';
    redoBtn.title = '重做（Ctrl+Y）';
    redoBtn.onclick = function () { Draft.redo(); };

    const bgLabel = App.el('span', 'dt-bg-lbl', BG_LABELS[_bgMode]);
    const bgBtn = App.el('button', 'dt-btn dt-bg', iconHtml('layers', 15));
    bgBtn.type = 'button';
    bgBtn.appendChild(bgLabel);
    bgBtn.onclick = function () {
      const idx = BG_MODES.indexOf(_bgMode);
      _bgMode = BG_MODES[(idx + 1) % BG_MODES.length];
      updateButtonStates();
      scheduleRedraw();
    };

    const clearBtn = App.el('button', 'dt-btn', iconHtml('trash', 16));
    clearBtn.type = 'button';
    clearBtn.title = '清空本题草稿';
    clearBtn.onclick = function () { Draft.clearCurrent(); };

    const doneBtn = App.el('button', 'dt-done', '完成');
    doneBtn.type = 'button';
    doneBtn.title = '退出草稿书写，保留笔迹并正常选答案（D / Esc）';
    doneBtn.onclick = function () { Draft.toggle(false); };

    _toolbarEl.appendChild(penBtn);
    _toolbarEl.appendChild(colorWrap);
    _toolbarEl.appendChild(sizeBtn);
    _toolbarEl.appendChild(hlBtn);
    _toolbarEl.appendChild(eraserBtn);
    _toolbarEl.appendChild(App.el('span', 'dt-sep'));
    _toolbarEl.appendChild(undoBtn);
    _toolbarEl.appendChild(redoBtn);
    _toolbarEl.appendChild(bgBtn);
    _toolbarEl.appendChild(clearBtn);
    _toolbarEl.appendChild(doneBtn);

    _ui = {
      penBtn: penBtn,
      colorDots: colorDots,
      sizeBtn: sizeBtn,
      sizeDot: sizeDot,
      hlBtn: hlBtn,
      eraserBtn: eraserBtn,
      undoBtn: undoBtn,
      redoBtn: redoBtn,
      bgBtn: bgBtn,
      bgLabel: bgLabel,
      clearBtn: clearBtn,
      doneBtn: doneBtn,
    };
    updateButtonStates();
  }

  function finishEraseBatch() {
    if (!_erasing) return;
    _erasing = false;
    if (_erasedBatch.length && _curId) {
      const draft = getDraft(_curId, true);
      pushUndo(draft, { type: 'erase', items: _erasedBatch.slice() });
      updateButtonStates();
    }
    _erasedBatch = [];
  }

  function abortActiveStroke() {
    _drawingStroke = null;
    _activePointerId = null;
    _eraserPos = null;
    finishEraseBatch();
  }

  function getTwoTouchMidY() {
    const iter = _touchPointers.values();
    const a = iter.next().value;
    const b = iter.next().value;
    if (!a || !b) return 0;
    return (a.y + b.y) / 2;
  }

  function bindCanvasEvents() {
    if (!_canvas || !_mainEl) return;

    _canvas.addEventListener('wheel', function (e) {
      if (!_active) return;
      e.preventDefault();
      _mainEl.scrollTop += e.deltaY;
      scheduleRedraw();
    }, { passive: false });

    _canvas.addEventListener('pointerdown', function (e) {
      if (!_active || !_curId) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      if (e.pointerType === 'touch') {
        _touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (_touchPointers.size >= 2) {
          _panning = true;
          _lastMidY = getTwoTouchMidY();
          // 第二根手指落下即转为双指滚屏，丢弃刚刚产生的未完成单指起笔
          abortActiveStroke();
          scheduleRedraw();
          return;
        }
      }

      if (_panning) return;

      _activePointerId = e.pointerId;
      try { _canvas.setPointerCapture(e.pointerId); } catch (err) {}

      const pt = clientToContent(e.clientX, e.clientY);
      if (_tool === 'eraser') {
        _erasing = true;
        _erasedBatch = [];
        const mr = _mainEl.getBoundingClientRect();
        _eraserPos = { x: e.clientX - mr.left, y: e.clientY - mr.top };
        eraseAt(pt.x, pt.y);
        scheduleRedraw();
        return;
      }

      const sz = SIZES[_sizeIdx];
      const isHl = _tool === 'highlighter';
      const palette = getThemePalette();
      _drawingStroke = {
        tool: _tool,
        colorKey: isHl ? 'hl' : _penColor,
        width: isHl ? sz.hlWidth : sz.width,
        alpha: isHl ? palette.hlAlpha : 1,
        points: [{ x: pt.x, y: pt.y }],
        bbox: { minX: pt.x, minY: pt.y, maxX: pt.x, maxY: pt.y },
      };
      scheduleRedraw();
    });

    _canvas.addEventListener('pointermove', function (e) {
      if (!_active) return;

      if (e.pointerType === 'touch' && _touchPointers.has(e.pointerId)) {
        _touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (_panning && _touchPointers.size >= 2) {
        const midY = getTwoTouchMidY();
        const dy = midY - _lastMidY;
        _lastMidY = midY;
        _mainEl.scrollTop -= dy;
        scheduleRedraw();
        return;
      }

      if (e.pointerId !== _activePointerId) return;

      if (_erasing) {
        const events = (e.getCoalescedEvents && e.getCoalescedEvents()) || [e];
        const mr = _mainEl.getBoundingClientRect();
        for (let i = 0; i < events.length; i++) {
          const ev = events[i];
          const pt = clientToContent(ev.clientX, ev.clientY);
          eraseAt(pt.x, pt.y);
        }
        _eraserPos = { x: e.clientX - mr.left, y: e.clientY - mr.top };
        scheduleRedraw();
        return;
      }

      if (_drawingStroke) {
        const events = (e.getCoalescedEvents && e.getCoalescedEvents()) || [e];
        const pts = _drawingStroke.points;
        const bb = _drawingStroke.bbox;
        let added = false;
        for (let i = 0; i < events.length; i++) {
          const ev = events[i];
          const pt = clientToContent(ev.clientX, ev.clientY);
          const prev = pts[pts.length - 1];
          if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1.5) continue;
          pts.push({ x: pt.x, y: pt.y });
          if (pt.x < bb.minX) bb.minX = pt.x;
          if (pt.y < bb.minY) bb.minY = pt.y;
          if (pt.x > bb.maxX) bb.maxX = pt.x;
          if (pt.y > bb.maxY) bb.maxY = pt.y;
          added = true;
        }
        if (added) scheduleRedraw();
      }
    });

    function onPointerEnd(e) {
      if (e.pointerType === 'touch') {
        _touchPointers.delete(e.pointerId);
        if (_touchPointers.size < 2) _panning = false;
      }
      if (e.pointerId !== _activePointerId) return;
      _activePointerId = null;
      _eraserPos = null;
      try {
        if (_canvas.hasPointerCapture && _canvas.hasPointerCapture(e.pointerId)) {
          _canvas.releasePointerCapture(e.pointerId);
        }
      } catch (err) {}

      if (e.type === 'pointercancel') {
        _drawingStroke = null;
        finishEraseBatch();
        scheduleRedraw();
        return;
      }

      if (_erasing) {
        finishEraseBatch();
        scheduleRedraw();
        return;
      }

      if (_drawingStroke && _curId) {
        const draft = getDraft(_curId, true);
        draft.strokes.push(_drawingStroke);
        pushUndo(draft, { type: 'add', stroke: _drawingStroke });
        _drawingStroke = null;
        updateButtonStates();
        scheduleRedraw();
      }
    }

    _canvas.addEventListener('pointerup', onPointerEnd);
    _canvas.addEventListener('pointercancel', onPointerEnd);

    _mainEl.addEventListener('scroll', function () {
      if (_active || hasStrokes(_curId)) scheduleRedraw();
    }, { passive: true });

    window.addEventListener('resize', syncLayout);
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(function () {
        syncLayout();
      });
      ro.observe(_mainEl);
      if (_wrapEl) ro.observe(_wrapEl);
    }
  }

  const Draft = {
    init: function () {
      _mainEl = document.getElementById('quizMain');
      _wrapEl = document.getElementById('wrap');
      _layerEl = document.getElementById('draftLayer');
      _canvas = document.getElementById('draftCanvas');
      _toolbarEl = document.getElementById('draftToolbar');
      _btnEl = document.getElementById('draftBtn');
      if (!_mainEl || !_layerEl || !_canvas) return;
      _ctx = _canvas.getContext('2d');
      buildToolbar();
      bindCanvasEvents();
      syncLayout();
    },

    isActive: function () {
      return _active;
    },

    toggle: function (force) {
      const next = typeof force === 'boolean' ? force : !_active;
      if (next === _active) return;
      if (next && !_curId) {
        App.toast('当前暂无可书写的题目');
        return;
      }
      _active = next;
      if (!next) {
        _touchPointers.clear();
        _panning = false;
        abortActiveStroke();
      } else if (!_shownHint) {
        _shownHint = true;
        const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
        App.toast(isTouch ? '草稿已开启 · 双指可上下滚动长题干' : '草稿已开启 · 滚轮可滚动，按 D 或 Esc 退出', 2600);
      }
      syncLayout();
      scheduleRedraw();
    },

    onQuestionChange: function (qId) {
      _curId = qId || null;
      _touchPointers.clear();
      _panning = false;
      abortActiveStroke();
      if (!_curId && _active) _active = false;
      syncLayout();
      scheduleRedraw();
    },

    onThemeChange: function () {
      updateButtonStates();
      scheduleRedraw();
    },

    onLeaveQuiz: function () {
      if (_active) {
        _active = false;
        _touchPointers.clear();
        _panning = false;
        abortActiveStroke();
      }
      syncLayout();
    },

    syncLayout: syncLayout,

    redraw: scheduleRedraw,

    undo: function () {
      const draft = getDraft(_curId, false);
      if (!draft || !draft.undoStack.length) return;
      const act = draft.undoStack.pop();
      draft.redoStack.push(act);
      if (act.type === 'add') {
        const idx = draft.strokes.lastIndexOf(act.stroke);
        if (idx >= 0) draft.strokes.splice(idx, 1);
      } else if (act.type === 'erase') {
        for (let i = act.items.length - 1; i >= 0; i--) {
          const it = act.items[i];
          draft.strokes.splice(it.index, 0, it.stroke);
        }
      } else if (act.type === 'clear') {
        draft.strokes = act.prevStrokes.slice();
      }
      syncLayout();
      scheduleRedraw();
    },

    redo: function () {
      const draft = getDraft(_curId, false);
      if (!draft || !draft.redoStack.length) return;
      const act = draft.redoStack.pop();
      draft.undoStack.push(act);
      if (act.type === 'add') {
        draft.strokes.push(act.stroke);
      } else if (act.type === 'erase') {
        for (let i = 0; i < act.items.length; i++) {
          draft.strokes.splice(act.items[i].index, 1);
        }
      } else if (act.type === 'clear') {
        draft.strokes = [];
      }
      syncLayout();
      scheduleRedraw();
    },

    clearCurrent: function () {
      const draft = getDraft(_curId, false);
      if (!draft || !draft.strokes.length) return;
      pushUndo(draft, { type: 'clear', prevStrokes: draft.strokes.slice() });
      draft.strokes = [];
      syncLayout();
      scheduleRedraw();
    },
  };

  App.Draft = Draft;
})(window.TTSX = window.TTSX || {});
