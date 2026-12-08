import { defineConfig, globalIgnores } from 'eslint/config';
import vitals from 'eslint-config-next/core-web-vitals';
import typescript from 'eslint-config-next/typescript';

export default defineConfig([
    ...vitals,
    ...typescript,
    {
        languageOptions: { parserOptions: { projectService: true } },
        rules: {
            '@typescript-eslint/no-non-null-assertion': 'error',
            '@typescript-eslint/switch-exhaustiveness-check': 'error',
            // React Compiler rules flagging patterns that predate this config (effects that sync state, impure reads in render);
            // the `<a href="/" target="_top">` links must be real navigations out of the embed iframe.
            'react-hooks/purity': 'off',
            'react-hooks/refs': 'off',
            'react-hooks/set-state-in-effect': 'off',
            '@next/next/no-html-link-for-pages': 'off',
        },
    },
    globalIgnores(['.next/**', 'next-env.d.ts', 'eslint.config.mjs']),
]);
