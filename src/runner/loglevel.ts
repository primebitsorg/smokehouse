import type { LogLevel } from '../config/config';

export const DEFAULT_LOG_LEVEL: LogLevel = 'compact';

export type LogLevelLayers = {
	/** CLI flag / `SMOKE_LOG` override; `null` defers to the manifest. */
	cliLevel: LogLevel | null;
	/** Manifest global `log:` level. */
	configLevel: LogLevel;
};

/** Effective level for a run (header, result line, failure block, install steps). */
export const resolveRunLogLevel = (
	layers: LogLevelLayers,
	taskLog: LogLevel | null,
): LogLevel => layers.cliLevel ?? taskLog ?? layers.configLevel;

/** Effective level for a single manifest step. */
export const resolveStepLogLevel = (
	layers: LogLevelLayers,
	stepLog: LogLevel | null,
	taskLog: LogLevel | null,
): LogLevel => layers.cliLevel ?? stepLog ?? taskLog ?? layers.configLevel;

/**
 * Level of the run frame (`==>` header, `PASS`/`FAIL`, failure block). A quiet
 * run that escalates one of its steps still prints its frame, so the escalated
 * step lines stay anchored to a run.
 */
export const resolveFrameLogLevel = (
	runLevel: LogLevel,
	stepLevels: readonly LogLevel[],
): LogLevel => {
	if (runLevel !== 'quiet') {
		return runLevel;
	}
	return stepLevels.some((level) => level !== 'quiet') ? 'compact' : 'quiet';
};
