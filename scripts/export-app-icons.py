"""Export the light and dark SVG masters for Electron. Run on macOS."""
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path
from xml.etree import ElementTree

assets = Path(__file__).resolve().parents[1] / "assets"
with tempfile.TemporaryDirectory() as directory:
    tmp = Path(directory)
    iconset = tmp / "Studio.iconset"
    iconset.mkdir()
    for name in ("icon", "icon-dark"):
        master = ElementTree.parse(assets / f"{name}.svg")
        ElementTree.register_namespace("", "http://www.w3.org/2000/svg")
        sizes = (16, 24, 32, 48, 64, 128, 256, 512, 1024) if name == "icon" else (512,)
        for size in sizes:
            master.getroot().attrib.update(width=str(size), height=str(size))
            master.write(tmp / "render.svg", encoding="utf-8")
            subprocess.run(["sips", "-s", "format", "png", str(tmp / "render.svg"),
                            "--out", str(tmp / f"{size}.png")], check=True, stdout=subprocess.DEVNULL)
        shutil.copyfile(tmp / "512.png", assets / f"{name}.png")
        if name == "icon-dark":
            continue
        for size in (16, 32, 128, 256, 512):
            for density, suffix in ((1, ""), (2, "@2x")):
                shutil.copyfile(tmp / f"{size * density}.png", iconset / f"icon_{size}x{size}{suffix}.png")
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(assets / "icon.icns")], check=True)
        # ICO directory entries point to the size-specific PNG payloads.
        frames = [(n, (tmp / f"{n}.png").read_bytes()) for n in (16, 24, 32, 48, 64, 128, 256)]
        header = bytearray(struct.pack("<HHH", 0, 1, len(frames)))
        offset = 6 + 16 * len(frames)
        for size, png in frames:
            header.extend(struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(png), offset))
            offset += len(png)
        (assets / "icon.ico").write_bytes(header + b"".join(png for _, png in frames))
