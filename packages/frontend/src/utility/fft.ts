/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[fft …]: 信号のスペクトル（Mech-Misskey で追加。mech.5）。
// 信号は t（秒）の式か、本文に並べた数（data=）。窓を掛けて基数 2 の FFT をし、片側の振幅スペクトルを出す。
// 振幅は窓のコヒーレントゲインで割り、ビンの真ん中の正弦波なら振幅がそのまま出る

import { ExprError, compileExpr, finiteNumber, parseExpr, restoreAsterisks, splitKeyValues } from '@/utility/mech-expr.js';

export type WindowKind = 'rect' | 'hann' | 'hamming' | 'blackman' | 'flattop';
export const WINDOWS: WindowKind[] = ['rect', 'hann', 'hamming', 'blackman', 'flattop'];

export const FFT_MAX_POINTS = 4096;
const FFT_MIN_POINTS = 16;

export type FftParams = {
	/** 式（data のときは null） */
	expr: string | null;
	data: number[] | null;
	/** 標本化の周波数 [Hz] */
	fs: number;
	/** 点の数（2 のべき） */
	n: number;
	window: WindowKind;
	/** 縦軸を dB にする */
	db: boolean;
};

/** `sin(2*pi*50*t)+0.5*sin(2*pi*120*t) fs=1000 n=1024 win=hann`、`data=0,1,0,-1 fs=4` */
export function parseFft(src: string): FftParams | null {
	const { kv, rest } = splitKeyValues(restoreAsterisks(src));
	const fs = finiteNumber(kv.get('fs') ?? '1000');
	if (fs == null || !(fs > 0) || fs > 1e9) return null;
	const win = (kv.get('win') ?? kv.get('window') ?? 'hann').toLowerCase();
	if (!(WINDOWS as string[]).includes(win)) return null;
	const db = rest.includes('db') || kv.get('db') === '1';
	const words = rest.filter(w => w !== 'db');
	let data: number[] | null = null;
	let expr: string | null = null;
	if (kv.has('data')) {
		if (words.length > 0) return null;
		const values = (kv.get('data') as string).split(',').filter(s => s !== '').map(finiteNumber);
		if (values.length < 2 || values.length > FFT_MAX_POINTS || values.some(v => v == null || Math.abs(v) > 1e12)) return null;
		data = values as number[];
	} else {
		if (words.length === 0) return null;
		// 式の中に空白を書いてもよい（key=value でない語をつなぐ）
		expr = words.join(' ');
	}
	let n: number;
	if (kv.has('n')) {
		const nv = finiteNumber(kv.get('n'));
		if (nv == null || !Number.isInteger(nv) || nv < FFT_MIN_POINTS || nv > FFT_MAX_POINTS || (nv & (nv - 1)) !== 0) return null;
		n = nv;
	} else if (data != null) {
		n = Math.max(FFT_MIN_POINTS, 2 ** Math.ceil(Math.log2(data.length)));
	} else {
		n = 1024;
	}
	return { expr, data, fs, n, window: win as WindowKind, db };
}

export function windowValues(kind: WindowKind, n: number): Float64Array {
	const w = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		const x = 2 * Math.PI * i / n;
		switch (kind) {
			case 'rect': w[i] = 1; break;
			case 'hann': w[i] = 0.5 - 0.5 * Math.cos(x); break;
			case 'hamming': w[i] = 0.54 - 0.46 * Math.cos(x); break;
			case 'blackman': w[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x); break;
			// よく使われる 5 項の flat top
			case 'flattop': w[i] = 0.21557895 - 0.41663158 * Math.cos(x) + 0.277263158 * Math.cos(2 * x) - 0.083578947 * Math.cos(3 * x) + 0.006947368 * Math.cos(4 * x); break;
		}
	}
	return w;
}

/** その場で書き換える基数 2 の FFT（re, im の長さは 2 のべき） */
export function fftInPlace(re: Float64Array, im: Float64Array): void {
	const n = re.length;
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			[re[i], re[j]] = [re[j], re[i]];
			[im[i], im[j]] = [im[j], im[i]];
		}
	}
	for (let len = 2; len <= n; len <<= 1) {
		const ang = -2 * Math.PI / len;
		const wr = Math.cos(ang);
		const wi = Math.sin(ang);
		for (let i = 0; i < n; i += len) {
			let cr = 1;
			let ci = 0;
			for (let k = 0; k < len / 2; k++) {
				const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
				const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
				re[i + k + len / 2] = re[i + k] - ar;
				im[i + k + len / 2] = im[i + k] - ai;
				re[i + k] += ar;
				im[i + k] += ai;
				const t = cr * wr - ci * wi;
				ci = cr * wi + ci * wr;
				cr = t;
			}
		}
	}
}

export type FftResult = {
	signal: [number, number][];
	/** 周波数 [Hz] と振幅（db なら dB、最大を 0 dB） */
	spectrum: [number, number][];
	peaks: { f: number; amp: number }[];
	/** 周波数の刻み fs/n [Hz]（隣のビンとの間隔。値の長さが n より短いとき、見分けられる幅はこれより広い） */
	df: number;
	/** 計算に使った値の数（data= が n より長ければ先頭の n 個、短ければ全部で、残りは 0） */
	used: number;
	/** 平均（直流分） */
	mean: number;
};

export function computeFft(p: FftParams): FftResult {
	const n = p.n;
	const x = new Float64Array(n);
	// 値の長さ（data= が n より短いときは、窓を掛けたあとで 0 を足す）
	let len = n;
	if (p.data != null) {
		len = Math.min(n, p.data.length);
		for (let i = 0; i < len; i++) x[i] = p.data[i];
	} else {
		const f = compileExpr(parseExpr(p.expr as string, ['t']));
		for (let i = 0; i < n; i++) {
			const v = f({ t: i / p.fs });
			if (!Number.isFinite(v)) throw new ExprError('syntax');
			x[i] = v;
		}
	}
	// 窓と利得は値の長さで作る（0 を足した所には掛けない）
	const w = windowValues(p.window, len);
	let gain = 0;
	for (let i = 0; i < len; i++) gain += w[i];
	const re = new Float64Array(n);
	const im = new Float64Array(n);
	let mean = 0;
	for (let i = 0; i < len; i++) {
		re[i] = x[i] * w[i];
		mean += x[i];
	}
	mean /= len;
	fftInPlace(re, im);
	const df = p.fs / n;
	const amps: number[] = [];
	for (let k = 0; k <= n / 2; k++) {
		// 片側の振幅: |X| / Σw（両端の直流とナイキストは 2 倍しない）
		const mag = Math.hypot(re[k], im[k]) / gain;
		amps.push(k === 0 || k === n / 2 ? mag : 2 * mag);
	}
	// 山: 両隣より大きく、最大の 1 % 以上のものを大きい順に 3 つ
	const top = Math.max(...amps);
	const peaks = amps
		.map((a, k) => ({ f: k * df, amp: a, k }))
		.filter(({ k }) => k > 0 && k < amps.length - 1 && amps[k] >= amps[k - 1] && amps[k] > amps[k + 1] && amps[k] >= top * 0.01)
		.sort((a, b) => b.amp - a.amp)
		.slice(0, 3)
		.map(({ f, amp }) => ({ f, amp }));
	const floor = top * 1e-6;
	const spectrum: [number, number][] = amps.map((a, k) => [k * df, p.db ? 20 * Math.log10(Math.max(a, floor) / (top || 1)) : a]);
	// 信号の図は値の範囲だけを、512 点まで間引く
	const stride = Math.max(1, Math.floor(len / 512));
	const signal: [number, number][] = [];
	for (let i = 0; i < len; i += stride) signal.push([i / p.fs, x[i]]);
	return { signal, spectrum, peaks, df, used: len, mean };
}
