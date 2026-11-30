# -*- coding: utf-8 -*-
"""把 web/ 模块源码 + data/questions.json + data/tree.json 零依赖内联构建为单文件「刷题.html」"""
import json
import os

BASE = os.path.dirname(os.path.abspath(__file__))

CSS_FILES = [
    'web/css/base.css',
    'web/css/home.css',
    'web/css/quiz.css',
    'web/css/mobile.css',
]

JS_FILES = [
    'web/js/utils.js',
    'web/js/icons.js',
    'web/js/storage.js',
    'web/js/srs.js',
    'web/js/sync.js',
    'web/js/update.js',
    'web/js/changelog.js',
    'web/js/pool.js',
    'web/js/batch-ans.js',
    'web/js/ai.js',
    'web/js/gesture.js',
    'web/js/draft.js',
    'web/js/ui-card.js',
    'web/js/ui-quiz.js',
    'web/js/ui-home.js',
    'web/js/main.js',
]


def read_text(rel_path):
    with open(os.path.join(BASE, rel_path), encoding='utf-8') as f:
        return f.read()


def main():
    qs = json.loads(read_text('data/questions.json'))
    tree = json.loads(read_text('data/tree.json'))

    # 精简字段，控制单文件体积，同时保留可选解析字段 exp
    slim = []
    for q in qs:
        o = {
            'id': q['id'],
            'cat': q['cat'],
            'paper': q['paper'],
            'subject': q['subject'],
            'no': q['no'],
            'type': q['type'],
            'stem': q['stem'],
            'options': q['options'],
            'answer': q['answer'],
            'hasAnswer': q['hasAnswer'],
        }
        if q.get('case'):
            o['case'] = q['case']
        if q.get('source'):
            o['source'] = q['source']
        if q.get('seq'):
            o['seq'] = q['seq']
        if q.get('shared'):
            o['shared'] = True
        if isinstance(q.get('blanks'), list) and q['blanks']:
            o['blanks'] = q['blanks']
        if q.get('exp'):
            o['exp'] = q['exp']
        slim.append(o)

    # 防止 JSON 字符串内出现 </script> 意外闭合标签
    safe_json = lambda obj: json.dumps(obj, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    data_js = safe_json(slim)
    tree_js = safe_json(tree)

    ver_path = os.path.join(BASE, 'version.json')
    ver_cfg = {}
    if os.path.isfile(ver_path):
        ver_cfg = json.loads(read_text('version.json'))
    try:
        env_code = int(os.environ.get('TTSX_VERSION_CODE', '0') or '0')
    except ValueError:
        env_code = 0
    app_meta = {
        'version': str(ver_cfg.get('version') or '2.1.0').lstrip('vV'),
        'versionCode': env_code,
        'repo': str(ver_cfg.get('repo') or ''),
        'apkPrefix': str(ver_cfg.get('apkPrefix') or 'ttsx-quiz'),
        'mirrors': ver_cfg.get('mirrors') if isinstance(ver_cfg.get('mirrors'), list) else [
            'https://ghfast.top/',
            'https://gh-proxy.com/',
        ],
    }
    meta_js = safe_json(app_meta)

    cl_path = os.path.join(BASE, 'changelog.json')
    cl_list = []
    if os.path.isfile(cl_path):
        try:
            loaded_cl = json.loads(read_text('changelog.json'))
            if isinstance(loaded_cl, list):
                cl_list = loaded_cl
        except Exception:
            cl_list = []
    changelog_js = safe_json(cl_list)

    css_bundle = '\n'.join(f'/* === {p} === */\n' + read_text(p) for p in CSS_FILES)
    js_bundle = '\n'.join(f'// === {p} ===\n' + read_text(p) for p in JS_FILES)

    html = read_text('web/index.html')
    out = (
        html
        .replace('/*__CSS__*/', css_bundle, 1)
        .replace('__DATA__', data_js, 1)
        .replace('__TREE__', tree_js, 1)
        .replace('__APP_META__', meta_js, 1)
        .replace('__CHANGELOG__', changelog_js, 1)
        .replace('/*__JS__*/', js_bundle, 1)
    )

    out_path = os.path.join(BASE, '刷题.html')
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(out)

    print(
        f'生成 {out_path}  ({len(out.encode("utf-8"))/1024:.0f} KB, '
        f'{len(slim)} 题, {len(CSS_FILES)} CSS + {len(JS_FILES)} JS 模块)'
    )


if __name__ == '__main__':
    main()
