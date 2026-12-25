/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の図面（.dxf と Gerber）を見る部分のうち、2 つで共通のもの（Mech-Misskey で追加。mech.16）。
// 判定・上限・区切って読む処理。添付の一覧（MkMediaList.vue）が判定のために読むので、読み取りの芯（dxf.ts・gerber.ts）はここから引かない

/** DXF の大きさの上限 [byte] */
export const DXF_MAX_BYTES = 8 * 1024 * 1024;
/** Gerber の大きさの上限 [byte] */
export const GERBER_MAX_BYTES = 4 * 1024 * 1024;
/** 読むのにかけてよい時間の合計 [ms] */
export const DRAWING_TIME_LIMIT_MS = 10000;
/** 1 回に続けて読む時間の目安 [ms]。超えたら画面に返す */
export const DRAWING_CHUNK_MS = 30;
/** 先頭の何バイトを見てテキストかを決めるか */
export const DRAWING_SNIFF_BYTES = 8192;

const GERBER_EXT_RE = /\.(?:gbr|ger|gtl|gbl|gts|gbs|gto|gbo|gko|gm1)$/i;
const DXF_TYPES = new Set(['image/vnd.dxf', 'image/x-dxf', 'application/dxf', 'application/x-dxf', 'drawing/x-dxf']);
const GERBER_TYPES = new Set(['application/vnd.gerber', 'application/x-gerber']);

type FileLike = { type: string; name: string };

function mimeOf(file: FileLike): string {
	return file.type.split(';')[0].trim().toLowerCase();
}

function isPlainType(type: string): boolean {
	return type === '' || type === 'application/octet-stream' || type.startsWith('text/');
}

/** 添付が DXF か。名前が .dxf で、種類が DXF のものか、テキスト・不明のときだけ */
export function isDxfFile(file: FileLike): boolean {
	const type = mimeOf(file);
	return /\.dxf$/i.test(file.name) && (DXF_TYPES.has(type) || isPlainType(type));
}

/** 添付が Gerber か。名前の拡張子が基板の層のもので、種類が Gerber のものか、テキスト・不明のときだけ */
export function isGerberFile(file: FileLike): boolean {
	const type = mimeOf(file);
	return GERBER_EXT_RE.test(file.name) && (GERBER_TYPES.has(type) || isPlainType(type));
}

export class DrawingBinaryError extends Error {
	constructor() {
		super('not a text drawing');
	}
}

export class DrawingTimeoutError extends Error {
	constructor() {
		super('drawing took too long to read');
	}
}

/** 先頭に NUL があれば（バイナリの DXF や、ほかの種類のファイル）DrawingBinaryError */
export function checkDrawingText(data: Uint8Array): void {
	if (data.subarray(0, DRAWING_SNIFF_BYTES).includes(0)) throw new DrawingBinaryError();
}

/** 少しずつ進む処理。yield で進み具合（0〜1）を渡し、時間の上限を過ぎたら true を受け取る */
export type Stepper<T> = Generator<number, T, boolean>;

export type StepOptions = {
	signal?: AbortSignal;
	onProgress?: (ratio: number) => void;
	chunkMs?: number;
	timeLimitMs?: number;
	/** 画面に返す（試験で差し替える） */
	yieldFn?: () => Promise<void>;
	/** 時刻 [ms]（試験で差し替える） */
	now?: () => number;
};

function defaultYield(): Promise<void> {
	// requestAnimationFrame は裏のタブで止まるので、setTimeout で返す
	return new Promise(resolve => window.setTimeout(resolve, 0));
}

/**
 * Stepper を、chunkMs ごとに画面に返しながら終わりまで進める。signal で止めたら null。
 * 使った時間（返している間は数えない）の合計が timeLimitMs を超えたら、Stepper に知らせる。
 * 知らせたあとも同じだけ掛かって終わらなければ DrawingTimeoutError
 */
export async function runStepper<T>(gen: Stepper<T>, opts: StepOptions = {}): Promise<T | null> {
	const chunkMs = opts.chunkMs ?? DRAWING_CHUNK_MS;
	const limit = opts.timeLimitMs ?? DRAWING_TIME_LIMIT_MS;
	const yieldFn = opts.yieldFn ?? defaultYield;
	const now = opts.now ?? (() => performance.now());
	let busy = 0;
	for (;;) {
		if (opts.signal?.aborted) return null;
		const t0 = now();
		let t = t0;
		let ratio = 0;
		do {
			const r = gen.next(busy + (t - t0) > limit);
			if (r.done) {
				if (opts.signal?.aborted) return null;
				opts.onProgress?.(1);
				return r.value;
			}
			ratio = r.value;
			t = now();
			if (busy + (t - t0) > limit * 2) throw new DrawingTimeoutError();
		} while (t - t0 < chunkMs);
		busy += t - t0;
		opts.onProgress?.(ratio);
		await yieldFn();
	}
}

/** 伸ばせる Float64Array */
export class NumberList {
	private a = new Float64Array(64);
	public length = 0;

	private reserve(n: number): void {
		if (this.length + n <= this.a.length) return;
		const next = new Float64Array(Math.max(this.a.length * 2, this.length + n));
		next.set(this.a.subarray(0, this.length));
		this.a = next;
	}

	public push(...v: number[]): void {
		this.reserve(v.length);
		for (let i = 0; i < v.length; i++) this.a[this.length++] = v[i];
	}

	public toArray(): Float64Array {
		return this.a.slice(0, this.length);
	}
}

/** 平面のアフィン変換。x' = a x + c y + e、y' = b x + d y + f */
export type Affine = readonly [number, number, number, number, number, number];

export const IDENTITY: Affine = [1, 0, 0, 1, 0, 0];

/** m のあとに k を掛ける（先に k、次に m） */
export function multiply(m: Affine, k: Affine): Affine {
	return [
		m[0] * k[0] + m[2] * k[1],
		m[1] * k[0] + m[3] * k[1],
		m[0] * k[2] + m[2] * k[3],
		m[1] * k[2] + m[3] * k[3],
		m[0] * k[4] + m[2] * k[5] + m[4],
		m[1] * k[4] + m[3] * k[5] + m[5],
	];
}

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

export function emptyBounds(): Bounds {
	return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

export function extendBounds(b: Bounds, x: number, y: number, r = 0): void {
	if (x - r < b.minX) b.minX = x - r;
	if (x + r > b.maxX) b.maxX = x + r;
	if (y - r < b.minY) b.minY = y - r;
	if (y + r > b.maxY) b.maxY = y + r;
}

export function unionBounds(list: Iterable<Bounds>): Bounds {
	const b = emptyBounds();
	for (const k of list) {
		if (k.minX > k.maxX) continue;
		extendBounds(b, k.minX, k.minY);
		extendBounds(b, k.maxX, k.maxY);
	}
	return b;
}
