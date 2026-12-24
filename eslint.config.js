import { builtinModules } from 'node:module';
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

const electron = { name: 'electron', message: 'Reach the main process through window.framequilt.' };
const nodeBuiltins = [
  { group: ['node:*'], message: 'Node built-ins are not available here.' },
  { group: builtinModules.flatMap((name) => [name, `${name}/*`]), message: 'Node built-ins are not available here.' },
];
const react = { group: ['react', 'react/*', 'react-dom', 'react-dom/*'], message: 'This code must not depend on React.' };
const uiLibraries = {
  group: ['react-*', '@react-*/*', 'scheduler'],
  message: 'The render engine stays framework-free so preview and export share it.',
};

export default defineConfig(
  globalIgnores(['out/', 'release/', 'test-results/', 'playwright-report/']),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ['**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ['src/renderer/**'],
    rules: { 'no-restricted-imports': ['error', { paths: [electron], patterns: nodeBuiltins }] },
  },
  {
    files: ['src/renderer/engine/**'],
    rules: {
      'no-restricted-imports': ['error', { paths: [electron], patterns: [...nodeBuiltins, react, uiLibraries] }],
    },
  },
  {
    files: ['src/shared/**'],
    rules: { 'no-restricted-imports': ['error', { paths: [electron], patterns: [...nodeBuiltins, react] }] },
  },
);
