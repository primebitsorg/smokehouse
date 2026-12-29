import { describe, expect, it } from 'vitest';

import {
	createDebug,
	formatDebugDuration,
	noopDebug,
} from './debug.js';

describe('createDebug', () => {
	it('formats durations in ms below a second and seconds above', () => {
		expect(formatDebugDuration(0)).toBe('0ms');
		expect(formatDebugDuration(12.6)).toBe('13ms');
		expect(formatDebugDuration(999)).toBe('999ms');
		expect(formatDebugDuration(1000)).toBe('1.00s');
		expect(formatDebugDuration(12_345)).toBe('12.35s');
	});

	it('logs step durations and keeps the action result', async () => {
		const lines: string[] = [];
		let tick = 0;
		const debug = createDebug(
			{ line: (text) => lines.push(text) },
			() => {
				tick += 25;
				return tick;
			},
			true,
		);

		const value = await debug.step('load something', async () => 'done');
		debug.line('marker');

		expect(value).toBe('done');
		expect(lines).toEqual([
			'debug: load something (25ms)',
			'debug: marker',
		]);
	});

	it('logs the duration even when the step throws', async () => {
		const lines: string[] = [];
		let tick = 0;
		const debug = createDebug(
			{ line: (text) => lines.push(text) },
			() => {
				tick += 10;
				return tick;
			},
			true,
		);

		await expect(
			debug.step('failing step', () => {
				throw new Error('boom');
			}),
		).rejects.toThrow('boom');
		expect(lines).toEqual(['debug: failing step (10ms)']);
	});

	it('is a no-op when disabled', async () => {
		const lines: string[] = [];
		const disabled = createDebug(
			{ line: (text) => lines.push(text) },
			() => 1000,
			false,
		);

		expect(disabled.enabled).toBe(false);
		expect(await disabled.step('step', () => 42)).toBe(42);
		disabled.line('hidden');
		expect(lines).toEqual([]);
		expect(noopDebug.enabled).toBe(false);
	});
});
