#!/usr/bin/env python3
"""Generate platform icons from assets/icon.svg. Requires rsvg-convert + ImageMagick.

On macOS: brew install librsvg imagemagick
Run from any directory: python3 scripts/generate-icons.py
No application/runtime dependencies are added.
"""
from pathlib import Path
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'assets/icon.svg'
SVG = '{http://www.w3.org/2000/svg}'
ET.register_namespace('', SVG[1:-1])

def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)

def png(svg, size, destination, opaque=True):
    destination.parent.mkdir(parents=True, exist_ok=True)
    run('rsvg-convert', '-w', size, '-h', size, '-o', destination, svg)
    # App Store icons must be RGB with no alpha channel, including an opaque alpha channel.
    options = ['-background', '#FAFAF7', '-alpha', 'remove', '-alpha', 'off'] if opaque else []
    run('magick', destination, *options, '-strip', '-define', 'png:exclude-chunks=date,time', destination)

for tool in ['rsvg-convert', 'magick']:
    if not shutil.which(tool):
        raise SystemExit(f'Missing {tool}; install librsvg and imagemagick first.')

png(SOURCE, 1024, ROOT / 'mobile/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')
web = ROOT / 'frontend/public'
shutil.copyfile(SOURCE, web / 'favicon.svg')
for name, size in [('icon-192.png', 192), ('icon-512.png', 512), ('apple-touch-icon.png', 180)]:
    png(SOURCE, size, web / name)

android = ROOT / 'mobile/android/app/src/main/res'
with tempfile.TemporaryDirectory(prefix='ourss-icons-') as temporary:
    # Adaptive launchers own the mask/background. Keep the mark inside the central
    # 66dp safe circle of the 108dp foreground (radius ~31dp after this transform).
    tree = ET.parse(SOURCE)
    root = tree.getroot()
    background = root.find(f'{SVG}rect[@id="background"]')
    color = background.attrib['fill']
    root.remove(background)
    root.find(f'{SVG}g[@id="mark"]').set('transform', 'translate(51.2 51.2) scale(0.9)')
    foreground = Path(temporary) / 'foreground.svg'
    tree.write(foreground)
    round_tree = ET.parse(SOURCE)
    round_root = round_tree.getroot()
    round_root.remove(round_root.find(f'{SVG}rect[@id="background"]'))
    round_root.insert(1, ET.Element(f'{SVG}circle', {'cx': '512', 'cy': '512', 'r': '512', 'fill': color}))
    round_source = Path(temporary) / 'round.svg'
    round_tree.write(round_source)
    for density, scale in [('mdpi', 1), ('hdpi', 1.5), ('xhdpi', 2), ('xxhdpi', 3), ('xxxhdpi', 4)]:
        folder = android / f'mipmap-{density}'
        png(SOURCE, int(48 * scale), folder / 'ic_launcher.png')
        # Legacy round launchers need a pre-masked icon; adaptive launchers apply
        # their own system mask to the dedicated foreground and solid background.
        png(round_source, int(48 * scale), folder / 'ic_launcher_round.png', opaque=False)
        png(foreground, int(108 * scale), folder / 'ic_launcher_foreground.png', opaque=False)
    (android / 'values/ic_launcher_background.xml').write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        f'    <color name="ic_launcher_background">{color}</color>\n</resources>\n')
print('Generated iOS, Android and web icons from assets/icon.svg')
