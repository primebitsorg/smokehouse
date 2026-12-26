import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

export type PackageInstallMode = 'local' | 'global';

export type PackageSpec = {
	file: string;
	install: PackageInstallMode;
};

export type Task = {
	name: string;
	dir: string | null;
	packages: PackageSpec[];
	scripts: string[];
	run: string[];
	artifacts: string[];
	nodeVersions: string[];
	timeoutMs: number;
};

export type SmokeConfig = {
	nodeVersions: string[];
	timeoutMs: number;
	packages: PackageSpec[];
	tasks: Task[];
};

export type ExpandedRun = {
	task: Task;
	nodeVersion: string;
};

export const DEFAULT_NODE_VERSION = '22';
export const DEFAULT_TIMEOUT_MS = 120_000;

export class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ConfigError';
	}
}

const nodeValueSchema = z.union([z.string().min(1), z.number().int().positive()]);
const nodeListSchema = z.union([
	nodeValueSchema,
	z.array(nodeValueSchema).min(1),
]);

const relativePathSchema = z
	.string()
	.min(1)
	.refine(
		(value) =>
			!value.startsWith('/') &&
			value
				.split('/')
				.every((segment) => segment.length > 0 && segment !== '..'),
		{ message: 'must be a relative path without ".." segments' },
	);
const artifactPathSchema = relativePathSchema.refine(
	(value) => value !== '.',
	{ message: 'must not be "."' },
);
const stepListSchema = z.union([
	z.string().min(1),
	z.array(z.string().min(1)).min(1),
]);

const packageSchema = z.union([
	relativePathSchema,
	z.strictObject({
		file: relativePathSchema,
		install: z.enum(['local', 'global']).optional(),
	}),
]);

const taskSchema = z
	.strictObject({
		name: z.string().min(1),
		dir: relativePathSchema.optional(),
		packages: z.array(packageSchema).optional(),
		scripts: stepListSchema.optional(),
		run: stepListSchema.optional(),
		artifacts: z.array(artifactPathSchema).optional(),
		node: nodeListSchema.optional(),
		timeoutMs: z.number().int().positive().optional(),
	})
	.refine((task) => task.scripts !== undefined || task.run !== undefined, {
		message: 'a task must define at least one of "scripts" or "run"',
	});

const configSchema = z.strictObject({
	node: nodeListSchema.optional(),
	timeoutMs: z.number().int().positive().optional(),
	packages: z.array(packageSchema).optional(),
	tasks: z.array(taskSchema).min(1),
});

type NodeValue = string | number;

const normalizeNodeVersions = (
	value: NodeValue | NodeValue[],
): string[] =>
	(Array.isArray(value) ? value : [value])
		.map((item) => String(item).trim())
		.filter((item) => item.length > 0);

const normalizeList = (value: string | string[] | undefined): string[] =>
	value === undefined ? [] : Array.isArray(value) ? value : [value];

const normalizePackages = (
	entries: Array<string | { file: string; install?: PackageInstallMode }>,
): PackageSpec[] =>
	entries.map((entry) =>
		typeof entry === 'string'
			? { file: entry, install: 'local' as const }
			: { file: entry.file, install: entry.install ?? 'local' },
	);

export function loadConfig(source: string): SmokeConfig {
	let document: unknown;
	try {
		document = parseYaml(source);
	} catch (error) {
		throw new ConfigError(
			`smoke.yml is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
		);
	}

	const parsed = configSchema.safeParse(document);
	if (!parsed.success) {
		const issues = parsed.error.issues
			.map(
				(issue) =>
					`${issue.path.join('.') || '<root>'}: ${issue.message}`,
			)
			.join('\n');
		throw new ConfigError(`smoke.yml is invalid:\n${issues}`);
	}

	const raw = parsed.data;
	const globalNodeVersions =
		raw.node === undefined
			? [DEFAULT_NODE_VERSION]
			: normalizeNodeVersions(raw.node);
	const globalTimeoutMs = raw.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const packages = normalizePackages(raw.packages ?? []);

	const seen = new Set<string>();
	const tasks: Task[] = raw.tasks.map((task) => {
		if (seen.has(task.name)) {
			throw new ConfigError(`Duplicate task name: ${task.name}`);
		}
		seen.add(task.name);

		return {
			name: task.name,
			dir: task.dir ?? null,
			packages: normalizePackages(task.packages ?? []),
			scripts: normalizeList(task.scripts),
			run: normalizeList(task.run),
			artifacts: task.artifacts ?? [],
			nodeVersions:
				task.node === undefined
					? globalNodeVersions
					: normalizeNodeVersions(task.node),
			timeoutMs: task.timeoutMs ?? globalTimeoutMs,
		};
	});

	return {
		nodeVersions: globalNodeVersions,
		timeoutMs: globalTimeoutMs,
		packages,
		tasks,
	};
}

export function expandRuns(config: SmokeConfig): ExpandedRun[] {
	const runs: ExpandedRun[] = [];
	for (const task of config.tasks) {
		for (const nodeVersion of task.nodeVersions) {
			runs.push({ task, nodeVersion });
		}
	}
	return runs;
}
