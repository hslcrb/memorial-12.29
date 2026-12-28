import { mkdirSync, writeFileSync } from 'node:fs';
import { build } from 'vite';

export async function bundleWorker() {
  const { output } = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    build: {
      ssr: 'worker/production.js',
      write: false,
      minify: false,
      rolldownOptions: {
        external: ['cloudflare:workers'],
        output: { format: 'es' },
      },
    },
  });
  const [chunk] = output;
  if (output.length !== 1 || chunk.type !== 'chunk' || chunk.dynamicImports.length
    || chunk.imports.some((name) => name !== 'cloudflare:workers')
    || !chunk.exports.includes('MemorialRibbons') || !chunk.exports.includes('default')) {
    throw new Error('Expected one Worker module exporting MemorialRibbons and default');
  }
  return chunk.code;
}

if (import.meta.main) {
  const code = await bundleWorker();
  mkdirSync('.cache', { recursive: true });
  writeFileSync('.cache/worker.js', code);
}
