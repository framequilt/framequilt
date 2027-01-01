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

const joinedMessage = 'Give the whole sentence one string of src/shared/locales/en.json, with placeholders for what changes.';
const numberMessage = 'Show numbers through t() or formatNumber(), so they follow the language.';
const literalMessage = 'Put user-visible text in src/shared/locales/en.json and render it with t().';
const textAttributes = '/^(aria-label|aria-description|aria-roledescription|aria-placeholder|aria-valuetext|title|alt|placeholder|label)$/';

const choice = ':matches(ConditionalExpression, LogicalExpression)';
// The log and thrown errors speak to developers.
const notForDevelopers = ':not(CallExpression[callee.object.name=/^(console|log)$/] *):not(NewExpression[callee.name=/Error$/] *)';
// A schema is read by its validator, and a font family is the name of a font in every language.
const notData = ':not(TSSatisfiesExpression[typeAnnotation.typeName.name="SchemaObject"] *):not(Property[key.name="fontFamily"] > *)';

// Text made in code, wherever it is made. The brand name is the same in every language, and accelerators and aria-keyshortcuts have fixed key names.
const textInCode = [
  {
    selector: `Property[key.name=/^(label|title|message|detail|text|name|buttonLabel|sublabel|toolTip|placeholder)$/] > :matches(Literal[value=/^(?!Framequilt$|CmdOrCtrl\\b)[A-Z]/], TemplateLiteral[quasis.0.value.raw=/^[A-Z]/])${notData}`,
    message: literalMessage,
  },
  // A capital and a second word read as a sentence or a name.
  {
    selector: `:matches(Literal[value=/^[A-Z][^ ]* .*[a-z]/], TemplateLiteral[quasis.0.value.raw=/^[A-Z][^ ]* /]):not(ImportDeclaration > *)${notForDevelopers}${notData}`,
    message: literalMessage,
  },
  { selector: `${choice} > Literal[value=/^(?!(Framequilt|Meta|Control)$)[A-Z][a-z]/]${notForDevelopers}`, message: literalMessage },
  { selector: 'CallExpression[callee.name=/^set[A-Z]/] > Literal[value=/^[A-Z][a-z]/]', message: literalMessage },
  { selector: `TemplateLiteral[quasis.0.value.raw=""]${notForDevelopers} > TemplateElement[value.raw=/^ ([A-Za-z]{3,}|of)\\b/]`, message: literalMessage },
  // The words on the keys differ between languages. Alt and Shift are also values of event.key.
  { selector: 'Literal[value=/^(Ctrl|Del|Esc)$/], Literal[value=/^(Alt|Shift)$/]:not(BinaryExpression > *):not(SwitchCase > *)', message: literalMessage },
  // Languages with cases or genders need another form of a word inside a sentence.
  { selector: 'CallExpression[callee.name="t"] > ObjectExpression CallExpression[callee.name="t"]', message: joinedMessage },
  { selector: 'CallExpression[callee.name=/^(announce|notify)$/] > :matches(Literal, TemplateLiteral)', message: literalMessage },
  { selector: 'TemplateLiteral > CallExpression[callee.name="t"], BinaryExpression[operator="+"] > CallExpression[callee.name="t"]', message: joinedMessage },
  { selector: 'TemplateLiteral > :matches(Identifier[name="unit"], MemberExpression[property.name="unit"])', message: joinedMessage },
  { selector: 'CallExpression[callee.property.name="join"] > Literal[value=/^[.!?] $/]', message: joinedMessage },
  { selector: 'CallExpression[callee.name=/^(announce|notify)$/] CallExpression[callee.property.name="join"]', message: joinedMessage },
  { selector: 'CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/]', message: 'Format numbers and dates with Intl in the language of the app.' },
];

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
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    // Names of bundled fonts are data; what a pack check finds is for the pack's author.
    ignores: ['src/renderer/assets/**', 'src/shared/csp.ts', 'src/shared/pack-rules.ts', 'src/shared/*/validate.ts'],
    rules: { 'no-restricted-syntax': ['error', ...textInCode] },
  },
  {
    files: ['src/renderer/**/*.tsx'],
    rules: {
      // User-visible text comes from the string catalog through t(), never from a literal.
      'no-restricted-syntax': [
        'error',
        ...textInCode,
        { selector: 'JSXText[value=/\\S/]', message: literalMessage },
        { selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > Literal[value=/\\S/]', message: literalMessage },
        {
          selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > TemplateLiteral > TemplateElement[value.raw=/\\S/]',
          message: literalMessage,
        },
        {
          selector: `:matches(:matches(JSXElement, JSXFragment), JSXAttribute[name.name=${textAttributes}]) > JSXExpressionContainer > :matches(${choice}, ${choice} > ${choice}) > :matches(Literal[value=/\\S/], TemplateLiteral:has(> TemplateElement[value.raw=/[A-Za-z]/]))`,
          message: literalMessage,
        },
        { selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > CallExpression[callee.property.name="join"]', message: joinedMessage },
        { selector: ':matches(JSXElement, JSXFragment) > JSXExpressionContainer > BinaryExpression[operator=/^[-+*%\\/]$/]', message: numberMessage },
        { selector: `JSXAttribute[name.name=${textAttributes}] > Literal`, message: literalMessage },
        { selector: `JSXAttribute[name.name=${textAttributes}] > JSXExpressionContainer > :matches(Literal, TemplateLiteral)`, message: literalMessage },
        { selector: `JSXAttribute[name.name=${textAttributes}] CallExpression[callee.property.name="join"]`, message: joinedMessage },
        { selector: `:matches(JSXElement > JSXExpressionContainer, JSXAttribute[name.name=${textAttributes}] > JSXExpressionContainer) > CallExpression:matches([callee.name="String"], [callee.property.name="toFixed"])`, message: numberMessage },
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
