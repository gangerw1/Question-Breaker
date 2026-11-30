# -*- coding: utf-8 -*-
"""把线上报告 JSON 与 PDF 解析结果合并为统一题库 data/questions.json"""
import json, re, glob, os, html
from collections import OrderedDict

BASE = os.path.dirname(os.path.abspath(__file__))

CAT_ORDER = ['基础强化班-考试', '基础强化班-文件', '冲刺班-文件']

SUBJ_ORDER = [
    '生理', '生理+生化', '病理', '生化', '内科含诊断', '内科', '外科',
    '内外科', '综合', '执医', '其他',
]
SUBJ_RANK = {s: i for i, s in enumerate(SUBJ_ORDER)}

# 生理课后巩固按教学章节排序（唯一数据源，前端直接复用 tree.json 顺序）
PHYSIO_ORDER = [
    '绪论、跨膜转运', '细胞电活动、骨骼肌收缩', '细胞信号转导', '血液',
    '心脏泵血、血压', '微循环和冠脉循环、心肌电活动和特性',
    '心血管调节、通气功能的评价', '肺通气、肺换气和气体运输、呼吸调节',
    '消化和吸收', '能量代谢和体温、泌尿概述、肾小球滤过',
    '小管重吸收和分泌、尿浓缩稀释、调节',
    '感觉器官的功能、神经元及胶质细胞',
    '突触传递、中枢抑制和易化，递质和受体',
    '神经系统调控躯体运动，脑电波、睡眠、脑高级功能、下丘脑',
    '内分泌概述、钙调节激素、生长激素、胰岛素和胰高血糖素',
    '甲状腺激素、糖皮质激素', '生殖',
]

# PDF 阶段考/冲刺卷固定顺序（保证同卷连续，绝不跨卷交错）
PDF_PAPER_ORDER = [
    '生理阶段考试', '病理阶段考试', '生化阶段考试',
    '内科含诊断阶段考试', '外科阶段考试', '摸底考试',
    '冲刺押题阶段考试', '精选执医内外科真题(上)',
]


def natural_num(paper_name):
    m = re.search(r'(\d+)\s*$', paper_name)
    return int(m.group(1)) if m else 9999


def paper_sort_key(q, paper_subj_map):
    """全局排序键：大类 → 试卷所属学科 → 卷内序(生理章节/自然编号/paperId/PDF序) → 卷名 → 题号"""
    cat = q.get('cat', '')
    ci = CAT_ORDER.index(cat) if cat in CAT_ORDER else 9
    paper = q.get('paper', '')
    psubj = paper_subj_map.get((cat, paper), q.get('subject', '其他'))
    si = SUBJ_RANK.get(psubj, 99)

    if cat == '基础强化班-考试' and psubj in ('生理', '生理+生化'):
        clean = re.sub(r'^(生理\+?生化|生理)\s*', '', paper)
        clean = re.sub(r'\s*课后巩固$', '', clean).strip()
        if clean in PHYSIO_ORDER:
            # 生理与生理+生化放同一教学进度轨道（si 统一按生理=0 排序）
            return (ci, 0, 0, PHYSIO_ORDER.index(clean), paper, q.get('no', 0))

    if q.get('src') == 'pdf':
        pi = PDF_PAPER_ORDER.index(paper) if paper in PDF_PAPER_ORDER else 999
        return (ci, si, 0, pi, paper, q.get('no', 0))

    pid = q.get('paperId') or 999999
    return (ci, si, natural_num(paper), pid, paper, q.get('no', 0))


def strip_html(s):
    if not s:
        return ''
    s = re.sub(r'</p>\s*<p[^>]*>', '\n', s)
    s = re.sub(r'<br\s*/?>', '\n', s)
    s = re.sub(r'<[^>]+>', '', s)
    s = html.unescape(s)
    s = s.replace('\u00a0', ' ').replace('\u3000', ' ')
    s = re.sub(r'[ \t]+', ' ', s)
    return s.strip()


def clean_wm(s):
    return re.sub(r'(?:ttsx|uusx) *', '', s or '')


def subject_of(title):
    t = title.replace('课后巩固', '').strip()
    if '生物化学' in t:
        return '生化'
    if t.startswith('外科'):
        return '外科'
    if t.startswith('内科'):
        return '内科含诊断'
    if t.startswith('病理'):
        return '病理'
    if t.startswith('生理+生化'):
        return '生理+生化'
    if t.startswith('生理'):
        return '生理'
    return '其他'


TYPE_MAP = {1: 'single', 2: 'multi', 3: 'judge', 4: 'fill'}

meta = json.load(open(f'{BASE}/raw/online_meta.json', encoding='utf-8'))
papers = OrderedDict()
for it in meta['data']['items']:
    ext = it['extend']['paperWorkExtend']
    pid = ext['paperId']
    papers[pid] = {'title': it['title'], 'qn': ext['questionNum'],
                   'taskId': it['id']}

questions = []
stat = {'online_ok': 0, 'online_bad': 0, 'online_noans': 0, 'pdf': 0, 'manual': 0}

# ---------- 1) 线上题目 ----------
for pid, info in papers.items():
    path = f'{BASE}/raw/online/{pid}.json'
    if not os.path.exists(path):
        stat['online_bad'] += 1
        continue
    try:
        d = json.load(open(path, encoding='utf-8'))
    except Exception:
        stat['online_bad'] += 1
        continue
    qs = [q for s in d.get('data', {}).get('sections', []) for q in s.get('questions', [])]
    if not qs:
        stat['online_bad'] += 1
        print(f'  [跳过] {pid} {info["title"]} 无题目')
        continue
    all_ans = all(q.get('standardAnswer') for q in qs)
    if all_ans:
        stat['online_ok'] += 1
    else:
        stat['online_noans'] += 1
        print(f'  [无答案] {pid} {info["title"]} —— 保留题目，标注无官方答案')
    subj = subject_of(info['title'])
    for i, q in enumerate(qs, 1):
        qt = TYPE_MAP.get(q.get('questionType'), 'single')
        # title 可能是截断摘要（填空题尤甚），取清洗后更长的一版
        c_text = strip_html((q.get('questionContent') or {}).get('text') or '')
        t_text = strip_html(q.get('title') or '')
        stem = c_text if len(c_text) > len(t_text) else t_text
        opts = [{'k': o.get('value') or chr(65 + j),
                 'text': clean_wm(strip_html(o.get('text') or ''))}
                for j, o in enumerate(q.get('options') or [])]
        ans = [clean_wm(a.get('text') or '').strip() for a in q.get('standardAnswer') or []]
        item = {
            'id': f'o{pid}-{q.get("questionId", i)}',
            'src': 'online',
            'cat': '基础强化班-考试',
            'paper': info['title'],
            'paperId': pid,
            'subject': subj,
            'no': i,
            'type': qt,
            'stem': clean_wm(stem),
            'options': opts,
            'answer': ans,
            'hasAnswer': bool(ans),
        }
        if qt == 'fill':
            item['blanks'] = ans
            item['answer'] = []
        questions.append(item)

# ---------- 2) PDF 题目 ----------
pdf = json.load(open(f'{BASE}/raw/pdf_parsed.json', encoding='utf-8'))
for q in pdf:
    subj = q['subject']
    if q.get('topic'):
        subj = q['topic']
    item = {
        'id': f'p{q["source"]}-{q["no"]}',
        'src': 'pdf',
        'cat': '冲刺班-文件' if q['source'] in ('冲刺押题阶段考试', '精选执医内外科真题(上)') else '基础强化班-文件',
        'paper': q['source'],
        'subject': subj,
        'no': q['no'],
        'type': 'multi' if q['type'] == 'multi' else 'single',
        'stem': q['stem'],
        'options': q['options'],
        'answer': [],
        'hasAnswer': False,
        'shared': q.get('shared', False),
        'section': q.get('section', 'A'),
    }
    questions.append(item)
    stat['pdf'] += 1

# ---------- 3) 手工录入（平台已下架、按答题报告截图补录） ----------
manual_files = sorted(glob.glob(f'{BASE}/raw/manual/*.json'))
for mf in manual_files:
    groups = json.load(open(mf, encoding='utf-8'))
    for g in groups:
        cat = g.get('cat', '基础强化班-考试')
        for it in g['items']:
            ans = it.get('answer', [])
            item = {
                'id': f"o{g['paperId']}-{it['no']}",
                'src': 'online',
                'cat': cat,
                'paper': g['paper'],
                'paperId': g['paperId'],
                'subject': g['subject'],
                'no': it['no'],
                'type': it['type'],
                'stem': it['stem'],
                'options': it['options'],
                'answer': ans,
                'hasAnswer': bool(ans),
            }
            if it['type'] == 'fill':
                item['blanks'] = ans
                item['answer'] = []
            questions.append(item)
            stat['manual'] += 1
    print(f'  [手工补录] {os.path.basename(mf)} → {sum(len(g["items"]) for g in groups)} 题')

# 去重（同 id）
seen, uniq = set(), []
for q in questions:
    if q['id'] in seen:
        continue
    seen.add(q['id'])
    uniq.append(q)
questions = uniq

# ---------- 3.5) 可选：合入外部解析包（raw/explanations/*.json） ----------
exp_map = {}
for ef in sorted(glob.glob(f'{BASE}/raw/explanations/*.json')):
    try:
        ed = json.load(open(ef, encoding='utf-8'))
        if isinstance(ed, dict):
            exp_map.update(ed)
    except Exception as ex:
        print(f'  [解析包跳过] {os.path.basename(ef)}: {ex}')
if exp_map:
    hit = 0
    for q in questions:
        ev = exp_map.get(q['id'])
        if ev:
            q['exp'] = ev
            hit += 1
    print(f'  [解析合入] 命中 {hit} 题')

# ---------- 3.8) 识别跨学科试卷的目录归类（单题仍保留真实 subject） ----------
paper_subjs = {}
for q in questions:
    paper_subjs.setdefault((q['cat'], q['paper']), set()).add(q['subject'])

paper_subj_map = {}
for key, subs in paper_subjs.items():
    if len(subs) == 1:
        paper_subj_map[key] = next(iter(subs))
    elif subs == {'内科', '外科'}:
        paper_subj_map[key] = '内外科'
    else:
        paper_subj_map[key] = '综合'

# ---------- 4) 全局排序（严格保证同卷连续 + 科目内自然顺序） ----------
questions.sort(key=lambda q: paper_sort_key(q, paper_subj_map))

# ---------- 5) 分类树（与全局排序同源，前端直接按此顺序展示） ----------
tree = OrderedDict()
for q in questions:
    key = (q['cat'], q['paper'])
    psubj = paper_subj_map[key]
    node = tree.setdefault(q['cat'], OrderedDict()).setdefault(
        q['paper'], {'subject': psubj, 'count': 0, 'ans': 0,
                     'paperId': q.get('paperId')})
    node['count'] += 1
    if q.get('hasAnswer'):
        node['ans'] += 1
    if len(paper_subjs[key]) > 1:
        sub_cnt = node.setdefault('subjects', {})
        sub_cnt[q['subject']] = sub_cnt.get(q['subject'], 0) + 1

os.makedirs(f'{BASE}/data', exist_ok=True)
json.dump(questions, open(f'{BASE}/data/questions.json', 'w', encoding='utf-8'),
          ensure_ascii=False, separators=(',', ':'))
json.dump(tree, open(f'{BASE}/data/tree.json', 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)

print(f'\n线上有效 {stat["online_ok"]} 份 / 无效 {stat["online_bad"]} 份')
print(f'PDF 题 {stat["pdf"]}')
print(f'合计 {len(questions)} 题，含答案 {sum(1 for q in questions if q["hasAnswer"])} 题')
from collections import Counter
print('题型', Counter(q['type'] for q in questions))
print('科目', Counter(q['subject'] for q in questions))
print('大类', Counter(q['cat'] for q in questions))
