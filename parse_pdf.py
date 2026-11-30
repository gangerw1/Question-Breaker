# -*- coding: utf-8 -*-
"""
天天师兄模拟题 PDF 解析器
输入: raw/*.txt (由 pymupdf 提取)
输出: raw/pdf_parsed.json  [{source, subject, section, no, stem, options:[{k,text}], type}]
"""
import re, json, os, glob

HEADER_RE = re.compile(r'^每日计划\s*精选答疑')
PAGENO_RE = re.compile(r'^-\s*\d+\s*-\s*$')
TITLE_RE = re.compile(r'^(天天师兄27\s*考研|★.*★|（必须结合视频复习.*）|（请结合视频个性化复习）)\s*$')
SECTION_RE = re.compile(r'^([一二三四五六])、\s*([ABX])\s*型题[：:](.*)$')
QNO_RE = re.compile(r'^(\d{1,3})\.\s*(.*)$')
OPT_RE = re.compile(r'^([A-E])\.\s*(.*)$')
XMARK_RE = re.compile(r'^（[Xx]）\s*')


def clean(text):
    """去页眉/页码/标题/水印"""
    lines = []
    for raw in text.split('\n'):
        line = raw.replace('\ttsx ', '').replace('\tuusx ', '')
        line = re.sub(r'(?:ttsx|uusx) *', '', line)
        line = line.replace('\u3000', ' ')
        s = line.strip()
        if not s:
            lines.append('')
            continue
        if HEADER_RE.match(s):
            continue
        if PAGENO_RE.match(s):
            continue
        if TITLE_RE.match(s):
            continue
        lines.append(s)
    return lines


def join_text(prev, nxt):
    """拼接折行：英文/数字之间补空格，中文直接连"""
    if not prev:
        return nxt
    a, b = prev[-1], nxt[0]
    if (a.isascii() and a.isalnum()) and (b.isascii() and b.isalnum()):
        return prev + ' ' + nxt
    if a.isascii() and a in '%-/' and b.isascii():
        return prev + ' ' + nxt
    return prev + nxt


def parse_numbered(lines, source, subject):
    """解析有题号的卷（6套基础班 + 冲刺押题）"""
    out = []
    section = 'A'
    section_desc = ''
    shared_opts = []
    cur = None
    pending_shared = None   # 正在累积的共用选项块

    def flush():
        nonlocal cur, shared_opts
        if cur and cur['stem'].strip():
            if cur['options']:
                # 本题自带的选项组即新的共享块，供紧随其后的 B 型题复用
                shared_opts = [dict(o) for o in cur['options']]
            elif shared_opts:
                cur['options'] = [dict(o) for o in shared_opts]
            out.append(cur)
        cur = None

    for line in lines:
        if not line:
            continue
        m = SECTION_RE.match(line)
        if m:
            flush()
            section = m.group(2)
            section_desc = line
            shared_opts = []
            pending_shared = None
            continue
        # 段首出现 "一、A 型题：..." 可能被折行，兼容 "二、B 型题：..." 跨行情形
        if re.match(r'^[一二三四五六]、\s*[ABX]\s*型题', line):
            flush()
            mm = re.search(r'([ABX])\s*型题', line)
            section = mm.group(1) if mm else section
            section_desc = line
            shared_opts = []
            pending_shared = None
            continue

        mq = QNO_RE.match(line)
        if mq:
            no = int(mq.group(1))
            body = mq.group(2).strip()
            # 题号必须顺延，否则视为续行
            expect = (out[-1]['no'] + 1) if out else (cur['no'] + 1 if cur else no)
            if cur:
                expect = cur['no'] + 1
            if no == expect:
                flush()
                qtype = 'single'
                xm = XMARK_RE.match(body)
                if xm:
                    qtype = 'multi'
                    body = body[xm.end():].strip()
                if section == 'X':
                    qtype = 'multi'
                cur = {'source': source, 'subject': subject, 'section': section,
                       'no': no, 'stem': body, 'options': [], 'type': qtype}
                pending_shared = None
                continue

        mo = OPT_RE.match(line)
        if mo:
            if cur is not None and not cur['options']:
                cur['options'].append({'k': mo.group(1), 'text': mo.group(2).strip()})
                continue
            if cur is None or (cur['options'] and len(cur['options']) >= 4):
                # 新的共用选项块
                if cur is not None and cur['options'] and not cur['options'][-1]['text']:
                    pass
                if not shared_opts or (len(shared_opts) >= 4):
                    shared_opts = []
                shared_opts.append({'k': mo.group(1), 'text': mo.group(2).strip()})
                continue
            # cur 有选项但未满 4 个 -> 继续加
            cur['options'].append({'k': mo.group(1), 'text': mo.group(2).strip()})
            continue

        # 普通文本行 -> 续行
        if cur is not None:
            if cur['options']:
                cur['options'][-1]['text'] = join_text(cur['options'][-1]['text'], line)
            else:
                cur['stem'] = join_text(cur['stem'], line)
    flush()

    for q in out:
        q['sectionDesc'] = section_desc if False else ''
    return out


def parse_unnumbered(lines, source, subject):
    """解析无题号的执医真题（A-E 五选项）。
    题型一：题干在选项块之前（普通单选题）
    题型二：选项块在前，其后 1~N 行小问共用该选项（B 型题）"""
    out = []
    n = len(lines)

    # 1) 定位所有 A→E 连续的选项块
    blocks = []          # [(start, end_exclusive, opts, topic)]
    topic = '内科'
    i = 0
    while i < n:
        line = lines[i]
        if line in ('内科', '外科', '妇科', '儿科'):
            topic = line
            i += 1
            continue
        mo = OPT_RE.match(line)
        if mo and mo.group(1) == 'A':
            opts, j, want = [{'k': 'A', 'text': mo.group(2).strip()}], i + 1, 'B'
            while j < n and len(opts) < 5:
                m2 = OPT_RE.match(lines[j])
                if m2 and m2.group(1) == want:
                    opts.append({'k': want, 'text': m2.group(2).strip()})
                    want = chr(ord(want) + 1)
                    j += 1
                elif not lines[j]:
                    j += 1
                else:                                     # 选项折行
                    opts[-1]['text'] = join_text(opts[-1]['text'], lines[j])
                    j += 1
            blocks.append((i, j, opts, topic))
            i = j
            continue
        i += 1

    # 2) 按块生成题目
    def join_all(parts):
        s = ''
        for p in parts:
            s = join_text(s, p)
        return s.strip()

    def push(stem, opts, tp, shared):
        if not stem:
            return
        out.append({'source': source, 'subject': subject, 'section': 'A',
                    'no': len(out) + 1, 'stem': stem, 'topic': tp,
                    'options': [dict(o) for o in opts],
                    'type': 'single', 'shared': shared, 'sectionDesc': ''})

    cursor = 0
    for k, (s, e, opts, tp) in enumerate(blocks):
        pre = [l for l in lines[cursor:s] if l]
        pre = [l for l in pre if l not in ('内科', '外科', '妇科', '儿科')]
        if pre:
            push(join_all(pre), opts, tp, False)
            cursor = e
        else:
            # B 型题：选项块之后的短行是共用该选项的小问，遇长行（>30 字）即为下一题题干
            nxt = blocks[k + 1][0] if k + 1 < len(blocks) else n
            j, used = e, []
            while j < nxt:
                l = lines[j]
                if l:
                    if len(l) > 30:
                        break
                    used.append(l)
                j += 1
            for u in used:
                push(u, opts, tp, True)
            cursor = j
    return out


FILES = [
    ('raw/基础强化班/摸底考试.pdf',        '摸底考试',          '综合'),
    ('raw/基础强化班/生理阶段考试.pdf',    '生理阶段考试',      '生理'),
    ('raw/基础强化班/病理阶段考试.pdf',    '病理阶段考试',      '病理'),
    ('raw/基础强化班/生化阶段考试.pdf',    '生化阶段考试',      '生化'),
    ('raw/基础强化班/内科阶段考试.pdf',    '内科含诊断阶段考试', '内科'),
    ('raw/基础强化班/外科阶段考试.pdf',    '外科阶段考试',      '外科'),
    ('raw/冲刺班/27考研冲刺押题阶段考试.pdf', '冲刺押题阶段考试', '综合'),
    ('raw/冲刺班/精选执业医师内外科真题上.pdf', '精选执医内外科真题(上)', '执医'),
]

result = []
for path, source, subject in FILES:
    txtpath = 'raw/' + os.path.basename(path).replace('.pdf', '.txt')
    if not os.path.exists(txtpath):
        print('MISS', txtpath)
        continue
    lines = clean(open(txtpath, encoding='utf-8').read())
    if source.startswith('精选执医'):
        qs = parse_unnumbered(lines, source, subject)
    else:
        qs = parse_numbered(lines, source, subject)
    result.extend(qs)
    multi = sum(1 for q in qs if q['type'] == 'multi')
    noopt = sum(1 for q in qs if len(q['options']) < 2)
    print(f'{source:28s} 题数={len(qs):4d}  多选={multi:3d}  选项异常={noopt}')

json.dump(result, open('raw/pdf_parsed.json', 'w', encoding='utf-8'),
          ensure_ascii=False, indent=1)
print('TOTAL', len(result))
