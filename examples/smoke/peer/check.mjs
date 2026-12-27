import { readFile } from 'node:fs/promises';

import { nanoid } from 'nanoid';

const peers = (process.env.SMOKE_PEERS ?? '').split(' ').filter(Boolean);
const expected = peers
	.map((entry) => {
		const separator = entry.lastIndexOf('@');
		return {
			name: entry.slice(0, separator),
			version: entry.slice(separator + 1),
		};
	})
	.find((peer) => peer.name === 'ms');
if (expected === undefined) {
	throw new Error(`SMOKE_PEERS is missing ms: ${process.env.SMOKE_PEERS}`);
}

const installed = JSON.parse(
	await readFile(
		new URL('./node_modules/ms/package.json', import.meta.url),
		'utf8',
	),
);
if (installed.version !== expected.version) {
	throw new Error(
		`expected ms@${expected.version}, installed ms@${installed.version}`,
	);
}

const id = nanoid();
if (id.length !== 21) {
	throw new Error(`nanoid returned ${id.length} chars`);
}

console.log(`peer ok: ms@${installed.version} nanoid=${id}`);
