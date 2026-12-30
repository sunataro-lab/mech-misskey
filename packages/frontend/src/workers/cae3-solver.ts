/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/// <reference lib="esnext" />
/// <reference lib="webworker" />

// STL の 3 次元 CAE の計算を画面の外で走らせる（Mech-Misskey で追加）。1 回の計算ごとに作り、終わったら画面の側で止める

import { runCae3, transferables } from '@/utility/cae3/run.js';
import type { Cae3Request } from '@/utility/cae3/run.js';

onmessage = (event: MessageEvent<Cae3Request>) => {
	let lastPost = 0;
	const result = runCae3(event.data, p => {
		// 途中の様子は 0.1 秒に 1 回まで送る（粗い格子の結果は必ず送る）。結果はあとでも使うので、写して送る
		const now = Date.now();
		if (p.partial == null && now - lastPost < 100) return;
		lastPost = now;
		self.postMessage({ type: 'progress', progress: p });
	});
	self.postMessage({ type: 'done', result }, transferables(result) as ArrayBuffer[]);
};
