import { nanoid } from 'nanoid';

export function App() {
	return (
		<main>
			<h1>smokehouse react example</h1>
			<output id="result">ok {nanoid()}</output>
		</main>
	);
}
