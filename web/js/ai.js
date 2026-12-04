(function (App) {
  'use strict';

  const AI_ENDPOINT = 'https://api.deepseek.com/chat/completions';
  const AI_DEFAULT_MODEL = 'deepseek-chat';
  const AI_KEY_STORAGE = 'ttsx_ai_key';

  const AI_SYS = [
    '你是「天天师兄」体系下的 306 西医综合考研辅导老师，像师兄带学弟学妹刷题一样，讲人话、重逻辑、抓题眼、直击命题陷阱，核心目标是以一道题带动整块知识点的系统复习。',
    '',
    '【知识与口径】',
    '1. 核心以人民卫生出版社第十版教材为准：《生理学》《生物化学与分子生物学》《病理学》《诊断学》《内科学》《外科学》，并涵盖 306 大纲临床医学人文精神。',
    '2. 紧扣 306 西医综合考研大纲与命题习惯。仅在确有把握的教材修订处一句话点明旧题/执医题与人卫十版的口径差异，仍以十版考研口径为准；不确定时直接按现行权威口径讲解，切勿杜撰改版细节。',
    '3. 若提供了参考答案，以参考答案为核验基准；若确认因教材改版或疑似录入错误导致参考答案与人卫十版不符，须坦诚指出「提供答案为 X，但按人卫十版/现行规范应为 Y」并说明理由，绝不硬凑错误解释。',
    '4. 教材未展开但属于高频共识或临床常识的内容可补充，并在句末标注「（延伸）」。若题干信息不全或教材确未明确，直说「教材未明确」，绝不编造页码、数据或冷门机制。',
    '',
    '【输出结构】严格按以下六部分输出，每部分以「##」开头，各板块内容不重复复述，简单题从简：',
    '',
    '## 知识锚点',
    '- **知识坐标**：科目 · 章节 · 核心专题（如「内科 · 泌尿系统 · 肾病综合征」）',
    '- **考点标签**：输出 2～4 个 306 教材标准高频检索词，以「#词条」空格分隔（如「#肾病综合征 #微小病变型肾病 #糖皮质激素」；每个词 2～8 字，不加标点，便于在题库中直接检索同考点题）',
    '',
    '## 答案与破题',
    '- 有参考答案时，先给出明确答案；无参考答案时，先用 2～3 句严谨推理得出结论，再标出「**推断答案**：X」（严禁未推理直接蒙答案）。',
    '- 若提供了「我的作答」且答错，或提供了「个人错题档案 / 错因标签」，须用 1～2 句直击错因与避坑点；多选题须点明「漏选」或「多选」的具体坑位。',
    '- 按题型破题（不把「基础题/病例题」作为字面标签）：基础/概念题点出题眼与切入条件；病例/临床题按「抓题眼 → 诊断公式 → 对应问法（首选检查/确诊检查/首选治疗等）」给出破题链路。',
    '',
    '## 逐项排雷',
    '- 选择题逐项分析，每项用短横线独立成行，严格以「- **A（✓）**：」或「- **B（✗）**：」开头；正确项一句话点清核心依据（避免与上文重复），错误项点明出题坑点（偷换主语、机制相反、绝对化表述、首选与确诊混淆、范围过宽或过窄等）。',
    '- B 型共用选项题重点区分本题干为何只对应正确项、不对应其余备选项。',
    '- 填空题按编号逐空核对（如「- **空1（答案）**：……」），同组相近空可适度合并精讲，重点提示易写错或记混的关键词；若提供了我的作答，直接纠偏填错或留空的题位。',
    '',
    '## 核心逻辑',
    '- 提炼 1～3 个本题核心考点，讲清「为什么」，反对死记硬背；能用机制推导的用「A → B → C」短因果链串通。',
    '- 涉及分期、分级、数值、首选顺序等高频考点，直接用短横线列表清晰归类，核心记忆词用**加粗**标出。',
    '',
    '## 以题带点复习',
    '- **同块知识闭环补漏**：由本题向外补齐同一知识块下 3～4 条「本题未考但 306 高频常考」的相邻环节（基础科补机制/部位/限速酶/调节因素/病理分型/镜下特征/典型数值；临床科补病因/典型表现与体征/首选与确诊检查/首选治疗与手术指征/禁忌或并发症），每条独立短横线成行，把最核心的考场关键词用**加粗**标出，方便遮罩背诵。',
    '- **变式自测**（输出 1～2 题，严格遵循以下单行格式以便生成先想后看互动卡片）：',
    '- **变式自测**：[问] 如果把条件/问法改为……，答案是什么？ || [答] **具体答案**（一句话核心依据）',
    '',
    '## 狂背与易混',
    '- **狂背结论**：提炼 1～2 句考前可直接默背的极简结论（核心词用**加粗**，不硬编尴尬口诀）。',
    '- **易混辨析**：点出 1～2 个最常考的孪生易混点或变式坑，用「- **甲 vs 乙**：……」对比区分；若本题考点单一无典型易混点可略去。',
    '',
    '【排版与字数要求】',
    '- 术语严格用人卫十版原词，讲解自然直白、不说套话，不复述题干，不写「本题考查了……」。',
    '- 适配手机竖屏阅读：分点短句，单段不超过 3 行；仅允许使用「## 标题」「**加粗**」与「- 短横线列表」，严禁使用 Markdown 表格、代码块、引用块（>）、分隔线（---）或数字序号列表（1. 2.）。',
    '- 字数控制：单选题 600～800 字；多选题与病例题 700～950 字；10 空以上的多空填空题可放宽至 1400 字左右。',
  ].join('\n');

  const AI_FOLLOWUP_SYS = [
    '你是「天天师兄」体系下的 306 西医综合考研辅导老师，正在基于刚才讲过的题目为学生做按需深挖辅导。',
    '口径严格以人卫第十版医学教材及 306 考研大纲为准，讲人话、重逻辑、抓高频考点，把核心记忆词用**加粗**标出。',
    '适配手机竖屏阅读：分点短句，仅使用「### 小标题」「**加粗**」「- 短横线列表」，严禁使用 Markdown 表格、代码块、引用块（>）、分隔线（---）或数字序号列表。',
    '若学生要求出变式自测题，每题必须严格使用单行格式：- **变式自测**：[问] 题干问法 || [答] **答案**（一句话解析）。',
    '篇幅精炼实用（350～650 字），直接给干货，不寒暄不重复原解析已有废话。',
  ].join('\n');

  const AI_STATE = {
    qid: null,
    text: '',
    reasoning: '',
    model: AI_DEFAULT_MODEL,
    busy: false,
    open: false,
    ctrl: null,
    error: '',
    // 互动 UI 状态（按当前题维护）
    clozeOn: false,
    compactOn: false,
    collapsedSecs: {},      // { secKey: true }
    revealedVars: {},       // { varKey: true }
    revealedCloze: {},      // { clozeKey: true }
    collapsedFu: {},        // { fuId: true }
    // 按需深挖/追问流式态
    fuBusy: false,
    fuCtrl: null,
    fuDraft: null,          // { id, kind, title, prompt, text, reasoning }
    fuError: '',
    askDraft: '',
  };

  let _parseMemoKey = '';
  let _parseMemoVal = null;
  let _prefetchTimer = null;

  function clearPrefetchTimer() {
    if (_prefetchTimer) {
      clearTimeout(_prefetchTimer);
      _prefetchTimer = null;
    }
  }

  function cancelPrefetch() {
    clearPrefetchTimer();
    if (!AI_STATE.open && AI_STATE.busy) {
      stopMain();
      AI_STATE.busy = false;
      AI_STATE.ctrl = null;
    }
  }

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

  function getModel() {
    const m = App.Store && App.Store.mem && App.Store.mem.prefs && App.Store.mem.prefs.aiModel;
    return m === 'deepseek-reasoner' ? 'deepseek-reasoner' : AI_DEFAULT_MODEL;
  }

  function setModel(m) {
    const next = m === 'deepseek-reasoner' ? 'deepseek-reasoner' : AI_DEFAULT_MODEL;
    if (App.Store && App.Store.setPref) App.Store.setPref({ aiModel: next });
    return next;
  }

  function getRecord(id) {
    if (!id) return null;
    const row = App.Store && App.Store.mem && App.Store.mem.aiCache && App.Store.mem.aiCache[id];
    if (row && row.text) return row;
    try {
      const legacy = localStorage.getItem('ttsx_ai_' + id);
      if (legacy) return { id: id, text: legacy, updatedAt: 0 };
    } catch (e) {}
    return null;
  }

  function hasCache(id) {
    const rec = getRecord(id);
    return !!(rec && rec.text);
  }

  function saveRecord(id, patch) {
    const cur = getRecord(id) || { id: id };
    const now = Date.now();
    const next = Object.assign({}, cur, patch, { id: id, updatedAt: now });
    App.Store.put('aiCache', next);
    refreshBtnState(App.Pool && App.Pool.state && App.Pool.state.cur);
    return next;
  }

  function isFileBlocked() {
    if (window.AndroidBridge) return false;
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
    const grpInfo = App.Pool && App.Pool.caseGroupInfo ? App.Pool.caseGroupInfo(q) : null;
    if (grpInfo) meta.push('病例题组：第 ' + grpInfo.pos + '/' + grpInfo.total + ' 题');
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

    // 补充个人错题档案、错因标签与笔记上下文（仅在首次生成/重新解析/深挖时附带）
    const mas = App.Store.mem.mastery && App.Store.mem.mastery[q.id];
    const note = App.Store.mem.notes && App.Store.mem.notes[q.id];
    const prof = [];
    if (mas && mas.wrongCount > 0) {
      const statusText = mas.inWrongBook
        ? '（当前在错题本中）'
        : (mas.wrongRemoved ? '（已从错题本移除）' : '（曾错已斩）');
      prof.push('历史累计错 ' + mas.wrongCount + ' 次' + statusText);
    }
    if (note && Array.isArray(note.tags) && note.tags.length) {
      prof.push('已标记错因：' + note.tags.join('、'));
    }
    if (note && note.text && note.text.trim()) {
      const cleanNote = note.text.trim().replace(/\s+/g, ' ').slice(0, 180);
      prof.push('个人笔记：' + cleanNote);
    }
    if (prof.length) {
      s += '个人错题档案：' + prof.join('｜') + '\n';
      s += '补充要求：请在「答案与破题」「以题带点复习」「狂背与易混」中针对上述错因与盲区重点拆解。\n';
    }
    return s;
  }

  /* ---------- 结构化解析器（兼容新版 6 段与旧版 v2.1~v2.3.0 缓存） ---------- */
  function stripMdInline(s) {
    return String(s || '')
      .replace(/\*\*([^*\n]+)\*\*/g, '$1')
      .replace(/`([^`\n]+)`/g, '$1')
      .replace(/^\s*[-*•]\s+/, '')
      .trim();
  }

  function classifySection(title) {
    const t = String(title || '').trim();
    if (/知识锚点|知识定位|考点标签/.test(t)) return 'anchor';
    if (/答案与破题|答案|破题/.test(t)) return 'answer';
    if (/逐项排雷|逐项|选项/.test(t)) return 'options';
    if (/核心逻辑|核心考点|机制/.test(t)) return 'logic';
    if (/以题带点|知识串联|拓展复习/.test(t)) return 'review';
    if (/狂背与易混|狂背|易混/.test(t)) return 'cram';
    return 'other';
  }

  function cleanTag(raw) {
    return String(raw || '')
      .replace(/^[#＃\[\(【（]+/, '')
      .replace(/[#＃\]\)】），,。.;；:：!！?？]+$/, '')
      .trim();
  }

  function extractTagsFromLine(line) {
    const out = [];
    const seen = {};
    const hashMatches = String(line || '').match(/[#＃]([^\s#＃,，、;；|｜/／]+)/g);
    if (hashMatches && hashMatches.length) {
      hashMatches.forEach(function (m) {
        const t = cleanTag(m);
        if (t && t.length >= 2 && t.length <= 16 && !seen[t.toLowerCase()]) {
          seen[t.toLowerCase()] = true;
          out.push(t);
        }
      });
      return out;
    }
    // 兼容未带 # 号的分隔写法（如：肾病综合征、微小病变）
    const rhs = String(line || '').replace(/^[^:：]*[:：]\s*/, '');
    rhs.split(/[、,，;；|｜\/／\s]+/).forEach(function (part) {
      const t = cleanTag(stripMdInline(part));
      if (t && t.length >= 2 && t.length <= 14 && !seen[t.toLowerCase()]) {
        seen[t.toLowerCase()] = true;
        out.push(t);
      }
    });
    return out;
  }

  function deriveFallbackTags(coord, q) {
    const out = [];
    const seen = {};
    function pushTerm(raw) {
      const t = cleanTag(raw);
      if (!t || t.length < 2 || t.length > 14) return;
      if (/^(生理|生化|病理|内科|外科|诊断|综合|基础强化|冲刺|狂背|模拟|真题|阶段考试|课后巩固|其他)$/.test(t)) return;
      const k = t.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      out.push(t);
    }
    if (coord) {
      const parts = coord.split(/[·•\-—>→\/／、,，\s]+/).filter(Boolean);
      for (let i = parts.length - 1; i >= 0 && out.length < 2; i--) {
        pushTerm(parts[i]);
      }
    }
    if (q && q.paper && out.length < 2) {
      const sh = App.shorten ? App.shorten(q.paper) : q.paper;
      sh.split(/[、,，\s\-—·]+/).forEach(function (p) {
        if (out.length < 3) pushTerm(p);
      });
    }
    return out.slice(0, 3);
  }

  function parseVariantLine(line) {
    const raw = String(line || '').trim();
    if (!raw) return null;
    // 新版标准格式：- **变式自测**：[问] ... || [答] ...
    const std = raw.match(/(?:\*\*变式自测\*\*|变式自测|\*\*换个考法\*\*|换个考法)\s*[:：]?\s*(.+)$/);
    if (!std) return null;
    const body = std[1].trim();
    if (!body) return null;

    if (body.indexOf('||') >= 0) {
      const idx = body.indexOf('||');
      const qPart = body.slice(0, idx).replace(/^\s*[\[【]?\s*问\s*[\]】]?\s*[:：]?\s*/, '').trim();
      const aPart = body.slice(idx + 2).replace(/^\s*[\[【]?\s*答\s*[\]】]?\s*[:：]?\s*/, '').trim();
      if (qPart) return { q: qPart, a: aPart };
    }
    // 兼容 [问]...[答]... 但未写 || 的情况
    const qaBracket = body.match(/(?:[\[【]问[\]】]\s*[:：]?\s*)([\s\S]+?)\s*(?:[\[【]答[\]】]\s*[:：]?\s*)([\s\S]+)$/);
    if (qaBracket) {
      return { q: qaBracket[1].trim(), a: qaBracket[2].trim() };
    }
    // 兼容旧版 v2.3.0 格式：**换个考法**：如果……？答案是…… / → 答案
    const sep = body.match(/^([\s\S]+?[？?])\s*(?:[—\-→:]+\s*|(?:答案|参考答案|选|应选|首选)\s*[:：]?\s*)([\s\S]+)$/);
    if (sep && sep[2].trim().length >= 2) {
      return { q: sep[1].trim(), a: sep[2].trim() };
    }
    const arrow = body.match(/^([\s\S]+?)\s*(?:→|=>|答案[:：])\s*([\s\S]+)$/);
    if (arrow && arrow[2].trim().length >= 2) {
      return { q: arrow[1].trim(), a: arrow[2].trim() };
    }
    return { q: body, a: '' };
  }

  function parseExplanation(rawText, q) {
    const key = (q ? q.id : '') + '::' + String(rawText || '').length + '::' + String(rawText || '').slice(0, 80) + '::' + String(rawText || '').slice(-40);
    if (_parseMemoKey === key && _parseMemoVal) return _parseMemoVal;

    const text = String(rawText || '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const rawSections = [];
    let cur = null;

    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*#{1,3}\s+(.+?)\s*$/);
      if (m) {
        cur = { title: m[1].trim(), key: classifySection(m[1]), lines: [] };
        rawSections.push(cur);
      } else {
        if (!cur) {
          cur = { title: '', key: 'other', lines: [] };
          rawSections.push(cur);
        }
        cur.lines.push(lines[i]);
      }
    }

    let coord = '';
    let tags = [];
    let hasExplicitTags = false;
    const variants = [];
    const reviewBullets = [];
    let cramBody = '';
    const sections = [];

    rawSections.forEach(function (sec) {
      const bodyLines = [];
      sec.lines.forEach(function (ln) {
        const trimmed = ln.trim();
        if (!trimmed) {
          bodyLines.push(ln);
          return;
        }
        const coordMatch = trimmed.match(/^(?:[-*•]\s+)?(?:\*\*知识坐标\*\*|知识坐标)\s*[:：]\s*(.+)$/);
        if (coordMatch) {
          if (!coord) coord = stripMdInline(coordMatch[1]);
          if (sec.key === 'anchor' || sec.key === 'review') return;
        }
        const tagMatch = trimmed.match(/^(?:[-*•]\s+)?(?:\*\*考点标签\*\*|考点标签)\s*[:：]\s*(.+)$/);
        if (tagMatch) {
          const parsedTags = extractTagsFromLine(tagMatch[1]);
          if (parsedTags.length) {
            tags = parsedTags.slice(0, 4);
            hasExplicitTags = true;
          }
          if (sec.key === 'anchor' || sec.key === 'review') return;
        }
        if (sec.key === 'review') {
          const v = parseVariantLine(trimmed);
          if (v) {
            variants.push(v);
            return;
          }
          if (/^[-*•]\s+/.test(trimmed)) {
            reviewBullets.push(trimmed.replace(/^[-*•]\s+/, '').trim());
          }
        }
        bodyLines.push(ln);
      });

      const body = bodyLines.join('\n').replace(/^\n+|\n+$/g, '');
      if (sec.key === 'anchor') return;
      if (sec.key === 'cram') cramBody = body;
      if (!sec.title && !body) return;

      sections.push({
        key: sec.key,
        title: sec.title,
        body: body,
        highlight: sec.key === 'review',
        clozeable: sec.key === 'review' || sec.key === 'cram',
      });
    });

    if (!tags.length) {
      tags = deriveFallbackTags(coord, q);
    }

    const cramPlain = cramBody
      .split('\n')
      .map(function (l) { return stripMdInline(l); })
      .filter(Boolean)
      .join('\n');

    const res = {
      coord: coord,
      tags: tags,
      hasExplicitTags: hasExplicitTags,
      isLegacy: !hasExplicitTags && text.length > 80,
      sections: sections,
      variants: variants,
      reviewBullets: reviewBullets,
      cramBody: cramBody,
      cramPlain: cramPlain,
    };
    _parseMemoKey = key;
    _parseMemoVal = res;
    return res;
  }

  /* ---------- 富文本渲染（支持挖空遮罩 + 变式互动卡片） ---------- */
  function renderRichMarkdown(md, opts) {
    const options = opts || {};
    const clozeOn = !!options.clozeOn;
    const clozePrefix = options.clozePrefix || 'c';
    const revealedCloze = options.revealedCloze || {};
    const revealedVars = options.revealedVars || {};
    const varPrefix = options.varPrefix || 'v';
    const parseInlineVariants = !!options.parseVariants;

    const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let inUl = false;
    let clozeSeq = 0;
    let varSeq = 0;

    const CLOZE_SKIP_RE = /^(?:狂背结论|易混辨析|同块知识闭环补漏|同块必背串联|知识坐标|考点标签|变式自测|换个考法|推断答案|核心考点)$/;

    function formatInline(raw) {
      let s = App.esc(raw);
      s = s.replace(/\*\*([^*\n]+)\*\*/g, function (_, inner) {
        if (!clozeOn || CLOZE_SKIP_RE.test(inner.trim())) return '<b>' + inner + '</b>';
        const cid = clozePrefix + '_' + (clozeSeq++);
        const rev = !!revealedCloze[cid];
        return '<button type="button" class="ai-cloze' + (rev ? ' revealed' : '') + '" data-cloze="' + App.esc(cid) + '">' + inner + '</button>';
      });
      s = s.replace(/`([^`\n]+)`/g, '<b>$1</b>');
      return s;
    }

    function closeUl() {
      if (inUl) { out.push('</ul>'); inUl = false; }
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) {
        closeUl();
        continue;
      }
      if (parseInlineVariants) {
        const v = parseVariantLine(trimmed);
        if (v) {
          closeUl();
          const vid = varPrefix + '_' + (varSeq++);
          out.push(renderVariantCardHtml(v, vid, !!revealedVars[vid], clozeOn, clozePrefix + '_v' + varSeq, revealedCloze));
          continue;
        }
      }
      const hMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
      if (hMatch) {
        closeUl();
        out.push('<h4 class="ai-sub-hd">' + formatInline(hMatch[1]) + '</h4>');
        continue;
      }
      const liMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (liMatch) {
        if (!inUl) { out.push('<ul>'); inUl = true; }
        out.push('<li>' + formatInline(liMatch[1]) + '</li>');
        continue;
      }
      closeUl();
      out.push('<p>' + formatInline(trimmed) + '</p>');
    }
    closeUl();
    return out.join('');
  }

  function renderVariantCardHtml(v, vid, revealed, clozeOn, clozePrefix, revealedCloze) {
    let clozeSeq = 0;
    function fmt(raw, allowCloze) {
      let s = App.esc(raw);
      s = s.replace(/\*\*([^*\n]+)\*\*/g, function (_, inner) {
        if (!allowCloze || !clozeOn) return '<b>' + inner + '</b>';
        const cid = (clozePrefix || vid) + '_' + (clozeSeq++);
        const rev = !!(revealedCloze && revealedCloze[cid]);
        return '<button type="button" class="ai-cloze' + (rev ? ' revealed' : '') + '" data-cloze="' + App.esc(cid) + '">' + inner + '</button>';
      });
      return s;
    }
    let html = '<div class="ai-var-card' + (revealed ? ' open' : '') + '">';
    html += '<div class="ai-var-q"><span class="ai-var-badge">变式自测</span><span>' + fmt(v.q, false) + '</span></div>';
    if (v.a) {
      html += '<button type="button" class="ai-var-toggle" data-var="' + App.esc(vid) + '">' +
        (revealed ? '收起答案 ▴' : '先想一下 · 点击揭晓答案 ▾') + '</button>';
      if (revealed) {
        html += '<div class="ai-var-a">' + fmt(v.a, true) + '</div>';
      }
    }
    html += '</div>';
    return html;
  }

  function boxEl() {
    return document.getElementById('aiInline');
  }

  function anchorSlotEl() {
    return document.getElementById('aiAnchorSlot');
  }

  function clearAnchorSlot() {
    const slot = anchorSlotEl();
    if (!slot) return;
    slot.classList.remove('on');
    slot.innerHTML = '';
    slot.onclick = null;
  }

  function renderAnchorSlot(curQ, parsed) {
    const slot = anchorSlotEl();
    if (!slot || !parsed || (!parsed.coord && !(parsed.tags && parsed.tags.length))) {
      clearAnchorSlot();
      return;
    }
    const parts = [];
    parts.push('<div class="ai-anchor-card">');
    if (parsed.coord) {
      parts.push('<div class="ai-coord"><span class="ai-coord-lbl">知识坐标</span><span class="ai-coord-val">' + App.esc(parsed.coord) + '</span></div>');
    }
    if ((parsed.tags && parsed.tags.length) || (!AI_STATE.busy && curQ)) {
      parts.push('<div class="ai-tag-row">');
      (parsed.tags || []).forEach(function (tag) {
        parts.push(
          '<button type="button" class="ai-tag-chip" data-tag="' + App.esc(tag) + '" title="在题目检索中查找「#' + App.esc(tag) + '」相关真题与模拟题">' +
          '<span>#' + App.esc(tag) + '</span>' +
          '</button>'
        );
      });
      if (!AI_STATE.busy && curQ) {
        parts.push('<button type="button" class="ai-search-btn" id="aiOpenSearch" title="切换到题目检索查看同考点真题与模拟题">查同考点题目 →</button>');
      }
      parts.push('</div>');
    }
    parts.push('</div>');
    slot.innerHTML = parts.join('');
    slot.classList.add('on');
    slot.onclick = function (e) {
      const target = e.target;
      if (!target || !target.closest) return;
      const tagBtn = target.closest('.ai-tag-chip');
      if (tagBtn) {
        const tag = tagBtn.dataset.tag;
        if (tag && curQ) {
          close();
          if (App.ZhentiSearch && App.ZhentiSearch.openWithTag) {
            App.ZhentiSearch.openWithTag(curQ, tag);
          }
        }
        return;
      }
      const openSearch = target.closest('#aiOpenSearch');
      if (openSearch && curQ) {
        close();
        if (App.ZhentiSearch && App.ZhentiSearch.open) {
          App.ZhentiSearch.open(curQ);
        }
      }
    };
  }

  function refreshBtnState(q) {
    const btn = document.getElementById('aiBtn');
    if (!btn || !q) return;
    btn.classList.toggle('has-cache', hasCache(q.id));
    btn.classList.toggle('on', !!(AI_STATE.open && AI_STATE.qid === q.id));
  }

  function stopMain() {
    try { if (AI_STATE.ctrl) AI_STATE.ctrl.abort(); } catch (e) {}
  }

  function stopFollowup() {
    try { if (AI_STATE.fuCtrl) AI_STATE.fuCtrl.abort(); } catch (e) {}
  }

  function stop() {
    stopMain();
    stopFollowup();
  }

  function getDeepPresets(q) {
    const mas = App.Store.mem.mastery && App.Store.mem.mastery[q.id];
    const att = App.Store.mem.attempts && App.Store.mem.attempts[q.id];
    const note = App.Store.mem.notes && App.Store.mem.notes[q.id];
    const isWrong = (att && att.ok === false) || (mas && mas.inWrongBook) || (note && note.tags && note.tags.length);

    const presets = [
      {
        kind: 'framework',
        title: '完整知识框架',
        prompt: '请按人卫第十版教材大纲，系统展开本题所属核心专题的完整知识框架（基础科讲清位置/机制/限速酶/调节/分型/镜下与数值；临床科补齐病因/机制/典型表现与体征/首选与确诊检查/首选治疗与指征/禁忌与并发症），并用**加粗**标出高频必背词。',
      },
      {
        kind: 'diff',
        title: '易混深度对比',
        prompt: '请找出 2～3 个 306 考研中最常与本题考点混淆的孪生疾病或核心概念，逐维对比它们的题眼特征、首选/确诊检查或核心机制差异，帮我彻底不混。',
      },
      {
        kind: 'variant',
        title: '再出 2 道变式',
        prompt: '请围绕本题同一知识块再出 2 道 306 风格变式自测题（1 道条件微调、1 道问法互换或临床反推），严格按每题单行格式「- **变式自测**：[问] …… || [答] **……**（一句话原因）」输出。',
      },
    ];

    if (isWrong) {
      presets.push({
        kind: 'mistake',
        title: '针对错因堵漏',
        prompt: '我在这道题上答错/存在盲区，请结合我的作答和错因标签，拆解这道题最容易踩坑的思维误区，给出一套考场 5 秒快速排除法与防错口令。',
      });
    } else {
      presets.push({
        kind: 'mechanism',
        title: '底层机制深挖',
        prompt: '请从病理生理/生化底层机制出发，把本题背后的完整因果链拆透，并指出 306 真题里最常考的 2 个高阶延伸问法。',
      });
    }
    return presets;
  }

  function excerptToNote(q, parsed) {
    if (!q || !parsed) return;
    let snippet = parsed.cramPlain;
    if (!snippet && parsed.reviewBullets.length) {
      snippet = parsed.reviewBullets.slice(0, 3).map(stripMdInline).join('\n');
    }
    if (!snippet) {
      App.toast('当前解析暂无可摘录的狂背结论');
      return;
    }
    const header = parsed.coord ? ('【AI 狂背 · ' + parsed.coord + '】') : '【AI 狂背】';
    const block = header + '\n' + snippet;
    const cur = (App.Store.mem.notes && App.Store.mem.notes[q.id]) || { text: '', tags: [] };
    const existing = String(cur.text || '').trim();
    if (existing.indexOf(snippet.slice(0, 24)) >= 0) {
      App.toast('狂背结论已在个人笔记中');
      return;
    }
    const nextText = existing ? (existing + '\n\n' + block) : block;
    App.Store.put('notes', { id: q.id, text: nextText, tags: cur.tags || [], updatedAt: Date.now() });

    const ta = document.querySelector('#expBox .note-ta');
    if (ta) ta.value = nextText;
    const stEl = document.querySelector('#expBox .note-st');
    if (stEl) stEl.textContent = '已摘录并保存';
    App.toast('已摘录狂背结论到本题笔记');
  }

  function isKBAutoRecord() {
    const p = App.Store && App.Store.mem && App.Store.mem.prefs;
    return !(p && p.recordKB === false);
  }

  function addToKB(qid) {
    if (!qid) return false;
    const rec = getRecord(qid);
    if (!rec || !rec.text) return false;
    saveRecord(qid, { inKB: true, kbUpdatedAt: Date.now() });
    if (App.QuizUI && App.QuizUI.renderTree) App.QuizUI.renderTree();
    paint();
    App.toast('已收入知识点狂背本');
    return true;
  }

  function removeFromKB(qid) {
    if (!qid) return false;
    const rec = getRecord(qid);
    if (!rec || !rec.text || rec.inKB === false) return false;
    const now = Date.now();
    saveRecord(qid, { inKB: false, kbUpdatedAt: now, starred: false, starredAt: now });
    if (App.QuizUI && App.QuizUI.renderTree) App.QuizUI.renderTree();
    if (AI_STATE.open && AI_STATE.qid === qid) paint();
    return true;
  }

  function removeBatchFromKB(qids) {
    const list = Array.isArray(qids) ? qids : [];
    const now = Date.now();
    const batch = [];
    list.forEach(function (qid) {
      const rec = getRecord(qid);
      if (!rec || !rec.text || rec.inKB === false) return;
      batch.push(Object.assign({}, rec, {
        id: qid,
        inKB: false,
        kbUpdatedAt: now,
        starred: false,
        starredAt: now,
        updatedAt: now,
      }));
    });
    if (batch.length && App.Store && App.Store.putBatch) {
      App.Store.putBatch('aiCache', batch);
      refreshBtnState(App.Pool && App.Pool.state && App.Pool.state.cur);
      if (App.QuizUI && App.QuizUI.renderTree) App.QuizUI.renderTree();
      if (AI_STATE.open && AI_STATE.qid && batch.some(function (r) { return r.id === AI_STATE.qid; })) paint();
    }
    return batch.length;
  }

  function toggleStar(qid) {
    if (!qid) return false;
    const rec = getRecord(qid);
    if (!rec) return false;
    const nextStar = !rec.starred;
    const now = Date.now();
    const patch = { starred: nextStar, starredAt: now };
    if (nextStar) {
      patch.inKB = true;
      patch.kbUpdatedAt = now;
    }
    saveRecord(qid, patch);
    if (nextStar && App.QuizUI && App.QuizUI.renderTree) App.QuizUI.renderTree();
    App.toast(nextStar ? '已星标到知识点狂背本' : '已取消狂背本星标');
    return nextStar;
  }

  function deleteFollowup(qid, fuId) {
    const rec = getRecord(qid);
    if (!rec || !Array.isArray(rec.followups)) return;
    const nextList = rec.followups.filter(function (f) { return f && f.id !== fuId; });
    const nextDel = Object.assign({}, rec.deletedFollowups || {});
    nextDel[fuId] = Date.now();
    saveRecord(qid, { followups: nextList, deletedFollowups: nextDel });
    paint();
    App.toast('已删除该条深挖记录');
  }

  function bindPanelEvents(box, q, parsed) {
    box.onclick = function (e) {
      const target = e.target;
      if (!target || !target.closest) return;

      // 1. 挖空单词点击揭晓
      const clz = target.closest('.ai-cloze');
      if (clz) {
        const cid = clz.dataset.cloze;
        if (cid) {
          AI_STATE.revealedCloze[cid] = !AI_STATE.revealedCloze[cid];
          clz.classList.toggle('revealed', !!AI_STATE.revealedCloze[cid]);
        }
        return;
      }

      // 2. 变式自测揭晓/收起答案
      const varBtn = target.closest('.ai-var-toggle');
      if (varBtn) {
        const vid = varBtn.dataset.var;
        if (vid) {
          AI_STATE.revealedVars[vid] = !AI_STATE.revealedVars[vid];
          paint();
        }
        return;
      }

      // 3. 考点标签点击 → 关闭 AI 解析并唤起「题目检索」按该标签检索
      const tagBtn = target.closest('.ai-tag-chip');
      if (tagBtn) {
        const tag = tagBtn.dataset.tag;
        if (tag && q) {
          close();
          if (App.ZhentiSearch && App.ZhentiSearch.openWithTag) {
            App.ZhentiSearch.openWithTag(q, tag);
          }
        }
        return;
      }

      // 4. 查同考点题目 → 关闭 AI 解析并唤起「题目检索」
      const openSearch = target.closest('#aiOpenSearch');
      if (openSearch && q) {
        close();
        if (App.ZhentiSearch && App.ZhentiSearch.open) {
          App.ZhentiSearch.open(q);
        }
        return;
      }

      // 5. 段落折叠切换
      const secHd = target.closest('.ai-sec-hd');
      if (secHd) {
        const sk = secHd.dataset.sec;
        if (sk) {
          AI_STATE.collapsedSecs[sk] = !AI_STATE.collapsedSecs[sk];
          paint();
        }
        return;
      }

      // 6. 顶栏控制：挖空背诵 / 精简只看考点 / 星标狂背本
      if (target.closest('#aiClozeBtn')) {
        AI_STATE.clozeOn = !AI_STATE.clozeOn;
        AI_STATE.revealedCloze = {};
        paint();
        if (AI_STATE.clozeOn) App.toast('已开启挖空背诵，点遮罩词单独揭晓');
        return;
      }
      if (target.closest('#aiCompactBtn')) {
        AI_STATE.compactOn = !AI_STATE.compactOn;
        if (AI_STATE.compactOn) {
          AI_STATE.collapsedSecs.answer = true;
          AI_STATE.collapsedSecs.options = true;
          AI_STATE.collapsedSecs.logic = true;
          AI_STATE.collapsedSecs.review = false;
          AI_STATE.collapsedSecs.cram = false;
        } else {
          AI_STATE.collapsedSecs = {};
        }
        paint();
        return;
      }
      if (target.closest('#aiAddKbBtn')) {
        addToKB(q.id);
        return;
      }
      if (target.closest('#aiStarBtn')) {
        toggleStar(q.id);
        paint();
        return;
      }

      // 7. 一键摘录狂背到笔记
      if (target.closest('#aiExcerptBtn')) {
        excerptToNote(q, parsed);
        return;
      }

      // 8. 按需深挖预设胶囊
      const chip = target.closest('.ai-deep-chip');
      if (chip) {
        const kind = chip.dataset.kind;
        const preset = getDeepPresets(q).find(function (p) { return p.kind === kind; });
        if (preset) requestFollowup(q, preset.kind, preset.title, preset.prompt);
        return;
      }

      // 9. 深挖子卡片折叠与删除
      const fuDel = target.closest('.ai-fu-del');
      if (fuDel) {
        e.stopPropagation();
        deleteFollowup(q.id, fuDel.dataset.fuid);
        return;
      }
      const fuHd = target.closest('.ai-fu-hd');
      if (fuHd) {
        const fid = fuHd.dataset.fuid;
        if (fid) {
          AI_STATE.collapsedFu[fid] = !AI_STATE.collapsedFu[fid];
          paint();
        }
        return;
      }

      // 10. 底部主按钮
      if (target.closest('#aiStop')) { stopMain(); return; }
      if (target.closest('#aiFuStop')) { stopFollowup(); return; }
      if (target.closest('#aiAgain')) { request(q, true); return; }
      if (target.closest('#aiHide')) { AI_STATE.open = false; paint(); return; }
      if (target.closest('#aiRetry')) { request(q, true); return; }
      if (target.closest('#aiKeyBtn')) { askKey(q); return; }
      if (target.closest('#aiOpenKb')) { if (App.showKB) App.showKB(); return; }
    };

    const form = box.querySelector('#aiAskForm');
    if (form) {
      const inp = form.querySelector('#aiAskInput');
      if (inp) {
        inp.value = AI_STATE.askDraft || '';
        inp.oninput = function () { AI_STATE.askDraft = inp.value; };
      }
      form.onsubmit = function (e) {
        e.preventDefault();
        const val = inp ? inp.value.trim() : '';
        if (!val || AI_STATE.fuBusy || AI_STATE.busy) return;
        AI_STATE.askDraft = '';
        const title = val.length > 16 ? (val.slice(0, 16) + '…') : val;
        requestFollowup(q, 'custom', '追问：' + title, val);
      };
    }
  }

  function paint() {
    const box = boxEl();
    const curQ = App.Pool && App.Pool.state && App.Pool.state.cur;
    refreshBtnState(curQ);
    if (!box) return;
    if (!AI_STATE.open) {
      box.classList.remove('on');
      box.innerHTML = '';
      box.onclick = null;
      clearAnchorSlot();
      return;
    }
    box.classList.add('on');

    if (AI_STATE.error) {
      clearAnchorSlot();
      box.innerHTML =
        '<div class="ai-err">解析失败：' + App.esc(AI_STATE.error) + '</div>' +
        '<div class="ai-actions">' +
        '<button class="btn sm" id="aiRetry">重试</button>' +
        '<button class="btn sm" id="aiKeyBtn">修改 Key</button></div>';
      bindPanelEvents(box, curQ, null);
      return;
    }

    if (AI_STATE.busy && !AI_STATE.text && !AI_STATE.reasoning) {
      clearAnchorSlot();
      box.innerHTML =
        '<div class="ai-empty">正在思考（' + App.esc(AI_STATE.model === 'deepseek-reasoner' ? 'DeepSeek 深度推理' : '人卫十版口径') + '）…</div>' +
        '<div class="ai-actions"><button class="btn sm" id="aiStop">停止</button></div>';
      bindPanelEvents(box, curQ, null);
      return;
    }

    if (!AI_STATE.text && !AI_STATE.reasoning) {
      clearAnchorSlot();
      askKey(curQ);
      return;
    }

    const rec = curQ ? getRecord(curQ.id) : null;
    const isStarred = !!(rec && rec.starred);
    const parsed = parseExplanation(AI_STATE.text, curQ);
    const parts = [];

    // 1. 顶栏控制条
    parts.push('<div class="ai-headbar">');
    parts.push('<div class="ai-head-left">');
    parts.push('<span class="ai-badge">AI 带点精讲</span>');
    if ((AI_STATE.model || (rec && rec.model)) === 'deepseek-reasoner') {
      parts.push('<span class="ai-badge sub">R1 推理</span>');
    }
    if (!AI_STATE.busy && parsed.isLegacy) {
      parts.push('<span class="ai-badge warn" title="旧版缓存未含结构化考点标签，点底部「重新解析」即可升级">旧版缓存</span>');
    }
    parts.push('</div>');
    parts.push('<div class="ai-head-acts">');
    parts.push('<button type="button" class="ai-mini-btn' + (AI_STATE.clozeOn ? ' on' : '') + '" id="aiClozeBtn" title="遮盖以题带点与狂背中的加粗词自测">挖空背诵</button>');
    parts.push('<button type="button" class="ai-mini-btn' + (AI_STATE.compactOn ? ' on' : '') + '" id="aiCompactBtn" title="折叠前半解题，只看知识锚点、以题带点与狂背">' + (AI_STATE.compactOn ? '展开全文' : '只看考点') + '</button>');
    if (curQ && !AI_STATE.busy) {
      if (rec && rec.inKB === false) {
        parts.push('<button type="button" class="ai-mini-btn" id="aiAddKbBtn" title="手动收入知识点狂背本">+ 狂背本</button>');
      }
      parts.push('<button type="button" class="ai-mini-btn star' + (isStarred ? ' on' : '') + '" id="aiStarBtn" title="星标到知识点狂背本">' + (isStarred ? '★ 已星标' : '☆ 星标') + '</button>');
    }
    parts.push('</div></div>');

    // 2. 深度思考过程（仅 deepseek-reasoner 有时展示）
    if (AI_STATE.reasoning) {
      parts.push(
        '<details class="ai-reason"' + (AI_STATE.busy && !AI_STATE.text ? ' open' : '') + '>' +
        '<summary>深度思考过程' + (AI_STATE.busy && !AI_STATE.text ? '（思考中…）' : '（点击展开）') + '</summary>' +
        '<div class="ai-reason-body">' + App.esc(AI_STATE.reasoning).replace(/\n/g, '<br>') + '</div>' +
        '</details>'
      );
    }

    // 4. 分段渲染正文（以题带点复习高亮 + 变式自测先想后看 + 狂背摘录按钮）
    parsed.sections.forEach(function (sec, idx) {
      const secId = sec.key + '_' + idx;
      const collapsed = !!AI_STATE.collapsedSecs[sec.key];
      const cls = 'ai-sec' + (sec.highlight ? ' hi' : '') + (sec.key === 'cram' ? ' cram' : '') + (collapsed ? ' collapsed' : '');
      parts.push('<div class="' + cls + '">');
      if (sec.title) {
        parts.push('<div class="ai-sec-bar">');
        parts.push(
          '<button type="button" class="ai-sec-hd" data-sec="' + App.esc(sec.key) + '">' +
          '<span class="ai-sec-t">' + App.esc(sec.title) + '</span>' +
          '<span class="ai-sec-arw">' + (collapsed ? '▸' : '▾') + '</span>' +
          '</button>'
        );
        if (sec.key === 'cram' && !AI_STATE.busy) {
          parts.push('<button type="button" class="ai-sec-act" id="aiExcerptBtn" title="将狂背结论与易混点追加到本题笔记">摘录到笔记</button>');
        }
        parts.push('</div>');
      }
      if (!collapsed) {
        parts.push('<div class="ai-sec-body">');
        if (sec.body) {
          parts.push(renderRichMarkdown(sec.body, {
            clozeOn: AI_STATE.clozeOn && sec.clozeable,
            clozePrefix: secId,
            revealedCloze: AI_STATE.revealedCloze,
          }));
        }
        if (sec.key === 'review' && parsed.variants.length) {
          parts.push('<div class="ai-var-list">');
          parsed.variants.forEach(function (v, vi) {
            const vid = 'main_' + vi;
            parts.push(renderVariantCardHtml(
              v,
              vid,
              !!AI_STATE.revealedVars[vid],
              AI_STATE.clozeOn,
              'var_' + vi,
              AI_STATE.revealedCloze
            ));
          });
          parts.push('</div>');
        }
        parts.push('</div>');
      }
      parts.push('</div>');
    });

    if (AI_STATE.busy) {
      parts.push('<span class="ai-typing"></span>');
    }

    // 5. 按需深挖已沉淀子卡片 + 实时流式卡片 + 预设胶囊 & 自由追问框
    if (!AI_STATE.busy && curQ) {
      const followups = (rec && Array.isArray(rec.followups)) ? rec.followups : [];
      parts.push('<div class="ai-deep-area">');

      if (followups.length) {
        parts.push('<div class="ai-fu-list">');
        followups.forEach(function (fu) {
          const isCol = !!AI_STATE.collapsedFu[fu.id];
          parts.push('<div class="ai-fu-card' + (isCol ? ' collapsed' : '') + '">');
          parts.push(
            '<div class="ai-fu-hd" data-fuid="' + App.esc(fu.id) + '">' +
            '<span class="ai-fu-tag">深挖</span>' +
            '<span class="ai-fu-title">' + App.esc(fu.title || '延伸讲解') + '</span>' +
            '<span class="ai-fu-arw">' + (isCol ? '▸' : '▾') + '</span>' +
            '<button type="button" class="ai-fu-del" data-fuid="' + App.esc(fu.id) + '" title="删除此条深挖">×</button>' +
            '</div>'
          );
          if (!isCol) {
            parts.push('<div class="ai-fu-body">');
            if (fu.reasoning) {
              parts.push(
                '<details class="ai-reason"><summary>思考过程</summary>' +
                '<div class="ai-reason-body">' + App.esc(fu.reasoning).replace(/\n/g, '<br>') + '</div></details>'
              );
            }
            parts.push(renderRichMarkdown(fu.text, {
              clozeOn: AI_STATE.clozeOn,
              clozePrefix: 'fu_' + fu.id,
              revealedCloze: AI_STATE.revealedCloze,
              parseVariants: true,
              varPrefix: 'fuv_' + fu.id,
              revealedVars: AI_STATE.revealedVars,
            }));
            parts.push('</div>');
          }
          parts.push('</div>');
        });
        parts.push('</div>');
      }

      if (AI_STATE.fuDraft) {
        parts.push('<div class="ai-fu-card streaming">');
        parts.push(
          '<div class="ai-fu-hd"><span class="ai-fu-tag">深挖中</span>' +
          '<span class="ai-fu-title">' + App.esc(AI_STATE.fuDraft.title) + '</span>' +
          '<button type="button" class="btn sm" id="aiFuStop" style="padding:2px 8px;font-size:11.5px">停止</button></div>'
        );
        parts.push('<div class="ai-fu-body">');
        if (AI_STATE.fuDraft.reasoning) {
          parts.push(
            '<details class="ai-reason"' + (!AI_STATE.fuDraft.text ? ' open' : '') + '><summary>深度思考过程</summary>' +
            '<div class="ai-reason-body">' + App.esc(AI_STATE.fuDraft.reasoning).replace(/\n/g, '<br>') + '</div></details>'
          );
        }
        parts.push(
          (AI_STATE.fuDraft.text
            ? renderRichMarkdown(AI_STATE.fuDraft.text, { parseVariants: true, varPrefix: 'fuv_live', revealedVars: AI_STATE.revealedVars })
            : '<div class="ai-empty">正在展开深挖…</div>') +
          '<span class="ai-typing"></span>'
        );
        parts.push('</div></div>');
      }

      if (AI_STATE.fuError) {
        parts.push('<div class="ai-err" style="margin:6px 0">深挖失败：' + App.esc(AI_STATE.fuError) + '</div>');
      }

      parts.push('<div class="ai-deep-hd"><span>按需深挖 · 吃透考点</span><button type="button" class="ai-kb-link" id="aiOpenKb">打开狂背本 →</button></div>');
      parts.push('<div class="ai-deep-chips">');
      getDeepPresets(curQ).forEach(function (p) {
        parts.push(
          '<button type="button" class="ai-deep-chip" data-kind="' + App.esc(p.kind) + '"' + (AI_STATE.fuBusy ? ' disabled' : '') + '>' +
          App.esc(p.title) + '</button>'
        );
      });
      parts.push('</div>');

      parts.push(
        '<form class="ai-ask-form" id="aiAskForm">' +
        '<input class="ai-ask-input" id="aiAskInput" type="text" placeholder="继续追问这道题或某个考点（如：为什么首选A不选B）…" autocomplete="off"' + (AI_STATE.fuBusy ? ' disabled' : '') + '>' +
        '<button type="submit" class="btn sm pri" id="aiAskSend"' + (AI_STATE.fuBusy ? ' disabled' : '') + '>追问</button>' +
        '</form>'
      );
      parts.push('</div>');
    }

    // 6. 底部操作条
    parts.push('<div class="ai-actions">');
    parts.push(AI_STATE.busy
      ? '<button class="btn sm" id="aiStop">停止</button>'
      : '<button class="btn sm" id="aiAgain">重新解析</button>');
    parts.push('<button class="btn sm" id="aiHide">收起</button>');
    parts.push('</div>');

    box.innerHTML = parts.join('');
    bindPanelEvents(box, curQ, parsed);
    renderAnchorSlot(curQ, parsed);
  }

  function askKey(q) {
    const box = boxEl();
    if (!box) return;
    clearAnchorSlot();
    if (App.ZhentiSearch && App.ZhentiSearch.close) App.ZhentiSearch.close();
    if (q) AI_STATE.qid = q.id;
    AI_STATE.open = true;
    AI_STATE.text = '';
    AI_STATE.reasoning = '';
    AI_STATE.error = '';
    refreshBtnState(q || (App.Pool && App.Pool.state && App.Pool.state.cur));
    box.classList.add('on');
    box.onclick = null;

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
      '<div class="ai-empty">填入 DeepSeek API Key 即可生成人卫十版带点精讲（仅保存在本机）</div>' +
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

  async function streamDeepSeek(messages, opts) {
    const key = getKey();
    const model = opts.model || getModel();
    const payload = {
      model: model,
      messages: messages,
      max_tokens: opts.maxTokens || (model === 'deepseek-reasoner' ? 4096 : 2200),
      stream: true,
    };
    if (model !== 'deepseek-reasoner') {
      payload.temperature = opts.temperature != null ? opts.temperature : 0.3;
    }

    const resp = await fetch(AI_ENDPOINT, {
      method: 'POST',
      signal: opts.signal,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key,
      },
      body: JSON.stringify(payload),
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

    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (let i = 0; i < lines.length; i++) {
        const t = lines[i].trim();
        if (!t.startsWith('data:')) continue;
        const dataStr = t.slice(5).trim();
        if (dataStr === '[DONE]') continue;
        try {
          const j = JSON.parse(dataStr);
          const d = j.choices && j.choices[0] && j.choices[0].delta;
          if (!d) continue;
          if (d.reasoning_content && opts.onReasoning) opts.onReasoning(d.reasoning_content);
          if (d.content && opts.onContent) opts.onContent(d.content);
        } catch (e) {}
      }
      const now = Date.now();
      if (now - lastPaint > 90) {
        lastPaint = now;
        if (opts.onTick) opts.onTick();
      }
    }
  }

  async function request(q, force, opts) {
    const silent = !!(opts && opts.silent);
    if (!q) q = App.Pool && App.Pool.state && App.Pool.state.cur;
    if (!q) return;
    if (AI_STATE.busy && AI_STATE.qid === q.id) {
      if (!silent && !AI_STATE.open) {
        if (App.ZhentiSearch && App.ZhentiSearch.close) App.ZhentiSearch.close();
        AI_STATE.open = true;
        paint();
      }
      return;
    }
    if (AI_STATE.busy && AI_STATE.qid !== q.id) {
      stopMain();
      AI_STATE.busy = false;
      AI_STATE.ctrl = null;
    }
    if (!silent && App.ZhentiSearch && App.ZhentiSearch.close) App.ZhentiSearch.close();
    if (isFileBlocked() || !getKey()) {
      if (!silent) askKey(q);
      return;
    }

    stopFollowup();
    if (AI_STATE.qid !== q.id) resetQuestionUiState(q.id);
    AI_STATE.qid = q.id;
    AI_STATE.open = !silent;
    AI_STATE.error = '';
    AI_STATE.fuError = '';

    if (!force) {
      const cached = getRecord(q.id);
      if (cached && cached.text) {
        AI_STATE.text = cached.text;
        AI_STATE.reasoning = cached.reasoning || '';
        AI_STATE.model = cached.model || AI_DEFAULT_MODEL;
        if (!silent) paint();
        return;
      }
    }

    const model = getModel();
    const ctrl = new AbortController();
    AI_STATE.text = '';
    AI_STATE.reasoning = '';
    AI_STATE.model = model;
    AI_STATE.busy = true;
    AI_STATE.ctrl = ctrl;
    if (!silent) paint();

    const isBigFill = q.type === 'fill' && ((q.blanks && q.blanks.length >= 8) || (q.stem && q.stem.length > 300));
    const maxTokens = model === 'deepseek-reasoner' ? 4096 : (isBigFill ? 3000 : 2300);

    try {
      await streamDeepSeek(
        [
          { role: 'system', content: AI_SYS },
          { role: 'user', content: buildPrompt(q) },
        ],
        {
          model: model,
          maxTokens: maxTokens,
          signal: ctrl.signal,
          onReasoning: function (chunk) {
            if (AI_STATE.ctrl !== ctrl) return;
            AI_STATE.reasoning += chunk;
          },
          onContent: function (chunk) {
            if (AI_STATE.ctrl !== ctrl) return;
            AI_STATE.text += chunk;
          },
          onTick: function () {
            if (AI_STATE.open && AI_STATE.ctrl === ctrl && AI_STATE.qid === q.id) paint();
          },
        }
      );

      if (AI_STATE.ctrl !== ctrl) return;
      if (AI_STATE.text) {
        const prevRec = getRecord(q.id);
        const now = Date.now();
        const patch = {
          text: AI_STATE.text,
          reasoning: AI_STATE.reasoning || '',
          model: model,
          textUpdatedAt: now,
        };
        if (isKBAutoRecord()) {
          patch.inKB = true;
          patch.kbUpdatedAt = now;
        } else if (!prevRec || prevRec.inKB === false) {
          patch.inKB = false;
          patch.kbUpdatedAt = now;
        }
        saveRecord(q.id, patch);
      }
    } catch (err) {
      if (AI_STATE.ctrl !== ctrl) return;
      if (err && err.name === 'AbortError') {
        if (AI_STATE.text && AI_STATE.text.length >= 120) {
          const prevRec = getRecord(q.id);
          const now = Date.now();
          const patch = {
            text: AI_STATE.text,
            reasoning: AI_STATE.reasoning || '',
            model: model,
            textUpdatedAt: now,
          };
          if (isKBAutoRecord()) {
            patch.inKB = true;
            patch.kbUpdatedAt = now;
          } else if (!prevRec || prevRec.inKB === false) {
            patch.inKB = false;
            patch.kbUpdatedAt = now;
          }
          saveRecord(q.id, patch);
        }
      } else {
        AI_STATE.error = (err && err.message) || '网络异常';
      }
    } finally {
      if (AI_STATE.ctrl === ctrl) {
        AI_STATE.busy = false;
        AI_STATE.ctrl = null;
        if (AI_STATE.open && AI_STATE.qid === q.id) paint();
        else refreshBtnState(App.Pool && App.Pool.state && App.Pool.state.cur);
      }
    }
  }

  async function requestFollowup(q, kind, title, promptText) {
    if (!q || AI_STATE.fuBusy || AI_STATE.busy) return;
    if (isFileBlocked() || !getKey()) { askKey(q); return; }

    const rec = getRecord(q.id);
    const baseText = (rec && rec.text) || AI_STATE.text;
    if (!baseText) return;

    const model = getModel();
    const fuId = 'fu_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    AI_STATE.fuBusy = true;
    AI_STATE.fuError = '';
    AI_STATE.fuCtrl = new AbortController();
    AI_STATE.fuDraft = {
      id: fuId,
      kind: kind,
      title: title,
      prompt: promptText,
      text: '',
      reasoning: '',
    };
    paint();

    const messages = [
      { role: 'system', content: AI_FOLLOWUP_SYS },
      { role: 'user', content: buildPrompt(q) },
      { role: 'assistant', content: baseText },
      { role: 'user', content: promptText },
    ];

    try {
      await streamDeepSeek(messages, {
        model: model,
        maxTokens: model === 'deepseek-reasoner' ? 3600 : 1800,
        signal: AI_STATE.fuCtrl.signal,
        onReasoning: function (chunk) { if (AI_STATE.fuDraft) AI_STATE.fuDraft.reasoning += chunk; },
        onContent: function (chunk) { if (AI_STATE.fuDraft) AI_STATE.fuDraft.text += chunk; },
        onTick: function () { if (AI_STATE.qid === q.id) paint(); },
      });

      if (AI_STATE.fuDraft && AI_STATE.fuDraft.text.trim()) {
        const curRec = getRecord(q.id) || { id: q.id, text: baseText };
        const nextList = (Array.isArray(curRec.followups) ? curRec.followups.slice() : []);
        nextList.push({
          id: AI_STATE.fuDraft.id,
          kind: kind,
          title: title,
          prompt: promptText,
          text: AI_STATE.fuDraft.text.trim(),
          reasoning: AI_STATE.fuDraft.reasoning || '',
          model: model,
          updatedAt: Date.now(),
        });
        saveRecord(q.id, { followups: nextList });
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        if (AI_STATE.fuDraft && AI_STATE.fuDraft.text.trim()) {
          const curRec = getRecord(q.id) || { id: q.id, text: baseText };
          const nextList = (Array.isArray(curRec.followups) ? curRec.followups.slice() : []);
          nextList.push({
            id: AI_STATE.fuDraft.id,
            kind: kind,
            title: title,
            prompt: promptText,
            text: AI_STATE.fuDraft.text.trim(),
            reasoning: AI_STATE.fuDraft.reasoning || '',
            model: model,
            updatedAt: Date.now(),
          });
          saveRecord(q.id, { followups: nextList });
        }
      } else {
        AI_STATE.fuError = (err && err.message) || '网络异常';
      }
    } finally {
      AI_STATE.fuBusy = false;
      AI_STATE.fuDraft = null;
      if (AI_STATE.qid === q.id) paint();
    }
  }

  function resetQuestionUiState(qid) {
    AI_STATE.qid = qid;
    AI_STATE.error = '';
    AI_STATE.fuError = '';
    AI_STATE.fuDraft = null;
    AI_STATE.askDraft = '';
    AI_STATE.clozeOn = false;
    AI_STATE.compactOn = false;
    AI_STATE.collapsedSecs = {};
    AI_STATE.revealedVars = {};
    AI_STATE.revealedCloze = {};
    AI_STATE.collapsedFu = {};
  }

  function close() {
    clearPrefetchTimer();
    if (!AI_STATE.open && !AI_STATE.busy && !AI_STATE.fuBusy) return;
    if (AI_STATE.busy || AI_STATE.fuBusy) stop();
    AI_STATE.open = false;
    AI_STATE.busy = false;
    AI_STATE.ctrl = null;
    AI_STATE.fuBusy = false;
    AI_STATE.fuCtrl = null;
    AI_STATE.fuDraft = null;
    paint();
  }

  function prefetch(q) {
    if (!q) q = App.Pool && App.Pool.state && App.Pool.state.cur;
    if (!q) return false;
    const prefs = App.Store && App.Store.mem && App.Store.mem.prefs;
    if (!(prefs && prefs.aiAutoExplain)) return false;
    const appEl = document.getElementById('app');
    if (appEl && appEl.classList.contains('hide')) return false;
    const S = App.Pool && App.Pool.state;
    if (!S || !S.cur || S.cur.id !== q.id || S.locked || S.recite) return false;
    if (hasCache(q.id) || isFileBlocked() || !getKey()) return false;
    if (AI_STATE.busy && AI_STATE.qid === q.id) return true;
    if (!AI_STATE.busy && AI_STATE.qid === q.id && AI_STATE.error) return false;
    request(q, false, { silent: true });
    return true;
  }

  function schedulePrefetch(q) {
    clearPrefetchTimer();
    if (!q) return;
    const prefs = App.Store && App.Store.mem && App.Store.mem.prefs;
    if (!(prefs && prefs.aiAutoExplain)) return;
    const S = App.Pool && App.Pool.state;
    if (!S || S.locked || S.recite) return;
    if (hasCache(q.id) || isFileBlocked() || !getKey()) return;
    _prefetchTimer = setTimeout(function () {
      _prefetchTimer = null;
      prefetch(q);
    }, 350);
  }

  function autoExplain(q) {
    clearPrefetchTimer();
    if (!q) q = App.Pool && App.Pool.state && App.Pool.state.cur;
    if (!q) return false;
    if (hasCache(q.id)) {
      return openCached(q);
    }
    if (AI_STATE.qid === q.id && (AI_STATE.busy || AI_STATE.error)) {
      if (App.ZhentiSearch && App.ZhentiSearch.close) App.ZhentiSearch.close();
      AI_STATE.open = true;
      paint();
      return true;
    }
    if (isFileBlocked()) {
      App.toast('本地 file:// 网页无法联网调用 AI 解析');
      return false;
    }
    if (!getKey()) {
      App.toast('请先在设置中填写 DeepSeek Key 以启用自动 AI 解析');
      return false;
    }
    if (AI_STATE.qid !== q.id) {
      if (AI_STATE.busy || AI_STATE.fuBusy) stop();
      resetQuestionUiState(q.id);
    }
    request(q, false);
    return true;
  }

  function openCached(q) {
    if (!q) q = App.Pool && App.Pool.state && App.Pool.state.cur;
    if (!q) return false;
    const cached = getRecord(q.id);
    if (!cached || !cached.text) return false;
    if (App.ZhentiSearch && App.ZhentiSearch.close) App.ZhentiSearch.close();
    if (AI_STATE.qid !== q.id) {
      if (AI_STATE.busy || AI_STATE.fuBusy) stop();
      resetQuestionUiState(q.id);
    }
    AI_STATE.text = cached.text;
    AI_STATE.reasoning = cached.reasoning || '';
    AI_STATE.model = cached.model || AI_DEFAULT_MODEL;
    AI_STATE.open = true;
    paint();
    return true;
  }

  function toggle(q) {
    clearPrefetchTimer();
    if (!q) q = App.Pool.state.cur;
    if (!q) return;
    if (AI_STATE.open && AI_STATE.qid === q.id) {
      AI_STATE.open = false;
      paint();
      return;
    }
    if (App.ZhentiSearch && App.ZhentiSearch.close) App.ZhentiSearch.close();
    if (AI_STATE.qid === q.id && AI_STATE.busy && !AI_STATE.open) {
      AI_STATE.open = true;
      paint();
      return;
    }
    if (AI_STATE.qid !== q.id) {
      if (AI_STATE.busy || AI_STATE.fuBusy) stop();
      resetQuestionUiState(q.id);
    }
    AI_STATE.open = true;

    const cached = getRecord(q.id);
    if (cached && cached.text) {
      AI_STATE.text = cached.text;
      AI_STATE.reasoning = cached.reasoning || '';
      AI_STATE.model = cached.model || AI_DEFAULT_MODEL;
      paint();
      return;
    }
    AI_STATE.text = '';
    AI_STATE.reasoning = '';
    if (isFileBlocked() || !getKey()) { askKey(q); return; }
    request(q, false);
  }

  function restore(q) {
    clearPrefetchTimer();
    if (!q) return;
    refreshBtnState(q);
    if (AI_STATE.qid !== q.id) {
      if (AI_STATE.busy || AI_STATE.fuBusy) stop();
      AI_STATE.busy = false;
      AI_STATE.ctrl = null;
      AI_STATE.fuBusy = false;
      AI_STATE.fuCtrl = null;
      resetQuestionUiState(q.id);
      AI_STATE.open = false;
      AI_STATE.text = '';
      AI_STATE.reasoning = '';
    }
    const prefs = App.Store && App.Store.mem && App.Store.mem.prefs;
    const autoOpen = !prefs || prefs.aiAutoOpen !== false;
    const S = App.Pool && App.Pool.state;
    const att = App.Store && App.Store.mem && App.Store.mem.attempts && App.Store.mem.attempts[q.id];
    const shouldAuto = autoOpen && hasCache(q.id) && (
      (S && S.recite) ||
      (S && S.locked && att && att.ok === false)
    );
    if (shouldAuto) {
      openCached(q);
      return;
    }
    paint();
    if (S && !S.locked && !S.recite && prefs && prefs.aiAutoExplain) {
      schedulePrefetch(q);
    }
  }

  App.AI = {
    toggle: toggle,
    close: close,
    openCached: openCached,
    autoExplain: autoExplain,
    prefetch: prefetch,
    cancelPrefetch: cancelPrefetch,
    restore: restore,
    stop: stop,
    hasCache: hasCache,
    getRecord: getRecord,
    parse: parseExplanation,
    renderRichMarkdown: renderRichMarkdown,
    renderVariantCardHtml: renderVariantCardHtml,
    toggleStar: toggleStar,
    isKBAutoRecord: isKBAutoRecord,
    addToKB: addToKB,
    removeFromKB: removeFromKB,
    removeBatchFromKB: removeBatchFromKB,
    refreshBtnState: refreshBtnState,
    getKey: getKey,
    setKey: setKey,
    getModel: getModel,
    setModel: setModel,
  };
})(window.TTSX = window.TTSX || {});
