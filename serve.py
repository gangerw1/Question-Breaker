# -*- coding: utf-8 -*-
"""
本地预览服务：启动后自动打开浏览器。
之所以用它而不是直接 python -m http.server，是因为需要精确控制
「先起服务、再开浏览器」的时序，否则浏览器会先报连接被拒。
"""
import http.server
import socketserver
import threading
import webbrowser
import os
import socket
import sys

PORT = 8088
HERE = os.path.dirname(os.path.abspath(__file__))
PAGE = '刷题.html'


def port_free(p):
    with socket.socket() as s:
        return s.connect_ex(('127.0.0.1', p)) != 0


def open_page():
    webbrowser.open('http://127.0.0.1:%d/%s' % (PORT, PAGE))


def main():
    os.chdir(HERE)

    if not port_free(PORT):
        print('端口 %d 已被占用。' % PORT)
        print('可能上次的服务还没关，请先关闭之前的黑窗口；')
        print('或直接访问 http://127.0.0.1:%d/%s' % (PORT, PAGE))
        input('\n按回车退出...')
        return

    handler = http.server.SimpleHTTPRequestHandler

    # 关掉每个请求的日志刷屏，只在出错时提示
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

    with socketserver.TCPServer(('127.0.0.1', PORT), Quiet) as httpd:
        print('=' * 46)
        print('  天天师兄题库')
        print('=' * 46)
        print()
        print('  服务地址： http://127.0.0.1:%d/%s' % (PORT, PAGE))
        print('  浏览器约 1 秒后自动打开。')
        print()
        print('  本窗口就是服务器，使用期间请勿关闭。')
        print('  按 Ctrl+C 可停止。')
        print()
        threading.Timer(1.0, open_page).start()
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print('\n服务已停止。')


if __name__ == '__main__':
    main()
