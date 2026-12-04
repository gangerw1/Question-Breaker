(function (App) {
  'use strict';

  const SUBJ_ORDER = ['生理', '生化', '生理+生化', '病理', '内科', '内科含诊断', '外科', '医学人文', '综合'];

  const KB_STATE = {
    scope: 'all',     // all | wrong | starred
    subj: 'all',
    tag: '',
    keyword: '',
    clozeOn: false,
    revealedCloze: {},
    revealedVars: {},
    expandedMore: {},
  };

  function collectItems() {
    const aiMap = (App.Store && App.Store.mem && App.Store.mem.aiCache) || {};
    const mastery = (App.Store && App.Store.mem && App.Store.mem.mastery) || {};
    const items = [];
    Object.keys(aiMap).forEach(function (id) {
      const rec = aiMap[id];
      const q = App.Pool && App.Pool.byId && App.Pool.byId[id];
      if (!rec || !rec.text || rec.inKB === false || !q) return;
      const parsed = App.AI && App.AI.parse ? App.AI.parse(rec.text, q) : null;
      if (!parsed) return;
      const m = mastery[id];
      items.push({
        id: id,
        q: q,
        rec: rec,
        parsed: parsed,
        subj: q.subject || '其他',
        wrongCount: (m && m.wrongCount) || 0,
        inWrongBook: !!(m && m.inWrongBook),
        wrongRemoved: !!(m && m.wrongRemoved),
        starred: !!rec.starred,
        followups: Array.isArray(rec.followups) ? rec.followups : [],
        updatedAt: rec.updatedAt || 0,
      });
    });
    return items;
  }

  function summaryStats() {
    const items = collectItems();
    let wrongLinked = 0, starred = 0;
    const tagSet = {};
    items.forEach(function (it) {
      if (it.inWrongBook || it.wrongCount > 0) wrongLinked++;
      if (it.starred) starred++;
      it.parsed.tags.forEach(function (t) { tagSet[t.toLowerCase()] = true; });
    });
    return {
      total: items.length,
      wrongLinked: wrongLinked,
      starred: starred,
      tagCount: Object.keys(tagSet).length,
    };
  }

  function buildTagCloud(items) {
    const map = {};
    items.forEach(function (it) {
      const isWeak = it.inWrongBook || it.wrongCount > 0;
      it.parsed.tags.forEach(function (t) {
        const k = t.toLowerCase();
        if (!map[k]) map[k] = { tag: t, count: 0, wrong: 0 };
        map[k].count++;
        if (isWeak) map[k].wrong++;
      });
    });
    return Object.values(map).sort(function (a, b) {
      const sa = a.wrong * 3 + a.count;
      const sb = b.wrong * 3 + b.count;
      if (sb !== sa) return sb - sa;
      return b.count - a.count;
    }).slice(0, 14);
  }

  function buildSubjectList(items) {
    const cnt = {};
    items.forEach(function (it) { cnt[it.subj] = (cnt[it.subj] || 0) + 1; });
    const list = Object.keys(cnt).map(function (sj) { return { subj: sj, count: cnt[sj] }; });
    list.sort(function (a, b) {
      const ia = SUBJ_ORDER.indexOf(a.subj);
      const ib = SUBJ_ORDER.indexOf(b.subj);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return b.count - a.count;
    });
    return list;
  }

  function shortStem(q) {
    let s = String(q.stem || '');
    if (q.case && s.startsWith(q.case)) {
      const rest = s.slice(q.case.length).trim();
      if (rest) s = rest;
    }
    s = s.replace(/#_#/g, '____').replace(/\s+/g, ' ').trim();
    return s.length > 52 ? (s.slice(0, 52) + '…') : s;
  }

  function render() {
    const body = document.getElementById('kbBody');
    const cntBadge = document.getElementById('kbTotalBadge');
    const clozeBtn = document.getElementById('kbClozeBtn');
    if (!body) return;

    const allItems = collectItems();
    if (cntBadge) cntBadge.textContent = allItems.length + ' 条';
    if (clozeBtn) {
      clozeBtn.classList.toggle('active', KB_STATE.clozeOn);
      clozeBtn.textContent = KB_STATE.clozeOn ? '揭晓全部' : '挖空背诵';
    }

    if (!allItems.length) {
      body.innerHTML =
        '<div class="kb-empty">' +
        '<div class="kb-empty-ico">✦</div>' +
        '<div class="kb-empty-t">还没有沉淀的知识点卡片</div>' +
        '<div class="kb-empty-s">在刷题页点击「AI 解析」后，系统会自动提炼知识坐标、考点标签、狂背结论、易混对比与变式自测，集中汇总到这里方便睡前/考前刷背。</div>' +
        '<button type="button" class="btn pri" id="kbGoQuizBtn">去刷题并生成解析</button>' +
        '</div>';
      const goBtn = document.getElementById('kbGoQuizBtn');
      if (goBtn) {
        goBtn.onclick = function () {
          const lk = (App.Store.mem.lastKey && App.Pool.countForKey(App.Store.mem.lastKey)) ? App.Store.mem.lastKey : 'all';
          App.enterQuiz(lk);
        };
      }
      return;
    }

    // 1. 统计范围计数
    let wrongTotal = 0, starTotal = 0;
    allItems.forEach(function (it) {
      if (it.inWrongBook || it.wrongCount > 0) wrongTotal++;
      if (it.starred) starTotal++;
    });

    // 2. 应用范围过滤
    let scoped = allItems;
    if (KB_STATE.scope === 'wrong') {
      scoped = allItems.filter(function (it) { return it.inWrongBook || it.wrongCount > 0; });
    } else if (KB_STATE.scope === 'starred') {
      scoped = allItems.filter(function (it) { return it.starred; });
    }

    const subjs = buildSubjectList(scoped);
    if (KB_STATE.subj !== 'all' && !subjs.some(function (x) { return x.subj === KB_STATE.subj; })) {
      KB_STATE.subj = 'all';
    }
    if (KB_STATE.subj !== 'all') {
      scoped = scoped.filter(function (it) { return it.subj === KB_STATE.subj; });
    }

    const tagCloud = buildTagCloud(scoped);

    // 3. 应用标签 & 关键词过滤
    let filtered = scoped;
    if (KB_STATE.tag) {
      const tLow = KB_STATE.tag.toLowerCase();
      filtered = filtered.filter(function (it) {
        return it.parsed.tags.some(function (t) { return t.toLowerCase() === tLow; }) ||
          it.rec.text.toLowerCase().indexOf(tLow) >= 0;
      });
    }
    const kw = KB_STATE.keyword.trim().toLowerCase();
    if (kw) {
      filtered = filtered.filter(function (it) {
        if (it.parsed.coord && it.parsed.coord.toLowerCase().indexOf(kw) >= 0) return true;
        if (it.parsed.tags.some(function (t) { return t.toLowerCase().indexOf(kw) >= 0; })) return true;
        if (it.rec.text.toLowerCase().indexOf(kw) >= 0) return true;
        if (it.q.stem.toLowerCase().indexOf(kw) >= 0) return true;
        return false;
      });
    }

    // 4. 排序：错题范围内按错次优先；其他范围按星标/更新先后
    filtered.sort(function (a, b) {
      if (KB_STATE.scope === 'wrong') {
        if (b.inWrongBook !== a.inWrongBook) return (b.inWrongBook ? 1 : 0) - (a.inWrongBook ? 1 : 0);
        if (b.wrongCount !== a.wrongCount) return b.wrongCount - a.wrongCount;
      }
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    const parts = [];

    // 顶部筛选控制台
    parts.push('<div class="kb-controls">');
    parts.push('<div class="kb-scope-row">');
    [
      ['all', '全部已解析', allItems.length],
      ['wrong', '关联错题', wrongTotal],
      ['starred', '已星标', starTotal],
    ].forEach(function (pair) {
      const k = pair[0], lbl = pair[1], n = pair[2];
      parts.push(
        '<button type="button" class="kb-scope-btn' + (KB_STATE.scope === k ? ' on' : '') + '" data-scope="' + k + '">' +
        lbl + ' <span class="n">' + n + '</span></button>'
      );
    });
    parts.push('</div>');

    // 搜索栏
    parts.push(
      '<div class="kb-search">' +
      '<input id="kbSearchInp" type="text" placeholder="搜索知识坐标、考点标签、狂背结论或题干…" value="' + App.esc(KB_STATE.keyword) + '" autocomplete="off">' +
      (KB_STATE.keyword ? '<button type="button" class="kb-search-clr" id="kbSearchClr" title="清空">×</button>' : '') +
      '</div>'
    );

    // 科目条
    if (subjs.length > 1 || KB_STATE.subj !== 'all') {
      parts.push('<div class="kb-subjs">');
      parts.push('<button type="button" class="rb-chip' + (KB_STATE.subj === 'all' ? ' on' : '') + '" data-subj="all">全部 <span class="n">' + scoped.length + '</span></button>');
      subjs.forEach(function (x) {
        parts.push(
          '<button type="button" class="rb-chip' + (KB_STATE.subj === x.subj ? ' on' : '') + '" data-subj="' + App.esc(x.subj) + '">' +
          App.esc(x.subj) + ' <span class="n">' + x.count + '</span></button>'
        );
      });
      parts.push('</div>');
    }

    // 高频薄弱考点标签云
    if (tagCloud.length) {
      parts.push('<div class="kb-cloud-wrap">');
      parts.push('<div class="kb-cloud-hd">高频与薄弱考点（点选筛选或直达刷题）</div>');
      parts.push('<div class="kb-cloud">');
      tagCloud.forEach(function (item) {
        const active = KB_STATE.tag && KB_STATE.tag.toLowerCase() === item.tag.toLowerCase();
        parts.push(
          '<button type="button" class="kb-cloud-chip' + (active ? ' on' : '') + (item.wrong > 0 ? ' weak' : '') + '" data-ctag="' + App.esc(item.tag) + '">' +
          '#' + App.esc(item.tag) +
          (item.wrong > 0 ? '<span class="w">' + item.wrong + '错</span>' : '<span class="c">' + item.count + '</span>') +
          '</button>'
        );
      });
      parts.push('</div>');
      if (KB_STATE.tag) {
        const bankMatches = App.Pool && App.Pool.matchByTags ? App.Pool.matchByTags([KB_STATE.tag], null, { includeSelf: true }) : [];
        parts.push(
          '<div class="kb-tag-bar">' +
          '<span>筛选：<b>#' + App.esc(KB_STATE.tag) + '</b>（' + filtered.length + ' 张卡片）</span>' +
          '<div class="kb-tag-bar-acts">' +
          (bankMatches.length ? '<button type="button" class="btn sm pri" id="kbDrillActiveTag">连刷题库 ' + bankMatches.length + ' 题 →</button>' : '') +
          '<button type="button" class="btn sm" id="kbClearTag">清除</button>' +
          '</div></div>'
        );
      }
      parts.push('</div>');
    }
    parts.push('</div>');

    if (filtered.length) {
      const hasFilter = KB_STATE.scope !== 'all' || KB_STATE.subj !== 'all' || !!KB_STATE.tag || !!kw;
      parts.push(
        '<div class="kb-list-bar">' +
        '<span>当前显示 <b>' + filtered.length + '</b> 条记录</span>' +
        '<button type="button" class="kb-clear-btn" id="kbClearBtn">' + (hasFilter ? '清空当前筛选' : '清空全部记录') + '</button>' +
        '</div>'
      );
    }

    // 卡片列表
    if (!filtered.length) {
      parts.push('<div class="kb-empty sm"><div class="kb-empty-t">当前筛选条件下没有匹配的知识点卡片</div></div>');
    } else {
      parts.push('<div class="kb-list">');
      filtered.forEach(function (it) {
        const q = it.q;
        const p = it.parsed;
        const moreOpen = !!KB_STATE.expandedMore[it.id];
        const related = (App.Pool && App.Pool.matchByTags && p.tags.length)
          ? App.Pool.matchByTags(p.tags, q)
          : [];

        parts.push('<article class="kb-card" data-qid="' + App.esc(it.id) + '">');
        parts.push('<div class="kb-card-hd">');
        parts.push('<span class="tag">' + App.esc(it.subj) + '</span>');
        parts.push('<span class="kb-coord" title="' + App.esc(p.coord || q.paper) + '">' + App.esc(p.coord || App.shorten(q.paper)) + '</span>');
        if (it.inWrongBook) {
          parts.push('<span class="tag bad">错 ' + it.wrongCount + ' 次</span>');
        } else if (it.wrongCount > 0 && !it.wrongRemoved) {
          parts.push('<span class="tag ok">已斩</span>');
        } else if (it.wrongCount > 0 && it.wrongRemoved) {
          parts.push('<span class="tag ghost">曾错 ' + it.wrongCount + ' 次</span>');
        }
        parts.push(
          '<button type="button" class="kb-star-btn' + (it.starred ? ' on' : '') + '" data-star="' + App.esc(it.id) + '" title="星标重点">' +
          (it.starred ? '★' : '☆') + '</button>'
        );
        parts.push('</div>');

        if (p.tags.length) {
          parts.push('<div class="kb-tags">');
          p.tags.forEach(function (t) {
            const cnt = App.Pool && App.Pool.matchByTags ? App.Pool.matchByTags([t], q).length : 0;
            parts.push(
              '<button type="button" class="ai-tag-chip" data-drilltag="' + App.esc(t) + '" data-srcid="' + App.esc(it.id) + '">' +
              '<span>#' + App.esc(t) + '</span>' + (cnt > 0 ? '<span class="cnt">' + cnt + '</span>' : '') + '</button>'
            );
          });
          parts.push('</div>');
        }

        parts.push('<div class="kb-stem">原题：' + App.esc(shortStem(q)) + '</div>');

        // 核心狂背内容
        const cramSource = p.cramBody || (p.reviewBullets.length ? p.reviewBullets.slice(0, 3).map(function (b) { return '- ' + b; }).join('\n') : '');
        if (cramSource) {
          parts.push('<div class="kb-cram">');
          parts.push(App.AI.renderRichMarkdown(cramSource, {
            clozeOn: KB_STATE.clozeOn,
            clozePrefix: 'kbc_' + it.id,
            revealedCloze: KB_STATE.revealedCloze,
          }));
          parts.push('</div>');
        }

        // 变式自测
        if (p.variants.length) {
          parts.push('<div class="ai-var-list">');
          p.variants.forEach(function (v, vi) {
            const vid = 'kbv_' + it.id + '_' + vi;
            parts.push(App.AI.renderVariantCardHtml(
              v,
              vid,
              !!KB_STATE.revealedVars[vid],
              KB_STATE.clozeOn,
              'kbvc_' + it.id + '_' + vi,
              KB_STATE.revealedCloze
            ));
          });
          parts.push('</div>');
        }

        // 展开更多：同块知识串联 + 深挖记录
        const hasMore = p.reviewBullets.length > 0 || it.followups.length > 0;
        if (hasMore && moreOpen) {
          parts.push('<div class="kb-more-box">');
          if (p.reviewBullets.length) {
            parts.push('<div class="kb-more-lbl">同块知识串联</div>');
            parts.push(App.AI.renderRichMarkdown(
              p.reviewBullets.map(function (b) { return '- ' + b; }).join('\n'),
              {
                clozeOn: KB_STATE.clozeOn,
                clozePrefix: 'kbr_' + it.id,
                revealedCloze: KB_STATE.revealedCloze,
              }
            ));
          }
          if (it.followups.length) {
            it.followups.forEach(function (fu) {
              parts.push('<div class="kb-more-lbl">深挖 · ' + App.esc(fu.title || '延伸') + '</div>');
              parts.push(App.AI.renderRichMarkdown(fu.text, {
                clozeOn: KB_STATE.clozeOn,
                clozePrefix: 'kbf_' + fu.id,
                revealedCloze: KB_STATE.revealedCloze,
                parseVariants: true,
                varPrefix: 'kbfv_' + fu.id,
                revealedVars: KB_STATE.revealedVars,
              }));
            });
          }
          parts.push('</div>');
        }

        if (p.isLegacy) {
          parts.push('<div class="kb-legacy-tip">旧版解析缓存 · 回原题点「重新解析」可生成标准考点标签</div>');
        }

        parts.push('<div class="kb-card-foot">');
        if (hasMore) {
          const fuSuffix = it.followups.length ? (' · ' + it.followups.length + '条深挖') : '';
          parts.push(
            '<button type="button" class="kb-act-btn" data-more="' + App.esc(it.id) + '">' +
            (moreOpen ? '收起串联 ▴' : ('展开串联' + fuSuffix + ' ▾')) + '</button>'
          );
        }
        parts.push('<button type="button" class="kb-act-btn" data-openq="' + App.esc(it.id) + '">查看原题</button>');
        parts.push('<button type="button" class="kb-act-btn del" data-delkb="' + App.esc(it.id) + '" title="从知识点狂背本删除此条记录">删除</button>');
        if (related.length) {
          parts.push(
            '<button type="button" class="kb-act-btn pri" data-drillcard="' + App.esc(it.id) + '">' +
            '刷同考点 (' + related.length + ') →</button>'
          );
        }
        parts.push('</div>');
        parts.push('</article>');
      });
      parts.push('</div>');
    }

    body.innerHTML = parts.join('');
    bindBodyEvents(body, allItems, filtered);
  }

  function bindBodyEvents(body, allItems, filteredItems) {
    const byId = {};
    allItems.forEach(function (it) { byId[it.id] = it; });

    const inp = document.getElementById('kbSearchInp');
    if (inp) {
      let timer = null;
      inp.oninput = function () {
        KB_STATE.keyword = inp.value;
        clearTimeout(timer);
        timer = setTimeout(function () {
          const pos = inp.selectionStart;
          render();
          const nextInp = document.getElementById('kbSearchInp');
          if (nextInp) {
            nextInp.focus();
            try { nextInp.setSelectionRange(pos, pos); } catch (e) {}
          }
        }, 180);
      };
    }

    body.onclick = function (e) {
      const target = e.target;
      if (!target || !target.closest) return;

      const clz = target.closest('.ai-cloze');
      if (clz) {
        const cid = clz.dataset.cloze;
        if (cid) {
          KB_STATE.revealedCloze[cid] = !KB_STATE.revealedCloze[cid];
          clz.classList.toggle('revealed', !!KB_STATE.revealedCloze[cid]);
        }
        return;
      }

      const varBtn = target.closest('.ai-var-toggle');
      if (varBtn) {
        const vid = varBtn.dataset.var;
        if (vid) {
          KB_STATE.revealedVars[vid] = !KB_STATE.revealedVars[vid];
          render();
        }
        return;
      }

      const scopeBtn = target.closest('.kb-scope-btn');
      if (scopeBtn) {
        KB_STATE.scope = scopeBtn.dataset.scope || 'all';
        render();
        return;
      }

      const subjBtn = target.closest('[data-subj]');
      if (subjBtn) {
        KB_STATE.subj = subjBtn.dataset.subj || 'all';
        render();
        return;
      }

      const ctag = target.closest('[data-ctag]');
      if (ctag) {
        const t = ctag.dataset.ctag;
        KB_STATE.tag = (KB_STATE.tag && KB_STATE.tag.toLowerCase() === t.toLowerCase()) ? '' : t;
        render();
        return;
      }

      if (target.closest('#kbClearTag')) {
        KB_STATE.tag = '';
        render();
        return;
      }

      if (target.closest('#kbSearchClr')) {
        KB_STATE.keyword = '';
        render();
        return;
      }

      if (target.closest('#kbDrillActiveTag') && KB_STATE.tag && App.enterTopicDrill) {
        const matched = App.Pool.matchByTags([KB_STATE.tag], null, { includeSelf: true });
        if (matched.length) {
          App.enterTopicDrill({
            label: '#' + KB_STATE.tag,
            tags: [KB_STATE.tag],
            ids: matched.map(function (x) { return x.id; }),
            sourceQid: '',
            fromView: 'kb',
          });
        }
        return;
      }

      const starBtn = target.closest('[data-star]');
      if (starBtn) {
        const qid = starBtn.dataset.star;
        if (App.AI && App.AI.toggleStar) {
          App.AI.toggleStar(qid);
          render();
        }
        return;
      }

      const moreBtn = target.closest('[data-more]');
      if (moreBtn) {
        const qid = moreBtn.dataset.more;
        KB_STATE.expandedMore[qid] = !KB_STATE.expandedMore[qid];
        render();
        return;
      }

      const delBtn = target.closest('[data-delkb]');
      if (delBtn) {
        const qid = delBtn.dataset.delkb;
        const it = byId[qid];
        const titleLabel = it ? (it.parsed.coord || App.shorten(it.q.paper)) : '该条记录';
        const mBody = App.el('p', 'pref-desc',
          '将从知识点狂背本中删除「<b>' + App.esc(titleLabel) + '</b>」。<br><br>' +
          '不会影响本题作答记录、错题本历史与笔记；若日后在原题页点击「+ 狂背本」或星标可重新收入。');
        mBody.style.fontSize = '13.5px';
        mBody.style.color = 'var(--text)';
        App.Modal.open({
          title: '删除狂背本记录',
          body: mBody,
          buttons: [
            { label: '取消', cls: 'sm', onClick: function () { App.Modal.close(); } },
            {
              label: '确认删除',
              cls: 'danger sm',
              onClick: function () {
                App.Modal.close();
                if (App.AI && App.AI.removeFromKB && App.AI.removeFromKB(qid)) {
                  render();
                  App.toast('已从知识点狂背本删除该记录');
                }
              },
            },
          ],
        });
        return;
      }

      if (target.closest('#kbClearBtn')) {
        const targets = (filteredItems || []).map(function (it) { return it.id; });
        if (!targets.length) return;
        const mBody = App.el('p', 'pref-desc',
          '将从知识点狂背本中删除当前列表的 <b>' + targets.length + '</b> 条记录。<br><br>' +
          '不会影响原题作答记录、错题本、个人笔记与单题 AI 解析缓存。');
        mBody.style.fontSize = '13.5px';
        mBody.style.color = 'var(--text)';
        App.Modal.open({
          title: '批量删除狂背本记录',
          body: mBody,
          buttons: [
            { label: '取消', cls: 'sm', onClick: function () { App.Modal.close(); } },
            {
              label: '确认删除 ' + targets.length + ' 条',
              cls: 'danger sm',
              onClick: function () {
                App.Modal.close();
                const cnt = App.AI && App.AI.removeBatchFromKB ? App.AI.removeBatchFromKB(targets) : 0;
                render();
                App.toast('已删除 ' + cnt + ' 条狂背本记录');
              },
            },
          ],
        });
        return;
      }

      const openQ = target.closest('[data-openq]');
      if (openQ) {
        const qid = openQ.dataset.openq;
        if (App.enterSingleQuestion) App.enterSingleQuestion(qid, '狂背本', 'kb');
        return;
      }

      const drillTag = target.closest('[data-drilltag]');
      if (drillTag && App.enterTopicDrill) {
        const tag = drillTag.dataset.drilltag;
        const srcQ = App.Pool.byId[drillTag.dataset.srcid] || null;
        const matched = App.Pool.matchByTags([tag], srcQ);
        if (!matched.length) {
          App.toast('题库中暂无其他包含「' + tag + '」的题目');
          return;
        }
        App.enterTopicDrill({
          label: '#' + tag,
          tags: [tag],
          ids: matched.map(function (x) { return x.id; }),
          sourceQid: srcQ ? srcQ.id : '',
          fromView: 'kb',
        });
        return;
      }

      const drillCard = target.closest('[data-drillcard]');
      if (drillCard && App.enterTopicDrill) {
        const it = byId[drillCard.dataset.drillcard];
        if (!it) return;
        const matched = App.Pool.matchByTags(it.parsed.tags, it.q);
        if (!matched.length) {
          App.toast('题库中暂未匹配到其他同考点题');
          return;
        }
        App.enterTopicDrill({
          label: it.parsed.tags.slice(0, 2).map(function (t) { return '#' + t; }).join(' '),
          tags: it.parsed.tags,
          ids: matched.map(function (x) { return x.id; }),
          sourceQid: it.id,
          fromView: 'kb',
        });
      }
    };
  }

  function toggleGlobalCloze() {
    KB_STATE.clozeOn = !KB_STATE.clozeOn;
    KB_STATE.revealedCloze = {};
    render();
    if (KB_STATE.clozeOn) App.toast('已开启全局挖空背诵，点单个词单独揭晓');
  }

  App.KBUI = {
    render: render,
    summaryStats: summaryStats,
    toggleCloze: toggleGlobalCloze,
  };
})(window.TTSX = window.TTSX || {});
