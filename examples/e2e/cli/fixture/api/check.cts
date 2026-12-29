import {
	ConfigError,
	DEFAULT_CONTAINER_IMAGE,
	DEFAULT_NODE_VERSION,
	DEFAULT_TIMEOUT_MS,
	createBackendFactory,
	createLogger,
	createNodeFs,
	createTranscript,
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

void [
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
