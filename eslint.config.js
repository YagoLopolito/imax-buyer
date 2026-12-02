import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['node_modules', 'dist', 'web/dist', 'tests/fixtures'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['web/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // Userscript (JS plano, corre en el navegador; `module` sólo existe en los tests)
    files: ['web/public/*.user.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.browser, ...globals.greasemonkey, module: 'readonly' },
    },
  },
);
