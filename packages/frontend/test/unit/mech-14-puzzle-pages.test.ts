/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 着陸のパズルとゲームを実際に描く。どの問題を直接開いても誤りが出ず、「飛ばす」で結果が出ること

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { miLocalStorage } from '@/local-storage.js';
import MkMechLanderGame from '@/components/MkMechLanderGame.vue';
import MkMechLanderPuzzle from '@/components/MkMechLanderPuzzle.vue';
import { LANDER_PUZZLES } from '@/utility/lander-puzzles.js';
import { i18n } from '@/i18n.js';
import 'intersection-observer';

const global = { directives, components };

/** Vue の警告と誤りを集める */
function watchConsole(): string[] {
	const found: string[] = [];
	const note = (...args: unknown[]) => {
		const text = args.map(a => a instanceof Error ? a.message : String(a)).join(' ');
		if (/Vue warn|Unhandled error|Cannot access|is not a function|is not defined/.test(text)) found.push(text.slice(0, 200));
	};
	vi.spyOn(console, 'warn').mockImplementation(note);
	vi.spyOn(console, 'error').mockImplementation(note);
	return found;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	miLocalStorage.removeItem('miux:mechLanderPuzzle');
	miLocalStorage.removeItem('miux:mechLanderPuzzleStar');
});

describe('着陸のパズル', () => {
	test.each(LANDER_PUZZLES.map((p, i) => [p.key, i] as const))('%s を直接開いて飛ばせる', async (key, index) => {
		const problems = watchConsole();
		const r = render(MkMechLanderPuzzle, { global, props: { index } });
		const text = (i18n.ts._mech._landerPuzzle as unknown as Record<string, { title: string }>)[key];
		expect(r.container.textContent).toContain(text.title);
		const fly = [...r.container.querySelectorAll('button')].find(b => b.textContent?.includes(i18n.ts._mech._landerPuzzle.fly));
		expect(fly).toBeDefined();
		expect(fly!.disabled).toBe(false);
		await fireEvent.click(fly!);
		expect(r.container.textContent).toContain(i18n.ts._mech._landerPuzzle.fuelUsed);
		expect(problems).toEqual([]);
	});
});

describe('着陸のゲーム', () => {
	test.each(['moon', 'mars'])('%s の共有された地形を開ける', (body) => {
		vi.stubGlobal('ResizeObserver', class {
			observe() {}
			unobserve() {}
			disconnect() {}
		});
		const problems = watchConsole();
		const r = render(MkMechLanderGame, { global, props: { seed: '42', body } });
		expect(r.container.querySelector('canvas')).not.toBeNull();
		expect(r.container.textContent).toContain(i18n.ts._mech._landerGame.start);
		expect(problems).toEqual([]);
	});
});
