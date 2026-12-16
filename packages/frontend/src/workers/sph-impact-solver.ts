/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/// <reference lib="esnext" />
/// <reference lib="webworker" />

// 工房の衝突の題材（バードストライク・デブリの衝突）の計算を画面の外で走らせる（Mech-Misskey で追加。mech.9）。
// 1 回の計算ごとに作り、止めるときは画面の側で terminate する。時間の上限（impactMaxMs）を超えたら自分で止める。
// 動画のためのコマ（決まったシミュレーション時刻ごと）は、たまった分を rec で送る

import { createImpact, impactMaxMs } from '@/utility/sph-impact.js';
import type { ImpactInput } from '@/utility/sph-impact.js';

onmessage = (event: MessageEvent<ImpactInput>) => {
	const run = createImpact(event.data);
	if (run == null) {
		self.postMessage({ type: 'done', result: 'invalid' });
		return;
	}
	const maxMs = impactMaxMs(event.data);
	self.postMessage({ type: 'info', info: run.info, snapshot: run.snapshot() });
	const sendFrames = () => {
		const frames = run.takeFrames();
		if (frames.length === 0) return;
		const transfer: ArrayBuffer[] = [];
		for (const f of frames) transfer.push(f.pos.buffer as ArrayBuffer, f.kind.buffer as ArrayBuffer, f.spd.buffer as ArrayBuffer, f.seq.buffer as ArrayBuffer, f.prs.buffer as ArrayBuffer, f.phase.buffer as ArrayBuffer);
		self.postMessage({ type: 'rec', frames }, { transfer });
	};
	const start = Date.now();
	for (;;) {
		// 1 コマ分（約 1/15 秒）進めて、様子を送る
		const r = run.advance(66, () => Date.now());
		sendFrames();
		self.postMessage({ type: 'frame', snapshot: run.snapshot() });
		if (r !== 'running') {
			self.postMessage({ type: 'done', result: r });
			return;
		}
		if (Date.now() - start > maxMs) {
			self.postMessage({ type: 'done', result: 'timeout' });
			return;
		}
	}
};
