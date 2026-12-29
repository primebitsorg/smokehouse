// Curated public surface of the smokehouse package. Only the contracts listed
// here (and the types they reference) are part of the programmatic API;
// workspace/session/reaper and CLI internals stay private.

export {
	runSmokehouse,
	type EnvAssignment,
	type RunSmokehouseCommonOptions,
	type RunSmokehouseConfigInput,
	type RunSmokehouseLog,
	type RunSmokehouseOptions,
	type RunSmokehouseResult,
} from './facade.js';

export {
	DEFAULT_CONTAINER_IMAGE,
	DEFAULT_NODE_VERSION,
	DEFAULT_TIMEOUT_MS,
	defineConfig,
	loadConfig,
	type BackendConfig,
	type ConfigEnvironment,
	type BackendOverride,
	type BackendPolicySpec,
	type ContainerBackendConfig,
	type ContainerCacheConfig,
	type ContainerCachePaths,
	type ContainerEnvironment,
	type ContainerLimits,
	type ContainerMount,
	type ContainerNetwork,
	type ExitCodeExpectation,
	type ExpectExpr,
	type ExpectStream,
	type HostBackendConfig,
	type MatrixSpec,
	type PackageInstallMode,
	type PackageManagerName,
	type PackageManagerOnIncompatible,
	type PackageManagerSpec,
	type PackageSpec,
	type PeerSpec,
	type RegexSpec,
	type SmokeConfig,
	type SmokeConfigFactory,
	type SmokeConfigInput,
	type StepSpec,
	type Task,
} from './config.js';
export type { ContainerRuntime as ContainerRuntimePreference } from './config.js';
export type { ConfigModuleLoader, ConfigFormat } from './configloader.js';

export { ConfigError } from './errors.js';

export { formatSummary, runSmoke, type RunOutcome } from './runner.js';

export {
	createBackendFactory,
	DEFAULT_BACKEND_PREFERENCE,
} from './backendfactory.js';
export type { BackendFactoryOptions } from './containerbackend.js';
export type {
	BackendAvailability,
	BackendCapabilities,
	BackendExecuteOptions,
	BackendFactory,
	BackendFactoryContext,
	BackendKind,
	BackendPrepareOptions,
	BackendProvenance,
	BackendRuntime,
	RunRequest,
	RunResult,
	RunnerBackend,
} from './backend.js';
export type {
	ContainerBuildSpec,
	ContainerCreateSpec,
	ContainerExecOptions,
	ContainerMountSpec,
	ContainerOperationOptions,
	ContainerRuntime,
	ContainerRuntimeFactory,
	ContainerRuntimeName,
	ImageInfo,
	RuntimeProbe,
} from './containerruntime.js';

export { SpawnCommandRunner } from './command.js';
export type {
	CommandOptions,
	CommandResult,
	CommandRunner,
	OutputHandler,
	OutputStream,
} from './command.js';
export { createNodeFs } from './fs.js';
export type {
	DirEntry,
	FileStat,
	MkdirOptions,
	WorkspaceFs,
} from './fs.js';
export { createLogger } from './log.js';
export type { Logger } from './log.js';

export type {
	RunDeps,
	RunnerDeps,
	RunnerPaths,
} from './context.js';
export type { ConfigVariables, ResolvedVariables } from './variables.js';

export { FnmNodeVersionManager } from './nodevm.js';
export type {
	EnsureOptions,
	NodeVersionManager,
} from './nodevm.js';
export { HttpNodeReleaseIndex } from './nodeversions.js';
export type {
	NodeRelease,
	NodeReleaseIndex,
	ResolvedNodeVersion,
} from './nodeversions.js';
export { HttpPackageManagerVersionIndex } from './packagemanagers.js';
export type {
	PackageManagerRegistryName,
	PackageManagerRelease,
	PackageManagerVersionIndex,
	ResolvedPackageManager,
} from './packagemanagers.js';
export { HttpPeerVersionIndex } from './peers.js';
export type { PeerVersionIndex, ResolvedPeer } from './peers.js';
export type { MatrixValue } from './matrix.js';

export {
	createTranscript,
	evaluateExpect,
	normalizeOutput,
} from './assertions.js';
export type {
	AssertionFailure,
	ExpectTarget,
	ExpectTemplateView,
	OutputBuffers,
	Transcript,
} from './assertions.js';

export {
	mergeStubs,
	readPackageIdentity,
	resolvePackages,
} from './artifacts.js';
export type { PackageIdentity, ResolvedPackage } from './artifacts.js';

export { renderConfigSchema } from './schema.js';
