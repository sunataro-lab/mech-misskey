/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2026.12.0-mech.5 の仕上げ: 砂場・橋・軌道のゲーム・積層のパズル・数式・組み立て器の直しの試験

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import * as mfm from 'mfm-js';
import { MECH_MFM_LIMITS } from '@@/js/mfm-extra.js';
import { MATH_PER_NOTE } from '@@/js/mfm-renderer.js';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import { MFM_CATALOG } from '@/utility/mech-mfm-catalog.js';
import { BRIDGE_FY_STK400, BRIDGE_MATERIALS, bridgeToSave, formatUse, runBridge, tensionCapacity } from '@/utility/bridge.js';
import { BRIDGE_PUZZLES } from '@/utility/bridge-puzzles.js';
import { formatLoadFactor } from '@/utility/laminate-puzzles.js';
import { SANDBOX_LIMITS, emptyDoc, solveSandbox, validateDoc } from '@/utility/gear-sandbox.js';
import type { SandboxDoc } from '@/utility/gear-sandbox.js';
import { GAME, PLANET, advance, initialState, score } from '@/utility/orbit-game.js';
import { stepOfValue } from '@/utility/number-step.js';
import { observeResize } from '@/utility/shared-resize-observer.js';
import { miLocalStorage } from '@/local-storage.js';
import MkMfm from '@/components/global/MkMfm.js';
import MkMediaModel from '@/components/MkMediaModel.vue';
import MkMechBridgePuzzle from '@/components/MkMechBridgePuzzle.vue';
import XSandbox from '@/pages/mech-sandbox.vue';
import 'intersection-observer';

class FakeResizeObserver {
	static made: FakeResizeObserver[] = [];
	targets = new Set<Element>();
	constructor(public cb: (entries: { target: Element }[]) => void) {
		FakeResizeObserver.made.push(this);
	}

	observe(el: Element) { this.targets.add(el); }
	unobserve(el: Element) { this.targets.delete(el); }
	disconnect() { this.targets.clear(); }
}

beforeEach(() => {
	FakeResizeObserver.made = [];
	vi.stubGlobal('ResizeObserver', FakeResizeObserver);
	miLocalStorage.removeItem('miux:mechSandbox');
	miLocalStorage.removeItem('miux:mechGearPuzzle');
	miLocalStorage.removeItem('miux:mechGearPuzzleStar');
	miLocalStorage.removeItem('miux:mechBridgeDraft:first');
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const saved = (): SandboxDoc | null => {
	const v = miLocalStorage.getItem('miux:mechSandbox');
	return v == null ? null : JSON.parse(v);
};

/** キーを押す。返り値は、既定の動作が止められなかったか */
async function pressKey(el: Element, key: string, init: KeyboardEventInit = {}): Promise<boolean> {
	const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
	el.dispatchEvent(ev);
	await nextTick();
	return !ev.defaultPrevented;
}

describe('歯車の砂場の操作', () => {
	const open = async (puzzle?: string) => {
		// happy-dom は大きさを 0 で返すので、図の枠の大きさを決めておく
		vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
		vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(440);
		const r = render(XSandbox, { props: { puzzle }, global: { directives, components } });
		const svg = r.container.querySelector<SVGSVGElement>('svg[role="application"]')!;
		// happy-dom には無いもの: 座標の変換は「画面の 1 px = 1 mm」とする
		svg.setPointerCapture = () => { /* 試験では要らない */ };
		svg.getScreenCTM = () => ({ inverse: () => null }) as unknown as DOMMatrix;
		svg.getBoundingClientRect = () => ({ left: -400, right: 400, top: -400, bottom: 400 }) as DOMRect;
		vi.stubGlobal('DOMPoint', class {
			constructor(public x: number, public y: number) { /* 値だけ持つ */ }
			matrixTransform() { return this; }
		});
		const pick = async (label: string) => fireEvent.click([...r.container.querySelectorAll('button')].find(b => b.title === label)!);
		const pointer = (type: string, id: number, x: number, y: number) => {
			const ev = new Event(type, { bubbles: true, cancelable: true });
			Object.assign(ev, { pointerId: id, clientX: x, clientY: y, button: 0 });
			svg.dispatchEvent(ev);
			return nextTick();
		};
		return { ...r, svg, pick, pointer };
	};

	test('1 本指で押して離すと置き、2 本指の拡大では置かない', async () => {
		const { pick, pointer } = await open();
		await pick('Gear');
		await pointer('pointerdown', 1, 0, 0);
		await pointer('pointerdown', 2, 100, 0);
		await pointer('pointermove', 2, 150, 0);
		await pointer('pointerup', 2, 150, 0);
		await pointer('pointerup', 1, 0, 0);
		expect(saved()).toBeNull();
		await pointer('pointerdown', 3, 0, 0);
		expect(saved()).toBeNull();
		await pointer('pointerup', 3, 0, 0);
		expect(saved()?.parts.length).toBe(1);
		// 図の外で離したときと、取り消されたときも置かない
		await pointer('pointerdown', 4, 200, 0);
		await pointer('pointerup', 4, 900, 0);
		await pointer('pointerdown', 5, 200, 0);
		await pointer('pointercancel', 5, 200, 0);
		expect(saved()?.parts.length).toBe(1);
	});

	test('キーボード: 矢印で動かし、Enter で置き、Delete で消す。扱わないキーは止めない', async () => {
		const { svg, pick } = await open();
		expect(svg.getAttribute('tabindex')).toBe('0');
		await pick('Gear');
		// 始めの矢印は十字を出すだけ。次から 5 mm、Shift で 50 mm
		for (const [key, shiftKey] of [['ArrowRight', false], ['ArrowRight', true], ['ArrowUp', false]] as const) {
			expect(await pressKey(svg, key, { shiftKey })).toBe(false);
		}
		await fireEvent.keyDown(svg, { key: 'Enter' });
		expect(saved()?.shafts.map(s => [s.x, s.y])).toEqual([[50, -5]]);
		// 押し続けの繰り返しでは置かない
		await fireEvent.keyDown(svg, { key: 'ArrowRight', shiftKey: true });
		await fireEvent.keyDown(svg, { key: ' ', repeat: true });
		expect(saved()?.parts.length).toBe(1);
		await fireEvent.keyDown(svg, { key: 'ArrowLeft', shiftKey: true });
		await fireEvent.keyDown(svg, { key: 'Delete' });
		expect(saved()?.parts.length).toBe(0);
		expect(await pressKey(svg, 'Tab')).toBe(true);
		expect(await pressKey(svg, 'ArrowLeft', { ctrlKey: true })).toBe(true);
	});

	test('★: 目安の数より多い部品で解いても付かず、余りを外して目安以内になったら記録する', async () => {
		const { container, svg } = await open('half');
		const keys = (key: string): string[] => JSON.parse(miLocalStorage.getItem(key as 'miux:mechGearPuzzle') ?? '[]');
		const stock = async (label: string) => fireEvent.click([...container.querySelectorAll('button')].find(b => b.textContent?.includes(label))!);
		// 十字は図の真ん中 (30, 0) から。目安 2 個の問題に、離れた所の余りを 1 つ置いておく
		await stock('z30 ×');
		await pressKey(svg, 'ArrowDown');
		for (let i = 0; i < 4; i++) await pressKey(svg, 'ArrowDown', { shiftKey: true });
		await pressKey(svg, 'Enter');
		for (let i = 0; i < 4; i++) await pressKey(svg, 'ArrowUp', { shiftKey: true });
		// モーターの軸 (0, 0) に z20、出力の軸 (60, 0) に z40: 120 rpm の半分で逆向き
		await stock('z20 ×');
		for (let i = 0; i < 6; i++) await pressKey(svg, 'ArrowLeft');
		await pressKey(svg, 'Enter');
		await stock('z40 ×');
		await pressKey(svg, 'ArrowRight');
		await pressKey(svg, 'ArrowRight', { shiftKey: true });
		await pressKey(svg, 'ArrowRight');
		expect(keys('miux:mechGearPuzzle')).toEqual([]);
		await pressKey(svg, 'Enter');
		expect(keys('miux:mechGearPuzzle')).toEqual(['half']);
		expect(keys('miux:mechGearPuzzleStar')).toEqual([]);
		// 余りを消す（元の所へ戻って Delete）
		for (let i = 0; i < 6; i++) await pressKey(svg, 'ArrowLeft');
		for (let i = 0; i < 4; i++) await pressKey(svg, 'ArrowDown', { shiftKey: true });
		await pressKey(svg, 'Delete');
		expect(keys('miux:mechGearPuzzleStar')).toEqual(['half']);
	});
});

describe('歯車の砂場の大きな文書', () => {
	const lattice = (): SandboxDoc => {
		// 60 軸 × 2 層の三角の格子。奇数枚の輪だらけで固着するので、原因探しがいちばん重い
		const d = emptyDoc();
		for (let k = 0; k < SANDBOX_LIMITS.shafts; k++) {
			const row = Math.floor(k / 10);
			d.shafts.push({ id: `s${k}`, x: (k % 10) * 40 + (row % 2) * 20, y: row * 20 * Math.sqrt(3), mount: null, motor: k === 0 ? { rpm: 10, torque: 1 } : null, brake: false, output: false });
			for (let layer = 0; layer < 2; layer++) d.parts.push({ id: `p${k}_${layer}`, kind: 'gear', shaft: `s${k}`, layer, z: 20, m: 2 });
		}
		return d;
	};

	test('上限いっぱいの文書も読め、固着の原因探しを含めて数秒かからずに解ける', () => {
		const d = lattice();
		expect(validateDoc(JSON.parse(JSON.stringify(d)))).toEqual(d);
		const t0 = performance.now();
		const s = solveSandbox(d);
		const ms = performance.now() - t0;
		expect(s.jammed).toBe(true);
		// 層ごとに、横 9 × 6 段と、段の間 19 × 5 の 149 組
		expect(s.links.length).toBe(2 * (9 * 6 + 19 * 5));
		expect(ms).toBeLessThan(3000);
	});

	test('上限を 1 つ超えた文書と、範囲の外の座標は読まない（ちょうどの端は読む）', () => {
		const over = lattice();
		over.shafts.push({ ...over.shafts[0], id: 'extra' });
		expect(validateDoc(over)).toBeNull();
		const L = SANDBOX_LIMITS.coord;
		const at = (x: number, y: number) => {
			const d = emptyDoc();
			d.shafts.push({ id: 's', x, y, mount: null, motor: null, brake: false, output: false });
			return validateDoc(d);
		};
		expect(at(L, -L)).not.toBeNull();
		expect(at(L + 0.001, 0)).toBeNull();
		expect(at(0, -L - 0.001)).toBeNull();
		expect(at(Number.NaN, 0)).toBeNull();
		expect(at(Infinity, 0)).toBeNull();
		const rack = emptyDoc();
		rack.parts.push({ id: 'r', kind: 'rack', x: L + 1, y: 0, angle: 0, length: 200, layer: 0, m: 2 });
		expect(validateDoc(rack)).toBeNull();
	});
});

describe('橋のパズル', () => {
	test('鋼管は STK400（JIS G 3444。降伏点の下限 235 N/mm²）', () => {
		expect(BRIDGE_FY_STK400).toBe(235e3);
		expect(BRIDGE_MATERIALS.thin.fy).toBe(BRIDGE_FY_STK400);
		expect(BRIDGE_MATERIALS.thick.fy).toBe(BRIDGE_FY_STK400);
		// 101.6 × 3.2: A = π(101.6² − 95.2²)/4 = 989.2 mm² → 232.5 kN
		expect(tensionCapacity(BRIDGE_MATERIALS.thin)).toBeCloseTo(232.5, 1);
	});

	test('使用率の表示は、1 を超えたら切り上げる', () => {
		expect(formatUse(1)).toBe('1.00');
		expect(formatUse(1.0001)).toBe('1.01');
		expect(formatUse(0.996)).toBe('1.00');
		expect(formatUse(0.5)).toBe('0.50');
	});

	test('重さの無いところに横へ張ったケーブル（力 0）は、使用率 0 で合格のまま', () => {
		const res = runBridge(
			{ key: 't', anchors: [[0, 0], [6, 0], [0, 4], [6, 4]], area: { x0: 0, x1: 6, y0: -6, y1: 6 }, zones: [], vehicle: { axles: [0], loads: [8] }, par: 0 },
			{ nodes: [[0, 0], [6, 0], [0, 4], [6, 4]], members: [{ a: 0, b: 1, mat: 'road' }, { a: 2, b: 3, mat: 'cable' }] },
		);
		expect(res.ok && res.result.pass).toBe(true);
		expect(res.ok && res.result.members[1]).toMatchObject({ use: 0, govern: 'none', nMax: 0, nMin: 0 });
	});

	const draft = () => JSON.parse(miLocalStorage.getItem('miux:mechBridgeDraft:first') ?? 'null') as { nodes: [number, number][]; members: [number, number, string][] } | null;

	test('開いたときに、作りかけか、その問題の支点から始まる', () => {
		const p = BRIDGE_PUZZLES[1];
		miLocalStorage.setItem(`miux:mechBridgeDraft:${p.key}`, bridgeToSave({ nodes: [[0, 0], [12, 0], [6, 0]], members: [{ a: 0, b: 2, mat: 'road' }] }));
		const r = render(MkMechBridgePuzzle, { props: { index: 1 }, global: { directives, components } });
		// 道路 6 m × 25 + 節点 5
		expect(r.container.textContent).toContain('155');
		miLocalStorage.removeItem(`miux:mechBridgeDraft:${p.key}`);
	});

	test('キーボード: 始点と終点を Enter で選んで引き、Delete で消し、Esc で選択を外す', async () => {
		const r = render(MkMechBridgePuzzle, { props: { index: 0 }, global: { directives, components } });
		const svg = r.container.querySelector<SVGSVGElement>('svg[role="application"]')!;
		const key = (k: string) => pressKey(svg, k);
		// 1 つ目の矢印は、左の岸の支点 (0, 0) に十字を出す
		expect(await key('ArrowRight')).toBe(false);
		await key('Enter');
		for (let i = 0; i < 9; i++) await key('ArrowRight');
		// 右の端 (6, 0) で止まる
		await key(' ');
		expect(draft()?.members).toEqual([[0, 1, 'road']]);
		expect(r.container.querySelector('[aria-live="polite"]')?.textContent).not.toBe('');
		// 続きの始点が選ばれているので、Esc で外す。もう一度の Esc は扱わない
		expect(await key('Escape')).toBe(false);
		expect(await key('Escape')).toBe(true);
		await key('ArrowUp');
		await key('Delete');
		expect(draft()?.members).toEqual([]);
		expect(await key('Tab')).toBe(true);
	});
});

describe('軌道のゲーム', () => {
	test('軌道に乗ったまま時間の上限になっても、採点は残る', () => {
		const r = PLANET.R + GAME.target;
		const s = { ...initialState(), y: r, vx: Math.sqrt(PLANET.mu / r), status: 'flying' as const, t: GAME.maxTime - 0.05, maxAlt: GAME.target };
		const end = advance(s, { throttle: 0, turn: 0 }, 0.1);
		expect(end.status).toBe('timeout');
		expect(score(end)).toMatchObject({ inOrbit: true, stars: 3 });
	});
});

describe('表示の丸め', () => {
	test('積層の倍率は、1 未満なら切り捨てる', () => {
		expect(formatLoadFactor(0.996)).toBe('0.99');
		expect(formatLoadFactor(0.9999999)).toBe('0.99');
		expect(formatLoadFactor(1)).toBe('1.00');
		expect(formatLoadFactor(1.236)).toBe('1.24');
		expect(formatLoadFactor(150)).toBe('≥ 100');
		expect(formatLoadFactor(Infinity)).toBe('∞');
	});

	test('組み立て器のステップは、指数の書き方の値でも桁に合う', () => {
		expect(stepOfValue(3)).toBe(1);
		expect(stepOfValue(0.25)).toBe(0.01);
		expect(stepOfValue(-1.5)).toBe(0.1);
		expect(stepOfValue(1e-7)).toBe(1e-7);
		expect(stepOfValue(1.5e-7)).toBe(1e-8);
		expect(stepOfValue(1e21)).toBe(1);
		expect(stepOfValue(Number.NaN)).toBe(1);
	});
});

describe('大きさの見張り', () => {
	test('いくつ見張っても ResizeObserver は 1 つで、最後の 1 つがやめたら片付ける', () => {
		const a = window.document.createElement('div');
		const b = window.document.createElement('div');
		const calls: string[] = [];
		const stops = [observeResize(a, () => calls.push('a1')), observeResize(a, () => calls.push('a2')), observeResize(b, () => calls.push('b'))];
		expect(FakeResizeObserver.made.length).toBe(1);
		const ro = FakeResizeObserver.made[0];
		expect([...ro.targets]).toEqual([a, b]);
		ro.cb([{ target: a }]);
		expect(calls).toEqual(['a1', 'a2']);
		stops[0]();
		stops[0]();
		expect(ro.targets.has(a)).toBe(true);
		stops[1]();
		expect(ro.targets.has(a)).toBe(false);
		stops[2]();
		expect(ro.targets.size).toBe(0);
		// 片付けたあとは、新しく作る
		observeResize(a, () => calls.push('a3'))();
		expect(FakeResizeObserver.made.length).toBe(2);
	});
});

describe('1 つのノートに描く数の上限', () => {
	const show = (text: string) => render(MkMfm, { props: { text }, global: { directives, components } });

	test('数式は 64 個までを組み、65 個目からは区切りごと原文で出す', () => {
		expect(MATH_PER_NOTE).toBe(64);
		const text = Array.from({ length: MATH_PER_NOTE + 2 }, (_, i) => `\\(x_{${i}}\\)`).join(' ');
		expect(mfm.parse(text).filter(n => n.type === 'mathInline').length).toBe(MATH_PER_NOTE + 2);
		const { container } = show(text);
		// 上限の内は部品（読み込みの間は、区切りの無い式の原文）、超えた分は区切りつきの原文
		const codes = [...container.querySelectorAll('code')].map(e => e.textContent ?? '');
		expect(codes.filter(t => t.startsWith('\\('))).toEqual(['\\(x_{64}\\)', '\\(x_{65}\\)']);
		expect(codes).toContain('x_{63}');
	});

	test('目録の独自の MFM は全部、上限の表にある', () => {
		for (const e of MFM_CATALOG) expect(Object.hasOwn(MECH_MFM_LIMITS, e.name), e.name).toBe(true);
	});

	test('上限を超えた独自の MFM は原文で出す', () => {
		const n = MECH_MFM_LIMITS.unit;
		const { container } = show(Array.from({ length: n + 1 }, (_, i) => `$[unit ${i + 1} MPa]`).join('\n'));
		const text = container.textContent ?? '';
		expect(text).toContain(`$[unit ${n + 1} MPa]`);
		expect(text).not.toContain(`$[unit ${n} MPa]`);
	});
});

describe('添付の STL', () => {
	test('閲覧注意の覆いは button で、キーボードでも押せる', async () => {
		const media = { id: 'x', name: 'a.stl', size: 100, url: 'https://example.com/a.stl', isSensitive: true, type: 'model/stl' };
		const r = render(MkMediaModel, { props: { media: media as never }, global: { directives, components } });
		const cover = r.container.querySelector('button')!;
		expect(cover.type).toBe('button');
		expect(r.container.textContent).not.toContain('a.stl');
		await fireEvent.click(cover);
		await nextTick();
		expect(r.container.textContent).toContain('a.stl');
	});
});
