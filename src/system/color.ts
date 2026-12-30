export type Colors = {
	green(text: string): string;
	redBold(text: string): string;
	dim(text: string): string;
};

const paint = (enabled: boolean, codes: string, text: string): string =>
	enabled ? `\u001b[${codes}m${text}\u001b[0m` : text;

export const createColors = (enabled: boolean): Colors => ({
	green: (text) => paint(enabled, '32', text),
	redBold: (text) => paint(enabled, '1;31', text),
	dim: (text) => paint(enabled, '2', text),
});
