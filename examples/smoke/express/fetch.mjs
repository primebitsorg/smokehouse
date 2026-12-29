const port = Number(process.env.PORT ?? 3000);
const baseUrl = `http://127.0.0.1:${port}`;

const assert = (condition, message) => {
	if (!condition) {
		throw new Error(message);
	}
};

const healthResponse = await fetch(`${baseUrl}/health`);
assert(healthResponse.ok, `GET /health returned ${healthResponse.status}`);
const health = await healthResponse.json();
assert(health.ok === true, `GET /health returned ${JSON.stringify(health)}`);

const idResponse = await fetch(`${baseUrl}/id`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ prefix: 'req_' }),
});
assert(idResponse.ok, `POST /id returned ${idResponse.status}`);
const result = await idResponse.json();
assert(
	typeof result.id === 'string' && result.id.startsWith('req_'),
	`POST /id returned ${JSON.stringify(result)}`,
);
assert(
	result.id.length > 'req_'.length,
	`POST /id returned an empty nanoid: "${result.id}"`,
);

const badResponse = await fetch(`${baseUrl}/id`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ prefix: 42 }),
});
assert(
	badResponse.status === 400,
	`POST /id with invalid prefix returned ${badResponse.status}, expected 400`,
);

const missingResponse = await fetch(`${baseUrl}/missing`);
assert(
	missingResponse.status === 404,
	`GET /missing returned ${missingResponse.status}, expected 404`,
);

console.log(`express ok: id=${result.id}`);
