import semver from 'semver';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

import {
	DEFAULT_CONTAINER_CACHE_PATHS,
	DEFAULT_CONTAINER_IMAGE,
} from '../container/containerdefaults';
import { ConfigError } from '../system/errors';
import { DEFAULT_COPY_EXCLUDE } from './globs';
import {
	isIdiomaticContainerPath,
	isReservedContainerPath,
} from '../container/containerpaths';
import { resolveEffectiveBackend, validateBackendConfig } from '../backends/policy';
import {
	TEMPLATE_NAMESPACES,
	inspectTemplate,
	renderTemplate,
	templateError,
	templateHasVariables,
} from './template';
import { suggestName } from './suggest';

export { ConfigError };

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

type MatrixScalar = string | number | boolean;

export type ContainerRuntime = 'podman' | 'docker' | 'auto';
export type ContainerNetwork = 'pasta' | 'bridge' | 'none';

export type ContainerEnvironment =
	| { kind: 'image'; image: string }
	| {
		kind: 'containerfile';
		containerfile: string;
		context: string;
		buildArgs: Record<string, string>;
	};

export type ContainerLimits = {
	memory: string | null;
	cpus: number | null;
	pids: number | null;
};

export type ContainerCachePaths = {
	fnm: string;
	pm: string;
	npm: string;
	xdg: string;
	browsers: string;
};

export type ContainerCacheConfig = {
	enabled: boolean;
	paths: ContainerCachePaths;
};

export type ContainerMount =
	| {
		kind: 'volume';
		volume: string;
		path: string;
		readOnly: boolean;
	}
	| {
		kind: 'host';
		host: string;
		path: string;
		readOnly: boolean;
	};

export type HostBackendConfig = {
	type: 'host';
	concurrency: 1;
};

export type ContainerBackendConfig = {
	type: 'container';
	runtime: ContainerRuntime;
	concurrency: number | 'auto';
	environment: ContainerEnvironment;
	network: ContainerNetwork | null;
	limits: ContainerLimits;
	cache: ContainerCacheConfig;
	mounts: ContainerMount[];
};

export type BackendConfig = HostBackendConfig | ContainerBackendConfig;

export type BackendOverride = {
	runtime?: ContainerRuntime;
	concurrency?: number | 'auto';
	environment?: ContainerEnvironment;
	network?: ContainerNetwork;
	limits?: ContainerLimits;
	cache?: ContainerCacheConfig;
	mounts?: ContainerMount[];
};

export type BackendPolicySpec = {
	backend: string | null;
	overrides: BackendOverride | null;
};

// Flags may appear in any order, but not twice; `u` and `v` cannot be combined.
const regexFlagsPattern = /^(?!.*(.).*\1)(?!.*u.*v)(?!.*v.*u)[imsuv]*$/;

const expectStreamSchema = z
	.enum(['stdout', 'stderr', 'combined'])
	.describe(
		'Captured stream to match: stdout, stderr or combined (default: combined)',
	);

const exitCodeExpectationSchema = z
	.union([z.number().int().nonnegative(), z.literal('nonZero')])
	.describe('Expected exit status: a non-negative integer or "nonZero"');

const regexSpecSchema = z
	.union([
		z.string().min(1).describe('Regular expression pattern without flags'),
		z
			.strictObject({
				pattern: z.string().min(1).describe('Regular expression pattern'),
				flags: z
					.string()
					.regex(regexFlagsPattern, {
						message:
							'must use only i, m, s, u, v without duplicates (u and v are mutually exclusive)',
					})
					.optional()
					.describe(
						'Regex flags: i, m, s, u, v (no duplicates; u and v are mutually exclusive)',
					),
			})
			.describe('Regular expression with optional flags'),
	])
	.describe('Regex string or { pattern, flags? } object');

export type RegexSpec = z.input<typeof regexSpecSchema>;
export type ExpectStream = z.input<typeof expectStreamSchema>;
export type ExitCodeExpectation = z.input<typeof exitCodeExpectationSchema>;

type RuntimeExpectLeaf =
	| { contains: string; stream?: ExpectStream }
	| { notContains: string; stream?: ExpectStream }
	| { matches: RegexSpec; stream?: ExpectStream }
	| { notMatches: RegexSpec; stream?: ExpectStream };

export type RuntimeExpectExpr =
	| { all: RuntimeExpectExpr[] }
	| { anyOf: RuntimeExpectExpr[] }
	| { not: RuntimeExpectExpr }
	| RuntimeExpectLeaf
	| { exitCode: ExitCodeExpectation };

export type RuntimeTaskExpectExpr =
	| { all: RuntimeTaskExpectExpr[] }
	| { anyOf: RuntimeTaskExpectExpr[] }
	| { not: RuntimeTaskExpectExpr }
	| RuntimeExpectLeaf;

const expectContainsSchema = z
	.strictObject({
		contains: z
			.string()
			.min(1)
			.describe('Literal substring the output must contain'),
		stream: expectStreamSchema.optional(),
	})
	.meta({
		title: 'contains',
		description: 'Assert the captured output contains a literal substring',
		examples: [{ contains: 'ok' }],
	});

const expectNotContainsSchema = z
	.strictObject({
		notContains: z
			.string()
			.min(1)
			.describe('Literal substring the output must not contain'),
		stream: expectStreamSchema.optional(),
	})
	.meta({
		title: 'notContains',
		description: 'Assert the captured output does not contain a substring',
		examples: [{ notContains: 'error' }],
	});

const expectMatchesSchema = z
	.strictObject({
		matches: regexSpecSchema,
		stream: expectStreamSchema.optional(),
	})
	.meta({
		title: 'matches',
		description: 'Assert the captured output matches a regular expression',
		examples: [{ matches: { pattern: '^ok$', flags: 'm' } }],
	});

const expectNotMatchesSchema = z
	.strictObject({
		notMatches: regexSpecSchema,
		stream: expectStreamSchema.optional(),
	})
	.meta({
		title: 'notMatches',
		description:
			'Assert the captured output does not match a regular expression',
		examples: [{ notMatches: 'debug' }],
	});

const expectExitCodeSchema = z
	.strictObject({
		exitCode: exitCodeExpectationSchema,
	})
	.meta({
		title: 'exitCode',
		description: 'Assert the process exit status (step-level only)',
		examples: [{ exitCode: 0 }],
	});

const stepAllSchema = z
	.strictObject({
		get all() {
			return z
				.array(stepExpectSchema)
				.min(1)
				.describe(
					'Non-empty list of expectations that must all match',
				);
		},
	})
	.meta({
		title: 'all',
		description: 'Match every child expectation',
		examples: [{ all: [{ contains: 'ok' }, { notContains: 'bad' }] }],
	});

const stepAnyOfSchema = z
	.strictObject({
		get anyOf() {
			return z
				.array(stepExpectSchema)
				.min(1)
				.describe(
					'Non-empty list of expectations; at least one must match',
				);
		},
	})
	.meta({
		title: 'anyOf',
		description: 'Match at least one child expectation',
		examples: [{ anyOf: [{ contains: 'ok' }, { contains: 'ready' }] }],
	});

const stepNotSchema = z
	.strictObject({
		get not() {
			return stepExpectSchema;
		},
	})
	.meta({
		title: 'not',
		description: 'Match when the child expectation does not',
		examples: [{ not: { contains: 'forbidden' } }],
	});

const taskAllSchema = z
	.strictObject({
		get all() {
			return z
				.array(taskExpectSchema)
				.min(1)
				.describe(
					'Non-empty list of expectations that must all match',
				);
		},
	})
	.meta({
		title: 'all',
		description: 'Match every child expectation',
		examples: [{ all: [{ contains: 'ok' }, { notContains: 'bad' }] }],
	});

const taskAnyOfSchema = z
	.strictObject({
		get anyOf() {
			return z
				.array(taskExpectSchema)
				.min(1)
				.describe(
					'Non-empty list of expectations; at least one must match',
				);
		},
	})
	.meta({
		title: 'anyOf',
		description: 'Match at least one child expectation',
		examples: [{ anyOf: [{ contains: 'ok' }, { contains: 'ready' }] }],
	});

const taskNotSchema = z
	.strictObject({
		get not() {
			return taskExpectSchema;
		},
	})
	.meta({
		title: 'not',
		description: 'Match when the child expectation does not',
		examples: [{ not: { contains: 'forbidden' } }],
	});

const stepExpectSchema: z.ZodType<RuntimeExpectExpr, RuntimeExpectExpr> =
	z
		.xor([
			stepAllSchema,
			stepAnyOfSchema,
			stepNotSchema,
			expectContainsSchema,
			expectNotContainsSchema,
			expectMatchesSchema,
			expectNotMatchesSchema,
			expectExitCodeSchema,
		])
		// Named definition so editor `$ref` paths read `#/definitions/expectStep`.
		.meta({ id: 'expectStep' });

const taskExpectSchema: z.ZodType<
	RuntimeTaskExpectExpr,
	RuntimeTaskExpectExpr
> = z
	.xor([
		taskAllSchema,
		taskAnyOfSchema,
		taskNotSchema,
		expectContainsSchema,
		expectNotContainsSchema,
		expectMatchesSchema,
		expectNotMatchesSchema,
	])
	.meta({ id: 'expectTask' });

type ExpectAssertionKey =
	| 'all'
	| 'anyOf'
	| 'not'
	| 'contains'
	| 'notContains'
	| 'matches'
	| 'notMatches'
	| 'exitCode';

type NoExpectKeys<K extends string> = { [P in K]?: never };

export type ExpectLeaf =
	| ({
			contains: string;
			stream?: ExpectStream;
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'contains'>>)
	| ({
			notContains: string;
			stream?: ExpectStream;
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'notContains'>>)
	| ({
			matches: RegexSpec;
			stream?: ExpectStream;
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'matches'>>)
	| ({
			notMatches: RegexSpec;
			stream?: ExpectStream;
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'notMatches'>>);

export type ExpectExpr =
	| ({
			all: [ExpectExpr, ...ExpectExpr[]];
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'all'> | 'stream'>)
	| ({
			anyOf: [ExpectExpr, ...ExpectExpr[]];
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'anyOf'> | 'stream'>)
	| ({
			not: ExpectExpr;
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'not'> | 'stream'>)
	| ExpectLeaf
	| ({
			exitCode: ExitCodeExpectation;
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'exitCode'> | 'stream'>);

export type TaskExpectExpr =
	| ({
			all: [TaskExpectExpr, ...TaskExpectExpr[]];
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'all'> | 'stream'>)
	| ({
			anyOf: [TaskExpectExpr, ...TaskExpectExpr[]];
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'anyOf'> | 'stream'>)
	| ({
			not: TaskExpectExpr;
	  } & NoExpectKeys<Exclude<ExpectAssertionKey, 'not'> | 'stream'>)
	| ExpectLeaf;

export const LOG_LEVELS = ['quiet', 'compact', 'verbose'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const isLogLevel = (value: string): value is LogLevel =>
	(LOG_LEVELS as readonly string[]).includes(value);

export type StepSpec = {
	kind: 'script' | 'command';
	value: string;
	expect: RuntimeExpectExpr | null;
	/** Step-level run-log level; `null` inherits the task/global level. */
	log: LogLevel | null;
};

export type Task = {
	name: string;
	dir: string | null;
	packages: PackageSpec[];
	packageManagers: PackageManagerSpec[];
	peers: PeerSpec[];
	matrix: MatrixSpec[];
	expect: RuntimeTaskExpectExpr | null;
	scripts: StepSpec[];
	run: StepSpec[];
	artifacts: string[];
	nodeVersions: string[];
	timeoutMs: number;
	backend: string | null;
	overrides: BackendOverride | null;
	/** Effective env files: top-level list followed by task-specific entries. */
	envFiles: string[];
	/** Effective literal env entries: top-level entries overridden per name; `null` unsets. */
	env: Record<string, string | null>;
	/** Effective exclude globs for this task's dir copy. */
	copyExclude: string[];
	/** Task-level run-log level; `null` inherits the global level. */
	log: LogLevel | null;
};

export type SmokeConfig = {
	nodeVersions: string[];
	timeoutMs: number;
	packages: PackageSpec[];
	packageManagers: PackageManagerSpec[];
	peers: PeerSpec[];
	matrix: MatrixSpec[];
	envFiles: string[];
	/** Literal env entries; `null` marks a variable to unset in runs. */
	env: Record<string, string | null>;
	/** Effective exclude globs for task dir copies (global list). */
	copyExclude: string[];
	backends: Record<string, BackendConfig>;
	policy: BackendPolicySpec;
	/** Default run-log level for tasks that don't override it. */
	log: LogLevel;
	tasks: Task[];
};

export const DEFAULT_NODE_VERSION = '22';
export const DEFAULT_TIMEOUT_MS = 120_000;
export { DEFAULT_CONTAINER_IMAGE };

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

// Relative paths: no leading slash, no empty segments and no `..` segment.
// Expressed as a regex so the generated JSON Schema carries the same rule the
// runtime check enforces.
const RELATIVE_PATH_PATTERN =
	/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^/]+(?:\/[^/]+)*$/;

const relativePathSchema = z
	.string()
	.min(1)
	.regex(RELATIVE_PATH_PATTERN, {
		message: 'must be a relative path without ".." segments',
	})
	.describe('Relative path without ".." segments');
const artifactPathSchema = relativePathSchema
	.regex(/^(?!\.$)/, { message: 'must not be "."' })
	.describe('Relative path to collect as an artifact');

const logLevelSchema = z
	.enum(LOG_LEVELS)
	.describe(
		'Run-log verbosity: quiet (summary only), compact (step echoes, bounded output preview and checks) or verbose (stream every step output)',
	);

const scriptStepSchema = z.union([
	z.string().min(1).describe('Script name passed to npm run'),
	z.strictObject({
		script: z.string().min(1).describe('Script name passed to npm run'),
		expect: stepExpectSchema
			.optional()
			.describe(
				'Output assertion evaluated after this step: one assertion key per node (contains, notContains, matches, notMatches, all, anyOf, not, exitCode); stream applies to output leaves',
			),
		log: logLevelSchema
			.optional()
			.describe(
				'Run-log level for this step; overrides the task and global level',
			),
	}),
]);
const scriptStepListSchema = z.union([
	scriptStepSchema,
	z.array(scriptStepSchema).min(1),
]);
const commandStepSchema = z.union([
	z.string().min(1).describe('Command line run with bash -c'),
	z.strictObject({
		command: z.string().min(1).describe('Command line run with bash -c'),
		expect: stepExpectSchema
			.optional()
			.describe(
				'Output assertion evaluated after this step: one assertion key per node (contains, notContains, matches, notMatches, all, anyOf, not, exitCode); stream applies to output leaves',
			),
		log: logLevelSchema
			.optional()
			.describe(
				'Run-log level for this step; overrides the task and global level',
			),
	}),
]);
const commandStepListSchema = z.union([
	commandStepSchema,
	z.array(commandStepSchema).min(1),
]);

const packageSchema = z.union([
	relativePathSchema,
	z.strictObject({
		file: relativePathSchema.describe('Stub tarball path, relative to --src'),
		install: z
			.enum(['local', 'global'])
			.optional()
			.describe(
				'"local" (default) installs the tarball into the run manifest; "global" installs it into the per-run prefix',
			),
	}),
]);

const packageManagerNameSchema = z.enum(['npm', 'pnpm', 'yarn']);
const packageManagerLabelSchema = z
	.string()
	.min(1)
	.regex(/^[A-Za-z0-9._-]+$/, {
		message: 'must contain only letters, digits, ".", "_" and "-"',
	})
	.regex(/^(?!\.{1,2}$)/, {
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
	name: packageManagerNameSchema.describe(
		'Package manager: npm, pnpm or Yarn 4',
	),
	version: packageManagerVersionSchema
		.optional()
		.describe(
			'"latest" (default), a version, partial version or semver range; not allowed for npm',
		),
	label: packageManagerLabelSchema
		.optional()
		.describe('Label used in run names; defaults to the manager name'),
	args: z
		.array(z.string().min(1))
		.optional()
		.describe('Extra arguments passed to the install command'),
	ignoreScripts: z
		.boolean()
		.optional()
		.describe('Install without running lifecycle scripts'),
	onIncompatible: z
		.enum(['skip', 'error'])
		.optional()
		.describe(
			'Action when the manager does not support the run Node.js version',
		),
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
	})
	.describe('Semver range (e.g. ^18, >=18 <20, 18.3.1)');
const peersSchema = z.record(
	peerPackageNameSchema,
	z.union([peerRangeSchema, z.array(peerRangeSchema).min(1)]),
);

const matrixNameSchema = z
	.string()
	.regex(/^[A-Za-z_][A-Za-z0-9_]*$/, {
		message: 'must be a matrix identifier ([A-Za-z_][A-Za-z0-9_]*)',
	});
const matrixScalarSchema = z.union([
	z.string().trim().min(1),
	z.number(),
	z.boolean(),
]);
const matrixSchema = z.record(
	matrixNameSchema,
	z.union([matrixScalarSchema, z.array(matrixScalarSchema).min(1)]),
);

const containerPathSchema = z
	.string()
	.min(1)
	.refine(
		(value) => {
			if (!value.startsWith('/')) {
				return false;
			}
			const segments = value.slice(1).split('/');
			return segments.every(
				(segment) =>
					segment.length > 0 && segment !== '.' && segment !== '..',
			);
		},
		{
			message:
				'must be an absolute container path without "." or ".." segments',
		},
	)
	.refine(
		(value) =>
			isIdiomaticContainerPath(value) && !isReservedContainerPath(value),
		{
			message:
				'must be an idiomatic container path (under /tmp, /var, /home, /root, /srv, /mnt, /opt, /etc, /usr or /run) outside the smokehouse workspace',
		},
	)
	.describe('Idiomatic absolute container path');
const containerImageSchema = z
	.string()
	.trim()
	.min(1)
	.regex(/^\S+$/, { message: 'must not contain whitespace' });
const containerEnvironmentSchema = z.union([
	z.strictObject({
		image: containerImageSchema.describe('Container image reference'),
	}),
	z.strictObject({
		containerfile: relativePathSchema.describe(
			'Containerfile path, relative to --src',
		),
		context: relativePathSchema.describe(
			'Build context directory, relative to --src',
		),
		buildArgs: z
			.record(z.string().min(1), z.string())
			.optional()
			.describe('Build-time arguments'),
	}),
]);
const containerLimitsSchema = z.strictObject({
	memory: z
		.string()
		.trim()
		.min(1)
		.optional()
		.describe('Memory limit passed to the runtime (e.g. 2g)'),
	cpus: z.number().positive().optional().describe('CPU limit'),
	pids: z.number().int().positive().optional().describe('Process limit'),
});
const containerCachePathsSchema = z.strictObject({
	fnm: containerPathSchema.optional().describe('Node runtime cache path'),
	pm: containerPathSchema.optional().describe('Package manager cache path'),
	npm: containerPathSchema.optional().describe('npm cache path'),
	xdg: containerPathSchema.optional().describe('XDG cache path'),
	browsers: containerPathSchema
		.optional()
		.describe('Playwright browsers cache path'),
});
const containerCacheSchema = z.union([
	z.literal(false).describe('Disable container cache volumes'),
	containerCachePathsSchema,
]);
const volumeNameSchema = z
	.string()
	.min(1)
	.regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, {
		message: 'must be a valid volume name ([A-Za-z0-9][A-Za-z0-9_.-]*)',
	});
const containerMountSchema = z.union([
	z.strictObject({
		volume: volumeNameSchema.describe('Named volume'),
		path: containerPathSchema,
		readOnly: z.boolean().optional().describe('Mount read-only'),
	}),
	z.strictObject({
		host: relativePathSchema.describe('Host directory, relative to --src'),
		path: containerPathSchema,
		readOnly: z.boolean().optional().describe('Mount read-only'),
	}),
]);
const containerMountsSchema = z.array(containerMountSchema);
const backendNameSchema = z
	.string()
	.min(1)
	.regex(/^[A-Za-z0-9._-]+$/, {
		message: 'must contain only letters, digits, ".", "_" and "-"',
	})
	.regex(/^(?!\.{1,2}$)/, {
		message: 'must not be "." or ".."',
	});
const backendConcurrencySchema = z.union([
	z.number().int().positive(),
	z.literal('auto'),
]);
const containerBackendFields = {
	runtime: z
		.enum(['podman', 'docker', 'auto'])
		.optional()
		.describe('Runtime: podman (default), docker or auto'),
	concurrency: backendConcurrencySchema
		.optional()
		.describe('Parallel runs: a number >= 1 or "auto"; default 1'),
	environment: containerEnvironmentSchema
		.optional()
		.describe('Container environment: image or Containerfile'),
	network: z
		.enum(['pasta', 'bridge', 'none'])
		.optional()
		.describe('Container network mode; omitted uses the runtime default'),
	limits: containerLimitsSchema.optional().describe('Container resource limits'),
	cache: containerCacheSchema
		.optional()
		.describe('Cache volumes: false disables them, or path overrides'),
	mounts: containerMountsSchema
		.optional()
		.describe('Extra mounts into the run container'),
};
const backendDefinitionSchema = z.discriminatedUnion('type', [
	z.strictObject({
		type: z.literal('host'),
		concurrency: z
			.number()
			.int()
			.optional()
			.describe('Host backend is serial-only; concurrency must be 1'),
	}),
	z.strictObject({
		type: z.literal('container'),
		...containerBackendFields,
	}),
]);
const backendOverrideSchema = z.strictObject(containerBackendFields);
const backendPolicySchema = z.strictObject({
	backend: backendNameSchema.optional().describe('Default backend name'),
	overrides: backendOverrideSchema
		.optional()
		.describe('Container backend overrides applied to the default backend'),
});
const backendsSchema = z.record(backendNameSchema, backendDefinitionSchema);

const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENV_NAME_MESSAGE =
	'must be a valid environment variable name ([A-Za-z_][A-Za-z0-9_]*)';
// Glob patterns: optional single trailing `/`, no leading `/`, no empty
// segments, no `..` segment.
const COPY_EXCLUDE_PATTERN =
	/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^/]+(?:\/[^/]+)*\/?$/;
const copyExcludePatternSchema = z
	.string()
	.min(1)
	.regex(COPY_EXCLUDE_PATTERN, {
		message: 'must be a relative glob without ".." segments',
	})
	.describe(
		'Glob relative to the task dir (*, ?, **; patterns without / match at any depth)',
	);
const copyConfigSchema = z.strictObject({
	exclude: z
		.array(copyExcludePatternSchema)
		.optional()
		.describe(
			'Glob patterns excluded from task dir copies; replaces the defaults or global list',
		),
});
const envNameSchema = z
	.string()
	.regex(ENV_NAME_PATTERN, { message: ENV_NAME_MESSAGE });
const envEntriesSchema = z.record(
	envNameSchema,
	z
		.union([z.string(), z.null()])
		.describe(
			'Literal value, a ${{ matrix.<name> }}/${{ env.NAME }}/${{ vars.NAME }} template, or null to unset',
		),
);
const envFileListSchema = z.union([
	relativePathSchema,
	z.array(relativePathSchema),
]);

export const taskSchema = z
	.strictObject({
		name: z
			.string()
			.min(1)
			.describe('Unique task name used in labels and run directories'),
		dir: relativePathSchema
			.optional()
			.describe(
				'Example project directory relative to --src, copied into each run workspace',
			),
		packages: z
			.array(packageSchema)
			.optional()
			.describe('Per-task stub tarball overrides by package name'),
		pm: packageManagerListSchema
			.optional()
			.describe('Package manager targets for this task; replaces the global list'),
		peers: peersSchema
			.optional()
			.describe('Peer dependency matrix for this task; replaces the global map'),
		matrix: matrixSchema
			.optional()
			.describe('Custom matrix dimensions for this task; replaces the global map'),
		envFile: envFileListSchema
			.optional()
			.describe(
				'Env file(s) relative to the manifest file directory, appended after the top-level list; variables are forwarded into runs',
			),
		env: envEntriesSchema
			.optional()
			.describe(
				'Per-task literal environment variables overriding the top-level env: entries by name; null unsets the variable',
			),
		copy: copyConfigSchema
			.optional()
			.describe(
				'Exclusions for this task dir copy; replaces the global copy.exclude list',
			),
		expect: taskExpectSchema
			.optional()
			.describe(
				'Task-level output assertion evaluated after all steps: one assertion key per node (contains, notContains, matches, notMatches, all, anyOf, not); stream applies to output leaves',
			),
		scripts: scriptStepListSchema
			.optional()
			.describe('npm run <script> steps (string or { script, expect? })'),
		run: commandStepListSchema
			.optional()
			.describe('Shell steps run with bash -c (string or { command, expect? })'),
		artifacts: z
			.array(artifactPathSchema)
			.optional()
			.describe('Paths relative to the run workspace copied to $SMOKE_OUT/<run>/'),
		node: nodeListSchema
			.optional()
			.describe('Node.js versions for this task; replaces the global list'),
		timeoutMs: z
			.number()
			.int()
			.positive()
			.optional()
			.describe(
				'Per-command timeout in milliseconds; replaces the global value',
			),
		backend: backendNameSchema
			.optional()
			.describe('Backend name declared in backends:'),
		overrides: backendOverrideSchema
			.optional()
			.describe(
				'Partial container backend config overriding the selected backend',
			),
		log: logLevelSchema
			.optional()
			.describe(
				'Run-log level for this task; overrides the global log level',
			),
	})
	.refine((task) => task.scripts !== undefined || task.run !== undefined, {
		message: 'a task must define at least one of "scripts" or "run"',
	})
	.describe(
		'A task: example project, stubs, steps and assertions; must define scripts or run',
	);

export const configSchema = z
	.strictObject({
		node: nodeListSchema
			.optional()
			.describe(
				'Node.js versions to run every task on: version (22, 22.12.3), "lts" (all active LTS lines) or "latest"; default ["22"]',
			),
		timeoutMs: z
			.number()
			.int()
			.positive()
			.optional()
			.describe('Per-command timeout in milliseconds; default 120000'),
		packages: z
			.array(packageSchema)
			.optional()
			.describe('Stub tarballs installed into every run'),
		pm: packageManagerListSchema
			.optional()
			.describe('Package manager targets (npm, pnpm, Yarn 4); default [npm]'),
		peers: peersSchema
			.optional()
			.describe('Peer dependency matrix: package name mapped to semver ranges'),
		matrix: matrixSchema
			.optional()
			.describe(
				'Custom matrix dimensions: name mapped to a scalar or list of values',
			),
		envFile: envFileListSchema
			.optional()
			.describe(
				'Env file(s) relative to the manifest file directory; variables are forwarded into runs',
			),
		env: envEntriesSchema
			.optional()
			.describe(
				'Literal environment variables forwarded into runs; values may use ${{ matrix.<name> }}, ${{ env.NAME }} and ${{ vars.NAME }} templates; null unsets the variable',
			),
		copy: copyConfigSchema
			.optional()
			.describe(
				'Exclusions for task dir copies; replaces the built-in defaults (node_modules, .git, .hg, .svn, .smokehouse)',
			),
		backends: backendsSchema
			.optional()
			.describe('Named execution backends (host or container)'),
		policy: backendPolicySchema
			.optional()
			.describe('Default backend selection and container overrides'),
		log: logLevelSchema
			.optional()
			.describe(
				'Default run-log level for every task: quiet (summary only), compact (default) or verbose; CLI --log/--quiet/--verbose and SMOKE_LOG override it',
			),
		tasks: z.array(taskSchema).min(1).describe('Tasks to run; at least one'),
	})
	.describe('smokehouse manifest (smoke.config.yml)');

type RawSmokeConfigInput = z.input<typeof configSchema>;

type StrictStepInput<T> = T extends object
	? T extends { script: string } | { command: string }
		? Omit<T, 'expect'> & { expect?: ExpectExpr }
		: T
	: T;

type StrictStepListInput<T> = T extends undefined
	? undefined
	: T extends readonly unknown[]
		? { [K in keyof T]: StrictStepInput<T[K]> }
		: StrictStepInput<T>;

type StrictTaskInput<T extends object> = Omit<
	T,
	'expect' | 'scripts' | 'run'
> & {
	expect?: TaskExpectExpr;
	scripts?: T extends { scripts?: infer Steps }
		? StrictStepListInput<NonNullable<Steps>>
		: never;
	run?: T extends { run?: infer Steps }
		? StrictStepListInput<NonNullable<Steps>>
		: never;
};

type StrictTaskListInput<T extends readonly unknown[]> = {
	[K in keyof T]: T[K] extends object
		? StrictTaskInput<T[K]>
		: T[K];
};

export type SmokeConfigInput = Omit<RawSmokeConfigInput, 'tasks'> & {
	tasks: StrictTaskListInput<RawSmokeConfigInput['tasks']>;
};

export type ConfigEnvironment = Record<string, string | undefined>;

export type SmokeConfigFactory = (
	env: ConfigEnvironment,
) => SmokeConfigInput | Promise<SmokeConfigInput>;

export function defineConfig(config: SmokeConfigInput): SmokeConfigInput;
export function defineConfig(config: SmokeConfigFactory): SmokeConfigFactory;
export function defineConfig<T extends SmokeConfigInput | SmokeConfigFactory>(
	config: T,
): T {
	return config;
}

type NodeValue = string | number;

const normalizeNodeVersions = (
	value: NodeValue | NodeValue[],
): string[] =>
	(Array.isArray(value) ? value : [value]).map((item) => {
		const text = String(item).trim();
		return /^(lts|latest)$/i.test(text) ? text.toLowerCase() : text;
	});

export const STATIC_SMOKE_ENV_NAMES: readonly string[] = [
	'SMOKE_SRC',
	'SMOKE_WORK',
	'SMOKE_OUT',
	'SMOKE_NODE_VERSION',
	'SMOKE_PM',
	'SMOKE_PM_VERSION',
	'SMOKE_PM_BIN',
	'SMOKE_PEERS',
];

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const expectError = (
	taskName: string,
	path: string,
	message: string,
): ConfigError => new ConfigError(`task "${taskName}": ${path}: ${message}`);

const normalizeEnvFiles = (
	value: string | string[] | undefined,
): string[] =>
	value === undefined ? [] : Array.isArray(value) ? [...value] : [value];

const envNameError = (scopePrefix: string, name: string): ConfigError =>
	new ConfigError(`${scopePrefix}env: "${name}": ${ENV_NAME_MESSAGE}`);

const normalizeEnvEntries = (
	value: Record<string, string | null> | undefined,
	scopePrefix: string,
	matrixNames?: ReadonlySet<string>,
): Record<string, string | null> => {
	const normalized: Record<string, string | null> = {};
	const names =
		matrixNames === undefined ? undefined : { matrix: matrixNames };
	for (const [name, raw] of Object.entries(value ?? {})) {
		if (!ENV_NAME_PATTERN.test(name)) {
			throw envNameError(scopePrefix, name);
		}
		if (raw === null) {
			normalized[name] = null;
			continue;
		}
		const error = templateError(raw, {
			allowed: TEMPLATE_NAMESPACES,
			names,
		});
		if (error !== null) {
			throw new ConfigError(`${scopePrefix}env: ${name}: ${error}`);
		}
		normalized[name] = raw;
	}
	return normalized;
};

const allowedRegexFlags = new Set(['i', 'm', 's', 'u', 'v']);

const normalizeRegexSpec = (
	value: unknown,
	path: string,
	taskName: string,
): RegexSpec => {
	let pattern: string;
	let flags: string | undefined;
	let stringForm = false;
	if (typeof value === 'string') {
		pattern = value;
		stringForm = true;
	} else if (isPlainRecord(value)) {
		for (const key of Object.keys(value)) {
			if (key !== 'pattern' && key !== 'flags') {
				const suggestion = suggestName(key, ['pattern', 'flags']);
				const hint =
					suggestion === null ? '' : `. Did you mean "${suggestion}"?`;
				throw expectError(
					taskName,
					path,
					`unknown regex option "${key}" (allowed: pattern, flags)${hint}`,
				);
			}
		}
		if (typeof value.pattern !== 'string') {
			throw expectError(taskName, `${path}.pattern`, 'must be a string');
		}
		if (value.flags !== undefined && typeof value.flags !== 'string') {
			throw expectError(taskName, `${path}.flags`, 'must be a string');
		}
		pattern = value.pattern;
		flags = value.flags;
	} else {
		throw expectError(
			taskName,
			path,
			'must be a regex string or { pattern, flags? }',
		);
	}
	if (pattern.length === 0) {
		throw expectError(
			taskName,
			stringForm ? path : `${path}.pattern`,
			'must not be empty',
		);
	}
	if (flags !== undefined) {
		if (flags.includes('u') && flags.includes('v')) {
			throw expectError(
				taskName,
				`${path}.flags`,
				'regex flags "u" and "v" cannot be combined',
			);
		}
		const seen = new Set<string>();
		for (const flag of flags) {
			if (!allowedRegexFlags.has(flag)) {
				throw expectError(
					taskName,
					`${path}.flags`,
					`unsupported regex flag "${flag}" (allowed: i, m, s, u, v)`,
				);
			}
			if (seen.has(flag)) {
				throw expectError(
					taskName,
					`${path}.flags`,
					`duplicate regex flag "${flag}"`,
				);
			}
			seen.add(flag);
		}
		try {
			new RegExp('', flags);
		} catch (error) {
			throw expectError(
				taskName,
				`${path}.flags`,
				`invalid regex flags: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	const patternPath = stringForm ? path : `${path}.pattern`;
	const templateCheck = templateError(pattern, {
		allowed: TEMPLATE_NAMESPACES,
	});
	if (templateCheck !== null) {
		throw expectError(taskName, patternPath, templateCheck);
	}
	if (!templateHasVariables(pattern)) {
		const staticPattern = renderTemplate(pattern, {});
		try {
			new RegExp(staticPattern, flags ?? '');
		} catch (error) {
			throw expectError(
				taskName,
				patternPath,
				`invalid regex: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	return stringForm
		? pattern
		: { pattern, ...(flags === undefined ? {} : { flags }) };
};

const EXPECT_ASSERTION_KEYS = new Set([
	'all',
	'anyOf',
	'not',
	'contains',
	'notContains',
	'matches',
	'notMatches',
	'exitCode',
]);
const EXPECT_OUTPUT_KEYS = new Set([
	'contains',
	'notContains',
	'matches',
	'notMatches',
]);
const EXPECT_MODIFIER_KEYS = new Set(['stream']);
const EXPECT_ALLOWED_KEYS = [
	'all',
	'anyOf',
	'not',
	'contains',
	'notContains',
	'matches',
	'notMatches',
	'exitCode',
	'stream',
];

type ExpectScope = {
	allowExitCode: boolean;
};

const normalizeExpectStream = (
	value: unknown,
	path: string,
	taskName: string,
): ExpectStream => {
	if (value !== 'stdout' && value !== 'stderr' && value !== 'combined') {
		throw expectError(
			taskName,
			path,
			`must be "stdout", "stderr" or "combined" (got ${JSON.stringify(value)})`,
		);
	}
	return value;
};

const normalizeExitCodeExpectation = (
	value: unknown,
	path: string,
	taskName: string,
): ExitCodeExpectation => {
	if (typeof value === 'number') {
		if (!Number.isInteger(value) || value < 0) {
			throw expectError(
				taskName,
				path,
				'must be a non-negative integer or "nonZero"',
			);
		}
		return value;
	}
	if (value === 'nonZero') {
		return value;
	}
	throw expectError(
		taskName,
		path,
		'must be a non-negative integer or "nonZero"',
	);
};

const attachStream = <T extends object>(
	node: T,
	stream: ExpectStream | undefined,
): T & { stream?: ExpectStream } =>
	stream === undefined ? node : { ...node, stream };

const mapExpectations = (
	items: unknown[],
	map: (item: unknown, index: number) => RuntimeExpectExpr,
): RuntimeExpectExpr[] => items.map(map);

const unknownExpectKeyMessage = (key: string): string => {
	const suggestion = suggestName(key, EXPECT_ALLOWED_KEYS);
	const hint = suggestion === null ? '' : `. Did you mean "${suggestion}"?`;
	return `unknown expectation key "${key}" (allowed: ${EXPECT_ALLOWED_KEYS.join(', ')})${hint}`;
};

function normalizeExpect(
	value: unknown,
	path: string,
	taskName: string,
	scope: { allowExitCode: false },
): RuntimeTaskExpectExpr;
function normalizeExpect(
	value: unknown,
	path: string,
	taskName: string,
	scope: ExpectScope,
): RuntimeExpectExpr;
function normalizeExpect(
	value: unknown,
	path: string,
	taskName: string,
	scope: ExpectScope,
): RuntimeExpectExpr {

	if (!isPlainRecord(value)) {
		throw expectError(
			taskName,
			path,
			'must be an object with one assertion key and optional modifiers; e.g. { contains: "ok" }',
		);
	}
	const keys = Object.keys(value);
	for (const key of keys) {
		if (
			!EXPECT_ASSERTION_KEYS.has(key) &&
			!EXPECT_MODIFIER_KEYS.has(key)
		) {
			throw expectError(taskName, path, unknownExpectKeyMessage(key));
		}
	}
	const assertionKeys = keys.filter((key) => EXPECT_ASSERTION_KEYS.has(key));
	if (assertionKeys.length !== 1) {
		throw expectError(
			taskName,
			path,
			assertionKeys.length === 0
				? keys.length === 0
					? 'must not be empty; expected one assertion key'
					: `must contain exactly one assertion key (got: ${keys.join(', ')})`
				: `must contain exactly one assertion key (got: ${assertionKeys.join(', ')}). To require all of them, wrap them in an "all" group: all: [ { … }, { … } ]`,
		);
	}
	const key = assertionKeys[0] as string;
	const node = value[key];
	const hasStream = Object.hasOwn(value, 'stream');
	if (hasStream && !EXPECT_OUTPUT_KEYS.has(key)) {
		throw expectError(
			taskName,
			`${path}.stream`,
			`stream is not allowed on "${key}" (only on contains, notContains, matches, notMatches). stream is a leaf modifier: put it on the output leaf, e.g. all: [ { contains: "x", stream: "stderr" } ]`,
		);
	}
	const stream = hasStream
		? normalizeExpectStream(value.stream, `${path}.stream`, taskName)
		: undefined;
	switch (key) {
		case 'all':
		case 'anyOf': {
			if (!Array.isArray(node) || node.length === 0) {
				throw expectError(
					taskName,
					`${path}.${key}`,
					'must be a non-empty list of expectations',
				);
			}
			const children = mapExpectations(node, (child, index) =>
				normalizeExpect(
					child,
					`${path}.${key}[${index}]`,
					taskName,
					scope,
				),
			);
			return key === 'all' ? { all: children } : { anyOf: children };
		}
		case 'not':
			return {
				not: normalizeExpect(node, `${path}.not`, taskName, scope),
			};
		case 'contains':
		case 'notContains': {
			if (typeof node !== 'string') {
				throw expectError(taskName, `${path}.${key}`, 'must be a string');
			}
			if (node.length === 0) {
				throw expectError(
					taskName,
					`${path}.${key}`,
					'must not be empty; use a non-empty substring (matches takes a regex)',
				);
			}
			const templateCheck = templateError(node, {
				allowed: TEMPLATE_NAMESPACES,
			});
			if (templateCheck !== null) {
				throw expectError(taskName, `${path}.${key}`, templateCheck);
			}
			return key === 'contains'
				? attachStream({ contains: node }, stream)
				: attachStream({ notContains: node }, stream);
		}
		case 'matches':
		case 'notMatches': {
			const spec = normalizeRegexSpec(node, `${path}.${key}`, taskName);
			return key === 'matches'
				? attachStream({ matches: spec }, stream)
				: attachStream({ notMatches: spec }, stream);
		}
		case 'exitCode': {
			if (!scope.allowExitCode) {
				throw expectError(
					taskName,
					`${path}.exitCode`,
					'exitCode is not allowed at task level; use a step expect. Attach the expect to a step: run: [ { command: "…", expect: { exitCode: 0 } } ]',
				);
			}
			return {
				exitCode: normalizeExitCodeExpectation(
					node,
					`${path}.exitCode`,
					taskName,
				),
			};
		}
		default:
			throw expectError(taskName, path, unknownExpectKeyMessage(key));
	}
}

type RawScriptStep =
	| string
	| { script: string; expect?: unknown; log?: LogLevel };
type RawCommandStep =
	| string
	| { command: string; expect?: unknown; log?: LogLevel };

const normalizeRawStepExpectations = (
	value: unknown,
	stepKey: 'scripts' | 'run',
	taskName: string,
): unknown => {
	if (value === undefined) {
		return value;
	}
	const isArray = Array.isArray(value);
	const entries: unknown[] = isArray ? value : [value];
	const normalized = entries.map((entry, index) => {
		if (
			!isPlainRecord(entry) ||
			!Object.hasOwn(entry, 'expect') ||
			entry.expect === undefined
		) {
			return entry;
		}
		return {
			...entry,
			expect: normalizeExpect(
				entry.expect,
				`${stepKey}[${index}].expect`,
				taskName,
				{ allowExitCode: true },
			),
		};
	});
	return isArray ? normalized : normalized[0];
};

const preNormalizeExpectations = (value: unknown): unknown => {
	if (!isPlainRecord(value) || !Array.isArray(value.tasks)) {
		return value;
	}
	const tasks = value.tasks as unknown[];
	return {
		...value,
		tasks: tasks.map((task) => {
			if (!isPlainRecord(task) || typeof task.name !== 'string') {
				return task;
			}
			const normalized: Record<string, unknown> = { ...task };
			if (Object.hasOwn(task, 'expect') && task.expect !== undefined) {
				normalized.expect = normalizeExpect(
					task.expect,
					'expect',
					task.name,
					{ allowExitCode: false },
				);
			}
			if (Object.hasOwn(task, 'scripts') && task.scripts !== undefined) {
				normalized.scripts = normalizeRawStepExpectations(
					task.scripts,
					'scripts',
					task.name,
				);
			}
			if (Object.hasOwn(task, 'run') && task.run !== undefined) {
				normalized.run = normalizeRawStepExpectations(
					task.run,
					'run',
					task.name,
				);
			}
			return normalized;
		}),
	};
};

const assertEnvEntryNames = (entries: unknown, scopePrefix: string): void => {
	if (!isPlainRecord(entries)) {
		return;
	}
	for (const name of Object.keys(entries)) {
		if (!ENV_NAME_PATTERN.test(name)) {
			throw envNameError(scopePrefix, name);
		}
	}
};

/**
 * Validate the manifest parts whose rules are also modeled as schema-visible
 * checks but whose user-facing errors must stay the targeted messages from the
 * normalizers: run before zod so those messages win over generic schema issues.
 */
const preNormalizeManifest = (value: unknown): unknown => {
	if (isPlainRecord(value)) {
		assertEnvEntryNames(value.env, '');
		if (Array.isArray(value.tasks)) {
			for (const task of value.tasks) {
				if (isPlainRecord(task) && typeof task.name === 'string') {
					assertEnvEntryNames(task.env, `task "${task.name}": `);
				}
			}
		}
	}
	return preNormalizeExpectations(value);
};

/** Render a zod issue path as `tasks[0].run[1].expect`. */
const formatIssuePath = (segments: ReadonlyArray<PropertyKey>): string => {
	let text = '';
	for (const segment of segments) {
		if (typeof segment === 'number') {
			text += `[${segment}]`;
			continue;
		}
		const key = String(segment);
		text = text.length === 0 ? key : `${text}.${key}`;
	}
	return text.length === 0 ? '<root>' : text;
};

const stepTemplateError = (
	value: string,
	matrixNames: ReadonlySet<string>,
): string | null =>
	templateError(value, {
		allowed: TEMPLATE_NAMESPACES,
		names: { matrix: matrixNames },
	});

const normalizeScripts = (
	value: RawScriptStep | RawScriptStep[] | undefined,
	taskName: string,
	matrixNames: ReadonlySet<string>,
): StepSpec[] => {
	const entries =
		value === undefined ? [] : Array.isArray(value) ? value : [value];
	return entries.map((entry, index): StepSpec => {
		const path = `scripts[${index}]`;
		if (typeof entry === 'string') {
			const matrixError = stepTemplateError(entry, matrixNames);
			if (matrixError !== null) {
				throw expectError(taskName, path, matrixError);
			}
			return { kind: 'script', value: entry, expect: null, log: null };
		}
		const matrixError = stepTemplateError(entry.script, matrixNames);
		if (matrixError !== null) {
			throw expectError(taskName, path, matrixError);
		}
		const expect =
			entry.expect === undefined
				? null
				: normalizeExpect(entry.expect, `${path}.expect`, taskName, {
						allowExitCode: true,
					});
		return { kind: 'script', value: entry.script, expect, log: entry.log ?? null };
	});
};

const normalizeCommands = (
	value: RawCommandStep | RawCommandStep[] | undefined,
	taskName: string,
	matrixNames: ReadonlySet<string>,
): StepSpec[] => {
	const entries =
		value === undefined ? [] : Array.isArray(value) ? value : [value];
	return entries.map((entry, index): StepSpec => {
		const path = `run[${index}]`;
		if (typeof entry === 'string') {
			const matrixError = stepTemplateError(entry, matrixNames);
			if (matrixError !== null) {
				throw expectError(taskName, path, matrixError);
			}
			return { kind: 'command', value: entry, expect: null, log: null };
		}
		const matrixError = stepTemplateError(entry.command, matrixNames);
		if (matrixError !== null) {
			throw expectError(taskName, path, matrixError);
		}
		const expect =
			entry.expect === undefined
				? null
				: normalizeExpect(entry.expect, `${path}.expect`, taskName, {
						allowExitCode: true,
					});
		return {
			kind: 'command',
			value: entry.command,
			expect,
			log: entry.log ?? null,
		};
	});
};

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
	entries: Record<string, MatrixScalar | MatrixScalar[]>,
): MatrixSpec[] =>
	Object.entries(entries).map(([name, value]) => {
		const values = (Array.isArray(value) ? value : [value]).map((entry) =>
			String(entry),
		);
		const seen = new Set<string>();
		for (const entry of values) {
			if (seen.has(entry)) {
				throw new ConfigError(`Duplicate value in matrix.${name}: ${entry}`);
			}
			const inspected = inspectTemplate(entry);
			if (inspected.issue !== null || inspected.variables.length > 0) {
				throw new ConfigError(
					`matrix.${name}: value ${JSON.stringify(entry)} may not use templates; matrix values are literal strings`,
				);
			}
			seen.add(entry);
		}
		return { name, values };
	});

type RawContainerEnvironment = z.infer<typeof containerEnvironmentSchema>;
type RawContainerLimits = z.infer<typeof containerLimitsSchema>;
type RawContainerCache = z.infer<typeof containerCacheSchema>;
type RawContainerMount = z.infer<typeof containerMountSchema>;
type RawBackendOverride = z.infer<typeof backendOverrideSchema>;
type RawBackendDefinition = z.infer<typeof backendDefinitionSchema>;

const normalizeContainerEnvironment = (
	value: RawContainerEnvironment | undefined,
): ContainerEnvironment => {
	if (value === undefined) {
		return { kind: 'image', image: DEFAULT_CONTAINER_IMAGE };
	}
	if ('image' in value) {
		return { kind: 'image', image: value.image };
	}
	return {
		kind: 'containerfile',
		containerfile: value.containerfile,
		context: value.context,
		buildArgs: value.buildArgs ?? {},
	};
};

const normalizeContainerLimits = (
	value: RawContainerLimits | undefined,
): ContainerLimits => ({
	memory: value?.memory ?? null,
	cpus: value?.cpus ?? null,
	pids: value?.pids ?? null,
});

const normalizeContainerCache = (
	value: RawContainerCache | undefined,
): ContainerCacheConfig => {
	if (value === false) {
		return { enabled: false, paths: { ...DEFAULT_CONTAINER_CACHE_PATHS } };
	}
	return {
		enabled: true,
		paths: {
			fnm: value?.fnm ?? DEFAULT_CONTAINER_CACHE_PATHS.fnm,
			pm: value?.pm ?? DEFAULT_CONTAINER_CACHE_PATHS.pm,
			npm: value?.npm ?? DEFAULT_CONTAINER_CACHE_PATHS.npm,
			xdg: value?.xdg ?? DEFAULT_CONTAINER_CACHE_PATHS.xdg,
			browsers: value?.browsers ?? DEFAULT_CONTAINER_CACHE_PATHS.browsers,
		},
	};
};

const normalizeContainerMount = (value: RawContainerMount): ContainerMount =>
	'volume' in value
		? {
			kind: 'volume',
			volume: value.volume,
			path: value.path,
			readOnly: value.readOnly ?? false,
		}
		: {
			kind: 'host',
			host: value.host,
			path: value.path,
			readOnly: value.readOnly ?? false,
		};

const normalizeContainerConfig = (
	raw: Extract<RawBackendDefinition, { type: 'container' }>,
): ContainerBackendConfig => ({
	type: 'container',
	runtime: raw.runtime ?? 'podman',
	concurrency: raw.concurrency ?? 1,
	environment: normalizeContainerEnvironment(raw.environment),
	network: raw.network ?? null,
	limits: normalizeContainerLimits(raw.limits),
	cache: normalizeContainerCache(raw.cache),
	mounts: (raw.mounts ?? []).map(normalizeContainerMount),
});

const normalizeBackendDefinition = (
	name: string,
	raw: RawBackendDefinition,
): BackendConfig => {
	const scope = `backend "${name}"`;
	if (raw.type === 'host') {
		if (raw.concurrency !== undefined && raw.concurrency !== 1) {
			throw new ConfigError(
				`${scope}: host backend is serial-only; concurrency must be 1`,
			);
		}
		return { type: 'host', concurrency: 1 };
	}
	const config = normalizeContainerConfig(raw);
	validateBackendConfig(config, scope);
	return config;
};

const normalizeBackendOverride = (
	raw: RawBackendOverride,
): BackendOverride => {
	const override: BackendOverride = {};
	if (raw.runtime !== undefined) {
		override.runtime = raw.runtime;
	}
	if (raw.concurrency !== undefined) {
		override.concurrency = raw.concurrency;
	}
	if (raw.environment !== undefined) {
		override.environment = normalizeContainerEnvironment(raw.environment);
	}
	if (raw.network !== undefined) {
		override.network = raw.network;
	}
	if (raw.limits !== undefined) {
		override.limits = normalizeContainerLimits(raw.limits);
	}
	if (raw.cache !== undefined) {
		override.cache = normalizeContainerCache(raw.cache);
	}
	if (raw.mounts !== undefined) {
		override.mounts = raw.mounts.map(normalizeContainerMount);
	}
	return override;
};

export function parseYamlConfig(
	source: string,
	sourceLabel = 'smoke.config.yml',
): unknown {
	try {
		return parseYaml(source);
	} catch (error) {
		throw new ConfigError(
			`${sourceLabel} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

export function validateConfig(
	value: unknown,
	sourceLabel = 'smoke.config.yml',
): SmokeConfig {
	let prepared: unknown;
	try {
		prepared = preNormalizeManifest(value);
	} catch (error) {
		if (error instanceof ConfigError) {
			throw new ConfigError(`${sourceLabel} is invalid:\n${error.message}`);
		}
		throw error;
	}
	const parsed = configSchema.safeParse(prepared);
	if (!parsed.success) {
		const issues = parsed.error.issues
			.map((issue) => `${formatIssuePath(issue.path)}: ${issue.message}`)
			.join('\n');
		throw new ConfigError(`${sourceLabel} is invalid:\n${issues}`);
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
	const envFiles = normalizeEnvFiles(raw.envFile);
	const env = normalizeEnvEntries(raw.env, '');
	const copyExclude =
		raw.copy?.exclude === undefined
			? [...DEFAULT_COPY_EXCLUDE]
			: [...raw.copy.exclude];
	const rawBackends = raw.backends ?? {};
	if (Object.hasOwn(rawBackends, 'host')) {
		throw new ConfigError(
			'backend "host" is reserved for the built-in host backend',
		);
	}
	const rawContainer = rawBackends.container;
	if (rawContainer !== undefined && rawContainer.type !== 'container') {
		throw new ConfigError('backend "container": must be a container backend');
	}
	const backends: Record<string, BackendConfig> = {};
	for (const [name, definition] of Object.entries(rawBackends)) {
		backends[name] = normalizeBackendDefinition(name, definition);
	}
	const rawPolicy = raw.policy;
	const policy: BackendPolicySpec = {
		backend: rawPolicy?.backend ?? null,
		overrides:
			rawPolicy?.overrides === undefined
				? null
				: normalizeBackendOverride(rawPolicy.overrides),
	};

	const seen = new Set<string>();
	const tasks: Task[] = raw.tasks.map((task) => {
		if (seen.has(task.name)) {
			throw new ConfigError(`Duplicate task name: ${task.name}`);
		}
		seen.add(task.name);

		const taskMatrix =
			task.matrix === undefined ? matrix : normalizeMatrix(task.matrix);
		const matrixNames = new Set(taskMatrix.map((spec) => spec.name));
		const taskEnv = normalizeEnvEntries(
			task.env,
			`task "${task.name}": `,
			matrixNames,
		);
		const taskEnvFiles = normalizeEnvFiles(task.envFile);
		const taskCopyExclude =
			task.copy?.exclude === undefined
				? [...copyExclude]
				: [...task.copy.exclude];
		const scripts = normalizeScripts(
			task.scripts as RawScriptStep | RawScriptStep[] | undefined,
			task.name,
			matrixNames,
		);
		const run = normalizeCommands(
			task.run as RawCommandStep | RawCommandStep[] | undefined,
			task.name,
			matrixNames,
		);
		const expect =
			task.expect === undefined
				? null
				: normalizeExpect(task.expect, 'expect', task.name, {
						allowExitCode: false,
					});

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
			expect,
			scripts,
			run,
			artifacts: task.artifacts ?? [],
			nodeVersions:
				task.node === undefined
					? globalNodeVersions
					: normalizeNodeVersions(task.node),
			timeoutMs: task.timeoutMs ?? globalTimeoutMs,
			backend: task.backend ?? null,
			overrides:
				task.overrides === undefined
					? null
					: normalizeBackendOverride(task.overrides),
			envFiles: [...envFiles, ...taskEnvFiles],
			env: { ...env, ...taskEnv },
			copyExclude: taskCopyExclude,
			log: task.log ?? null,
		};
	});

	const config: SmokeConfig = {
		nodeVersions: globalNodeVersions,
		timeoutMs: globalTimeoutMs,
		packages,
		packageManagers,
		peers,
		matrix,
		envFiles,
		env,
		copyExclude,
		backends,
		policy,
		log: raw.log ?? 'compact',
		tasks,
	};
	for (const task of tasks) {
		resolveEffectiveBackend({
			backends,
			policy,
			task: {
				name: task.name,
				backend: task.backend,
				overrides: task.overrides,
			},
		});
	}
	return config;
}

export function loadConfig(source: string): SmokeConfig {
	return validateConfig(parseYamlConfig(source), 'smoke.config.yml');
}
