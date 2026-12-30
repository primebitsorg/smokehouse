import { defineConfig } from 'tsdown';

const esmExtensions = { js: '.js', dts: '.d.ts' };
const cjsExtensions = { js: '.cjs', dts: '.d.cts' };

export default defineConfig([
	{
		entry: { index: 'src/index.ts' },
		format: ['esm', 'cjs'],
		platform: 'node',
		target: 'node22',
		outDir: 'dist',
		fixedExtension: false,
		outExtensions: ({ format }) => (format === 'cjs' ? cjsExtensions : esmExtensions),
		// ESM-only dependencies (execa, strip-ansi, tar) are inlined instead of
		// left external: Node's require(esm) namespace differs from bundler
		// ESM-to-CJS interop, so an external ESM dependency breaks the CJS entry.
		deps: {
			alwaysBundle: ['execa', 'strip-ansi', 'tar'],
		},
		dts: {
			entry: ['src/index.ts'],
			resolver: 'tsc',
		},
	},
	{
		entry: { cli: 'src/cli/cli.ts' },
		format: ['esm'],
		platform: 'node',
		target: 'node22',
		outDir: 'dist',
		fixedExtension: false,
		outExtensions: () => ({ js: '.js' }),
		dts: false,
	},
	{
		entry: { reaper: 'src/session/reaper-entry.ts' },
		format: ['esm'],
		platform: 'node',
		target: 'node22',
		outDir: 'dist',
		fixedExtension: false,
		outExtensions: () => ({ js: '.js' }),
		dts: false,
	},
]);
