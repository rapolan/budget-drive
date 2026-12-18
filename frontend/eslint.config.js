// ESLint flat config (ESLint 10, typescript-eslint 8). Replaces .eslintrc.json
// with the same rule set: eslint:recommended + typescript-eslint recommended
// + the two react-hooks rules of the old plugin:react-hooks/recommended, plus
// the overrides below. Lints TypeScript only (the old `--ext ts,tsx`).
import js from '@eslint/js';
import tseslint from '@typescript-eslint/eslint-plugin';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

export default [
  { ignores: ['dist/**', 'node_modules/**', '**/*.js', '**/*.cjs', '**/*.mjs'] },
  { ...js.configs.recommended, files: ['**/*.{ts,tsx}'] },
  ...tseslint.configs['flat/recommended'],
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    languageOptions: {
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    rules: {
      // plugin:react-hooks/recommended as of eslint-plugin-react-hooks 4.x.
      // 7.x's recommended set adds the React Compiler rules; not adopted here.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-console': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // The ESLint 8 / typescript-eslint 6 default; 8 changed it to 'all'.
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
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    // Ambient declarations (e.g. `interface ImportMeta` in env.d.ts) merge
    // into globals; typescript-eslint 8 reports them as unused, 6 did not.
    files: ['**/*.d.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },
];
