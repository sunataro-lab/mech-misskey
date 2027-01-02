/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// モデルロケットのページを実際に描き、打ち上げる

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import type { RocketDesign } from '@/utility/model-rocket.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { miLocalStorage } from '@/local-storage.js';
import MkMechModelRocketGame from '@/components/MkMechModelRocketGame.vue';
import MechRocket from '@/pages/mech-rocket.vue';
import { DEFAULT_ROCKET, buildRocket } from '@/utility/model-rocket.js';
import { flyRocket } from '@/utility/model-rocket-flight.js';
import { decodeRocket, encodeRocket } from '@/utility/model-rocket-link.js';
import { rocketBox, wobble } from '@/utility/model-rocket-scene.js';
import { prefer } from '@/preferences.js';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import 'intersection-observer';

// 読み込むときはログインしていない形にし（ログインしていると通信が始まる）、共有の試験だけログインした形にする
const account = vi.hoisted(() => ({ me: null as { id: string } | null }));
vi.mock('@/i.js', async importOriginal => ({
	...await importOriginal<object>(),
	get $i() { return account.me; },
}));

const global = { directives, components };
const KEYS = { design: 'miux:mechModelRocket', kept: 'miux:mechModelRocketKept', best: 'miux:mechModelRocketBest', solved: 'miux:mechModelRocketSolved', star: 'miux:mechModelRocketStar' } as const;

const link = (p: Partial<RocketDesign> = {}, mission: number | null = null) => encodeRocket({ design: { ...DEFAULT_ROCKET, ...p }, mission });
const saved = () => decodeRocket(miLocalStorage.getItem(KEYS.design));

function setAnimation(on: boolean) {
	(prefer.s as { animation: boolean }).animation = on;
}

/** Vue の警告・誤りと、文言の引数の渡し忘れを集める */
function watchConsole(): string[] {
	const found: string[] = [];
	const note = (...args: unknown[]) => {
		const text = args.map(a => a instanceof Error ? a.message : String(a)).join(' ');
		// 題名の置き場（ページの外枠）は、この試験には無い
		if (/ReceiverKey/.test(text)) return;
		if (/Vue warn|Unhandled error|Cannot access|is not a function|is not defined|locale (key|parameters)/.test(text)) found.push(text.slice(0, 200));
	};
	vi.spyOn(console, 'warn').mockImplementation(note);
	vi.spyOn(console, 'error').mockImplementation(note);
	return found;
}

function button(root: Element, label: string): HTMLButtonElement {
	const b = [...root.querySelectorAll('button')].find(x => x.textContent?.trim() === label || x.getAttribute('aria-label') === label);
	if (b == null) throw new Error(`button not found: ${label}`);
	return b;
}

const status = (root: Element) => root.querySelector('[role=status]')?.textContent ?? '';
const t = () => i18n.ts._mech._modelRocket;

beforeEach(() => {
	Element.prototype.scrollIntoView = vi.fn();
	for (const k of Object.values(KEYS)) miLocalStorage.removeItem(k);
	setAnimation(false);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	account.me = null;
});

describe('開いて打ち上げる', () => {
	test('動きを減らす設定では、結果をすぐ出して記録を残す。ログインしていなければ共有は出さない', async () => {
		const problems = watchConsole();
		const raf = vi.spyOn(window, 'requestAnimationFrame');
		const r = render(MechRocket, { global, props: {} });
		expect(r.container.textContent).toContain(t().notForReal);
		expect(r.container.textContent).toContain(t().noRecord);
		await fireEvent.click(button(r.container, t().launch));
		const b = buildRocket(DEFAULT_ROCKET);
		const height = flyRocket(b as Exclude<typeof b, string>)!.apogee.y;
		expect(status(r.container)).toContain(i18n.tsx._mech._modelRocket.resultHeight({ h: height.toFixed(1) }));
		expect(JSON.parse(miLocalStorage.getItem(KEYS.best)!)).toEqual({ B: { value: height, rocket: link() } });
		expect(raf).not.toHaveBeenCalled();
		expect(() => button(r.container, t().share)).toThrow();
		// 同じ機体でもう一度打ち上げても、最高記録とは出さない
		await fireEvent.click(button(r.container, t().again));
		expect(r.container.textContent).not.toContain(t().newBest);
		// 設計を直しても結果は残し（消すとスライダーの位置が動く）、直す前のものだと書く
		expect(r.container.textContent).toContain(t().resultNow);
		const before = status(r.container);
		await fireEvent.click(button(r.container, `${t()._param.ballast} +`));
		expect(status(r.container)).toBe(before);
		expect(r.container.textContent).toContain(t().resultBefore);
		expect(r.container.textContent).not.toContain(t().resultNow);
		// お題を替えると消える
		await fireEvent.click(button(r.container, `1. ${t()._mission.exact}`));
		expect(status(r.container)).toBe('');
		expect(saved()?.design.ballast).toBe(1);
		expect(problems).toEqual([]);
	});

	test('動かす設定では、コマ送りで見せて、途中で結果に進める。片付けたあとは動かない', async () => {
		setAnimation(true);
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(f => frames.push(f));
		const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
		const r = render(MkMechModelRocketGame, { global, props: {} });
		await fireEvent.click(button(r.container, t().launch));
		expect(frames).toHaveLength(1);
		frames.shift()!(1000);
		frames.shift()!(2000);
		await nextTick();
		// 1 秒見せた所（上がるあいだは、実際の 1〜1.5 倍の速さ）
		expect(r.container.textContent).toMatch(/ m\/s ?1\.[0-5] s/);
		// 飛んでいる間は設計もお題も変えられない
		expect(button(r.container, `${t()._param.finSpan} +`).disabled).toBe(true);
		expect(button(r.container, t().free).disabled).toBe(true);
		expect(status(r.container)).toBe('');
		expect(miLocalStorage.getItem(KEYS.best)).toBeNull();
		await fireEvent.click(button(r.container, t().skip));
		expect(miLocalStorage.getItem(KEYS.best)).not.toBeNull();
		await fireEvent.click(button(r.container, t().again));
		cancel.mockClear();
		const left = frames.length;
		r.unmount();
		expect(cancel).toHaveBeenCalled();
		frames.at(-1)!(3000);
		expect(frames).toHaveLength(left);
	});

	test('打ち上げると「結果を見る」に替わっても、焦点は同じボタンに残る。2 回続けて押しても、すぐには終わらない', async () => {
		setAnimation(true);
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
		vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
		const r = render(MkMechModelRocketGame, { global, props: {} });
		const b = button(r.container, t().launch);
		b.focus();
		await fireEvent.click(b, { detail: 1 });
		expect(button(r.container, t().skip)).toBe(b);
		expect(window.document.activeElement).toBe(b);
		await fireEvent.click(b, { detail: 2 });
		expect(status(r.container)).toBe('');
		await fireEvent.click(b, { detail: 1 });
		expect(status(r.container)).not.toBe('');
		expect(window.document.activeElement).toBe(b);
	});

	test('コマ送りは、着地まで進むと自分で終わる', async () => {
		setAnimation(true);
		const frames: FrameRequestCallback[] = [];
		vi.spyOn(window, 'requestAnimationFrame').mockImplementation(f => frames.push(f));
		const r = render(MkMechModelRocketGame, { global, props: {} });
		await fireEvent.click(button(r.container, t().launch));
		let n = 0;
		for (; frames.length > 0 && n < 100; n++) frames.shift()!(n * 250);
		await nextTick();
		// 6 秒 + 4 秒ほど
		expect(n * 0.25).toBeGreaterThan(8);
		expect(n * 0.25).toBeLessThan(13);
		expect(status(r.container)).not.toBe('');
	});

	test('安定しない機体・早すぎる開傘・地面にぶつかる機体は、理由を出す', async () => {
		const problems = watchConsole();
		const cases: [Partial<RocketDesign>, string, boolean][] = [
			[{ finSpan: 10 }, t().tumble, false],
			[{ engine: 'C', delay: 1 }, t().early, true],
			[{ engine: 'A', delay: 10 }, t().crashed, false],
		];
		for (const [p, text, recorded] of cases) {
			miLocalStorage.setItem(KEYS.design, link(p));
			const r = render(MkMechModelRocketGame, { global, props: {} });
			await fireEvent.click(button(r.container, t().launch));
			expect(status(r.container)).toContain(text);
			expect(miLocalStorage.getItem(KEYS.best) != null).toBe(recorded);
			miLocalStorage.removeItem(KEYS.best);
			cleanup();
		}
		expect(problems).toEqual([]);
	});
});

describe('お題と記録', () => {
	test('条件を満たすと印が付き、端末に残る。抗力係数を自分で決めると残さない', async () => {
		const problems = watchConsole();
		miLocalStorage.setItem(KEYS.design, link({ tilt: 27, delay: 7 }, 4));
		const r = render(MkMechModelRocketGame, { global, props: {} });
		await fireEvent.click(button(r.container, t().launch));
		expect(status(r.container)).toContain(t().starred);
		expect(JSON.parse(miLocalStorage.getItem(KEYS.solved)!)).toEqual(['landing']);
		expect(JSON.parse(miLocalStorage.getItem(KEYS.star)!)).toEqual(['landing']);
		cleanup();
		for (const k of Object.values(KEYS)) miLocalStorage.removeItem(k);
		miLocalStorage.setItem(KEYS.design, link({ tilt: 27, delay: 7, cd: 0.64 }, 4));
		const q = render(MkMechModelRocketGame, { global, props: {} });
		await fireEvent.click(button(q.container, t().launch));
		expect(status(q.container)).toContain(t().missed);
		expect(status(q.container)).toContain(t().noRecordCd);
		expect(miLocalStorage.getItem(KEYS.solved)).toBeNull();
		expect(miLocalStorage.getItem(KEYS.best)).toBeNull();
		expect(problems).toEqual([]);
	});

	test('壊れた記録と設計があっても、初めの状態で開く', async () => {
		for (const broken of ['{', 'null', '5', '[1,{"a":2}]', '{"A":{"value":"<b>","rocket":1},"B":5,"C":{"value":1e999,"rocket":""}}']) {
			for (const k of Object.values(KEYS)) miLocalStorage.setItem(k, broken);
			const problems = watchConsole();
			const r = render(MkMechModelRocketGame, { global, props: {} });
			expect(r.container.textContent).toContain(t().noRecord);
			expect(r.container.textContent).toContain('24.8 mm');
			await fireEvent.click(button(r.container, t().launch));
			expect(Object.keys(JSON.parse(miLocalStorage.getItem(KEYS.best)!))).toEqual(['B']);
			expect(problems).toEqual([]);
			cleanup();
			vi.restoreAllMocks();
		}
	});
});

describe('リンクと元に戻す', () => {
	const mine = link({ diameter: 30 });

	test('リンクの機体は、直すまで自分の保存と記録を変えない。直すと、前の自分の機体を控える', async () => {
		miLocalStorage.setItem(KEYS.design, mine);
		const r = render(MkMechModelRocketGame, { global, props: { link: link({ diameter: 40 }) } });
		expect(r.container.textContent).toContain(t().sharedDesign);
		await fireEvent.click(button(r.container, t().launch));
		expect(status(r.container)).toContain(t().noRecordShared);
		expect(miLocalStorage.getItem(KEYS.design)).toBe(mine);
		expect(miLocalStorage.getItem(KEYS.best)).toBeNull();
		await fireEvent.click(button(r.container, `${t()._param.ballast} +`));
		expect(saved()?.design).toMatchObject({ diameter: 40, ballast: 1 });
		expect(r.emitted().leaveLink).toHaveLength(1);
		// 入れ替えは 2 回で元に戻る
		await fireEvent.click(button(r.container, t().restoreKept));
		expect(saved()?.design.diameter).toBe(30);
		await fireEvent.click(button(r.container, t().restoreKept));
		expect(saved()?.design).toMatchObject({ diameter: 40, ballast: 1 });
	});

	test('自分の機体に戻せる。読めないリンクは知らせる', async () => {
		miLocalStorage.setItem(KEYS.design, mine);
		const r = render(MkMechModelRocketGame, { global, props: { link: link({ diameter: 40 }) } });
		await fireEvent.click(button(r.container, t().backToMine));
		expect(r.container.textContent).toContain('30.0 mm');
		cleanup();
		const q = render(MkMechModelRocketGame, { global, props: { link: '<script>' } });
		expect(q.container.textContent).toContain(t().badLink);
		expect(q.container.textContent).toContain('30.0 mm');
	});

	test('続けて動かした分は 1 回で元に戻る。最初の形にも戻せる', async () => {
		const r = render(MkMechModelRocketGame, { global, props: {} });
		const plus = button(r.container, `${t()._param.noseLength} +`);
		await fireEvent.click(plus);
		await fireEvent.click(plus);
		await fireEvent.click(button(r.container, t()._nose.cone));
		expect(saved()?.design).toEqual({ ...DEFAULT_ROCKET, noseLength: 72, nose: 'cone' });
		await fireEvent.click(button(r.container, t().undo));
		await fireEvent.click(button(r.container, t().undo));
		expect(saved()?.design).toEqual(DEFAULT_ROCKET);
		await fireEvent.click(plus);
		await fireEvent.click(button(r.container, t().reset));
		expect(saved()?.design).toEqual(DEFAULT_ROCKET);
	});

	test('共有は、文と、打ち上げた設計の完全な URL', async () => {
		account.me = { id: 'me' };
		const post = vi.spyOn(os, 'post').mockImplementation(async () => {});
		const r = render(MkMechModelRocketGame, { global, props: { link: link({ tilt: 27, delay: 7 }, 4) } });
		await fireEvent.click(button(r.container, t().launch));
		await fireEvent.click(button(r.container, t().share));
		const text = (post.mock.calls[0][0] as { initialText: string }).initialText;
		const found = text.match(/\n(https?:\/\/[^/\s]+)\/mech-rocket\?r=([A-Za-z0-9_-]+)\n/);
		expect(decodeRocket(found?.[2])).toEqual({ design: { ...DEFAULT_ROCKET, tilt: 27, delay: 7 }, mission: 4 });
		expect(text).toContain(t()._mission.landing);
	});
});

describe('絵', () => {
	test('軌跡の全体と目標が、画面の中に入る（スマホの幅でも）', () => {
		for (const p of [{}, { engine: 'C', tilt: 29 }, { engine: 'A', ballast: 200 }] as Partial<RocketDesign>[]) {
			const b = buildRocket({ ...DEFAULT_ROCKET, ...p });
			const flight = flyRocket(b as Exclude<typeof b, string>)!;
			for (const [w, h, ratio] of [[280, 280, 1], [560, 560, 2], [780, 488, 1]]) {
				const box = rocketBox(w, h, ratio, flight, 100, 100);
				const inside = (x: number, y: number) => {
					expect((x - box.x0) * box.scale).toBeGreaterThanOrEqual(0);
					expect((x - box.x0) * box.scale).toBeLessThanOrEqual(w);
					expect(h - (y - box.y0) * box.scale).toBeGreaterThanOrEqual(0);
					expect(h - (y - box.y0) * box.scale).toBeLessThanOrEqual(h);
				};
				for (const s of flight.samples) inside(s.x, s.y);
				inside(100, 100);
				inside(0, 0);
			}
		}
	});

	test('首を振るのは、余裕が 1 口径より小さいときだけ。時間とともに収まり、安定しなければ回り続ける', () => {
		expect(wobble(1, 0.3)).toBe(0);
		expect(wobble(0.5, -1)).toBe(0);
		const peak = (from: number) => Math.max(...Array.from({ length: 100 }, (_, i) => Math.abs(wobble(0.5, from + i / 100))));
		expect(peak(0)).toBeGreaterThan(0.1);
		expect(peak(3)).toBeLessThan(peak(0) / 10);
		expect(wobble(-1, 2)).toBeGreaterThan(Math.PI * 2);
	});
});
