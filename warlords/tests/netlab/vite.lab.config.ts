import { defineConfig } from 'vite';
// builds one lab program against the tree it lies in: LAB_ENTRY=host|client vite build -c tests/netlab/vite.lab.config.ts
const entry = process.env.LAB_ENTRY ?? 'host';
export default defineConfig({
  publicDir: false,
  logLevel: 'warn',
  define: { __SGWL_COMPAT__: 'null' },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: `tests/netlab/${entry}.ts`,
    outDir: process.env.LAB_OUT ?? '.netlab',
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    copyPublicDir: false,
    rolldownOptions: { output: { format: 'es', entryFileNames: `${entry}.mjs`, codeSplitting: false } },
  },
});
