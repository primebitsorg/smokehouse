import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';

import { App } from './App';

afterEach(cleanup);

test('renders a generated id', () => {
	render(<App />);

	const heading = screen.getByRole('heading', {
		level: 1,
		name: 'smokehouse react example',
	});
	expect(heading.textContent).toBe('smokehouse react example');

	const output = screen.getByText(/^ok [\w-]{21}$/);
	expect(output.tagName).toBe('OUTPUT');
});
