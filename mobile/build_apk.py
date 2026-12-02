# -*- coding: utf-8 -*-
"""天天师兄题库 —— Windows/跨平台纯 Python APK 构建脚本（与 mobile/build.sh 等价）"""
import argparse
import datetime
import glob
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOBILE = os.path.join(ROOT, 'mobile')


def find_sdk():
    for env in ('ANDROID_HOME', 'ANDROID_SDK_ROOT'):
        p = os.environ.get(env)
        if p and os.path.isdir(p):
            return p
    local = os.path.join(os.environ.get('LOCALAPPDATA', ''), 'Android', 'Sdk')
    if os.path.isdir(local):
        return local
    raise SystemExit('找不到 Android SDK，请设置 ANDROID_HOME')


def find_jdk_bin():
    if shutil.which('javac'):
        return os.path.dirname(shutil.which('javac'))
    candidates = []
    jh = os.environ.get('JAVA_HOME')
    if jh:
        candidates.append(os.path.join(jh, 'bin'))
    for pat in (
        r'C:\Program Files\Microsoft\jdk*\bin',
        r'C:\Program Files\Java\*\bin',
        r'C:\Program Files\Eclipse Adoptium\*\bin',
    ):
        candidates.extend(sorted(glob.glob(pat), reverse=True))
    for d in candidates:
        if os.path.isfile(os.path.join(d, 'javac.exe')) or os.path.isfile(os.path.join(d, 'javac')):
            return d
    return None


def find_jre_bin():
    if shutil.which('java'):
        return os.path.dirname(shutil.which('java'))
    candidates = []
    jh = os.environ.get('JAVA_HOME')
    if jh:
        candidates.append(os.path.join(jh, 'bin'))
    for pat in (
        r'C:\Program Files\Java\latest\*\bin',
        r'C:\Program Files\Java\*\bin',
        r'C:\Program Files\Microsoft\jdk*\bin',
        r'C:\Program Files\Eclipse Adoptium\*\bin',
    ):
        candidates.extend(sorted(glob.glob(pat), reverse=True))
    for d in candidates:
        if os.path.isfile(os.path.join(d, 'java.exe')) or os.path.isfile(os.path.join(d, 'java')):
            return d
    return None


def find_donor_apk():
    candidates = [os.path.join(ROOT, '天天师兄题库.apk')]
    candidates.extend(sorted(glob.glob(os.path.join(ROOT, 'dist', '*.apk')), reverse=True))
    for p in candidates:
        if not os.path.isfile(p):
            continue
        try:
            with zipfile.ZipFile(p, 'r') as z:
                names = set(z.namelist())
                if 'classes.dex' in names and 'resources.arsc' in names:
                    return p
        except Exception:
            continue
    return None


def run(cmd, env=None, capture=False):
    print('  $', ' '.join(cmd))
    r = subprocess.run(cmd, env=env, capture_output=capture, text=True, encoding='utf-8', errors='replace')
    if r.returncode != 0:
        if r.stdout:
            print(r.stdout)
        if r.stderr:
            print(r.stderr)
        raise SystemExit(f'命令失败 (exit {r.returncode}): {cmd[0]}')
    return r


def read_version_from_config():
    cfg_path = os.path.join(ROOT, 'version.json')
    if os.path.isfile(cfg_path):
        try:
            with open(cfg_path, encoding='utf-8') as f:
                data = json.load(f)
            ver = str(data.get('version') or '').strip().lstrip('vV')
            if ver:
                return ver
        except Exception:
            pass
    return '2.1.0'


def main():
    parser = argparse.ArgumentParser(description='构建天天师兄题库 APK')
    parser.add_argument('--version', dest='ver_name', default='', help='语义化版本号（默认读取 version.json）')
    parser.add_argument('--version-code', dest='ver_code', default='', help='整数 versionCode（默认按当前时间生成）')
    args = parser.parse_args()

    sdk = find_sdk()
    jdk_bin = find_jdk_bin()
    if jdk_bin:
        runtime_bin = jdk_bin
    else:
        runtime_bin = find_jre_bin()
        if not runtime_bin:
            raise SystemExit('找不到 JDK (javac) 或 JRE (java)，请安装 JDK 或设置 JAVA_HOME')
    env = os.environ.copy()
    env['PATH'] = runtime_bin + os.pathsep + env.get('PATH', '')
    env['JAVA_HOME'] = os.path.dirname(runtime_bin)

    bt = os.path.join(sdk, 'build-tools', '34.0.0')
    platform_jar = os.path.join(sdk, 'platforms', 'android-34', 'android.jar')
    aapt2 = os.path.join(bt, 'aapt2.exe')
    d8 = os.path.join(bt, 'd8.bat')
    zipalign = os.path.join(bt, 'zipalign.exe')
    apksigner = os.path.join(bt, 'apksigner.bat')
    javac = os.path.join(jdk_bin, 'javac.exe') if jdk_bin else ''
    keytool = os.path.join(jdk_bin, 'keytool.exe') if jdk_bin else ''

    reqs = [aapt2, platform_jar, d8, zipalign, apksigner]
    if jdk_bin:
        reqs.append(javac)
    for req in reqs:
        if not os.path.isfile(req):
            raise SystemExit(f'缺少构建工具: {req}')

    now = datetime.datetime.now()
    ver_code = str(args.ver_code).strip() or now.strftime('%y%j%H%M')
    ver_name = str(args.ver_name).strip().lstrip('vV') or read_version_from_config()

    work = os.path.join(tempfile.gettempdir(), 'ttsx-build')
    print(f'==> 0/8 准备英文构建目录: {work} (versionCode={ver_code}, versionName={ver_name})')
    if os.path.exists(work):
        shutil.rmtree(work)
    os.makedirs(work)
    shutil.copytree(os.path.join(MOBILE, 'app'), os.path.join(work, 'app'))

    print('==> 1/8 同步网页到 assets')
    html_src = os.path.join(ROOT, '刷题.html')
    html_dst = os.path.join(work, 'app', 'assets', 'index.html')
    shutil.copy2(html_src, html_dst)
    print(f'    {os.path.getsize(html_dst)/1024:.0f} KB')

    for sub in ('gen', 'classes', 'dex'):
        os.makedirs(os.path.join(work, sub), exist_ok=True)

    print('==> 2/8 编译资源')
    run([aapt2, 'compile', '--dir', os.path.join(work, 'app', 'res'), '-o', os.path.join(work, 'res.zip')], env)

    print('==> 3/8 链接资源与清单')
    run([
        aapt2, 'link',
        '-o', os.path.join(work, 'base.apk'),
        '-I', platform_jar,
        '--manifest', os.path.join(work, 'app', 'AndroidManifest.xml'),
        '-A', os.path.join(work, 'app', 'assets'),
        '--java', os.path.join(work, 'gen'),
        '--min-sdk-version', '21',
        '--target-sdk-version', '34',
        '--version-code', ver_code,
        '--version-name', ver_name,
        os.path.join(work, 'res.zip'),
    ], env)

    base_apk = os.path.join(work, 'base.apk')
    dex_file = os.path.join(work, 'dex', 'classes.dex')

    if jdk_bin:
        print('==> 4/8 编译 Java')
        java_srcs = []
        for dp, _, fns in os.walk(os.path.join(work, 'app', 'java')):
            for fn in sorted(fns):
                if fn.endswith('.java'):
                    java_srcs.append(os.path.join(dp, fn))
        java_srcs.append(os.path.join(work, 'gen', 'com', 'ttsx', 'quiz', 'R.java'))
        run([
            javac, '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-nowarn',
            '-bootclasspath', platform_jar, '-classpath', platform_jar,
            '-d', os.path.join(work, 'classes'),
        ] + java_srcs, env)

        print('==> 5/8 转 dex')
        classes = []
        for dp, _, fns in os.walk(os.path.join(work, 'classes')):
            for fn in fns:
                if fn.endswith('.class'):
                    classes.append(os.path.join(dp, fn))
        run(['cmd', '/c', d8, '--lib', platform_jar, '--min-api', '21', '--output', os.path.join(work, 'dex')] + classes, env)
    else:
        donor_apk = find_donor_apk()
        if not donor_apk:
            raise SystemExit('resources.arsc 已变化或缺少参考 APK，无法复用 classes.dex，请安装 JDK (javac)')
        with zipfile.ZipFile(base_apk, 'r') as zb, zipfile.ZipFile(donor_apk, 'r') as zd:
            new_arsc = zb.read('resources.arsc')
            old_arsc = zd.read('resources.arsc')
            if new_arsc != old_arsc:
                raise SystemExit('resources.arsc 已变化或缺少参考 APK，无法复用 classes.dex，请安装 JDK (javac)')
            with open(dex_file, 'wb') as df:
                df.write(zd.read('classes.dex'))
        print('==> 4-5/8 未检测到 JDK，resources.arsc 与旧包一致，复用既有 classes.dex')

    print('==> 6/8 打包 dex 与对齐')
    with zipfile.ZipFile(base_apk, 'a', zipfile.ZIP_DEFLATED) as z:
        z.write(dex_file, 'classes.dex')
    aligned_apk = os.path.join(work, 'aligned.apk')
    run([zipalign, '-f', '-p', '4', base_apk, aligned_apk], env)

    print('==> 7/8 签名')
    ks_src = os.path.join(MOBILE, 'debug.keystore')
    ks = os.path.join(work, 'debug.keystore')
    if os.path.isfile(ks_src):
        shutil.copy2(ks_src, ks)
    else:
        if not jdk_bin or not os.path.isfile(keytool):
            raise SystemExit('缺少签名密钥 mobile/debug.keystore 且无 JDK keytool，请安装 JDK')
        run([
            keytool, '-genkeypair', '-v',
            '-keystore', ks, '-alias', 'androiddebugkey',
            '-storepass', 'android', '-keypass', 'android',
            '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
            '-dname', 'CN=TTsx Quiz, OU=Dev, O=TTsx, L=NA, ST=NA, C=CN',
        ], env)
        shutil.copy2(ks, ks_src)

    signed_apk = os.path.join(work, 'signed.apk')
    run([
        'cmd', '/c', apksigner, 'sign',
        '--ks', ks, '--ks-pass', 'pass:android', '--key-pass', 'pass:android',
        '--v1-signing-enabled', 'true', '--v2-signing-enabled', 'true',
        '--out', signed_apk, aligned_apk,
    ], env)

    print('==> 8/8 校验并输出 APK')
    out_apk = os.path.join(ROOT, '天天师兄题库.apk')
    shutil.copy2(signed_apk, out_apk)
    ver = run(['cmd', '/c', apksigner, 'verify', '--print-certs', out_apk], env, capture=True)
    for line in (ver.stdout or '').splitlines()[:3]:
        print('   ', line)
    h = hashlib.sha256()
    with open(out_apk, 'rb') as f:
        for chunk in iter(lambda: f.read(65536), b''):
            h.update(chunk)
    print(f'构建完成：{out_apk} ({os.path.getsize(out_apk)/1024:.0f} KB)')
    print(f'    versionName={ver_name}, versionCode={ver_code}')
    print(f'    sha256={h.hexdigest()}')


if __name__ == '__main__':
    main()
