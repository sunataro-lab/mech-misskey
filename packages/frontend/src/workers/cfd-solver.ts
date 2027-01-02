/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/// <reference lib="esnext" />
/// <reference lib="webworker" />

// 格子法の CFD を画面の外で走らせる（Mech-Misskey で追加。2026.12.0-mech.6）。1 回の計算ごとに作り、止めるときは画面の側で terminate する。
// 約 0.1 秒ごとに速さの場（Float32Array）を移して送る。30 秒（CFD_MAX_MS）を超えたら自分で止める（それまでの結果は画面に残る）

import { CFD_MAX_MS, createCfdRun, parseCfd, cfdSource } from '@/utility/cfd-cases.js';
import type { CfdInput, CfdRun, CfdSnapshot } from '@/utility/cfd-cases.js';
import { createSketchRun, validSketchFlow } from '@/utility/cfd-sketch.js';
import type { SketchFlowInput } from '@/utility/cfd-sketch-plan.js';

function send(type: 'info' | 'frame', snapshot: CfdSnapshot, extra: Record<string, unknown> = {}) {
	self.postMessage({ type, snapshot, ...extra }, { transfer: [snapshot.ux.buffer, snapshot.uy.buffer] });
}

/** 画面から来たものも確かめ直す（題材は原文に戻して読み直す。範囲の外の値を通さない） */
function createRun(data: CfdInput | SketchFlowInput | null): CfdRun | null {
	if (data == null || typeof data !== 'object') return null;
	if (data.kind === 'sketch') {
		const sketch = validSketchFlow(data);
		return sketch != null ? createSketchRun(sketch) : null;
	}
	const input = parseCfd(cfdSource(data));
	return input != null ? createCfdRun(input) : null;
}

onmessage = (event: MessageEvent<CfdInput | SketchFlowInput>) => {
	const run = createRun(event.data);
	if (run == null) {
		self.postMessage({ type: 'done', result: 'invalid' });
		return;
	}
	send('info', run.snapshot(), { info: run.info });
	const start = Date.now();
	for (;;) {
		const r = run.advance(100, () => Date.now());
		send('frame', run.snapshot());
		if (r !== 'running') {
			self.postMessage({ type: 'done', result: r });
			return;
		}
		if (Date.now() - start > CFD_MAX_MS) {
			self.postMessage({ type: 'done', result: 'timeout' });
			return;
		}
	}
};
