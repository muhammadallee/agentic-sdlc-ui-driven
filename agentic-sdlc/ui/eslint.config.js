import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      // The UI talks to the engine only through the HTTP API.
      'no-restricted-imports': ['error', { patterns: [{ group: ['@agentic-sdlc/*', '../../engine/*', '../../api/*'], message: 'The UI must only use the HTTP API.' }] }],
    },
  },
  { files: ['test/**'], rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },
);
