// ESLint flat config (ESLint 10, typescript-eslint 8). Replaces .eslintrc.json
// with the same rule set: eslint:recommended + typescript-eslint recommended,
// plus the overrides below. Lints TypeScript only (the old `--ext .ts`).
const js = require('@eslint/js');
const tseslint = require('@typescript-eslint/eslint-plugin');

module.exports = [
  { ignores: ['dist/**', 'node_modules/**', '**/*.js', '**/*.cjs', '**/*.mjs'] },
  {
    linterOptions: {
      // ESLint 8 did not report unused eslint-disable comments here.
      reportUnusedDisableDirectives: 'off',
    },
  },
  { ...js.configs.recommended, files: ['**/*.ts'] },
  ...tseslint.configs['flat/recommended'],
  {
    files: ['**/*.ts'],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // The ESLint 8 / typescript-eslint 7 default; 8 changed it to 'all'.
          caughtErrors: 'none',
        },
      ],
      // typescript-eslint 8 replaced no-var-requires with the stricter
      // no-require-imports in `recommended`; keep the old rule.
      '@typescript-eslint/no-require-imports': 'off',
      '@typescript-eslint/no-var-requires': 'error',
      // New in ESLint 10's eslint:recommended; not adopted in the upgrade
      // (their current hits are listed in docs/ARCHITECTURE.md §85).
      'no-useless-assignment': 'off',
      'preserve-caught-error': 'off',
    },
  },
];
