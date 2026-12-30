import { parse as parseDotenv } from 'dotenv';

import { ConfigError } from '../system/errors';
import type { WorkspaceFs } from '../system/fs';

const ENTRY_PATTERN = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=/;
const EXPORT_PREFIX = /^(\s*)export\s+/;

const isIgnoredLine = (line: string): boolean => {
	const trimmed = line.trim();
	return trimmed.length === 0 || trimmed.startsWith('#');
};

const findClosingDoubleQuote = (text: string, start: number): number => {
	for (let index = start; index < text.length; index += 1) {
		const char = text[index];
		if (char === '\\') {
			index += 1;
			continue;
		}
		if (char === '"') {
			return index;
		}
	}
	return -1;
};

type ScanState = { multiline: boolean };

const scanLine = (
	line: string,
	lineNumber: number,
	filePath: string,
	state: ScanState,
): string => {
	if (state.multiline) {
		const closing = findClosingDoubleQuote(line, 0);
		if (closing !== -1) {
			state.multiline = false;
		}
		return line;
	}
	if (isIgnoredLine(line)) {
		return line;
	}
	if (!ENTRY_PATTERN.test(line)) {
		throw new ConfigError(
			`env file ${filePath}:${lineNumber}: invalid entry ${JSON.stringify(line.trim())}`,
		);
	}
	const cleaned = line.replace(EXPORT_PREFIX, '$1');
	const equals = cleaned.indexOf('=');
	const value = cleaned.slice(equals + 1).trimStart();
	if (value.startsWith('"') && findClosingDoubleQuote(value, 1) === -1) {
		state.multiline = true;
	}
	return cleaned;
};

export function parseEnvContent(
	filePath: string,
	content: string,
): Record<string, string> {
	const state: ScanState = { multiline: false };
	const lines = content.split(/\r?\n/);
	const cleaned: string[] = [];
	for (const [index, line] of lines.entries()) {
		cleaned.push(scanLine(line, index + 1, filePath, state));
	}
	if (state.multiline) {
		throw new ConfigError(
			`env file ${filePath}: unterminated double-quoted value`,
		);
	}
	return parseDotenv(cleaned.join('\n'));
}

export async function readEnvFile(
	fs: WorkspaceFs,
	filePath: string,
	options: { optional: boolean },
): Promise<Record<string, string> | null> {
	if (!(await fs.exists(filePath))) {
		if (options.optional) {
			return null;
		}
		throw new ConfigError(`env file ${filePath}: file not found`);
	}
	let content: string;
	try {
		content = await fs.readText(filePath);
	} catch (error) {
		throw new ConfigError(
			`env file ${filePath}: cannot be read (${
				error instanceof Error ? error.message : String(error)
			})`,
		);
	}
	return parseEnvContent(filePath, content);
}
