# -*- coding: utf-8 -*-
"""生成 APK 启动图标（纯标准库，无第三方依赖）"""
import zlib, struct, math, os

BASE = os.path.dirname(os.path.abspath(__file__))


def lerp(a, b, t):
    return int(round(a + (b - a) * t))


def make_icon(size):
    W = H = size
    rc = size * 0.215          # 外层圆角
    px = []
    for y in range(H):
        row = []
        for x in range(W):
            # 外层圆角矩形
            cx = min(max(x, rc), W - rc)
            cy = min(max(y, rc), H - rc)
            if math.hypot(x - cx, y - cy) > rc:
                row.append((0, 0, 0, 0))
                continue

            t = (x + y) / (W + H)
            r, g, b = lerp(76, 37, t), lerp(141, 99, t), lerp(247, 235, t)

            # 书本形状
            bx0, bx1 = size * 0.235, size * 0.765
            by0, by1 = size * 0.255, size * 0.745
            if bx0 <= x <= bx1 and by0 <= y <= by1:
                k = size * 0.05
                rx = min(max(x, bx0 + k), bx1 - k)
                ry = min(max(y, by0 + k), by1 - k)
                if math.hypot(x - rx, y - ry) <= k:
                    if abs(x - W / 2) < size * 0.016:
                        pass                      # 书脊保持蓝底
                    elif abs(y - size * 0.42) < size * 0.013 or \
                         abs(y - size * 0.55) < size * 0.013:
                        pass                      # 两条横线也留蓝
                    else:
                        r = g = b = 255
            row.append((r, g, b, 255))
        px.append(row)
    return px


def write_png(path, size):
    px = make_icon(size)
    raw = b''
    for row in px:
        raw += b'\x00' + b''.join(struct.pack('BBBB', *p) for p in row)

    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(raw, 9))
    png += chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)
    return len(png)


SIZES = {'mipmap-mdpi': 48, 'mipmap-hdpi': 72, 'mipmap-xhdpi': 96,
         'mipmap-xxhdpi': 144, 'mipmap-xxxhdpi': 192}

if __name__ == '__main__':
    for folder, sz in SIZES.items():
        d = os.path.join(BASE, 'app', 'res', folder)
        os.makedirs(d, exist_ok=True)
        n = write_png(os.path.join(d, 'ic_launcher.png'), sz)
        print(f'{folder}/ic_launcher.png  {sz}x{sz}  {n} bytes')
