# APK Android d'Ardoise

L'APK est une coquille **Capacitor** : une WebView native qui charge
<https://notreardoise.fr> en plein écran, plus un pont natif vers Firebase
Cloud Messaging (FCM) pour les notifications poussées.

## Pourquoi pas une TWA (Trusted Web Activity)

La première version de cet APK était une TWA — Chrome en plein écran, sans
barre d'adresse. Elle a été abandonnée : la délégation des notifications à
Chrome sur Android s'est révélée trop peu fiable pour en dépendre. Le serveur
envoyait, Google acceptait, et rien ne s'affichait sur l'appareil — une panne
totalement silencieuse, sans erreur nulle part, qui a coûté des jours de
diagnostic (voir `apps/web/src/service-worker.ts` pour l'historique complet
de cette enquête).

Capacitor évite le problème plutôt que de le contourner : le plugin
`@capacitor/push-notifications` parle directement à FCM, au niveau du
système, entièrement en dehors de Chrome.

**Conséquence pratique inchangée malgré ce changement d'architecture** :
l'application charge le site **en ligne** (`server.url` dans
`apps/web/capacitor.config.ts`), pas des fichiers embarqués. Une mise à jour
du site s'affiche donc dans l'APK installé sans qu'il y ait quoi que ce soit
à reconstruire côté Android. L'APK ne bouge que pour un changement natif :
icône, nom, permissions, ou configuration Firebase.

## Ce qui est commité, et ce qui ne l'est pas

Contrairement à l'ancienne TWA — entièrement regénérée à chaque build par
bubblewrap, donc jamais commitée — le projet natif Capacitor
(`apps/web/android/`) **est commité**. Il contient de vraies personnalisations
écrites à la main (permissions, icône de notification) qu'il n'y a aucune
raison de recréer à chaque fois.

Restent hors du dépôt (voir `.gitignore`) :

- les sorties de build (`apps/web/android/**/build/`, `.gradle/`) ;
- `apps/web/android/app/src/main/assets/public/` et
  `assets/capacitor.config.json` : recopiés depuis le site à chaque
  `npx cap sync android`, comme n'importe quel artefact de build ;
- `apps/web/android/app/google-services.json` : le fichier de configuration
  Firebase, propre à chaque environnement (voir plus bas) ;
- `android/ardoise.keystore`, `android/*.apk`, `android/*.aab`.

## Notifications : Firebase Cloud Messaging

Deux fichiers viennent de la console Firebase, et n'ont **aucun rapport
l'un avec l'autre** malgré le nom du projet en commun :

1. **`apps/web/android/app/google-services.json`** — la configuration
   *client*. Télécharger depuis Firebase Console → Paramètres du projet →
   Général → l'app Android `fr.notreardoise.app` → `google-services.json`.
   Sans ce fichier, le projet Gradle compile quand même (Capacitor s'en
   accommode, voir `apps/web/android/app/build.gradle`), mais l'application
   ne recevra jamais de jeton FCM à donner au serveur.

2. **Le compte de service** — la configuration *serveur*, pour l'envoi.
   Firebase Console → Paramètres du projet → Comptes de service → Générer une
   nouvelle clé privée. Le fichier JSON obtenu se colle tel quel (une seule
   ligne, ou tel quel s'il est passé par un fichier) dans la variable
   d'environnement `FCM_SERVICE_ACCOUNT_JSON` du serveur — voir
   `apps/api/src/server.ts`. Sans elle, ce canal reste silencieux : le Web
   Push (navigateur) continue de fonctionner normalement, seul l'APK ne
   reçoit rien.

Les deux sont indépendants du Web Push existant (clés VAPID) : un même membre
peut recevoir ses notifications par Web Push dans son navigateur et par FCM
dans l'application, sur des appareils différents. Voir
`apps/api/src/fcm-sender.ts` et `apps/api/src/push-sender.ts`.

## Rejoindre un groupe depuis l'application (App Links)

Un lien d'invitation (`https://notreardoise.fr/join/<jeton>`) est un lien web
ordinaire : par défaut, même avec l'application installée, Android l'ouvrirait
dans le navigateur. Les **App Links** Android le font ouvrir directement dans
l'application à la place — utile pour scanner un QR code ou toucher un lien
reçu par message.

Trois pièces, aucune facultative :

1. `apps/web/static/.well-known/assetlinks.json` — déclare, **sur le
   domaine**, l'empreinte SHA-256 de la clé qui signe l'APK. Android la
   compare à celle de l'application qui prétend gérer le lien ; sans
   correspondance, le lien s'ouvre dans le navigateur comme avant, jamais
   d'erreur.
2. Le bloc `<intent-filter android:autoVerify="true">` dans
   `AndroidManifest.xml`, pour le domaine `notreardoise.fr`.
3. `apps/web/src/lib/deep-links.ts`, écouté une fois dans la mise en page
   racine (`routes/+layout.svelte`) : le système livre l'URL complète à
   l'application, mais ne fait **pas** naviguer la WebView tout seul — c'est
   ce fichier qui traduit ça en `goto()` SvelteKit.

**Cette empreinte est la même que celle qui faisait disparaître la barre
d'adresse de la TWA** — la même clé de signature sert les deux usages
(App Links maintenant, TWA autrefois), donc le même contenu vérifiable avec :

```bash
curl -s "https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https%3A%2F%2Fnotreardoise.fr&relation=delegate_permission%2Fcommon.handle_all_urls"
```

La vérification Android se fait **au premier lancement après installation**,
en tâche de fond — un lien touché juste après une installation peut encore
s'ouvrir dans le navigateur le temps que la vérification aboutisse.

## La clé de signature

`android/ardoise.keystore`, **jamais commitée** (voir `.gitignore`), avec la
clé privée age dans `~/.ardoise/`. C'est la même clé que l'ancienne TWA
utilisait — l'identifiant de paquet (`fr.notreardoise.app`) n'a pas changé,
donc un appareil qui avait déjà installé la TWA reçoit cet APK comme une
simple mise à jour.

Perdre cette clé, c'est perdre la possibilité de publier une mise à jour de
l'APK sous la même identité : Android refuse une mise à jour signée par une
autre clé. Il faudrait republier sous un autre nom de paquet, et les
utilisateurs devraient désinstaller puis réinstaller.

## Reconstruire

Voir `android/construire-apk.sh`. La chaîne Android (JDK 21 et SDK) vit dans
`~/.ardoise/android-toolchain/` — rien n'est installé à l'échelle du système,
et tout se supprime en effaçant ce dossier.

**JDK 21, pas 17** : Capacitor 8 (Android Gradle Plugin récent) l'exige.
L'ancienne TWA se contentait de JDK 17 ; ce n'est plus le cas ici.

## Installer l'APK sur un téléphone

L'APK n'est pas signé par le Play Store : Android le traite donc comme une
application « de source inconnue », ce qui demande une autorisation explicite.

1. Copier `android/ardoise.apk` sur le téléphone (câble USB, ou en l'envoyant
   par un moyen quelconque) — ou le télécharger directement depuis
   <https://notreardoise.fr/ardoise.apk>.
2. L'ouvrir depuis le gestionnaire de fichiers.
3. Android demande l'autorisation d'installer depuis cette application-là
   (le gestionnaire de fichiers, ou le navigateur). L'accorder.

## Et le Play Store ?

Rien de ce qui précède n'en dépend : l'APK s'installe à la main. Publier
demanderait un compte développeur Google (25 $ une fois), un `.aab` plutôt
qu'un `.apk` (`gradlew bundleRelease`), des fiches, des captures et un
formulaire de confidentialité.

Attention à un piège si ce jour arrive : Google exigerait alors de gérer la
clé de signature via Play App Signing, ce qui **change l'empreinte** vue par
les appareils.

## Publier une mise à jour

`versionCode`, dans `apps/web/android/app/build.gradle`, doit **augmenter** à
chaque APK diffusé, sinon Android refuse l'installation par-dessus la version
en place. `versionName` est la version lisible, affichée dans les réglages du
téléphone — à reporter aussi dans `apps/web/src/lib/apk.ts` (voir ce fichier :
rien ne relie les deux automatiquement).

La clé de signature ne change pas d'une version à l'autre.

## Diffusion par le site

L'APK est copié dans `apps/web/static/ardoise.apk` : il entre donc dans
l'image web et se redéploie avec elle, sans dépôt de binaires à part ni
recopie manuelle sur le serveur après un rebuild.

Deux pièges déjà traités côté site, à ne pas réintroduire :

- le service worker doit **exclure** `.apk` de son repli de navigation,
  sinon le téléchargement rend la coquille HTML sous le nom du fichier, et
  Android refuse d'installer ;
- Caddy doit servir le fichier en `application/vnd.android.package-archive`,
  et ne pas le regzipper.
