import path from 'node:path';

import {
	STATIC_SMOKE_ENV_NAMES,
	type RuntimeExpectExpr,
	type SmokeConfig,
	type StepSpec,
	type Task,
} from './config';
import { readEnvFile } from './envfile';
import { ConfigError } from '../system/errors';
import type { WorkspaceFs } from '../system/fs';
import {
	renderStrictTemplate,
	templateError,
	type TemplateNameSets,
	type TemplateNamespace,
} from './template';

export type ResolvedVariables = {
	/** Manifest-visible variables (`${{ vars.NAME }}`). */
	vars: Record<string, string>;
	/** Forwarded variables the run process receives (`${{ env.NAME }}`). */
	env: Record<string, string>;
	/** Names explicitly removed from the run env (`env: { NAME: null }`). */
	unset?: readonly string[];
};

export type ConfigVariables = Map<string, ResolvedVariables>;

export type CliEnvAssignment = { name: string; value: string | null };

export type EnvSourceOptions = {
	fs: WorkspaceFs;
	manifestDir: string;
	cliEnvFiles: readonly string[];
	cliEnv: readonly CliEnvAssignment[];
	ambientEnv: Record<string, string | undefined>;
};

export type EnvFileValues = { path: string; values: Record<string, string> };

export type EnvSources = {
	manifestDir: string;
	autoDotenv: EnvFileValues | null;
	/** Keyed by resolved path (manifest-directory relative paths joined). */
	manifestFiles: ReadonlyMap<string, Record<string, string>>;
	cliFiles: ReadonlyArray<EnvFileValues>;
	cliEnv: Record<string, string>;
	ambientEnv: Record<string, string | undefined>;
};

const AUTO_DOTENV_FILE = '.env';

// `SMOKE_*` values in the ambient env are runner defaults (the image exports
// the path contract, CI may export cache vars); declared env layers override
// them. For every other name ambient still overrides declared values.
const isSmokeEnvName = (name: string): boolean => name.startsWith('SMOKE_');

export const manifestEnvFilePath = (
	manifestDir: string,
	relative: string,
): string => path.posix.join(manifestDir, relative);

export async function loadEnvSources(
	config: SmokeConfig,
	options: EnvSourceOptions,
): Promise<EnvSources> {
	const { fs, manifestDir } = options;
	const autoPath = manifestEnvFilePath(manifestDir, AUTO_DOTENV_FILE);
	const autoValues = await readEnvFile(fs, autoPath, { optional: true });
	const manifestPaths: string[] = [];
	for (const relative of [
		...config.envFiles,
		...config.tasks.flatMap((task) => task.envFiles),
	]) {
		const resolved = manifestEnvFilePath(manifestDir, relative);
		if (!manifestPaths.includes(resolved)) {
			manifestPaths.push(resolved);
		}
	}
	const manifestFiles = new Map<string, Record<string, string>>();
	for (const filePath of manifestPaths) {
		const values = await readEnvFile(fs, filePath, { optional: false });
		manifestFiles.set(filePath, values ?? {});
	}
	const cliFiles: EnvFileValues[] = [];
	for (const filePath of options.cliEnvFiles) {
		const values = await readEnvFile(fs, filePath, { optional: false });
		cliFiles.push({ path: filePath, values: values ?? {} });
	}
	const cliEnv: Record<string, string> = {};
	for (const assignment of options.cliEnv) {
		if (assignment.value !== null) {
			cliEnv[assignment.name] = assignment.value;
			continue;
		}
		const value = options.ambientEnv[assignment.name];
		if (value === undefined) {
			throw new ConfigError(
				`--env: variable "${assignment.name}" is not set in the environment`,
			);
		}
		cliEnv[assignment.name] = value;
	}
	return {
		manifestDir,
		autoDotenv:
			autoValues === null ? null : { path: autoPath, values: autoValues },
		manifestFiles,
		cliFiles,
		cliEnv,
		ambientEnv: options.ambientEnv,
	};
}

export type TaskVariableResolution = {
	resolved: ResolvedVariables;
	envNames: ReadonlySet<string>;
	varsNames: ReadonlySet<string>;
};

export function resolveTaskVariables(
	task: Task,
	sources: EnvSources,
	scopeLabel: string,
): TaskVariableResolution {
	const manifestFiles: EnvFileValues[] = [];
	for (const relative of task.envFiles) {
		const resolved = manifestEnvFilePath(sources.manifestDir, relative);
		const values = sources.manifestFiles.get(resolved);
		if (values !== undefined) {
			manifestFiles.push({ path: resolved, values });
		}
	}
	// `null` in `env:` explicitly unsets the name for this task/run, overriding
	// env files, ambient values and runner defaults. CLI `--env` is the highest
	// layer, so an explicit assignment there re-adds the name.
	const unsetNames = new Set<string>();
	for (const [name, raw] of Object.entries(task.env)) {
		if (raw === null) {
			unsetNames.add(name);
		}
	}
	for (const name of Object.keys(sources.cliEnv)) {
		unsetNames.delete(name);
	}
	const fileValue: Record<string, string> = {};
	const addFileValues = (values: Record<string, string>): void => {
		for (const [name, value] of Object.entries(values)) {
			if (unsetNames.has(name)) {
				continue;
			}
			fileValue[name] = value;
		}
	};
	if (sources.autoDotenv !== null) {
		addFileValues(sources.autoDotenv.values);
	}
	for (const file of manifestFiles) {
		addFileValues(file.values);
	}
	for (const file of sources.cliFiles) {
		addFileValues(file.values);
	}

	const ambient = sources.ambientEnv;
	const lowerKeys = new Set<string>([
		...Object.keys(fileValue),
		...Object.keys(sources.cliEnv),
	]);
	const lower: Record<string, string> = {};
	for (const name of lowerKeys) {
		const cli = sources.cliEnv[name];
		const ambientValue = ambient[name];
		const file = fileValue[name];
		if (cli !== undefined) {
			lower[name] = cli;
		} else if (ambientValue !== undefined && !isSmokeEnvName(name)) {
			lower[name] = ambientValue;
		} else if (file !== undefined) {
			lower[name] = file;
		}
	}

	const lowerNames = new Set(Object.keys(lower));
	const literal: Record<string, string> = {};
	for (const [name, raw] of Object.entries(task.env)) {
		if (raw === null) {
			continue;
		}
		const error = templateError(raw, {
			allowed: ['vars'],
			names: { vars: lowerNames },
		});
		if (error !== null) {
			throw new ConfigError(`${scopeLabel}: env: ${name}: ${error}`);
		}
		literal[name] = renderStrictTemplate(raw, { vars: lower });
	}

	const declaredKeys = new Set<string>([
		...lowerKeys,
		...Object.keys(literal),
	]);
	const finalValue = (name: string): string => {
		const cli = sources.cliEnv[name];
		if (cli !== undefined) {
			return cli;
		}
		const ambientValue = ambient[name];
		if (ambientValue !== undefined && !isSmokeEnvName(name)) {
			return ambientValue;
		}
		const literalValue = literal[name];
		if (literalValue !== undefined) {
			return literalValue;
		}
		return fileValue[name] ?? '';
	};

	const vars: Record<string, string> = {};
	for (const name of declaredKeys) {
		vars[name] = finalValue(name);
	}

	const forwardedKeys = new Set<string>();
	for (const file of manifestFiles) {
		for (const name of Object.keys(file.values)) {
			if (!unsetNames.has(name)) {
				forwardedKeys.add(name);
			}
		}
	}
	for (const file of sources.cliFiles) {
		for (const name of Object.keys(file.values)) {
			if (!unsetNames.has(name)) {
				forwardedKeys.add(name);
			}
		}
	}
	for (const [name, raw] of Object.entries(task.env)) {
		if (raw !== null) {
			forwardedKeys.add(name);
		}
	}
	for (const name of Object.keys(sources.cliEnv)) {
		forwardedKeys.add(name);
	}
	const env: Record<string, string> = {};
	for (const name of forwardedKeys) {
		env[name] = finalValue(name);
	}

	const envNames = new Set<string>([
		...forwardedKeys,
		...STATIC_SMOKE_ENV_NAMES,
		...task.matrix.map((spec) => `SMOKE_MATRIX_${spec.name}`),
	]);
	for (const name of unsetNames) {
		envNames.delete(name);
	}
	const resolved: ResolvedVariables = { vars, env };
	if (unsetNames.size > 0) {
		resolved.unset = [...unsetNames];
	}
	return {
		resolved,
		envNames,
		varsNames: new Set(Object.keys(vars)),
	};
}

type TemplateCheck = (
	template: string,
	pathLabel: string,
	allowed: readonly TemplateNamespace[],
) => void;

const validateExpectExpr = (
	expr: RuntimeExpectExpr,
	pathLabel: string,
	allowed: readonly TemplateNamespace[],
	check: TemplateCheck,
): void => {
	if ('all' in expr) {
		expr.all.forEach((child, index) =>
			validateExpectExpr(
				child,
				`${pathLabel}.all[${index}]`,
				allowed,
				check,
			),
		);
		return;
	}
	if ('anyOf' in expr) {
		expr.anyOf.forEach((child, index) =>
			validateExpectExpr(
				child,
				`${pathLabel}.anyOf[${index}]`,
				allowed,
				check,
			),
		);
		return;
	}
	if ('not' in expr) {
		validateExpectExpr(expr.not, `${pathLabel}.not`, allowed, check);
		return;
	}
	if ('exitCode' in expr) {
		return;
	}
	if ('contains' in expr) {
		check(expr.contains, `${pathLabel}.contains`, allowed);
		return;
	}
	if ('notContains' in expr) {
		check(expr.notContains, `${pathLabel}.notContains`, allowed);
		return;
	}
	if ('matches' in expr) {
		if (typeof expr.matches === 'string') {
			check(expr.matches, `${pathLabel}.matches`, allowed);
		} else {
			check(expr.matches.pattern, `${pathLabel}.matches.pattern`, allowed);
		}
		return;
	}
	if ('notMatches' in expr) {
		if (typeof expr.notMatches === 'string') {
			check(expr.notMatches, `${pathLabel}.notMatches`, allowed);
		} else {
			check(
				expr.notMatches.pattern,
				`${pathLabel}.notMatches.pattern`,
				allowed,
			);
		}
	}
};

const STEP_ALLOWED: readonly TemplateNamespace[] = ['matrix', 'env', 'vars'];
const EXPECT_ALLOWED: readonly TemplateNamespace[] = ['env', 'vars'];

export function resolveConfigVariables(
	config: SmokeConfig,
	sources: EnvSources,
): ConfigVariables {
	const variables: ConfigVariables = new Map();
	for (const task of config.tasks) {
		const { resolved, envNames, varsNames } = resolveTaskVariables(
			task,
			sources,
			`task "${task.name}"`,
		);
		const names: TemplateNameSets = {
			env: envNames,
			vars: varsNames,
			matrix: new Set(task.matrix.map((spec) => spec.name)),
		};
		const check: TemplateCheck = (template, pathLabel, allowed) => {
			const error = templateError(template, {
				allowed,
				names,
				hints: true,
			});
			if (error !== null) {
				throw new ConfigError(`task "${task.name}": ${pathLabel}: ${error}`);
			}
		};
		const checkSteps = (steps: StepSpec[], label: string): void => {
			steps.forEach((step, index) => {
				const pathLabel = `${label}[${index}]`;
				check(step.value, pathLabel, STEP_ALLOWED);
				if (step.expect !== null) {
					validateExpectExpr(
						step.expect,
						`${pathLabel}.expect`,
						EXPECT_ALLOWED,
						check,
					);
				}
			});
		};
		checkSteps(task.scripts, 'scripts');
		checkSteps(task.run, 'run');
		if (task.expect !== null) {
			validateExpectExpr(task.expect, 'expect', EXPECT_ALLOWED, check);
		}
		variables.set(task.name, resolved);
	}
	return variables;
}
