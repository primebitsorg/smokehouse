import { createServer } from 'node:http';

const port = 43123;

const server = createServer((request, response) => {
	response.end('ok');
});

await new Promise((resolve, reject) => {
	server.once('error', reject);
	server.listen(port, '127.0.0.1', resolve);
});

const response = await fetch(`http://127.0.0.1:${port}/`);
const text = await response.text();
if (!response.ok || text !== 'ok') {
	throw new Error(`unexpected response: ${response.status} ${text}`);
}

await new Promise((resolve) => server.close(resolve));
console.log(`port ok: ${port}`);