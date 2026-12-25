import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

export type PackageSpec = {
	file: string;
	install: 'local' | 'global';
};

export type TaskBase = {
	name: string;
	nodeVersions: string[];
	timeoutMs: number;
};

export type CommandTask = TaskBase & {
	type: 'command';
	run: string[];
};

export type ProjectTask = TaskBase & {
	type: 'project';
	dir: string;
	scripts: string[];
	run: string[];
};

export type PageTask = TaskBase & {
	type: 'page';
	dir: string;
	build: string | null;
	serve: string;
	entry: string;
};

export type Task = CommandTask | ProjectTask | PageTask;

export type SmokeConfig = {
	nodeVersions: string[];
	timeoutMs: number;
	packages: PackageSpec[];
	setup: string[];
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
const runSchema = z.union([
	z.string().min(1),
	z.array(z.string().min(1)).min(1),
]);

const packageSchema = z.union([
	z.string().min(1),
	z.object({
		file: z.string().min(1),
		install: z.enum(['local', 'global']).optional(),
	}),
]);

const baseTaskShape = {
	name: z.string().min(1),
	node: nodeListSchema.optional(),
	timeoutMs: z.number().int().positive().optional(),
};

const taskSchema = z.discriminatedUnion('type', [
	z.object({ ...baseTaskShape, type: z.literal('command'), run: runSchema }),
	z.object({
		...baseTaskShape,
		type: z.literal('project'),
		dir: z.string().min(1),
		scripts: z.array(z.string().min(1)).optional(),
		run: runSchema.optional(),
	}),
	z.object({
		...baseTaskShape,
		type: z.literal('page'),
		dir: z.string().min(1),
		build: z.string().min(1).optional(),
		serve: z.string().min(1).optional(),
		entry: z.string().min(1).optional(),
	}),
]);

const configSchema = z.object({
	node: nodeListSchema.optional(),
	timeoutMs: z.number().int().positive().optional(),
	packages: z.array(packageSchema).optional(),
	setup: z.array(z.string().min(1)).optional(),
	tasks: z.array(taskSchema).min(1),
});

type NodeValue = string | number;

const normalizeNodeVersions = (
	value: NodeValue | NodeValue[],
): string[] =>
	(Array.isArray(value) ? value : [value])
		.map((item) => String(item).trim())
		.filter((item) => item.length > 0);

const normalizeRun = (value: string | string[] | undefined): string[] =>
	value === undefined ? [] : Array.isArray(value) ? value : [value];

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

	const packages: PackageSpec[] = (raw.packages ?? []).map((entry) =>
		typeof entry === 'string'
			? { file: entry, install: 'local' as const }
			: { file: entry.file, install: entry.install ?? 'local' },
	);

	const seen = new Set<string>();
	const tasks: Task[] = raw.tasks.map((task) => {
		if (seen.has(task.name)) {
			throw new ConfigError(`Duplicate task name: ${task.name}`);
		}
		seen.add(task.name);

		const base = {
			name: task.name,
			nodeVersions:
				task.node === undefined
					? globalNodeVersions
					: normalizeNodeVersions(task.node),
			timeoutMs: task.timeoutMs ?? globalTimeoutMs,
		};

		switch (task.type) {
			case 'command':
				return { ...base, type: 'command', run: normalizeRun(task.run) };
			case 'project':
				return {
					...base,
					type: 'project',
					dir: task.dir,
					scripts: task.scripts ?? [],
					run: normalizeRun(task.run),
				};
			case 'page':
				return {
					...base,
					type: 'page',
					dir: task.dir,
					build: task.build ?? null,
					serve: task.serve ?? '.',
					entry: task.entry ?? 'index.html',
				};
			default: {
				const exhaustive: never = task;
				throw new ConfigError(`Unknown task type: ${JSON.stringify(exhaustive)}`);
			}
		}
	});

	return {
		nodeVersions: globalNodeVersions,
		timeoutMs: globalTimeoutMs,
		packages,
		setup: raw.setup ?? [],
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
