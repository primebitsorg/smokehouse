import express from 'express';
import { nanoid } from 'nanoid';

const port = Number(process.env.PORT ?? 3000);

const app = express();
app.use(express.json());

app.get('/health', (request, response) => {
	response.json({ ok: true });
});

app.post('/id', (request, response) => {
	const { prefix = '' } = request.body ?? {};

	if (typeof prefix !== 'string') {
		response.status(400).json({ error: 'prefix must be a string' });
		return;
	}

	response.json({ id: `${prefix}${nanoid()}` });
});

app.listen(port, '127.0.0.1', () => {
	console.log(`listening on http://127.0.0.1:${port}`);
});
