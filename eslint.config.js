import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/.svelte-kit/**',
      '**/.astro/**',
      '**/node_modules/**',
      // Le site compilé, recopié tel quel par Capacitor à chaque
      // `cap sync android` — du code engendré, pas des sources.
      'apps/web/android/app/src/main/assets/public/**',
    ],
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // Outils d'exploitation, lancés à la main dans le conteneur : CommonJS et
    // globals Node, que la configuration par défaut du dépôt ne suppose pas.
    files: ['infra/**/*.cjs'],
    languageOptions: {
      globals: { process: 'readonly', require: 'readonly', module: 'writable', console: 'readonly' },
    },
    rules: {
      // `.cjs` veut dire CommonJS : `require` y est le mécanisme d'import, pas
      // un oubli de modernisation.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    // Scripts qui tournent sous Node, pas dans le navigateur ni dans un
    // service worker : `console`, `process`, et les globals que Node 18+
    // expose sans import (`fetch`, `Request`, `Response`, `URL`).
    files: ['apps/web/scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        URL: 'readonly',
        Request: 'readonly',
        Response: 'readonly',
      },
    },
  },
);
