# Puts the game into the APK. aapt2 -A on Windows writes "assets\file", which Android cannot open.
import pathlib, sys, zipfile
apk, dist, dex = sys.argv[1:4]
with zipfile.ZipFile(apk, 'a', zipfile.ZIP_DEFLATED) as z:
    z.write(dex, 'classes.dex')
    for f in sorted(pathlib.Path(dist).rglob('*')):
        if f.is_file():
            z.write(f, 'assets/' + f.relative_to(dist).as_posix())
