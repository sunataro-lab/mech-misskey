/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 独自の MFM を、画面に近づいてから計算するための小物（Mech-Misskey で追加。mech.5 の D）。
// だれが書いたノートでも見た人の画面で描くので、タイムラインに何十個並んでも、見えていないものは計算しない

import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { getScrollContainer } from '@@/js/scroll.js';
import { useMechStill } from '@/utility/mech-still.js';
import type { Ref } from 'vue';

const waiting: (() => void)[] = [];
let busy = false;

function runNext(): void {
	const start = waiting.shift();
	if (start == null) {
		busy = false;
		return;
	}
	// 次を先に予約する（start が投げても、残りが止まらないように）
	window.setTimeout(runNext, 0);
	start();
}

/**
 * 計算の始まりを 1 つずつ別のタスクに分ける。待っているものが無ければすぐ始める。
 * 1 つで 100 ms ほどかかりうる MFM（ode など）が並んだノートで、全部の計算が 1 つのタスクに固まると、
 * そのあいだスクロールも入力も止まるため
 */
export function startInTurn(start: () => void): void {
	if (busy) {
		waiting.push(start);
		return;
	}
	busy = true;
	window.setTimeout(runNext, 0);
	start();
}

/**
 * 画面に近づいたら true にする（一度 true にしたら戻さない）。同時に近づいたものは 1 つずつ順に true にする。
 * IntersectionObserver が無ければすぐ true。
 * 上下に 1000px の余裕を取り、画面に入る前に描き終える（場所取りの箱から本物の高さに変わるのを画面の外で済ませ、
 * 上へ戻るときに読んでいる所が跳ねないようにする）。ページは文書ではなくスクロールの入れ物の中で動くので、
 * その入れ物を root に渡す（root が無いと、rootMargin は画面にしか効かず、入れ物の切り取りで余裕が消える）
 */
export function useSeenOnce(el: Readonly<Ref<Element | null | undefined>>, rootMargin = '1000px 0px'): Ref<boolean> {
	const seen = ref(false);
	let observer: IntersectionObserver | null = null;
	let unmounted = false;
	// 静止画モードでは、画面の外でも見えたものとして扱う（順番待ちは同じ。描けたら知らせる）
	const release = useMechStill()?.hold();
	onMounted(() => {
		if (release != null) {
			startInTurn(() => {
				if (!unmounted) seen.value = true;
				nextTick(release);
			});
			return;
		}
		if (typeof IntersectionObserver === 'undefined' || el.value == null) {
			seen.value = true;
			return;
		}
		observer = new IntersectionObserver((entries) => {
			if (!entries.some(e => e.isIntersecting)) return;
			observer?.disconnect();
			observer = null;
			startInTurn(() => {
				if (!unmounted) seen.value = true;
			});
		}, { root: getScrollContainer(el.value as HTMLElement), rootMargin });
		observer.observe(el.value);
	});
	onBeforeUnmount(() => {
		unmounted = true;
		observer?.disconnect();
		observer = null;
	});
	return seen;
}
