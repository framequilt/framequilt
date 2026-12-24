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
  group: ['react-*', '@react-*/*', 'scheduler', 'i18next', 'i18next/*', 'lucide-react', 'lucide-react/*'],
  message: 'The render engine stays framework-free so preview and export share it.',
};
const stateLibraries = { group: uiLibraries.group, message: 'Editor state stays framework-free so it can be tested and driven without a view.' };

const literalMessage = 'Put user-visible text in src/shared/locales/en.json and render it with t().';
const textAttributes = '/^(aria-label|aria-description|aria-roledescription|aria-placeholder|aria-valuetext|title|alt|placeholder|label)$/';

export default defineConfig(
  globalIgnores(['out/', 'release/', 'test-results/', 'playwright-report/', 'tests/render/dist/']),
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
    files: ['src/renderer/**/*.tsx'],
    rules: {
      // User-visible text comes from the string catalog through t(), never from a literal.
      'no-restricted-syntax': [
        'error',
        { selector: 'JSXText[value=/\\S/]', message: literalMessage },
        { selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > Literal[value=/\\S/]', message: literalMessage },
        {
          selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > TemplateLiteral > TemplateElement[value.raw=/\\S/]',
          message: literalMessage,
        },
        { selector: `JSXAttribute[name.name=${textAttributes}] > Literal`, message: literalMessage },
        { selector: `JSXAttribute[name.name=${textAttributes}] > JSXExpressionContainer > :matches(Literal, TemplateLiteral)`, message: literalMessage },
      ],
    },
  },
  {
    files: ['src/renderer/engine/**'],
    rules: {
      'no-restricted-imports': ['error', { paths: [electron], patterns: [...nodeBuiltins, react, uiLibraries] }],
    },
  },
  {
    files: ['src/renderer/state/**'],
    rules: { 'no-restricted-imports': ['error', { paths: [electron], patterns: [...nodeBuiltins, react, stateLibraries] }] },
  },
  {
    files: ['src/shared/**'],
    rules: { 'no-restricted-imports': ['error', { paths: [electron], patterns: [...nodeBuiltins, react, uiLibraries] }] },
  },
);
