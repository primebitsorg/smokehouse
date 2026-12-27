import semver from 'semver';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

import { matrixTemplateError } from './matrix.js';

export type PackageInstallMode = 'local' | 'global';

export type PackageSpec = {
	file: string;
	install: PackageInstallMode;
};

export type PackageManagerName = 'npm' | 'pnpm' | 'yarn';
export type PackageManagerOnIncompatible = 'skip' | 'error';

export type PackageManagerSpec = {
	name: PackageManagerName;
	version: string | null;
	label: string;
	args: string[];
	ignoreScripts: boolean;
	onIncompatible: PackageManagerOnIncompatible;
};

export type PeerSpec = {
	name: string;
	ranges: string[];
};

export type MatrixSpec = {
	name: string;
	values: string[];
};

export type Task = {
	name: string;
	dir: string | null;
	packages: PackageSpec[];
	packageManagers: PackageManagerSpec[];
	peers: PeerSpec[];
	matrix: MatrixSpec[];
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
	packageManagers: PackageManagerSpec[];
	peers: PeerSpec[];
	matrix: MatrixSpec[];
	tasks: Task[];
};

export const DEFAULT_NODE_VERSION = '22';
export const DEFAULT_TIMEOUT_MS = 120_000;

export class ConfigError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ConfigError';
	}
}

const nodeSpecPattern = /^(?:v?\d+(?:\.\d+){0,2}|lts|latest)$/i;
const nodeValueSchema = z.union([
	z
		.string()
		.trim()
		.min(1)
		.regex(nodeSpecPattern, {
			message: 'must be a Node.js version (22, 22.12.3), "lts" or "latest"',
		}),
	z.number().int().positive(),
]);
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

const packageManagerNameSchema = z.enum(['npm', 'pnpm', 'yarn']);
const packageManagerLabelSchema = z
	.string()
	.min(1)
	.regex(/^[A-Za-z0-9._-]+$/, {
		message: 'must contain only letters, digits, ".", "_" and "-"',
	})
	.refine((value) => value !== '.' && value !== '..', {
		message: 'must not be "." or ".."',
	});
const packageManagerVersionSchema = z
	.string()
	.trim()
	.min(1)
	.refine(
		(value) =>
			value.toLowerCase() === 'latest' || semver.validRange(value) !== null,
		{
			message:
				'must be "latest", a version (4.19.0), partial (4.19) or a semver range (>=4)',
		},
	);
const packageManagerObjectSchema = z.strictObject({
	name: packageManagerNameSchema,
	version: packageManagerVersionSchema.optional(),
	label: packageManagerLabelSchema.optional(),
	args: z.array(z.string().min(1)).optional(),
	ignoreScripts: z.boolean().optional(),
	onIncompatible: z.enum(['skip', 'error']).optional(),
});
const packageManagerSchema = z.union([
	packageManagerNameSchema,
	packageManagerObjectSchema,
]);
const packageManagerListSchema = z.union([
	packageManagerSchema,
	z.array(packageManagerSchema).min(1),
]);

const peerPackageNameSchema = z
	.string()
	.min(1)
	.regex(/^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/, {
		message: 'must be a valid npm package name',
	});
const peerRangeSchema = z
	.string()
	.trim()
	.min(1)
	.refine((value) => semver.validRange(value) !== null, {
		message: 'must be a semver range (e.g. ^18, >=18 <20, 18.3.1)',
	});
const peersSchema = z.record(
	peerPackageNameSchema,
	z.union([peerRangeSchema, z.array(peerRangeSchema).min(1)]),
);

const matrixNameSchema = z
	.string()
	.regex(/^[A-Za-z_][A-Za-z0-9_]*$/, {
		message: 'must be a matrix identifier ([A-Za-z_][A-Za-z0-9_]*)',
	});
const matrixScalarSchema = z
	.union([z.string().trim().min(1), z.number(), z.boolean()])
	.transform((value) => String(value));
const matrixSchema = z.record(
	matrixNameSchema,
	z.union([matrixScalarSchema, z.array(matrixScalarSchema).min(1)]),
);

const taskSchema = z
	.strictObject({
		name: z.string().min(1),
		dir: relativePathSchema.optional(),
		packages: z.array(packageSchema).optional(),
		pm: packageManagerListSchema.optional(),
		peers: peersSchema.optional(),
		matrix: matrixSchema.optional(),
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
	pm: packageManagerListSchema.optional(),
	peers: peersSchema.optional(),
	matrix: matrixSchema.optional(),
	tasks: z.array(taskSchema).min(1),
});

type NodeValue = string | number;

const normalizeNodeVersions = (
	value: NodeValue | NodeValue[],
): string[] =>
	(Array.isArray(value) ? value : [value]).map((item) => {
		const text = String(item).trim();
		return /^(lts|latest)$/i.test(text) ? text.toLowerCase() : text;
	});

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

type RawPackageManagerObject = {
	name: PackageManagerName;
	version?: string;
	label?: string;
	args?: string[];
	ignoreScripts?: boolean;
	onIncompatible?: PackageManagerOnIncompatible;
};

type RawPackageManager = PackageManagerName | RawPackageManagerObject;

const normalizePackageManagers = (
	entries: RawPackageManager[],
): PackageManagerSpec[] => {
	const normalized = entries.map((entry): PackageManagerSpec => {
		const object: RawPackageManagerObject =
			typeof entry === 'string' ? { name: entry } : entry;
		return {
			name: object.name,
			version: object.version === undefined ? null : object.version,
			label: object.label ?? object.name,
			args: object.args ?? [],
			ignoreScripts: object.ignoreScripts ?? false,
			onIncompatible: object.onIncompatible ?? 'error',
		};
	});
	for (const pm of normalized) {
		if (pm.name === 'npm' && pm.version !== null) {
			throw new ConfigError(
				'npm version follows the selected Node.js version; pin a Node version instead',
			);
		}
	}
	const labels = new Set<string>();
	for (const pm of normalized) {
		if (labels.has(pm.label)) {
			throw new ConfigError(`Duplicate package manager label: ${pm.label}`);
		}
		labels.add(pm.label);
	}
	return normalized;
};

const DEFAULT_PACKAGE_MANAGERS: PackageManagerSpec[] = [
	{
		name: 'npm',
		version: null,
		label: 'npm',
		args: [],
		ignoreScripts: false,
		onIncompatible: 'error',
	},
];

const normalizePeers = (
	entries: Record<string, string | string[]>,
): PeerSpec[] =>
	Object.entries(entries).map(([name, value]) => ({
		name,
		ranges: Array.isArray(value) ? value : [value],
	}));

const normalizeMatrix = (
	entries: Record<string, string | string[]>,
): MatrixSpec[] =>
	Object.entries(entries).map(([name, value]) => {
		const values = Array.isArray(value) ? value : [value];
		const seen = new Set<string>();
		for (const entry of values) {
			if (seen.has(entry)) {
				throw new ConfigError(`Duplicate value in matrix.${name}: ${entry}`);
			}
			seen.add(entry);
		}
		return { name, values };
	});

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
	const packageManagers =
		raw.pm === undefined
			? DEFAULT_PACKAGE_MANAGERS
			: normalizePackageManagers(
					Array.isArray(raw.pm) ? raw.pm : [raw.pm],
				);
	const peers = raw.peers === undefined ? [] : normalizePeers(raw.peers);
	const matrix = raw.matrix === undefined ? [] : normalizeMatrix(raw.matrix);

	const seen = new Set<string>();
	const tasks: Task[] = raw.tasks.map((task) => {
		if (seen.has(task.name)) {
			throw new ConfigError(`Duplicate task name: ${task.name}`);
		}
		seen.add(task.name);

		const taskMatrix =
			task.matrix === undefined ? matrix : normalizeMatrix(task.matrix);
		const scripts = normalizeList(task.scripts);
		const run = normalizeList(task.run);
		const matrixNames = new Set(taskMatrix.map((spec) => spec.name));
		for (const template of [...scripts, ...run]) {
			const error = matrixTemplateError(template, matrixNames);
			if (error !== null) {
				throw new ConfigError(`task "${task.name}": ${error}`);
			}
		}

		return {
			name: task.name,
			dir: task.dir ?? null,
			packages: normalizePackages(task.packages ?? []),
			packageManagers:
				task.pm === undefined
					? packageManagers
					: normalizePackageManagers(
							Array.isArray(task.pm) ? task.pm : [task.pm],
						),
			peers: task.peers === undefined ? peers : normalizePeers(task.peers),
			matrix: taskMatrix,
			scripts,
			run,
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
		packageManagers,
		peers,
		matrix,
		tasks,
	};
}
