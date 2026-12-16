/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工房の衝突の題材の結果を短い動画にする（Mech-Misskey で追加。mech.9）。依存を足さず、ブラウザの MediaRecorder を使う。
// 計算中に決まったシミュレーション時刻ごとに記録したコマ（最大 FRAME_MAX）を、決まった fps で描き直して録る（計算の速さの揺れは入らない）。
// WebM（VP9・VP8）を先に、だめなら MP4 を試し、どちらも無ければ書き出さない。
// MediaRecorder の WebM には長さ（Duration）が入らないことがあるので、録ったあとに Info に自前で書き足す（SeekHead があるときなど、書き足せない形なら触らない）

import { drawFrame, sceneSize } from '@/utility/sph-draw.js';
import type { SphOverlay } from '@/utility/sph-draw.js';
import type { SphColorBy } from '@/utility/sph-draw.js';
import type { ImpactFrame, ImpactView } from '@/utility/sph-impact-common.js';

export const VIDEO_FPS = 24;
/** 横の大きさの上限 [px] */
export const VIDEO_MAX_W = 720;
export const VIDEO_BITS = 2_500_000;
/** できた動画の大きさの上限 [byte]（越えたら上げない） */
export const VIDEO_MAX_BYTES = 6 * 1024 * 1024;
/** 長さの上限 [s] */
export const VIDEO_MAX_SECONDS = 20;
/** 最後のコマを止めて見せる長さ [コマ] */
const HOLD_FRAMES = 12;

const MIME_CANDIDATES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'] as const;

/** 書き出せる形式（無ければ null。そのときはボタンを出さない） */
export function pickVideoMime(): string | null {
	if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined') return null;
	if (typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
	for (const m of MIME_CANDIDATES) {
		try {
			if (MediaRecorder.isTypeSupported(m)) return m;
		} catch {
			// 調べられなければ次
		}
	}
	return null;
}

export function videoExtension(mime: string): 'webm' | 'mp4' {
	return mime.startsWith('video/mp4') ? 'mp4' : 'webm';
}

/** 動画に使うコマの数（長さの上限に収める） */
export function videoFrameCount(frames: number): number {
	return Math.min(frames, VIDEO_MAX_SECONDS * VIDEO_FPS - HOLD_FRAMES);
}

export type RecordOptions = {
	mime: string;
	view: ImpactView;
	dx: number;
	/** 左上に出す文字（コマの時刻から作る） */
	label: (t: number) => string;
	/** 何で塗るか（sph-draw の DrawOptions と同じ） */
	colorBy?: SphColorBy;
	/** 色の帯の題（物差しと色の帯を動画にも描く） */
	colorTitle?: string;
	/** 色ごとの凡例（相の色・破断の色。画面では HTML で出しているもの） */
	legend?: SphOverlay['legend'];
	onProgress?: (done: number, all: number) => void;
	/** 止めたら true を返す */
	cancelled?: () => boolean;
};

function sleep(ms: number): Promise<void> {
	return new Promise(resolve => window.setTimeout(resolve, ms));
}

/**
 * コマを描き直して録る。止めたとき・録れなかったときは null、ほかのタブに移ったときは 'hidden'
 * （裏のタブではブラウザがコマの間隔を延ばし、動画の時刻が実時間で伸びるので、録り直してもらう）
 */
export async function recordFrames(frames: ImpactFrame[], o: RecordOptions): Promise<Blob | 'hidden' | null> {
	const count = videoFrameCount(frames.length);
	if (count === 0) return null;
	const fit = sceneSize(o.view, VIDEO_MAX_W, VIDEO_MAX_W);
	// 符号化の都合で縦横を偶数に
	const w = fit.w + (fit.w % 2);
	const h = fit.h + (fit.h % 2);
	const canvas = window.document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	if (ctx == null) return null;
	const stream = canvas.captureStream(0);
	const track = stream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
	if (track == null) return null;
	const size = { w: fit.w, h: fit.h, scale: fit.scale };
	const paint = (f: ImpactFrame) => {
		ctx.fillStyle = '#101418';
		ctx.fillRect(0, 0, w, h);
		drawFrame(ctx, o.view, o.dx, f, size, { background: '#101418', clampColor: '#5a6068', colorBy: o.colorBy, overlay: o.colorTitle != null ? { fg: '#ffffff', title: o.colorTitle, legend: o.legend } : undefined });
		ctx.fillStyle = '#ffffff';
		ctx.font = `${Math.max(12, Math.round(h / 28))}px sans-serif`;
		ctx.textBaseline = 'top';
		ctx.fillText(o.label(f.t), 8, 8);
		track.requestFrame?.();
	};
	let recorder: MediaRecorder;
	try {
		recorder = new MediaRecorder(stream, { mimeType: o.mime, videoBitsPerSecond: VIDEO_BITS });
	} catch {
		track.stop();
		return null;
	}
	const chunks: Blob[] = [];
	recorder.ondataavailable = ev => {
		if (ev.data.size > 0) chunks.push(ev.data);
	};
	const stopped = new Promise<void>(resolve => {
		recorder.onstop = () => resolve();
	});
	const frameMs = 1000 / VIDEO_FPS;
	// 最初のコマを描いてから録り始める
	paint(frames[0]);
	recorder.start(1000);
	const t0 = performance.now();
	let aborted = false;
	let hidden = false;
	for (let k = 0; k < count + HOLD_FRAMES; k++) {
		if (o.cancelled?.() === true) {
			aborted = true;
			break;
		}
		if (window.document.visibilityState === 'hidden') {
			hidden = true;
			break;
		}
		paint(frames[Math.min(k, count - 1)]);
		o.onProgress?.(Math.min(k + 1, count), count);
		// 実時間でコマの間隔を空ける（遅れたら詰める）
		const wait = t0 + (k + 1) * frameMs - performance.now();
		await sleep(Math.max(0, wait));
	}
	// 長さの情報は、録った実時間から書く（遅れて詰めたコマがあっても中身と合う）
	const elapsed = performance.now() - t0;
	recorder.stop();
	await stopped;
	track.stop();
	if (aborted) return null;
	if (hidden) return 'hidden';
	const blob = new Blob(chunks, { type: o.mime.split(';')[0] });
	if (videoExtension(o.mime) !== 'webm') return blob;
	const ms = Math.max(elapsed, (count + HOLD_FRAMES) * frameMs);
	const fixed = fixWebmDuration(new Uint8Array(await blob.arrayBuffer()), ms);
	return fixed != null ? new Blob([fixed.buffer as ArrayBuffer], { type: 'video/webm' }) : blob;
}

// ---- WebM（EBML）の長さの書き足し ----

const ID_EBML = 0x1A45DFA3;
const ID_SEGMENT = 0x18538067;
const ID_SEEKHEAD = 0x114D9B74;
const ID_INFO = 0x1549A966;
const ID_CLUSTER = 0x1F43B675;
const ID_TIMECODESCALE = 0x2AD7B1;
const ID_DURATION = 0x4489;

type Vint = { value: number; len: number; unknown: boolean };

/** 要素の ID（印のビットを残したまま）。読めなければ null */
function readId(b: Uint8Array, at: number): { id: number; len: number } | null {
	if (at >= b.length) return null;
	const first = b[at];
	let len = 1;
	while (len <= 4 && (first & (0x80 >> (len - 1))) === 0) len++;
	if (len > 4 || at + len > b.length) return null;
	let id = 0;
	for (let k = 0; k < len; k++) id = id * 256 + b[at + k];
	return { id, len };
}

/** 大きさ（可変長の整数）。全部 1 は「大きさ不明」 */
function readSize(b: Uint8Array, at: number): Vint | null {
	if (at >= b.length) return null;
	const first = b[at];
	let len = 1;
	while (len <= 8 && (first & (0x80 >> (len - 1))) === 0) len++;
	if (len > 8 || at + len > b.length) return null;
	let value = first & (0xFF >> len);
	let allOnes = value === (0xFF >> len);
	for (let k = 1; k < len; k++) {
		value = value * 256 + b[at + k];
		if (b[at + k] !== 0xFF) allOnes = false;
	}
	return { value, len, unknown: allOnes };
}

/** value を len バイトの大きさにする（入らなければ null） */
function encodeSize(value: number, len: number): Uint8Array | null {
	if (len < 1 || len > 8 || value >= 2 ** (7 * len) - 1) return null;
	const out = new Uint8Array(len);
	let v = value;
	for (let k = len - 1; k >= 0; k--) {
		out[k] = v % 256;
		v = Math.floor(v / 256);
	}
	out[0] |= 0x80 >> (len - 1);
	return out;
}

function readUint(b: Uint8Array, at: number, len: number): number {
	let v = 0;
	for (let k = 0; k < len; k++) v = v * 256 + b[at + k];
	return v;
}

/**
 * WebM の Info に長さ（Duration、float64）を書き足した写しを返す。もうあれば書き換える。
 * 形が想定と違うとき（SeekHead がある、Info が見つからない、大きさが入らない）は null（呼ぶ側は元のまま使う）
 */
export function fixWebmDuration(b: Uint8Array, durationMs: number): Uint8Array | null {
	if (!(durationMs > 0) || !Number.isFinite(durationMs)) return null;
	const head = readId(b, 0);
	if (head == null || head.id !== ID_EBML) return null;
	const headSize = readSize(b, head.len);
	if (headSize == null || headSize.unknown) return null;
	const segAt = head.len + headSize.len + headSize.value;
	const seg = readId(b, segAt);
	if (seg == null || seg.id !== ID_SEGMENT) return null;
	const segSize = readSize(b, segAt + seg.len);
	if (segSize == null) return null;
	const segData = segAt + seg.len + segSize.len;
	const segEnd = segSize.unknown ? b.length : Math.min(b.length, segData + segSize.value);
	let at = segData;
	while (at < segEnd) {
		const el = readId(b, at);
		if (el == null) return null;
		const size = readSize(b, at + el.len);
		if (size == null) return null;
		if (el.id === ID_SEEKHEAD || el.id === ID_CLUSTER) return null;
		const dataAt = at + el.len + size.len;
		if (el.id !== ID_INFO) {
			if (size.unknown) return null;
			at = dataAt + size.value;
			continue;
		}
		if (size.unknown || dataAt + size.value > b.length) return null;
		// Info の中を見る
		let scale = 1_000_000;
		let durAt = -1;
		let durLen = 0;
		let p = dataAt;
		const end = dataAt + size.value;
		while (p < end) {
			const c = readId(b, p);
			if (c == null) return null;
			const cs = readSize(b, p + c.len);
			if (cs == null || cs.unknown) return null;
			const cd = p + c.len + cs.len;
			if (c.id === ID_TIMECODESCALE && cs.value >= 1 && cs.value <= 8) scale = readUint(b, cd, cs.value);
			if (c.id === ID_DURATION) {
				durAt = cd;
				durLen = cs.value;
			}
			p = cd + cs.value;
		}
		if (p !== end || !(scale > 0)) return null;
		const value = durationMs * 1e6 / scale;
		if (durAt >= 0) {
			// もうある: 同じ大きさのまま書き換える
			const out = b.slice();
			const view = new DataView(out.buffer, out.byteOffset + durAt, durLen);
			if (durLen === 8) view.setFloat64(0, value);
			else if (durLen === 4) view.setFloat32(0, value);
			else return null;
			return out;
		}
		const elem = new Uint8Array(11);
		elem[0] = 0x44; elem[1] = 0x89; elem[2] = 0x88;
		new DataView(elem.buffer).setFloat64(3, value);
		const newInfoSize = encodeSize(size.value + elem.length, size.len) ?? encodeSize(size.value + elem.length, 8);
		if (newInfoSize == null) return null;
		const delta = elem.length + newInfoSize.length - size.len;
		let newSegSize: Uint8Array | null = null;
		if (!segSize.unknown) {
			newSegSize = encodeSize(segSize.value + delta, segSize.len);
			if (newSegSize == null) return null;
		}
		const out = new Uint8Array(b.length + delta);
		let o = 0;
		const put = (src: Uint8Array) => {
			out.set(src, o);
			o += src.length;
		};
		// EBML の頭と Segment の ID
		put(b.subarray(0, segAt + seg.len));
		put(newSegSize ?? b.subarray(segAt + seg.len, segData));
		// Segment の中の Info の前まで、Info の ID、新しい大きさ、Info の中身、Duration、残り
		put(b.subarray(segData, at + el.len));
		put(newInfoSize);
		put(b.subarray(dataAt, end));
		put(elem);
		put(b.subarray(end));
		return out;
	}
	return null;
}
