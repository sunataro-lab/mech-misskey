/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// mech.11 の総点検で直したゲームの守りの試験（Mech-Misskey で追加）。utility だけを読み込む

import { describe, expect, test } from 'vitest';
import { SANDBOX_LIMITS, clampCoord, emptyDoc, validateDoc } from '@/utility/gear-sandbox.js';

describe('砂場の座標の範囲', () => {
	const L = SANDBOX_LIMITS.coord;

	test('範囲の外は端に収め、中はそのまま', () => {
		expect(clampCoord(L + 123)).toBe(L);
		expect(clampCoord(-L - 1)).toBe(-L);
		expect(clampCoord(42)).toBe(42);
	});

	test('margin のぶん内側に寄せる（遊星のひとそろいの腕の長さ）', () => {
		expect(clampCoord(L, 42)).toBe(L - 42);
		expect(clampCoord(-L, 42)).toBe(-(L - 42));
		expect(clampCoord(10, 2 * L)).toBe(0);
	});

	test('収めた座標の軸と遊星の軸は、保存して読み直せる', () => {
		const d = emptyDoc();
		const a = 2 * (24 + 18) / 2;
		const cx = clampCoord(L + 50, a);
		d.shafts.push({ id: 'sun', x: cx, y: 0, mount: null, motor: null, brake: false, output: false });
		d.shafts.push({ id: 'arm', x: cx, y: 0, mount: null, motor: null, brake: false, output: false });
		d.parts.push({ id: 'k', kind: 'carrier', shaft: 'arm', layer: 1 });
		d.shafts.push({ id: 'p1', x: cx + a, y: 0, mount: 'k', motor: null, brake: false, output: false });
		expect(validateDoc(JSON.parse(JSON.stringify(d)))).not.toBeNull();
		// 収めないと読み直せない（前の版で砂場が空になった形）
		d.shafts[2].x = L + 50 + a;
		expect(validateDoc(JSON.parse(JSON.stringify(d)))).toBeNull();
	});
});
