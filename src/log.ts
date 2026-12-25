export type Logger = { line(text: string): void };

export function createLogger(write: (text: string) => void): Logger {
	return {
		line: (text) => {
			write(text);
		},
	};
}

export function prefixLogger(logger: Logger, prefix: string): Logger {
	return {
		line: (text) => {
			for (const line of text.split(/\r?\n/)) {
				if (line.trim().length > 0) {
					logger.line(`${prefix} ${line}`);
				}
			}
		},
	};
}
