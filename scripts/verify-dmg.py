"""Check the Finder view on the actual compressed disk image."""
import subprocess
import sys
import tempfile
from pathlib import Path

from ds_store import DSStore
from mac_alias import Alias


def check_layout(volume):
    with DSStore.open(str(volume / ".DS_Store"), "r") as store:
        view = store["."]["icvp"]
        if view.get("backgroundType") != 2 or not view.get("backgroundImageAlias"):
            raise ValueError("Finder has no installer background")
        picture = Alias.from_bytes(view["backgroundImageAlias"]).target.filename
        if picture != ".background.tiff" or not (volume / picture).stat().st_size:
            raise ValueError("Missing installer artwork")
        if not (volume / "NuSMV Studio.app").is_dir() or (volume / "Applications").readlink() != Path("/Applications"):
            raise ValueError("Missing app or Applications link")
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(volume / "NuSMV Studio.app")], check=True)
        for name in ("NuSMV Studio.app", "Applications"):
            if not store[name]["Iloc"]:
                raise ValueError(f"Missing Finder position for {name}")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        mount = Path(directory) / "installer"
        subprocess.run(["hdiutil", "attach", "-readonly", "-noautoopen", "-nobrowse",
                        "-mountpoint", mount, sys.argv[1]], check=True)
        try:
            check_layout(mount)
        finally:
            subprocess.run(["hdiutil", "detach", mount], check=True)
