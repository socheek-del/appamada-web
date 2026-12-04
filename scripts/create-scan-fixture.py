#!/usr/bin/env python3
"""Build a one-page image-only PDF for testing scanned-page rendering."""

from __future__ import annotations

import zlib
from pathlib import Path


WIDTH, HEIGHT = 300, 400
FONT = {
    "A": (14, 17, 17, 31, 17, 17, 17), "C": (14, 17, 16, 16, 16, 17, 14),
    "D": (30, 17, 17, 17, 17, 17, 30), "E": (31, 16, 16, 30, 16, 16, 31),
    "G": (14, 17, 16, 23, 17, 17, 15), "N": (17, 25, 25, 21, 19, 19, 17),
    "P": (30, 17, 17, 30, 16, 16, 16), "S": (15, 16, 16, 14, 1, 1, 30),
    " ": (0, 0, 0, 0, 0, 0, 0),
}


def page_pixels() -> bytes:
    pixels = bytearray([255]) * (WIDTH * HEIGHT)
    def rectangle(x: int, y: int, width: int, height: int, shade: int) -> None:
        for row in range(max(0, y), min(HEIGHT, y + height)):
            start = row * WIDTH + max(0, x)
            end = row * WIDTH + min(WIDTH, x + width)
            pixels[start:end] = bytes([shade]) * (end - start)
    rectangle(18, 18, WIDTH - 36, 2, 90)
    rectangle(18, HEIGHT - 20, WIDTH - 36, 2, 90)
    for row in range(120, 300, 20):
        rectangle(32, row, WIDTH - 64, 1, 205)
    label = "SCANNED PAGE"
    scale, gap = 5, 2
    text_width = (len(label) * 5 + (len(label) - 1) * gap) * scale
    origin_x = (WIDTH - text_width) // 2
    origin_y = 55
    for char_index, char in enumerate(label):
        for y, bits in enumerate(FONT[char]):
            for x in range(5):
                if bits & (1 << (4 - x)):
                    rectangle(origin_x + (char_index * (5 + gap) + x) * scale,
                              origin_y + y * scale, scale, scale, 30)
    return bytes(pixels)


def make_pdf(image: bytes) -> bytes:
    compressed = zlib.compress(image, level=9)
    content = b"q\n300 0 0 400 0 0 cm\n/Im1 Do\nQ\n"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /XObject /Subtype /Image /Width 300 /Height 400 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length " + str(len(compressed)).encode() + b" >>\nstream\n" + compressed + b"\nendstream",
        b"<< /Length " + str(len(content)).encode() + b" >>\nstream\n" + content + b"endstream",
    ]
    output = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for number, value in enumerate(objects, 1):
        offsets.append(len(output))
        output.extend(f"{number} 0 obj\n".encode() + value + b"\nendobj\n")
    xref = len(output)
    output.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
    output.extend(b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets[1:]))
    output.extend(f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(output)


if __name__ == "__main__":
    destination = Path(__file__).resolve().parents[1] / "fixtures" / "api" / "scanned.pdf"
    destination.write_bytes(make_pdf(page_pixels()))
    print(f"Wrote image-only PDF fixture: {destination}")
