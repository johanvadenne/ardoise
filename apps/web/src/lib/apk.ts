/**
 * L'APK Android, servi par le site lui-même.
 *
 * Le fichier vit dans `static/`, donc il entre dans l'image web et se
 * redéploie avec elle : pas de dépôt de binaires à part, rien à recopier à la
 * main sur le serveur après un rebuild.
 *
 * **À tenir à jour avec `android/construire-apk.sh`.** Rien ne relie
 * automatiquement les deux : construire un APK sans reporter la version ici
 * afficherait un numéro faux sur la page de téléchargement.
 */
export const APK_VERSION = '1.0.1';
export const APK_URL = '/ardoise.apk';
