import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'test-results', 'playwright-report'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Dependency architecture: only src/api may use the transport. Components go through the typed gateway client.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/api/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['**/api/transport', '**/api/transport.*'], message: 'Use the typed gateway client in src/api/client.' }] }],
    },
  },
);
