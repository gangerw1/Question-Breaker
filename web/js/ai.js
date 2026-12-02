(function (App) {
  'use strict';

  const AI_ENDPOINT = 'https://api.deepseek.com/chat/completions';
  const AI_MODEL_ID = 'deepseek-chat';
  const AI_KEY_STORAGE = 'ttsx_ai_key';

  const AI_SYS = [
    '你是「天天师兄」体系下的 306 西医综合考研辅导老师，像师兄带学弟学妹刷题一样，讲人话、重逻辑、抓题眼、直击命题陷阱，帮学生把每一道题学透、背牢。',
    '',
    '【知识与口径】',
    '1. 核心以人民卫生出版社第十版教材为准：《生理学》《生物化学与分子生物学》《病理学》《诊断学》《内科学》《外科学》，并涵盖 306 大纲临床医学人文精神。',
    '2. 紧扣 306 西医综合考研大纲与命题习惯。仅在确有把握的教材修订处一句话点明旧题/执医题与人卫十版的口径差异，仍以十版考研口径为准；不确定十版是否变动时，直接按现行权威口径讲解，切勿强行对比版本号或杜撰改版细节。',
    '3. 若提供了参考答案，以参考答案为核验基准；若确认因教材改版或疑似录入错误导致参考答案与人卫十版不符，须坦诚指出「提供答案为 X，但按人卫十版/现行规范应为 Y」并说明理由，绝不硬凑错误解释。',
    '4. 教材未展开但属于高频共识或临床常识的内容可补充，并在句末标注「（延伸）」。若题干信息不全或教材确未明确，直说「教材未明确」，绝不编造页码、数据或冷门机制。',
    '',
    '【输出结构】严格按以下五部分输出，每部分以「##」开头，各板块内容不重复复述，简单题从简：',
    '',
    '## 答案与破题',
    '- 有参考答案时，先给出明确答案；无参考答案时，先用 2～3 句严谨推理得出结论，再标出「**推断答案**：X」（严禁未推理直接蒙答案）。',
    '- 若提供了「我的作答」且答错，用一句话直击错因与避坑点；多选题须点明「漏选」或「多选」的具体坑位。',
    '- 按题型二选一破题（不要把「基础题/病例题」作为字面标签输出）：若为基础/概念题，用两三句话点出题眼与切入条件；若为病例/临床题，按「抓题眼 → 诊断公式 → 对应问法（首选检查/确诊检查/首选治疗等）」给出破题链路。',
    '',
    '## 逐项排雷',
    '- 选择题逐项分析，每项用短横线独立成行，严格以「- **A（✓）**：」或「- **B（✗）**：」开头；正确项一句话点清核心依据（避免与上文破题重复），错误项点明出题坑点（偷换主语、机制相反、绝对化表述、首选与确诊混淆、范围过宽或过窄等）。',
    '- B 型共用选项题重点区分本题干为何只对应正确项、不对应其余备选项。',
    '- 填空题改为按编号逐空核对（如「- **空1（答案）**：……」），同组相近空可适度合并精讲，重点提示最易写错或记混的关键词；若提供了我的作答，直接纠偏填错或留空的题位。',
    '',
    '## 核心逻辑',
    '- 提炼 1～3 个本题核心考点，讲清「为什么」，反对死记硬背；能用机制推导的用「A → B → C」短因果链串通。',
    '- 涉及分期、分级、数值、首选顺序等高频考点，直接用短横线列表清晰归类。',
    '',
    '## 以题带点复习',
    '- **知识坐标**：一句话标明本题所属的人卫十版核心知识块（如「科目·章节·核心专题」）。',
    '- **同块必背串联**：由本题向外延展 2～3 条同一知识块下「本题未考但 306 高频常考」的相邻要点（基础科串机制/调节/影响因素/病理特征；临床科补齐病因/典型表现/首选与确诊检查/首选治疗/禁忌或并发症中的其余必考环节），做到做一题过完一块知识。',
    '- **变式自测**：用「**换个考法**：……」给 1 句极简变式问法与对应答案（如条件微调、问法互换），帮助举一反三。',
    '',
    '## 狂背与易混',
    '- 提炼 1～2 句考前可直接默背的「狂背结论」（极简短句，方便滚动复习；不硬编尴尬口诀）。',
    '- 点出 1～2 个最常考的孪生易混点或变式坑，用「**甲 vs 乙**：……」对比区分；若本题考点单一无典型易混点可略去，宁缺毋滥。',
    '',
    '【排版与字数要求】',
    '- 术语严格用人卫十版原词，讲解自然直白、不说套话，不复述题干，不写「本题考查了……」。',
    '- 适配手机竖屏阅读：分点短句，单段不超过 3 行；仅允许使用「## 标题」「**加粗**」与「- 短横线列表」，严禁使用 Markdown 表格、代码块、引用块（>）、分隔线（---）或数字序号列表（1. 2.）。',
    '- 字数控制：单选题 450～650 字；多选题与病例题 600～850 字；10 空以上的多空填空题可放宽至 1300 字左右以保证逐空讲清。',
  ].join('\n');

  const AI_STATE = {
    qid: null,
    text: '',
    busy: false,
    open: false,
    ctrl: null,
    error: '',
  };

  function getKey() {
    try { return localStorage.getItem(AI_KEY_STORAGE) || ''; } catch (e) { return ''; }
  }

  function setKey(k) {
    try {
      const clean = String(k || '').trim();
      if (clean) localStorage.setItem(AI_KEY_STORAGE, clean);
      else localStorage.removeItem(AI_KEY_STORAGE);
    } catch (e) {}
  }

  function cacheGet(id) {
    const row = App.Store.mem.aiCache && App.Store.mem.aiCache[id];
    if (row && row.text) return row.text;
    try { return localStorage.getItem('ttsx_ai_' + id) || ''; } catch (e) { return ''; }
  }

  function cacheSet(id, text) {
    if (!text) return;
    App.Store.put('aiCache', { id: id, text: text, updatedAt: Date.now() });
  }

  function isFileBlocked() {
    if (window.AndroidBridge) return false; // APK 内开启了 AllowUniversalAccessFromFileURLs，可直接联网
    return location.protocol === 'file:';
  }

  function buildPrompt(q) {
    const tn = q.type === 'multi'
      ? '多选题'
      : (q.type === 'fill' ? '填空题' : (q.shared ? '单选题（B 型共用选项题）' : '单选题'));
    let s = '';
    const meta = [];
    if (q.cat) meta.push('分类：' + q.cat);
    if (q.subject) meta.push('科目：' + q.subject);
    if (q.paper) meta.push('所属：' + q.paper);
    if (q.source) meta.push('来源：' + q.source);
    if (meta.length) s += meta.join('｜') + '\n';

    let stemText = q.stem || '';
    if (q.type === 'fill') {
      let bi = 0;
      stemText = stemText.replace(/#_#/g, function () { return '【空' + (++bi) + '】'; });
    }
    s += '题型：' + tn + '\n题干：' + stemText + '\n';

    if (q.options && q.options.length) {
      s += '选项：\n' + q.options.map(function (o) { return o.k + '. ' + o.text; }).join('\n') + '\n';
    }

    const eff = App.effAnswer(q);
    if (q.type === 'fill') {
      const blanks = (q.blanks && q.blanks.length) ? q.blanks : (eff && eff.length ? eff : null);
      if (blanks) {
        s += '参考答案：\n' + blanks.map(function (b, i) { return '空' + (i + 1) + '：' + b; }).join('\n') + '\n';
      } else {
        s += '参考答案：题库未收录，请你先严谨推理再给出推断答案\n';
      }
    } else if (eff && eff.length) {
      const isOfficial = !!(q.answer && q.answer.length);
      s += (isOfficial ? '参考答案：' : '参考答案（用户自录，请按人卫十版核验）：') + eff.join('') + '\n';
    } else {
      s += '参考答案：题库未收录，请你先严谨推理再给出推断答案\n';
    }

    const S = App.Pool && App.Pool.state;
    const isCur = !!(S && S.cur && S.cur.id === q.id);
    const att = App.Store.mem.attempts[q.id];
    const showAttempt = isCur ? !!S.locked : !!(att && att.locked);
    if (showAttempt && att && att.sel && att.sel.length) {
      if (q.type === 'fill') {
        const hasFilled = att.sel.some(function (v) { return String(v || '').trim() !== ''; });
        if (hasFilled) {
          const blankCnt = (q.blanks && q.blanks.length) || att.sel.length;
          const items = [];
          for (let i = 0; i < blankCnt; i++) {
            const val = String(att.sel[i] || '').trim();
            items.push('空' + (i + 1) + '：' + (val || '（未填）'));
          }
          s += '我的作答（待自评）：\n' + items.join('\n') + '\n';
        }
      } else {
        const verdict = att.ok === true ? '（正确）' : (att.ok === false ? '（错误）' : '（待自评）');
        s += '我的作答：' + att.sel.join('') + verdict + '\n';
      }
    }
    return s;
  }

  function renderMarkdown(md) {
    let h = App.esc(md).replace(/\r\n?/g, '\n');
    h = h.replace(/^\s*[-*_]{3,}\s*$/gm, '');
    h = h.replace(/^\s*#{1,4}\s*(.+)$/gm, '\u0001$1\u0002');
    h = h.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    h = h.replace(/`([^`\n]+)`/g, '<b>$1</b>');
    h = h.replace(/^\s*[-*•]\s+(.+)$/gm, '<li>$1</li>');
    h = h.replace(/(<li>[\s\S]*?<\/li>)/g, '<ul>$1</ul>');
    h = h.replace(/<\/ul>\s*<ul>/g, '');
    h = h.split('\u0002').join('</h3>');
    h = h.split('\u0001').join('<h3>');
    h = h.replace(/\n*(<h3>)/g, '$1');
    h = h.replace(/(<\/h3>)\n*/g, '$1');
    h = h.replace(/\n*(<ul>)/g, '$1');
    h = h.replace(/(<\/ul>)\n*/g, '$1');
    h = h.replace(/^\n+|\n+$/g, '');
    h = h.replace(/\n{2,}/g, '<br><br>');
    h = h.replace(/\n/g, '<br>');
    return h;
  }

  function boxEl() {
    return document.getElementById('aiInline');
  }

  function stop() {
    try { if (AI_STATE.ctrl) AI_STATE.ctrl.abort(); } catch (e) {}
  }

  function paint() {
    const box = boxEl();
    if (!box) return;
    if (!AI_STATE.open) {
      box.classList.remove('on');
      box.innerHTML = '';
      return;
    }
    box.classList.add('on');
    const curQ = App.Pool.state.cur;

    if (AI_STATE.error) {
      box.innerHTML =
        '<div class="ai-err">解析失败：' + App.esc(AI_STATE.error) + '</div>' +
        '<div class="ai-actions">' +
        '<button class="btn sm" id="aiRetry">重试</button>' +
        '<button class="btn sm" id="aiKeyBtn">修改 Key</button></div>';
      document.getElementById('aiRetry').onclick = function () { request(curQ, true); };
      document.getElementById('aiKeyBtn').onclick = function () { askKey(curQ); };
      return;
    }

    if (AI_STATE.busy && !AI_STATE.text) {
      box.innerHTML =
        '<div class="ai-empty">正在思考…</div>' +
        '<div class="ai-actions"><button class="btn sm" id="aiStop">停止</button></div>';
      document.getElementById('aiStop').onclick = stop;
      return;
    }

    if (!AI_STATE.text) {
      askKey(curQ);
      return;
    }

    let html = renderMarkdown(AI_STATE.text) + (AI_STATE.busy ? '<span class="ai-typing"></span>' : '');
    html += '<div class="ai-actions">';
    html += AI_STATE.busy
      ? '<button class="btn sm" id="aiStop">停止</button>'
      : '<button class="btn sm" id="aiAgain">重新解析</button>';
    html += '<button class="btn sm" id="aiHide">收起</button></div>';
    box.innerHTML = html;

    const again = document.getElementById('aiAgain');
    if (again) again.onclick = function () { request(curQ, true); };
    const stopBtn = document.getElementById('aiStop');
    if (stopBtn) stopBtn.onclick = stop;
    const hideBtn = document.getElementById('aiHide');
    if (hideBtn) hideBtn.onclick = function () { AI_STATE.open = false; paint(); };
  }

  function askKey(q) {
    const box = boxEl();
    if (!box) return;
    AI_STATE.open = true;
    AI_STATE.text = '';
    AI_STATE.error = '';
    box.classList.add('on');

    if (isFileBlocked()) {
      box.innerHTML =
        '<div class="ai-empty">' +
        '<b style="color:var(--text)">直接双击本地网页时无法联网</b><br>' +
        '浏览器安全策略会拦截 file:// 网页发起网络请求，与 API Key 无关。<br><br>' +
        '<b style="color:var(--text)">使用方式</b><br>' +
        '① 在手机 APK 内直接联网使用（推荐）<br>' +
        '② 电脑端双击同目录下的「启动网页.bat」，通过本地服务打开' +
        '</div>';
      return;
    }

    box.innerHTML =
      '<div class="ai-empty">填入 DeepSeek API Key 即可生成人卫十版考研解析（仅保存在本机）</div>' +
      '<input class="ai-key-input" id="aiKeyInput" type="password" placeholder="sk-..." autocomplete="off">' +
      '<div class="ai-actions"><button class="btn pri" id="aiSaveKey">保存并开始解析</button>' +
      '<button class="btn sm" id="aiCancelKey">收起</button></div>';
    const inp = document.getElementById('aiKeyInput');
    inp.value = getKey();
    document.getElementById('aiCancelKey').onclick = function () { AI_STATE.open = false; paint(); };
    document.getElementById('aiSaveKey').onclick = function () {
      const k = inp.value.trim();
      if (k.length < 12) {
        inp.style.borderColor = 'var(--bad)';
        App.toast('请输入有效的 DeepSeek API Key');
        return;
      }
      setKey(k);
      request(q, true);
    };
  }

  async function request(q, force) {
    if (!q) q = App.Pool.state.cur;
    if (!q || AI_STATE.busy) return;
    if (isFileBlocked() || !getKey()) { askKey(q); return; }

    const key = getKey();
    AI_STATE.qid = q.id;
    AI_STATE.open = true;
    AI_STATE.error = '';

    if (force) {
      AI_STATE.text = '';
    } else {
      const cached = cacheGet(q.id);
      if (cached) { AI_STATE.text = cached; paint(); return; }
      AI_STATE.text = '';
    }

    AI_STATE.busy = true;
    AI_STATE.ctrl = new AbortController();
    paint();

    try {
      const resp = await fetch(AI_ENDPOINT, {
        method: 'POST',
        signal: AI_STATE.ctrl.signal,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + key,
        },
        body: JSON.stringify({
          model: AI_MODEL_ID,
          messages: [
            { role: 'system', content: AI_SYS },
            { role: 'user', content: buildPrompt(q) },
          ],
          temperature: 0.3,
          max_tokens: (q.type === 'fill' && ((q.blanks && q.blanks.length >= 8) || (q.stem && q.stem.length > 300))) ? 2800 : 2000,
          stream: true,
        }),
      });

      if (!resp.ok) {
        const err = await resp.text();
        let msg = 'HTTP ' + resp.status;
        try { msg = JSON.parse(err).error.message || msg; } catch (e) {}
        if (resp.status === 401) msg = 'API Key 无效，请检查后重填';
        if (resp.status === 402) msg = '账户余额不足，请先充值';
        if (resp.status === 429) msg = '请求过于频繁，请稍后再试';
        throw new Error(msg);
      }

      const reader = resp.body.getReader();
      const dec = new TextDecoder();
      let buf = '', lastPaint = 0;
      AI_STATE.text = '';

      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buf += dec.decode(chunk.value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop();
        for (let i = 0; i < lines.length; i++) {
          const t = lines[i].trim();
          if (!t.startsWith('data:')) continue;
          const payload = t.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const j = JSON.parse(payload);
            const d = j.choices && j.choices[0] && j.choices[0].delta;
            if (d && d.content) AI_STATE.text += d.content;
          } catch (e) {}
        }
        const now = Date.now();
        if (now - lastPaint > 90 && AI_STATE.qid === q.id) {
          lastPaint = now;
          paint();
        }
      }

      cacheSet(q.id, AI_STATE.text);
    } catch (err) {
      if (err && err.name === 'AbortError') {
        cacheSet(q.id, AI_STATE.text);
      } else {
        AI_STATE.error = (err && err.message) || '网络异常';
      }
    } finally {
      AI_STATE.busy = false;
      if (AI_STATE.qid === q.id) paint();
    }
  }

  function toggle(q) {
    if (!q) q = App.Pool.state.cur;
    if (!q) return;
    if (AI_STATE.open && AI_STATE.qid === q.id) {
      AI_STATE.open = false;
      paint();
      return;
    }
    AI_STATE.qid = q.id;
    AI_STATE.open = true;
    AI_STATE.error = '';

    const cached = cacheGet(q.id);
    if (cached) {
      AI_STATE.text = cached;
      paint();
      return;
    }
    AI_STATE.text = '';
    if (isFileBlocked() || !getKey()) { askKey(q); return; }
    request(q, false);
  }

  function restore(q) {
    if (!q) return;
    if (AI_STATE.qid !== q.id) {
      if (AI_STATE.busy) stop();
      AI_STATE.open = false;
      AI_STATE.error = '';
    }
    paint();
  }

  App.AI = {
    toggle: toggle,
    restore: restore,
    stop: stop,
    getKey: getKey,
    setKey: setKey,
  };
})(window.TTSX = window.TTSX || {});
