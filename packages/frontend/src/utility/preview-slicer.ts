/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付のプレビューを区切って読むための時計（Mech-Misskey で追加。mech.16）

/** 1 回に続けて読む時間の目安 [ms]。超えたら画面に返す */
export const PREVIEW_CHUNK_MS = 30;
/** 読むのにかけてよい時間の合計 [ms]（画面に返している間は数えない） */
export const PREVIEW_TIME_LIMIT_MS = 10000;

/** 閉じるなどで途中でやめた */
export class PreviewAbortError extends Error {
	constructor() {
		super('aborted');
	}
}

/** 時間の上限を超えた */
export class PreviewTimeoutError extends Error {
	constructor() {
		super('took too long');
	}
}

export type SlicerOptions = {
	signal?: AbortSignal;
	/** 進み具合（0〜1）。画面に返すたびに呼ぶ */
	onProgress?: (ratio: number) => void;
	chunkMs?: number;
	timeLimitMs?: number;
	/** 画面に返す（試験で差し替える）。既定は setTimeout(0) */
	yieldFn?: () => Promise<void>;
	/** 時刻 [ms]（試験で差し替える）。既定は performance.now */
	now?: () => number;
};

/**
 * 重い処理を区切る。`if (slicer.due()) await slicer.pause();` を繰り返しの中に置く。
 * due は時計を読むので、軽い処理では何百回かに 1 回だけ呼ぶ
 */
export class FileSlicer {
	private started: number;
	private busy = 0;
	private readonly chunkMs: number;
	private readonly limitMs: number;
	private readonly now: () => number;
	private readonly yieldFn: () => Promise<void>;

	constructor(private readonly opts: SlicerOptions = {}) {
		this.chunkMs = opts.chunkMs ?? PREVIEW_CHUNK_MS;
		this.limitMs = opts.timeLimitMs ?? PREVIEW_TIME_LIMIT_MS;
		this.now = opts.now ?? (() => performance.now());
		// requestAnimationFrame は裏のタブで止まるので、setTimeout で返す
		this.yieldFn = opts.yieldFn ?? (() => new Promise(resolve => window.setTimeout(resolve, 0)));
		this.checkAbort();
		this.started = this.now();
	}

	due(): boolean {
		return this.now() - this.started > this.chunkMs;
	}

	/** 画面に返す。止められていれば PreviewAbortError、時間の上限を超えていれば PreviewTimeoutError */
	async pause(progress?: number): Promise<void> {
		this.busy += this.now() - this.started;
		this.checkAbort();
		if (this.busy > this.limitMs) throw new PreviewTimeoutError();
		if (progress != null) this.opts.onProgress?.(Math.min(1, Math.max(0, progress)));
		await this.yieldFn();
		this.checkAbort();
		this.started = this.now();
	}

	private checkAbort(): void {
		if (this.opts.signal?.aborted) throw new PreviewAbortError();
	}
}
