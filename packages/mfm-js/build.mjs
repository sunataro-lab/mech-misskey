// mfm-js（misskey-dev/mfm.js v0.28.0 を取り込んだもの）の組み立て。
// 上流は tsdown だが、ワークスペースに既にある esbuild と tsc で同じ形（mjs / cjs / d.ts）を出す。
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const dirname = import.meta.dirname;
const require = createRequire(import.meta.url);

fs.rmSync(`${dirname}/built`, { recursive: true, force: true });

const common = {
	entryPoints: [`${dirname}/src/index.ts`],
	bundle: true,
	platform: 'neutral',
	target: 'es2022',
	// 依存（@misskey-dev/emoji-data）は束ねない
	packages: 'external',
	logLevel: 'warning',
};

await build({ ...common, format: 'esm', outfile: `${dirname}/built/index.mjs` });
await build({ ...common, format: 'cjs', outfile: `${dirname}/built/index.cjs` });

// 型の宣言（built/*.d.ts）
const tsc = require.resolve('typescript/bin/tsc');
execFileSync(process.execPath, [tsc, '-p', `${dirname}/tsconfig.json`, '--emitDeclarationOnly'], { stdio: 'inherit' });

console.log('[mfm-js] build succeeded.');
