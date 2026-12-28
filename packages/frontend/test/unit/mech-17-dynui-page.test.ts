/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場のページ（/mech-dynamics。Mech-Misskey で追加）と、添付の帯（*.mechdyn.json）の試験

import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import type * as Misskey from 'misskey-js';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import MkMechDynamicsPanel from '@/components/MkMechDynamicsPanel.vue';
import MkMediaDynamics from '@/components/MkMediaDynamics.vue';
import XDynamics from '@/pages/mech-dynamics.vue';
import { addBody, addPin, addSpring, moveBody } from '@/utility/dyn-edit.js';
import { DYN_FILE_BYTES, DYN_HANDOFF_KEY, emptyDyn, parseDyn, serializeDyn } from '@/utility/dyn-file.js';
import type { DynDoc } from '@/utility/dyn-model.js';
import { DYN_SAMPLES } from '@/utility/dyn-samples.js';
import { dynProblems } from '@/utility/dyn-solver.js';
import { dynFileName } from '@/utility/dyn-text.js';
import 'intersection-observer';

const { uploadFile, confirm, post, push, toast, alert } = vi.hoisted(() => ({ uploadFile: vi.fn(), confirm: vi.fn(), post: vi.fn(), push: vi.fn(), toast: vi.fn(), alert: vi.fn() }));
vi.mock('@/utility/drive.js', async importOriginal => ({ ...await importOriginal<object>(), uploadFile }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm, post, toast, alert }));
vi.mock('@/router.js', async importOriginal => ({ ...await importOriginal<object>(), useRouter: () => ({ push, useListener: () => {} }) }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), $i: { id: 'me', policies: {} } }));
// ログインしていると、部品の読み込みで設定を取りに行く
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: async (endpoint: string) => endpoint === 'i/registry/keys' ? [] : {} }));

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

const KEY = 'miux:mechDynamics';
const global = { directives, components };

/** 落ちる円 1 つ */
function falling(title = 'ball'): DynDoc {
	const r = addBody({ ...emptyDyn(), title }, { kind: 'circle', r: 0.5 }, 0, 2, { m: 1, fixed: false });
	if (!r.ok) throw new Error(r.reason);
	return r.doc;
}

const act = (root: Element, name: string) => root.querySelector(`[data-act="${name}"]`) as HTMLButtonElement;
const toolButton = (root: Element, name: string) => root.querySelector(`[data-tool="${name}"]`) as HTMLButtonElement;
const seconds = (root: Element) => Number(/t = ([\d.]+) s/.exec(root.textContent ?? '')![1]);
const saved = (): DynDoc => {
	const r = parseDyn(window.localStorage.getItem(KEY) ?? '');
	if (!r.ok) throw new Error(r.reason);
	return r.doc;
};
const setHidden = (v: boolean) => {
	Object.defineProperty(window.document, 'hidden', { configurable: true, get: () => v });
	window.document.dispatchEvent(new Event('visibilitychange'));
};
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));

function open(doc: DynDoc | null = null, props: { open?: string } = {}) {
	if (doc != null) window.localStorage.setItem(KEY, serializeDyn(doc));
	const r = render(XDynamics, { props, global });
	return { ...r, canvas: r.container.querySelector('canvas')! };
}

beforeEach(() => {
	window.localStorage.clear();
	window.sessionStorage.clear();
	for (const f of [uploadFile, post, push, toast, alert]) f.mockReset();
	confirm.mockReset().mockResolvedValue({ canceled: false });
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	Reflect.deleteProperty(window.document, 'hidden');
});

describe('ページ', () => {
	test('空なら再生できず、サンプルを開くと再生できる形が入る', async () => {
		const { container } = open();
		expect(act(container, 'play').disabled).toBe(true);
		expect(container.querySelectorAll('[data-sample]')).toHaveLength(8);
		await fireEvent.click(container.querySelector('[data-sample="mass"]')!);
		expect(act(container, 'play').disabled).toBe(false);
		expect(saved().bodies.length).toBeGreaterThan(0);
		expect(saved().title).not.toBe('');
		// 元に戻すと空に戻る
		await fireEvent.click(container.querySelector('button:has(.ti-arrow-back-up)')!);
		expect(saved().bodies).toHaveLength(0);
	});

	test('8 個のサンプルは、どれも始められる', () => {
		for (const s of DYN_SAMPLES) expect([s.key, s.make().bodies.length > 0, dynProblems(s.make())]).toEqual([s.key, true, []]);
	});

	test('自分では動かず、押すと進む。止めて、1 コマ送って、最初に戻せる', async () => {
		const { container } = open(falling());
		await wait(80);
		expect(seconds(container)).toBe(0);
		await fireEvent.click(act(container, 'play'));
		await waitFor(() => expect(seconds(container)).toBeGreaterThan(0.1), { timeout: 3000 });
		// 再生中は置けず、値も直せない
		expect(toolButton(container, 'circle').disabled).toBe(true);
		expect(act(container, 'step').disabled).toBe(true);
		await fireEvent.click(act(container, 'pause'));
		const t = seconds(container);
		await wait(80);
		expect(seconds(container)).toBe(t);
		await fireEvent.click(act(container, 'step'));
		expect(seconds(container)).toBeCloseTo(t + 1 / 60, 1);
		await fireEvent.click(act(container, 'reset'));
		expect(seconds(container)).toBe(0);
		expect(toolButton(container, 'circle').disabled).toBe(false);
		// 結果は保存した形に入らない
		expect(saved().bodies[0].y).toBe(2);
	});

	test('画面が隠れたら止まり、戻っても自分では動かない', async () => {
		const { container } = open(falling());
		await fireEvent.click(act(container, 'play'));
		await waitFor(() => expect(seconds(container)).toBeGreaterThan(0));
		setHidden(true);
		await nextTick();
		expect(act(container, 'pause')).toBeNull();
		setHidden(false);
		const t = seconds(container);
		await wait(80);
		expect(seconds(container)).toBe(t);
	});

	test('ほかのページに移ったら止まり、キーも受けない', async () => {
		window.localStorage.setItem(KEY, serializeDyn(falling()));
		const show = ref(true);
		const Host = defineComponent({ setup: () => () => h(KeepAlive, null, { default: () => show.value ? h(XDynamics) : h('p') }) });
		const { container } = render(Host, { global });
		const cancel = vi.spyOn(window, 'cancelAnimationFrame');
		await fireEvent.click(act(container, 'play'));
		await waitFor(() => expect(seconds(container)).toBeGreaterThan(0));
		show.value = false;
		await nextTick();
		expect(cancel).toHaveBeenCalled();
		const before = window.localStorage.getItem(KEY);
		await fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
		expect(window.localStorage.getItem(KEY)).toBe(before);
		show.value = true;
		await nextTick();
		expect(act(container, 'play')).not.toBeNull();
	});

	test('始められない形なら、理由を出して再生を止めておく', () => {
		let d = falling();
		const s = addSpring(d, [0, 2], [0, 5], { k: 1e7, c: 0 });
		if (!s.ok) throw new Error(s.reason);
		d = s.doc;
		expect(dynProblems(d).map(p => p.kind)).toEqual(['stiff']);
		const { container } = open(d);
		expect(act(container, 'play').disabled).toBe(true);
		expect(container.querySelector('[data-problems]')!.textContent).toContain('too stiff');
	});

	test('キーボードだけで、置く・選ぶ・動かす・消す', async () => {
		const { container, canvas } = open();
		await fireEvent.click(toolButton(container, 'circle'));
		// 1 回目の矢印は十字を出すだけ
		await fireEvent.keyDown(canvas, { key: 'ArrowRight' });
		await fireEvent.keyDown(canvas, { key: 'Enter' });
		expect(saved().bodies).toHaveLength(1);
		const at = [saved().bodies[0].x, saved().bodies[0].y];
		await fireEvent.click(toolButton(container, 'select'));
		// 置いたものが選ばれているので、その上で押すと掴む
		await fireEvent.keyDown(canvas, { key: 'Enter' });
		const live = container.querySelector('[aria-live="polite"]')!;
		expect(live.textContent).toBe('Grabbed Circle 1');
		await fireEvent.keyDown(canvas, { key: 'ArrowUp' });
		await fireEvent.keyDown(canvas, { key: 'ArrowUp' });
		// 離すまでは保存しない
		expect(saved().bodies[0].y).toBe(at[1]);
		await fireEvent.keyDown(canvas, { key: ' ' });
		const moved = saved().bodies[0];
		expect([moved.x, moved.y > at[1]]).toEqual([at[0], true]);
		// 掴んで動かしても、Esc で元に戻る
		await fireEvent.keyDown(canvas, { key: 'Enter' });
		await fireEvent.keyDown(canvas, { key: 'ArrowLeft', shiftKey: true });
		await fireEvent.keyDown(canvas, { key: 'Escape' });
		await fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
		expect([saved().bodies[0].x, saved().bodies[0].y]).toEqual(at);
		await fireEvent.keyDown(window, { key: 'z', ctrlKey: true, shiftKey: true });
		expect(saved().bodies[0].y).toBe(moved.y);
		// 十字は最後の所（左に 10 目）にあるので、戻してから消す
		await fireEvent.keyDown(canvas, { key: 'ArrowRight', shiftKey: true });
		await fireEvent.keyDown(canvas, { key: 'Delete' });
		expect(saved().bodies).toHaveLength(0);
		expect(live.textContent).toBe('Deleted Circle 1');
	});

	test('キーボードで、物体と地面をばねでつなぎ、多角形を閉じる', async () => {
		const { container, canvas } = open(falling());
		await fireEvent.click(toolButton(container, 'spring'));
		await fireEvent.keyDown(canvas, { key: 'ArrowRight' });
		await fireEvent.keyDown(canvas, { key: 'Enter' });
		expect(saved().springs).toHaveLength(0);
		for (let i = 0; i < 3; i++) await fireEvent.keyDown(canvas, { key: 'ArrowRight', shiftKey: true });
		await fireEvent.keyDown(canvas, { key: 'Enter' });
		expect(saved().springs).toHaveLength(1);
		expect(saved().springs[0]).toMatchObject({ a: { body: 'b1' }, b: { body: null } });

		await fireEvent.click(toolButton(container, 'poly'));
		const go = async (key: string) => {
			await fireEvent.keyDown(canvas, { key, shiftKey: true });
			await fireEvent.keyDown(canvas, { key: 'Enter' });
		};
		await go('ArrowRight');
		await go('ArrowRight');
		await go('ArrowUp');
		expect(act(container, 'close-polygon').disabled).toBe(false);
		await fireEvent.click(act(container, 'close-polygon'));
		expect(saved().bodies.at(-1)!.shape).toMatchObject({ kind: 'poly' });
	});

	test('ドラッグで物体を動かし、元に戻せるのは 50 回まで', async () => {
		const { container, canvas } = open(falling());
		for (let i = 0; i < 55; i++) await fireEvent.click(container.querySelector(`[data-gravity="${i % 2 === 0 ? 'moon' : 'earth'}"]`)!);
		const undo = container.querySelector('button:has(.ti-arrow-back-up)') as HTMLButtonElement;
		let n = 0;
		while (!undo.disabled) {
			await fireEvent.click(undo);
			n++;
		}
		expect(n).toBe(50);
		// 図は 600 × 400 とみなす（試験では大きさが 0 なので、始めの値のまま）。円は真ん中にある
		vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, x: 0, y: 0, toJSON: () => ({}) });
		canvas.setPointerCapture = () => {};
		await fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 300, clientY: 200, button: 0 });
		await fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 300, clientY: 100 });
		await fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 300, clientY: 100 });
		expect(saved().bodies[0].x).toBe(0);
		expect(saved().bodies[0].y).toBeGreaterThan(2);
		await fireEvent.click(undo);
		expect(saved().bodies[0].y).toBe(2);
	});

	test('引っ張ると、その大きさの円を置く。指が離れる前に取り消されたら置かない', async () => {
		const { container, canvas } = open();
		vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, x: 0, y: 0, toJSON: () => ({}) });
		canvas.setPointerCapture = () => {};
		await fireEvent.click(toolButton(container, 'circle'));
		const drag = async (end: 'pointerUp' | 'pointerCancel') => {
			await fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 300, clientY: 200, button: 0 });
			await fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 420, clientY: 200 });
			await fireEvent[end](canvas, { pointerId: 1, clientX: 420, clientY: 200 });
		};
		await drag('pointerCancel');
		expect(window.localStorage.getItem(KEY)).toBeNull();
		await drag('pointerUp');
		// 始めの倍率は、縦 400 px に 6 m。120 px は 1.8 m
		expect(saved().bodies[0].shape).toMatchObject({ kind: 'circle', r: 1.8 });
	});

	test('値の欄: 続けて打った分は、元に戻す 1 回にまとまる', async () => {
		const { container, canvas } = open(falling());
		await fireEvent.keyDown(canvas, { key: 'ArrowRight' });
		await fireEvent.keyDown(canvas, { key: 'Enter' });
		const mass = [...container.querySelectorAll('input[type="number"]')].find(i => (i as HTMLInputElement).max === '100000') as HTMLInputElement;
		for (const v of ['2', '25', '250']) await fireEvent.update(mass, v);
		expect(saved().bodies[0].m).toBe(250);
		await fireEvent.click(container.querySelector('button:has(.ti-arrow-back-up)')!);
		expect(saved().bodies[0].m).toBe(1);
	});

	test('読めない保存は、別の鍵に移して残す', () => {
		window.localStorage.setItem(KEY, '{"broken');
		const { container } = open();
		expect(act(container, 'play').disabled).toBe(true);
		expect(window.localStorage.getItem('miux:mechDynamicsUnreadable')).toBe('{"broken');
	});

	test('渡されたものは 1 回だけ受け取り、置いたものがあれば聞く', async () => {
		const theirs = serializeDyn(falling('theirs'));
		const mine = falling('mine');
		confirm.mockResolvedValue({ canceled: true });
		window.sessionStorage.setItem(DYN_HANDOFF_KEY, theirs);
		open(mine, { open: 'handoff' });
		await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
		await nextTick();
		expect(saved().title).toBe('mine');
		expect(window.sessionStorage.getItem(DYN_HANDOFF_KEY)).toBeNull();
		cleanup();
		window.localStorage.clear();
		window.sessionStorage.setItem(DYN_HANDOFF_KEY, theirs);
		open(null, { open: 'handoff' });
		await waitFor(() => expect(saved().title).toBe('theirs'));
		expect(confirm).toHaveBeenCalledTimes(1);
	});

	test('共有: 2 回押しても 1 回だけ上げ、投稿の画面を 1 回開く。失敗したら開かない', async () => {
		const file = { id: 'f1' };
		let finish = (_: unknown) => {};
		uploadFile.mockReturnValue({ filePromise: new Promise(resolve => {
			finish = resolve;
		}) });
		const { container } = open(falling('a/b'));
		await fireEvent.click(act(container, 'share'));
		await fireEvent.click(act(container, 'share'));
		expect(uploadFile).toHaveBeenCalledTimes(1);
		const [blob, opts] = uploadFile.mock.calls[0] as [Blob, { name: string }];
		expect(opts.name).toBe('a b.mechdyn.json');
		expect(parseDyn(await blob.text())).toEqual({ ok: true, doc: saved() });
		finish(file);
		await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
		expect(post.mock.calls[0][0]).toMatchObject({ initialFiles: [file], instant: true });
		expect(post.mock.calls[0][0].initialText).toContain('#MechDynamics');
		uploadFile.mockReturnValue({ filePromise: Promise.reject(new Error('aborted')) });
		await waitFor(() => expect(act(container, 'share').disabled).toBe(false));
		await fireEvent.click(act(container, 'share'));
		await waitFor(() => expect(act(container, 'share').disabled).toBe(false));
		expect([uploadFile.mock.calls.length, post.mock.calls.length]).toEqual([2, 1]);
	});

	test('ファイルの名前', () => {
		expect(dynFileName('')).toBe('dynamics.mechdyn.json');
		expect(dynFileName('../ばね: 1')).toBe('ばね 1.mechdyn.json');
		expect(dynFileName('あ'.repeat(100))).toBe(`${'あ'.repeat(40)}.mechdyn.json`);
	});
});

describe('値の欄', () => {
	function panel(doc: DynDoc, selected: { kind: 'body' | 'spring' | 'pin'; id: string }) {
		return render(MkMechDynamicsPanel, { props: { doc, selected }, global });
	}

	test('表示を丸めた値では、形を変えない。範囲の外は理由を出して変えない', async () => {
		const doc = moveBody(falling(), 'b1', 1 / 3, 0);
		const r = panel(doc, { kind: 'body', id: 'b1' });
		await r.rerender({ doc: moveBody(doc, 'b1', 1 / 7, 0) });
		await nextTick();
		expect(r.emitted().edit).toBeUndefined();
		const mu = [...r.container.querySelectorAll('input[type="number"]')].find(i => (i as HTMLInputElement).max === '2') as HTMLInputElement;
		await fireEvent.update(mu, '3');
		expect(r.emitted().edit).toBeUndefined();
		expect(r.container.querySelector('[role="alert"]')!.textContent).toContain('between 0 and 2');
		await fireEvent.update(mu, '');
		expect(r.emitted().edit).toBeUndefined();
		await fireEvent.update(mu, '1.5');
		expect((r.emitted().edit as [DynDoc][])[0][0].bodies[0].mu).toBe(1.5);
		expect(r.container.querySelector('[role="alert"]')).toBeNull();
	});

	test('ピンは、モーターを入れると回転数とトルクの欄が出る', async () => {
		const p = addPin(falling(), [0, 2]);
		if (!p.ok) throw new Error(p.reason);
		const r = panel(p.doc, { kind: 'pin', id: 'p1' });
		expect(r.container.querySelectorAll('input[type="number"]')).toHaveLength(0);
		await fireEvent.click(r.container.querySelector('input[type="checkbox"]')!);
		const next = (r.emitted().edit as [DynDoc][])[0][0];
		await r.rerender({ doc: next });
		expect([...r.container.querySelectorAll('input[type="number"]')].map(i => (i as HTMLInputElement).value)).toEqual(['60', '100']);
	});
});

describe('添付の帯', () => {
	const media = (o: Partial<Misskey.entities.DriveFile> = {}) => ({ id: 'f', type: 'application/json', name: 'a.mechdyn.json', url: 'https://example.invalid/a', size: 100, isSensitive: false, properties: {}, comment: null, ...o }) as Misskey.entities.DriveFile;
	const button = (root: Element, icon: string) => root.querySelector(`button:has(.${icon})`) as HTMLButtonElement;

	test('押すまで読まず、開くとその場で再生・停止・最初に戻すができる', async () => {
		const fetch = vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(serializeDyn(falling())));
		const { container } = render(MkMediaDynamics, { props: { media: media() }, global });
		await wait(30);
		expect(fetch).not.toHaveBeenCalled();
		await fireEvent.click(button(container, 'ti-eye'));
		await waitFor(() => expect(container.querySelector('canvas')).not.toBeNull(), { timeout: 5000 });
		expect(fetch).toHaveBeenCalledTimes(1);
		await wait(50);
		expect(seconds(container)).toBe(0);
		await fireEvent.click(button(container, 'ti-player-play'));
		await waitFor(() => expect(seconds(container)).toBeGreaterThan(0));
		await fireEvent.click(button(container, 'ti-player-pause'));
		await fireEvent.click(button(container, 'ti-player-skip-back'));
		expect(seconds(container)).toBe(0);
		// 閉じると、図ごと片付く
		await fireEvent.click(button(container, 'ti-player-play'));
		const cancel = vi.spyOn(window, 'cancelAnimationFrame');
		await fireEvent.click(button(container, 'ti-x'));
		expect(cancel).toHaveBeenCalled();
		expect(container.querySelector('canvas')).toBeNull();
	});

	test('「砂場で開く」は、読んだ形を渡してページを開く', async () => {
		vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(serializeDyn(falling('x'))));
		const { container } = render(MkMediaDynamics, { props: { media: media() }, global });
		await fireEvent.click(button(container, 'ti-eye'));
		await waitFor(() => expect(button(container, 'ti-tools')).not.toBeNull());
		await fireEvent.click(button(container, 'ti-tools'));
		expect(push).toHaveBeenCalledWith('/mech-dynamics', { query: { open: 'handoff' } });
		expect(window.sessionStorage.getItem(DYN_HANDOFF_KEY)).toBe(serializeDyn(falling('x')));
	});

	test('大きすぎるものは開くボタンを出さず、壊れたもの・新しい版は理由を出す', async () => {
		const big = render(MkMediaDynamics, { props: { media: media({ size: DYN_FILE_BYTES + 1 }) }, global });
		expect(button(big.container, 'ti-eye')).toBeNull();
		expect(big.container.querySelector('a[download]')).not.toBeNull();
		const texts: string[] = [];
		for (const body of ['{"broken', JSON.stringify({ ...falling(), version: 2 })]) {
			cleanup();
			vi.spyOn(window, 'fetch').mockImplementation(async () => new Response(body));
			const { container } = render(MkMediaDynamics, { props: { media: media() }, global });
			await fireEvent.click(button(container, 'ti-eye'));
			await waitFor(() => expect(container.querySelector('.ti-alert-triangle')).not.toBeNull());
			expect(container.querySelector('canvas')).toBeNull();
			texts.push(container.querySelector('.ti-alert-triangle')!.parentElement!.textContent!);
		}
		expect(texts[0]).toContain('Could not read');
		expect(texts[1]).toContain('newer');
	});

	test('読んでいる途中で消えたら、読むのをやめて何も出さない', async () => {
		let signal: AbortSignal | null | undefined;
		const warn = vi.spyOn(console, 'warn');
		vi.spyOn(window, 'fetch').mockImplementation((_, init) => {
			signal = init?.signal;
			return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
		});
		const { container, unmount } = render(MkMediaDynamics, { props: { media: media() }, global });
		await fireEvent.click(button(container, 'ti-eye'));
		await waitFor(() => expect(signal).toBeTruthy());
		unmount();
		expect(signal!.aborted).toBe(true);
		await wait(20);
		expect(warn.mock.calls.filter(c => String(c[0]).includes('MkMediaDynamics'))).toEqual([]);
	});

	test('閲覧注意の覆いはボタンで、外すまで名前もダウンロードも出さない', async () => {
		const outer = vi.fn();
		const { container } = render(MkMediaDynamics, { props: { media: media({ isSensitive: true }) }, global });
		container.addEventListener('keydown', outer);
		const cover = container.querySelector('button')!;
		expect(cover.type).toBe('button');
		expect(container.querySelector('a[download]')).toBeNull();
		await fireEvent.keyDown(cover, { key: 'Enter' });
		expect(outer).not.toHaveBeenCalled();
		await fireEvent.click(cover);
		await waitFor(() => expect(container.querySelector('a[download]')).not.toBeNull());
	});
});
