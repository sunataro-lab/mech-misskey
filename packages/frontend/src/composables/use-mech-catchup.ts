/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { onMounted, onUnmounted, shallowRef, watch } from 'vue';
import { ui } from '@@/js/config.js';
import type { ShallowRef } from 'vue';
import type { CatchupSummary } from '@/utility/mech-catchup.js';
import { $i } from '@/i.js';

/** タイムラインを読み込む邪魔をしないように待つ時間 */
const DELAY = 2000;

/**
 * 留守のあいだのまとめ（Mech-Misskey で追加）。出すものがあるときだけ、中身が入る。
 * 起動のときに読むものを増やさないように、中身の処理はタイムラインを出したあとに読み込む
 */
export function useMechCatchup(): Readonly<ShallowRef<CatchupSummary | null>> {
	const summary = shallowRef<CatchupSummary | null>(null);
	const me = $i;
	if (me == null || ui === 'deck') return summary;

	let timer: number | null = null;
	let unmounted = false;
	let stop = () => {};

	onMounted(() => {
		timer = window.setTimeout(async () => {
			const catchup = await import('@/utility/mech-catchup.js').catch(() => null);
			if (catchup == null || unmounted) return;
			stop = watch(catchup.summary, v => { summary.value = v; }, { immediate: true });
			catchup.startCatchup(me);
		}, DELAY);
	});
	onUnmounted(() => {
		unmounted = true;
		if (timer != null) window.clearTimeout(timer);
		stop();
	});
	return summary;
}
