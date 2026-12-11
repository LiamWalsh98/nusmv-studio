"""Finder layout for the macOS installer. dmgbuild supplies 'defines'."""
files = [defines["app"]]
symlinks = {"Applications": "/Applications"}
icon_locations = {"NuSMV Studio.app": (135, 120), "Applications": (385, 120)}
window_rect = ((180, 180), (520, 260))
icon_size = 88
text_size = 13
icon = "assets/icon.icns"
# Finder follows system appearance when the icon view has its default background.
background = None
