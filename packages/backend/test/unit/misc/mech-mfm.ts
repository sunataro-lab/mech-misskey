/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { parseCountdownTime } from '@/misc/mech-mfm.js';

// packages/frontend-shared/js/mfm-extra.ts の写し。2 つの写しの突き合わせは frontend の test/unit/mech-12-b5-w2.test.ts
describe('parseCountdownTime', () => {
	test('時差つきの ISO 8601 と UNIX 時刻の秒', () => {
		expect(parseCountdownTime('2026-12-10T21:00+09:00')).toBe(Date.UTC(2026, 11, 10, 12));
		expect(parseCountdownTime('2026-12-10 12:00:30.5z')).toBe(Date.UTC(2026, 11, 10, 12, 0, 30, 500));
		expect(parseCountdownTime('1796904000')).toBe(1796904000_000);
		expect(parseCountdownTime('2026-12-10T21:00')).toBeNull();
	});

	test('暦に無い日は読まない', () => {
		for (const day of ['2026-02-29', '2026-02-30', '2026-02-31', '2026-04-31', '2026-06-31', '2026-09-31', '2026-11-31', '2100-02-29', '2028-02-30']) {
			expect(parseCountdownTime(`${day}T00:00:00Z`), day).toBeNull();
		}
		expect(parseCountdownTime('2028-02-29T00:00:00Z')).toBe(Date.UTC(2028, 1, 29));
		expect(parseCountdownTime('2000-02-29T00:00:00Z')).toBe(Date.UTC(2000, 1, 29));
		expect(parseCountdownTime('2026-04-30T00:00:00Z')).toBe(Date.UTC(2026, 3, 30));
	});

	test('時差は 23:59 まで', () => {
		expect(parseCountdownTime('2026-01-01T00:00:00+14:00')).toBe(Date.UTC(2025, 11, 31, 10));
		expect(parseCountdownTime('2026-01-01T00:00:00-23:59')).toBe(Date.UTC(2026, 0, 1, 23, 59));
		for (const offset of ['+24:00', '-24:00', '+09:60', '-99:99']) {
			expect(parseCountdownTime(`2026-01-01T00:00:00${offset}`), offset).toBeNull();
		}
	});
});
