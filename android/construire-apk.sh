#!/usr/bin/env bash
# Construit l'APK d'Ardoise. Tourne sur le poste de développement.
#
#   ./android/construire-apk.sh
#
# L'APK est une TWA : une coquille Android qui ouvre https://notreardoise.fr
# en plein écran. Voir android/README.md pour ce que cela implique — surtout
# le fait qu'une mise à jour du site n'oblige à reconstruire aucun APK.
#
# Rien n'est installé à l'échelle du système : le JDK et le SDK Android
# vivent dans ~/.ardoise/android-toolchain/, et tout se supprime en effaçant
# ce dossier.
set -euo pipefail

# Bubblewrap lance `gradlew.bat` sans préfixe `.\`, en comptant sur le fait
# que cmd.exe cherche d'abord dans le dossier courant. Certains shells posent
# `NoDefaultCurrentDirectoryInExePath`, qui désactive précisément cela : le
# build échoue alors sur un « gradlew.bat n'est pas reconnu » parfaitement
# trompeur, alors que le fichier est là, juste à côté. À faire en tout premier,
# car l'arrêt du démon Gradle plus bas passe par le même mécanisme.
unset NoDefaultCurrentDirectoryInExePath

TOOLCHAIN="${TOOLCHAIN:-$HOME/.ardoise/android-toolchain}"
JDK_DIR="$(ls -d "${TOOLCHAIN}"/jdk-* 2>/dev/null | head -1 || true)"
SDK_DIR="${TOOLCHAIN}/sdk"

if [[ -z "${JDK_DIR}" || ! -d "${SDK_DIR}" ]]; then
	cat >&2 <<'MANQUE'
Chaîne Android absente de ~/.ardoise/android-toolchain/.

Elle pèse environ 1,5 Go et se retélécharge :
  - JDK 17 (Temurin) : https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse
  - outils Android   : https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip
puis, une fois les deux dézippés (le second dans sdk/cmdline-tools/latest/) :
  sdkmanager "platform-tools" "platforms;android-35" "build-tools;34.0.0"
MANQUE
	exit 1
fi

# Bubblewrap valide le SDK en vérifiant l'existence de `<sdk>/tools` ou
# `<sdk>/bin`. Or les outils en ligne de commande s'installent aujourd'hui
# dans `<sdk>/cmdline-tools/latest/`, et sans cette recopie il refuse un SDK
# parfaitement valide avec « The provided androidSdk isn't correct ».
if [[ ! -d "${SDK_DIR}/bin" && -d "${SDK_DIR}/cmdline-tools/latest/bin" ]]; then
	echo "Mise en place de la disposition de SDK attendue par bubblewrap…"
	cp -r "${SDK_DIR}/cmdline-tools/latest/bin" "${SDK_DIR}/bin"
	cp -r "${SDK_DIR}/cmdline-tools/latest/lib" "${SDK_DIR}/lib"
fi

cd "$(dirname "${BASH_SOURCE[0]}")"

KEYSTORE="${PWD}/ardoise.keystore"
KEY_ALIAS="ardoise"
# Le mot de passe de la clé de signature n'a rien à faire dans le dépôt. On le
# lit dans un fichier hors dépôt, créé au premier build.
PASS_FILE="${HOME}/.ardoise/android-keystore-password"

# Les chemins partent chez Windows : bubblewrap appelle des .bat et Gradle
# attend des chemins natifs, pas des /c/... de Git Bash.
to_win() { printf '%s' "$(cd "$1" && pwd -W 2>/dev/null || echo "$1")" | tr '/' '\\'; }

export JAVA_HOME="$(to_win "${JDK_DIR}")"
export ANDROID_HOME="$(to_win "${SDK_DIR}")"
export PATH="${JDK_DIR}/bin:${PATH}"

# --- clé de signature ------------------------------------------------------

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

# --- projet Android --------------------------------------------------------

# Le projet Android est **entièrement régénéré** à chaque construction, et
# c'est voulu : il ne contient rien qu'on ait écrit à la main.
#
# Le démon Gradle survit à la fin du build et garde des fichiers ouverts sous
# `app/build/`. Sans l'arrêter d'abord, la régénération échoue sur un
# « EBUSY: resource busy or locked » — après avoir déjà supprimé la moitié du
# projet, ce qui laisse un dossier inutilisable.
if [[ -f twa/gradlew.bat ]]; then
	(cd twa && cmd //c ".\\gradlew.bat --stop" >/dev/null 2>&1) || true
fi
rm -rf twa

# Le manifeste TWA est engendré, pas commité : il contient le chemin absolu
# de la clé de signature, qui n'a de sens que sur cette machine.
#
# `enableNotifications` doit rester à `true`. À `false`, bubblewrap n'ajoute ni
# le service de délégation des notifications, ni la permission
# `POST_NOTIFICATIONS` : le serveur envoie, Google accepte, et **rien ne
# s'affiche** dans l'application. La panne est silencieuse de bout en bout,
# sans une seule erreur nulle part — c'est exactement ce qui est arrivé.
mkdir -p twa
KEYSTORE_WIN="$(printf '%s' "${KEYSTORE}" | sed 's|^/\([a-zA-Z]\)/|\1:/|')"

cat >twa/twa-manifest.json <<JSON
{
  "packageId": "fr.notreardoise.app",
  "host": "notreardoise.fr",
  "name": "Ardoise",
  "launcherName": "Ardoise",
  "display": "standalone",
  "orientation": "default",
  "themeColor": "#fafafa",
  "themeColorDark": "#0f1011",
  "navigationColor": "#fafafa",
  "navigationColorDark": "#0f1011",
  "navigationDividerColor": "#fafafa",
  "navigationDividerColorDark": "#0f1011",
  "backgroundColor": "#fafafa",
  "enableNotifications": true,
  "startUrl": "/",
  "iconUrl": "https://notreardoise.fr/icon-512.png",
  "maskableIconUrl": "https://notreardoise.fr/icon-maskable-512.png",
  "splashScreenFadeOutDuration": 300,
  "signingKey": { "path": "${KEYSTORE_WIN}", "alias": "${KEY_ALIAS}" },
  "appVersion": "1.0.1",
  "appVersionCode": 2,
  "shortcuts": [],
  "generatorApp": "bubblewrap-cli",
  "webManifestUrl": "https://notreardoise.fr/manifest.webmanifest",
  "fallbackType": "customtabs",
  "features": {},
  "alphaDependencies": { "enabled": false },
  "enableSiteSettingsShortcut": true,
  "isChromeOSOnly": false,
  "isMetaQuest": false,
  "fullScopeUrl": "https://notreardoise.fr/",
  "minSdkVersion": 21
}
JSON

cd twa

# --- construction ----------------------------------------------------------

echo "Génération du projet Android…"
# `update` reconstruit le projet Gradle à partir du manifeste TWA. C'est ce
# qui permet de ne rien commiter du projet Android : il se régénère.
npx --yes @bubblewrap/cli@latest update --skipVersionUpgrade

# Pas de démon Gradle. Il survit au build, garde des fichiers ouverts sous
# `app/build/`, et fait échouer la régénération suivante sur un « EBUSY »
# parfaitement opaque. Le gain de temps d'un démon ne vaut pas un build qui
# casse une fois sur deux.
echo 'org.gradle.daemon=false' >>gradle.properties

echo "Construction de l'APK…"
# `--skipPwaValidation` : la validation interroge un service externe, ce qui
# rendrait le build dépendant de la disponibilité d'un tiers. Le manifeste et
# le service worker sont déjà vérifiés au build du site.
BUBBLEWRAP_KEYSTORE_PASSWORD="${KEY_PASS}" \
BUBBLEWRAP_KEY_PASSWORD="${KEY_PASS}" \
	npx --yes @bubblewrap/cli@latest build \
	--skipPwaValidation \
	--skipVersionUpgrade

cd ..
cp -f twa/app-release-signed.apk ./ardoise.apk 2>/dev/null || true

echo
echo "=== Empreinte à publier dans assetlinks.json ==="
# C'est cette empreinte qui fait disparaître la barre d'adresse : le domaine
# déclare qu'il reconnaît l'application signée par cette clé. Si elle ne
# correspond pas, l'application s'ouvre avec la barre de Chrome en haut.
keytool -list -v \
	-keystore "${KEYSTORE}" \
	-alias "${KEY_ALIAS}" \
	-storepass "${KEY_PASS}" \
	| grep -E 'SHA ?256' | head -1

echo
ls -lh ./*.apk 2>/dev/null || echo "Aucun APK produit — voir les erreurs ci-dessus."
