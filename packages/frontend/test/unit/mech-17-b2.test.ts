/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 3D の図の線の前後、CFD の記録の間引き、切り替えのボタンの読み上げ、慣性の換算とステッピングモーターの範囲の文の試験

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import { i18n } from '@/i18n.js';
import MkMech3dView from '@/components/MkMech3dView.vue';
import MkMfmArm6 from '@/components/MkMfmArm6.vue';
import MkMfmAttitude from '@/components/MkMfmAttitude.vue';
import MkMfmFrame3d from '@/components/MkMfmFrame3d.vue';
import MkMfmInertia from '@/components/MkMfmInertia.vue';
import MkMfmOde from '@/components/MkMfmOde.vue';
import MkMfmQuartercar from '@/components/MkMfmQuartercar.vue';
import MkMfmReentry from '@/components/MkMfmReentry.vue';
import MkMfmStepper from '@/components/MkMfmStepper.vue';
import MkMfmVib2 from '@/components/MkMfmVib2.vue';
import MkMfmWindturbine from '@/components/MkMfmWindturbine.vue';
import { PLOT_MAX_POINTS, thin } from '@/utility/cfd-analysis.js';
import { autoScale, deformedShape, parseFrame3d, solveFrame3d } from '@/utility/frame3d.js';
import { MFM_CATALOG, exampleBody } from '@/utility/mech-mfm-catalog.js';
import { VIEW3D_MAX_CROSS_SEGMENTS, boundingSphere, drawOrder, rotateView } from '@/utility/mech-view3d.js';
import type { Vec3 } from '@/utility/mech-view3d.js';

async function draw(component: Component, source: string) {
	const r = render(component, { props: { source }, global: { directives, components } });
	await nextTick();
	await nextTick();
	return r;
}

beforeEach(() => {
	// IntersectionObserver が無い環境では、すぐに見えたことになる（mech-seen.ts）
	vi.stubGlobal('IntersectionObserver', undefined);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

/** 折れ線どうしが画面で交わる所の奥行きの差（正なら a が奥）。差のいちばん大きい所。交わらなければ 0 */
function gapAtCrossing(a: Vec3[], b: Vec3[]): number {
	let gap = 0;
	for (let i = 0; i + 1 < a.length; i++) {
		for (let j = 0; j + 1 < b.length; j++) {
			// a_i + t (a_{i+1} − a_i) = b_j + u (b_{j+1} − b_j) をクラメルの公式で解く
			const [r, s, w] = [[0, 1].map(k => a[i + 1][k] - a[i][k]), [0, 1].map(k => b[j + 1][k] - b[j][k]), [0, 1].map(k => b[j][k] - a[i][k])];
			const det = -r[0] * s[1] + r[1] * s[0];
			if (Math.abs(det) < 1e-9) continue;
			const t = (-w[0] * s[1] + w[1] * s[0]) / det;
			const u = (r[0] * w[1] - r[1] * w[0]) / det;
			if (t < 0 || t > 1 || u < 0 || u > 1) continue;
			const g = a[i][2] + t * (a[i + 1][2] - a[i][2]) - b[j][2] - u * (b[j + 1][2] - b[j][2]);
			if (Math.abs(g) > Math.abs(gap)) gap = g;
		}
	}
	return gap;
}

describe('3D の図の線を描く順', () => {
	test('平均の奥行きが逆でも、交わる所で奥にある線を先に描く', () => {
		// 0 は左が手前・右がずっと奥（平均は奥）だが、x = 10 で交わる所では奥行き 10 で、1（奥行き 30）より手前
		const long: Vec3[] = [[0, 0, 0], [100, 0, 100]];
		const short: Vec3[] = [[10, -5, 30], [10, 5, 30]];
		expect(drawOrder([long, short])).toEqual([1, 0]);
		expect(drawOrder([short, long])).toEqual([0, 1]);
	});

	test('交わらない線・つながった線は、平均の奥行きの順（奥が先、同じなら渡した順）', () => {
		const at = (x: number, z: number): Vec3[] => [[x, 0, z], [x, 10, z]];
		expect(drawOrder([at(0, 1), at(20, 3), at(40, 2), at(60, 3)])).toEqual([1, 3, 2, 0]);
		// 端の点でつながる 2 本
		expect(drawOrder([[[0, 0, 0], [10, 0, 4]], [[10, 0, 4], [10, 10, 9]]])).toEqual([1, 0]);
		expect(drawOrder([])).toEqual([]);
		expect(drawOrder([[], [[1, 1, 1]]])).toHaveLength(2);
	});

	test('三すくみでも止まらず、どの線も 1 回ずつ', () => {
		// 三角に組んだ 3 本: どれも次の線の手前を通る
		const tri = [0, 1, 2].map((k): Vec3[] => {
			const rot = (x: number, y: number, z: number): Vec3 => {
				const a = k * 2 * Math.PI / 3;
				return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];
			};
			return [rot(-20, -5, -5), rot(20, -5, 5)];
		});
		const gaps = [gapAtCrossing(tri[0], tri[1]), gapAtCrossing(tri[1], tri[2]), gapAtCrossing(tri[2], tri[0])];
		expect(new Set(gaps.map(Math.sign)).size).toBe(1);
		expect(gaps[0]).not.toBe(0);
		expect([...drawOrder(tri)].sort()).toEqual([0, 1, 2]);
	});

	test.each([['tower P=20', -35, 25], ['tower P=20', 60, 45], ['tower levels=6 P=20', -35, 25], ['portal P=10', -35, 25]] as const)('%s（yaw %d・pitch %d）は、交わる組がどれも正しい前後', (src, yaw, pitch) => {
		const model = parseFrame3d(src);
		const res = solveFrame3d(model);
		const s = 94 / boundingSphere(model.nodes).r;
		const lines = [
			...model.members.map(([a, b]) => [model.nodes[a], model.nodes[b]]),
			...deformedShape(model, res, autoScale(model, res)),
		].map(l => l.map((v): Vec3 => {
			const [x, y, z] = rotateView(v, yaw, pitch);
			return [s * x, -s * y, s * z];
		}));
		const mean = (l: Vec3[]) => l.reduce((a, p) => a + p[2], 0) / l.length;
		const place = new Map(drawOrder(lines).map((i, k) => [i, k]));
		let wrong = 0;
		let wrongByMean = 0;
		for (let i = 0; i < lines.length; i++) {
			for (let j = 0; j < i; j++) {
				const g = gapAtCrossing(lines[i], lines[j]);
				if (Math.abs(g) < 2e-3) continue;
				if ((g > 0) !== (place.get(i)! < place.get(j)!)) wrong++;
				if ((g > 0) !== (mean(lines[i]) > mean(lines[j]))) wrongByMean++;
			}
		}
		// 平均の奥行きだけでは逆になる組がある形
		expect(wrongByMean).toBeGreaterThan(0);
		expect(wrong).toBe(0);
	});

	test('線分が上限を超えたら、平均の奥行きの順のまま', () => {
		const long: Vec3[] = [[0, 0, 0], [100, 0, 100]];
		const short: Vec3[] = [[10, -5, 30], [10, 5, 30]];
		// 遠くに置いた、交わらない折れ線
		const pad = (n: number): Vec3[] => Array.from({ length: n + 1 }, (_, k): Vec3 => [1000 + k, 1000, -100]);
		expect(drawOrder([long, short, pad(VIEW3D_MAX_CROSS_SEGMENTS - 2)])).toEqual([1, 0, 2]);
		expect(drawOrder([long, short, pad(VIEW3D_MAX_CROSS_SEGMENTS - 1)])).toEqual([0, 1, 2]);
	});

	test('図の折れ線もその順で描き、読み上げの名前には回し方が付く', () => {
		// 初めの向き（yaw −35°・pitch 25°）で、a は平均の奥行きでは奥だが、b と交わる所では手前
		const a: Vec3[] = [[-1, 0.5, -1], [0, 0, 1]];
		const b: Vec3[] = [[-1, 1, 0], [1, -1, 0.5]];
		const [va, vb] = [a, b].map(l => l.map((v): Vec3 => {
			const [x, y, z] = rotateView(v, -35, 25);
			return [x, -y, z];
		}));
		expect(gapAtCrossing(va, vb)).toBeLessThan(-0.5);
		expect(va[0][2] + va[1][2]).toBeGreaterThan(vb[0][2] + vb[1][2]);
		const r = render(MkMech3dView, {
			props: { frame: [[-1, -1, -1], [1, 1, 1]], lines: [{ pts: a, cls: 'tension' }, { pts: b, cls: 'compression' }], ariaLabel: 'test' },
			global: { directives, components },
		});
		const drawn = [...r.container.querySelectorAll('polyline')].map(e => e.getAttribute('class') ?? '');
		expect(drawn).toHaveLength(2);
		expect(drawn[0]).toContain('compression');
		expect(drawn[1]).toContain('tension');
		expect(r.container.querySelector('svg')!.getAttribute('aria-label')).toBe(i18n.tsx._mech._view3d.label({ label: 'test' }));
	});
});

describe('CFD の記録の間引き', () => {
	test('上限までならそのまま。超えたら一定の間隔で、最後の点は残す', () => {
		const t = (n: number) => Array.from({ length: n }, (_, k) => k);
		expect(thin([], [])).toEqual([]);
		expect(thin([1, 2], [3, 4])).toEqual([[1, 3], [2, 4]]);
		expect(thin(t(PLOT_MAX_POINTS), t(PLOT_MAX_POINTS))).toHaveLength(PLOT_MAX_POINTS);
		// 2,500 点は 3 つおきの 834 点（0, 3, …, 2499。最後の 2499 も 3 の倍数）
		const a = thin(t(2500), t(2500).map(v => -v));
		expect(a).toHaveLength(834);
		expect(a[1]).toEqual([3, -3]);
		expect(a[a.length - 1]).toEqual([2499, -2499]);
		// 2,501 点は、間隔に乗らない最後の 2500 を足して 835 点
		const b = thin(t(2501), t(2501));
		expect(b).toHaveLength(835);
		expect(b[b.length - 1]).toEqual([2500, 2500]);
	});
});

describe('切り替えのボタンのまとまり', () => {
	const example = (name: string) => exampleBody(MFM_CATALOG.find(e => e.name === name)!)!;
	const view = () => i18n.ts._mech._viewSwitch;

	test.each([
		['reentry', MkMfmReentry, () => [view()]],
		['attitude', MkMfmAttitude, () => [view()]],
		['ode', MkMfmOde, () => [view()]],
		['frame3d', MkMfmFrame3d, () => [view()]],
		['quartercar', MkMfmQuartercar, () => [view()]],
		['windturbine', MkMfmWindturbine, () => [view(), i18n.ts._mech._windturbine.spanSwitch]],
		['vib2', MkMfmVib2, () => [view()]],
		['arm6', MkMfmArm6, () => [i18n.ts._mech._arm6.solutionSwitch]],
	] as [string, Component, () => string[]][])('%s: aria-pressed のボタンはどれも、名前のある group の中', async (name, component, labels) => {
		const r = await draw(component, example(name));
		const groups = [...r.container.querySelectorAll('[role="group"]')];
		expect(groups.map(g => g.getAttribute('aria-label'))).toEqual(labels());
		expect(new Set(labels()).size).toBe(groups.length);
		const pressed = [...r.container.querySelectorAll('button[aria-pressed]')];
		expect(pressed.length).toBeGreaterThan(1);
		for (const b of pressed) expect(b.closest('[role="group"]')).not.toBeNull();
		// 再生や「初めから」のボタンは外
		for (const g of groups) expect(g.querySelectorAll('button:not([aria-pressed])').length).toBe(0);
	});
});

describe('慣性の換算: 図の範囲の外', () => {
	const outside = (name: string) => i18n.tsx._mech._inertia.outside({ name });

	test('今の N から離れた N*・N_opt は、図に入っていないことを書く', async () => {
		// N* = √(1e6 / 1e-6) = 1e6、N = 0.01。離れが 8 桁で両側の余裕を足すと 10 桁なので、図は 1e-6〜1e2
		const far = await draw(MkMfmInertia, 'Jm=1e-6 JL=1e6 N=0.01');
		expect(far.container.textContent).toContain(outside('N*'));
		cleanup();
		const accel = await draw(MkMfmInertia, 'Jm=1e-6 JL=1e6 N=0.01 Tm=1');
		expect(accel.container.textContent).toContain(outside('N_opt'));
		expect(accel.container.textContent).not.toContain(outside('N*'));
	});

	test('図に入っているときは書かない', async () => {
		for (const source of ['Jm=1e-4 JL=0.01 N=5', 'Jm=1e-4 JL=0.01 N=5 Tm=1']) {
			const r = await draw(MkMfmInertia, source);
			expect(r.container.querySelector('svg'), source).not.toBeNull();
			for (const name of ['N*', 'N_opt']) expect(r.container.textContent, source).not.toContain(outside(name));
			cleanup();
		}
	});
});

describe('範囲の外の理由に単位が付く', () => {
	// 端の値は INERTIA_RANGES・STEPPER_RANGES のもの
	test.each([
		['Jm=1e-4 JL=1e10 N=5', MkMfmInertia, /1\.000e9 kg·m²/],
		['Jm=1e-4 JL=0.01 N=5 Tm=1 TL=-1', MkMfmInertia, /1\.000e9 N·m/],
		['steps=200 lead=5000 pps=100', MkMfmStepper, /1000 mm/],
		['steps=200 pps=-1', MkMfmStepper, /pulse\/s/],
		['steps=200 J=0', MkMfmStepper, /10 kg·m²/],
		['steps=200 J=1e-5 pps=100 acc=0', MkMfmStepper, / ms/],
	] as [string, Component, RegExp][])('%s', async (source, component, unit) => {
		const r = await draw(component, source);
		expect(r.container.textContent).toMatch(unit);
		expect(r.container.textContent).not.toContain('{unit}');
	});

	test('単位の無い引数は、値の後ろに空きを残さない', async () => {
		const r = await draw(MkMfmStepper, 'steps=2000');
		const text = r.container.textContent ?? '';
		expect(text).toContain(i18n.tsx._mech._stepper.range({ name: 'steps', min: '4', max: '1000', unit: '' }));
		expect(text).not.toMatch(/1000 {2}/);
	});
});
