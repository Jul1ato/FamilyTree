#!/usr/bin/env python3
"""Rewrite a JPEG's EXIF Orientation tag without touching its pixels.

Why this exists
───────────────
Phone photos carry an EXIF Orientation tag (0x0112) that says "the
sensor was sideways, rotate me before display". Browsers honour it.
`jpegtran -rotate` rewrites the pixels but leaves the tag alone, and
`sips -Z` copies the tag into the derivative — so a pipeline that
rotates pixels and keeps the tag produces files that every EXIF-aware
viewer then rotates a *second* time.

That is exactly how Trudy's photos landed in the tree sideways and
upside down: three of the five originals had non-trivial tags (6, 6, 3)
and the rotation was applied twice. Tools that ignore EXIF — the Read
tool, `magick montage`, Preview's thumbnailer in some modes — render
such a file correctly, which makes the bug invisible unless you check
the tag itself or render with `-auto-orient`.

Setting the tag to 1 after baking the rotation into the pixels makes the
bytes self-describing: every viewer, EXIF-aware or not, agrees.

This edits four bytes in the EXIF segment and copies everything else
verbatim, so it is lossless and preserves all other metadata (camera,
timestamps, the lot) — unlike re-encoding through an image library.

Usage:
    jpeg-set-orientation.py IN.jpg OUT.jpg [VALUE]     # VALUE defaults to 1

Exit status 0 on success, including when the file simply has no EXIF
orientation to change (nothing to do is not an error).
"""

import sys
import struct


def patch_orientation(data: bytes, value: int = 1) -> tuple[bytes, list[int]]:
    """Return (new_bytes, [old_values_found]).

    Walks the APP1/Exif segment and sets every IFD0/IFD1 Orientation tag
    to `value`. Returns the original values so the caller can report what
    actually changed.
    """
    buf = bytearray(data)
    found: list[int] = []

    if buf[0:2] != b"\xff\xd8":
        raise ValueError("not a JPEG (no SOI marker)")

    pos = 2
    while pos < len(buf) - 1:
        if buf[pos] != 0xFF:
            break
        marker = buf[pos + 1]
        # Standalone markers carry no length payload.
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
            pos += 2
            continue
        # Start of scan — entropy-coded data follows, no more headers.
        if marker == 0xDA:
            break
        if pos + 4 > len(buf):
            break
        seg_len = struct.unpack(">H", buf[pos + 2:pos + 4])[0]
        seg_start = pos + 4
        seg_end = pos + 2 + seg_len

        if marker == 0xE1 and buf[seg_start:seg_start + 6] == b"Exif\x00\x00":
            tiff = seg_start + 6
            if tiff + 8 <= len(buf):
                bo = buf[tiff:tiff + 2]
                if bo == b"II":
                    endian = "<"
                elif bo == b"MM":
                    endian = ">"
                else:
                    endian = None
                if endian:
                    ifd_off = struct.unpack(endian + "I", buf[tiff + 4:tiff + 8])[0]
                    # IFD0, then IFD1 (thumbnail) via the next-IFD pointer.
                    while ifd_off:
                        ifd = tiff + ifd_off
                        if ifd + 2 > len(buf) or ifd + 2 > seg_end:
                            break
                        count = struct.unpack(endian + "H", buf[ifd:ifd + 2])[0]
                        entries = ifd + 2
                        for i in range(count):
                            e = entries + i * 12
                            if e + 12 > len(buf):
                                break
                            tag = struct.unpack(endian + "H", buf[e:e + 2])[0]
                            if tag == 0x0112:
                                typ = struct.unpack(endian + "H", buf[e + 2:e + 4])[0]
                                if typ == 3:  # SHORT, stored inline
                                    old = struct.unpack(endian + "H", buf[e + 8:e + 10])[0]
                                    found.append(old)
                                    buf[e + 8:e + 10] = struct.pack(endian + "H", value)
                        nxt = entries + count * 12
                        if nxt + 4 > len(buf):
                            break
                        ifd_off = struct.unpack(endian + "I", buf[nxt:nxt + 4])[0]

        pos = seg_end

    return bytes(buf), found


def main() -> int:
    if len(sys.argv) < 3:
        print(__doc__, file=sys.stderr)
        return 2
    src, dst = sys.argv[1], sys.argv[2]
    value = int(sys.argv[3]) if len(sys.argv) > 3 else 1

    with open(src, "rb") as fh:
        data = fh.read()
    out, found = patch_orientation(data, value)
    with open(dst, "wb") as fh:
        fh.write(out)

    if found:
        print(f"orientation {found} -> {value}  ({dst})")
    else:
        print(f"no EXIF orientation tag present, copied as-is  ({dst})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
