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
	TEMPLATE_NAMESPACES,
	renderStrictTemplate,
	templateError,
	templateRoots,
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
	/**
	 * `env:` literal templates deferred to run time because they reference the
	 * run's `matrix` or `env` namespace; `createRunContext` renders them per run
	 * and merges the values with `renderRunVariables`.
	 */
	literals?: Record<string, string>;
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

const matrixEnvNames = (task: Task): string[] =>
	task.matrix.map((spec) => `SMOKE_MATRIX_${spec.name}`);

export function resolveTaskVariables(
	task: Task,
	sources: EnvSources,
	scopeLabel: string,
): TaskVariableResolution {
	const matrixNames = new Set(task.matrix.map((spec) => spec.name));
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
	const literalNames = new Set<string>();
	for (const [name, raw] of Object.entries(task.env)) {
		if (raw !== null) {
			literalNames.add(name);
		}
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
	for (const name of literalNames) {
		forwardedKeys.add(name);
	}
	for (const name of Object.keys(sources.cliEnv)) {
		forwardedKeys.add(name);
	}
	// A literal value wins per name unless a lower layer overrides it (CLI
	// `--env`, or ambient env for non-`SMOKE_*` names).
	const literalWins = (name: string): boolean =>
		sources.cliEnv[name] === undefined &&
		(ambient[name] === undefined || isSmokeEnvName(name));
	// Names visible through `${{ env.* }}` inside `env:` literal templates: the
	// effective run env without the values produced by `env:` literals.
	const literalEnvNames = new Set<string>();
	for (const name of forwardedKeys) {
		if (!unsetNames.has(name) && !literalNames.has(name)) {
			literalEnvNames.add(name);
		}
	}
	for (const name of STATIC_SMOKE_ENV_NAMES) {
		if (!unsetNames.has(name) && !literalNames.has(name)) {
			literalEnvNames.add(name);
		}
	}
	for (const name of matrixEnvNames(task)) {
		if (!unsetNames.has(name) && !literalNames.has(name)) {
			literalEnvNames.add(name);
		}
	}
	const literal: Record<string, string> = {};
	const deferred: Record<string, string> = {};
	for (const [name, raw] of Object.entries(task.env)) {
		if (raw === null) {
			continue;
		}
		const error = templateError(raw, {
			allowed: TEMPLATE_NAMESPACES,
			names: {
				vars: lowerNames,
				env: literalEnvNames,
				matrix: matrixNames,
			},
			literals: literalNames,
			hints: true,
		});
		if (error !== null) {
			throw new ConfigError(`${scopeLabel}: env: ${name}: ${error}`);
		}
		if (!literalWins(name)) {
			continue;
		}
		const roots = templateRoots(raw);
		if (roots.includes('matrix') || roots.includes('env')) {
			deferred[name] = raw;
			continue;
		}
		literal[name] = renderStrictTemplate(raw, { vars: lower });
	}

	const deferredNames = new Set(Object.keys(deferred));
	const declaredKeys = new Set<string>([...lowerKeys, ...literalNames]);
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
		if (deferredNames.has(name)) {
			continue;
		}
		vars[name] = finalValue(name);
	}

	const env: Record<string, string> = {};
	for (const name of forwardedKeys) {
		if (deferredNames.has(name)) {
			continue;
		}
		env[name] = finalValue(name);
	}

	const envNames = new Set<string>([
		...forwardedKeys,
		...STATIC_SMOKE_ENV_NAMES,
		...matrixEnvNames(task),
	]);
	for (const name of unsetNames) {
		envNames.delete(name);
	}
	const resolved: ResolvedVariables = { vars, env };
	if (unsetNames.size > 0) {
		resolved.unset = [...unsetNames];
	}
	if (deferredNames.size > 0) {
		resolved.literals = deferred;
	}
	return {
		resolved,
		envNames,
		varsNames: new Set(declaredKeys),
	};
}

/**
 * Merge per-run rendered `env:` literal values (see `createRunContext`) into a
 * task-level resolution: deferred literal names take the rendered values in both
 * the `vars` and `env` namespaces.
 */
export function renderRunVariables(
	base: ResolvedVariables,
	rendered: Record<string, string>,
): ResolvedVariables {
	const names = Object.keys(rendered);
	if (names.length === 0) {
		return base;
	}
	const vars = { ...base.vars };
	const env = { ...base.env };
	for (const name of names) {
		const value = rendered[name];
		if (value === undefined) {
			continue;
		}
		vars[name] = value;
		env[name] = value;
	}
	const resolved: ResolvedVariables = { vars, env };
	if (base.unset !== undefined) {
		resolved.unset = base.unset;
	}
	return resolved;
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
				check(step.value, pathLabel, TEMPLATE_NAMESPACES);
				if (step.expect !== null) {
					validateExpectExpr(
						step.expect,
						`${pathLabel}.expect`,
						TEMPLATE_NAMESPACES,
						check,
					);
				}
			});
		};
		checkSteps(task.scripts, 'scripts');
		checkSteps(task.run, 'run');
		if (task.expect !== null) {
			validateExpectExpr(task.expect, 'expect', TEMPLATE_NAMESPACES, check);
		}
		variables.set(task.name, resolved);
	}
	return variables;
}
