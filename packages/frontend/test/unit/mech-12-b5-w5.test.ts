/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2026.12.0-mech.5 の MFM（calc・matrix・ode・frame3d・arm6・chladni）を実際に描く試験と、$[ode] が必ず止まることの試験

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { Component } from 'vue';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import { ODE_MAX_STEPS, OdeError, parseOde, solveOde } from '@/utility/mech-ode.js';
import type { OdeInput } from '@/utility/mech-ode.js';
import MkMech3dView from '@/components/MkMech3dView.vue';
import MkMfmArm6 from '@/components/MkMfmArm6.vue';
import MkMfmCalc from '@/components/MkMfmCalc.vue';
import MkMfmChladni from '@/components/MkMfmChladni.vue';
import MkMfmFrame3d from '@/components/MkMfmFrame3d.vue';
import MkMfmMatrix from '@/components/MkMfmMatrix.vue';
import MkMfmOde from '@/components/MkMfmOde.vue';

const settings = prefer.s as unknown as Record<string, unknown>;

/** 描いて、見えたことになったあと（1 回待ったあと）の中身を返す */
async function draw(component: Component, source: string) {
	const r = render(component, { props: { source }, global: { directives, components } });
	await nextTick();
	await nextTick();
	return r;
}

/** 読めないときに出す原文（数式の代わりの <code> は含まない）。読めていれば null */
function fallback(r: { container: Element }, name: string): string | null {
	return [...r.container.querySelectorAll('code')].map(e => e.textContent ?? '').find(t => t.startsWith(`$[${name} `)) ?? null;
}

function text(r: { container: Element }): string {
	return r.container.textContent ?? '';
}

beforeEach(() => {
	// IntersectionObserver が無い環境では、すぐに見えたことになる（mech-seen.ts）
	vi.stubGlobal('IntersectionObserver', undefined);
});

afterEach(() => {
	cleanup();
	delete settings.animation;
	delete settings.animatedMfm;
	vi.stubGlobal('IntersectionObserver', undefined);
});

describe('正しい入力で描ける', () => {
	test('calc: 値と単位', async () => {
		const r = await draw(MkMfmCalc, 'F=12 kN; len=2.5 m; F*len to=kN·m');
		// 12 kN × 2.5 m = 30 kN·m
		expect(text(r)).toContain('= 30\u00a0kN·m');
		expect(fallback(r, 'calc')).toBeNull();
	});

	test('matrix: 計算の名前と、行・列・階数', async () => {
		const r = await draw(MkMfmMatrix, '4,1;1,3 op=eig');
		expect(text(r)).toContain(i18n.ts._mech._matrix.ops.eig);
		expect(text(r)).toContain('2×2');
		expect(fallback(r, 'matrix')).toBeNull();
	});

	test('ode: 時刻歴と相平面を切り替える', async () => {
		const r = await draw(MkMfmOde, 'x\'=v; v\'=-x x0=1 t=0,10');
		expect(r.container.querySelector('svg')).not.toBeNull();
		const [time, phase] = [...r.container.querySelectorAll('button[aria-pressed]')];
		expect(time.getAttribute('aria-pressed')).toBe('true');
		await fireEvent.click(phase);
		expect(phase.getAttribute('aria-pressed')).toBe('true');
		expect(text(r)).toContain(i18n.ts._mech._ode.phaseNote);
	});

	test('frame3d: 図と反力の表', async () => {
		const r = await draw(MkMfmFrame3d, 'cantilever L=3 P=10');
		await vi.waitFor(() => expect(r.container.querySelector('svg[role="application"], svg[role="img"]')).not.toBeNull());
		// 片持ちはりの根元の反力は Rz = 10 kN、モーメントは 30 kN·m
		const cells = [...r.container.querySelectorAll('tbody td')].map(e => e.textContent);
		expect(cells.slice(2)).toEqual(['10', '30']);
		expect(r.container.innerHTML).not.toContain('NaN');
	});

	test('arm6: 図・スライダー 6 本・解の番号', async () => {
		const r = await draw(MkMfmArm6, 'x=0.5 y=0.2 z=0.6 pitch=90');
		await vi.waitFor(() => expect(r.container.querySelector('svg[role="application"], svg[role="img"]')).not.toBeNull());
		expect(r.container.querySelectorAll('input[type="range"]').length).toBe(6);
		expect(text(r)).toContain('θ6 = ');
		expect(r.container.innerHTML).not.toContain('NaN');
	});

	test('chladni: 節線と λ', async () => {
		const r = await draw(MkMfmChladni, 'a=1 b=1 mode=1');
		// 4 辺自由の正方形の板（ν = 0.3）の 1 次は λ ≈ 13.47（Leissa 1973 の表は 13.489）
		expect(text(r)).toMatch(/13\.4\d/);
		expect(r.container.querySelector('path')!.getAttribute('d')).toMatch(/^M/);
	});
});

describe('読めない入力では理由と原文を出し、例外を投げない', () => {
	const cases: [string, Component, string[]][] = [
		['calc', MkMfmCalc, ['', ' ', 'NaN', '1/0', '1e308*1e308', '1 kg + 1 m', '='.repeat(50), '('.repeat(60), '1+'.repeat(3000), '<b>x</b>']],
		['matrix', MkMfmMatrix, ['', 'NaN', '1/0,1;1,1', '1,2;3', '1,1;1,1 op=inv', '1,2;3,4 op=zzz', Array(7).fill('1').join(','), '1,'.repeat(3000)]],
		['ode', MkMfmOde, ['', 'x', 'x\'=NaN', 'x\'=1 x0=1e999', 'x\'=1 t=1e15,1e15', 'x\'=1 t=0,1e300', 'x\'=1 t=5,1', 'x\'=1;'.repeat(3000)]],
		['frame3d', MkMfmFrame3d, ['', 'NaN', 'tower P=NaN', 'tower levels=99', 'nodes=0,0,0;1,0,0 members=1-2 load=2:0,0,-1', 'nodes=0,0,0;1,0,0 members=1-2 pin=1 load=2:0,0,-1', 'cantilever P=1e300', '1,2,3;'.repeat(3000)]],
		['arm6', MkMfmArm6, ['x=NaN', 'x=1e300', 'a2=0', 'foo=1', 'x=1 x=2', 'x=1 '.repeat(3000)]],
		['chladni', MkMfmChladni, ['a=NaN', 'a=0', 'a=1 b=9', 'mode=21', 'mode=1.5', 'f=100', 'mode=1 '.repeat(3000)]],
	];
	for (const [name, component, sources] of cases) {
		test(name, async () => {
			for (const source of sources) {
				const r = await draw(component, source);
				const label = source.slice(0, 40);
				expect(r.container.querySelector('.ti-alert-triangle'), label).not.toBeNull();
				expect(fallback(r, name), label).toBe(`$[${name} ${source}]`);
				expect(r.container.querySelector('svg'), label).toBeNull();
				cleanup();
			}
		});
	}
});

describe('極端でも読める入力では、図に NaN・Infinity を出さない', () => {
	const cases: [string, Component, string[]][] = [
		['calc', MkMfmCalc, ['0', '1e299', '1e-300 m', 'sqrt(-0)']],
		['matrix', MkMfmMatrix, ['0', '1e300,1;1,1e-300', '0,0;0,0 op=eig', '1,1;1,1 op=lu']],
		['ode', MkMfmOde, ['x\'=0', 'x\'=x^2 x0=1e100', 'x\'=1e300', 'x\'=1/t t=0,1', 'x\'=y;y\'=-x x0=1e-300', 'x\'=1 t=1e12,1000000000001', 'x\'=1 t=0,1e-320', 'x\'=sqrt(-1)']],
		['frame3d', MkMfmFrame3d, ['cantilever P=1e9 L=10000', 'cantilever L=0.01 P=1e-300', 'tower levels=6', 'portal sec=circle:1 P=1e9', 'cantilever A=1 Iy=1 Iz=1e18 J=1']],
		['arm6', MkMfmArm6, ['', 'x=500 y=500 z=500', 'x=0 y=0 z=0', 'd1=0 d4=0 a3=1 d6=0', 'a2=100 d4=0.2 a3=0']],
		['chladni', MkMfmChladni, ['', 'a=1e-300', 'a=100 b=20 mode=20', 'nu=0', 'a=1 E=2000 h=1000 rho=1 f=1e7']],
	];
	for (const [name, component, sources] of cases) {
		test(name, async () => {
			for (const source of sources) {
				const r = await draw(component, source);
				const label = source.slice(0, 40);
				expect(fallback(r, name), label).toBeNull();
				if (component === MkMfmFrame3d || component === MkMfmArm6) await vi.waitFor(() => expect(r.container.querySelector('svg[role="application"], svg[role="img"]')).not.toBeNull());
				for (const el of r.container.querySelectorAll('svg, svg *')) {
					for (const a of el.attributes) expect(a.value, `${label}: ${el.tagName} ${a.name}`).not.toMatch(/NaN|Infinity/);
				}
				cleanup();
			}
		});
	}
});

describe('見えてから計算する', () => {
	test('IntersectionObserver があれば、近づいたと知らされるまで場所だけ取る', async () => {
		let notify: ((entries: { isIntersecting: boolean }[]) => void) | null = null;
		vi.stubGlobal('IntersectionObserver', class {
			constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { notify = cb; }
			observe() { /* 知らせは試験から送る */ }
			disconnect() { /* 同上 */ }
		});
		const r = await draw(MkMfmCalc, '1 m + 1 m');
		expect(text(r)).not.toContain('= 2');
		notify!([{ isIntersecting: false }]);
		await nextTick();
		expect(text(r)).not.toContain('= 2');
		notify!([{ isIntersecting: true }]);
		await nextTick();
		await nextTick();
		expect(text(r)).toContain('= 2');
	});
});

describe('動きを減らす設定', () => {
	function motion(on: boolean) {
		settings.animation = on;
		settings.animatedMfm = on;
	}

	function angles(r: { container: Element }): string {
		return /θ1 = .*?θ6 = [^°]*°/.exec(text(r))![0];
	}

	async function moveArm(on: boolean): Promise<[string, string]> {
		motion(on);
		// 動く側では、コマを進めない間は前の姿勢のまま
		vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
		const r = await draw(MkMfmArm6, 'x=0.5 y=0 z=0.6 pitch=90');
		const before = angles(r);
		await fireEvent.click(r.container.querySelector('button[aria-pressed]')!); // 肩を反転
		const after = angles(r);
		vi.restoreAllMocks();
		return [before, after];
	}

	test('arm6: すぐに移る。ふだんは少しずつ動く', async () => {
		const [b1, a1] = await moveArm(false);
		expect(b1).toContain('θ1 = 0°');
		expect(a1).toMatch(/θ1 = -?180°/);
		cleanup();
		const [b2, a2] = await moveArm(true);
		expect(a2).toBe(b2);
	});

	/** 砂の粒の位置（描いた path から） */
	async function sand(on: boolean): Promise<{ d: string; pressed: string | null }> {
		motion(on);
		vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
		const r = await draw(MkMfmChladni, 'mode=1');
		const button = r.container.querySelector('button[aria-pressed]')!;
		await fireEvent.click(button);
		const paths = r.container.querySelectorAll('svg path');
		const out = { d: paths[1].getAttribute('d')!, pressed: button.getAttribute('aria-pressed') };
		vi.restoreAllMocks();
		return out;
	}

	/** 1 次のモード（中心の線 x = a/2・y = b/2 が節線）で、節線から 14 px（辺の 5%）以内の粒の割合 */
	function nearLines(d: string): number {
		const pts = [...d.matchAll(/M([\d.]+) ([\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]);
		expect(pts.length).toBe(1500);
		return pts.filter(([x, y]) => Math.min(Math.abs(x - 140), Math.abs(y - 140)) <= 14).length / pts.length;
	}

	test('chladni: 押すと集まった形を描いて止まっている。ふだんは散らばった砂から始まる', async () => {
		const still = await sand(false);
		expect(still.pressed).toBe('false');
		expect(nearLines(still.d)).toBeGreaterThan(0.9);
		cleanup();
		const moving = await sand(true);
		expect(moving.pressed).toBe('true');
		// 一様に散らばった砂では 1 − 0.9² = 0.19
		expect(nearLines(moving.d)).toBeLessThan(0.3);
	});
});

describe('3D の図', () => {
	test('視点のボタンは図の外（上の行）にあり、押すと見下ろす角が変わる', async () => {
		const r = render(MkMech3dView, {
			props: { frame: [[0, 0, 0], [1, 0, 1]], lines: [{ pts: [[0, 0, 0], [1, 0, 1]], cls: 'c0' }], ariaLabel: 'test' },
			global: { directives, components },
		});
		const svg = r.container.querySelector('svg')!;
		const buttons = [...r.container.querySelectorAll('button')];
		expect(buttons.length).toBe(2);
		for (const b of buttons) expect(svg.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
		const line = () => svg.querySelector('polyline')!.getAttribute('points');
		const before = line();
		await fireEvent.click(buttons[0]);
		expect(line()).not.toBe(before);
		await fireEvent.click(buttons[1]);
		expect(line()).toBe(before);
	});
});

describe('$[ode] は必ず止まる', () => {
	/** t の範囲だけを差し替える（書き方の検査を通らない区間も、解く側だけで止まることを見る） */
	function withSpan(src: string, t0: number, t1: number): OdeInput {
		return { ...parseOde(src), t0, t1 };
	}

	const spans: [number, number][] = [
		[1e12, 1e12 + 1], [1e15, 1e15 + 1], [1e15, 1e15 + 1e6], [1e300, 1e301], [0, 1e300], [-1e300, 1e300],
		[0, 1e-300], [0, 5e-324], [1, 1 + 2 ** -52],
	];

	test('t がとても大きい・区間が極端に短いときも、上限までに終わり、値は有限', () => {
		for (const [t0, t1] of spans) {
			for (const src of ['x\'=1', 'x\'=v; v\'=-x x0=1', 'x\'=square(t)', 'x\'=sin(t)*1e200']) {
				// 時計が 1 回 1 ms 進むとして、100 ms の守りだけでも止まる
				let clock = 0;
				const res = solveOde(withSpan(src, t0, t1), { now: () => clock++ });
				const label = `${src} t=${t0},${t1}`;
				expect(clock, label).toBeLessThanOrEqual(103);
				expect(res.steps, label).toBeLessThanOrEqual(ODE_MAX_STEPS);
				expect(res.y.flat().every(Number.isFinite), label).toBe(true);
				// 時計が止まっていても、段の数か刻みの下限で終わる
				const frozen = solveOde(withSpan(src, t0, t1), { now: () => 0 });
				expect(frozen.steps, label).toBeLessThanOrEqual(ODE_MAX_STEPS);
			}
		}
	});

	test('t=1e12 を超える始まりと、t の分解能に比べて短い区間は、範囲の外と知らせる', () => {
		for (const t of ['1e15,1.1e15', '1e300,1e301', '0,1e300', '1e12,1000000000000.1']) {
			let code = '';
			try {
				parseOde(`x'=1 t=${t}`);
			} catch (err) {
				if (err instanceof OdeError) code = err.code;
			}
			expect(code, t).toBe('range');
		}
	});

	test('重い式を長く解かせても、時間の上限で止まる', () => {
		const heavy = 'sin(cos(t))*'.repeat(20) + '1';
		let clock = 0;
		const res = solveOde(parseOde(`${['x', 'y', 'z', 'w'].map(n => `${n}'=cos(1000*t)+${heavy}`).join('; ')} t=0,1e6`), { now: () => (clock += 0.5) });
		expect(res.stop).toBe('time');
		// 32 段ごとに時計を見るので、上限の 100 ms を 1 回分だけ超えて止まる
		expect(res.steps + res.rejected).toBeLessThanOrEqual(32 * 202);
	});
});
