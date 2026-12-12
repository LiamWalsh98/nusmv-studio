"""Finder layout for the macOS installer. dmgbuild supplies 'defines'."""
import subprocess
from pathlib import Path
from xml.etree import ElementTree

files = [defines["app"]]
symlinks = {"Applications": "/Applications"}
icon_size = 88
text_size = 13
icon = "assets/icon.icns"

ElementTree.register_namespace("", "http://www.w3.org/2000/svg")
art = ElementTree.parse("assets/installer.svg")
width, height = (int(art.getroot().get(key)) for key in ("width", "height"))
window_rect = ((180, 180), (width, height + 28))  # Include Finder's title bar.

# Center each icon together with its Finder label inside its state.
def icon_position(name):
    circle = art.find(f".//*[@id='{name}']")
    return int(circle.get("cx")), int(circle.get("cy")) - 18

icon_locations = {
    "NuSMV Studio.app": icon_position("studio"),
    "Applications": icon_position("applications"),
    # Keep the artwork files below the diagram if Finder shows hidden files.
    ".background.tiff": (110, height + 120),
    ".VolumeIcon.icns": (310, height + 120),
}

# Leave room for Finder to enlarge the window. sips needs absolute sizes
# for the background rectangles or it clips them to 100 by 100 points.
width += 320
height += 200
art.getroot().set("viewBox", f"0 0 {width} {height}")
for rect in art.getroot().findall("{*}rect"):
    rect.attrib.update(width=str(width), height=str(height))

# dmgbuild combines the two resolutions into one Finder background TIFF.
scratch = Path(defines["scratch"])
background = str(scratch / "installer.png")
for scale, suffix in ((1, ""), (2, "@2x")):
    art.getroot().attrib.update(width=str(width * scale), height=str(height * scale))
    art.write(scratch / "installer.svg", encoding="utf-8")
    subprocess.run(["sips", "-s", "format", "png", scratch / "installer.svg",
                    "--out", scratch / f"installer{suffix}.png"], check=True)
