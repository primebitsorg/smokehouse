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

const text = 'Hello world';
const translateResponse = await fetch(`${baseUrl}/translate`, {
	method: 'POST',
	headers: { 'content-type': 'application/json' },
	body: JSON.stringify({ text, from: 'en', to: 'de' }),
});
assert(
	translateResponse.ok,
	`POST /translate returned ${translateResponse.status}`,
);
const result = await translateResponse.json();
assert(
	typeof result.translation === 'string' && result.translation.trim().length > 0,
	`POST /translate returned an empty translation for "${text}"`,
);
assert(
	result.translation.toLowerCase() !== text.toLowerCase(),
	`POST /translate returned the source text: "${result.translation}"`,
);

const missingResponse = await fetch(`${baseUrl}/missing`);
assert(
	missingResponse.status === 404,
	`GET /missing returned ${missingResponse.status}, expected 404`,
);

console.log(`express ok: "${text}" → "${result.translation}"`);
