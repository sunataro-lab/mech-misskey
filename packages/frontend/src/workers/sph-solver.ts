/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/// <reference lib="esnext" />
/// <reference lib="webworker" />

// SPH の計算を画面の外で走らせる（Mech-Misskey で追加。mech.9）。1 回の計算ごとに作り、止めるときは画面の側で terminate する。
// 30 秒（SPH_MAX_MS）を超えたら自分で止める

import { createRun, SPH_MAX_MS } from '@/utility/sph-cases.js';
import type { SphRequest } from '@/utility/sph-cases.js';

onmessage = (event: MessageEvent<SphRequest>) => {
	const run = createRun(event.data);
	if (run == null) {
		self.postMessage({ type: 'done', result: 'invalid' });
		return;
	}
	self.postMessage({ type: 'info', info: run.info, snapshot: run.snapshot() });
	const start = Date.now();
	for (;;) {
		// 1 コマ分（約 1/30 秒）進めて、様子を送る
		const r = run.advance(33, () => Date.now());
		self.postMessage({ type: 'frame', snapshot: run.snapshot() });
		if (r !== 'running') {
			self.postMessage({ type: 'done', result: r });
			return;
		}
		if (Date.now() - start > SPH_MAX_MS) {
			self.postMessage({ type: 'done', result: 'timeout' });
			return;
		}
	}
};
