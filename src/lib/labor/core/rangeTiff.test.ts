import { describe, expect, it } from 'vitest';
import { expectedLength } from './rangeTiff';

describe('Range-Antworten', () => {
	it('Länge aus Content-Range', () => {
		expect(expectedLength('bytes 13351950-13542479/47889003')).toBe(190530);
		expect(expectedLength('bytes 0-1023/*')).toBe(1024);
		expect(expectedLength(null)).toBeNull();
		expect(expectedLength('bytes */47889003')).toBeNull();
	});
});
