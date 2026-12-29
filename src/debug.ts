export type DebugLog = { line(text: string): void };

export type Debug = {
	readonly enabled: boolean;
	/** Log a diagnostic line without timing. */
	line(label: string): void;
	/** Run an action and log its label with the duration (also on failure). */
	step<T>(label: string, action: () => Promise<T> | T): Promise<T>;
};

export const formatDebugDuration = (durationMs: number): string =>
	durationMs < 1000
		? `${Math.max(0, Math.round(durationMs))}ms`
		: `${(durationMs / 1000).toFixed(2)}s`;

export const createDebug = (
	log: DebugLog,
	now: () => number,
	enabled: boolean,
): Debug => {
	if (!enabled) {
		return {
			enabled: false,
			line: () => undefined,
			step: async (_label, action) => action(),
		};
	}
	return {
		enabled: true,
		line: (label) => {
			log.line(`debug: ${label}`);
		},
		async step<T>(label: string, action: () => Promise<T> | T): Promise<T> {
			const started = now();
			try {
				return await action();
			} finally {
				log.line(
					`debug: ${label} (${formatDebugDuration(now() - started)})`,
				);
			}
		},
	};
};

export const noopDebug: Debug = createDebug(
	{ line: () => undefined },
	() => 0,
	false,
);

export const debugOf = (debug: Debug | undefined): Debug =>
	debug ?? noopDebug;
