/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場と自分の翼の画面（Mech-Misskey で追加）: 並んで残るページの保存と受け渡し、書けない端末、テーマ、ポインター、隠れた画面

import { KeepAlive, defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import locales from 'i18n';
import { directives } from '@/directives/index.js';
import { components } from '@/components/index.js';
import MkMechDynamicsView from '@/components/MkMechDynamicsView.vue';
import XDynamics from '@/pages/mech-dynamics.vue';
import XGlider from '@/pages/mech-glider.vue';
import { i18n } from '@/i18n.js';
import { miLocalStorage } from '@/local-storage.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import { themeManager } from '@/theme.js';
import { addBody } from '@/utility/dyn-edit.js';
import { DYN_HANDOFF_KEY, emptyDyn, parseDyn, serializeDyn } from '@/utility/dyn-file.js';
import type { DynDoc } from '@/utility/dyn-model.js';
import { DynSim } from '@/utility/dyn-solver.js';
import { DEFAULT_WING } from '@/utility/wing-flight.js';
import type { WingDesign, WingMode } from '@/utility/wing-flight.js';
import { decodeWing, encodeWing } from '@/utility/wing-link.js';
import 'intersection-observer';

const { uploadFile, confirm, toast, alert, post, popupMenu, draws, exportable } = vi.hoisted(() => ({ uploadFile: vi.fn(), confirm: vi.fn(), toast: vi.fn(), alert: vi.fn(), post: vi.fn(), popupMenu: vi.fn(), draws: vi.fn(), exportable: { on: true } }));
vi.mock('@/utility/drive.js', async importOriginal => ({ ...await importOriginal<object>(), uploadFile }));
vi.mock('@/os.js', async importOriginal => ({ ...await importOriginal<object>(), confirm, toast, alert, post, popupMenu }));
vi.mock('@/i.js', async importOriginal => ({ ...await importOriginal<object>(), $i: { id: 'me', policies: {} } }));
vi.mock('@/utility/misskey-api.js', async importOriginal => ({ ...await importOriginal<object>(), misskeyApi: async (endpoint: string) => endpoint === 'i/registry/keys' ? [] : {} }));
vi.mock('@/utility/dyn-draw.js', async importOriginal => ({ ...await importOriginal<object>(), prepareCanvas: draws }));
vi.mock('@/utility/dyn-file.js', async importOriginal => {
	const real = await importOriginal<typeof import('@/utility/dyn-file.js')>();
	return { ...real, exportDyn: (doc: DynDoc) => exportable.on ? real.exportDyn(doc) : null };
});

class FakeResizeObserver {
	observe() { /* 試験では大きさは変わらない */ }
	disconnect() { /* 同上 */ }
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= FakeResizeObserver;

const global = { directives, components };
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));
const icon = (root: Element, name: string) => [...root.querySelectorAll(`button:has(.${name})`)] as HTMLButtonElement[];
const act = (root: Element, name: string) => root.querySelector(`[data-act="${name}"]`) as HTMLButtonElement;

function setHidden(v: boolean) {
	Object.defineProperty(window.document, 'hidden', { configurable: true, get: () => v });
	window.document.dispatchEvent(new Event('visibilitychange'));
}

/** 別のタブが書いたとき */
function writeElsewhere(key: string, value: string) {
	window.localStorage.setItem(key, value);
	window.dispatchEvent(Object.assign(new Event('storage'), { key }));
}

/** 端末の容量がいっぱい */
function fillStorage(isFull: (key: string) => boolean = () => true) {
	const real = miLocalStorage.setItem;
	return vi.spyOn(miLocalStorage, 'setItem').mockImplementation((key, value) => {
		if (isFull(key)) throw new DOMException('full', 'QuotaExceededError');
		real(key, value);
	});
}

beforeEach(() => {
	window.localStorage.clear();
	window.sessionStorage.clear();
	for (const f of [uploadFile, toast, alert, post, popupMenu, draws]) f.mockReset();
	confirm.mockReset().mockResolvedValue({ canceled: false });
	exportable.on = true;
	window.history.replaceState({}, '', '/');
	Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	Reflect.deleteProperty(window.document, 'hidden');
});

describe('力学の砂場', () => {
	const KEY = 'miux:mechDynamics';

	function ball(title: string, x = 0): DynDoc {
		const r = addBody({ ...emptyDyn(), title }, { kind: 'circle', r: 0.5 }, x, 2, { m: 1, fixed: false });
		if (!r.ok) throw new Error(r.reason);
		return r.doc;
	}

	const saved = (): DynDoc => {
		const r = parseDyn(window.localStorage.getItem(KEY) ?? '');
		if (!r.ok) throw new Error(r.reason);
		return r.doc;
	};

	/** 本物と同じく、アドレスごとにページが残る */
	function pages(first: string) {
		const at = ref(first);
		const Host = defineComponent({ setup: () => () => h(KeepAlive, null, { default: () => at.value === 'note' ? h('p', { key: 'note' }) : h(XDynamics, { key: at.value, open: at.value.includes('handoff') ? 'handoff' : undefined }) }) });
		return { at, ...render(Host, { global }) };
	}

	function open(doc: DynDoc) {
		window.localStorage.setItem(KEY, serializeDyn(doc));
		const r = render(XDynamics, { global });
		const canvas = r.container.querySelector('canvas')!;
		vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, right: 600, bottom: 400, width: 600, height: 400, x: 0, y: 0, toJSON: () => ({}) });
		canvas.setPointerCapture = () => {};
		return { ...r, canvas };
	}

	test('「砂場で開く」の 2 回目も受け取る', async () => {
		window.sessionStorage.setItem(DYN_HANDOFF_KEY, serializeDyn(ball('first')));
		const { at } = pages('/mech-dynamics?open=handoff');
		await waitFor(() => expect(saved().title).toBe('first'));
		at.value = 'note';
		await nextTick();
		window.sessionStorage.setItem(DYN_HANDOFF_KEY, serializeDyn(ball('second')));
		at.value = '/mech-dynamics?open=handoff';
		await waitFor(() => expect(saved().title).toBe('second'));
		expect(confirm).toHaveBeenCalledTimes(1);
		expect(window.sessionStorage.getItem(DYN_HANDOFF_KEY)).toBeNull();
	});

	test('残っていた古い画面に戻ると、新しい保存に入れ替わり、元に戻すと前の形に戻る', async () => {
		window.localStorage.setItem(KEY, serializeDyn(ball('old')));
		const { at, container } = pages('/mech-dynamics');
		window.sessionStorage.setItem(DYN_HANDOFF_KEY, serializeDyn(ball('new work')));
		at.value = '/mech-dynamics?open=handoff';
		await waitFor(() => expect(saved().title).toBe('new work'));
		at.value = '/mech-dynamics';
		await nextTick();
		await fireEvent.click(container.querySelector('[data-gravity="moon"]')!);
		expect([saved().title, saved().g[1]]).toEqual(['new work', -1.62]);
		await fireEvent.click(icon(container, 'ti-arrow-back-up')[0]);
		expect([saved().title, saved().g[1]]).toEqual(['new work', -9.8]);
		await fireEvent.click(icon(container, 'ti-arrow-back-up')[0]);
		expect(saved().title).toBe('old');
		await fireEvent.click(icon(container, 'ti-arrow-forward-up')[0]);
		expect(saved().title).toBe('new work');
	});

	test('別のタブの保存に合わせる。続けて来た分は元に戻す 1 回で、途中の再生は始めに戻る', async () => {
		const { container } = open(ball('mine'));
		await fireEvent.click(act(container, 'play'));
		await waitFor(() => expect(act(container, 'reset').disabled).toBe(false));
		for (const n of [1, 2, 3]) writeElsewhere(KEY, serializeDyn(ball(`theirs ${n}`)));
		await nextTick();
		expect([act(container, 'pause'), act(container, 'reset').disabled]).toEqual([null, true]);
		expect(container.querySelector('[data-time]')!.textContent).toBe('t = 0.00 s');
		await wait(50);
		expect(container.querySelector('[data-time]')!.textContent).toBe('t = 0.00 s');
		// 読めない保存と、ほかの鍵では変わらない
		writeElsewhere(KEY, '{"broken');
		writeElsewhere('miux:other', serializeDyn(ball('other')));
		await fireEvent.click(container.querySelector('[data-gravity="moon"]')!);
		expect([saved().title, saved().g[1]]).toEqual(['theirs 3', -1.62]);
		// 読めなかった保存は、上書きする前に移してある
		expect(window.localStorage.getItem('miux:mechDynamicsUnreadable')).toBe('{"broken');
		await fireEvent.click(icon(container, 'ti-arrow-back-up')[0]);
		await fireEvent.click(icon(container, 'ti-arrow-back-up')[0]);
		expect(saved().title).toBe('mine');
		expect(icon(container, 'ti-arrow-back-up')[0].disabled).toBe(true);
	});

	test('本体とウィンドウで同じ砂場を開いても、互いの作業を消さない', async () => {
		window.localStorage.setItem(KEY, serializeDyn(ball('main')));
		const a = render(XDynamics, { global });
		window.sessionStorage.setItem(DYN_HANDOFF_KEY, serializeDyn(ball('window work')));
		const b = render(XDynamics, { props: { open: 'handoff' }, global });
		await waitFor(() => expect(saved().title).toBe('window work'));
		await fireEvent.click(a.container.querySelector('[data-gravity="moon"]')!);
		expect([saved().title, saved().g[1]]).toEqual(['window work', -1.62]);
		// 相手にも届いていて、相手の「元に戻す」でも戻せる
		await fireEvent.click(icon(b.container, 'ti-arrow-back-up')[0]);
		expect([saved().title, saved().g[1]]).toEqual(['window work', -9.8]);
		await fireEvent.click(icon(b.container, 'ti-arrow-back-up')[0]);
		expect(saved().title).toBe('main');
	});

	const key = (init: KeyboardEventInit, on: EventTarget = window) => on.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
	const g = () => saved().g[1];

	test('2 つの画面で開いても、Ctrl+Z と Ctrl+Y は最後に触った画面だけが受ける', async () => {
		window.localStorage.setItem(KEY, serializeDyn(ball('x')));
		const a = render(XDynamics, { global });
		const b = render(XDynamics, { global });
		await fireEvent.click(b.container.querySelector('[data-gravity="moon"]')!);
		await fireEvent.click(b.container.querySelector('[data-gravity="none"]')!);
		const seen = [g()];
		for (const init of [{ key: 'z' }, { key: 'z' }, { key: 'z' }, { key: 'y' }, { key: 'Z', shiftKey: true }]) {
			key({ ctrlKey: true, ...init });
			await nextTick();
			seen.push(g());
		}
		expect(seen).toEqual([0, -1.62, -9.8, -9.8, -1.62, 0]);
		// 触った画面に移る。相手から届いた分は、元に戻す 1 回
		await fireEvent.pointerDown(a.container.querySelector('canvas')!, { button: 2 });
		key({ key: 'z', ctrlKey: true });
		await nextTick();
		expect(g()).toBe(-9.8);
	});

	test('Delete と Esc は、最後に触った画面で選んだ物だけに効く', async () => {
		const two = [-3, 3].reduce<DynDoc>((d, x) => {
			const r = addBody(d, { kind: 'circle', r: 0.5 }, x, 2, { m: 1, fixed: false });
			if (!r.ok) throw new Error(r.reason);
			return r.doc;
		}, emptyDyn());
		window.localStorage.setItem(KEY, serializeDyn(two));
		/** 図の十字を端まで動かしながら、当たったものを選ぶ */
		const select = async (root: Element, dir: string) => {
			const stage = root.querySelector('canvas')!.closest('[tabindex]') as HTMLElement;
			stage.focus();
			for (let i = 0; i < 200 && icon(root, 'ti-trash').length === 0; i++) {
				await fireEvent.keyDown(stage, { key: dir });
				await fireEvent.keyDown(stage, { key: 'Enter' });
			}
			stage.blur();
			expect(icon(root, 'ti-trash')).toHaveLength(1);
		};
		const a = render(XDynamics, { global });
		const b = render(XDynamics, { global });
		await select(a.container, 'ArrowLeft');
		await select(b.container, 'ArrowRight');
		// フォーカスが入ると、その画面に移る
		await fireEvent.focusIn(a.container.querySelector('[data-gravity="moon"]')!);
		key({ key: 'Escape' });
		await nextTick();
		expect([a, b].map(r => icon(r.container, 'ti-trash').length)).toEqual([0, 1]);
		key({ key: 'Delete' });
		await nextTick();
		expect(saved().bodies).toHaveLength(2);
		await fireEvent.pointerDown(b.container.querySelector('[data-gravity="moon"]')!);
		key({ key: 'Delete' });
		await nextTick();
		expect(saved().bodies.map(x => x.x)).toEqual([-3]);
	});

	test('最後に触った画面を閉じるか、裏に回ったら、残った画面がキーを受ける', async () => {
		window.localStorage.setItem(KEY, serializeDyn(ball('x')));
		const a = render(XDynamics, { global });
		const b = render(XDynamics, { global });
		await fireEvent.click(b.container.querySelector('[data-gravity="moon"]')!);
		b.unmount();
		key({ key: 'z', ctrlKey: true });
		await nextTick();
		expect(g()).toBe(-9.8);
		key({ key: 'y', ctrlKey: true });
		await nextTick();
		expect(g()).toBe(-1.62);
		const { at } = pages('own');
		at.value = 'note';
		await nextTick();
		key({ key: 'z', ctrlKey: true });
		await nextTick();
		expect(g()).toBe(-9.8);
		// 裏から戻ったら、戻った画面が受ける（届いた分を 1 回で戻す）
		at.value = 'own';
		await nextTick();
		key({ key: 'z', ctrlKey: true });
		await nextTick();
		expect(g()).toBe(-1.62);
		a.unmount();
	});

	test('知らせが届く前に上書きした別のタブの保存は、「元に戻す」で戻せる', async () => {
		const { container } = open(ball('mine'));
		window.localStorage.setItem(KEY, serializeDyn(ball('theirs')));
		await fireEvent.click(container.querySelector('[data-gravity="moon"]')!);
		expect(saved().title).toBe('mine');
		await fireEvent.click(icon(container, 'ti-arrow-back-up')[0]);
		expect(saved().title).toBe('theirs');
		await fireEvent.click(icon(container, 'ti-arrow-back-up')[0]);
		expect([saved().title, saved().g[1]]).toEqual(['mine', -9.8]);
	});

	test('読めない保存を移せない端末でも開き、知らせは開いたときと最初の編集の 2 回。移せるまで上書きしない', async () => {
		window.localStorage.setItem(KEY, '{"broken');
		const full = fillStorage(key => key === 'miux:mechDynamicsUnreadable');
		const { container } = render(XDynamics, { global });
		await fireEvent.click(container.querySelector('[data-gravity="moon"]')!);
		await fireEvent.click(container.querySelector('[data-gravity="none"]')!);
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._storage.notSaved], [i18n.ts._mech._storage.notSaved]]);
		expect(window.localStorage.getItem(KEY)).toBe('{"broken');
		full.mockRestore();
		await fireEvent.click(container.querySelector('[data-gravity="moon"]')!);
		expect(window.localStorage.getItem('miux:mechDynamicsUnreadable')).toBe('{"broken');
		expect(saved().g[1]).toBe(-1.62);
	});

	test('右と中のボタンではつかまない。指とペンは 8 px、マウスは 3 px から動く', async () => {
		const { canvas } = open(ball('t'));
		const drag = async (button: number, pointerType: string, dy: number) => {
			await fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 300, clientY: 200, button, pointerType });
			await fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 300, clientY: 200 - dy, pointerType });
			await fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 300, clientY: 200 - dy, button, pointerType });
			return saved().bodies[0].y;
		};
		expect(await drag(2, 'mouse', 100)).toBe(2);
		expect(await drag(1, 'mouse', 100)).toBe(2);
		expect(await drag(0, 'touch', 7)).toBe(2);
		expect(await drag(0, 'pen', 7)).toBe(2);
		const touched = await drag(0, 'touch', 9);
		expect(touched).toBeGreaterThan(2);
		expect(await drag(0, 'mouse', 7)).toBeGreaterThan(touched - 1e-9);
	});

	test('読み直せない形は、共有もファイルの保存もしないで知らせる', async () => {
		const { container } = open(ball('t'));
		exportable.on = false;
		const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
		await fireEvent.click(icon(container, 'ti-download')[0]);
		await fireEvent.click(act(container, 'share'));
		expect([url.mock.calls.length, uploadFile.mock.calls.length, alert.mock.calls.length]).toEqual([0, 0, 2]);
		expect(alert.mock.calls[0][0].type).toBe('error');
		// 直せば共有できる
		exportable.on = true;
		uploadFile.mockReturnValue({ filePromise: Promise.resolve({ id: 'f' }) });
		await fireEvent.click(act(container, 'share'));
		await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
	});

	test('読み直せない形は、容量ではなく形のこととして知らせ、保存しない', async () => {
		const { container } = open(ball('t'));
		exportable.on = false;
		const before = window.localStorage.getItem(KEY);
		await fireEvent.click(container.querySelector('[data-gravity="moon"]')!);
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._sandbox.notSaved]]);
		expect(window.localStorage.getItem(KEY)).toBe(before);
		// 形を直したあと、こんどは端末に書けなければ、理由を変えてもう一度知らせる
		exportable.on = true;
		const full = fillStorage(key => key === KEY);
		await fireEvent.click(container.querySelector('[data-gravity="none"]')!);
		await fireEvent.click(container.querySelector('[data-gravity="moon"]')!);
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._sandbox.notSaved], [i18n.ts._mech._storage.notSaved]]);
		full.mockRestore();
	});

	test('テーマが替わると、止まっている図も描き直す。残っているだけのページでは描かない', async () => {
		window.localStorage.setItem(KEY, serializeDyn(ball('t')));
		const { at } = pages('/mech-dynamics');
		await wait(50);
		draws.mockClear();
		themeManager.emit('themeChanged');
		expect(draws).toHaveBeenCalledTimes(1);
		at.value = 'note';
		await nextTick();
		draws.mockClear();
		themeManager.emit('themeChanged');
		expect(draws).not.toHaveBeenCalled();
		at.value = '/mech-dynamics';
		await waitFor(() => expect(draws).toHaveBeenCalled());
		cleanup();
		const { unmount } = render(MkMechDynamicsView, { props: { doc: ball('t') }, global });
		draws.mockClear();
		themeManager.emit('themeChanged');
		expect(draws).toHaveBeenCalledTimes(1);
		unmount();
		themeManager.emit('themeChanged');
		expect(draws).toHaveBeenCalledTimes(1);
	});

	test('つなぎ目がずれて止まったら、ページと帯に理由が出て、最初に戻せる', async () => {
		(locales['en-US']._mech._dyn.status as Record<string, string>).strain ??= 'strain';
		const text = (i18n.ts._mech._dyn.status as Record<string, string>).strain;
		vi.spyOn(DynSim.prototype, 'status', 'get').mockReturnValue('strain');
		const page = open(ball('t'));
		await fireEvent.click(act(page.container, 'step'));
		expect(page.container.querySelector('[role="alert"]')!.textContent).toContain(text);
		expect([act(page.container, 'play').disabled, act(page.container, 'reset').disabled]).toEqual([true, false]);
		await fireEvent.click(act(page.container, 'reset'));
		expect(page.container.querySelector('[role="alert"]')).toBeNull();
		cleanup();
		const band = render(MkMechDynamicsView, { props: { doc: ball('t') }, global });
		await fireEvent.click(icon(band.container, 'ti-player-play')[0]);
		await waitFor(() => expect(band.container.querySelector('[role="alert"]')!.textContent).toContain(text));
	});
});

describe('自分の翼', () => {
	const KEY = 'miux:mechWing';
	const KEPT_KEY = 'miux:mechWingKept';
	const code = (p: Partial<WingDesign>, mode: WingMode = 'far') => encodeWing({ design: { ...DEFAULT_WING, ...p }, mode, wind: false });
	const span = () => decodeWing(window.localStorage.getItem(KEY))?.design.span;
	const plus = (root: Element) => icon(root, 'ti-plus')[0];
	const tabWing = (root: Element) => icon(root, 'ti-vector-bezier-2')[0];
	const kept = () => (JSON.parse(window.localStorage.getItem(KEPT_KEY) ?? '[]') as { wing: string }[]).map(k => decodeWing(k.wing)?.design.span);
	const undo = (root: Element) => icon(root, 'ti-arrow-back-up').at(-1)!;

	beforeEach(() => {
		(prefer.s as { animation: boolean }).animation = true;
		(locales['en-US']._mech._wing as unknown as Record<string, string>).keptCount ??= '{n}';
		(locales['en-US']._mech._wing as unknown as Record<string, string>).restoreKept ??= 'Restore a previous wing';
	});

	function pages(first: string) {
		const at = ref(first);
		const Host = defineComponent({ setup: () => () => h(KeepAlive, null, { default: () => at.value === 'note' ? h('p', { key: 'note' }) : h(XGlider, { key: at.value, wing: at.value === 'own' ? undefined : at.value }) }) });
		return { at, ...render(Host, { global }) };
	}

	test('残っていた古い画面に戻ると、新しい保存に入れ替わり、元に戻すと前の翼に戻る', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		const { at, container } = pages('own');
		await fireEvent.click(tabWing(container));
		at.value = code({ span: 1 });
		await nextTick();
		for (let i = 0; i < 10; i++) await fireEvent.click(plus(container));
		expect(span()).toBe(1.5);
		at.value = 'own';
		await nextTick();
		await fireEvent.click(plus(container));
		expect(span()).toBe(1.55);
		await fireEvent.click(undo(container));
		await fireEvent.click(undo(container));
		expect(span()).toBe(2.5);
	});

	test('別のタブの保存に合わせる。リンクの翼を見ている間は変えない', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		const { at, container } = pages('own');
		await fireEvent.click(tabWing(container));
		writeElsewhere(KEY, code({ span: 1.8 }, 'long'));
		await nextTick();
		await fireEvent.click(plus(container));
		expect(span()).toBe(1.85);
		expect(decodeWing(window.localStorage.getItem(KEY))?.mode).toBe('long');
		at.value = code({ span: 1 });
		await nextTick();
		writeElsewhere(KEY, code({ span: 2 }));
		await nextTick();
		expect(container.textContent).toContain('1.00 m');
	});

	test('リンクの翼を直すとアドレスから外れ、前の自分の翼は読み込み直しても戻せる', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }, 'long'));
		const wing = code({ span: 1 });
		window.history.replaceState({}, '', `/mech-glider?wing=${wing}`);
		const length = window.history.length;
		const a = render(XGlider, { props: { wing }, global });
		await nextTick();
		expect(window.location.search).toBe(`?wing=${wing}`);
		await fireEvent.click(plus(a.container));
		await nextTick();
		expect([window.location.pathname, window.location.search, window.history.length]).toEqual(['/mech-glider', '', length]);
		await fireEvent.click(plus(a.container));
		expect(span()).toBe(1.1);
		a.unmount();
		// 読み込み直すと、アドレスに設計が無いので、「自分の翼」のタブに、直した翼が出る
		const { container } = render(XGlider, { global });
		await fireEvent.click(plus(container));
		expect(span()).toBe(1.15);
		await fireEvent.click(act(container, 'restore-kept'));
		expect([span(), decodeWing(window.localStorage.getItem(KEY))?.mode]).toEqual([2.5, 'long']);
		// 戻したのを元に戻せば、また選べる
		await fireEvent.click(undo(container));
		expect(span()).toBe(1.15);
		await fireEvent.click(act(container, 'restore-kept'));
		// 戻す前の翼と、戻した翼の直す前の形が残る
		expect(kept()).toEqual([1.15, 2.5]);
		await fireEvent.click(plus(container));
		expect([span(), kept()]).toEqual([2.55, [1.15, 2.5]]);
	});

	test('ほかのページの上に開いたウィンドウでは、そのページのアドレスを変えない', async () => {
		window.history.replaceState({}, '', '/notes/x?y=1');
		const { container } = render(XGlider, { props: { wing: code({ span: 1 }) }, global });
		await fireEvent.click(plus(container));
		await nextTick();
		expect(window.location.pathname + window.location.search).toBe('/notes/x?y=1');
	});

	/** 開いて、翼幅を n 回広げて閉じる */
	async function edit(wing?: string, n = 1) {
		const r = render(XGlider, { props: { wing }, global });
		for (let i = 0; i < n; i++) await fireEvent.click(plus(r.container));
		r.unmount();
	}

	test('リンクを続けて直しても、同じリンクを開き直しても、前の翼が新しい順に 5 個まで残る', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		await edit(code({ span: 1 }), 20);
		await edit(code({ span: 1 }));
		expect([span(), kept()]).toEqual([1.05, [2, 2.5]]);
		await edit(code({ span: 1.5 }));
		expect(kept()).toEqual([1.05, 2, 2.5]);
		// 同じ設計は重ねず、新しいほうに移す
		await edit(code({ span: 1 }));
		await edit(code({ span: 1.7 }));
		expect(kept()).toEqual([1.05, 1.55, 2, 2.5]);
		for (const s of [1.1, 1.2, 1.3]) await edit(code({ span: s }));
		expect(kept()).toEqual([1.25, 1.15, 1.75, 1.05, 1.55]);
	});

	test('控えが 2 つ以上なら、日時と翼幅で選んで戻す。戻す前の翼も残る', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }, 'long'));
		await edit(code({ span: 1 }));
		await edit(code({ span: 1.5 }));
		const { container } = render(XGlider, { global });
		await fireEvent.click(act(container, 'restore-kept'));
		const menu = popupMenu.mock.calls[0][0] as { text: string; caption: string; action: () => void }[];
		expect(menu.map(m => /[\d.]+ m$/.exec(m.caption)?.[0])).toEqual(['1.05 m', '2.50 m']);
		expect(menu.every(m => m.text.includes(String(new Date().getFullYear())))).toBe(true);
		menu[1].action();
		await nextTick();
		expect([span(), decodeWing(window.localStorage.getItem(KEY))?.mode, kept()]).toEqual([2.5, 'long', [1.55, 1.05, 2.5]]);
	});

	test('最初の形に戻す・最高の記録の翼を開く、でも前の翼が残る', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		window.localStorage.setItem('miux:mechGliderTab', 'wing');
		window.localStorage.setItem('miux:mechWingBest', JSON.stringify({ far: { value: 50, wing: code({ span: 2 }) } }));
		const { container } = render(XGlider, { global });
		const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent!.trim() === text)!;
		await fireEvent.click(button(i18n.ts._mech._wing.openBest));
		expect([span(), kept()]).toEqual([2, [2.5]]);
		await fireEvent.click(button(i18n.ts._mech._wing.reset));
		// 初めの設計は残さない。記録から開いただけの翼も、記録からまた開けるので残さない
		await fireEvent.click(button(i18n.ts._mech._wing.openBest));
		expect([span(), kept()]).toEqual([2, [2.5]]);
		// 直せば残る
		await fireEvent.click(plus(container));
		await fireEvent.click(button(i18n.ts._mech._wing.openBest));
		expect([span(), kept()]).toEqual([2, [2.05, 2.5]]);
	});

	test('記録の翼を順に開いて見ても、自分の翼の控えが残る', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		window.localStorage.setItem('miux:mechGliderTab', 'wing');
		const spans = [1, 1.1, 1.2, 1.3, 1.4, 1.5];
		const keys = ['far', 'far-wind', 'long', 'long-wind', 'aim', 'aim-wind'];
		window.localStorage.setItem('miux:mechWingBest', JSON.stringify(Object.fromEntries(keys.map((k, i) => [k, { value: 5, wing: code({ span: spans[i] }) }]))));
		const { container } = render(XGlider, { global });
		const open = () => [...container.querySelectorAll('button')].filter(b => b.textContent!.trim() === i18n.ts._mech._wing.openBest);
		expect(open()).toHaveLength(6);
		for (let i = 0; i < 6; i++) await fireEvent.click(open()[i]);
		expect([span(), kept()]).toEqual([1.5, [2.5]]);
	});

	test('自分の翼が最高の記録と同じでも、リンクの翼に替えるときは控える（記録は、あとで塗り替わる）', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		window.localStorage.setItem('miux:mechWingBest', JSON.stringify({ far: { value: 50, wing: code({ span: 2.5 }) } }));
		await edit(code({ span: 1 }));
		expect([span(), kept()]).toEqual([1.05, [2.5]]);
	});

	test('控えが 5 個あるときに戻しても、ほかの控えは消えない。元に戻しても、戻した翼が残る', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		window.localStorage.setItem('miux:mechGliderTab', 'wing');
		window.localStorage.setItem(KEPT_KEY, JSON.stringify([1.1, 1.2, 1.3, 1.4, 1.5].map((s, i) => ({ wing: code({ span: s }), at: 1e12 - i }))));
		const { container } = render(XGlider, { global });
		await fireEvent.click(act(container, 'restore-kept'));
		(popupMenu.mock.calls[0][0] as { action: () => void }[])[2].action();
		await nextTick();
		expect([span(), kept()]).toEqual([1.3, [2.5, 1.1, 1.2, 1.4, 1.5]]);
		await fireEvent.click(undo(container));
		expect([span(), kept()]).toEqual([2.5, [1.3, 1.1, 1.2, 1.4, 1.5]]);
	});

	test('読めない保存は、別のキーに移してから上書きする。移せなければ上書きしない', async () => {
		const newer = '2' + code({ span: 2.5 }).slice(1);
		expect(decodeWing(newer)).toBeNull();
		window.localStorage.setItem(KEY, newer);
		window.localStorage.setItem('miux:mechGliderTab', 'wing');
		const full = fillStorage(k => k === 'miux:mechWingUnreadable');
		const { container } = render(XGlider, { global });
		await fireEvent.click(plus(container));
		await fireEvent.click(plus(container));
		expect(window.localStorage.getItem(KEY)).toBe(newer);
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._storage.notSaved]]);
		full.mockRestore();
		await fireEvent.click(plus(container));
		expect(window.localStorage.getItem('miux:mechWingUnreadable')).toBe(newer);
		expect(span()).toBe(Number((DEFAULT_WING.span + 0.15).toFixed(2)));
		// 開いているあいだに、別のタブの新しい版が書いたとき
		window.localStorage.setItem(KEY, newer + 'x');
		await fireEvent.click(plus(container));
		expect(window.localStorage.getItem('miux:mechWingUnreadable')).toBe(newer + 'x');
	});

	test('読めない控えは捨てる', async () => {
		const good = { wing: code({ span: 1.8 }), at: 1 };
		for (const [text, shown] of [
			['{"broken', false],
			[JSON.stringify({ wing: code({ span: 1.8 }), adopted: false }), false],
			[JSON.stringify([null, { wing: 'x', at: 1 }, { ...good, at: 'x' }, { ...good, at: 1e300 }]), false],
			[JSON.stringify([null, good]), true],
		] as const) {
			window.localStorage.setItem(KEPT_KEY, text);
			window.localStorage.setItem('miux:mechGliderTab', 'wing');
			const r = render(XGlider, { global });
			expect(r.container.querySelector('[data-kept]') != null).toBe(shown);
			r.unmount();
		}
	});

	test('本体とウィンドウで開いても、互いの作業を消さない', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		window.localStorage.setItem('miux:mechGliderTab', 'wing');
		const a = render(XGlider, { global });
		const b = render(XGlider, { props: { wing: code({ span: 1 }) }, global });
		for (let i = 0; i < 10; i++) await fireEvent.click(plus(b.container));
		await fireEvent.click(plus(a.container));
		expect([span(), kept()]).toEqual([1.55, [2.5]]);
		expect(b.container.textContent).toContain('1.55 m');
		// 控えの削除も、相手に届く
		await fireEvent.click(act(a.container, 'drop-kept'));
		await waitFor(() => expect(b.container.querySelector('[data-kept]')).toBeNull());
	});

	test('知らせが届く前に上書きした別のタブの翼は、「元に戻す」で戻せる', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		window.localStorage.setItem('miux:mechGliderTab', 'wing');
		const { container } = render(XGlider, { global });
		window.localStorage.setItem(KEY, code({ span: 1.8 }));
		await fireEvent.click(plus(container));
		expect(span()).toBe(2.55);
		await fireEvent.click(undo(container));
		expect(span()).toBe(1.8);
		await fireEvent.click(undo(container));
		expect(span()).toBe(2.5);
	});

	test('初めては NACA。選ぶか直したタブを覚え、リンクを見ただけでは変えない', async () => {
		const shown = (root: Element) => plus(root) != null;
		const wing = code({ span: 1 });
		render(XGlider, { props: { wing }, global }).unmount();
		const first = render(XGlider, { global });
		expect(shown(first.container)).toBe(false);
		first.unmount();
		// 残っていた NACA のページにも、直したあとに戻ると「自分の翼」が出る
		const { at, container } = pages('own');
		at.value = wing;
		await nextTick();
		await fireEvent.click(plus(container));
		at.value = 'own';
		await nextTick();
		await nextTick();
		expect(container.textContent).toContain('1.05 m');
		await fireEvent.click(icon(container, 'ti-plane-tilt')[0]);
		cleanup();
		expect(shown(render(XGlider, { global }).container)).toBe(false);
	});

	test('直したあとに同じリンクから開き直すと、リンクの翼が出る', async () => {
		const wing = code({ span: 1 });
		const { at, container } = pages(wing);
		await fireEvent.click(plus(container));
		expect(container.textContent).toContain('1.05 m');
		at.value = 'note';
		await nextTick();
		at.value = wing;
		await waitFor(() => expect(container.textContent).toContain(i18n.ts._mech._wing.sharedDesign));
		expect(container.textContent).toContain('1.00 m');
	});

	test('控えを削除できる', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		const { container } = render(XGlider, { props: { wing: code({ span: 1 }) }, global });
		await fireEvent.click(plus(container));
		confirm.mockResolvedValueOnce({ canceled: true });
		await fireEvent.click(act(container, 'drop-kept'));
		expect(container.querySelector('[data-kept]')).not.toBeNull();
		await fireEvent.click(act(container, 'drop-kept'));
		await waitFor(() => expect(container.querySelector('[data-kept]')).toBeNull());
		expect([window.localStorage.getItem(KEPT_KEY), span()]).toEqual([null, 1.05]);
	});

	test('書けない端末でも直して飛ばせて、知らせは 1 回', async () => {
		(prefer.s as { animation: boolean }).animation = false;
		const { container } = render(XGlider, { global });
		await fireEvent.click(tabWing(container));
		fillStorage();
		await fireEvent.click(plus(container));
		await fireEvent.click(plus(container));
		await fireEvent.click(icon(container, 'ti-send').at(-1)!);
		await waitFor(() => expect(container.querySelector('[role="status"]')!.children.length).toBe(1), { timeout: 10000 });
		expect(toast.mock.calls).toEqual([[i18n.ts._mech._storage.notSaved]]);
	});

	test('前の自分の翼を控えられないうちは、上書きしない', async () => {
		window.localStorage.setItem(KEY, code({ span: 2.5 }));
		const { container } = render(XGlider, { props: { wing: code({ span: 1 }) }, global });
		const full = fillStorage(key => key === KEPT_KEY);
		await fireEvent.click(plus(container));
		await fireEvent.click(plus(container));
		expect([span(), toast.mock.calls.length]).toEqual([2.5, 1]);
		full.mockRestore();
		await fireEvent.click(plus(container));
		expect(span()).toBe(1.15);
		await fireEvent.click(act(container, 'restore-kept'));
		expect(span()).toBe(2.5);
	});

	test('画面が隠れたら再生を止め、戻ったら続きから', async () => {
		const frames = new Map<number, FrameRequestCallback>();
		let id = 0;
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(f => {
			frames.set(++id, f);
			return id;
		});
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(n => {
			frames.delete(n);
		});
		const run = (at: number) => {
			const now = [...frames.values()];
			frames.clear();
			for (const f of now) f(at);
			return nextTick();
		};
		const { container } = render(XGlider, { global });
		await fireEvent.click(tabWing(container));
		await fireEvent.click(icon(container, 'ti-send').at(-1)!);
		const clock = () => Number(/([\d.]+) s/.exec(icon(container, 'ti-player-skip-forward').length > 0 ? container.querySelector('span:has(> .ti-clock)')!.textContent! : '')?.[1]);
		await waitFor(() => expect(clock()).toBe(0), { timeout: 10000 });
		await run(1000);
		await run(1500);
		const before = clock();
		expect(before).toBeGreaterThan(0);
		frames.clear();
		await run(0);
		setHidden(true);
		expect(frames.size).toBe(0);
		setHidden(false);
		expect(frames.size).toBe(1);
		await run(60000);
		expect(clock()).toBe(before);
		await run(60500);
		expect(clock()).toBeGreaterThan(before);
	});
});

test('翼を直しても、ルーターの移動は起きない（起きると、ページが作り直される）', async () => {
	const change = vi.fn();
	mainRouter.addListener('change', change);
	const wing = encodeWing({ design: { ...DEFAULT_WING, span: 1 }, mode: 'far', wind: false });
	const { container } = render(XGlider, { props: { wing }, global });
	await fireEvent.click(icon(container, 'ti-plus')[0]);
	mainRouter.removeListener('change', change);
	expect(change).not.toHaveBeenCalled();
});
