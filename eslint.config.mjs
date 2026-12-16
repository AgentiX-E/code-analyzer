import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import importPlugin from 'eslint-plugin-import';
import prettierConfig from 'eslint-config-prettier';

export default tseslint.config(
  // Base recommended configs
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  importPlugin.flatConfigs.recommended,
  importPlugin.flatConfigs.typescript,
  prettierConfig,

  // Global settings
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          // Bounded, and deliberately not a directory glob: the project service rejects a pattern that
          // matches many files, and the previous `**/__tests__/**` matched enough of them to make every
          // file in the repository a parsing error. The suites are handled by disabling the type-aware
          // rules for them, below.
          allowDefaultProject: ['*.cjs', '*.mjs'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    // **No resolver, and that is the point.** `import/order` asks the resolver what a specifier is, and in a pnpm
    // workspace with `dist/` present a path like `@code-analyzer/intelligence` resolves to a sibling directory and is
    // reclassified from external to internal. **The ordering rule then demands one thing on a machine that has built
    // and another on a machine that has not**, which the ratchet in `scripts/lint-per-file.js` reads as a file that
    // "got worse" when nothing changed. `import/no-unresolved` is already off for the same reason; leaving the
    // resolver wired for `import/order` alone kept the dependency alive one rule down.
    settings: {},
  },

  // Production code rules
  {
    rules: {
      // Allow _ prefix for unused
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],

      // Module resolution in a pnpm workspace is what the typecheck ratchet enforces, and it is the
      // authoritative gate for it. Here the resolver reads each dependency's built entry points, so its
      // verdict changes with whether the workspace has been built — which the lint gate must not depend
      // on. Measured on CI it produced an `Unable to resolve '@code-analyzer/shared'` family that does
      // not exist once the packages are built.
      'import/no-unresolved': 'off',

      // Console only for warn/error
      'no-console': ['error', { allow: ['warn', 'error'] }],

      // Import ordering
      'import/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index'], 'type'],
          'newlines-between': 'always',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],

      // No any in production
      '@typescript-eslint/no-explicit-any': 'error',

      // The type-aware rules that used to live here are gone with the type-aware base: they depend on
      // a fully built workspace, which is what made the gate's numbers move between machines.
      '@typescript-eslint/require-await': 'off',
    },
  },

  // Stub/pipeline phase files: async methods may not await (placeholder implementations)
  {
    files: ['**/pipeline/phases.ts', '**/phases.ts'],
    rules: {
      '@typescript-eslint/require-await': 'off',
    },
  },

  // Test files: relaxed rules.
  //
  // The suites belong to `tsconfig.tests.json`, not to a package project, so the project service is
  // told where to find them. `defaultProject` is that mechanism; unlike `allowDefaultProject` it has
  // no cap on the number of files it covers, which is why the suites are handled here.
  // **The package test directories get an explicit `project`, because `defaultProject` is not enough for them.**
  // **`defaultProject` applies only when a file belongs to no other project**, and **`packages/*/src/__tests__` does
  // have a nearer config** - `packages/*/tsconfig.json` - **whose `exclude` list omits the suites.** **So the file
  // was claimed by a project that does not contain it, and typed linting reported that as a parse error.** Three
  // files surfaced it; **the pattern is what makes all of them work.**
  {
    languageOptions: {
      parserOptions: {
        // **`projectService` has to be off for `project` to mean anything** - the config system itself says so:
        // *"Enabling `project` does nothing when `projectService` is enabled."* **The two are alternatives, and this
        // block chooses the explicit one because `defaultProject` cannot reach these files.**
        projectService: false,
        project: ['./tsconfig.tests.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    // **A root-level `.ts` is enrolled by name, because enrolling `scripts/**` wholesale also enrolled two files
    // that had never been compiled and carry their own defects** - one of which (`nodeVersion` passing the `node:os`
    // function into a `string` field) is fixed here; the other is a separate audit.
    files: [
      'packages/*/src/__tests__/**/*.ts',
      'tests/**/*.ts',
      'scripts/feature-matrix.ts',
      'scripts/cross-repo-matrix.ts',
      'scripts/multirepo-qa.ts',
      'scripts/multirepo-paraphrase.ts',
      'scripts/lib/multirepo-harness.ts',
      'scripts/owasp-benchmark.ts',
      'scripts/lca-merge.ts',
      // **The child process the bug-localisation harness supervises**, enrolled for the same reason as the merge beside
      // it: a script that runs only inside a killed process is a script no `tsc` gate would otherwise see.
      'scripts/lca-instance.ts',
      'scripts/architecture-explorer-fidelity.ts',
      'scripts/architecture-browser-gate.ts',
    ],
  },
  {
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: ['./packages/web/tsconfig.test.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    files: ['packages/web/src/__tests__/**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      'no-console': 'off',
      '@typescript-eslint/no-unnecessary-condition': 'off',
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/no-base-to-string': 'off',
    },
  },
  {
    languageOptions: {
      parserOptions: {
        projectService: { defaultProject: 'tsconfig.tests.json' },
      },
    },
    // **The package test directories are handled by the block above and must not be matched again here**, because
    // **two matching blocks are not merged - the later `parserOptions` wins**, and **the later one re-enables
    // `projectService`, which makes the earlier `project` inert again.** **Mutually exclusive `files` is what makes
    // the explicit project survive.**
    ignores: ['packages/*/src/__tests__/**'],
    files: [
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.spec.ts',
      '**/*.spec.tsx',
      'tests/**/*.ts',
      'tests/**/*.tsx',
      '**/__tests__/**/*.ts',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      'no-console': 'off',
      '@typescript-eslint/no-unnecessary-condition': 'off',
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/no-base-to-string': 'off',
    },
  },

  // Config and script files: relaxed
  {
    files: ['*.config.{js,mjs,ts}', 'scripts/**/*.{js,mjs,ts}', 'vitest.*.config.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      'no-console': 'off',
    },
  },

  // Ignore build artifacts
  {
    // Root-relative patterns match only the repository root, so nested build output was being linted.
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/.turbo/**',
      '**/coverage/**',
      '**/*.tsbuildinfo',
      'pnpm-lock.yaml',
      // **A fixture is the subject of the analysis, not code of this product.** These files are read by the parsers
      // under test, they are written in the shapes this repository wants to measure - a prototype assignment, an
      // object literal method, a class declared inside a test - and they are enrolled in no TypeScript project, so a
      // typed lint rule cannot even parse them. Linting them would grade the ruler by the thing it measures.
      'packages/*/src/__tests__/fixtures/**',
      'packages/*/src/languages/__tests__/fixtures/**',
    ],
  },
);
