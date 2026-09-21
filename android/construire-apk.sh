#!/usr/bin/env bash
# Construit l'APK d'Ardoise. Tourne sur le poste de développement.
#
#   ./android/construire-apk.sh
#
# L'APK est une coquille Capacitor qui charge https://notreardoise.fr dans
# une WebView native. Voir android/README.md pour ce que cela implique —
# notamment le fait qu'une mise à jour du site s'affiche dans l'APK installé
# sans reconstruction, et que les notifications poussées passent par Firebase
# Cloud Messaging plutôt que par la délégation à Chrome (abandonnée).
#
# Rien n'est installé à l'échelle du système : le JDK et le SDK Android
# vivent dans ~/.ardoise/android-toolchain/, et tout se supprime en effaçant
# ce dossier.
set -euo pipefail

# Gradle lance `gradlew.bat` sans préfixe `.\`, en comptant sur le fait que
# cmd.exe cherche d'abord dans le dossier courant. Certains shells posent
# `NoDefaultCurrentDirectoryInExePath`, qui désactive précisément cela : le
# build échoue alors sur un « gradlew.bat n'est pas reconnu » parfaitement
# trompeur, alors que le fichier est là, juste à côté.
unset NoDefaultCurrentDirectoryInExePath

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

TOOLCHAIN="${TOOLCHAIN:-$HOME/.ardoise/android-toolchain}"
# JDK 21, pas 17 : Capacitor 8 (Android Gradle Plugin récent) l'exige. La
# recherche cible spécifiquement `jdk-21*` plutôt que `jdk-*`, pour ne pas
# hésiter si un JDK d'une autre version traîne dans le même dossier.
JDK_DIR="$(ls -d "${TOOLCHAIN}"/jdk-21* 2>/dev/null | head -1 || true)"
SDK_DIR="${TOOLCHAIN}/sdk"

if [[ -z "${JDK_DIR}" || ! -d "${SDK_DIR}" ]]; then
	cat >&2 <<'MANQUE'
Chaîne Android absente de ~/.ardoise/android-toolchain/.

Elle pèse environ 1,5 Go et se retélécharge :
  - JDK 21 (Temurin) : https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse
  - outils Android    : https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip
puis, une fois les deux dézippés (le second dans sdk/cmdline-tools/latest/) :
  sdkmanager "platform-tools" "platforms;android-35" "build-tools;34.0.0"
MANQUE
	exit 1
fi

# Bubblewrap validait le SDK par l'existence de `<sdk>/tools` ou `<sdk>/bin` ;
# Gradle ne le demande pas, mais la disposition est conservée par cohérence
# avec ce que sdkmanager installe.
if [[ ! -d "${SDK_DIR}/bin" && -d "${SDK_DIR}/cmdline-tools/latest/bin" ]]; then
	echo "Mise en place de la disposition de SDK attendue…"
	cp -r "${SDK_DIR}/cmdline-tools/latest/bin" "${SDK_DIR}/bin"
	cp -r "${SDK_DIR}/cmdline-tools/latest/lib" "${SDK_DIR}/lib"
fi

# Les chemins partent chez Windows : Gradle attend des chemins natifs, pas
# des /c/... de Git Bash. Marche pour un dossier (le cas de JAVA_HOME et
# ANDROID_HOME) ; pour un fichier, `cd` échoue et retombait silencieusement
# sur le chemin Git Bash tel quel — `tr '/' '\\'` le rendait alors ressembler
# à un chemin Windows sans jamais en être un (`/c/...` → `\c\...`, sans le
# `:` après la lettre de lecteur), que Gradle résolvait comme relatif au lieu
# d'absolu. `to_win_file` sépare le dossier (converti via `cd`) du nom de
# fichier (jamais touché).
to_win() { printf '%s' "$(cd "$1" && pwd -W 2>/dev/null || echo "$1")" | tr '/' '\\'; }
to_win_file() { printf '%s\\%s' "$(to_win "$(dirname "$1")")" "$(basename "$1")"; }

export JAVA_HOME="$(to_win "${JDK_DIR}")"
export ANDROID_HOME="$(to_win "${SDK_DIR}")"
export PATH="${JDK_DIR}/bin:${PATH}"

# --- clé de signature ------------------------------------------------------

KEYSTORE="${REPO_ROOT}/android/ardoise.keystore"
KEY_ALIAS="ardoise"
# Le mot de passe de la clé de signature n'a rien à faire dans le dépôt. On le
# lit dans un fichier hors dépôt, créé au premier build.
PASS_FILE="${HOME}/.ardoise/android-keystore-password"

if [[ ! -f "${PASS_FILE}" ]]; then
	mkdir -p "$(dirname "${PASS_FILE}")"
	# 32 octets d'aléa réel. Ce mot de passe ne sera jamais tapé à la main :
	# autant qu'il soit incassable plutôt que mémorisable.
	LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 40 >"${PASS_FILE}"
	chmod 600 "${PASS_FILE}"
	echo "Mot de passe de la clé de signature créé : ${PASS_FILE}"
fi
KEY_PASS="$(cat "${PASS_FILE}")"

if [[ ! -f "${KEYSTORE}" ]]; then
	echo "Création de la clé de signature…"
	# `-dname` en ligne de commande : sans lui, keytool pose six questions et
	# le script s'arrête à attendre une réponse qui ne viendra jamais.
	keytool -genkeypair \
		-alias "${KEY_ALIAS}" \
		-keystore "${KEYSTORE}" \
		-storepass "${KEY_PASS}" \
		-keypass "${KEY_PASS}" \
		-keyalg RSA -keysize 4096 \
		-validity 10000 \
		-dname "CN=Ardoise, O=VAD-N Numerique, L=Pouzauges, C=FR"
	chmod 600 "${KEYSTORE}"
	echo
	echo "ATTENTION — ${KEYSTORE} ne doit jamais être perdu."
	echo "Android refuse toute mise à jour signée par une autre clé."
	echo
fi

# --- site et projet Capacitor ----------------------------------------------

echo "Construction du site…"
(cd "${REPO_ROOT}/apps/web" && npm run build)

echo "Synchronisation du projet Android (Capacitor)…"
(cd "${REPO_ROOT}/apps/web" && npx cap sync android)

# Le démon Gradle survit à la fin du build et garde des fichiers ouverts sous
# app/build/. Sans l'arrêter d'abord, un second build lancé peu après échoue
# sur un « EBUSY: resource busy or locked » parfaitement opaque. Le projet
# désactive aussi le démon en continu dans gradle.properties ; ceci couvre un
# démon resté vivant d'un build interrompu avant ce réglage.
(cd "${REPO_ROOT}/apps/web/android" && cmd //c ".\\gradlew.bat --stop" >/dev/null 2>&1) || true

echo "Construction de l'APK…"
export ARDOISE_KEYSTORE_PATH="$(to_win_file "${KEYSTORE}")"
export ARDOISE_KEYSTORE_PASSWORD="${KEY_PASS}"
(cd "${REPO_ROOT}/apps/web/android" && cmd //c ".\\gradlew.bat assembleRelease --console=plain")

OUT_DIR="${REPO_ROOT}/apps/web/android/app/build/outputs/apk/release"
# Signé si ARDOISE_KEYSTORE_PATH a été lu (voir app/build.gradle), sinon
# Android Gradle Plugin produit la variante non signée à la place.
APK_SRC="${OUT_DIR}/app-release.apk"
if [[ ! -f "${APK_SRC}" ]]; then
	APK_SRC="${OUT_DIR}/app-release-unsigned.apk"
fi

if [[ ! -f "${APK_SRC}" ]]; then
	echo "Aucun APK produit — voir les erreurs ci-dessus." >&2
	exit 1
fi

cp -f "${APK_SRC}" "${REPO_ROOT}/android/ardoise.apk"

echo
echo "=== Empreinte de la clé de signature ==="
keytool -list -v \
	-keystore "${KEYSTORE}" \
	-alias "${KEY_ALIAS}" \
	-storepass "${KEY_PASS}" \
	| grep -E 'SHA ?256' | head -1

echo
ls -lh "${REPO_ROOT}/android/ardoise.apk"
echo
echo "Pour le distribuer par le site :"
echo "  cp android/ardoise.apk apps/web/static/ardoise.apk"
echo "et reporter la version dans apps/web/src/lib/apk.ts (voir ce fichier)."
