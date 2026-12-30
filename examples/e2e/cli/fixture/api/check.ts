import {
	ConfigError,
	DEFAULT_CONTAINER_IMAGE,
	DEFAULT_NODE_VERSION,
	DEFAULT_TIMEOUT_MS,
	createBackendFactory,
	createLogger,
	createNodeFs,
	createTranscript,
	defineConfig,
	evaluateExpect,
	formatSummary,
	loadConfig,
	mergeStubs,
	normalizeOutput,
	readPackageIdentity,
	renderConfigSchema,
	resolvePackages,
	runSmoke,
	runSmokehouse,
	type BackendFactory,
	type BackendProvenance,
	type CommandRunner,
	type ConfigVariables,
	type ContainerRuntime,
	type ExpectExpr,
	type Logger,
	type NodeReleaseIndex,
	type NodeVersionManager,
	type RunOutcome,
	type RunnerBackend,
	type RunnerDeps,
	type RunSmokehouseOptions,
	type RunSmokehouseResult,
	type SmokeConfig,
	type SmokeConfigFactory,
	type SmokeConfigInput,
	type WorkspaceFs,
} from 'smokehouse';

const manifest = `tasks:
  - name: app
    run: echo hi
`;
const config: SmokeConfig = loadConfig(manifest);
const expr: ExpectExpr = { contains: 'hi', stream: 'stdout' };
const transcript = createTranscript();
transcript.append(normalizeOutput('ok\r\n'));
const assertion = evaluateExpect(
	expr,
	{ exitCode: 0, stdout: 'hi', stderr: '', combined: 'hi' },
	{ env: {} },
	'expect',
);
const options: RunSmokehouseOptions = {
	config,
	srcDir: '.',
	outDir: './out',
	runsDir: './runs',
	task: 'app',
	keep: false,
	noCache: true,
	flushCache: false,
	log: createLogger((line: string) => void line),
};
const run = (): Promise<RunSmokehouseResult> => runSmokehouse(options);
const log: Logger = createLogger(() => undefined);
const fs: WorkspaceFs = createNodeFs();
const runner: CommandRunner = {
	run: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
};
const factory: BackendFactory = createBackendFactory();
type SampleOutcome = RunOutcome;
type SampleBackend = RunnerBackend;
type SampleProvenance = BackendProvenance;
type SampleRuntime = ContainerRuntime;
type SampleIndex = NodeReleaseIndex;
type SampleNodevm = NodeVersionManager;
type SampleDeps = RunnerDeps;
type SampleVars = ConfigVariables;
const summary: string = formatSummary([]);
const schema: string = renderConfigSchema();
const error: ConfigError = new ConfigError('x');
const inputConfig: SmokeConfigInput = {
	tasks: [{ name: 'app', run: 'echo hi' }],
};
const definedConfig: SmokeConfigInput = defineConfig(inputConfig);
const definedFactory: SmokeConfigFactory = defineConfig(
	async (env: Record<string, string | undefined>) => ({
		tasks: [{ name: `task-${env.FLAG ?? 'none'}`, run: 'echo hi' }],
	}),
);
const expectConfig: SmokeConfigInput = {
	tasks: [
		{
			name: 'typed-expect',
			expect: {
				all: [
					{ contains: 'ok', stream: 'stdout' },
					{ matches: { pattern: '^ok$', flags: 'im' } },
					{ not: { notContains: 'bad' } },
				],
			},
			run: [
				{
					command: 'echo ok',
					expect: {
						anyOf: [{ exitCode: 0 }, { exitCode: 'nonZero' }],
					},
				},
			],
		},
	],
};
// @ts-expect-error unknown assertion key must be rejected in SmokeConfigInput
const badExpectKey: SmokeConfigInput = { tasks: [{ name: 'bad', expect: { contain: 'x' }, run: 'echo x' }] };
// @ts-expect-error invalid stream value must be rejected in SmokeConfigInput
const badExpectStream: SmokeConfigInput = { tasks: [{ name: 'bad', expect: { contains: 'x', stream: 'both' }, run: 'echo x' }] };
// @ts-expect-error exitCode is step-only and not allowed at task level
const badTaskExitCode: SmokeConfigInput = { tasks: [{ name: 'bad', expect: { exitCode: 0 }, run: 'echo x' }] };
// @ts-expect-error a node must have exactly one assertion key
const duplicateAssertionKeys: SmokeConfigInput = { tasks: [{ name: 'bad', expect: { contains: 'a', notContains: 'b' }, run: 'echo x' }] };
// @ts-expect-error stream is allowed only on output leaves
const groupStream: SmokeConfigInput = { tasks: [{ name: 'bad', expect: { all: [{ contains: 'a' }], stream: 'stdout' }, run: 'echo x' }] };
// @ts-expect-error all requires at least one child expectation
const emptyAll: SmokeConfigInput = { tasks: [{ name: 'bad', expect: { all: [] }, run: 'echo x' }] };
// @ts-expect-error exitCode is step-only even inside nested groups
const nestedTaskExitCode: SmokeConfigInput = { tasks: [{ name: 'bad', expect: { all: [{ not: { exitCode: 1 } }] }, run: 'echo x' }] };
// @ts-expect-error step expect rejects a second assertion key
const badStepExpect: SmokeConfigInput = { tasks: [{ name: 'bad', run: [{ command: 'echo x', expect: { contains: 'a', matches: 'b' } }] }] };
// @ts-expect-error defineConfig must reject unknown expectation keys
const badDefineConfig = defineConfig({ tasks: [{ name: 'bad', expect: { contain: 'x' }, run: 'echo x' }] });

void [
	definedConfig,
	definedFactory,
	expectConfig,
	badExpectKey,
	badExpectStream,
	badTaskExitCode,
	duplicateAssertionKeys,
	groupStream,
	emptyAll,
	nestedTaskExitCode,
	badStepExpect,
	badDefineConfig,
	assertion,
	run,
	log,
	fs,
	runner,
	factory,
	DEFAULT_CONTAINER_IMAGE,
	DEFAULT_NODE_VERSION,
	DEFAULT_TIMEOUT_MS,
	summary,
	schema,
	error,
	resolvePackages,
	mergeStubs,
	readPackageIdentity,
	runSmoke,
];
