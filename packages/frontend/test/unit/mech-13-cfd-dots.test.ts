/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 格子法の CFD の図で、流れに乗る粒子を「動かせるとき」だけ描くこと。止まった点が残ると、流れていないように見える

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { i18n } from '@/i18n.js';
import { parseCfd, prepareCfd } from '@/utility/cfd-cases.js';

const settings = vi.hoisted(() => ({ animation: true, animatedMfm: true }));
vi.mock('@/preferences.js', () => ({ prefer: { s: settings } }));

/** 最後に絵を消してから描いた丸（粒子）の数 */
let dots = 0;
let frames: FrameRequestCallback[] = [];
let now = 0;

/** 溜まっている描画を n コマ進める */
function tick(n: number): void {
	for (let k = 0; k < n; k++) {
		const list = frames;
		frames = [];
		now += 16;
		for (const f of list) f(now);
	}
}

/** 丸の数だけを数える、何も描かない canvas の代わり */
function fakeContext(): unknown {
	const values = new Map<PropertyKey, unknown>();
	return new Proxy({}, {
		get: (_, key) => {
			if (key === 'arc') return () => { dots++; };
			if (key === 'clearRect') return () => { dots = 0; };
			if (key === 'createImageData') return (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) });
			return values.has(key) ? values.get(key) : () => {};
		},
		set: (_, key, value) => {
			values.set(key, value);
			return true;
		},
	});
}

beforeEach(() => {
	dots = 0;
	frames = [];
	now = 0;
	// 動きを減らす設定は部品を読み込むときに読むので、試験ごとに読み込み直す
	vi.resetModules();
	vi.doMock('@/i18n.js', () => ({ i18n }));
	vi.stubGlobal('ResizeObserver', class {
		observe() {}
		disconnect() {}
	});
	vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => frames.push(cb));
	vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { frames = []; });
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(fakeContext as never);
});

afterEach(() => {
	cleanup();
	settings.animation = true;
	settings.animatedMfm = true;
	vi.doUnmock('@/i18n.js');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

async function show(reduced: boolean) {
	vi.stubGlobal('matchMedia', () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} }));
	const { default: MkCfdView } = await import('@/components/MkCfdView.vue');
	const { info, snapshot } = prepareCfd(parseCfd('cylinder re=100 res=8 t=5')!)!;
	const props = { info, snapshot, show: 'vort' as const, particles: true, running: false };
	const { rerender } = render(MkCfdView, { props });
	tick(2);
	return async (running: boolean) => {
		await rerender({ ...props, running });
		tick(3);
	};
}

describe('CFD の図の粒子', () => {
	test('流す前と止めたあとは描かず、流している間だけ描く', async () => {
		const run = await show(false);
		expect(dots).toBe(0);
		await run(true);
		expect(dots).toBeGreaterThan(100);
		await run(false);
		expect(dots).toBe(0);
		await run(true);
		expect(dots).toBeGreaterThan(100);
	});

	test('端末の動きを減らす設定では、流している間も描かない', async () => {
		const run = await show(true);
		await run(true);
		expect(dots).toBe(0);
	});

	test.each(['animation', 'animatedMfm'] as const)('環境設定の %s がオフのときも描かない', async (key) => {
		settings[key] = false;
		const run = await show(false);
		await run(true);
		expect(dots).toBe(0);
	});
});
