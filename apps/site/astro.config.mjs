import { defineConfig } from 'astro/config';

// Site vitrine : Astro statique, hébergement mutualisé, projet séparé de
// l'application (section 9 du doc produit) — aucune fonctionnalité côté
// serveur ici, uniquement du HTML/CSS statique généré au build.
export default defineConfig({
  output: 'static',
  // [À REMPLIR] — le vrai nom de domaine une fois réservé ; seul le sitemap
  // et les balises canoniques en dépendent, le site fonctionne sans.
  site: 'https://zero.example',
});
