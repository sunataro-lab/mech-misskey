/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 固有値の反復が収まらないときの $[matrix]・$[place] の画面

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import type { Component } from 'vue';
import type * as Matrix from '@/utility/mech-matrix.js';
import MkMfmMatrix from '@/components/MkMfmMatrix.vue';
import MkMfmPlace from '@/components/MkMfmPlace.vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { parsePlace, solvePlace } from '@/utility/place.js';

/** 何回目の固有値の計算から、収まらないことにするか */
const fail = vi.hoisted(() => ({ from: Infinity, calls: 0 }));

vi.mock('@/utility/mech-matrix.js', async (importOriginal) => {
	const original = await importOriginal<typeof Matrix>();
	const check = () => {
		if (++fail.calls >= fail.from) throw new original.MatrixError('noConverge');
	};
	return {
		...original,
		eigen: (a: number[][]) => { check(); return original.eigen(a); },
		// op=eig の計算は同じファイルの中で呼ぶので、外の口で投げる
		runMatrix: (p: Matrix.MatrixParams) => { if (p.op === 'eig') check(); return original.runMatrix(p); },
	};
});

function failFrom(n: number): void {
	fail.from = n;
	fail.calls = 0;
}

// IntersectionObserver が無い環境では、置いたらすぐ計算する
vi.stubGlobal('IntersectionObserver', undefined);

const global = { directives, components };
const PLACE = 'A=0,1;-2,-3 B=0;1 poles=-2+2i,-2-2i';

afterEach(() => {
	cleanup();
	failFrom(Infinity);
});

async function show(component: typeof MkMfmMatrix | typeof MkMfmPlace, source: string): Promise<HTMLElement> {
	const { container } = render(component as Component, { global, props: { source } });
	await vi.waitFor(() => expect(container.textContent).not.toBe(''));
	return container as HTMLElement;
}

describe('固有値の反復が収まらないとき', () => {
	test('matrix: 理由と原文を出す', async () => {
		failFrom(1);
		const el = await show(MkMfmMatrix, '1,2;3,4 op=eig');
		expect(el.textContent).toContain(i18n.ts._mech._matrix.noConverge);
		expect(el.textContent).toContain('1,2;3,4 op=eig');
	});

	test('place: A の固有値が出なければ、結果を出さない', async () => {
		failFrom(1);
		const r = solvePlace(parsePlace(PLACE));
		expect(r.kind === 'failed' && r.reason).toBe('noConverge');
		failFrom(1);
		expect((await show(MkMfmPlace, PLACE)).textContent).toContain(i18n.ts._mech._place.failedNoConverge);
	});

	test('place: A − BK の固有値だけ出なければ、K と開ループの極と応答は出し、確かめていないと知らせる', async () => {
		failFrom(2);
		const r = solvePlace(parsePlace(PLACE));
		if (r.kind !== 'ok') throw new Error(r.kind);
		expect(r.k[0]).toBeCloseTo(6, 12);
		expect(r.k[1]).toBeCloseTo(1, 12);
		expect(r.open.map(p => p[0]).sort()).toEqual([-1, -2]);
		expect([r.closed, r.mismatch, r.warn]).toEqual([null, null, false]);
		expect(r.response?.mode).toBe('step');

		failFrom(2);
		const text = (await show(MkMfmPlace, PLACE)).textContent;
		expect(text).toContain('K = [6, 1]');
		expect(text).toContain(i18n.ts._mech._place.openPoles);
		expect(text).toContain(i18n.ts._mech._place.notConverged);
		expect(text).toContain(i18n.ts._mech._place.closedNoConverge);
	});

	test('place: 収まれば、知らせは出ない', async () => {
		const text = (await show(MkMfmPlace, PLACE)).textContent;
		expect(text).toContain('K = [6, 1]');
		expect(text).not.toContain('undefined');
		expect(text).toContain('-2 ± 2j');
	});

	test('place: 条件が悪くて K を解けないときの文', async () => {
		const text = (await show(MkMfmPlace, 'A=1,0;0,1.00000000000001 B=1;1 poles=-1,-2')).textContent;
		expect(text).toContain(i18n.ts._mech._place.failedSingular);
		expect(text).toContain(i18n.ts._mech._place.openPoles);
	});
});
