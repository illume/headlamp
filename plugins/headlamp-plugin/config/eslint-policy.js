/*
 * Copyright 2026 The Kubernetes Authors
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

module.exports = {
  extends: ['@headlamp-k8s', 'prettier', 'plugin:jsx-a11y/recommended'],
  plugins: ['eslint-comments', 'check-file'],
  rules: {
    'no-console': 'error',
    'no-debugger': 'error',
    'prefer-arrow-callback': [
      'error',
      {
        allowNamedFunctions: true,
        allowUnboundThis: true,
      },
    ],
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
    'react/jsx-filename-extension': ['error', { extensions: ['.jsx', '.tsx'] }],
    'eslint-comments/no-unlimited-disable': 'error',
    'eslint-comments/no-unused-disable': 'error',
    'eslint-comments/require-description': ['error', { ignore: [] }],
    'check-file/filename-blocklist': [
      'error',
      {
        '**/*.spec.js': '*.test.js',
        '**/*.spec.jsx': '*.test.jsx',
        '**/*.spec.ts': '*.test.ts',
        '**/*.spec.tsx': '*.test.tsx',
      },
    ],
  },
  overrides: [
    {
      files: ['**/*.{test,spec}.{js,jsx,ts,tsx}', '**/*.stories.{js,jsx,ts,tsx}'],
      rules: {
        'no-console': 'off',
      },
    },
  ],
};
