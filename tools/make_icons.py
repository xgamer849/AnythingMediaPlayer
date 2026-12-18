"""Writes web/shared/icon.svg and the PNG icons (stdlib only)."""
import os, struct, zlib, math
OUT = os.path.join(os.path.dirname(__file__), "..", "web", "shared")
SVG = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="128" fill="#173b37"/>
<circle cx="256" cy="256" r="150" fill="#2bb59a"/><path d="M220 180 L340 256 L220 332Z" fill="#fff"/></svg>'''
def png(n, path):
    rows = []
    for y in range(n):
        row = bytearray([0])
        for x in range(n):
            u, v = (x + .5) / n, (y + .5) / n
            # rounded square
            r = .25; dx = max(abs(u - .5) - (.5 - r), 0); dy = max(abs(v - .5) - (.5 - r), 0)
            inside = dx * dx + dy * dy <= r * r
            col = (0, 0, 0, 0)
            if inside:
                col = (0x17, 0x3b, 0x37, 255)
                if (u - .5) ** 2 + (v - .5) ** 2 <= (150 / 512) ** 2:
                    col = (0x2b, 0xb5, 0x9a, 255)
                    # triangle 220,180 340,256 220,332
                    px, py = u * 512, v * 512
                    if px >= 220 and abs(py - 256) <= (340 - px) * (76 / 120):
                        col = (255, 255, 255, 255)
            row += bytes(col)
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows), 9)
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) + chunk(b"IDAT", raw) + chunk(b"IEND", b"")
    open(path, "wb").write(data)
os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, "icon.svg"), "w").write(SVG)
for n in (192, 512): png(n, os.path.join(OUT, f"icon-{n}.png"))
print("icons written")
