import type { BackendFactory } from '../backends/backend';
import { createBackendFactory } from '../backends/backendfactory';
import type { CommandResult } from '../system/command';
import type { RunnerDeps } from '../runner/context';
import { createRunReporter } from '../runner/reporter';
import { createLogger } from '../system/log';
import type { NodeRelease } from '../toolchain/nodeversions';
import type {
	PackageManagerRegistryName,
	PackageManagerRelease,
} from '../toolchain/packagemanagers';
import type { ConfigVariables } from '../config/variables';
import {
	createFakeCommandRunner,
	createFakeNodeReleaseIndex,
	createFakeNodeVersionManager,
	createFakePackageManagerVersionIndex,
	createFakePeerVersionIndex,
	createMemfsFs,
	type RecordedExec,
	type RecordedOutputChunk,
	type RecordedRun,
} from './fakes';
import { createPackageTarball } from './tarball';

export const createDeferred = <T,>() => {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
};

export const waitFor = async (predicate: () => boolean): Promise<void> => {
	for (let index = 0; index < 1000; index += 1) {
		if (predicate()) {
			return;
		}
		await Promise.resolve();
	}
	throw new Error('condition not reached');
};

export const DEMO_TARBALL = '/src/artifacts/demo-1.0.0.tgz';
export const OTHER_TARBALL = '/src/artifacts/demo-2.0.0.tgz';

export const DEFAULT_RELEASES: NodeRelease[] = [
	{
		version: '26.4.1',
		major: 26,
		codename: 'Lithium',
		npmVersion: '11.9.0',
		activeLts: true,
	},
	{
		version: '24.12.0',
		major: 24,
		codename: 'Krypton',
		npmVersion: '11.4.0',
		activeLts: true,
	},
	{
		version: '22.20.0',
		major: 22,
		codename: 'Jod',
		npmVersion: '10.9.2',
		activeLts: true,
	},
	{
		version: '20.19.4',
		major: 20,
		codename: 'Iron',
		npmVersion: '10.8.2',
		activeLts: false,
	},
];

// Stub tarballs are declared as empty fixtures (`{ [DEMO_TARBALL]: '' }`);
// materialize real (ascii-safe) tar archives from the file names so the
// identity reader can parse them from memfs bytes.
const materializeTarballs = (
	files: Record<string, string>,
): Record<string, string> =>
	Object.fromEntries(
		Object.entries(files).map(([file, content]) => {
			if (content.length > 0 || !file.endsWith('.tgz')) {
				return [file, content];
			}
			const match = /\/([^/]+)-(\d+\.\d+\.\d+)\.tgz$/.exec(file);
			if (match === null) {
				return [file, content];
			}
			return [
				file,
				createPackageTarball(
					JSON.stringify({ name: match[1], version: match[2] }),
				),
			];
		}),
	);

export const createHarness = (
	files: Record<string, string>,
	options: {
		respond?: (call: RecordedExec) => CommandResult | undefined;
		output?: (call: RecordedExec) => RecordedOutputChunk[];
		respondRun?: (call: RecordedRun) => CommandResult | undefined;
		keepRuns?: boolean;
		signal?: AbortSignal;
		releases?: NodeRelease[];
		packageManagers?: Partial<
			Record<PackageManagerRegistryName, PackageManagerRelease[]>
		>;
		peerVersions?: Record<string, string[]>;
		backends?: BackendFactory;
		availableParallelism?: () => number;
		variables?: ConfigVariables;
		verbose?: boolean;
		configPath?: string | null;
	} = {},
) => {
	const memfs = createMemfsFs(materializeTarballs(files));
	const commandRunner = createFakeCommandRunner(
		(call) =>
			options.respondRun?.(call) ?? { exitCode: 0, stdout: '', stderr: '' },
	);
	const nodevm = createFakeNodeVersionManager(options.respond, options.output);
	const lines: string[] = [];
	const log = createLogger((line) => {
		lines.push(line);
	});
	let tick = 0;
	const deps: RunnerDeps = {
		fs: memfs.fs,
		runner: commandRunner,
		nodevm: nodevm.manager,
		nodeReleases: createFakeNodeReleaseIndex(
			options.releases ?? DEFAULT_RELEASES,
		),
		packageManagerVersions: createFakePackageManagerVersionIndex(
			options.packageManagers ?? {},
		),
		peerVersions: createFakePeerVersionIndex(options.peerVersions ?? {}),
		backends: options.backends ?? createBackendFactory(),
		availableParallelism: options.availableParallelism ?? (() => 8),
		paths: { srcDir: '/src', outDir: '/out', runsDir: '/runs', pmDir: '/pm' },
		baseEnv: { PATH: '/usr/bin', HOME: '/home/test' },
		log,
		reporter: createRunReporter({
			log,
			verbose: options.verbose === true,
			color: false,
		}),
		configPath: options.configPath ?? null,
		now: () => {
			tick += 1000;
			return tick;
		},
		keepRuns: options.keepRuns ?? true,
		signal: options.signal,
		variables: options.variables,
	};
	return { deps, memfs, nodevm, commandRunner, lines };
};
