/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描いて試すページ（/mech-sketch）を実際に描き、板に描いて、解く・流す・共有する。Web Worker は無いので差し替える

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { KeepAlive, defineComponent, h, nextTick } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import XMechCae from '@/pages/mech-cae.vue';
import XSketch from '@/pages/mech-sketch.vue';
import { CAE_HANDOFF_KEY, validateCaeModel } from '@/utility/cae-model.js';
import { runCae } from '@/utility/cae-run.js';
import type { CaeRequest, CaeResult } from '@/utility/cae-run.js';
import { prepareSketch } from '@/utility/cfd-sketch.js';
import type { SketchFlowInput } from '@/utility/cfd-sketch-plan.js';
import { decodeSketch, encodeSketch } from '@/utility/sketch-link.js';
import { flowSample } from '@/utility/sketch-samples.js';
import { BOARD_H, BOARD_W } from '@/utility/sketch.js';
import { i18n } from '@/i18n.js';
import { popups } from '@/os.js';
import 'intersection-observer';

const mocks = vi.hoisted(() => ({
	me: null as { id: string } | null,
	png: null as { blob: Blob } | Error | null,
	uploadFile: vi.fn(), post: vi.fn(), alert: vi.fn(), push: vi.fn(), copy: vi.fn(), confirm: vi.fn(),
	cae: [] as { req: unknown; settle: (r: unknown) => void; cancelled: number }[],
	cfd: [] as { input: unknown; on: { onInfo: (i: unknown, s: unknown) => void; onFrame: (s: unknown) => void }; settle: (r: string) => void; cancelled: number }[],
}));
const cae = mocks.cae as unknown as { req: CaeRequest; settle: (r: CaeResult) => void; cancelled: number }[];

vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), get $i() { return mocks.me; } }));
vi.mock('@/utility/cae-client.js', () => ({
	startCae: (req: unknown) => {
		let settle: (r: unknown) => void = () => {};
		const promise = new Promise(resolve => { settle = resolve; });
		const job = { req, settle, cancelled: 0 };
		mocks.cae.push(job);
		return { promise, cancel: () => { job.cancelled++; settle({ ok: false, code: 'cancelled' }); } };
	},
}));
vi.mock('@/utility/sph-client.js', () => ({
	startCfd: (input: unknown, _ms: number, on: never) => {
		let settle: (r: string) => void = () => {};
		const promise = new Promise<string>(resolve => { settle = resolve; });
		const job = { input, on, settle, cancelled: 0 };
		mocks.cfd.push(job);
		return { promise, cancel: () => { job.cancelled++; settle('cancelled'); } };
	},
}));
vi.mock('@/utility/drive.js', async importOriginal => ({ ...await importOriginal<object>(), uploadFile: mocks.uploadFile }));
vi.mock('@/utility/mech-figure-image.js', () => ({
	encodeFigurePng: async () => {
		if (mocks.png instanceof Error) throw mocks.png;
		return mocks.png ?? {};
	},
}));
vi.mock('@/utility/copy-to-clipboard.js', () => ({ copyToClipboard: mocks.copy }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), post: mocks.post, alert: mocks.alert, confirm: mocks.confirm }));
vi.mock('@/router.js', async importOriginal => {
	const original = await importOriginal<{ useRouter: () => object }>();
	return { ...original, useRouter: () => ({ push: mocks.push, useListener: () => {}, currentRoute: { value: null } }) };
});

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

const T = i18n.ts._mech._sketch;
const global = { directives, components };
let warnings: string[] = [];

beforeEach(() => {
	mocks.me = null;
	mocks.cae.length = 0;
	mocks.cfd.length = 0;
	for (const f of [mocks.uploadFile, mocks.post, mocks.alert, mocks.push, mocks.copy, mocks.confirm]) f.mockReset();
	window.sessionStorage.clear();
	Element.prototype.scrollIntoView = vi.fn();
	warnings = [];
	const note = (...args: unknown[]) => {
		const text = args.map(a => a instanceof Error ? a.message : String(a)).join(' ');
		// 題名の置き場（ページの外枠）は、この試験には無い
		if (/ReceiverKey/.test(text)) return;
		if (/Vue warn|Unhandled error|is not a function|is not defined|locale (key|parameters)/.test(text)) warnings.push(text.slice(0, 200));
	};
	vi.spyOn(console, 'warn').mockImplementation(note);
	vi.spyOn(console, 'error').mockImplementation(note);
	// 板の大きさは、板の座標と同じ画素にする
	vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: BOARD_W, height: BOARD_H, right: BOARD_W, bottom: BOARD_H, x: 0, y: 0, toJSON: () => ({}) });
});

afterEach(async () => {
	cleanup();
	// 描いた絵はページを離れても残るので、次の試験の前に消す
	const r = render(XSketch, { global });
	for (const tab of [T.tabStrength, T.tabFlow]) {
		await fireEvent.click(button(r.container, tab));
		await flush();
		if (!button(r.container, T.clear).disabled) await fireEvent.click(button(r.container, T.clear));
	}
	cleanup();
	vi.restoreAllMocks();
	expect(warnings).toEqual([]);
});

function button(root: Element, label: string): HTMLButtonElement {
	const b = [...root.querySelectorAll('button')].find(x => x.textContent?.trim() === label);
	if (b == null) throw new Error(`button not found: ${label}`);
	return b;
}

/** 選ぶ欄（MkSelect）を開き、選ぶ関数を返す */
async function openSelect(root: Element, label: string, option: string): Promise<() => void> {
	const at = [...root.querySelectorAll('[tabindex="0"]')].find(e => e.previousElementSibling?.textContent === label)!;
	await fireEvent.mouseDown(at);
	await flush();
	const items = popups.value.at(-1)!.props.items as { text: string; action: () => void }[];
	popups.value = [];
	return items.find(i => i.text === option)!.action;
}

const has = (root: Element, label: string): boolean => [...root.querySelectorAll('button')].some(x => x.textContent?.trim() === label);
const board = (root: Element): Element => root.querySelector('svg[role="application"]')!;
const status = (root: Element): string => root.querySelector('[role="status"]')?.textContent ?? '';
const flush = async () => {
	for (let i = 0; i < 4; i++) await nextTick();
};

async function draw(root: Element, points: [number, number][], init: Record<string, unknown> = {}) {
	const el = board(root);
	const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, pointerId: 1, button: 0, ...init });
	await fireEvent(el, new PointerEvent('pointerdown', { bubbles: true, ...at(points[0]) }));
	for (const p of points.slice(1)) await fireEvent(el, new PointerEvent('pointermove', { bubbles: true, ...at(p) }));
	await fireEvent(el, new PointerEvent('pointerup', { bubbles: true, ...at(points[points.length - 1]) }));
}

const BOX: [number, number][] = [[20, 60], [120, 60], [220, 60], [220, 120], [120, 120], [20, 120], [20, 64]];

describe('強度', () => {
	async function drawn() {
		const r = render(XSketch, { global });
		await draw(r.container, BOX);
		await fireEvent.click(button(r.container, T.tools.hold));
		await draw(r.container, [[20, 70], [20, 110]]);
		await fireEvent.click(button(r.container, T.tools.push));
		await draw(r.container, [[215, 70], [215, 110]]);
		return r;
	}

	test('輪郭 → 持つ所 → 押す所の順に案内し、そろうと解ける', async () => {
		const r = render(XSketch, { global });
		expect(status(r.container)).toBe(T.problems.empty);
		expect(button(r.container, T.test).disabled).toBe(true);
		expect(button(r.container, T.tools.hold).disabled).toBe(true);
		await draw(r.container, BOX);
		expect(status(r.container)).toBe(T.problems.noHold);
		await fireEvent.click(button(r.container, T.tools.hold));
		await draw(r.container, [[120, 90], [121, 90]]);
		expect(status(r.container)).toBe(T.nothingNear);
		await draw(r.container, [[20, 70], [20, 110]]);
		expect(status(r.container)).toBe(T.problems.noPush);
		await fireEvent.click(button(r.container, T.tools.push));
		await draw(r.container, [[215, 70], [215, 110]]);
		expect(status(r.container)).toBe('');
		await fireEvent.click(button(r.container, T.test));
		expect(status(r.container)).toBe(T.solving);
		expect(cae.length).toBe(1);
		cae[0].settle(runCae(cae[0].req));
		await flush();
		expect(status(r.container)).toBe(T.redIsWeak);
		expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
		expect(r.container.querySelector('canvas')).not.toBeNull();
		// 応力の値は出さない
		expect(r.container.textContent).not.toMatch(/MPa/);
		await fireEvent.click(button(r.container, T.backToBoard));
		await flush();
		expect(window.document.activeElement).toBe(board(r.container));
		expect(status(r.container)).toBe('');
	});

	test('箱の縦横比が板と違って余白があっても、指の下に描く', async () => {
		// 幅 400・高さ 180 の箱では、板は 240×180 のまま、左右に 80 ずつ余白ができる
		vi.mocked(SVGElement.prototype.getBoundingClientRect).mockReturnValue({ left: 10, top: 5, width: 400, height: 180, right: 410, bottom: 185, x: 10, y: 5, toJSON: () => ({}) });
		const r = render(XSketch, { global });
		const el = board(r.container);
		await fireEvent(el, new PointerEvent('pointerdown', { bubbles: true, clientX: 10 + 80 + 30, clientY: 5 + 40, pointerId: 1, button: 0 }));
		await fireEvent(el, new PointerEvent('pointermove', { bubbles: true, clientX: 10 + 80 + 200, clientY: 5 + 120, pointerId: 1 }));
		expect(el.innerHTML).toContain('M30 40L200 120');
	});

	test('計算中に形が変わったら、途中の計算を止める。2 回続けて押しても止めない。焦点は同じボタンに残る', async () => {
		const r = await drawn();
		const b = button(r.container, T.test);
		// 選ぶ欄を開いたまま始めると、計算中にも値が替わる
		const pick = await openSelect(r.container, T.size, '50 mm');
		b.focus();
		await fireEvent.click(b, { detail: 1 });
		await fireEvent.click(b, { detail: 2 });
		expect(cae[0].cancelled).toBe(0);
		expect(button(r.container, i18n.ts._mech._sph.stop)).toBe(b);
		expect(window.document.activeElement).toBe(b);
		pick();
		await flush();
		expect(cae[0].cancelled).toBe(1);
		expect(button(r.container, T.test)).toBe(b);
		await fireEvent.click(b, { detail: 1 });
		await fireEvent.click(b, { detail: 1 });
		await flush();
		expect(cae[1].cancelled).toBe(1);
		expect(status(r.container)).toBe(i18n.ts._mech._cae.errors.cancelled);
	});

	test('元に戻す・全部消す・右ボタン・2 本目の指・途中の取り消し', async () => {
		const r = render(XSketch, { global });
		await draw(r.container, BOX, { button: 2 });
		expect(status(r.container)).toBe(T.problems.empty);
		await draw(r.container, BOX);
		await fireEvent.click(button(r.container, T.clear));
		expect(status(r.container)).toBe(T.problems.empty);
		await fireEvent.click(button(r.container, T.undo));
		expect(status(r.container)).toBe(T.problems.noHold);
		const el = board(r.container);
		await fireEvent(el, new PointerEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10, pointerId: 1, button: 0 }));
		await fireEvent(el, new PointerEvent('pointermove', { bubbles: true, clientX: 200, clientY: 10, pointerId: 2 }));
		// 描いていない指の取り消しでは消えない
		await fireEvent(el, new PointerEvent('pointercancel', { bubbles: true, pointerId: 2 }));
		expect(el.innerHTML).toContain('M10 10Z');
		await fireEvent(el, new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 }));
		expect(el.innerHTML).not.toContain('M10 10Z');
		expect(status(r.container)).toBe(T.problems.noHold);
	});

	test('ページが作り直されても、描いた形が残る', async () => {
		const a = await drawn();
		(await openSelect(a.container, T.size, '300 mm'))();
		await flush();
		a.unmount();
		const b = render(XSketch, { global });
		expect(button(b.container, T.test).disabled).toBe(false);
		await fireEvent.click(button(b.container, T.openCae));
		const m = validateCaeModel(JSON.parse(window.sessionStorage.getItem(CAE_HANDOFF_KEY)!))!;
		expect(Math.max(...m.outline.map(p => p[0]))).toBeGreaterThan(200);
	});

	test('キーボードだけで輪郭を描ける', async () => {
		const r = render(XSketch, { global });
		const el = board(r.container);
		const key = async (k: string, n = 1) => {
			for (let i = 0; i < n; i++) await fireEvent.keyDown(el, { key: k });
		};
		await key(' ');
		expect(r.container.querySelector('[aria-live]')?.textContent).toBe(T.penDown);
		await key('ArrowRight', 10);
		await key('ArrowDown', 10);
		await key('ArrowLeft', 10);
		await key(' ');
		expect(r.container.querySelector('[aria-live]')?.textContent).toBe(T.penUp);
		expect(status(r.container)).toBe(T.problems.noHold);
	});

	test('解けない形は理由を出し、条件を変えると結果を消す', async () => {
		const r = await drawn();
		await fireEvent.click(button(r.container, T.test));
		cae[0].settle({ ok: false, code: 'mesh' });
		await flush();
		expect(status(r.container)).toBe(T.tooFine);
		await fireEvent.click(button(r.container, T.partSample.hook));
		expect(status(r.container)).toBe('');
		await fireEvent.click(button(r.container, T.test));
		r.unmount();
		expect(cae[1].cancelled).toBe(1);
	});

	test('CAE のページが残っていても、2 回目に渡した形を開く', async () => {
		const shape = (w: number) => ({ ...validateCaeModel(JSON.parse(window.sessionStorage.getItem(CAE_HANDOFF_KEY)!))!, thickness: w });
		const s = await drawn();
		await fireEvent.click(button(s.container, T.openCae));
		const put = (w: number) => window.sessionStorage.setItem(CAE_HANDOFF_KEY, JSON.stringify({ ...model, thickness: w }));
		const model = shape(1);
		s.unmount();
		put(7);
		const Host = defineComponent({
			props: { on: { type: Boolean, required: true } },
			setup: p => () => h(KeepAlive, () => p.on ? h(XMechCae, { open: 'handoff' }) : h('p')),
		});
		const r = render(Host, { props: { on: true }, global });
		const thickness = () => [...r.container.querySelectorAll('input')].find(e => e.closest('div')?.parentElement?.textContent.includes(i18n.ts._mech._caeEditor.thickness))?.value;
		expect(thickness()).toBe('7');
		await r.rerender({ on: false });
		// 何も渡していなければ、残っている形のまま
		await r.rerender({ on: true });
		expect(thickness()).toBe('7');
		await r.rerender({ on: false });
		put(9);
		await r.rerender({ on: true });
		await flush();
		expect(thickness()).toBe('9');
		expect(window.sessionStorage.getItem(CAE_HANDOFF_KEY)).toBeNull();
		// 直した形があれば、確かめてから替える
		const again = async (canceled: boolean) => {
			mocks.confirm.mockResolvedValue({ canceled });
			await r.rerender({ on: false });
			put(11);
			await r.rerender({ on: true });
			await flush();
		};
		const input = [...r.container.querySelectorAll('input')].find(e => e.value === '9')!;
		await fireEvent.update(input, '33');
		await vi.waitFor(() => expect(thickness()).toBe('33'));
		await again(true);
		expect(mocks.confirm).toHaveBeenCalledTimes(1);
		expect(thickness()).toBe('33');
		await again(false);
		expect(thickness()).toBe('11');
	});

	test('CAE へ渡す。ログインしていれば、ファイルを付けてノートで共有する', async () => {
		mocks.me = { id: 'me' };
		const r = await drawn();
		await fireEvent.click(button(r.container, T.openCae));
		expect(validateCaeModel(JSON.parse(window.sessionStorage.getItem(CAE_HANDOFF_KEY)!))).not.toBeNull();
		expect(mocks.push).toHaveBeenCalledWith('/mech-cae', { query: { open: 'handoff' } });
		mocks.uploadFile.mockReturnValue({ filePromise: Promise.resolve({ id: 'f' }) });
		await fireEvent.click(button(r.container, i18n.ts.shareWithNote));
		await flush();
		const [blob, options] = mocks.uploadFile.mock.calls[0];
		expect(options.name).toMatch(/\.mechcae\.json$/);
		expect(blob.size).toBeLessThan(64 * 1024);
		expect(mocks.post.mock.calls[0][0].initialFiles).toEqual([{ id: 'f' }]);
	});
});

describe('風洞', () => {
	async function opened(s = encodeSketch({ strokes: flowSample('fish'), re: 200 })!) {
		const r = render(XSketch, { props: { s }, global });
		await flush();
		return r;
	}

	function frame(k: number, step: number) {
		const job = mocks.cfd[k];
		const p = prepareSketch(job.input as SketchFlowInput)!;
		job.on.onInfo(p.info, p.snapshot);
		job.on.onFrame({ ...p.snapshot, step });
	}

	test('リンクの絵を開き、押してから流す。終わると絵に戻れる', async () => {
		const r = await opened();
		expect(mocks.cfd.length).toBe(0);
		await fireEvent.click(button(r.container, i18n.ts._mech._sph.run));
		const input = mocks.cfd[0].input as SketchFlowInput;
		expect(input.strokes).toEqual(flowSample('fish'));
		expect(input.re).toBe(200);
		frame(0, 100);
		await flush();
		expect(has(r.container, i18n.ts._mech._sph.stop)).toBe(true);
		// 図を見える所へ動かしてから始める
		expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
		mocks.cfd[0].settle('end');
		await flush();
		expect(status(r.container)).toBe(i18n.ts._mech._sph.ended);
		await fireEvent.click(button(r.container, T.backToBoard));
		await flush();
		expect(window.document.activeElement).toBe(board(r.container));
	});

	test('図を出すのを待つ間に離れたら、始めない', async () => {
		const r = await opened();
		button(r.container, i18n.ts._mech._sph.run).click();
		button(r.container, T.tabStrength).click();
		await flush();
		expect(mocks.cfd.filter(j => j.cancelled === 0)).toEqual([]);
	});

	test('壊れたときは図を隠し、1 つ遅い流れのボタンを出す', async () => {
		const r = await opened();
		await fireEvent.click(button(r.container, i18n.ts._mech._sph.run));
		frame(0, 10);
		mocks.cfd[0].settle('diverged');
		await flush();
		expect(status(r.container)).toBe(T.diverged);
		expect(r.container.querySelector('canvas')?.closest<HTMLElement>('[style*="display: none"]')).not.toBeNull();
		await fireEvent.click(button(r.container, i18n.tsx._mech._sketch.runSlower({ re: 100 })));
		expect((mocks.cfd[1].input as SketchFlowInput).re).toBe(100);
		mocks.cfd[1].settle('diverged');
		await flush();
		await fireEvent.click(button(r.container, i18n.tsx._mech._sketch.runSlower({ re: 50 })));
		mocks.cfd[2].settle('diverged');
		await flush();
		expect(status(r.container)).toBe(T.divergedSlowest);
	});

	test('描いた線がリンクに入り、コピーできる。ノートの共有はログインしているときだけ', async () => {
		const r = await opened('broken');
		expect(r.container.textContent).toContain(T.badLink);
		expect(button(r.container, i18n.ts.copyLink).disabled).toBe(true);
		await draw(r.container, [[40, 40], [100, 120], [160, 40]]);
		await fireEvent.click(button(r.container, i18n.ts.copyLink));
		const link = new URL(mocks.copy.mock.calls[0][0]);
		expect(link.pathname).toBe('/mech-sketch');
		expect(decodeSketch(link.searchParams.get('s'))).toEqual({ strokes: [{ width: 8, points: [[40, 40], [100, 120], [160, 40]] }], re: 100 });
		expect(has(r.container, i18n.ts.shareWithNote)).toBe(false);
	});

	test('リンクの絵を直すと、アドレスから絵を外す', async () => {
		const s = encodeSketch({ strokes: flowSample('fish'), re: 200 })!;
		const { default: Flow } = await import('@/components/MkMechSketchFlow.vue');
		const r = render(Flow, { props: { link: s }, global });
		await flush();
		expect(r.emitted().leaveLink).toBeUndefined();
		// 別のリンクに替わっただけでは外さない
		await r.rerender({ link: encodeSketch({ strokes: flowSample('car'), re: 50 }) });
		await flush();
		expect(r.emitted().leaveLink).toBeUndefined();
		await draw(r.container, [[40, 40], [100, 120]]);
		await flush();
		expect(r.emitted().leaveLink).toHaveLength(1);
		await draw(r.container, [[40, 90], [100, 120]]);
		expect(r.emitted().leaveLink).toHaveLength(1);
	});

	test('直したあとにページが作り直されても、描いた絵が残る。リンクを開けばリンクの絵になる', async () => {
		mocks.me = { id: 'me' };
		const a = await opened();
		await draw(a.container, [[40, 40], [100, 120]]);
		a.unmount();
		const shared = async (props: object) => {
			const r = render(XSketch, { props, global });
			if (!('s' in props)) await fireEvent.click(button(r.container, T.tabFlow));
			await flush();
			await fireEvent.click(button(r.container, i18n.ts.shareWithNote));
			await flush();
			const text = mocks.post.mock.lastCall![0].initialText as string;
			r.unmount();
			return decodeSketch(/\?s=(\S+)/.exec(text)![1]);
		};
		expect((await shared({}))!.strokes).toEqual([...flowSample('fish'), { width: 8, points: [[40, 40], [100, 120]] }]);
		expect((await shared({ s: encodeSketch({ strokes: flowSample('car'), re: 50 }) }))!.strokes).toEqual(flowSample('car'));
	});

	test('前に開いたページが残っていても、リンクから直した絵が出る。直していないリンクの絵では替えない', async () => {
		const s = encodeSketch({ strokes: flowSample('fish'), re: 200 })!;
		const Host = defineComponent({
			props: { at: { type: String, required: true } },
			setup: p => () => h(KeepAlive, () => p.at === '' ? h('p') : h(XSketch, { key: p.at, ...(p.at === 'mine' ? {} : { s }) })),
		});
		const r = render(Host, { props: { at: 'mine' }, global });
		const lines = () => r.container.querySelectorAll('svg[role="application"] g path').length;
		const go = async (at: string) => {
			await r.rerender({ at });
			await flush();
		};
		await fireEvent.click(button(r.container, T.tabFlow));
		await draw(r.container, [[40, 40], [100, 120]]);
		expect(lines()).toBe(1);
		await go('link');
		await go('mine');
		expect(lines()).toBe(1);
		await go('link');
		await draw(r.container, [[40, 90], [100, 120]]);
		await go('');
		await go('mine');
		expect(lines()).toBe(flowSample('fish').length + 1);
		await fireEvent.click(button(r.container, T.undo));
		expect(lines()).toBe(1);
	});

	test('読めないリンクの知らせは、自分で描くと消える', async () => {
		const r = await opened('broken');
		expect(r.container.textContent).toContain(T.badLink);
		await draw(r.container, [[40, 40], [100, 120]]);
		expect(r.container.textContent).not.toContain(T.badLink);
	});

	test('画像付きの共有: 作れなければ知らせて、投稿しない。作れれば付ける。条件を替えたら付けられない', async () => {
		mocks.me = { id: 'me' };
		// 流れの図は、にせの canvas には描けないので、コマを進めない
		vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
		const r = await opened();
		const image = () => r.container.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
		expect(image().disabled).toBe(true);
		await fireEvent.click(button(r.container, i18n.ts._mech._sph.run));
		await flush();
		frame(0, 100);
		mocks.cfd[0].settle('end');
		await flush();
		expect(image().disabled).toBe(false);
		await fireEvent.click(image());
		// この試験の canvas は絵を描けない
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
		await fireEvent.click(button(r.container, i18n.ts.shareWithNote));
		await flush();
		expect(mocks.alert.mock.calls[0][0].text).toBe(T.imageFailed);
		expect(mocks.post).not.toHaveBeenCalled();
		mocks.png = { blob: new Blob(['x']) };
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: () => {}, drawImage: () => {} } as never);
		mocks.uploadFile.mockReturnValue({ filePromise: Promise.resolve({ id: 'f' }) });
		await fireEvent.click(button(r.container, i18n.ts.shareWithNote));
		await vi.waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(1));
		expect(mocks.post.mock.calls[0][0].initialFiles).toEqual([{ id: 'f' }]);
		mocks.png = new Error('offline');
		await fireEvent.click(button(r.container, i18n.ts.shareWithNote));
		await vi.waitFor(() => expect(mocks.alert).toHaveBeenCalledTimes(2));
		expect(mocks.post).toHaveBeenCalledTimes(1);
		(await openSelect(r.container, T.re, '50'))();
		await flush();
		expect(image().disabled).toBe(true);
	});

	test('ノートの共有は、画像を選ばなければ何もアップロードしない', async () => {
		mocks.me = { id: 'me' };
		const r = await opened();
		await fireEvent.click(button(r.container, i18n.ts.shareWithNote));
		await flush();
		expect(mocks.uploadFile).not.toHaveBeenCalled();
		expect(mocks.post.mock.calls[0][0].initialText).toContain('/mech-sketch?s=1');
	});

	test('線の数の上限を超えたら、足さずに知らせる', async () => {
		const r = await opened(encodeSketch({ strokes: Array.from({ length: 20 }, (_, i) => ({ width: 4 as const, points: [[10 * i, 10], [10 * i, 60]] as [number, number][] })), re: 50 })!);
		await draw(r.container, [[40, 100], [100, 120]]);
		expect(status(r.container)).toBe(T.tooManyLines);
	});

	test('タブを替えると計算を止め、戻ると絵が残っている', async () => {
		const r = await opened();
		await fireEvent.click(button(r.container, i18n.ts._mech._sph.run));
		await fireEvent.click(button(r.container, T.tabStrength));
		await flush();
		expect(mocks.cfd[0].cancelled).toBeGreaterThan(0);
		await fireEvent.click(button(r.container, T.tabFlow));
		await flush();
		expect(button(r.container, i18n.ts._mech._sph.run).disabled).toBe(false);
	});
});
