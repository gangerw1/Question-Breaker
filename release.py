# -*- coding: utf-8 -*-
"""天天师兄题库 —— 一键构建与 GitHub Release 发版工具"""
import argparse
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
VERSION_FILE = os.path.join(ROOT, 'version.json')
CHANGELOG_FILE = os.path.join(ROOT, 'changelog.json')
SEMVER_RE = re.compile(r'^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$')
REPO_RE = re.compile(r'^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$')


def load_version_cfg():
    if os.path.isfile(VERSION_FILE):
        with open(VERSION_FILE, encoding='utf-8') as f:
            return json.load(f)
    return {
        'version': '2.1.0',
        'repo': 'YOUR_USERNAME/YOUR_REPO',
        'apkPrefix': 'ttsx-quiz',
        'mirrors': ['https://ghfast.top/', 'https://gh-proxy.com/'],
    }


def save_version_cfg(cfg):
    with open(VERSION_FILE, 'w', encoding='utf-8') as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
        f.write('\n')


def ensure_changelog_entry(ver, notes):
    """保证 changelog.json 包含当前发布版本，缺失时按 notes 自动补全并置顶。"""
    entries = []
    if os.path.isfile(CHANGELOG_FILE):
        try:
            with open(CHANGELOG_FILE, encoding='utf-8') as f:
                loaded = json.load(f)
            if isinstance(loaded, list):
                entries = loaded
        except Exception:
            entries = []

    clean_ver = str(ver or '').strip().lstrip('vV')
    for item in entries:
        if isinstance(item, dict) and str(item.get('version') or '').strip().lstrip('vV') == clean_ver:
            return False

    raw_lines = [ln.strip() for ln in str(notes or '').splitlines() if ln.strip()]
    title = f'发布 v{clean_ver}'
    changes = []
    for idx, ln in enumerate(raw_lines):
        cleaned = re.sub(r'^[-*•]\s+', '', ln).strip()
        if not cleaned:
            continue
        if idx == 0 and not ln.startswith(('-', '*', '•')) and len(raw_lines) > 1:
            title = cleaned
        else:
            changes.append({'type': 'feat', 'text': cleaned})

    if not changes:
        changes.append({'type': 'opt', 'text': title})

    entries.insert(0, {
        'version': clean_ver,
        'date': datetime.date.today().strftime('%Y-%m-%d'),
        'title': title,
        'changes': changes,
    })
    with open(CHANGELOG_FILE, 'w', encoding='utf-8') as f:
        json.dump(entries, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(f'==> 已自动补充 changelog.json: v{clean_ver}')
    return True


def is_valid_repo(repo):
    r = str(repo or '').strip()
    if not REPO_RE.match(r):
        return False
    return ('YOUR_USERNAME' not in r) and ('YOUR_REPO' not in r)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(65536), b''):
            h.update(chunk)
    return h.hexdigest()


def run_step(cmd, env=None):
    print('  $', ' '.join(cmd))
    r = subprocess.run(cmd, cwd=ROOT, env=env)
    if r.returncode != 0:
        raise SystemExit(f'命令失败 (exit {r.returncode}): {cmd[0]}')


def main():
    parser = argparse.ArgumentParser(description='一键构建网页、APK 并生成 GitHub Release 发版产物')
    parser.add_argument('version', nargs='?', default='', help='新版本号（例如 2.1.0 或 v2.1.0；省略则沿用 version.json）')
    parser.add_argument('--repo', default='', help='更新并写入 GitHub 仓库（owner/repo）')
    parser.add_argument('--notes', default='', help='本次更新说明文本')
    parser.add_argument('--notes-file', default='', help='从文件读取本次更新说明')
    parser.add_argument('--force', action='store_true', help='标记为重要更新（隐藏「跳过此版本」按钮）')
    parser.add_argument('--publish', action='store_true', help='调用 gh CLI 自动创建 GitHub Release 并上传附件')
    parser.add_argument('--draft', action='store_true', help='配合 --publish 以草稿状态创建 Release')
    args = parser.parse_args()

    cfg = load_version_cfg()
    changed = False

    if args.version:
        ver = args.version.strip().lstrip('vV')
        if not SEMVER_RE.match(ver):
            raise SystemExit(f'版本号格式无效: {args.version}（应如 2.1.0）')
        cfg['version'] = ver
        changed = True
    else:
        ver = str(cfg.get('version') or '2.1.0').strip().lstrip('vV')

    if args.repo:
        repo = args.repo.strip()
        if not REPO_RE.match(repo):
            raise SystemExit(f'仓库格式无效: {repo}（应如 owner/repo）')
        cfg['repo'] = repo
        changed = True
    else:
        repo = str(cfg.get('repo') or '').strip()

    if changed:
        save_version_cfg(cfg)
        print(f'==> 已更新 version.json: version={ver}, repo={repo}')

    notes = args.notes
    if args.notes_file:
        with open(args.notes_file, encoding='utf-8') as f:
            notes = f.read()
    notes = (notes or '').strip()

    now = datetime.datetime.now()
    version_code = int(now.strftime('%y%j%H%M'))
    tag = f'v{ver}'
    apk_prefix = str(cfg.get('apkPrefix') or 'ttsx-quiz').strip() or 'ttsx-quiz'

    ensure_changelog_entry(ver, notes)

    print(f'==> 1/4 构建网页刷题.html (v{ver}, code={version_code})')
    env = os.environ.copy()
    env['TTSX_VERSION_CODE'] = str(version_code)
    run_step([sys.executable, os.path.join(ROOT, 'build_web.py')], env=env)

    print(f'==> 2/4 构建安卓 APK (v{ver}, code={version_code})')
    run_step([
        sys.executable,
        os.path.join(ROOT, 'mobile', 'build_apk.py'),
        '--version', ver,
        '--version-code', str(version_code),
    ], env=env)

    dist_dir = os.path.join(ROOT, 'dist')
    os.makedirs(dist_dir, exist_ok=True)
    src_apk = os.path.join(ROOT, '天天师兄题库.apk')
    apk_name = f'{apk_prefix}-{tag}.apk'
    dist_apk = os.path.join(dist_dir, apk_name)
    shutil.copy2(src_apk, dist_apk)

    apk_size = os.path.getsize(dist_apk)
    apk_sha256 = sha256_file(dist_apk)

    valid_repo = is_valid_repo(repo)
    apk_url = f'https://github.com/{repo}/releases/download/{tag}/{apk_name}' if valid_repo else ''
    release_url = f'https://github.com/{repo}/releases/tag/{tag}' if valid_repo else ''

    update_meta = {
        'version': ver,
        'versionCode': version_code,
        'tag': tag,
        'apkName': apk_name,
        'apkUrl': apk_url,
        'releaseUrl': release_url,
        'size': apk_size,
        'sha256': apk_sha256,
        'force': bool(args.force),
        'notes': notes,
        'publishedAt': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
    }

    dist_meta = os.path.join(dist_dir, 'update.json')
    with open(dist_meta, 'w', encoding='utf-8') as f:
        json.dump(update_meta, f, ensure_ascii=False, indent=2)
        f.write('\n')

    print('==> 3/4 生成发版产物')
    print(f'    APK  : {dist_apk} ({apk_size / 1024:.1f} KB)')
    print(f'    Meta : {dist_meta}')
    print(f'    SHA256: {apk_sha256}')

    if args.publish:
        print('==> 4/4 发布 GitHub Release')
        if not valid_repo:
            raise SystemExit('请先在 version.json 中配置真实的 repo，或通过 --repo owner/repo 指定')
        gh = shutil.which('gh')
        if not gh:
            raise SystemExit('未检测到 GitHub CLI (gh)，请先安装并 gh auth login，或手动上传 dist/ 下文件')
        gh_cmd = [
            gh, 'release', 'create', tag,
            dist_apk, dist_meta,
            '--repo', repo,
            '--title', f'天天师兄题库 {tag}',
            '--notes', notes or f'发布 {tag}',
        ]
        if args.draft:
            gh_cmd.append('--draft')
        run_step(gh_cmd, env=env)
        print(f'已发布：{release_url}')
    else:
        print('==> 4/4 待上传指引（未传 --publish）')
        print('    请将以下两个文件上传到 GitHub Release：')
        print(f'      1. {dist_apk}')
        print(f'      2. {dist_meta}')
        if valid_repo:
            print('    或安装 gh CLI 后直接执行：')
            print(f'      gh release create {tag} "{dist_apk}" "{dist_meta}" --repo {repo} --title "天天师兄题库 {tag}"')
        else:
            print('    提示：当前 version.json 中的 repo 仍为占位符，上传前建议用 --repo owner/repo 写入真实仓库名。')


if __name__ == '__main__':
    main()
