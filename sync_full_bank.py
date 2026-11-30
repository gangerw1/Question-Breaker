# -*- coding: utf-8 -*-
r"""从 E:\workspace\模拟题\data 同步完整 3316 题库到当前工作区 data/，修复跨卷交错并生成一致的 tree.json"""
import glob
import json
import os
import re
from collections import OrderedDict

BASE = os.path.dirname(os.path.abspath(__file__))
SRC_DIR = r'E:\workspace\模拟题\data'

CAT_ORDER = [
    '基础强化班-考试',
    '基础强化班-文件',
    '冲刺班-文件',
    '狂背专用模拟题',
    '病例分析狂背真题',
    '历年真题专用模拟题',
]

SUBJ_ORDER = [
    '生理', '生理+生化', '病理', '生化', '内科含诊断', '内科', '外科',
    '内外科', '综合', '执医', '其他',
]
SUBJ_RANK = {s: i for i, s in enumerate(SUBJ_ORDER)}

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

PDF_PAPER_ORDER = [
    '生理阶段考试', '病理阶段考试', '生化阶段考试',
    '内科含诊断阶段考试', '外科阶段考试', '摸底考试',
    '冲刺押题阶段考试', '精选执医内外科真题(上)',
]

KEEP_KEYS = (
    'id', 'src', 'cat', 'paper', 'paperId', 'subject', 'no', 'seq',
    'type', 'stem', 'case', 'options', 'answer', 'hasAnswer',
    'shared', 'source', 'answerFrom', 'section',
)


def natural_num(paper_name):
    m = re.search(r'(\d+)\s*$', paper_name)
    return int(m.group(1)) if m else 9999


def main():
    with open(os.path.join(SRC_DIR, 'questions.json'), encoding='utf-8') as f:
        raw_qs = json.load(f)
    with open(os.path.join(SRC_DIR, 'tree.json'), encoding='utf-8') as f:
        src_tree = json.load(f)

    # 保持原 tree.json 中新大类（狂背 / 病例 / 历年真题）的试卷展示顺序
    src_paper_order = {}
    for cat, papers in src_tree.items():
        for idx, pname in enumerate(papers.keys()):
            src_paper_order[(cat, pname)] = idx

    # 规范化每道题字段（剔除 blanks: 0 等无意义占位，仅保留非空 list blanks）
    questions = []
    for orig_idx, raw_q in enumerate(raw_qs):
        q = {}
        for k in KEEP_KEYS:
            if k in raw_q:
                q[k] = raw_q[k]
        blanks = raw_q.get('blanks')
        if isinstance(blanks, list) and blanks:
            q['blanks'] = blanks
        q['_orig_idx'] = orig_idx
        questions.append(q)

    # 可选合入本地 raw/explanations/*.json
    exp_map = {}
    for ef in sorted(glob.glob(os.path.join(BASE, 'raw', 'explanations', '*.json'))):
        try:
            with open(ef, encoding='utf-8') as f:
                ed = json.load(f)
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

    # 统计每份试卷涵盖的真实学科（解决 精选执医内外科真题(上) 混科归类）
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

    def sort_key(q):
        cat = q.get('cat', '')
        ci = CAT_ORDER.index(cat) if cat in CAT_ORDER else 99
        paper = q.get('paper', '')
        psubj = paper_subj_map.get((cat, paper), q.get('subject', '其他'))
        si = SUBJ_RANK.get(psubj, 99)

        if cat == '基础强化班-考试':
            if psubj in ('生理', '生理+生化'):
                clean = re.sub(r'^(生理\+?生化|生理)\s*', '', paper)
                clean = re.sub(r'\s*课后巩固$', '', clean).strip()
                if clean in PHYSIO_ORDER:
                    return (ci, 0, 0, PHYSIO_ORDER.index(clean), paper, q.get('no', 0), q['_orig_idx'])
            pid = q.get('paperId') or 999999
            return (ci, si, natural_num(paper), pid, paper, q.get('no', 0), q['_orig_idx'])

        if cat in ('基础强化班-文件', '冲刺班-文件'):
            pi = PDF_PAPER_ORDER.index(paper) if paper in PDF_PAPER_ORDER else 999
            return (ci, si, 0, pi, paper, q.get('no', 0), q['_orig_idx'])

        # 狂背专用模拟题 / 病例分析狂背真题 / 历年真题专用模拟题：严格按原 tree 试卷序 + 卷内 seq 序
        po = src_paper_order.get((cat, paper), 9999)
        return (ci, 0, po, paper, q.get('seq') or 0, q['_orig_idx'])

    questions.sort(key=sort_key)

    # 按卷内顺序补齐 1-based seq，并清理临时键
    paper_seq_counter = {}
    for q in questions:
        q.pop('_orig_idx', None)
        pk = (q['cat'], q['paper'])
        nxt = paper_seq_counter.get(pk, 0) + 1
        paper_seq_counter[pk] = nxt
        if not q.get('seq'):
            q['seq'] = nxt

    # 构建与全局排序 100% 一致的 tree.json
    tree = OrderedDict()
    for q in questions:
        key = (q['cat'], q['paper'])
        psubj = paper_subj_map[key]
        node = tree.setdefault(q['cat'], OrderedDict()).setdefault(
            q['paper'],
            {'subject': psubj, 'count': 0, 'ans': 0, 'paperId': q.get('paperId')},
        )
        node['count'] += 1
        if q.get('hasAnswer'):
            node['ans'] += 1
        if len(paper_subjs[key]) > 1:
            sub_cnt = node.setdefault('subjects', {})
            sub_cnt[q['subject']] = sub_cnt.get(q['subject'], 0) + 1

    # 严格校验完整性与连续性
    runs = []
    for q in questions:
        k = (q['cat'], q['paper'])
        if not runs or runs[-1] != k:
            runs.append(k)

    assert len(questions) == 3316, f'Expected 3316 questions, got {len(questions)}'
    assert len(runs) == 109 and len(set(runs)) == 109, f'Runs={len(runs)}, Unique={len(set(runs))}'
    has_ans = sum(1 for q in questions if q.get('hasAnswer'))
    assert has_ans == 2198, f'Expected 2198 with answers, got {has_ans}'

    os.makedirs(os.path.join(BASE, 'data'), exist_ok=True)
    with open(os.path.join(BASE, 'data', 'questions.json'), 'w', encoding='utf-8') as f:
        json.dump(questions, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(BASE, 'data', 'tree.json'), 'w', encoding='utf-8') as f:
        json.dump(tree, f, ensure_ascii=False, indent=1)

    print(f'同步成功：{len(questions)} 题，{len(runs)} 份连续试卷，含答案 {has_ans} 题')
    for cat, papers in tree.items():
        print(f'  [{cat}] {len(papers)} 份 / {sum(v["count"] for v in papers.values())} 题')


if __name__ == '__main__':
    main()
