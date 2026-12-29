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
		dts: {
			entry: ['src/index.ts'],
			resolver: 'tsc',
		},
	},
	{
		entry: { cli: 'src/cli.ts' },
		format: ['esm'],
		platform: 'node',
		target: 'node22',
		outDir: 'dist',
		fixedExtension: false,
		outExtensions: () => ({ js: '.js' }),
		dts: false,
	},
	{
		entry: { reaper: 'src/reaper-entry.ts' },
		format: ['esm'],
		platform: 'node',
		target: 'node22',
		outDir: 'dist',
		fixedExtension: false,
		outExtensions: () => ({ js: '.js' }),
		dts: false,
	},
]);
