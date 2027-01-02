/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 描いて試すページ（/mech-sketch）を実際に描き、板に描いて、解く・流す・共有する。Web Worker は無いので差し替える

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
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
import 'intersection-observer';

const mocks = vi.hoisted(() => ({
	me: null as { id: string } | null,
	uploadFile: vi.fn(), post: vi.fn(), alert: vi.fn(), push: vi.fn(), copy: vi.fn(),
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
vi.mock('@/utility/copy-to-clipboard.js', () => ({ copyToClipboard: mocks.copy }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), post: mocks.post, alert: mocks.alert }));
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
	for (const f of [mocks.uploadFile, mocks.post, mocks.alert, mocks.push, mocks.copy]) f.mockReset();
	window.sessionStorage.clear();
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

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	expect(warnings).toEqual([]);
});

function button(root: Element, label: string): HTMLButtonElement {
	const b = [...root.querySelectorAll('button')].find(x => x.textContent?.trim() === label);
	if (b == null) throw new Error(`button not found: ${label}`);
	return b;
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
		expect(r.container.textContent).toContain(T.redIsWeak);
		expect(r.container.querySelector('canvas')).not.toBeNull();
		// 応力の値は出さない
		expect(r.container.textContent).not.toMatch(/MPa/);
		await fireEvent.click(button(r.container, T.backToBoard));
		expect(board(r.container)).not.toBeNull();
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
		await fireEvent(el, new PointerEvent('pointercancel', { bubbles: true, pointerId: 1 }));
		expect(status(r.container)).toBe(T.problems.noHold);
	});

	test('キーボードだけで輪郭を描ける', async () => {
		const r = render(XSketch, { global });
		const el = board(r.container);
		const key = async (k: string, n = 1) => {
			for (let i = 0; i < n; i++) await fireEvent.keyDown(el, { key: k });
		};
		await key(' ');
		await key('ArrowRight', 10);
		await key('ArrowDown', 10);
		await key('ArrowLeft', 10);
		await key(' ');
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
		mocks.cfd[0].settle('end');
		await flush();
		expect(status(r.container)).toBe(i18n.ts._mech._sph.ended);
		await fireEvent.click(button(r.container, T.backToBoard));
		expect(board(r.container)).not.toBeNull();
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
