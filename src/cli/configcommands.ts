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
	schemaUrlForVersion,
	type SchemaDirectiveAction,
} from './schemafile';

export type UpdateConfigSchemaOptions = {
	fs: WorkspaceFs;
	srcDir: string;
	configPath?: string | null;
	version: string;
};

export type UpdateConfigSchemaResult = {
	path: string;
	url: string;
	action: SchemaDirectiveAction;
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
	const url = schemaUrlForVersion(options.version);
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
