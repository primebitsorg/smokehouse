import path from 'node:path';

import {
	loadSmokehouseConfig,
	resolveConfigFile,
	type ConfigFormat,
} from '../config/configloader';
import {
	loadEnvSources,
	resolveConfigVariables,
	type CliEnvAssignment,
} from '../config/variables';
import { ConfigError } from '../system/errors';
import type { WorkspaceFs } from '../system/fs';
import {
	applySchemaDirective,
	SCHEMA_FILE_NAME,
	localSchemaDirectiveTarget,
	schemaUrlForVersion,
	type SchemaDirectiveAction,
	type SchemaSource,
} from './schemafile';

const LOCAL_SCHEMA_PACKAGE = 'smokehouse';

export type UpdateConfigSchemaOptions = {
	fs: WorkspaceFs;
	srcDir: string;
	configPath?: string | null;
	version: string;
	/** Directive target: remote (unpkg URL) or local (installed package schema). */
	schema: SchemaSource;
};

export type UpdateConfigSchemaResult = {
	path: string;
	url: string;
	action: SchemaDirectiveAction;
};

/**
 * Locate the schema shipped by the installed smokehouse package, walking up
 * from the config directory like Node module resolution so nested configs and
 * hoisted monorepo installs both resolve.
 */
const findLocalSchema = async (
	fs: WorkspaceFs,
	configDir: string,
): Promise<string> => {
	let current = configDir;
	for (;;) {
		const candidate = path.join(
			current,
			'node_modules',
			LOCAL_SCHEMA_PACKAGE,
			SCHEMA_FILE_NAME,
		);
		if (await fs.exists(candidate)) {
			return candidate;
		}
		const parent = path.dirname(current);
		if (parent === current) {
			throw new ConfigError(
				`local schema not found: no node_modules/${LOCAL_SCHEMA_PACKAGE}/${SCHEMA_FILE_NAME} from ${configDir} upward (install smokehouse or use --schema remote)`,
			);
		}
		current = parent;
	}
};

export async function updateConfigSchema(
	options: UpdateConfigSchemaOptions,
): Promise<UpdateConfigSchemaResult> {
	const resolved = await resolveConfigFile({
		fs: options.fs,
		srcDir: options.srcDir,
		configPath: options.configPath,
	});
	const target = resolved.path;
	if (!(await options.fs.exists(target))) {
		throw new ConfigError(`config file not found: ${target}`);
	}
	if (path.extname(target) !== '.yml') {
		throw new ConfigError(
			`${target}: JSON Schema directive is supported only for YAML configs (.yml)`,
		);
	}
	const configDir = path.resolve(path.dirname(target));
	const url =
		options.schema === 'local'
			? localSchemaDirectiveTarget(
					configDir,
					await findLocalSchema(options.fs, configDir),
				)
			: schemaUrlForVersion(options.version);
	const updated = applySchemaDirective(
		await options.fs.readText(target),
		url,
	);
	if (updated.action !== 'unchanged') {
		await options.fs.writeText(target, updated.content);
	}
	return { path: target, url, action: updated.action };
}

export type ValidateConfigOptions = {
	fs: WorkspaceFs;
	srcDir: string;
	configPath?: string | null;
	env: Record<string, string | undefined>;
	envFiles?: readonly string[];
	envAssignments?: readonly CliEnvAssignment[];
};

export type ValidateConfigResult = {
	path: string;
	format: ConfigFormat;
	taskCount: number;
	ignored: string[];
};

export async function validateConfigFile(
	options: ValidateConfigOptions,
): Promise<ValidateConfigResult> {
	const loaded = await loadSmokehouseConfig({
		fs: options.fs,
		srcDir: options.srcDir,
		configPath: options.configPath,
		env: options.env,
	});
	const sources = await loadEnvSources(loaded.config, {
		fs: options.fs,
		manifestDir: path.dirname(loaded.path),
		cliEnvFiles: options.envFiles ?? [],
		cliEnv: options.envAssignments ?? [],
		ambientEnv: options.env,
	});
	resolveConfigVariables(loaded.config, sources);
	return {
		path: loaded.path,
		format: loaded.format,
		taskCount: loaded.config.tasks.length,
		ignored: loaded.ignored,
	};
}
