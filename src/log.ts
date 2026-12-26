export type Logger = { line(text: string): void };

export function createLogger(write: (text: string) => void): Logger {
	return {
		line: (text) => {
			write(text);
		},
	};
}

