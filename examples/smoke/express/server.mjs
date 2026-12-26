import express from 'express';
import { GoogleTranslator } from 'anylang/esm/translators/index.js';

const port = Number(process.env.PORT ?? 3000);
const translator = new GoogleTranslator();

const app = express();
app.use(express.json());

app.get('/health', (request, response) => {
	response.json({ ok: true });
});

app.post('/translate', async (request, response) => {
	const { text, from = 'en', to = 'de' } = request.body ?? {};

	if (typeof text !== 'string' || text.trim().length === 0) {
		response.status(400).json({ error: 'text must be a non-empty string' });
		return;
	}

	try {
		const translation = await translator.translate(text, from, to);
		if (typeof translation !== 'string' || translation.trim().length === 0) {
			response.status(502).json({ error: 'empty translation' });
			return;
		}
		response.json({ text, from, to, translation });
	} catch (error) {
		response.status(502).json({
			error: error instanceof Error ? error.message : String(error),
		});
	}
});

app.listen(port, '127.0.0.1', () => {
	console.log(`listening on http://127.0.0.1:${port}`);
});
