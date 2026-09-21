import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    ignores: ['**/dist/**', '**/build/**', '**/.svelte-kit/**', '**/.astro/**', '**/node_modules/**'],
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
);
