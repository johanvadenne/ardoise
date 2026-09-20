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

## Installer l'APK sur un téléphone

L'APK n'est pas signé par le Play Store : Android le traite donc comme une
application « de source inconnue », ce qui demande une autorisation explicite.

1. Copier `android/ardoise.apk` sur le téléphone (câble USB, ou en l'envoyant
   par un moyen quelconque).
2. L'ouvrir depuis le gestionnaire de fichiers.
3. Android demande l'autorisation d'installer depuis cette application-là
   (le gestionnaire de fichiers, ou le navigateur). L'accorder.

**À vérifier au premier lancement : l'absence de barre d'adresse en haut.**
Si elle apparaît, c'est que `assetlinks.json` ne correspond pas à la clé qui a
signé l'APK — et l'application fonctionne, mais se présente comme une page web
dans une coquille, ce qui est précisément ce qu'on veut éviter.

Le fichier publié se vérifie sans téléphone :

```bash
curl -s "https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https%3A%2F%2Fnotreardoise.fr&relation=delegate_permission%2Fcommon.handle_all_urls"
```

## Et le Play Store ?

Rien de ce qui précède n'en dépend : l'APK s'installe à la main. Publier
demanderait un compte développeur Google (25 $ une fois), un `.aab` plutôt
qu'un `.apk` (`bubblewrap build --generateAab`), des fiches, des captures et
un formulaire de confidentialité.

Attention à un piège si ce jour arrive : Google exigerait alors de gérer la
clé de signature via Play App Signing, ce qui **change l'empreinte** vue par
les appareils — et `assetlinks.json` devrait recevoir l'empreinte fournie par
la console Play, en plus ou à la place de celle d'ici.

## Notifications : le réglage qui casse tout en silence

`enableNotifications` doit rester à `true` dans `construire-apk.sh`.

À `false`, bubblewrap n'ajoute ni le service de délégation, ni la permission
`POST_NOTIFICATIONS`. Le serveur envoie, Google accepte, et **rien ne
s'affiche** : la panne est silencieuse de bout en bout, sans une seule erreur
nulle part. C'est exactement ce qui est arrivé, et ce qui a coûté le plus de
temps à diagnostiquer.

Vérifier après chaque construction :

```bash
aapt2 dump permissions android/ardoise.apk | grep POST_NOTIFICATIONS
```

## Publier une mise à jour

`appVersionCode` doit **augmenter** à chaque APK diffusé, sinon Android refuse
l'installation par-dessus la version en place. `appVersion` est la version
lisible, affichée dans les réglages du téléphone.

La clé de signature ne change pas, donc `assetlinks.json` reste valable et il
n'y a rien à redéployer côté serveur.

## Diffusion par le site

L'APK est copié dans `apps/web/static/ardoise.apk` : il entre donc dans
l'image web et se redéploie avec elle, sans dépôt de binaires à part ni
recopie manuelle sur le serveur après un rebuild.

Après chaque nouvelle construction :

```bash
cp android/ardoise.apk apps/web/static/ardoise.apk
```

et reporter le numéro dans `apps/web/src/lib/apk.ts` — rien ne relie
automatiquement les deux, et une page qui annonce la mauvaise version est
pire que pas de page du tout.

Deux pièges déjà traités, à ne pas réintroduire :

- le service worker doit **exclure** `.apk` de son repli de navigation
  (`navigateFallbackDenylist`), sinon le téléchargement rend la coquille HTML
  sous le nom du fichier, et Android refuse d'installer ;
- Caddy doit servir le fichier en `application/vnd.android.package-archive`,
  et ne pas le regzipper.
