import type { OutputBuffers } from '../config/assertions';
import type { ExpectStream } from '../config/config';

/** Step kind a failure happened in; `install` is the dependency install, `global-install` a global stub install. */
export type RunStepKind = 'install' | 'global-install' | 'scripts' | 'run';

export type RunFailureStep = {
	kind: RunStepKind;
	index: number;
	command: string;
};

/**
 * Structured description of a failed run, attached to `RunResult.failure` and
 * `RunOutcome.failure`. `error` keeps the plain message for API compatibility;
 * the reporter renders the failure block from these fields.
 */
export type RunFailureInfo = {
	/** Config file the run came from; null when unknown (inline config or manifest). */
	configPath: string | null;
	taskName: string;
	step: RunFailureStep | null;
	expectPath: string | null;
	message: string;
	stream: ExpectStream | null;
	exitCode: number | null;
	output: OutputBuffers;
	transcriptPath: string | null;
};

export type RunStepFailureDetails = {
	step: RunFailureStep | null;
	expectPath: string | null;
	stream: ExpectStream | null;
	exitCode: number | null;
	output: OutputBuffers;
	/**
	 * Reason shown in the failure block and summary index when it differs from
	 * the thrown message (assertion failures keep `Assertion failed at <path>: …`
	 * as the API-compat `error` string but report the bare assertion message).
	 */
	reason?: string | null;
};

export const emptyOutput = (): OutputBuffers => ({
	stdout: '',
	stderr: '',
	combined: '',
});

/** Run failure carrying the structured details the reporter needs to explain it. */
export class RunStepFailure extends Error {
	public readonly details: RunStepFailureDetails;

	constructor(message: string, details: RunStepFailureDetails) {
		super(message);
		this.name = 'RunStepFailure';
		this.details = details;
	}
}

export type RunFailureContext = {
	configPath: string | null;
	taskName: string;
	transcriptPath: string | null;
};

export const describeRunFailure = (
	failure: unknown,
	context: RunFailureContext,
): RunFailureInfo => {
	if (failure instanceof RunStepFailure) {
		return {
			configPath: context.configPath,
			taskName: context.taskName,
			step: failure.details.step,
			expectPath: failure.details.expectPath,
			message: failure.details.reason ?? failure.message,
			stream: failure.details.stream,
			exitCode: failure.details.exitCode,
			output: failure.details.output,
			transcriptPath: context.transcriptPath,
		};
	}
	return {
		configPath: context.configPath,
		taskName: context.taskName,
		step: null,
		expectPath: null,
		message: failure instanceof Error ? failure.message : String(failure),
		stream: null,
		exitCode: null,
		output: emptyOutput(),
		transcriptPath: context.transcriptPath,
	};
};

/** Manifest location of a run failure (e.g. `tasks[app].run[1]`, `tasks[app].expect`). */
export const formatFailureLocation = (failure: RunFailureInfo): string => {
	const { taskName, step } = failure;
	if (step !== null) {
		if (step.kind === 'scripts') {
			return `tasks[${taskName}].scripts[${step.index}]`;
		}
		if (step.kind === 'run') {
			return `tasks[${taskName}].run[${step.index}]`;
		}
		return `tasks[${taskName}]`;
	}
	return failure.expectPath === null
		? `tasks[${taskName}]`
		: `tasks[${taskName}].expect`;
};

/** Failure reason with the assertion path when one failed. */
export const formatFailureReason = (failure: RunFailureInfo): string =>
	failure.expectPath === null
		? failure.message
		: `${failure.expectPath}: ${failure.message}`;
