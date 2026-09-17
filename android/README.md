# APK Android d'Ardoise

L'APK n'est pas une seconde application : c'est une **TWA** (Trusted Web
Activity), une coquille Android qui ouvre <https://notreardoise.fr> en plein
écran, sans barre d'adresse, avec le moteur Chrome déjà présent sur
l'appareil.

Ce choix a une conséquence qu'il faut connaître : **il n'y a rien à
redéployer côté Android quand l'application change.** On met le site à jour,
et l'APK installé affiche la nouvelle version. L'APK ne bouge que si l'on
change le nom, l'icône ou le domaine.

C'est aussi ce qui évite le piège du chemin Capacitor : pas de second code à
maintenir, pas de divergence entre ce que voit le web et ce que voit Android.

## Ce qui rend la barre d'adresse invisible

Une TWA n'est « de confiance » que si le domaine confirme qu'il connaît
l'application. C'est le rôle de
`apps/web/static/.well-known/assetlinks.json`, qui contient l'empreinte
SHA-256 de la clé de signature de l'APK.

Si l'empreinte ne correspond pas, l'application s'ouvre quand même — mais
avec la barre d'adresse de Chrome en haut, ce qui trahit immédiatement la
coquille. **Changer de clé de signature oblige à mettre à jour ce fichier.**

## La clé de signature

`android/ardoise.keystore`, **jamais commitée** (voir `.gitignore`), avec la
clé privée age dans `~/.ardoise/`.

Perdre cette clé, c'est perdre la possibilité de publier une mise à jour de
l'APK sous la même identité : Android refuse une mise à jour signée par une
autre clé. Il faudrait republier sous un autre nom de paquet, et les
utilisateurs devraient désinstaller puis réinstaller.

## Reconstruire

Voir `android/construire-apk.sh`. La chaîne Android (JDK et SDK) vit dans
`~/.ardoise/android-toolchain/` — rien n'est installé à l'échelle du système,
et tout se supprime en effaçant ce dossier.
