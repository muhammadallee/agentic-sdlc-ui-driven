import tseslint from 'typescript-eslint';

export default tseslint.config(
  ...tseslint.configs.strict,
  {
    files: ['src/**/*.ts'],
    rules: {
      // The engine is the bottom layer: it must not know about the API or the UI.
      'no-restricted-imports': ['error', {
        patterns: ['@agentic-sdlc/api', '@agentic-sdlc/api/*', '@agentic-sdlc/ui', '@agentic-sdlc/ui/*', '**/api/src/**', '**/ui/src/**'],
      }],
    },
  },
  { files: ['test/**'], rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },
);
