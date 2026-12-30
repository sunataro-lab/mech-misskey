/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE のページ（/mech-cae3。Mech-Misskey で追加）の試験。3D の描画と Web Worker は無いので差し替える

import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { box, circleAngles, lever, toBinaryStl, trianglesWhere } from './mech-cae3-shapes.js';
import { components } from '@/components/index.js';
import RouterView from '@/components/global/RouterView.vue';
import StackingRouterView from '@/components/global/StackingRouterView.vue';
import { DI } from '@/di.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { Nirax } from '@/lib/nirax.js';
import { popups } from '@/os.js';
import { putCae3Handoff, takeCae3Handoff } from '@/utility/cae3/handoff.js';
import { CAE3_LIMITS } from '@/utility/cae3/limits.js';
import { parseCae3File, serializeCae3Model } from '@/utility/cae3/model.js';
import type { Cae3Model } from '@/utility/cae3/model.js';
import { sha256Hex } from '@/utility/cae3/read-stl.js';
import { runCae3 } from '@/utility/cae3/run.js';
import type { Cae3Progress, Cae3Request, Cae3Result } from '@/utility/cae3/run.js';
import type { Cae3ResultScene, Cae3Scene } from '@/utility/cae3/viewer.js';
import { directionText } from '@/utility/cae3/text.js';
import { CAE_MATERIALS } from '@/utility/cae-model.js';
import XCae3 from '@/pages/mech-cae3.vue';
import { ROUTE_DEF } from '@/router.definition.js';
import type { Router } from '@/router.js';
import 'intersection-observer';

type FakeViewer = { shapes: number; results: number; scene: Cae3Scene | null; result: Cae3ResultScene | null; looks: number[][]; disposed: number; pick: (tri: number | null) => void; lost: () => void };
const mocks = vi.hoisted(() => ({
	uploadFile: vi.fn(), chooseDriveFile: vi.fn(), confirm: vi.fn(), alert: vi.fn(), post: vi.fn(), toast: vi.fn(),
	me: { id: 'me', policies: { maxFileSizeMb: 10 } },
	viewers: [] as unknown[], webgl: { ok: true },
	jobs: [] as { req: unknown; progress: (p: unknown) => void; settle: (r: unknown) => void; cancelled: number }[],
}));
const viewers = mocks.viewers as FakeViewer[];
const jobs = mocks.jobs as unknown as { req: Cae3Request; progress: (p: Cae3Progress) => void; settle: (r: Cae3Result) => void; cancelled: number }[];

vi.mock('@/utility/cae3/viewer.js', () => ({
	createCae3Viewer: (_canvas: unknown, _stage: unknown, _colors: unknown, on: { pick: (tri: number | null) => void; lost: () => void }) => {
		if (!mocks.webgl.ok) throw new Error('no webgl');
		const v: FakeViewer = { shapes: 0, results: 0, scene: null, result: null, looks: [], disposed: 0, ...on };
		mocks.viewers.push(v);
		return {
			setShape: () => { v.shapes++; }, setScene: (s: Cae3Scene) => { v.scene = s; }, setResult: (r: Cae3ResultScene | null) => { v.result = r; v.results++; },
			setColors: () => {}, reset: () => {}, rotate: () => {}, zoom: () => {},
			view: () => ({ dir: [0, -1, 0], up: [0, 0, 1] }), look: (d: number[]) => { v.looks.push(d); }, dispose: () => { v.disposed++; },
		};
	},
}));
vi.mock('@/utility/cae3/client.js', () => ({
	startCae3: (req: unknown, progress: (p: unknown) => void) => {
		let settle: (r: unknown) => void = () => {};
		const promise = new Promise(resolve => { settle = resolve; });
		const job = { req, progress, settle, cancelled: 0 };
		mocks.jobs.push(job);
		progress({ p: 0 });
		return { promise, cancel: () => { job.cancelled++; } };
	},
}));
vi.mock('@/utility/drive.js', async importOriginal => ({ ...await importOriginal<object>(), uploadFile: mocks.uploadFile, chooseDriveFile: mocks.chooseDriveFile }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm: mocks.confirm, alert: mocks.alert, post: mocks.post, toast: mocks.toast }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), $i: mocks.me }));
vi.mock('@/instance.js', async importOriginal => ({ ...await importOriginal<object>(), instance: { maxFileSize: 100 * 1024 * 1024 } }));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: async (endpoint: string) => endpoint === 'i/registry/keys' ? [] : {} }));

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

const global = { components, directives };
const beam = toBinaryStl(box(40, 10, 10).out);
const other = toBinaryStl(box(40, 10, 11).out);
const T = i18n.ts._mech._cae3;

/** はりの −x の面を固定し、+x の面を下に押す条件 */
async function model(o: Partial<Cae3Model> = {}): Promise<Cae3Model> {
	return {
		type: 'mech-cae3', version: 1, unit: 'mm', stl: { sha256: (await sha256Hex(beam))!, bytes: beam.byteLength, name: 'beam.stl' },
		material: { ...CAE_MATERIALS.al }, supports: [{ face: { tri: 0, angle: 10 }, fix: 'all' }], loads: [{ kind: 'force', face: { tri: 2, angle: 10 }, f: [0, 0, -100] }],
		gravity: null, cells: CAE3_LIMITS.cellsMin, view: { quantity: 'disp', dir: [0, -1, 0], up: [0, 0, 1] }, ...o,
	};
}

type Page = ReturnType<typeof tools>;

function show(props: { open?: string } = {}) {
	const r = render(XCae3, { props, global });
	return { ...r, ...tools(r.container) };
}

function tools(root: Element) {
	return {
		root,
		text: () => root.textContent ?? '',
		act: (name: string) => root.querySelector<HTMLButtonElement>(`[data-act="${name}"]`)!,
		unit: (u: string) => root.querySelector<HTMLButtonElement>(`[data-unit="${u}"]`)!,
		alerts: () => [...root.querySelectorAll('[role="alert"]')].map(e => e.textContent!.trim()),
		press: async (label: string) => {
			const b = [...root.querySelectorAll('button')].find(x => x.textContent!.trim() === label);
			if (b == null) throw new Error(`${label} が無い`);
			await fireEvent.click(b);
		},
	};
}

async function choose(page: Page, files: File[]): Promise<void> {
	const input = page.root.querySelector<HTMLInputElement>('input[type="file"]')!;
	Object.defineProperty(input, 'files', { configurable: true, value: files });
	await fireEvent.change(input);
	await idle(page);
}

/** 読み込み中が終わるまで待つ */
async function idle(page: Page): Promise<void> {
	await new Promise(resolve => window.setTimeout(resolve, 5));
	await waitFor(() => expect(page.text()).not.toContain(i18n.ts._mech._model.loading), { timeout: 3000 });
	await nextTick();
}

const stlFile = (data = beam, name = 'beam.stl') => new File([data], name);
const jsonFile = async (m: Cae3Model | string, name = 'beam.mechcae3.json') => new File([typeof m === 'string' ? m : serializeCae3Model(m)!], name);

async function withUnit(u = 'mm'): Promise<Page> {
	const page = show();
	await choose(page, [stlFile()]);
	await fireEvent.click(page.unit(u));
	await idle(page);
	await waitFor(() => expect(viewers.at(-1)?.shapes).toBeGreaterThan(0));
	return page;
}

/** 条件の付いたページ */
async function ready(o: Partial<Cae3Model> = {}): Promise<Page> {
	const page = show();
	await choose(page, [await jsonFile(await model(o)), stlFile()]);
	await waitFor(() => expect(page.act('solve')?.disabled).toBe(false), { timeout: 3000 });
	await waitFor(() => expect(viewers.at(-1)?.shapes).toBeGreaterThan(0));
	return page;
}

const solved = (() => {
	let cache: Cae3Result | null = null;
	return async () => {
		const m = await model();
		return cache ??= runCae3({ triangles: Float32Array.from(box(40, 10, 10).out), model: m });
	};
})();

beforeEach(() => {
	viewers.length = 0;
	jobs.length = 0;
	mocks.webgl.ok = true;
	mocks.me.policies.maxFileSizeMb = 10;
	for (const f of [mocks.uploadFile, mocks.chooseDriveFile, mocks.alert, mocks.post, mocks.toast]) f.mockReset();
	mocks.confirm.mockReset().mockResolvedValue({ canceled: false });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(window, 'fetch').mockImplementation(async input => { throw new Error(`fetch ${String(input)}`); });
	takeCae3Handoff();
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('STL を開いて、単位を選ぶ', () => {
	test('単位を選ぶまで、形も解くボタンも出ない。それぞれの単位の寸法を見せる', async () => {
		const page = show();
		expect(page.root.querySelector('canvas')).toBeNull();
		await choose(page, [stlFile()]);
		expect(page.text()).toContain('beam.stl');
		expect(page.text()).toContain(T.unitNote);
		expect(['mm', 'cm', 'm', 'inch'].map(u => page.unit(u).textContent)).toEqual([
			expect.stringContaining('40 × 10 × 10 mm'), expect.stringContaining('400 × 100 × 100 mm'), expect.stringContaining('40000 × 10000 × 10000 mm'), expect.stringMatching(/1016 × 254 × 254 mm|1020 × 254 × 254 mm/),
		]);
		expect(page.act('solve')).toBeNull();
		expect(page.act('save').disabled).toBe(true);
		await fireEvent.click(page.unit('cm'));
		await idle(page);
		expect(page.unit('cm').getAttribute('aria-pressed')).toBe('true');
		expect(page.act('solve').disabled).toBe(true);
		expect(page.text()).toContain(T._error.noSupport);
	});

	test('壊れた STL・多すぎる三角形は断り、前の形を残す', async () => {
		const page = await withUnit();
		await choose(page, [stlFile(new TextEncoder().encode('hello').buffer as ArrayBuffer, 'bad.stl')]);
		expect(page.alerts()).toEqual([T._file.badStl]);
		const many = new ArrayBuffer(84 + 50 * (CAE3_LIMITS.triangles + 1));
		new DataView(many).setUint32(80, CAE3_LIMITS.triangles + 1, true);
		await choose(page, [stlFile(many, 'many.stl')]);
		expect(page.alerts()[0]).toContain('200,001');
		expect(page.text()).toContain('beam.stl');
		expect(page.unit('mm').getAttribute('aria-pressed')).toBe('true');
	});

	test('大きすぎるファイルは、読まずに断る', async () => {
		const page = show();
		const file = stlFile();
		const read = vi.spyOn(file, 'arrayBuffer');
		Object.defineProperty(file, 'size', { value: CAE3_LIMITS.stlBytes + 1 });
		await choose(page, [file]);
		expect(page.alerts()).toHaveLength(1);
		expect(read).not.toHaveBeenCalled();
	});

	test('閉じていない形は、場所を示して、先へ進めない', async () => {
		const page = show();
		await choose(page, [stlFile(toBinaryStl(box(40, 10, 10).out.slice(9)), 'open.stl')]);
		await fireEvent.click(page.unit('mm'));
		await idle(page);
		expect(page.alerts()[0]).toContain('3 open edges');
		expect(page.act('solve')).toBeNull();
		await waitFor(() => expect(viewers.at(-1)!.scene!.points).toHaveLength(3));
	});
});

describe('面を選んで、固定と荷重を付ける', () => {
	test('押しただけでは付かず、選んだ面を見せる。ボタンで付け、一覧から消せる', async () => {
		const page = await withUnit();
		viewers[0].pick(0);
		await nextTick();
		expect(viewers[0].scene!.marks).toEqual([{ kind: 'pick', tris: Int32Array.from([0, 1]) }]);
		expect(page.text()).toContain(T.noConditions);
		expect(page.text()).toContain('−X');
		await fireEvent.click(page.act('attach'));
		expect(viewers[0].scene!.marks.map(m => m.kind)).toEqual(['support']);
		expect(page.text()).not.toContain(T.noConditions);
		expect(page.text()).toContain(T._error.noLoad);
		await fireEvent.click(page.act('remove'));
		expect(page.text()).toContain(T.noConditions);
	});

	test('力は、値を入れるまで付けられない。何も無い所を押すと選びが消える', async () => {
		const page = await withUnit();
		viewers[0].pick(3);
		await nextTick();
		await page.press(T.force);
		expect(page.act('attach').disabled).toBe(true);
		const [, , fz] = [...page.root.querySelectorAll<HTMLInputElement>('input[type="number"]')];
		await fireEvent.update(fz, '-50');
		expect(page.act('attach').disabled).toBe(false);
		await fireEvent.update(fz, '-2e9');
		expect(page.act('attach').disabled).toBe(true);
		await fireEvent.update(fz, '-50');
		await fireEvent.click(page.act('attach'));
		expect(viewers[0].scene!.arrows).toHaveLength(1);
		expect(directionText(viewers[0].scene!.arrows[0].dir)).toBe('−Z');
		viewers[0].pick(0);
		viewers[0].pick(null);
		await nextTick();
		expect(page.act('attach')).toBeNull();
	});

	test('力と圧力の欄: 打ちかけの「-」で欄を書き換えない。そのまま続きを打てる', async () => {
		const page = await withUnit();
		viewers[0].pick(3);
		await nextTick();
		for (const [kind, index] of [[T.force, 2], [T.pressure, 0]] as const) {
			await page.press(kind);
			const input = page.root.querySelectorAll<HTMLInputElement>('input[type="number"]')[index];
			const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
			const written: unknown[] = [];
			Object.defineProperty(input, 'value', { configurable: true, get() { return own.get!.call(this); }, set(v) { written.push(v); own.set!.call(this, v); } });
			// 「-」だけのとき、数の欄の value は空になる
			own.set!.call(input, '');
			await fireEvent(input, new Event('input', { bubbles: true }));
			await nextTick();
			expect(written).toEqual([]);
			expect([page.act('attach').disabled, input.getAttribute('aria-invalid')]).toEqual([true, 'true']);
			own.set!.call(input, '-5');
			await fireEvent(input, new Event('input', { bubbles: true }));
			await nextTick();
			expect([page.act('attach').disabled, input.getAttribute('aria-invalid'), input.value]).toEqual([false, 'false', '-5']);
		}
		await fireEvent.click(page.act('attach'));
		await fireEvent.click(page.act('gravity'));
		viewers[0].pick(0);
		await nextTick();
		await fireEvent.click(page.act('attach'));
		await fireEvent.click(page.act('solve'));
		expect(jobs[0].req.model.loads).toMatchObject([{ kind: 'pressure', p: -5 }]);
	});

	test('読めない値のまま種類を替えて戻ると、欄も誤りも、前の読めた値に戻る', async () => {
		const page = await withUnit();
		viewers[0].pick(3);
		await nextTick();
		await page.press(T.pressure);
		const input = () => page.root.querySelector<HTMLInputElement>('input[type="number"]')!;
		await fireEvent.update(input(), '3');
		await fireEvent.update(input(), '');
		expect(page.act('attach').disabled).toBe(true);
		await page.press(T.force);
		await page.press(T.pressure);
		expect([input().value, input().getAttribute('aria-invalid'), page.act('attach').disabled]).toEqual(['3', 'false', false]);
	});

	test('力が 3 つとも 0 か、圧力が 0 なら、付けられない理由を出す', async () => {
		const page = await withUnit();
		viewers[0].pick(3);
		await nextTick();
		await page.press(T.force);
		expect(page.act('attach').disabled).toBe(true);
		expect(page.text()).toContain(T.forceZero);
		await fireEvent.update(page.root.querySelectorAll<HTMLInputElement>('input[type="number"]')[1], '1');
		expect(page.act('attach').disabled).toBe(false);
		expect(page.text()).not.toContain(T.forceZero);
		await page.press(T.pressure);
		expect(page.text()).not.toContain(T.pressureZero);
		await fireEvent.update(page.root.querySelector<HTMLInputElement>('input[type="number"]')!, '0');
		expect(page.act('attach').disabled).toBe(true);
		expect(page.text()).toContain(T.pressureZero);
	});

	test('選んだ面を知らせる入れ物は、選ぶ前からあり、選んでも選び直しても同じもの', async () => {
		const page = await withUnit();
		const boxes = [...page.root.querySelectorAll('[role="status"]')];
		const holder = () => [...page.root.querySelectorAll('[role="status"]')].filter(e => e.textContent!.includes(T.picked));
		expect(holder()).toEqual([]);
		viewers[0].pick(0);
		await nextTick();
		expect(holder()).toHaveLength(1);
		expect(boxes).toContain(holder()[0]);
		expect(holder()[0].textContent).toContain('−X');
		const first = holder()[0];
		viewers[0].pick(2);
		await nextTick();
		expect(holder()).toEqual([first]);
		expect(first.textContent).toContain('+X');
		await fireEvent.click(page.act('attach'));
		expect(first.isConnected).toBe(true);
		expect(first.textContent).toBe('');
	});

	test('図を使わずに、面の一覧から選べる。WebGL が無くても解ける', async () => {
		mocks.webgl.ok = false;
		const page = show();
		await choose(page, [stlFile()]);
		await fireEvent.click(page.unit('mm'));
		await idle(page);
		await waitFor(() => expect(page.text()).toContain(T._view.noWebgl));
		/** 一覧の欄をキーボードで開いて、文の合うものを選ぶ */
		const fromList = async (part: string) => {
			const field = [...page.root.querySelectorAll('div')].find(d => d.children.length === 0 && d.textContent === T.faceList)!.nextElementSibling!;
			await fireEvent.keyDown(field, { key: 'Enter' });
			await waitFor(() => expect(popups.value).toHaveLength(1));
			const menu = popups.value.pop()!;
			(menu.props.items as { text: string; action: () => void }[]).find(i => i.text.includes(part))!.action();
			menu.events.closing();
			await nextTick();
		};
		await fromList('−X');
		expect(page.text()).toContain('−X');
		await fireEvent.click(page.act('attach'));
		await fromList('+X');
		await page.press(T.pressure);
		await fireEvent.click(page.act('attach'));
		await fireEvent.click(page.act('solve'));
		expect(jobs[0].req.model.supports).toMatchObject([{ face: { tri: 0, angle: 10 } }]);
		expect(jobs[0].req.model.loads).toMatchObject([{ kind: 'pressure', face: { tri: 2, angle: 10 }, p: 1 }]);
		// 結果は数で出る
		jobs[0].settle(await solved());
		await waitFor(() => expect(page.text()).toContain(T._result.max.mises));
	});

	test('角度のスライダーは、選んでいる面の広がりを変える', async () => {
		const page = await withUnit();
		viewers[0].pick(0);
		await nextTick();
		const slider = page.root.querySelector<HTMLInputElement>('[data-act="angle"]')!;
		slider.value = '45';
		await fireEvent.input(slider);
		expect(page.text()).toContain(i18n.tsx._mech._cae3.angle({ a: 45 }));
		await fireEvent.click(page.act('attach'));
		// 付けた面の角度は、あとでスライダーを動かしても変わらない
		slider.value = '5';
		await fireEvent.input(slider);
		viewers[0].pick(2);
		await nextTick();
		await page.press(T.pressure);
		await fireEvent.click(page.act('attach'));
		await fireEvent.click(page.act('solve'));
		expect([jobs[0].req.model.supports[0].face.angle, jobs[0].req.model.loads[0].face.angle]).toEqual([45, 5]);
	});

	test('固定と荷重は、合わせて 32 個まで', async () => {
		const m = await model();
		const page = await ready({ loads: Array.from({ length: 31 }, () => m.loads[0]) });
		viewers.at(-1)!.pick(5);
		await nextTick();
		expect(page.act('attach')).toBeNull();
		expect(page.text()).toContain(i18n.tsx._mech._cae3.facesFull({ max: 32 }));
	});
});

describe('解く', () => {
	test('進み具合 → 粗い格子の結果 → 細かい格子の結果。量と断面と倍率を変えられる', async () => {
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		expect(jobs[0].req.model).toMatchObject({ unit: 'mm', cells: CAE3_LIMITS.cellsMin, supports: [{ fix: 'all' }], loads: [{ f: [0, 0, -100] }] });
		jobs[0].progress({ p: 0, waiting: true });
		await nextTick();
		expect(page.text()).toContain(i18n.ts._mech._cae.waiting);
		const r = await solved();
		if (!r.ok) throw new Error(r.code);
		const coarse = { ...r, coarse: null };
		jobs[0].progress({ p: 0.25, partial: coarse });
		await nextTick();
		expect(page.root.querySelector('progress')!.value).toBe(0.25);
		expect(page.text()).toContain(T._result.partial);
		// 条件のファイルで見ていた量で出る
		expect(viewers.at(-1)!.result!.range[1]).toBeCloseTo(r.solution.max.disp.value, 6);
		await fireEvent.click(page.root.querySelector('[data-quantity="mises"]')!);
		jobs[0].settle(r);
		await waitFor(() => expect(page.text()).toContain(T.solved));
		const v = viewers.at(-1)!;
		expect(v.result!.range[1]).toBeCloseTo(r.solution.max.mises.value, 6);
		expect(v.result!.scale).toBeGreaterThan(1);
		expect(page.text()).toContain(T._result.note);
		expect(page.text()).toContain('(0, 0, -100) N');
		expect(page.text()).toContain('(0, 0, 100) N');
		await page.press(T._result.scaleNone);
		expect(v.result!.scale).toBe(0);
		await page.press(T._result.scaleReal);
		expect(v.result!.scale).toBe(1);
		// 断面を出すと、変形の前の形にそろえる
		await fireEvent.click(page.root.querySelector('[role="switch"], input[type="checkbox"]')!);
		expect(v.result!.cut!.normal).toEqual([0, -1, 0]);
		expect(v.result!.cut!.section).not.toBeNull();
		expect(v.result!.scale).toBe(0);
		await page.press(T._result.cutFlip);
		expect(v.result!.cut!.normal).toEqual([0, 1, 0]);
		await page.press(T._result.setup);
		expect(v.result).toBeNull();
	});

	test('安全率と降伏応力は出さない', async () => {
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		jobs[0].settle(await solved());
		await waitFor(() => expect(page.text()).toContain(T.solved));
		expect(page.text()).not.toMatch(/safety|yield|σy|降伏|安全率/i);
	});

	test('つり合いの差は、0.1 % を超えたときだけ注意を出す', async () => {
		const r = await solved();
		if (!r.ok) throw new Error(r.code);
		for (const [imbalance, count] of [[0.001, 0], [0.0011, 1]] as const) {
			const page = await ready();
			await fireEvent.click(page.act('solve'));
			jobs.at(-1)!.settle({ ...r, solution: { ...r.solution, imbalance } });
			await waitFor(() => expect(page.text()).toContain(T.solved));
			expect(page.alerts()).toHaveLength(count);
			cleanup();
		}
	});

	test('途中で止める。止めたあとに届いた失敗の理由を出し、もう一度解ける', async () => {
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		expect(page.act('solve')).toBeNull();
		await fireEvent.click(page.act('cancel'));
		expect(jobs[0].cancelled).toBe(1);
		jobs[0].settle({ ok: false, code: 'cancelled' });
		await waitFor(() => expect(page.alerts()).toEqual([T._error.cancelled]));
		await fireEvent.click(page.act('solve'));
		expect(jobs).toHaveLength(2);
		expect(page.alerts()).toEqual([]);
	});

	test('条件を変えたら前の結果を捨て、計算も止める。遅れて届いた結果は出さない', async () => {
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		await fireEvent.click(page.act('gravity'));
		expect(jobs[0].cancelled).toBe(1);
		expect(page.act('solve')).not.toBeNull();
		jobs[0].settle(await solved());
		await new Promise(resolve => window.setTimeout(resolve, 10));
		expect(viewers.at(-1)!.result).toBeNull();
		expect(page.text()).not.toContain(T.solved);
	});

	test('別の STL を開いたら、確かめてから、前の条件と結果を捨てる', async () => {
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		jobs[0].settle(await solved());
		await waitFor(() => expect(page.text()).toContain(T.solved));
		mocks.confirm.mockResolvedValueOnce({ canceled: true });
		await choose(page, [stlFile(other, 'other.stl')]);
		expect(page.text()).toContain('beam.stl');
		expect(page.text()).toContain(T.solved);
		await choose(page, [stlFile(other, 'other.stl')]);
		expect(page.text()).toContain('other.stl');
		expect(page.text()).not.toContain(T.solved);
		expect(page.text()).toContain(T.unitNote);
		await fireEvent.click(page.unit('mm'));
		await idle(page);
		expect(page.text()).toContain(T.noConditions);
	});

	test('ページを離れたら計算を止めて WebGL を返し、戻ったら描き直す', async () => {
		const on = ref(true);
		const Host = defineComponent({ setup: () => () => h(KeepAlive, null, { default: () => (on.value ? h(XCae3) : h('p')) }) });
		const r = render(Host, { global });
		const page = tools(r.container);
		await choose(page, [await jsonFile(await model()), stlFile()]);
		await waitFor(() => expect(viewers).toHaveLength(1));
		const solve = r.container.querySelector<HTMLButtonElement>('[data-act="solve"]')!;
		await waitFor(() => expect(solve.disabled).toBe(false));
		await fireEvent.click(solve);
		on.value = false;
		await nextTick();
		expect([jobs[0].cancelled, viewers[0].disposed]).toEqual([1, 1]);
		on.value = true;
		await waitFor(() => expect(viewers).toHaveLength(2));
		expect(viewers[1].looks.at(-1)).toEqual([0, -1, 0]);
	});

	test('WebGL の表示が止まったら知らせ、押すと描き直す', async () => {
		const page = await ready();
		viewers[0].lost();
		await waitFor(() => expect(page.text()).toContain(T._view.lost));
		expect(viewers[0].disposed).toBe(1);
		await page.press(T._view.redraw);
		await waitFor(() => expect(viewers).toHaveLength(2));
		expect(viewers[1].scene!.marks).toHaveLength(2);
	});
});

describe('条件のファイル', () => {
	test('先に条件だけを開くと、その STL を待つ。違う STL は断り、合う STL で条件が付く', async () => {
		const page = show();
		await choose(page, [await jsonFile(await model({ unit: 'cm' }))]);
		expect(page.text()).toContain('beam.stl');
		expect(page.unit('mm')).toBeNull();
		await choose(page, [stlFile(other, 'other.stl')]);
		expect(page.alerts()).toEqual([T._file.otherStl]);
		expect(page.unit('mm')).toBeNull();
		await choose(page, [stlFile()]);
		await waitFor(() => expect(page.act('solve')?.disabled).toBe(false));
		expect(page.unit('cm').getAttribute('aria-pressed')).toBe('true');
		expect(page.text()).toContain('A6061-T6');
		await waitFor(() => expect(viewers[0].looks).toContainEqual([0, -1, 0]));
		// 自動では解かない
		expect(jobs).toHaveLength(0);
	});

	test('条件を使わないことにすれば、別の STL を開ける', async () => {
		const page = show();
		await choose(page, [await jsonFile(await model())]);
		await fireEvent.click(page.act('drop-model'));
		await choose(page, [stlFile(other, 'other.stl')]);
		expect(page.text()).toContain('other.stl');
		expect(page.unit('mm').getAttribute('aria-pressed')).toBe('false');
	});

	test('壊れたもの・新しい版・大きすぎるものは、理由を分けて断る', async () => {
		const page = show();
		await choose(page, [await jsonFile('{')]);
		expect(page.alerts()).toEqual([i18n.ts._mech._caeFile.loadFailed]);
		await choose(page, [await jsonFile(JSON.stringify({ ...await model(), version: 2 }))]);
		expect(page.alerts()).toEqual([i18n.ts._mech._caeFile.newer]);
		await choose(page, [await jsonFile(' '.repeat(CAE3_LIMITS.fileBytes + 1))]);
		expect(page.alerts()).toEqual([i18n.tsx._mech._caeFile.tooLarge({ max: '64KB' })]);
	});

	test('中に書かれた URL も、アドレスの引数の URL も、読みに行かない', async () => {
		const m = { ...await model(), url: 'https://evil.example/a.stl', stl: { ...(await model()).stl, url: 'https://evil.example/b.stl', name: 'https://evil.example/c.stl' } };
		const page = show();
		await choose(page, [await jsonFile(JSON.stringify(m))]);
		cleanup();
		show({ open: 'https://evil.example/d.stl' });
		show({ open: 'handoff' });
		await new Promise(resolve => window.setTimeout(resolve, 50));
		expect(window.fetch).not.toHaveBeenCalled();
		expect(page.text()).not.toContain('d.stl');
	});

	test('保存した条件は、同じ STL で開き直せる', async () => {
		const page = await ready({ gravity: [0, 0, -9.80665] });
		let saved: Blob | null = null;
		vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { saved = b as Blob; return 'blob:x'; });
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
		await fireEvent.click(page.act('save'));
		const r = parseCae3File(await saved!.arrayBuffer());
		if (!r.ok) throw new Error(r.code);
		expect(r.model).toEqual(await model({ gravity: [0, 0, -9.80665] }));
	});
});

describe('添付から渡されたもの', () => {
	const serve = (files: Record<string, ArrayBuffer>) => vi.mocked(window.fetch).mockImplementation(async input => new Response(files[String(input)] ?? null, { status: String(input) in files ? 200 : 404 }));

	test('STL を開く。1 回だけ受け取る', async () => {
		serve({ 'https://a.example/1': beam });
		putCae3Handoff({ model: null, stls: [{ url: 'https://a.example/1', name: 'note.stl', size: beam.byteLength }] });
		const page = show({ open: 'handoff' });
		await waitFor(() => expect(page.text()).toContain('note.stl'));
		expect(window.fetch).toHaveBeenCalledTimes(1);
		expect(takeCae3Handoff()).toBeNull();
	});

	test('条件があれば、大きさの合う STL だけを順に読み、中身の合うものを使う', async () => {
		serve({ 'https://a.example/other': other, 'https://a.example/beam': beam });
		putCae3Handoff({ model: await model(), stls: [
			{ url: 'https://a.example/big', name: 'big.stl', size: 999 },
			{ url: 'https://a.example/other', name: 'other.stl', size: other.byteLength },
			{ url: 'https://a.example/gone', name: 'gone.stl', size: beam.byteLength },
			{ url: 'https://a.example/beam', name: 'beam.stl', size: beam.byteLength },
		] });
		const page = show({ open: 'handoff' });
		await waitFor(() => expect(page.act('solve')?.disabled).toBe(false), { timeout: 3000 });
		expect(vi.mocked(window.fetch).mock.calls.map(c => c[0])).toEqual(['https://a.example/other', 'https://a.example/gone', 'https://a.example/beam']);
		expect(page.alerts()).toEqual([]);
		expect(mocks.confirm).not.toHaveBeenCalled();
	});

	test('合う STL が無ければ、手元の STL を選んでもらう', async () => {
		putCae3Handoff({ model: await model(), stls: [] });
		const page = show({ open: 'handoff' });
		await nextTick();
		expect(page.text()).toContain(i18n.tsx._mech._cae3._file.needStl({ name: 'beam.stl', size: '684B' }));
		await choose(page, [stlFile()]);
		await waitFor(() => expect(page.act('solve')?.disabled).toBe(false));
	});
});

describe('ページを出したままか、残したまま、もう一度渡されたもの', () => {
	const files: Record<string, ArrayBuffer> = { 'https://a.example/beam': beam, 'https://a.example/other': other };
	const ref3 = (name: 'beam' | 'other') => ({ url: `https://a.example/${name}`, name: `${name}.stl`, size: files[`https://a.example/${name}`].byteLength });
	const Note = defineComponent({ setup: () => () => h('p', 'note page') });

	/** 本物の RouterView（か、重ねて開く表示）の中で、ノートのページから始める */
	function open(View: typeof RouterView | typeof StackingRouterView, path = '/note') {
		vi.mocked(window.fetch).mockImplementation(async input => new Response(files[String(input)]));
		const router = new Nirax([{ path: '/note', component: Note }, ROUTE_DEF.find(r => r.path === '/mech-cae3')!], path, true, Note) as unknown as Router;
		const r = render(View, { props: { router }, global: { ...global, provide: { [DI.router as symbol]: router } } });
		return {
			...tools(r.container), router,
			analyze: (handoff: Parameters<typeof putCae3Handoff>[0]) => {
				putCae3Handoff(handoff);
				router.push('/mech-cae3', { query: { open: 'handoff' } });
			},
		};
	}

	const button = (page: Page) => waitFor(() => expect(page.act('solve')?.disabled).toBe(false), { timeout: 3000 });

	test('2 回目も、渡した STL が開く（ページは KeepAlive で残っている）', async () => {
		const page = open(RouterView);
		expect(page.text()).toContain('note page');
		page.analyze({ model: null, stls: [ref3('beam')] });
		await waitFor(() => expect(page.text()).toContain('beam.stl'), { timeout: 3000 });
		page.router.pushByPath('/note');
		await waitFor(() => expect(page.text()).toContain('note page'));
		page.analyze({ model: null, stls: [ref3('other')] });
		await waitFor(() => expect(page.text()).toContain('other.stl'), { timeout: 3000 });
		expect(page.text()).not.toContain('beam.stl');
		expect(mocks.confirm).not.toHaveBeenCalled();
		expect(takeCae3Handoff()).toBeNull();
	});

	test('重ねて開く表示で、下に残っていたページに戻るだけのときも開く', async () => {
		putCae3Handoff({ model: null, stls: [ref3('beam')] });
		const page = open(StackingRouterView, '/mech-cae3?open=handoff');
		await waitFor(() => expect(page.text()).toContain('beam.stl'), { timeout: 3000 });
		page.router.pushByPath('/note');
		await waitFor(() => expect(page.text()).toContain('note page'));
		// 下のページは、出たまま残っている
		expect(page.text()).toContain('beam.stl');
		page.analyze({ model: null, stls: [ref3('other')] });
		await waitFor(() => expect(page.text()).toContain('other.stl'), { timeout: 3000 });
		expect(page.text()).not.toContain('beam.stl');
		expect(page.root.querySelectorAll('input[type="file"]')).toHaveLength(1);
	});

	test('ページを出したまま渡されても（アドレスは同じ）開く', async () => {
		const page = open(RouterView);
		page.analyze({ model: null, stls: [ref3('beam')] });
		await waitFor(() => expect(page.text()).toContain('beam.stl'), { timeout: 3000 });
		page.analyze({ model: null, stls: [ref3('other')] });
		await waitFor(() => expect(page.text()).toContain('other.stl'), { timeout: 3000 });
	});

	test('今の条件があれば確かめる。条件つきでも。やめたら今のまま残り、続けたら替わる', async () => {
		const page = open(RouterView);
		page.analyze({ model: await model(), stls: [ref3('beam')] });
		await button(page);
		expect(mocks.confirm).not.toHaveBeenCalled();
		const next = { model: await model({ stl: { sha256: (await sha256Hex(other))!, bytes: other.byteLength, name: 'other.stl' }, loads: [{ kind: 'pressure', face: { tri: 2, angle: 10 }, p: 3 }] }), stls: [ref3('other')] };
		// 直方体の寸法だけが違うので、大きさは同じ
		mocks.confirm.mockResolvedValueOnce({ canceled: true });
		page.router.pushByPath('/note');
		await nextTick();
		page.analyze(next);
		await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1), { timeout: 3000 });
		expect(mocks.confirm.mock.calls[0][0].text).toBe(T._file.replaceModel);
		await idle(page);
		expect(page.text()).toContain('beam.stl');
		expect(page.text()).not.toContain('other.stl');
		await fireEvent.click(page.act('solve'));
		expect(jobs[0].req.model.loads).toMatchObject([{ kind: 'force' }]);
		page.analyze(next);
		await waitFor(() => expect(page.text()).toContain('other.stl'), { timeout: 3000 });
		await button(page);
		await fireEvent.click(page.act('solve'));
		expect(jobs.at(-1)!.req.model.loads).toMatchObject([{ kind: 'pressure', p: 3 }]);
	});

	test('読んでいる間に離れて戻ると、始めから読み直す', async () => {
		const page = open(RouterView);
		let first = true;
		vi.mocked(window.fetch).mockImplementation((input, init) => {
			if (!first) return Promise.resolve(new Response(files[String(input)]));
			first = false;
			return new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))));
		});
		page.analyze({ model: await model(), stls: [ref3('beam')] });
		await waitFor(() => expect(window.fetch).toHaveBeenCalledTimes(1), { timeout: 3000 });
		page.router.pushByPath('/note');
		await new Promise(resolve => window.setTimeout(resolve, 10));
		expect(window.fetch).toHaveBeenCalledTimes(1);
		page.router.pushByPath('/mech-cae3?open=handoff');
		await button(page);
		expect(page.text()).toContain('beam.stl');
		expect(page.alerts()).toEqual([]);
		// 読み終えたあとは、離れて戻っても読み直さない
		page.router.pushByPath('/note');
		await nextTick();
		page.router.pushByPath('/mech-cae3?open=handoff');
		await button(page);
		expect(window.fetch).toHaveBeenCalledTimes(2);
	});

	test('ドライブの選択を開いたまま離れて、そこで選ぶと、戻ってから読む', async () => {
		const page = open(RouterView, '/mech-cae3');
		const json = serializeCae3Model(await model())!;
		vi.mocked(window.fetch).mockImplementation(async input => new Response(String(input).endsWith('json') ? json : beam));
		let choose: (f: unknown[]) => void = () => {};
		mocks.chooseDriveFile.mockImplementation(() => new Promise(resolve => { choose = resolve; }));
		await page.press(i18n.ts._mech._caeEditor.openDrive);
		page.router.pushByPath('/note');
		await waitFor(() => expect(page.text()).toContain('note page'));
		choose([{ name: 'a.mechcae3.json', size: 500, url: 'https://a.example/json' }, { name: 'beam.stl', size: beam.byteLength, url: 'https://a.example/stl' }]);
		await new Promise(resolve => window.setTimeout(resolve, 100));
		expect(window.fetch).not.toHaveBeenCalled();
		page.router.pushByPath('/mech-cae3');
		await button(page);
		await idle(page);
		expect(page.text()).toContain('beam.stl');
		expect(page.unit('mm').disabled).toBe(false);
		expect(page.root.querySelector('canvas')).not.toBeNull();
		expect(window.fetch).toHaveBeenCalledTimes(2);
		// 読み終えたので、もう一度離れて戻っても読み直さない
		page.router.pushByPath('/note');
		await nextTick();
		page.router.pushByPath('/mech-cae3');
		await idle(page);
		expect(window.fetch).toHaveBeenCalledTimes(2);
	});

	test('単位を選んだ直後に離れて戻っても、形が出る', async () => {
		const page = open(RouterView);
		page.analyze({ model: null, stls: [ref3('beam')] });
		await waitFor(() => expect(page.unit('mm')).not.toBeNull(), { timeout: 3000 });
		await idle(page);
		await fireEvent.click(page.unit('mm'));
		page.router.pushByPath('/note');
		await new Promise(resolve => window.setTimeout(resolve, 40));
		page.router.pushByPath('/mech-cae3?open=handoff');
		await waitFor(() => expect(viewers.at(-1)?.shapes).toBeGreaterThan(0), { timeout: 3000 });
		expect(page.unit('mm').getAttribute('aria-pressed')).toBe('true');
	});
});

describe('同じ STL を開いたまま、条件のファイルを開く', () => {
	const next = () => model({ loads: [{ kind: 'pressure', face: { tri: 2, angle: 10 }, p: 3 }] });

	test('今の条件を確かめてから替える。やめたら今のまま', async () => {
		const page = await ready();
		mocks.confirm.mockResolvedValueOnce({ canceled: true });
		await choose(page, [await jsonFile(await next())]);
		expect(mocks.confirm.mock.calls[0][0].text).toBe(T._file.replaceModel);
		expect(page.text()).not.toContain(T._file.dropModel);
		await fireEvent.click(page.act('solve'));
		await choose(page, [await jsonFile(await next())]);
		await waitFor(() => expect(page.act('solve')?.disabled).toBe(false));
		await fireEvent.click(page.act('solve'));
		expect(jobs.map(j => j.req.model.loads[0].kind)).toEqual(['force', 'pressure']);
	});

	test('STL と一緒に選んでも、入れた条件を捨てない', async () => {
		const page = await ready();
		await choose(page, [await jsonFile(await next()), stlFile()]);
		await waitFor(() => expect(page.act('solve')?.disabled).toBe(false));
		expect(mocks.confirm).toHaveBeenCalledTimes(1);
		await fireEvent.click(page.act('solve'));
		expect(jobs[0].req.model.loads).toMatchObject([{ kind: 'pressure', p: 3 }]);
	});
});

describe('欄の値', () => {
	const field = (page: Page, name: string) => {
		const el = page.root.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
		if (el == null) throw new Error(`${name} が無い: ${[...page.root.querySelectorAll('input[type="number"]')].map(e => e.getAttribute('aria-label')).join(' / ')}`);
		return el;
	};
	const named = (name: string, unit: string) => i18n.tsx._mech._cae3.fieldUnit({ name, unit });
	const force = (axis: string) => named(i18n.tsx._mech._cae3.forceAxis({ axis }), 'N');
	const accel = (axis: string) => named(i18n.tsx._mech._cae3.accel({ axis }), 'm/s²');
	const blocked = (page: Page) => [page.act('solve').disabled, page.act('save').disabled, page.act('drive').disabled, page.act('share').disabled];
	const all = (v: boolean) => [v, v, v, v];

	test('空か範囲の外の欄がある間は、解くことと保存を止める。誤りは軸ごとに直る', async () => {
		const page = await ready();
		expect(blocked(page)).toEqual(all(false));
		await fireEvent.update(field(page, force('z')), '');
		await fireEvent.update(field(page, force('x')), '2e9');
		expect(blocked(page)).toEqual(all(true));
		expect(page.text()).toContain(T.fixFields);
		expect(page.alerts()).toHaveLength(2);
		expect(field(page, force('z')).getAttribute('aria-invalid')).toBe('true');
		// ほかの軸を直しても、残りの誤りは消えない
		await fireEvent.update(field(page, force('x')), '5');
		expect(page.alerts()).toHaveLength(1);
		expect(page.alerts()[0]).toContain('Fz');
		expect(blocked(page)).toEqual(all(true));
		// 前と同じ値に戻しても直る
		await fireEvent.update(field(page, force('z')), '-100');
		expect(blocked(page)).toEqual(all(false));
		expect(field(page, force('z')).getAttribute('aria-invalid')).toBe('false');
		await fireEvent.click(page.act('solve'));
		expect(jobs[0].req.model.loads).toMatchObject([{ f: [5, 0, -100] }]);
	});

	test('加速度と材料の欄も同じ。欄を閉じるか、条件を消すと、誤りも消える', async () => {
		const page = await ready();
		await fireEvent.update(field(page, accel('y')), '');
		expect(blocked(page)).toEqual(all(true));
		await fireEvent.update(field(page, accel('x')), '1');
		expect(blocked(page)).toEqual(all(true));
		await fireEvent.click(page.act('gravity'));
		expect(blocked(page)).toEqual(all(false));
		await fireEvent.click(page.act('custom'));
		await fireEvent.update(field(page, i18n.ts._mech._caeEditor.materialKeys.nu), '0.7');
		expect(blocked(page)).toEqual(all(true));
		await fireEvent.click(page.act('custom'));
		expect(blocked(page)).toEqual(all(false));
		await fireEvent.update(field(page, force('z')), '');
		expect(blocked(page)).toEqual(all(true));
		await fireEvent.click([...page.root.querySelectorAll('[data-act="remove"]')].at(-1)!);
		expect(page.act('solve').disabled).toBe(false);
	});

	test('別の条件を開いたら、欄と誤りを作り直す', async () => {
		const page = await ready();
		await fireEvent.update(field(page, force('z')), '');
		await fireEvent.update(field(page, accel('z')), '');
		expect(blocked(page)).toEqual(all(true));
		await choose(page, [await jsonFile(await model())]);
		await waitFor(() => expect(page.act('solve')?.disabled).toBe(false), { timeout: 3000 });
		expect(page.alerts()).toEqual([]);
		expect([field(page, force('z')).value, field(page, accel('z')).value]).toEqual(['-100', '0']);
		expect(blocked(page)).toEqual(all(false));
	});

	test('数の欄と面の一覧に、単位と向きの入った読み上げの名前がある', async () => {
		const page = await ready({ loads: [{ kind: 'force', face: { tri: 2, angle: 10 }, f: [0, 0, -1] }, { kind: 'pressure', face: { tri: 10, angle: 10 }, p: 1 }] });
		await fireEvent.click(page.act('custom'));
		viewers.at(-1)!.pick(5);
		await nextTick();
		await page.press(T.pressure);
		const names = [...page.root.querySelectorAll('input[type="number"]')].map(e => e.getAttribute('aria-label'));
		expect(names).toHaveLength(1 + 4 + 3 + 3);
		for (const n of names) expect(n).toMatch(/\S/);
		expect(names.filter(n => n === T.pressureField)).toHaveLength(2);
		expect(names).toContain(named(i18n.ts._mech._caeEditor.materialKeys.E, 'MPa'));
		const list = [...page.root.querySelectorAll('[aria-haspopup="menu"]')].map(e => [e.getAttribute('role'), e.getAttribute('tabindex'), e.getAttribute('aria-label')]);
		expect(list).toHaveLength(1);
		expect(list[0].slice(0, 2)).toEqual(['button', '0']);
		expect(list[0][2]).toContain(T.faceList);
		// 選んでいる面も読まれる
		expect(list[0][2]).toContain('−Y');
	});

	test('材料の「選択中」は、名前が同じでも値が違えば付かない', async () => {
		const pressed = (page: Page) => [...page.root.querySelectorAll('[aria-pressed="true"]')].map(b => b.textContent!.trim()).filter(t => Object.values(CAE_MATERIALS).some(m => m.name === t));
		const page = await ready();
		expect(pressed(page)).toEqual(['A6061-T6']);
		cleanup();
		const changed = await ready({ material: { ...CAE_MATERIALS.al, E: 1000, sy: 10 } });
		expect(changed.text()).toContain('A6061-T6: E = 1000');
		expect(pressed(changed)).toEqual([]);
	});
});

describe('解くボタンと、結果の見せ方', () => {
	test('「解く」と「止める」で、フォーカスが同じボタンに残る。続けて押した 2 回目では止めない', async () => {
		const page = await ready();
		window.document.body.append(page.root);
		const b = page.act('solve');
		b.focus();
		await fireEvent.click(b, { detail: 1 });
		expect(page.act('cancel')).toBe(b);
		expect(window.document.activeElement).toBe(b);
		await fireEvent.click(b, { detail: 2 });
		expect(jobs[0].cancelled).toBe(0);
		await fireEvent.click(b, { detail: 1 });
		expect(jobs[0].cancelled).toBe(1);
		jobs[0].settle({ ok: false, code: 'cancelled' });
		await waitFor(() => expect(page.act('solve')).toBe(b));
		expect(window.document.activeElement).toBe(b);
	});

	test('粗い格子だけで終わったら、「計算が終わりました」と書かない', async () => {
		const r = await solved();
		if (!r.ok) throw new Error(r.code);
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		jobs[0].settle({ ...r, coarse: null, stop: 'cancelled' });
		await waitFor(() => expect(page.text()).toContain(T._stop.cancelled));
		const status = [...page.root.querySelectorAll('[role="status"]')].map(e => e.textContent!.trim());
		expect(status).toContain(T.solvedCoarse);
		expect(status).not.toContain(T.solved);
	});

	test('最大の値は 3 桁で、すぐ後ろに目安の注意を置く。粗い・細かいの差の読み方も書く', async () => {
		const r = await solved();
		if (!r.ok || r.coarse == null) throw new Error('coarse');
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		const max = { disp: { value: 0.123456, at: [0, 0, 0] as [number, number, number] }, mises: { value: 123.456, at: [0, 0, 0] as [number, number, number] }, principal: { value: 98.7654, at: [0, 0, 0] as [number, number, number] } };
		jobs[0].settle({ ...r, solution: { ...r.solution, cells: 1000, max }, coarse: { ...r.coarse, cells: 300 } });
		await waitFor(() => expect(page.text()).toContain(T.solved));
		const list = [...page.root.querySelectorAll('dl')].find(d => d.textContent!.includes(T._result.max.mises))!;
		expect([...list.querySelectorAll('b')].map(b => b.textContent)).toEqual(expect.arrayContaining(['123 MPa', '98.8 MPa', '0.123 mm']));
		expect(list.nextElementSibling!.textContent).toContain(T._result.estimate);
		expect(page.text().indexOf(T._result.estimate)).toBeLessThan(page.text().indexOf(T._result.load));
		expect(page.root.querySelector('table')!.parentElement!.nextElementSibling!.textContent).toContain(T._result.compareNote);
	});

	test('支えが弱い結果と、要素の数を減らした結果は、そう書く。減らす前の数は、解いたときのもの', async () => {
		const r = await solved();
		if (!r.ok) throw new Error(r.code);
		const page = await ready({ cells: 3000 });
		await fireEvent.click(page.act('solve'));
		const [asked, used] = ['3,000', '1,234'];
		jobs[0].settle({ ...r, reduced: 1234, solution: { ...r.solution, weak: true } });
		await waitFor(() => expect(page.text()).toContain(T.solved));
		expect(page.text()).toContain(T._result.weak);
		expect(page.text()).toContain(i18n.tsx._mech._cae3._result.reduced({ asked, used }));
		cleanup();
		const plain = await ready();
		await fireEvent.click(plain.act('solve'));
		jobs.at(-1)!.settle(r);
		await waitFor(() => expect(plain.text()).toContain(T.solved));
		expect(plain.text()).not.toContain(T._result.weak);
		expect(plain.text()).not.toContain('1,234');
	});

	test('粗い格子と細かい格子の要素の数が近ければ（0.6 倍を超えたら）、差の表を出さない', async () => {
		const r = await solved();
		if (!r.ok || r.coarse == null) throw new Error('coarse');
		for (const [cells, shown] of [[60, true], [61, false], [100, false]] as const) {
			const page = await ready();
			await fireEvent.click(page.act('solve'));
			jobs.at(-1)!.settle({ ...r, solution: { ...r.solution, cells: 100 }, coarse: { ...r.coarse, cells } });
			await waitFor(() => expect(page.text()).toContain(T.solved));
			expect(page.root.querySelector('table') != null).toBe(shown);
			expect(page.text().includes(i18n.tsx._mech._cae3._result.noCompare({ coarse: String(cells), fine: '100' }))).toBe(!shown);
			cleanup();
		}
	});

	test('つり合った荷重の合計と反力は、丸めの誤差を見せずに 0 と書く', async () => {
		const r = await solved();
		if (!r.ok) throw new Error(r.code);
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		jobs[0].settle({ ...r, solution: { ...r.solution, applied: 200, load: [1.4e-14, 0, 0], reactions: [[50, 1, 0], [-50.0001, -1.00004, 0.00012]] } });
		await waitFor(() => expect(page.text()).toContain(T.solved));
		const value = (label: string) => [...page.root.querySelectorAll('dt')].find(d => d.textContent === label)!.nextElementSibling!.textContent;
		expect([value(T._result.load), value(T._result.reaction)]).toEqual(['(0, 0, 0) N', '(0, 0, 0) N']);
	});

	test('断面のスライダーを続けて動かしても、図は 1 フレームに 1 回だけ、最後の位置で替わる', async () => {
		const page = await ready();
		await fireEvent.click(page.act('solve'));
		jobs[0].settle(await solved());
		await waitFor(() => expect(page.text()).toContain(T.solved));
		await fireEvent.click(page.root.querySelector('[role="switch"], input[type="checkbox"]')!);
		const v = viewers.at(-1)!;
		const [count, surface, values] = [v.results, v.result!.surface, v.result!.values];
		let frame: FrameRequestCallback | null = null;
		const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(f => { frame = f; return 1; });
		const slider = page.root.querySelector<HTMLInputElement>('input[max="0.99"]')!;
		for (const x of ['0.3', '0.2', '0.1']) await fireEvent.update(slider, x);
		expect([raf.mock.calls.length, v.results]).toEqual([1, count]);
		frame!(0);
		await nextTick();
		expect(v.results).toBe(count + 1);
		expect(v.result!.cut!.point[1]).toBeCloseTo(1, 6);
		expect([v.result!.surface === surface, v.result!.values === values]).toEqual([true, true]);
	});
});

describe('丸い穴の面', () => {
	test('穴の 1 枚だけを選ぶと、全体を選べる角度を出し、押すと選び直す', async () => {
		const soup = lever(circleAngles(24)).out;
		const hole = trianglesWhere(soup, c => Math.hypot(c[0], c[1]) < 5.01 && c[2] > 0.1 && c[2] < 4.9);
		expect(hole).toHaveLength(48);
		const page = show();
		window.document.body.append(page.root);
		await choose(page, [stlFile(toBinaryStl(soup), 'lever.stl')]);
		await fireEvent.click(page.unit('mm'));
		await waitFor(() => expect(viewers.at(-1)?.shapes).toBeGreaterThan(0));
		const v = viewers.at(-1)!;
		const picked = () => v.scene!.marks.find(m => m.kind === 'pick')!.tris.length;
		v.pick(hole[0]);
		await nextTick();
		expect(picked()).toBe(2);
		expect(page.text()).toContain(i18n.tsx._mech._cae3.roundHint({ a: 16 }));
		const b = page.act('round');
		b.focus();
		await fireEvent.click(b);
		expect(picked()).toBe(48);
		expect(page.act('round')).toBeNull();
		expect(page.text()).toContain(i18n.tsx._mech._cae3.angle({ a: 16 }));
		// 押したボタンが消えても、フォーカスはこの欄に残る
		expect(window.document.activeElement!.contains(page.act('attach'))).toBe(true);
		expect(window.document.activeElement).not.toBe(window.document.body);
		await fireEvent.click(page.act('attach'));
		await fireEvent.click(page.act('gravity'));
		await fireEvent.click(page.act('solve'));
		expect(jobs[0].req.model.supports[0].face.angle).toBe(16);
	});
});

describe('共有', () => {
	const drive = (name: string) => ({ filePromise: Promise.resolve({ id: name, name }) });

	test('STL と条件の 2 つを付ける。続けて共有しても、同じ STL は上げ直さない', async () => {
		mocks.uploadFile.mockImplementation((_b: Blob, o: { name: string }) => drive(o.name));
		const page = await ready();
		await fireEvent.click(page.act('share'));
		await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
		expect(mocks.post.mock.calls[0][0].initialFiles.map((f: { name: string }) => f.name)).toEqual(['beam.stl', 'beam.mechcae3.json']);
		expect(mocks.post.mock.calls[0][0].initialText).toContain(T._file.shareText);
		const sent = mocks.uploadFile.mock.calls[0][0] as Blob;
		expect(await sha256Hex(await sent.arrayBuffer())).toBe((await model()).stl.sha256);
		await waitFor(() => expect(page.act('drive').disabled).toBe(false));
		await fireEvent.click(page.act('drive'));
		await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(T._file.uploaded));
		expect(mocks.uploadFile.mock.calls.map(c => c[1].name)).toEqual(['beam.stl', 'beam.mechcae3.json', 'beam.mechcae3.json']);
	});

	test('支えが弱い結果が出ていれば、投稿の文にも書く。条件を変えて結果が消えたら書かない', async () => {
		mocks.uploadFile.mockImplementation((_b: Blob, o: { name: string }) => drive(o.name));
		const r = await solved();
		if (!r.ok) throw new Error(r.code);
		const page = await ready();
		const text = async () => {
			mocks.post.mockReset();
			await waitFor(() => expect(page.act('share').disabled).toBe(false));
			await fireEvent.click(page.act('share'));
			await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
			return mocks.post.mock.calls[0][0].initialText as string;
		};
		expect(await text()).not.toContain(T._file.shareWeak);
		await fireEvent.click(page.act('solve'));
		jobs[0].settle({ ...r, solution: { ...r.solution, weak: true } });
		await waitFor(() => expect(page.text()).toContain(T.solved));
		const weak = await text();
		expect(weak).toContain(T._file.shareText);
		expect(weak).toContain(T._file.shareWeak);
		expect(weak.trimEnd().endsWith('#MechCAE')).toBe(true);
		await fireEvent.click(page.act('gravity'));
		expect(await text()).not.toContain(T._file.shareWeak);
	});

	test('自分のドライブから開いた STL は、上げ直さずに付ける', async () => {
		vi.mocked(window.fetch).mockImplementation(async () => new Response(beam));
		mocks.chooseDriveFile.mockResolvedValue([{ id: 'mine', name: 'beam.stl', size: beam.byteLength, url: 'https://a.example/mine' }]);
		mocks.uploadFile.mockImplementation((_b: Blob, o: { name: string }) => drive(o.name));
		const page = show();
		await page.press(i18n.ts._mech._caeEditor.openDrive);
		await waitFor(() => expect(page.unit('mm')).not.toBeNull());
		await fireEvent.click(page.unit('mm'));
		await fireEvent.click(page.act('share'));
		await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
		expect(mocks.post.mock.calls[0][0].initialFiles.map((f: { id: string }) => f.id)).toEqual(['mine', 'beam.mechcae3.json']);
	});

	test('ロールの大きさの上限を超える STL は、先に知らせ、確かめてから条件だけを付ける', async () => {
		mocks.me.policies.maxFileSizeMb = 0.0001;
		mocks.uploadFile.mockImplementation((_b: Blob, o: { name: string }) => drive(o.name));
		const page = await ready();
		expect(page.text()).toContain('exceeds the size you can upload');
		mocks.confirm.mockResolvedValueOnce({ canceled: true });
		await fireEvent.click(page.act('share'));
		await nextTick();
		expect(mocks.uploadFile).not.toHaveBeenCalled();
		await fireEvent.click(page.act('share'));
		await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
		expect(mocks.post.mock.calls[0][0].initialFiles.map((f: { name: string }) => f.name)).toEqual(['beam.mechcae3.json']);
		// 付いていない STL を、付いていると書かない
		expect(mocks.post.mock.calls[0][0].initialText).toContain(T._file.shareTextModel);
		expect(mocks.post.mock.calls[0][0].initialText).not.toContain(T._file.shareText);
	});

	test('上げられなかったら、投稿せずに理由を出し、もう一度押せる', async () => {
		mocks.uploadFile.mockImplementation(() => ({ filePromise: Promise.reject(new Error('no')) }));
		const page = await ready();
		await fireEvent.click(page.act('share'));
		await waitFor(() => expect(page.alerts()).toEqual([T._file.uploadFailed]));
		expect(mocks.post).not.toHaveBeenCalled();
		expect(page.act('share').disabled).toBe(false);
	});
});
