/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import locales from 'i18n';
import { KeepAlive, h, nextTick, ref } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { updateI18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import MkMechEntrance from '@/components/MkMechEntrance.vue';
import { ENTRANCE_MODULE, GEAR_DAY, GEAR_NIGHT, entranceOrbits, flatGear, gearSize, gearTrain, orbitLines } from '@/utility/mech-entrance-art.js';
import { drawRocket, orbitAt, orbitLayer } from '@/utility/mech-rocket.js';

type P = [number, number];

const inside = (p: P, poly: P[]): boolean => {
	let odd = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [a, b] = [poly[i], poly[j]];
		if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) odd = !odd;
	}
	return odd;
};

const distance = (p: P, poly: P[]): number => Math.min(...poly.map((a, i) => {
	const b = poly[(i + 1) % poly.length];
	const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
	const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
	return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}));

/** 歯車の絵から、歯 1 枚の輪郭（曲線は細かい折れ線にする）、歯底の円、ふちの線の太さ、歯の角度を読む */
function readGear(z: number) {
	const source = flatGear(z, GEAR_DAY.blue, 6);
	const d = /<path id="t" d="([^"]*)"/.exec(source)![1];
	const tooth: P[] = [];
	for (const [, command, args] of d.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
		const v = args.trim().split(/\s+/).map(Number);
		if (command === 'M' || command === 'L') tooth.push([v[0], v[1]]);
		if (command === 'Q') {
			const [x, y] = tooth[tooth.length - 1];
			for (let i = 1; i <= 8; i++) {
				const t = i / 8;
				const at = (a: number, b: number, c: number): number => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t * t * c;
				tooth.push([at(x, v[0], v[2]), at(y, v[1], v[3])]);
			}
		}
	}
	return {
		tooth,
		root: Number(/<circle r="([^"]*)"/.exec(source)![1]),
		edge: Number(/stroke-width="([^"]*)" stroke-linejoin/.exec(source)![1]),
		angles: [...source.matchAll(/<use href="#t" transform="rotate\(([^)]*)\)"/g)].map(m => Number(m[1])),
	};
}

describe('歯車の列', () => {
	const layouts: [string, { z: number; direction: number }[]][] = [
		['広い画面', [{ z: 25, direction: -50 }, { z: 19, direction: 40 }]],
		['狭い画面の帯', [{ z: 25, direction: -12 }, { z: 19, direction: 170 }]],
	];

	test('歯数の比のとおりの速さで、逆に回る。中心の間は、ピッチ円の半径の和', () => {
		const [main, a, b] = gearTrain({ z: 40, period: 44 }, layouts[0][1]);
		expect([main.z, main.x, main.y, main.period]).toEqual([40, 0, 0, 44]);
		expect(a.period).toBeCloseTo(-44 * 25 / 40, 9);
		expect(b.period).toBeCloseTo(-44 * 19 / 40, 9);
		expect(Math.hypot(a.x, a.y)).toBeCloseTo((40 + 25) / 2, 9);
		expect(Math.hypot(b.x, b.y)).toBeCloseTo((40 + 19) / 2, 9);
		expect(b.y).toBeGreaterThan(0); // direction は下が正
	});

	test.each(layouts)('%s: どの角度まで回しても、かみ合う歯どうしが重ならない', (_, others) => {
		const gears = gearTrain({ z: 40, period: 44 }, others).map(g => ({ ...g, x: g.x * 10, y: g.y * 10, ...readGear(g.z) }));
		for (const g of gears) expect(g.angles).toHaveLength(g.z);
		for (let step = 0; step < 11; step++) {
			const time = step * 0.1; // 秒。1 歯分（44 / 40 = 1.1 秒）を 11 に刻む
			// CSS の rotate は時計回りが正で、y が下向きの座標の角度と同じ向き
			const teeth = gears.map(g => g.angles.map(angle => {
				const a = (angle + g.rotation + 360 * time / g.period) * Math.PI / 180;
				return g.tooth.map(([x, y]): P => [g.x + x * Math.cos(a) - y * Math.sin(a), g.y + x * Math.sin(a) + y * Math.cos(a)]);
			}));
			for (const other of [1, 2]) {
				const [p, q] = [gears[0], gears[other]];
				const near = (tooth: P[], g: typeof p): boolean => tooth.some(v => Math.hypot(v[0] - g.x, v[1] - g.y) < g.z * 5 + 10);
				const mine = teeth[0].filter(t => near(t, q));
				const theirs = teeth[other].filter(t => near(t, p));
				expect(mine.length).toBeGreaterThan(0);
				expect(theirs.length).toBeGreaterThan(0);
				let gap = Infinity;
				for (const a of mine) {
					for (const b of theirs) {
						for (const v of a) gap = Math.min(gap, inside(v, b) ? -distance(v, b) : distance(v, b));
						for (const v of b) gap = Math.min(gap, inside(v, a) ? -distance(v, a) : distance(v, a));
					}
				}
				for (const a of mine) for (const v of a) gap = Math.min(gap, Math.hypot(v[0] - q.x, v[1] - q.y) - q.root);
				for (const b of theirs) for (const v of b) gap = Math.min(gap, Math.hypot(v[0], v[1]) - p.root);
				// 線の太さの半分ずつを引いても、すき間が残る。離れすぎてもいない（モジュールは 10）
				gap -= (p.edge + q.edge) / 2;
				expect(gap).toBeGreaterThan(0);
				expect(gap).toBeLessThan(2);
			}
		}
	});
});

describe('軌道', () => {
	test.each([false, true])('線は軌道と同じ楕円で、奥と手前の半分ずつ（狭い画面: %s）', (narrow) => {
		const orbits = entranceOrbits(narrow);
		for (const front of [false, true]) {
			const source = orbitLines(front, narrow);
			for (const orbit of [orbits.star, orbits.rocket]) {
				expect(source).toContain(`<g transform="rotate(${orbit.heading})">`);
				const [, rx, ry, sweep] = new RegExp(`A(${orbit.radius}) (\\S+) 0 0 (\\d) ${orbit.radius} 0"`).exec(source)!;
				// 手前（z が正）の半分は、向きを戻すと y が正の側にある。左から右への弧は、sweep が 0 なら下（y が正）を通る
				expect(sweep).toBe(front ? '0' : '1');
				const { p } = orbitAt({ ...orbit, heading: 0 }, front ? Math.PI / 2 : -Math.PI / 2);
				expect(Math.sign(p[2])).toBe(front ? 1 : -1);
				expect(p[1]).toBeCloseTo((front ? 1 : -1) * Number(ry), 0);
				expect(Number(rx)).toBe(orbit.radius);
			}
		}
	});

	test('進む向きは長さ 1 で、軌道の接線（a が減る向き）', () => {
		const { rocket } = entranceOrbits(false);
		for (let a = 0; a < 6.3; a += 0.3) {
			const { p, u } = orbitAt(rocket, a);
			const next = orbitAt(rocket, a - 1e-4).p;
			expect(Math.hypot(...u)).toBeCloseTo(1, 9);
			expect(Math.hypot(...p)).toBeCloseTo(rocket.radius, 6);
			for (const i of [0, 1, 2]) expect((next[i] - p[i]) / (rocket.radius * 1e-4)).toBeCloseTo(u[i], 3);
		}
	});

	test('重なりの順: 奥の物は歯車（1000）のうしろ、手前の物は手前の線（1001）より前。端の近くは手前に置く', () => {
		const layer = (degree: number) => {
			const a = degree * Math.PI / 180;
			return orbitLayer(a, orbitAt(entranceOrbits(false).rocket, a).p[2]);
		};
		for (let degree = -20; degree <= 200; degree += 5) expect(layer(degree)).toBeGreaterThan(1001);
		for (let degree = 210; degree <= 330; degree += 5) {
			expect(layer(degree)).toBeGreaterThan(100);
			expect(layer(degree)).toBeLessThan(1000);
		}
	});
});

describe('狭い画面の帯', () => {
	const source = readFileSync(resolve(import.meta.dirname, '../../src/components/MkMechEntrance.vue'), 'utf-8');
	const [, heightRatio, widthRatio] = /--u: calc\(min\((\d+)cqh, (\d+)cqw\) \/ 487\);\n\n\t\t@container/.exec(source)!.map(Number);
	const [, scale] = /--k: (1\.\d+);/.exec(source)!.map(Number);

	test.each([1200, 768, 375, 360, 320])('幅 %i px で、歯車もロケットも帯の外にはみ出さない', (viewport) => {
		// 帯の高さと、左右の空き（左上のロゴと右上の角）は .strip の値
		const [width, height] = [viewport - 140 - 82, 85];
		const unit = Math.min(height * heightRatio, width * widthRatio) / 100 / 487;
		for (const g of gearTrain({ z: 40, period: 44 }, [{ z: 25, direction: -12 }, { z: 19, direction: 170 }])) {
			const r = gearSize(g.z) / 2;
			expect((Math.abs(g.x) + r) * ENTRANCE_MODULE * unit).toBeLessThan(width / 2);
			expect((Math.abs(g.y) + r) * ENTRANCE_MODULE * unit).toBeLessThan(height / 2);
		}
		const { rocket } = entranceOrbits(true);
		for (let a = 0; a < 6.3; a += 0.05) {
			const { p, u } = orbitAt(rocket, a);
			const size = 0.92 * (1 + 0.26 * p[2] / rocket.radius) * scale;
			for (const s of [108 - 22, -58 - 78 - 22]) { // 先端と炎の先
				expect(Math.abs(p[0] + s * size * u[0]) * unit).toBeLessThan(width / 2);
				expect(Math.abs(p[1] + s * size * u[1]) * unit).toBeLessThan(height / 2);
			}
		}
	});
});

describe('ロケットの絵', () => {
	/** canvas に渡した数を全部集める。depth は save と restore の差 */
	function record(u: [number, number, number], roll: number) {
		const numbers: number[] = [];
		const colors: string[] = [];
		let depth = 0;
		const ctx = new Proxy({} as Record<string, unknown>, {
			set: (_, key, value) => { if (typeof value === 'number') numbers.push(value); if (typeof value === 'string' && key === 'fillStyle') colors.push(value); return true; },
			get: (_, key) => (...args: number[]) => {
				numbers.push(...args);
				if (key === 'save') depth++;
				if (key === 'restore') depth--;
				if (key === 'createLinearGradient') return { addColorStop: (at: number, color: string) => { numbers.push(at); colors.push(color); } };
				return undefined;
			},
		});
		drawRocket(ctx as never, u, roll, 1, 1);
		return { numbers, colors, depth };
	}

	test('どの向きでも、数でない値を canvas に渡さない。save と restore は同じ数', () => {
		const headings: [number, number, number][] = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [0, -1, 0]];
		for (const narrow of [false, true]) for (let a = 0; a < 6.3; a += 0.1) headings.push(orbitAt(entranceOrbits(narrow).rocket, a).u);
		for (const [i, u] of headings.entries()) {
			const { numbers, colors, depth } = record(u, i * 0.37);
			expect(numbers.length).toBeGreaterThan(500);
			expect(numbers.every(v => Number.isFinite(v))).toBe(true);
			for (const color of colors) expect(color).toMatch(/^(?:#[0-9a-f]{6}|rgb\(\d{1,3},\d{1,3},\d{1,3}\))$/);
			expect(depth).toBe(0);
		}
	});
});

let reduced = false;
let narrow = false;
let observed: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
/** 予約されている requestAnimationFrame */
let frames = new Map<number, FrameRequestCallback>();
/** canvas を消した回数（＝ロケットを描いた回数） */
let drawn = 0;

/** 予約されている分を 1 回だけ流す */
function runFrame(time: number): void {
	const callbacks = [...frames.values()];
	frames.clear();
	for (const callback of callbacks) callback(time);
}

function mount() {
	return render(MkMechEntrance, { global: { directives, components } });
}

type Style = Record<string, string>;
const classes = (container: Element) => (container.firstElementChild as HTMLElement).className;
const isMoving = (c: Element) => /moving/.test(classes(c));
const isPaused = (c: Element) => /paused/.test(classes(c));

describe('入口の場面', () => {
	beforeEach(() => {
		reduced = false;
		narrow = false;
		observed = [];
		window.localStorage.removeItem('miux:mechEntranceMotion');
		(prefer.r as Record<string, unknown>).animation = ref(true);
		const en = structuredClone(locales['en-US']) as unknown as { _mech: Record<string, Style> };
		en._mech._entrance = { play: 'play', pause: 'pause' };
		updateI18n(en as never);
		vi.stubGlobal('matchMedia', (q: string) => ({
			matches: /reduced-motion/.test(q) ? reduced : /1200px/.test(q) ? narrow : false,
			addEventListener: () => {}, removeEventListener: () => {},
		}));
		vi.stubGlobal('IntersectionObserver', class {
			constructor(cb: (entries: { isIntersecting: boolean }[]) => void) { observed.push(cb); }
			observe() {}
			disconnect() {}
		});
		frames = new Map();
		drawn = 0;
		let id = 0;
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++id, callback); return id; });
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((n) => { frames.delete(n); });
		const nothing = () => {};
		const context = new Proxy({} as Record<string, unknown>, {
			get: (target, key: string) => key in target ? target[key] : key === 'clearRect' ? () => { drawn++; } : key === 'createLinearGradient' ? () => ({ addColorStop: nothing }) : nothing,
		});
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context as never);
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		updateI18n(locales['en-US']);
	});

	test('ふつうは動く。設定か端末で動きを減らしていれば動かない', () => {
		const a = mount();
		expect([isMoving(a.container), isPaused(a.container)]).toEqual([true, false]);
		cleanup();
		reduced = true;
		const b = mount();
		expect([isMoving(b.container), isPaused(b.container)]).toEqual([false, true]);
		cleanup();
		reduced = false;
		(prefer.r as Record<string, unknown>).animation = ref(false);
		const c = mount();
		expect([isMoving(c.container), isPaused(c.container)]).toEqual([false, true]);
	});

	test('押した選択を端末に残し、次からは設定より優先する', async () => {
		reduced = true;
		const a = mount();
		await fireEvent.click(a.getByRole('button', { name: 'play' }));
		expect(isMoving(a.container)).toBe(true);
		expect(window.localStorage.getItem('miux:mechEntranceMotion')).toBe('on');
		cleanup();
		const b = mount();
		expect(isMoving(b.container)).toBe(true);
		await fireEvent.click(b.getByRole('button', { name: 'pause' }));
		expect(window.localStorage.getItem('miux:mechEntranceMotion')).toBe('off');
		cleanup();
		reduced = false;
		expect(isMoving(mount().container)).toBe(false);
	});

	test('設定のままで動くときに停止して再生し直したら、選択を端末に残さない', async () => {
		const { container, getByRole } = mount();
		await fireEvent.click(getByRole('button', { name: 'pause' }));
		expect(isMoving(container)).toBe(false);
		expect(window.localStorage.getItem('miux:mechEntranceMotion')).toBe('off');
		await fireEvent.click(getByRole('button', { name: 'play' }));
		expect(isMoving(container)).toBe(true);
		expect(window.localStorage.getItem('miux:mechEntranceMotion')).toBeNull();
		cleanup();
		// あとで動きを減らす設定にしたら、止まる
		reduced = true;
		expect(isMoving(mount().container)).toBe(false);
	});

	test('コマの途中で例外が出たら、止めて親に知らせる', () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const { container, emitted } = mount();
		runFrame(1000);
		expect(emitted('fail')).toBeUndefined();
		vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => { throw new Error('canvas'); });
		expect(() => runFrame(1016)).not.toThrow();
		expect(emitted('fail')).toHaveLength(1);
		expect(frames.size).toBe(0);
		expect(container.querySelector('canvas')).not.toBeNull();
	});

	test('端末の設定が変わったら動き出し、戻したら止まる', async () => {
		reduced = true;
		let change = () => {};
		vi.stubGlobal('matchMedia', (q: string) => ({
			get matches() { return /reduced-motion/.test(q) && reduced; },
			addEventListener: (_: string, cb: () => void) => { if (/reduced-motion/.test(q)) change = cb; }, removeEventListener: () => {},
		}));
		const { container } = mount();
		expect([isMoving(container), frames.size]).toEqual([false, 0]);
		reduced = false;
		change();
		await nextTick();
		expect([isMoving(container), frames.size]).toEqual([true, 1]);
		reduced = true;
		change();
		await nextTick();
		expect([isMoving(container), frames.size]).toEqual([false, 0]);
	});

	test('止まっている間は 1 枚だけ描き、毎コマの描画を予約しない', () => {
		reduced = true;
		const { container } = mount();
		expect(drawn).toBe(1);
		expect(frames.size).toBe(0);
		// 止まっていても、星とロケットは軌道の上にある
		for (const name of ['star', 'rocket']) {
			const el = container.querySelector<HTMLElement>(`[class*=${name}]:not(svg)`)!;
			expect(el.style.transform).toContain('translate(');
			expect(Number(el.style.zIndex)).toBeGreaterThan(100);
		}
	});

	test('動いている間は 1 コマに 1 回描く。間が空いても、ロケットは飛ばない', () => {
		const { container } = mount();
		const rocket = container.querySelector<HTMLElement>('canvas')!;
		const at = () => [...rocket.style.transform.matchAll(/\* (-?[\d.]+)\)/g)].slice(0, 2).map(m => Number(m[1]));
		runFrame(1000);
		const before = at();
		runFrame(1016);
		expect([drawn, frames.size]).toEqual([3, 1]);
		runFrame(61_016); // 1 分空いた
		const after = at();
		expect(after).not.toEqual(before);
		// 進むのは 0.1 秒ぶんまで（1 周 24 秒、半径 405）
		expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeLessThan(2 * Math.PI * 405 / 24 * 0.12);
	});

	test.each([false, true])('奥と手前が入れ替わるとき、星とロケットは、手前に置いた歯車に掛かっていない（狭い画面: %s）', (isNarrow) => {
		narrow = isNarrow;
		const { container } = mount();
		const number = (text: string) => Number(/\* (-?[\d.]+)\)/.exec(text)![1]);
		const gears = [...container.querySelectorAll<HTMLElement>('[class*=gear]')].map(({ style }) => {
			const size = number(style.width);
			return { x: number(style.left) + size / 2, y: number(style.top) + size / 2, r: size / 2, z: Number(style.zIndex) };
		});
		expect(gears.map(g => g.z).sort((a, b) => a - b)).toEqual([1, 1000, 1000]);
		const orbits = entranceOrbits(isNarrow);
		const scale = isNarrow ? 1.25 : 1;
		const slack = isNarrow ? -8 : 0; // 帯では 8 が 1 px ほど。太さは円で多めに見ているので、そこまでは許す
		for (const degree of [205, 335]) {
			const a = degree * Math.PI / 180;
			expect(orbitLayer(a - 0.01, 0) > 1000).not.toBe(orbitLayer(a + 0.01, 0) > 1000);
			const star = orbitAt(orbits.star, a).p;
			const { p, u } = orbitAt(orbits.rocket, a);
			const size = 0.92 * (1 + 0.26 * p[2] / orbits.rocket.radius) * scale;
			for (const g of gears.filter(v => v.z === 1000)) {
				expect(Math.hypot(star[0] - g.x, star[1] - g.y)).toBeGreaterThan(g.r + 15 * scale);
				// 軸の上の位置と、そこでの太さ: 先端、胴体、翼、しっぽ、炎の先
				for (const [s, width] of [[108, 0], [60, 22], [14, 27], [-60, 57], [-70, 40], [-136, 2]]) {
					expect(Math.hypot(p[0] + (s - 22) * size * u[0] - g.x, p[1] + (s - 22) * size * u[1] - g.y) - width * size - g.r, `${degree}° ${s}`).toBeGreaterThan(slack);
				}
			}
		}
	});

	test('canvas が使えなくても落ちず、星と歯車は出す', () => {
		vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => null);
		const { container } = mount();
		expect(() => runFrame(1000)).not.toThrow();
		expect(container.querySelectorAll('[class*=gear]').length).toBe(3);
		expect(container.querySelector<HTMLElement>('div[class*=star]')!.style.transform).toContain('translate(');
	});

	test('外れたら止まり、戻ったら動く。消したら何も残さない', async () => {
		const shown = ref(true);
		const view = render({ render: () => h(KeepAlive, null, { default: () => shown.value ? h(MkMechEntrance) : null }) }, { global: { directives, components } });
		await nextTick();
		expect(frames.size).toBe(1);
		shown.value = false;
		await nextTick();
		expect(frames.size).toBe(0);
		shown.value = true;
		await nextTick();
		await nextTick();
		expect(frames.size).toBe(1);
		view.unmount();
		expect(frames.size).toBe(0);
	});

	test('夜だけ歯車の色を濃くする。日の入りのころは昼の色のまま', () => {
		const colorsAt = (hour: number) => {
			vi.useFakeTimers({ now: new Date(2026, 5, 21, hour) });
			const { container } = mount();
			const images = [...container.querySelectorAll<HTMLElement>('[class*=spin]')].map(el => decodeURIComponent(el.style.backgroundImage));
			cleanup();
			vi.useRealTimers();
			expect(images).toHaveLength(3);
			return images.map(source => /fill="(#[0-9a-f]{6})"/.exec(source)![1]);
		};
		const day = [GEAR_DAY.mist[0], GEAR_DAY.pale[0], GEAR_DAY.amber[0]];
		expect(colorsAt(12)).toEqual(day);
		expect(colorsAt(19)).toEqual(day);
		expect(colorsAt(0)).toEqual([GEAR_NIGHT.main[0], GEAR_NIGHT.upper[0], GEAR_NIGHT.amber[0]]);
	});

	test('画面が隠れたとき、帯が画面の外に出たときは止める', async () => {
		narrow = true;
		const { container, queryByRole } = mount();
		const visibility = vi.spyOn(window.document, 'visibilityState', 'get');
		visibility.mockReturnValue('hidden');
		window.document.dispatchEvent(new Event('visibilitychange'));
		await nextTick();
		expect([isPaused(container), frames.size]).toEqual([true, 0]);
		visibility.mockReturnValue('visible');
		window.document.dispatchEvent(new Event('visibilitychange'));
		await nextTick();
		expect([isPaused(container), frames.size]).toEqual([false, 1]);
		observed[0]([{ isIntersecting: false }]);
		await nextTick();
		expect([isPaused(container), frames.size]).toEqual([true, 0]);
		expect(queryByRole('button')).toBeNull();
		observed[0]([{ isIntersecting: true }]);
		await nextTick();
		expect(isPaused(container)).toBe(false);
	});

	test('空は 1 分に 1 回だけ計算し直し、消えたらタイマーを片付ける', async () => {
		vi.useFakeTimers({ now: new Date(2026, 5, 21, 12) });
		const { container, unmount } = mount();
		const sky = () => (container.querySelector('[class*=sky]') as HTMLElement).style.backgroundImage;
		const noon = sky();
		expect(noon).toContain('linear-gradient');
		vi.setSystemTime(new Date(2026, 5, 22, 0, 0));
		vi.advanceTimersByTime(59_000);
		await nextTick();
		expect(sky()).toBe(noon);
		vi.advanceTimersByTime(1000);
		await nextTick();
		expect(sky()).not.toBe(noon);
		expect(container.querySelectorAll('circle[fill="#fff"]').length).toBe(80);
		unmount();
		expect(vi.getTimerCount()).toBe(0);
	});

	test('絵は読み上げから隠し、ボタンは隠さない。Enter は外へ届かない', () => {
		const { container, getByRole } = mount();
		for (const svg of container.querySelectorAll('svg, canvas')) expect(svg.closest('[aria-hidden=true]')).not.toBeNull();
		const button = getByRole('button');
		expect(button.closest('[aria-hidden=true]')).toBeNull();
		let reached = false;
		container.addEventListener('keydown', () => { reached = true; });
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		expect(reached).toBe(false);
	});
});
