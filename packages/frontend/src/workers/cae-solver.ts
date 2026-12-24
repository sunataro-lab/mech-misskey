/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/// <reference lib="esnext" />
/// <reference lib="webworker" />

// 2 次元の CAE の計算を画面の外で走らせる（Mech-Misskey で追加。mech.5）。1 回の計算ごとに作り、終わったら画面の側で止める

import { runCae } from '@/utility/cae-run.js';
import type { CaeRequest } from '@/utility/cae-run.js';

onmessage = (event: MessageEvent<CaeRequest>) => {
	let lastPost = 0;
	const result = runCae(event.data, (p) => {
		// 途中の様子は 0.1 秒に 1 回まで送る（メッシュと、細分化の途中の結果は必ず送る）
		const now = Date.now();
		if (p.mesh == null && p.partial == null && now - lastPost < 100) return;
		lastPost = now;
		self.postMessage({ type: 'progress', progress: p });
	});
	self.postMessage({ type: 'done', result });
};
