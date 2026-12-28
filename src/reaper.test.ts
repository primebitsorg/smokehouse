import { describe, expect, it } from 'vitest';

import { reapSession } from './reaper.js';

describe('reapSession', () => {
	it('kills and removes containers from ps and journal, then removes the session dir', () => {
		const commands: string[][] = [];
		let removedDir = false;

		reapSession({
			runtimeName: 'podman',
			sessionId: 'session-1',
			sessionDir: '/runtime/smokehouse-sessions/session-1',
			runCommand: (args) => {
				commands.push(args);
				if (args[0] === 'ps') {
					return 'c-ps\n';
				}
				return '';
			},
			readJournal: () =>
				JSON.stringify({
					containers: [{ id: 'c-journal' }, { id: 'c-ps' }],
				}),
			removeSessionDir: () => {
				removedDir = true;
			},
		});

		expect(commands).toContainEqual([
			'ps',
			'-a',
			'--filter',
			'label=io.smokehouse.session=session-1',
			'--format',
			'{{.ID}}',
		]);
		expect(commands).toContainEqual(['kill', 'c-ps']);
		expect(commands).toContainEqual(['kill', 'c-journal']);
		expect(commands).toContainEqual(['rm', '-f', 'c-ps']);
		expect(commands).toContainEqual(['rm', '-f', 'c-journal']);
		expect(removedDir).toBe(true);
	});
});
