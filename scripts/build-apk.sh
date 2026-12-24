# Builds OpenRoad.apk from the game in dist/. Run: bash scripts/build-apk.sh
set -e
cd "$(dirname "$0")/.."
TOOLS=/c/Users/Admin/android-build
export JAVA_HOME="$(cygpath -w "$(ls -d $TOOLS/jdk/*)")"
J="$(cygpath -u "$JAVA_HOME")/bin"
BT=$TOOLS/sdk/build-tools/34.0.0
JAR="$(cygpath -w $TOOLS/sdk/platforms/android-34/android.jar)"
OUT=$TOOLS/out
npm run build >/dev/null
rm -rf "$OUT" && mkdir -p "$OUT/classes"
# car models with their pictures packed as WebP (same size on screen, a third less room); one that is
# older than its original in public/ is left out
(cd $TOOLS/slim 2>/dev/null && find . -name '*.glb') | while read -r f; do
  if [ "$TOOLS/slim/$f" -nt "public/$f" ]; then cp "$TOOLS/slim/$f" "dist/$f"; fi
done
$BT/aapt2.exe compile --dir android/res -o "$(cygpath -w $OUT/res.zip)"
$BT/aapt2.exe link -o "$(cygpath -w $OUT/base.apk)" -I "$JAR" --manifest android/AndroidManifest.xml "$(cygpath -w $OUT/res.zip)"
$J/javac.exe -encoding utf-8 --release 11 -classpath "$JAR" -d "$(cygpath -w $OUT/classes)" android/src/kz/openroad/game/*.java
$J/java.exe -cp "$(cygpath -w $BT/lib/d8.jar)" com.android.tools.r8.D8 --min-api 24 --lib "$JAR" --output "$(cygpath -w $OUT)" $(cd "$OUT/classes" && find . -name '*.class' | sed "s#^\.#$(cygpath -m $OUT/classes)#")
python scripts/add-assets.py "$(cygpath -w $OUT/base.apk)" dist "$(cygpath -w $OUT/classes.dex)"
$BT/zipalign.exe -f -p 4 "$(cygpath -w $OUT/base.apk)" "$(cygpath -w $OUT/aligned.apk)"
# one key for all builds, so a newer APK installs over the old one and keeps the save
KEY=$TOOLS/openroad.keystore
[ -f $KEY ] || $J/keytool.exe -genkeypair -keystore "$(cygpath -w $KEY)" -alias openroad -keyalg RSA -keysize 2048 -validity 10000 -storepass android -keypass android -dname "CN=Open Road"
$J/java.exe -jar "$(cygpath -w $BT/lib/apksigner.jar)" sign --ks "$(cygpath -w $KEY)" --ks-pass pass:android --out OpenRoad.apk "$(cygpath -w $OUT/aligned.apk)"
$J/java.exe -jar "$(cygpath -w $BT/lib/apksigner.jar)" verify OpenRoad.apk && rm -f OpenRoad.apk.idsig
python scripts/check-apk.py OpenRoad.apk dist
ls -l OpenRoad.apk
