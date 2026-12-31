// Joins truthy class names into one string; keeps BEM composition terse
// without pulling in an extra dependency.
export const cx = (...names) => names.filter(Boolean).join(' ');
