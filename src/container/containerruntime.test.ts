import { describe, expect, it } from 'vitest';

import { createFakeCommandRunner } from '../__tests__/fakes';
import type { CommandResult } from '../system/command';
import {
	CliContainerRuntime,
	buildCreateContainerArgs,
	buildExecArgs,
	parseProbeResult,
	type ContainerCreateSpec,
} from './containerruntime';

const ok = (stdout = ''): CommandResult => ({
	exitCode: 0,
	stdout,
	stderr: '',
});

const spec: ContainerCreateSpec = {
	image: 'img:1',
	name: 'smokehouse-x',
	labels: { a: 'b' },
	mounts: [
		{ source: '/host/out', target: '/tmp/smokehouse/out', readOnly: false },
		{ source: 'vol', target: '/var/cache/fixtures', readOnly: true },
	],
	network: 'pasta',
	limits: { memory: '4g', cpus: 2, pids: 512 },
	shmSize: '1g',
	entrypoint: '/bin/sleep',
	command: ['infinity'],
};

describe('container runtime argument builders', () => {
	it('builds create arguments with mounts, security flags and limits', () => {
		expect(buildCreateContainerArgs(spec)).toEqual([
			'create',
			'--name',
			'smokehouse-x',
			'--label',
			'a=b',
			'-v',
			'/host/out:/tmp/smokehouse/out',
			'-v',
			'vol:/var/cache/fixtures:ro',
			'--network',
			'pasta',
			'--memory',
			'4g',
			'--cpus',
			'2',
			'--pids-limit',
			'512',
			'--cap-drop=ALL',
			'--security-opt=no-new-privileges',
			'--shm-size=1g',
			'--entrypoint',
			'/bin/sleep',
			'img:1',
			'infinity',
		]);
	});

	it('builds exec arguments with cwd and defined env only', () => {
		expect(
			buildExecArgs('cid', ['fnm', 'exec', '--', 'node', '-v'], {
				cwd: '/workdir',
				env: { FOO: 'bar', MISSING: undefined, EMPTY: '' },
			}),
		).toEqual([
			'exec',
			'-w',
			'/workdir',
			'-e',
			'FOO=bar',
			'-e',
			'EMPTY=',
			'cid',
			'fnm',
			'exec',
			'--',
			'node',
			'-v',
		]);
	});

	it('parses probe results for podman and docker', () => {
		expect(
			parseProbeResult(
				'podman',
				JSON.stringify({
					host: { security: { rootless: true } },
					version: { Version: '5.0.0' },
				}),
			),
		).toEqual({
			usable: true,
			rootless: true,
			version: '5.0.0',
			reason: null,
		});
		expect(
			parseProbeResult(
				'podman',
				JSON.stringify({ host: { security: { rootless: false } } }),
			),
		).toMatchObject({ usable: true, rootless: false });
		expect(
			parseProbeResult(
				'docker',
				JSON.stringify({
					ServerVersion: '27.0.0',
					SecurityOptions: ['name=seccomp', 'name=rootless'],
				}),
			),
		).toEqual({
			usable: true,
			rootless: true,
			version: '27.0.0',
			reason: null,
		});
	});
});

describe('CliContainerRuntime — probe and images', () => {
	it('probes the runtime and reports unusable runtimes', async () => {
		const runner = createFakeCommandRunner((call) => {
			if (call.args[0] === 'info') {
				return ok(
					JSON.stringify({
						host: { security: { rootless: true } },
						version: { Version: '5.0.0' },
					}),
				);
			}
			return { exitCode: 1, stdout: '', stderr: 'boom' };
		});
		const runtime = new CliContainerRuntime('podman', runner, {
			PATH: '/usr/bin',
		});
		const probe = await runtime.probe({ timeoutMs: 1000 });

		expect(probe).toMatchObject({ usable: true, rootless: true });
		expect(runner.calls[0]?.command).toBe('podman');
		expect(runner.calls[0]?.args).toEqual(['info', '--format', 'json']);
		expect(runner.calls[0]?.options.env).toEqual({ PATH: '/usr/bin' });

		const failing = new CliContainerRuntime(
			'podman',
			createFakeCommandRunner(() => ({
				exitCode: 1,
				stdout: '',
				stderr: 'no runtime',
			})),
			{ PATH: '/usr/bin' },
		);
		await expect(failing.probe({ timeoutMs: 1000 })).resolves.toEqual({
			usable: false,
			rootless: false,
			version: null,
			reason: 'no runtime',
		});
	});

	it('pulls an image when inspect fails and parses id and digest', async () => {
		let inspected = 0;
		const runner = createFakeCommandRunner((call) => {
			if (call.args[0] === 'image') {
				inspected += 1;
				if (inspected === 1) {
					return { exitCode: 1, stdout: '', stderr: 'not found' };
				}
				return ok(
					JSON.stringify([
						{
							Id: 'sha256:abc',
							RepoDigests: ['repo@sha256:def'],
							Config: { Env: ['PATH=/usr/local/bin:/usr/bin', 'LANG=C'] },
						},
					]),
				);
			}
			if (call.args[0] === 'pull') {
				return ok();
			}
			return { exitCode: 1, stdout: '', stderr: 'unexpected' };
		});
		const runtime = new CliContainerRuntime('docker', runner, {
			PATH: '/usr/bin',
		});

		const info = await runtime.ensureImage('repo:latest', { timeoutMs: 1000 });

		expect(info).toEqual({
			imageId: 'sha256:abc',
			digest: 'sha256:def',
			envPath: '/usr/local/bin:/usr/bin',
		});
		expect(runner.calls.map((call) => call.args[0])).toEqual([
			'image',
			'pull',
			'image',
		]);
	});

	it('does not stream image inspect output to onOutput', async () => {
		let inspected = 0;
		const runner = createFakeCommandRunner((call) => {
			if (call.args[0] === 'image') {
				inspected += 1;
				if (inspected === 1) {
					return { exitCode: 1, stdout: '', stderr: 'not found' };
				}
				return ok(JSON.stringify([{ Id: 'sha256:abc', Config: { Env: [] } }]));
			}
			if (call.args[0] === 'pull' || call.args[0] === 'build') {
				return ok();
			}
			return { exitCode: 1, stdout: '', stderr: 'unexpected' };
		});
		const runtime = new CliContainerRuntime('podman', runner, {
			PATH: '/usr/bin',
		});
		const onOutput = () => undefined;

		await runtime.ensureImage('repo:latest', { timeoutMs: 1000, onOutput });
		await runtime.buildImage(
			{
				containerfile: '/src/Containerfile',
				context: '/src',
				buildArgs: {},
				tag: 'localhost/smokehouse-env:test',
			},
			{ timeoutMs: 1000, onOutput },
		);

		const inspectCalls = runner.calls.filter((call) => call.args[0] === 'image');
		expect(inspectCalls).toHaveLength(3);
		for (const call of inspectCalls) {
			expect(call.options.onOutput).toBeUndefined();
		}
		const streamingCalls = runner.calls.filter(
			(call) => call.args[0] === 'pull' || call.args[0] === 'build',
		);
		expect(streamingCalls).toHaveLength(2);
		for (const call of streamingCalls) {
			expect(call.options.onOutput).toBe(onOutput);
		}
	});

	it('builds an image with build args and inspects the tag', async () => {
		const runner = createFakeCommandRunner((call) => {
			if (call.args[0] === 'build') {
				return ok();
			}
			if (call.args[0] === 'image') {
				return ok(JSON.stringify([{ Id: 'sha256:built' }]));
			}
			return { exitCode: 1, stdout: '', stderr: '' };
		});
		const runtime = new CliContainerRuntime('podman', runner, {
			PATH: '/usr/bin',
		});

		const info = await runtime.buildImage(
			{
				containerfile: '/src/smoke/Containerfile',
				context: '/src/smoke',
				buildArgs: { BROWSER: 'chromium' },
				tag: 'localhost/smokehouse-env:key',
			},
			{ timeoutMs: 1000 },
		);

		expect(info).toEqual({
			imageId: 'sha256:built',
			digest: null,
			envPath: null,
		});
		expect(runner.calls[0]?.args).toEqual([
			'build',
			'-f',
			'/src/smoke/Containerfile',
			'-t',
			'localhost/smokehouse-env:key',
			'--build-arg',
			'BROWSER=chromium',
			'/src/smoke',
		]);
	});
});

describe('CliContainerRuntime — volumes, containers and exec', () => {
	it('creates and removes labeled volumes idempotently', async () => {
		let volumeExists = false;
		const runner = createFakeCommandRunner((call) => {
			if (call.args[0] === 'volume' && call.args[1] === 'inspect') {
				return volumeExists
					? ok()
					: { exitCode: 1, stdout: '', stderr: 'missing' };
			}
			if (call.args[0] === 'volume' && call.args[1] === 'create') {
				volumeExists = true;
				return ok();
			}
			if (call.args[0] === 'volume' && call.args[1] === 'ls') {
				return ok('v1\nv2\n');
			}
			if (call.args[0] === 'volume' && call.args[1] === 'rm') {
				return ok();
			}
			return { exitCode: 1, stdout: '', stderr: '' };
		});
		const runtime = new CliContainerRuntime('podman', runner, {
			PATH: '/usr/bin',
		});

		await runtime.ensureVolume('vol', { a: 'b' }, { timeoutMs: 1000 });
		await runtime.ensureVolume('vol', { a: 'b' }, { timeoutMs: 1000 });
		expect(
			runner.calls.filter((call) => call.args[1] === 'create'),
		).toHaveLength(1);
		expect(
			runner.calls.find((call) => call.args[1] === 'create')?.args,
		).toEqual(['volume', 'create', '--label', 'a=b', 'vol']);

		await runtime.removeVolumesByLabel({ env: 'key' }, { timeoutMs: 1000 });
		const rmCall = runner.calls.find((call) => call.args[1] === 'rm');
		expect(rmCall?.args).toEqual(['volume', 'rm', '-f', 'v1', 'v2']);
	});

	it('creates, execs in, and inspects containers and copies files', async () => {
		const runner = createFakeCommandRunner((call) => {
			if (call.args[0] === 'create') {
				return ok('cid-1\n');
			}
			if (call.args[0] === 'exec') {
				return { exitCode: 3, stdout: 'out', stderr: 'err' };
			}
			if (call.args[0] === 'ps') {
				return ok('c1\nc2\n');
			}
			if (call.args[0] === 'inspect') {
				return ok(JSON.stringify({ managed: 'true', session: 's1' }));
			}
			return ok();
		});
		const runtime = new CliContainerRuntime('podman', runner, {
			PATH: '/usr/bin',
		});

		const id = await runtime.createContainer(spec, { timeoutMs: 1000 });
		expect(id).toBe('cid-1');
		expect(runner.calls[0]?.args).toEqual(buildCreateContainerArgs(spec));

		const result = await runtime.execInContainer(
			'cid-1',
			['bash', '-c', 'exit 3'],
			{ cwd: '/tmp/smokehouse/work', env: { FOO: 'bar' }, timeoutMs: 500 },
		);
		expect(result).toEqual({ exitCode: 3, stdout: 'out', stderr: 'err' });
		const execCall = runner.calls.find((call) => call.args[0] === 'exec');
		expect(execCall?.args).toEqual([
			'exec',
			'-w',
			'/tmp/smokehouse/work',
			'-e',
			'FOO=bar',
			'cid-1',
			'bash',
			'-c',
			'exit 3',
		]);

		await runtime.copyIntoContainer(
			'cid-1',
			'/host/work',
			'/tmp/smokehouse/work',
			{ timeoutMs: 1000 },
		);
		await runtime.copyFromContainer(
			'cid-1',
			'/tmp/smokehouse/work/report.txt',
			'/out/report.txt',
			{ timeoutMs: 1000 },
		);
		expect(runner.calls[2]?.args).toEqual([
			'cp',
			'/host/work',
			'cid-1:/tmp/smokehouse/work',
		]);
		expect(runner.calls[3]?.args).toEqual([
			'cp',
			'cid-1:/tmp/smokehouse/work/report.txt',
			'/out/report.txt',
		]);

		await expect(
			runtime.listContainerIdsByLabel(
				{ managed: 'true' },
				{ timeoutMs: 1000 },
			),
		).resolves.toEqual(['c1', 'c2']);
		await expect(
			runtime.inspectContainerLabels('c1', { timeoutMs: 1000 }),
		).resolves.toEqual({ managed: 'true', session: 's1' });
		expect(runner.calls.map((call) => call.args[0])).toEqual([
			'create',
			'exec',
			'cp',
			'cp',
			'ps',
			'inspect',
		]);
	});

	it('forwards container exec output with stream info', async () => {
		const received: Array<{ chunk: string; stream: string }> = [];
		const runner = createFakeCommandRunner((call) => {
			if (call.args[0] === 'exec') {
				call.options.onOutput?.('out\n', 'stdout');
				call.options.onOutput?.('err\n', 'stderr');
				return { exitCode: 0, stdout: 'out\n', stderr: 'err\n' };
			}
			return ok();
		});
		const runtime = new CliContainerRuntime('podman', runner, {
			PATH: '/usr/bin',
		});

		await runtime.execInContainer('cid-1', ['bash', '-c', 'x'], {
			cwd: '/tmp/smokehouse/work',
			env: {},
			timeoutMs: 1000,
			onOutput: (chunk, stream) => received.push({ chunk, stream }),
		});

		expect(received).toEqual([
			{ chunk: 'out\n', stream: 'stdout' },
			{ chunk: 'err\n', stream: 'stderr' },
		]);
	});
});
