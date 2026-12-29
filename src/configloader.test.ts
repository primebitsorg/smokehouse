import { describe, expect, it } from 'vitest';

import { createMemfsFs } from './__tests__/fakes.js';
import {
	defineConfig,
	type SmokeConfigFactory,
	type SmokeConfigInput,
} from './config.js';
import { ConfigError } from './errors.js';
import {
	CONFIG_CANDIDATE_NAMES,
	CONFIG_EXTENSIONS,
	discoverConfigFile,
	loadSmokehouseConfig,
	type ConfigModuleLoader,
} from './configloader.js';

const YAML_MANIFEST = `tasks:
  - name: yaml
    run: echo yaml
`;

const JSON_MANIFEST = JSON.stringify({
	tasks: [{ name: 'json', run: 'echo json' }],
});

const TASK_CONFIG = {
	tasks: [{ name: 'module', run: 'echo module' }],
};

const createFakeLoader = (
	loaded: unknown,
	calls: string[] = [],
): ConfigModuleLoader => {
	return async (filePath) => {
		calls.push(filePath);
		return loaded;
	};
};

describe('discoverConfigFile', () => {
	it('uses the exact extension order and reports ignored candidates', async () => {
		const files = Object.fromEntries(
			CONFIG_CANDIDATE_NAMES.map((name) => [`/src/${name}`, '']),
		);
		const { fs } = createMemfsFs(files);

		const discovered = await discoverConfigFile(fs, '/src');

		expect(CONFIG_EXTENSIONS).toEqual([
			'.mts',
			'.ts',
			'.cts',
			'.mjs',
			'.js',
			'.cjs',
			'.yml',
			'.json',
		]);
		expect(discovered.path).toBe('/src/smokehouse.mts');
		expect(discovered.ignored).toEqual(
			CONFIG_CANDIDATE_NAMES.slice(1),
		);
	});

	it('prefers TS over JS over YAML over JSON and keeps order within groups', async () => {
		const cases: Array<[string[], string, string[]]> = [
			[
				['smokehouse.json', 'smokehouse.cjs'],
				'/src/smokehouse.cjs',
				['smokehouse.json'],
			],
			[
				['smokehouse.yml', 'smokehouse.ts'],
				'/src/smokehouse.ts',
				['smokehouse.yml'],
			],
			[
				['smokehouse.cts', 'smokehouse.mts'],
				'/src/smokehouse.mts',
				['smokehouse.cts'],
			],
			[
				['smokehouse.ts', 'smokehouse.cts'],
				'/src/smokehouse.ts',
				['smokehouse.cts'],
			],
			[
				['smokehouse.cjs', 'smokehouse.js', 'smokehouse.mjs'],
				'/src/smokehouse.mjs',
				['smokehouse.js', 'smokehouse.cjs'],
			],
			[
				['smokehouse.js', 'smokehouse.cjs'],
				'/src/smokehouse.js',
				['smokehouse.cjs'],
			],
		];
		for (const [present, selected, ignored] of cases) {
			const { fs } = createMemfsFs(
				Object.fromEntries(present.map((name) => [`/src/${name}`, ''])),
			);
			const discovered = await discoverConfigFile(fs, '/src');
			expect(discovered.path).toBe(selected);
			expect(discovered.ignored).toEqual(ignored);
		}
	});

	it('reports no file and lists searched names when loading without a config', async () => {
		const { fs } = createMemfsFs({});

		await expect(discoverConfigFile(fs, '/src')).resolves.toEqual({
			path: null,
			ignored: [],
		});
		const caught = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		const message = caught instanceof Error ? caught.message : '';
		expect(message).toContain('no config file found in /src');
		expect(message).toContain(
			`searched: ${CONFIG_CANDIDATE_NAMES.join(', ')}`,
		);
		expect(message).toContain(
			'run `smokehouse init` to create one or pass --config <path>',
		);
	});
});

describe('loadSmokehouseConfig — YAML, JSON and explicit paths', () => {
	it('loads explicit JSON and YAML files, bypassing discovery and reporting no ignored files', async () => {
		const { fs } = createMemfsFs({
			'/src/smokehouse.yml': YAML_MANIFEST,
			'/src/smokehouse.json': JSON_MANIFEST,
			'/other/custom.yml': YAML_MANIFEST,
		});
		const json = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.json',
		});
		expect(json.format).toBe('json');
		expect(json.path).toBe('/src/smokehouse.json');
		expect(json.ignored).toEqual([]);
		expect(json.config.tasks.map((task) => task.name)).toEqual(['json']);
		const yaml = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/other/custom.yml',
		});
		expect(yaml.format).toBe('yaml');
		expect(yaml.config.tasks.map((task) => task.name)).toEqual(['yaml']);
		expect(yaml.ignored).toEqual([]);
	});

	it('discovers the first candidate and returns ignored names', async () => {
		const { fs } = createMemfsFs({
			'/src/smokehouse.json': JSON_MANIFEST,
			'/src/smokehouse.yml': YAML_MANIFEST,
		});

		const loaded = await loadSmokehouseConfig({ fs, srcDir: '/src' });

		expect(loaded.path).toBe('/src/smokehouse.yml');
		expect(loaded.format).toBe('yaml');
		expect(loaded.ignored).toEqual(['smokehouse.json']);
		expect(loaded.config.tasks.map((task) => task.name)).toEqual(['yaml']);
	});

	it('rejects unsupported or missing explicit config files', async () => {
		const { fs } = createMemfsFs({
			'/src/smokehouse.yaml': YAML_MANIFEST,
		});
		const unsupported = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.yaml',
		}).catch((error: unknown) => error);
		expect(unsupported).toBeInstanceOf(ConfigError);
		const unsupportedMessage =
			unsupported instanceof Error ? unsupported.message : '';
		expect(unsupportedMessage).toContain('unsupported config extension');
		expect(unsupportedMessage).toContain(CONFIG_EXTENSIONS.join(', '));

		const missing = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.ts',
		}).catch((error: unknown) => error);
		expect(missing).toBeInstanceOf(ConfigError);
		expect(missing instanceof Error ? missing.message : '').toBe(
			'config file not found: /src/smokehouse.ts',
		);
	});

	it('reports JSON and YAML parse/validation errors with the file path', async () => {
		const { fs } = createMemfsFs({
			'/src/smokehouse.json': '{ not json',
			'/src/bad.json': JSON.stringify({ tasks: [] }),
			'/src/bad.yml': 'tasks: [\n',
		});
		const badJson = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.json',
		}).catch((error: unknown) => error);
		expect(badJson).toBeInstanceOf(ConfigError);
		expect(badJson instanceof Error ? badJson.message : '').toContain(
			'/src/smokehouse.json is not valid JSON',
		);

		const invalid = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/bad.json',
		}).catch((error: unknown) => error);
		expect(invalid).toBeInstanceOf(ConfigError);
		expect(invalid instanceof Error ? invalid.message : '').toContain(
			'/src/bad.json is invalid:',
		);

		const badYaml = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/bad.yml',
		}).catch((error: unknown) => error);
		expect(badYaml).toBeInstanceOf(ConfigError);
		expect(badYaml instanceof Error ? badYaml.message : '').toContain(
			'/src/bad.yml is not valid YAML',
		);
	});
});

describe('loadSmokehouseConfig — JS/TS modules and factories', () => {
	it('loads module object exports for TS and JS extensions through the injected loader', async () => {
		const calls: string[] = [];
		const loader = createFakeLoader(TASK_CONFIG, calls);
		for (const [file, format] of [
			['/src/smokehouse.ts', 'ts'],
			['/src/smokehouse.mts', 'ts'],
			['/src/smokehouse.cts', 'ts'],
			['/src/smokehouse.mjs', 'js'],
			['/src/smokehouse.js', 'js'],
			['/src/smokehouse.cjs', 'js'],
		] as const) {
			const { fs } = createMemfsFs({ [file]: '' });
			const loaded = await loadSmokehouseConfig({
				fs,
				srcDir: '/src',
				configPath: file,
				loadModule: loader,
			});
			expect(loaded.format).toBe(format);
			expect(loaded.path).toBe(file);
			expect(loaded.config.tasks.map((task) => task.name)).toEqual([
				'module',
			]);
		}
		expect(calls).toEqual([
			'/src/smokehouse.ts',
			'/src/smokehouse.mts',
			'/src/smokehouse.cts',
			'/src/smokehouse.mjs',
			'/src/smokehouse.js',
			'/src/smokehouse.cjs',
		]);
	});

	it('calls sync and async config factories once with the provided environment', async () => {
		const { fs } = createMemfsFs({
			'/src/smokehouse.js': '',
			'/src/smokehouse.mjs': '',
		});
		let syncCalls = 0;
		let received: Record<string, string | undefined> = {};
		const sync = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.js',
			env: { CONFIG_TARGET: 'sync' },
			loadModule: createFakeLoader(
				(env: Record<string, string | undefined>) => {
					syncCalls += 1;
					received = env;
					return {
						tasks: [
							{
								name: `sync-${env.CONFIG_TARGET}`,
								run: 'echo sync',
							},
						],
					};
				},
			),
		});
		expect(syncCalls).toBe(1);
		expect(received).toEqual({ CONFIG_TARGET: 'sync' });
		expect(sync.config.tasks.map((task) => task.name)).toEqual([
			'sync-sync',
		]);

		const asyncFactory = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.mjs',
			env: { CONFIG_TARGET: 'async' },
			loadModule: createFakeLoader(
				async (env: Record<string, string | undefined>) => ({
					tasks: [
						{
							name: `async-${env.CONFIG_TARGET}`,
							run: 'echo async',
						},
					],
				}),
			),
		});
		expect(asyncFactory.config.tasks.map((task) => task.name)).toEqual([
			'async-async',
		]);
	});

	it('wraps loader/factory errors and rejects non-object results', async () => {
		const { fs } = createMemfsFs({
			'/src/smokehouse.ts': '',
			'/src/smokehouse.js': '',
		});
		const failedToLoad = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.ts',
			loadModule: async () => {
				throw new Error('boom');
			},
		}).catch((error: unknown) => error);
		expect(failedToLoad).toBeInstanceOf(ConfigError);
		expect(
			failedToLoad instanceof Error ? failedToLoad.message : '',
		).toBe('/src/smokehouse.ts: failed to load config: boom');

		const factoryThrows = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.js',
			loadModule: createFakeLoader(() => {
				throw new Error('factory boom');
			}),
		}).catch((error: unknown) => error);
		expect(factoryThrows).toBeInstanceOf(ConfigError);
		expect(
			factoryThrows instanceof Error ? factoryThrows.message : '',
		).toBe('/src/smokehouse.js: config factory failed: factory boom');

		for (const result of [null, [], 'nope', 42]) {
			const nonObject = await loadSmokehouseConfig({
				fs,
				srcDir: '/src',
				configPath: '/src/smokehouse.js',
				loadModule: createFakeLoader(result),
			}).catch((error: unknown) => error);
			expect(nonObject).toBeInstanceOf(ConfigError);
			expect(
				nonObject instanceof Error ? nonObject.message : '',
			).toBe('/src/smokehouse.js: config must export an object or a factory function');
		}

		for (const result of [null, [], 'nope']) {
			const nonObjectFactory = await loadSmokehouseConfig({
				fs,
				srcDir: '/src',
				configPath: '/src/smokehouse.js',
				loadModule: createFakeLoader(async () => result),
			}).catch((error: unknown) => error);
			expect(nonObjectFactory).toBeInstanceOf(ConfigError);
			expect(
				nonObjectFactory instanceof Error
					? nonObjectFactory.message
					: '',
			).toBe('/src/smokehouse.js: config factory must return an object');
		}
	});

	it('applies shared validation to JS/TS config objects', async () => {
		const { fs } = createMemfsFs({ '/src/smokehouse.ts': '' });

		const caught = await loadSmokehouseConfig({
			fs,
			srcDir: '/src',
			configPath: '/src/smokehouse.ts',
			loadModule: createFakeLoader({
				tasks: [{ name: 'app', run: 'echo hi', unexpected: true }],
			}),
		}).catch((error: unknown) => error);

		expect(caught).toBeInstanceOf(ConfigError);
		expect(caught instanceof Error ? caught.message : '').toContain(
			'/src/smokehouse.ts is invalid:',
		);
	});
});

describe('defineConfig', () => {
	it('is an identity helper for objects and factories without validation', () => {
		const config: SmokeConfigInput = {
			tasks: [{ name: 'app', run: 'echo hi' }],
		};
		expect(defineConfig(config)).toBe(config);
		const factory: SmokeConfigFactory = async (env) => ({
			tasks: [{ name: `task-${env.FLAG ?? 'none'}`, run: 'echo hi' }],
		});
		expect(defineConfig(factory)).toBe(factory);
		const unvalidated = defineConfig(
			{ unrelated: true } as unknown as SmokeConfigInput,
		);
		expect(unvalidated).toEqual({ unrelated: true });
	});
});
