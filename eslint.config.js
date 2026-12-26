import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';

export default ts.config(
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs['flat/recommended'],
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        // Vite build-time injected constant (see vite.config.ts)
        __GIT_COMMIT__: 'readonly'
      }
    }
  },
  {
    files: ['**/*.svelte'],
    languageOptions: {
      parser: svelte.parser,
      parserOptions: {
        parser: ts.parser
      }
    },
    rules: {
      'svelte/indent': ['error', { indent: 2 }],
      'svelte/no-trailing-spaces': 'error',
      // Deprecated Svelte syntax (5.62+): {@const} and class: directives.
      // valid-compile reports any compiler warning as a lint error.
      'svelte/no-at-const-tags': 'error',
      'svelte/valid-compile': 'error',
    }
  },
  {
    files: ['**/*.ts'],
    rules: {
      indent: ['error', 4],
      'no-tabs': 'error',
    }
  },
  {
    // Fixed sleeps are the main source of E2E flakiness: too short on a loaded machine,
    // still blind to the real condition on a fast one. Wait for the state the test
    // actually depends on.
    files: ['src-svelte/e2e/specs/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='waitForTimeout']",
          message:
            'No fixed sleeps in E2E specs. Wait for the real condition: e2e/helpers/waits.ts has waitForChatSettled, waitForRowCount, waitForUnreadAtLeast, waitForNoUnread, waitForSizeStable and waitForBotNickApplied; expect.poll covers anything else. A genuinely time-based wait (IRC pacing, a product timing window) needs an eslint-disable saying what it paces.',
        },
      ],
    },
  },
  {
    // A frame document is assembled in one place only: scriptFrameDoc() in
    // lib/utils/urlEmbeds.ts. The TikTok callback in lib/utils/tiktokEmbed.ts is
    // the one exception, and its sandbox is pinned by a test. PluginEmbed only
    // assigns what scriptFrameDoc() returns. Everywhere else, assembling a frame
    // document or interpolating a variable into innerHTML is the bug this rule
    // exists to stop. A negated glob inside `files` does not exclude anything in
    // eslint 10, so the exemptions go in `ignores`.
    files: ['src-svelte/src/**/*.ts', 'src-svelte/src/**/*.svelte'],
    ignores: [
      'src-svelte/src/lib/utils/urlEmbeds.ts',
      'src-svelte/src/lib/utils/tiktokEmbed.ts',
      'src-svelte/src/components/PluginEmbed.svelte',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "AssignmentExpression[left.property.name='srcdoc']",
          message:
            'Frame documents are assembled by scriptFrameDoc() in lib/utils/urlEmbeds.ts (the TikTok callback in lib/utils/tiktokEmbed.ts is the exception, and its sandbox is pinned by a test). Pass a URL, not a document.',
        },
        {
          selector: "CallExpression[callee.property.name='setAttribute'][arguments.0.value='srcdoc']",
          message:
            'Frame documents are assembled by scriptFrameDoc() in lib/utils/urlEmbeds.ts, never by setAttribute. Pass a URL, not a document.',
        },
        {
          selector: "AssignmentExpression[left.type='MemberExpression'][left.computed=true][left.property.value='srcdoc']",
          message:
            'Frame documents are assembled by scriptFrameDoc() in lib/utils/urlEmbeds.ts, never by a computed write. Pass a URL, not a document.',
        },
        {
          selector:
            ":matches(AssignmentExpression[left.property.name='innerHTML'], AssignmentExpression[left.property.name='outerHTML']):matches([right.type='TemplateLiteral'], [right.type='BinaryExpression'])",
          message:
            'Do not interpolate or concatenate into innerHTML. Build elements with the DOM API; message text goes through the LinkifiedText component.',
        },
        {
          selector:
            "CallExpression[callee.property.name='insertAdjacentHTML']:matches([arguments.1.type='TemplateLiteral'], [arguments.1.type='BinaryExpression'])",
          message:
            'Do not interpolate or concatenate into insertAdjacentHTML. Build elements with the DOM API; message text goes through the LinkifiedText component.',
        },
        {
          selector: "CallExpression[callee.object.name='document'][callee.property.name='write']",
          message:
            'document.write() belongs to embed scripts running inside a sandboxed srcdoc frame. Application code does not call it.',
        },
      ],
    },
  },
  {
    files: ['src-svelte/**/*.test.ts', 'src-svelte/e2e/**/*.ts', 'src-svelte/test/**/*'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-this-alias': 'off',
      'no-control-regex': 'off',
      'no-useless-escape': 'off',
      'no-empty': 'warn'
    }
  },
  {
    ignores: ['build/', '.svelte-kit/', 'src-svelte/src/lib/weechat.js']
  }
);
