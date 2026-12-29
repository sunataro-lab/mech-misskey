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

type Turn = {
	start: () => void;
	/** 頼んだ時刻 */
	since: number;
	/** 重い計算のすぐあとなら、少し置いてから始めてよい */
	patient: boolean;
};

/** 1 つの計算（描き終わるまで）がこれより長ければ、重いと見なす [ms] */
const HEAVY_MS = 30;
/** 重い計算のあとに頼まれたものを待たせる時間 [ms]。前の計算の 2 倍を、この範囲に収める */
const REST_MS = { min: 150, max: 300 } as const;
/** 重い計算が終わってからこの時間が過ぎていたら、待たせない [ms] */
const REST_WINDOW_MS = 1000;

const waiting: Turn[] = [];
let timer: number | null = null;
/** 最後の重い計算の、かかった時間と終わった時刻 */
let heavy = { cost: 0, end: -Infinity };

function begin(turn: Turn): void {
	const from = performance.now();
	// 次を先に予約する（start が投げても、残りが止まらないように）
	timer = window.setTimeout(runNext, 0);
	try {
		turn.start();
	} finally {
		// 計算は描き直しの中で進むので、描き終わるまでを測る（次の予約より先に終わる）
		nextTick(() => {
			const end = performance.now();
			if (end - from > HEAVY_MS) heavy = { cost: end - from, end };
		});
	}
}

/** 始めてよくなるまでの残りの時間 [ms] */
function restOf(turn: Turn, now: number): number {
	if (!turn.patient || now - heavy.end > REST_WINDOW_MS) return 0;
	return turn.since + Math.min(REST_MS.max, Math.max(REST_MS.min, 2 * heavy.cost)) - now;
}

/** 待っているもののうち、始めてよいものを頼まれた順に 1 つ始める。無ければ、いちばん早いものまで待つ */
function runNext(): void {
	timer = null;
	const now = performance.now();
	const rests = waiting.map(turn => restOf(turn, now));
	const ready = rests.findIndex(rest => rest <= 0);
	if (ready >= 0) begin(waiting.splice(ready, 1)[0]);
	else if (rests.length > 0) timer = window.setTimeout(runNext, Math.ceil(Math.min(...rests)));
}

/**
 * 計算の始まりを 1 つずつ別のタスクに分ける。待っているものが無ければすぐ始める。
 * 1 つで 100 ms ほどかかりうる MFM（ode など）が並んだノートで、全部の計算が 1 つのタスクに固まると、
 * そのあいだスクロールも入力も止まるため。
 * patient を渡すと、重い計算のすぐあとに頼まれたときは、頼まれてから少し置いて始める。投稿フォームのプレビューでは
 * 1 文字打つたびに部品が作り直されるので、置いているあいだに外れた部品の計算を省ける。
 * 返す関数を呼ぶと、まだ始まっていなければ取りやめる（取りやめたら true）
 */
export function startInTurn(start: () => void, patient = false): () => boolean {
	const now = performance.now();
	const turn: Turn = { start, since: now, patient };
	if (timer == null && restOf(turn, now) <= 0) {
		begin(turn);
	} else {
		waiting.push(turn);
		// 重い計算のあとの待ちの途中でも、待たせないものは次のタスクで始める
		if (timer != null) window.clearTimeout(timer);
		timer = window.setTimeout(runNext, 0);
	}
	return () => {
		const i = waiting.indexOf(turn);
		if (i >= 0) waiting.splice(i, 1);
		return i >= 0;
	};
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
	let cancel: (() => boolean) | null = null;
	// 静止画モードでは、画面の外でも見えたものとして扱う（順番待ちは同じで、重い計算のあとも置かない。描けたら知らせる）
	const release = useMechStill()?.hold();
	onMounted(() => {
		if (release != null) {
			cancel = startInTurn(() => {
				seen.value = true;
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
			cancel = startInTurn(() => { seen.value = true; }, true);
		}, { root: getScrollContainer(el.value as HTMLElement), rootMargin });
		observer.observe(el.value);
	});
	onBeforeUnmount(() => {
		if (cancel?.() === true) release?.();
		observer?.disconnect();
		observer = null;
	});
	return seen;
}
