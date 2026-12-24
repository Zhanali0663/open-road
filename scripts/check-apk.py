# Fails the build unless every file of the game is in the APK under the exact name Android will ask for.
import pathlib, sys, zipfile
apk, dist = sys.argv[1:3]
with zipfile.ZipFile(apk) as z:
    names = {i.orig_filename for i in z.infolist()}
    want = {'assets/' + f.relative_to(dist).as_posix() for f in pathlib.Path(dist).rglob('*') if f.is_file()}
    bad = [n for n in names if '\\' in n]
    if bad or want - names or z.testzip():
        sys.exit(f'APK is broken: {len(bad)} names with a backslash, {len(want - names)} files missing')
print(f'APK ok: {len(want)} game files')
