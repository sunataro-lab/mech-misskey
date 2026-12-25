/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元 CAE の結果の画面: 自動の細分化と座屈（2026.12.0-mech.8）。計算の受け渡しだけを差し替え、結果は本物の計算から取る

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import MkCaePanel from '@/components/MkCaePanel.vue';
import { parseCaeMfm } from '@/utility/cae-presets.js';
import { setBody } from '@/utility/cae-edit.js';
import { runCae } from '@/utility/cae-run.js';
import type { CaeProgress, CaeRequest, CaeResult, CaeStaticResult } from '@/utility/cae-run.js';
import { i18n } from '@/i18n.js';

type Job = { req: CaeRequest; progress: (p: CaeProgress) => void; done: (r: CaeResult) => void };
const jobs = vi.hoisted(() => [] as Job[]);

vi.mock('@/utility/cae-client.js', () => ({
	startCae: (req: CaeRequest, progress: Job['progress']) => {
		let done!: Job['done'];
		const promise = new Promise<CaeResult>(resolve => { done = resolve; });
		jobs.push({ req, progress, done });
		return { promise, cancel: () => done({ ok: false, code: 'cancelled' }) };
	},
}));

const cae = i18n.ts._mech._cae;
const flush = async () => { await Promise.resolve(); await nextTick(); await nextTick(); };

beforeEach(() => {
	jobs.length = 0;
	vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
	vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

function open(src: string, change: (m: CaeRequest['model']) => CaeRequest['model'] = m => m) {
	const p = parseCaeMfm(src)!;
	const { container } = render(MkCaePanel, { global: { components, directives }, props: { model: change(p.model), analysis: p.analysis } });
	const button = (label: string) => {
		const b = [...container.querySelectorAll('button')].find(x => x.textContent.trim() === label);
		if (b == null) throw new Error(`button not found: ${label}`);
		return b;
	};
	const labels = () => [...container.querySelectorAll('button')].map(b => b.textContent.trim());
	return { container, button, labels };
}

describe('自動の細分化の画面', () => {
	test('前の結果を残したまま始まり、すぐ止めると前の結果に戻る。ボタンの並びは変わらない', async () => {
		const { container, button, labels } = open('cantilever');
		await fireEvent.click(button(cae.solve));
		const first = runCae(jobs[0].req);
		jobs[0].done(first);
		await flush();
		expect(container.textContent).toContain(cae.maxMises);
		const text = container.querySelector('b')!.textContent;
		const order = labels().slice(1);

		button(cae.refine).focus();
		await fireEvent.click(button(cae.refine));
		expect(jobs[1].req.refine).toBe(true);
		// 計算中も、前の結果とボタンが残り、焦点も外れない
		expect(container.querySelector('b')!.textContent).toBe(text);
		expect(labels()).toEqual([cae.cancel, ...order]);
		expect(window.document.activeElement).toBe(button(cae.refine));
		// もう一度押しても、始まらない
		await fireEvent.click(button(cae.refine));
		expect(jobs).toHaveLength(2);
		await fireEvent.click(button(cae.cancel));
		await flush();
		expect(container.querySelector('b')!.textContent).toBe(text);
		expect(container.textContent).not.toContain(cae.errors.cancelled);

		// 時間切れなら、理由を足して前の結果を残す
		await fireEvent.click(button(cae.refine));
		jobs[2].done({ ok: false, code: 'timeout' });
		await flush();
		expect(container.querySelector('b')!.textContent).toBe(text);
		expect(container.textContent).toContain(cae.errors.timeout);
	});

	test('最大の応力が上がり続ける片持ちはりには注意を出し、収まる穴あき板には出さない', async () => {
		// 半円の切欠きは、最後の回でも最大が 5 % ほど上がるが、弧の底なので収まる所
		for (const [src, rising] of [['cantilever', true], ['plate-hole', false], ['notch d=10 r=10', false]] as const) {
			const { container, button } = open(src);
			await fireEvent.click(button(cae.solve));
			jobs.at(-1)!.done(runCae(jobs.at(-1)!.req));
			await flush();
			await fireEvent.click(button(cae.refine));
			const { req, progress, done } = jobs.at(-1)!;
			const partials: CaeStaticResult[] = [];
			const last = runCae(req, p => { if (p.partial != null) partials.push(p.partial); });
			progress({ p: 0.3, partial: partials[1] });
			await flush();
			expect(container.querySelectorAll('details > div')).toHaveLength(2);
			// Enter で開ける（ノートのキー操作に渡さない）
			const outside = vi.fn();
			container.addEventListener('keydown', outside);
			await fireEvent.keyDown(container.querySelector('summary')!, { key: 'Enter' });
			expect(outside).not.toHaveBeenCalled();
			expect(container.querySelector('[role="status"]')!.textContent.trim()).toBe('');
			done(last);
			await flush();
			expect(container.querySelector('[role="status"]')!.textContent).toBe(cae.adaptStop[(last as CaeStaticResult).adapt!.stop!]);
			expect(container.textContent.includes(cae.risingNote)).toBe(rising);
			// 終えたあとは、もう一度押しても始まらない
			const count = jobs.length;
			expect(button(cae.refine).getAttribute('aria-disabled')).toBe('true');
			await fireEvent.click(button(cae.refine));
			expect(jobs).toHaveLength(count);
			cleanup();
		}
	}, 60_000);
});

test('途中で止めた細分化をやり直すとき、前より粗い途中の結果では上書きしない', async () => {
	const { container, button } = open('cantilever');
	await fireEvent.click(button(cae.solve));
	jobs[0].done(runCae(jobs[0].req));
	await flush();
	await fireEvent.click(button(cae.refine));
	const partials: CaeStaticResult[] = [];
	runCae(jobs[1].req, p => { if (p.partial != null) partials.push(p.partial); });
	jobs[1].done({ ...partials[2], adapt: { ...partials[2].adapt!, stop: 'cancelled' } });
	await flush();
	const best = container.querySelector('b')!.textContent;
	await fireEvent.click(button(cae.refine));
	jobs[2].progress({ p: 0.1, partial: partials[0] });
	await flush();
	expect(container.querySelector('b')!.textContent).toBe(best);
	jobs[2].done({ ...partials[0], adapt: { ...partials[0].adapt!, stop: 'cancelled' } });
	await flush();
	expect(container.querySelector('b')!.textContent).toBe(best);
}, 60_000);

describe('座屈の画面', () => {
	async function solved(src: string, change?: (m: CaeRequest['model']) => CaeRequest['model'], result?: (r: CaeResult) => CaeResult) {
		const p = open(src, change);
		await fireEvent.click(p.button(cae.solve));
		const r = runCae(jobs.at(-1)!.req);
		jobs.at(-1)!.done(result == null ? r : result(r));
		await flush();
		return p;
	}

	test('倍率と動かすボタンを出し、1 より小さければ今の荷重で座屈すると知らせる', async () => {
		const ok = await solved('column mode=buckling');
		expect(ok.container.textContent).toContain('λ1 = ');
		expect(ok.container.textContent).not.toContain(cae.bucklingNow);
		expect(ok.labels()).toContain(cae.playBuckling);
		cleanup();
		const over = await solved('column load=5000 mode=buckling');
		expect(over.container.textContent).toContain(cae.bucklingNow);
	});

	test('掛ける元の加速度を出す', async () => {
		const { container } = await solved('column mode=buckling', m => setBody({ ...m, loads: [] }, { ay: -9806.65 }));
		expect(container.textContent).toContain(i18n.tsx._mech._cae.bodyAccel({ ax: '0', ay: '-9807' }));
	});

	test('確かめられた範囲が無いとき、座屈しないとは書かない', async () => {
		const { container } = await solved('column mode=buckling', m => m, r => {
			if (!r.ok || r.analysis !== 'buckling') throw new Error('buckling');
			return { ...r, buckling: { ...r.buckling, modes: [], complete: false, safeUpTo: 0 } };
		});
		expect(container.textContent).toContain(cae.bucklingUnknown);
		expect(container.textContent).not.toContain(i18n.tsx._mech._cae.bucklingNone({ s: '0' }));
	});
});
