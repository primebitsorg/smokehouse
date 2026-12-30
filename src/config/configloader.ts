import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
	parseYamlConfig,
	validateConfig,
	type SmokeConfig,
} from './config';
import { ConfigError } from '../system/errors';
import type { WorkspaceFs } from '../system/fs';

export const CONFIG_BASENAME = 'smoke.config';

export const CONFIG_EXTENSIONS = [
	'.mts',
	'.ts',
	'.cts',
	'.mjs',
	'.js',
	'.cjs',
	'.yml',
	'.json',
] as const;

export type ConfigExtension = (typeof CONFIG_EXTENSIONS)[number];

export type ConfigFormat = 'ts' | 'js' | 'yaml' | 'json';

export const CONFIG_CANDIDATE_NAMES: readonly string[] = CONFIG_EXTENSIONS.map(
	(extension) => `${CONFIG_BASENAME}${extension}`,
);

const FORMAT_BY_EXTENSION: Record<ConfigExtension, ConfigFormat> = {
	'.mts': 'ts',
	'.ts': 'ts',
	'.cts': 'ts',
	'.mjs': 'js',
	'.js': 'js',
	'.cjs': 'js',
	'.yml': 'yaml',
	'.json': 'json',
};

const isConfigExtension = (value: string): value is ConfigExtension =>
	(CONFIG_EXTENSIONS as readonly string[]).includes(value);

const formatForPath = (filePath: string): ConfigFormat => {
	const extension = path.extname(filePath);
	if (!isConfigExtension(extension)) {
		throw new ConfigError(
			`${filePath}: unsupported config extension ${JSON.stringify(extension)} (supported: ${CONFIG_EXTENSIONS.join(', ')})`,
		);
	}
	return FORMAT_BY_EXTENSION[extension];
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

export type ConfigDiscovery = {
	path: string | null;
	/** Candidate file names that were also present but ignored. */
	ignored: string[];
};

export async function discoverConfigFile(
	fs: WorkspaceFs,
	srcDir: string,
): Promise<ConfigDiscovery> {
	const found: string[] = [];
	for (const candidate of CONFIG_CANDIDATE_NAMES) {
		if (await fs.exists(path.posix.join(srcDir, candidate))) {
			found.push(candidate);
		}
	}
	const selected = found[0];
	return {
		path:
			selected === undefined
				? null
				: path.posix.join(srcDir, selected),
		ignored: found.slice(1),
	};
}

export type ConfigFileResolution = {
	path: string;
	ignored: string[];
};

export type ResolveConfigFileOptions = {
	fs: WorkspaceFs;
	srcDir: string;
	configPath?: string | null;
};

/**
 * Resolve an explicit config path or discover the first `smoke.config.*`
 * candidate in `srcDir`. Shared by config loading and the config-maintenance
 * commands (`validate`, `update-schema`) so discovery and errors stay aligned.
 */
export async function resolveConfigFile(
	options: ResolveConfigFileOptions,
): Promise<ConfigFileResolution> {
	if (
		options.configPath !== undefined &&
		options.configPath !== null &&
		options.configPath.length > 0
	) {
		return { path: options.configPath, ignored: [] };
	}
	const discovered = await discoverConfigFile(options.fs, options.srcDir);
	if (discovered.path === null) {
		throw new ConfigError(
			`no config file found in ${options.srcDir} (searched: ${CONFIG_CANDIDATE_NAMES.join(', ')}); run \`smokehouse init\` to create one or pass --config <path>`,
		);
	}
	return { path: discovered.path, ignored: discovered.ignored };
}

export type ConfigModuleLoader = (filePath: string) => Promise<unknown>;

/**
 * Load JS/TS config modules with jiti (lazy import so YAML/JSON configs do not
 * load the TypeScript transpiler). Bare `smokehouse` imports resolve to the
 * running package entry, so configs work from read-only mounts in Docker,
 * global installs and npx without a local devDependency.
 */
const resolveSelfEntry = (): string => {
	for (const candidate of ['index.js', 'index.cjs', 'index.ts']) {
		const filePath = fileURLToPath(
			new URL(`./${candidate}`, import.meta.url),
		);
		if (existsSync(filePath)) {
			return filePath;
		}
	}
	try {
		return createRequire(import.meta.url).resolve('smokehouse');
	} catch {
		// Fall back to the expected bundled entry name.
	}
	return fileURLToPath(new URL('./index.js', import.meta.url));
};

const loadModuleWithJiti: ConfigModuleLoader = async (filePath) => {
	const { createJiti } = await import('jiti');
	const jiti = createJiti(pathToFileURL(filePath).href, {
		alias: { smokehouse: resolveSelfEntry() },
		fsCache: false,
		tsconfigPaths: true,
	});
	return jiti.import(filePath, { default: true });
};

export type LoadSmokehouseConfigOptions = {
	fs: WorkspaceFs;
	srcDir: string;
	configPath?: string | null;
	env?: Record<string, string | undefined>;
	loadModule?: ConfigModuleLoader;
};

export type LoadedSmokehouseConfig = {
	config: SmokeConfig;
	path: string;
	format: ConfigFormat;
	ignored: string[];
};

const loadJsOrTsConfig = async (
	filePath: string,
	env: Record<string, string | undefined>,
	loadModule: ConfigModuleLoader,
): Promise<SmokeConfig> => {
	let exported: unknown;
	try {
		exported = await loadModule(filePath);
	} catch (error) {
		if (error instanceof ConfigError) {
			throw error;
		}
		throw new ConfigError(
			`${filePath}: failed to load config: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	let value: unknown = exported;
	if (typeof exported === 'function') {
		try {
			value = await (
				exported as (
					env: Record<string, string | undefined>,
				) => unknown
			)(env);
		} catch (error) {
			throw new ConfigError(
				`${filePath}: config factory failed: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		if (!isPlainObject(value)) {
			throw new ConfigError(
				`${filePath}: config factory must return an object`,
			);
		}
	} else if (!isPlainObject(exported)) {
		throw new ConfigError(
			`${filePath}: config must export an object or a factory function`,
		);
	}
	return validateConfig(value, filePath);
};

export async function loadSmokehouseConfig(
	options: LoadSmokehouseConfigOptions,
): Promise<LoadedSmokehouseConfig> {
	const resolvedFile = await resolveConfigFile({
		fs: options.fs,
		srcDir: options.srcDir,
		configPath: options.configPath,
	});
	const selectedPath = resolvedFile.path;
	const ignored = resolvedFile.ignored;

	const format = formatForPath(selectedPath);
	if (!(await options.fs.exists(selectedPath))) {
		throw new ConfigError(`config file not found: ${selectedPath}`);
	}

	let config: SmokeConfig;
	if (format === 'yaml') {
		const source = await options.fs.readText(selectedPath);
		config = validateConfig(
			parseYamlConfig(source, selectedPath),
			selectedPath,
		);
	} else if (format === 'json') {
		const source = await options.fs.readText(selectedPath);
		let document: unknown;
		try {
			document = JSON.parse(source);
		} catch (error) {
			throw new ConfigError(
				`${selectedPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		config = validateConfig(document, selectedPath);
	} else {
		config = await loadJsOrTsConfig(
			selectedPath,
			options.env ?? process.env,
			options.loadModule ?? loadModuleWithJiti,
		);
	}

	return { config, path: selectedPath, format, ignored };
}
