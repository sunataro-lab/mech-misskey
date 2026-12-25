/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの画面の小物（Mech-Misskey で追加。2026.12.0-mech.9）

import { onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue';
import type { Ref, ShallowRef } from 'vue';
import { getScrollContainer } from '@@/js/scroll.js';
import { evaluateNotebook } from '@/utility/notebook-eval.js';
import type { NotebookCellResult } from '@/utility/notebook-eval.js';
import type { NotebookCell } from '@/utility/notebook-file.js';
import { useMechStill } from '@/utility/mech-still.js';

/** 画面に並べるセル。id は、並べ替えても変わらない番号 */
export type NotebookItem = { id: number; cell: NotebookCell };

/** 値や文を変えてから、計算し直すまでの間 [ms] */
export const NOTEBOOK_DELAY_MS = 150;

/**
 * セルの並びを計算し、id → 結果の表にして返す。文や値の変化は 150 ms ごとにまとめ、セルの出入りと並べ替えはすぐ計算する
 */
export function useNotebookResults(items: Readonly<Ref<readonly NotebookItem[]>>): Readonly<ShallowRef<ReadonlyMap<number, NotebookCellResult>>> {
	const run = () => {
		const list = items.value;
		const { cells } = evaluateNotebook({ type: 'mech-notebook', version: 1, title: '', cells: list.map(i => i.cell) });
		return new Map(list.map((item, i) => [item.id, cells[i]]));
	};
	const results = shallowRef<ReadonlyMap<number, NotebookCellResult>>(run());
	let timer: number | null = null;
	const flush = () => {
		if (timer == null) return;
		window.clearTimeout(timer);
		timer = null;
		results.value = run();
	};
	watch(items, (now, before) => {
		if (now.length !== before.length || now.some((item, i) => item.id !== before[i].id)) {
			timer ??= 0;
			flush();
			return;
		}
		timer ??= window.setTimeout(flush, NOTEBOOK_DELAY_MS);
	});
	onDeactivated(flush);
	onBeforeUnmount(() => {
		if (timer != null) window.clearTimeout(timer);
		timer = null;
	});
	return results;
}

/** 画面の近くにあるあいだ true（離れたら false に戻す）。静止画モードでは、いつも true */
export function useNearby(el: Readonly<Ref<HTMLElement | null>>): Readonly<Ref<boolean>> {
	const near = ref(false);
	const still = useMechStill() != null;
	let observer: IntersectionObserver | null = null;
	onMounted(() => {
		if (still || typeof IntersectionObserver === 'undefined' || el.value == null) {
			near.value = true;
			return;
		}
		observer = new IntersectionObserver((entries) => {
			near.value = entries.at(-1)?.isIntersecting ?? false;
		}, { root: getScrollContainer(el.value), rootMargin: '300px 0px' });
		observer.observe(el.value);
	});
	onBeforeUnmount(() => {
		observer?.disconnect();
		observer = null;
	});
	return near;
}

/** スライダーの範囲。0 から、いまの値の 2 倍ほどの、きりのよい数（1・2・5 の 10 のべき倍）まで。負の値なら −max から 0、0 なら −1 から 1 */
export function sliderRange(value: number): { min: number; max: number; step: number } {
	if (!Number.isFinite(value) || value === 0) return { min: -1, max: 1, step: 0.01 };
	const want = Math.abs(value) * 2;
	const exp = Math.floor(Math.log10(want));
	const lead = [1, 2, 5, 10].find(m => Number(`${m}e${exp}`) >= want * (1 - 1e-9)) ?? 10;
	const max = Number(`${lead}e${exp}`);
	const step = Number(`${lead}e${exp - 2}`);
	return value > 0 ? { min: 0, max, step } : { min: -max, max: 0, step };
}
