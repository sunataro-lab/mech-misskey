/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の G コード（.nc・.gcode・.ngc・.tap）を 3D で見る部分のうち、three.js を使わないもの（Mech-Misskey で追加。mech.14）。
// 判定・上限・先頭のバイナリの確かめ・区切って読む処理。描くのは gcode-viewer.ts、部品は MkMediaGcode.vue

// 添付の一覧（MkMediaList.vue）が isGcodeFile のために読むので、G コードの芯（gcode.ts）は読むときに動的 import する
import type { GcodeMove, GcodeResult } from '@/utility/gcode.js';

/** 読むファイルの大きさの上限 [byte] */
export const GCODE_FILE_MAX_BYTES = 4 * 1024 * 1024;
/** 円弧を折れ線にした後の線分の数の上限 */
export const GCODE_FILE_MAX_SEGMENTS = 200000;
/** 読むのにかけてよい時間の合計 [ms]。超えたら止めて、そこまでを描く */
export const GCODE_FILE_TIME_LIMIT_MS = 10000;
/** 1 回に続けて読む行の数（そのあと画面に返す） */
export const GCODE_FILE_CHUNK_LINES = 2000;
/** 1 回に続けて読む時間の目安 [ms]。行が重くても、これを超えたら画面に返す */
export const GCODE_FILE_CHUNK_MS = 30;
/** 先頭の何バイトを見てバイナリかを決めるか */
export const GCODE_FILE_SNIFF_BYTES = 8192;
/** 早送りの速さ [mm/min]（MFM の既定 GCODE_DEFAULT_RAPID と同じ。機械ごとに違う） */
export const GCODE_FILE_RAPID = 5000;

const GCODE_EXT_RE = /\.(?:nc|gcode|ngc|tap)$/i;

/**
 * 添付が G コードか。拡張子が .nc・.gcode・.ngc・.tap で、種類が application/octet-stream・text/plain・text/*・空のときだけ。
 * サーバーは種類を決めないので（ほとんど octet-stream か text/plain）拡張子で見る。ほかの種類（application/x-netcdf など）は G コードと見ない
 */
export function isGcodeFile(file: { type: string; name: string }): boolean {
	const type = file.type.split(';')[0].trim().toLowerCase();
	if (type !== 'application/octet-stream' && type !== '' && !type.startsWith('text/')) return false;
	return GCODE_EXT_RE.test(file.name);
}

export class GcodeBinaryError extends Error {
	constructor(public reason: 'nul' | 'magic' | 'control') {
		super(`not a text G-code: ${reason}`);
	}
}

/** バイナリのファイルの頭（.nc は NetCDF、HDF5 にも使われる） */
const MAGICS: number[][] = [
	[0x43, 0x44, 0x46, 0x01], // CDF\x01（NetCDF classic）
	[0x43, 0x44, 0x46, 0x02], // CDF\x02（NetCDF 64-bit offset）
	[0x43, 0x44, 0x46, 0x05], // CDF\x05（NetCDF 64-bit data）
	[0x89, 0x48, 0x44, 0x46], // \x89HDF（NetCDF-4 / HDF5）
];

/** 制御文字の割合の上限。紙テープの名残の DC2・DC4 などが少しあるのは許す */
const CONTROL_RATIO_MAX = 0.01;

/**
 * 先頭の GCODE_FILE_SNIFF_BYTES バイトを見て、テキストファイルでなければ GcodeBinaryError。
 * NUL が 1 つでもある・NetCDF などの頭で始まる・タブ・改行・改ページ・EOF（0x1A）以外の制御文字が多い、のどれか
 */
export function checkGcodeText(data: ArrayBuffer | Uint8Array): void {
	const all = data instanceof Uint8Array ? data : new Uint8Array(data);
	const head = all.subarray(0, Math.min(all.length, GCODE_FILE_SNIFF_BYTES));
	for (const m of MAGICS) {
		if (head.length >= m.length && m.every((b, i) => head[i] === b)) throw new GcodeBinaryError('magic');
	}
	let control = 0;
	for (let i = 0; i < head.length; i++) {
		const b = head[i];
		if (b === 0) throw new GcodeBinaryError('nul');
		if ((b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0b && b !== 0x0c && b !== 0x0d && b !== 0x1a) || b === 0x7f) control++;
	}
	if (head.length > 0 && control / head.length > CONTROL_RATIO_MAX) throw new GcodeBinaryError('control');
}

/**
 * バイト列を文字にする。UTF-8 として読み、読めないバイトは置き換え文字にする（コメントの中の Shift_JIS など）。
 * 読む処理はコメントを除いてから語を見るので、コメントの中の読めない字は問題にならない。先頭の BOM は除く
 */
export function decodeGcode(data: ArrayBuffer | Uint8Array): string {
	return new TextDecoder('utf-8', { fatal: false }).decode(data);
}

export type GcodeFileRead = {
	result: GcodeResult;
	/** 動きの一覧（keepMoves が false なら空） */
	moves: readonly GcodeMove[];
	/** 時間の上限で止めた */
	timedOut: boolean;
	/** 読んだ最後の行の番号 */
	lastLine: number;
	/** 全部の行の数 */
	totalLines: number;
};

export type GcodeFileReadOptions = {
	rapid?: number;
	maxSegments?: number;
	chunkLines?: number;
	chunkMs?: number;
	timeLimitMs?: number;
	signal?: AbortSignal;
	/** 進み具合（0〜1） */
	onProgress?: (ratio: number) => void;
	/** 画面に返す（試験で差し替える）。既定は setTimeout(0) */
	yieldFn?: () => Promise<void>;
	/** 時刻 [ms]（試験で差し替える）。既定は performance.now */
	now?: () => number;
	/** 動きの一覧を作るか（既定は作る）。再生しない添付では false にして、大きな一覧を持たない */
	keepMoves?: boolean;
};

function defaultYield(): Promise<void> {
	// requestAnimationFrame は裏のタブで止まるので、setTimeout で返す
	return new Promise(resolve => window.setTimeout(resolve, 0));
}

/**
 * G コードを区切って読む（主スレッドを長く止めないため）。chunkLines 行か chunkMs ミリ秒ごとに画面に返す。
 * 読むのにかけた時間（返している間は数えない）の合計が timeLimitMs を超えたら止めて、そこまでを返す。
 * 行の番号と止め方は interpretGcode と同じ（止める命令・上限・M2/M30 で終わる）。signal で止めたら null
 */
export async function readGcodeChunked(text: string, opts: GcodeFileReadOptions = {}): Promise<GcodeFileRead | null> {
	const chunkLines = Math.max(1, Math.floor(opts.chunkLines ?? GCODE_FILE_CHUNK_LINES));
	const chunkMs = opts.chunkMs ?? GCODE_FILE_CHUNK_MS;
	const timeLimit = opts.timeLimitMs ?? GCODE_FILE_TIME_LIMIT_MS;
	const yieldFn = opts.yieldFn ?? defaultYield;
	const now = opts.now ?? (() => performance.now());
	const { GcodeInterpreter, gcodeLines } = await import('@/utility/gcode.js');
	if (opts.signal?.aborted) return null;
	const interp = new GcodeInterpreter({
		rapid: opts.rapid ?? GCODE_FILE_RAPID,
		maxSegments: opts.maxSegments ?? GCODE_FILE_MAX_SEGMENTS,
		keepMoves: opts.keepMoves ?? true,
	});
	const lines = gcodeLines(text);
	const total = lines.length;
	let busy = 0;
	let timedOut = false;
	let lastLine = 0;
	let i = 0;
	outer: while (i < total) {
		if (opts.signal?.aborted) return null;
		const t0 = now();
		const end = Math.min(total, i + chunkLines);
		for (; i < end; i++) {
			lastLine = i + 1;
			if (interp.line(lines[i], i + 1) !== 'ok' || interp.finished) {
				i = total;
				break outer;
			}
			// 重い行（大きな円弧が続くなど）でも長く止めないよう、毎行の後に時間でも区切る。
			// 1 行は GCODE_MAX_LINE_LENGTH 字までで、線分も 1 行で数万本までなので、行の途中で長く止まることはない
			if (now() - t0 > chunkMs) {
				i++;
				break;
			}
		}
		busy += now() - t0;
		if (busy > timeLimit) {
			timedOut = i < total;
			break;
		}
		if (i < total) {
			opts.onProgress?.(i / total);
			await yieldFn();
		}
	}
	if (opts.signal?.aborted) return null;
	opts.onProgress?.(1);
	return { result: interp.result(), moves: interp.moves(), timedOut, lastLine, totalLines: total };
}
