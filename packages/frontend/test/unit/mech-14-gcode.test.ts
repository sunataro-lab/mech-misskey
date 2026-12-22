/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// G コードの芯（utility/gcode.ts）と $[gcode …] の試験（Mech-Misskey 2026.12.0-mech.7）

import { describe, expect, test } from 'vitest';
import * as mfm from 'mfm-js';
import type { GcodeResult, Vec3 } from '@/utility/gcode.js';
import {
	GCODE_DEFAULT_RAPID,
	GCODE_MFM_MAX_LENGTH,
	GCODE_MFM_MAX_LINES,
	GCODE_MFM_MAX_SEGMENTS,
	GCODE_MAX_LINE_LENGTH,
	GcodeInterpreter,
	gcodeClock,
	gcodeExtent,
	gcodeLocate,
	gcodeRuns,
	gcodeStopReason,
	gcodeSummary,
	gcodeSyntaxReason,
	gcodeTimeline,
	interpretGcode,
	readGcodeMfm,
	runGcodeMfm,
	segmentAt,
} from '@/utility/gcode.js';

const OPTS = { rapid: 5000, maxSegments: 20000 };

/** 工房の一覧に載せる見本（親が mech-mfm-catalog.ts に写す） */
const EXAMPLE = '$[gcode rapid=5000\nG21 G90 G17 (50x40 R5)\nG0 Z5\nG0 X5 Y0\nG1 Z-1 F200\nG1 X45 F600\nG3 X50 Y5 R5\nG1 Y35\nG3 X45 Y40 R5\nG1 X5\nG3 X0 Y35 R5\nG1 Y5\nG3 X5 Y0 R5\nG0 Z5\nM30]';

function run(src: string): GcodeResult {
	return interpretGcode(src, OPTS);
}

/** 最後の点（切削と早送りのうち最後に描いたもの） */
function lastCut(r: GcodeResult): Vec3 {
	return segmentAt(r.cut, r.cut.length / 6 - 1)[1];
}

function close(a: Vec3, b: Vec3, eps = 1e-4) {
	for (let k = 0; k < 3; k++) expect(Math.abs(a[k] - b[k])).toBeLessThan(eps);
}

/** 切削の折れ線の点を全部 */
function cutPoints(r: GcodeResult): Vec3[] {
	const out: Vec3[] = [];
	for (let i = 0; i < r.cut.length / 6; i++) out.push(segmentAt(r.cut, i)[1]);
	return out;
}

describe('直線', () => {
	test('G0 と G1 の終点と長さ', () => {
		const r = run('G0 X10 Y0\nG1 X10 Y20 F100\nG1 Z-3');
		expect(r.rapidLength).toBeCloseTo(10, 6);
		expect(r.cutLength).toBeCloseTo(23, 6);
		close(lastCut(r), [10, 20, -3]);
		expect(r.rapid.length).toBe(6);
		expect(r.cut.length).toBe(12);
		expect(r.bounds).toEqual({ min: [10, 0, -3], max: [10, 20, 0] });
		expect(r.units).toBe('mm');
		expect(r.stoppedAt).toBeNull();
	});

	test('モーダルの行（座標だけ）は前の動きを続ける', () => {
		const r = run('G1 X10 F100\nY10\nX0');
		expect(r.cutLength).toBeCloseTo(30, 6);
		close(lastCut(r), [0, 10, 0]);
	});

	test('1 行に G が 2 つ、小文字、空白・先頭の 0', () => {
		const r = run('g90 g0 x 10\nG91 G01 X5 F100\nN30 G90 X0');
		expect(r.rapidLength).toBeCloseTo(10, 6);
		expect(r.cutLength).toBeCloseTo(20, 6);
		close(lastCut(r), [0, 0, 0]);
	});

	test('G91（増分）', () => {
		const r = run('G91\nG1 X10 F100\nX10 Y10\nZ-2');
		close(lastCut(r), [20, 10, -2]);
		expect(r.cutLength).toBeCloseTo(10 + Math.SQRT2 * 10 + 2, 6);
	});

	test('G20 は mm に直す（F も）', () => {
		const r = run('G20\nG1 X1 F10');
		expect(r.units).toBe('inch');
		close(lastCut(r), [25.4, 0, 0]);
		expect(r.cutLength).toBeCloseTo(25.4, 5);
		// 1 in を 10 in/min = 0.1 分
		expect(r.timeMin).toBeCloseTo(0.1, 6);
		const back = run('G20 G1 X1 F10\nG21 X30');
		expect(back.units).toBe('mm');
		close(lastCut(back), [30, 0, 0]);
	});

	test('注釈 ( ) と ;', () => {
		const r = run('(はじめ)\nG1 X10 (ここまで) F100 ; のこり G1 X99\n; 行全体\nG1 X(途中)20');
		close(lastCut(r), [20, 0, 0]);
		expect(r.notices).toEqual([]);
		const open = run('G1 X10 F100\nG1 X20 (閉じない');
		expect(open.stoppedAt).toBe(2);
		expect(open.notices[0]).toEqual({ line: 2, code: 'comment', kind: 'syntax' });
	});
});

describe('円弧', () => {
	test('G17 の I・J: 反時計回りの 4 分の 1 円', () => {
		// 中心 (0,0)、(10,0) → (0,10)
		const r = run('G0 X10\nG3 X0 Y10 I-10 J0 F100');
		close(lastCut(r), [0, 10, 0]);
		expect(r.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
		// 途中の点は第 1 象限
		for (const p of cutPoints(r)) {
			expect(Math.hypot(p[0], p[1])).toBeCloseTo(10, 3);
			expect(p[0]).toBeGreaterThanOrEqual(-1e-4);
			expect(p[1]).toBeGreaterThanOrEqual(-1e-4);
		}
	});

	test('G2 は同じ始点と終点で残りの 4 分の 3', () => {
		const r = run('G0 X10\nG2 X0 Y10 I-10 J0 F100');
		expect(r.cutLength).toBeCloseTo(Math.PI * 10 * 1.5, 6);
		expect(cutPoints(r).some(p => p[1] < -9)).toBe(true);
	});

	test('R: 正は 180° 以下、負は 180° を超える側', () => {
		const a = run('G0 X10\nG3 X0 Y10 R10 F100');
		expect(a.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
		expect(cutPoints(a).every(p => Math.hypot(p[0], p[1]) < 10 + 1e-3)).toBe(true);
		const b = run('G0 X10\nG3 X0 Y10 R-10 F100');
		expect(b.cutLength).toBeCloseTo(Math.PI * 10 * 1.5, 6);
		close(lastCut(b), [0, 10, 0]);
		// 中心は (10,10) なので、途中で X が 20 近くまで行く
		expect(Math.max(...cutPoints(b).map(p => p[0]))).toBeGreaterThan(19.9);
		const c = run('G0 X10\nG2 X0 Y10 R10 F100');
		// 時計回りの 90°: 中心 (10,10)
		expect(c.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
		expect(Math.min(...cutPoints(c).map(p => p[0]))).toBeGreaterThan(-1e-3);
		expect(cutPoints(c).every(p => Math.abs(Math.hypot(p[0] - 10, p[1] - 10) - 10) < 1e-3)).toBe(true);
	});

	test('半円（R ちょうど）と、届かない R', () => {
		const r = run('G2 X20 R10 F100');
		expect(r.cutLength).toBeCloseTo(Math.PI * 10, 6);
		// 時計回りに X 正へ: 中心 (10,0)、Y の正の側を通る
		expect(Math.max(...cutPoints(r).map(p => p[1]))).toBeGreaterThan(9.99);
		const far = run('G1 X1 F100\nG2 X30 R10');
		expect(far.stoppedAt).toBe(2);
		expect(gcodeSyntaxReason(far.notices[0].code).reason).toBe('arc');
	});

	test('全円（終点を省く）とつる巻き', () => {
		const full = run('G0 X10\nG2 I-10 F100');
		expect(full.cutLength).toBeCloseTo(2 * Math.PI * 10, 6);
		close(lastCut(full), [10, 0, 0]);
		const helix = run('G0 X10\nG3 X10 Y0 Z-6 I-10 F100');
		expect(helix.cutLength).toBeCloseTo(Math.hypot(2 * Math.PI * 10, 6), 6);
		close(lastCut(helix), [10, 0, -6]);
	});

	test('G90.1（中心を絶対）と G91.1（既定の増分）', () => {
		const inc = run('G0 X10 Y10\nG3 X0 Y20 I-10 J0 F100');
		close(lastCut(inc), [0, 20, 0]);
		expect(inc.cutLength).toBeCloseTo(Math.PI * 5, 6);
		const abs = run('G90.1\nG0 X10 Y10\nG3 X0 Y20 I0 J10 F100');
		close(lastCut(abs), [0, 20, 0]);
		expect(abs.cutLength).toBeCloseTo(Math.PI * 5, 6);
		// 絶対で片方を省くのは読めない
		expect(run('G90.1\nG0 X10\nG3 X0 Y10 I0 F100').stoppedAt).toBe(3);
		// G91.1 に戻す
		const back = run('G90.1\nG91.1\nG0 X10\nG3 X0 Y10 I-10 J0 F100');
		expect(back.cutLength).toBeCloseTo(Math.PI * 5, 6);
	});

	test('G18（XZ 平面）: +Y の側から見て G2 が時計回り。平面の座標は (Z, X)', () => {
		// 中心は原点。(X0, Z10) → (X10, Z0)。+Y から見ると Z が右・X が上なので、Z 軸から X 軸へは反時計回り（G3 で 90°）
		const g3 = run('G18\nG0 Z10\nG3 X10 Z0 I0 K-10 F100');
		expect(g3.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
		close(lastCut(g3), [10, 0, 0]);
		expect(cutPoints(g3).every(p => p[0] > -1e-3 && p[2] > -1e-3)).toBe(true);
		const g2 = run('G18\nG0 Z10\nG2 X10 Z0 I0 K-10 F100');
		expect(g2.cutLength).toBeCloseTo(Math.PI * 10 * 1.5, 6);
		expect(cutPoints(g2).some(p => p[0] < -9)).toBe(true);
		// G17 と同じ取り決めだと逆になる（この試験はそれを防ぐ）
		const g19 = run('G19\nG0 Y10\nG3 Y0 Z10 J-10 K0 F100');
		expect(g19.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
	});

	test('終点の半径が違いすぎる円弧は読めない', () => {
		const r = run('G0 X10\nG3 X0 Y12 I-10 J0 F100');
		expect(r.stoppedAt).toBe(2);
		// 0.005 mm 以内は通す
		expect(run('G0 X10\nG3 X0 Y10.004 I-10 J0 F100').stoppedAt).toBeNull();
	});
});

describe('読み飛ばす命令と止める命令', () => {
	test('読み飛ばして種類ごとに 1 回知らせる', () => {
		const r = run('%\nO1000\nG54\nT1 M6\nG43 H1\nM3 S1000 M8\nG0 X10\nG54\nG4 P1\nG1 X20 F100\nM9 M5\nG94 G64 G40\nG80\nG1 X30 E1.5\nM30\n%');
		expect(r.notices.map(n => n.code)).toEqual(['%', 'O', 'G54', 'M6', 'T', 'G43', 'M8', 'G4', 'M9', 'G94', 'G64', 'G40', 'G80', 'E']);
		expect(r.notices.every(n => n.kind === 'skipped')).toBe(true);
		expect(r.notices.find(n => n.code === 'G54')?.line).toBe(3);
		// G80 で動きの G が消えたあとも、G1 を書けば描く
		close(lastCut(r), [30, 0, 0]);
		expect(r.stoppedAt).toBeNull();
	});

	test('止める命令: そこまでを描き、行番号つき', () => {
		for (const [code, reason] of [['G41 D1', 'cutterComp'], ['G42', 'cutterComp'], ['G81 Z-5 R2', 'cycle'], ['G83 Z-5 R2 Q1', 'cycle'], ['G28', 'home'], ['G30', 'home'], ['G92 X0', 'offset'], ['G53 G0 Z0', 'machine']] as const) {
			const r = run(`G1 X10 F100\n${code}\nG1 X20`);
			expect(r.stoppedAt).toBe(2);
			expect(r.notices.at(-1)?.kind).toBe('stopped');
			expect(gcodeStopReason(r.notices.at(-1)!.code)).toBe(reason);
			close(lastCut(r), [10, 0, 0]);
		}
	});

	test('M2・M30 で終わり、そのあとは読まない', () => {
		const r = run('G1 X10 F100\nM30\nG1 X99 (読まない)');
		close(lastCut(r), [10, 0, 0]);
		expect(r.lines).toBe(2);
		expect(run('G1 X5 F100 M2\nX9').cutLength).toBeCloseTo(5, 6);
	});

	test('読めない行', () => {
		const cases: [string, string][] = [
			['G1 X[1+2]', 'expr'],
			['#1=5', 'var'],
			['o100 call', 'ocall'],
			['G0 G1 X1', 'group'],
			['G90 G91', 'group'],
			['G33 Z-1 K1', 'unsupported'],
			['G1.5 X1', 'unsupported'],
			['M98 P100', 'unsupported'],
			['G1 X1 X2', 'word'],
			['G1 A90', 'axis'],
			['X10', 'motion'],
			['G1 X1 I2', 'word'],
			['G2 X1', 'arc'],
			['G1 X1..2', 'word'],
			['G1 X200000', 'range'],
			['G1 X1 F-5', 'range'],
			['hello world', 'number'],
		];
		for (const [src, reason] of cases) {
			const r = run(src);
			expect(r.stoppedAt, src).toBe(1);
			expect(r.notices[0].kind, src).toBe('syntax');
			expect(gcodeSyntaxReason(r.notices[0].code).reason, src).toBe(reason);
		}
	});

	test('止めたあとは読まない（line は同じ答えを返す）', () => {
		const it = new GcodeInterpreter(OPTS);
		expect(it.line('G1 X10 F100', 1)).toBe('ok');
		expect(it.line('G28', 2)).toBe('stop');
		expect(it.line('G1 X20', 3)).toBe('stop');
		expect(it.result().lines).toBe(2);
		expect(it.moves()).toHaveLength(1);
	});

	test('極端な入力で例外を投げない', () => {
		for (const src of ['', '\n\n', 'G1 X', 'G', '(((', ')))', 'G1 X.', 'G1 X-', 'G1 XNaN', 'G1 XInfinity', '%%', 'N', '/', '/G1 X1 F1', 'G2 X0 Y0 R0', 'G3 I0 J0', 'G1 X1 F0', 'G2 X1 I0.5 P0']) {
			expect(() => run(src), src).not.toThrow();
		}
		// 送りが 0 の切削は時間を出さない（長さは出す。LinuxCNC は F0 の G1 を誤りにするが、ここでは描いて時間だけ出さない）
		expect(run('G1 X1 F0').timeMin).toBeNull();
		expect(run('G1 X1 F0').cutLength).toBeCloseTo(1, 9);
		expect(run('G1 X1 F0\nG1 X2 F100').timeMin).toBeNull();
		expect(run('G0 X5 F0').timeMin).toBeCloseTo(5 / 5000, 9);
		// 行頭の / は読む（ブロックデリートは切ってある扱い）
		expect(run('/G1 X1 F1').cutLength).toBeCloseTo(1, 6);
	});
});

describe('上限', () => {
	test('線分の数の上限で打ち切る', () => {
		const it = new GcodeInterpreter({ rapid: 5000, maxSegments: 50 });
		expect(it.line('G0 X10', 1)).toBe('ok');
		// 全円は 72 本（5° ずつ）を超えるので上限
		expect(it.line('G2 I-10 F100', 2)).toBe('limit');
		expect(it.line('G0 X0', 3)).toBe('limit');
		const r = it.result();
		expect(r.truncated).toBe(true);
		expect(r.stoppedAt).toBe(2);
		expect(r.cut.length).toBe(0);
	});

	test('大きな円は細かく（1° まで）、小さな円は 5° ずつ', () => {
		const small = run('G0 X1\nG2 I-1 F100');
		expect(small.cut.length / 6).toBe(72);
		const big = run('G0 X1000\nG2 I-1000 F100');
		expect(big.cut.length / 6).toBe(360);
	});

	test('MFM: 長さ・行の数・バイナリ・空', () => {
		expect(readGcodeMfm('G1 X1 '.repeat(600))).toEqual({ code: 'tooLong', max: GCODE_MFM_MAX_LENGTH });
		expect(readGcodeMfm('G1 X1\n'.repeat(GCODE_MFM_MAX_LINES))).toEqual({ code: 'tooManyLines', max: GCODE_MFM_MAX_LINES });
		expect(readGcodeMfm('G1 X1\n'.repeat(GCODE_MFM_MAX_LINES - 1) + 'G1 X2')).toHaveProperty('body');
		expect(readGcodeMfm('G1 X1\u0000')).toEqual({ code: 'binary' });
		expect(readGcodeMfm('G1 \uFFFD')).toEqual({ code: 'binary' });
		expect(readGcodeMfm('')).toEqual({ code: 'empty' });
		expect(readGcodeMfm('rapid=3000')).toEqual({ code: 'empty' });
	});

	test('MFM: 線分の数の上限を超えたら原文のまま', () => {
		const src = 'G0 X1000\n' + 'G2 I-1000 F100\n'.repeat(60);
		const input = readGcodeMfm(src);
		if (!('body' in input)) throw new Error('read');
		const r = runGcodeMfm(input);
		expect(r).toEqual({ code: 'segments', max: GCODE_MFM_MAX_SEGMENTS, line: 57 });
	});

	test('MFM: 引数の行', () => {
		const a = readGcodeMfm('rapid=2000\nG0 X10');
		expect(a).toEqual({ body: '\nG0 X10', rapid: 2000, hasArgs: true });
		const b = readGcodeMfm('G0 X10');
		expect(b).toEqual({ body: 'G0 X10', rapid: GCODE_DEFAULT_RAPID, hasArgs: false });
		expect(readGcodeMfm('speed=1\nG0 X1')).toEqual({ code: 'args', name: 'speed' });
		expect(readGcodeMfm('rapid=10\nG0 X1')).toMatchObject({ code: 'rapid' });
		expect(readGcodeMfm('rapid=abc\nG0 X1')).toMatchObject({ code: 'rapid' });
		// 引数の行があっても行番号は原文のまま
		const c = readGcodeMfm('rapid=2000\nG0 X10\nG28');
		if (!('body' in c)) throw new Error('read');
		expect(runGcodeMfm(c)).toHaveProperty('result.stoppedAt', 3);
	});

	test('MFM: 描くものが無い', () => {
		const stop = readGcodeMfm('G28\nG0 X1');
		if (!('body' in stop)) throw new Error('read');
		expect(runGcodeMfm(stop)).toEqual({ code: 'stopped', notice: { line: 1, code: 'G28', kind: 'stopped' } });
		const none = readGcodeMfm('G21 G90\nM30');
		if (!('body' in none)) throw new Error('read');
		expect(runGcodeMfm(none)).toEqual({ code: 'nothing' });
	});

	test('MFM: 300 行を数 ms で', () => {
		const lines = ['G0 X0 Y0 Z5', 'G1 Z-1 F300'];
		for (let i = 0; i < 298; i++) lines.push(i % 2 === 0 ? `G1 X${10 + i} F600` : 'G2 I-5');
		const src = lines.join('\n');
		const input = readGcodeMfm(src);
		if (!('body' in input)) throw new Error('read');
		const t0 = performance.now();
		const r = runGcodeMfm(input);
		const ms = performance.now() - t0;
		if (!('result' in r)) throw new Error('run');
		expect(r.result.stoppedAt).toBeNull();
		expect(r.result.cut.length / 6).toBeGreaterThan(10000);
		// 遅い環境で落ちないよう、時間は出すだけにする
		console.log(`300 行: ${ms.toFixed(2)} ms`);
	});
});

describe('加工時間の見積もり', () => {
	test('切削の長さ/送り + 早送りの長さ/rapid（加減速なし）', () => {
		const r = interpretGcode('G0 X100\nG1 X200 F500\nG1 X300 F1000', { rapid: 2000, maxSegments: 1000 });
		expect(r.timeMin).toBeCloseTo(100 / 2000 + 100 / 500 + 100 / 1000, 9);
	});

	test('F が無い切削があれば null。早送りだけなら出す', () => {
		expect(run('G1 X10').timeMin).toBeNull();
		expect(run('G0 X10').timeMin).toBeCloseTo(10 / 5000, 9);
		expect(run('G0 X10\nG1 X20\nG1 X30 F100').timeMin).toBeNull();
	});
});

describe('見本', () => {
	test('mfm-js で読んで toString で戻しても同じ', () => {
		const nodes = mfm.parse(EXAMPLE);
		expect(nodes).toHaveLength(1);
		const fn = nodes[0];
		expect(fn.type).toBe('fn');
		if (fn.type !== 'fn') return;
		expect(fn.props.name).toBe('gcode');
		expect(mfm.toString(nodes)).toBe(EXAMPLE);
		expect(EXAMPLE.split('\n').length).toBeLessThanOrEqual(15);
		const src = mfm.toString(fn.children).trim();
		const input = readGcodeMfm(src);
		if (!('body' in input)) throw new Error(`read: ${JSON.stringify(input)}`);
		expect(input.rapid).toBe(5000);
		const out = runGcodeMfm(input);
		if (!('result' in out)) throw new Error(`run: ${JSON.stringify(out)}`);
		const r = out.result;
		expect(r.notices).toEqual([]);
		expect(r.stoppedAt).toBeNull();
		// 50 × 40 の四角、角の丸み R5、深さ 1 mm
		expect(r.bounds).not.toBeNull();
		close(r.bounds!.min, [0, 0, -1]);
		close(r.bounds!.max, [50, 40, 5]);
		expect(r.cutLength).toBeCloseTo(6 + 140 + 10 * Math.PI, 6);
		expect(r.rapidLength).toBeCloseTo(16, 6);
		expect(r.timeMin).toBeCloseTo(6 / 200 + (140 + 10 * Math.PI) / 600 + 16 / 5000, 9);
		// 角の丸みは外へはみ出さない
		expect(cutPoints(r).every(p => p[0] > -1e-4 && p[0] < 50 + 1e-4 && p[1] > -1e-4 && p[1] < 40 + 1e-4)).toBe(true);
	});
});

describe('再生', () => {
	const r = run('G0 X10\nG1 Y10 F100\nG2 X20 R5');
	const input = { rapid: 5000, maxSegments: 20000 };
	const it = new GcodeInterpreter(input);
	['G0 X10', 'G1 Y10 F100', 'G2 X20 R5'].forEach((l, i) => it.line(l, i + 1));
	const res = it.result();
	const moves = it.moves();

	test('動きの順番と線分の番号', () => {
		expect(moves.map(m => m.kind)).toEqual(['rapid', 'cut', 'cut']);
		expect(moves[0]).toMatchObject({ seg0: 0, seg1: 1, line: 1 });
		expect(moves[1]).toMatchObject({ seg0: 0, seg1: 1, line: 2 });
		expect(moves[2].seg0).toBe(1);
		expect(moves[2].seg1).toBe(res.cut.length / 6);
		expect(r.cutLength).toBeCloseTo(res.cutLength, 9);
	});

	test('目盛りと位置', () => {
		const cum = gcodeTimeline(moves, true);
		expect(cum).toHaveLength(4);
		expect(cum[1]).toBeCloseTo(10 / 5000, 12);
		expect(gcodeLocate(cum, 0)).toEqual({ move: 0, frac: 0 });
		expect(gcodeLocate(cum, cum[3])).toEqual({ move: 2, frac: 1 });
		const mid = gcodeLocate(cum, (cum[1] + cum[2]) / 2);
		expect(mid.move).toBe(1);
		expect(mid.frac).toBeCloseTo(0.5, 9);
		expect(gcodeLocate([0], 1)).toEqual({ move: 0, frac: 1 });
		expect(gcodeTimeline(moves, false)[2]).toBeCloseTo(20, 9);
	});

	test('折れ線のまとまりと工具の位置', () => {
		const all = gcodeRuns(res, moves, null);
		expect(all.runs.map(x => [x.kind, x.done])).toEqual([['rapid', true], ['cut', true]]);
		close(all.tool, [20, 10, 0]);
		const start = gcodeRuns(res, moves, { move: 0, frac: 0 });
		close(start.tool, [0, 0, 0]);
		expect(start.runs.every(x => !x.done)).toBe(true);
		const half = gcodeRuns(res, moves, { move: 1, frac: 0.5 });
		close(half.tool, [10, 5, 0]);
		expect(half.runs.map(x => [x.kind, x.done])).toEqual([['rapid', true], ['cut', true], ['cut', false]]);
		// 線分の数は変わらない（途中で 1 本を 2 つに分けるだけ）
		const count = (rs: typeof half.runs) => rs.reduce((a, x) => a + x.pts.length - 1, 0);
		expect(count(half.runs)).toBe(count(all.runs) + 1);
		expect(gcodeExtent(res)).toEqual({ min: [0, 0, 0], max: [20, 15, 0] });
	});
});

/** 読めない行で止まったか（行と理由と語） */
function expectSyntax(src: string, line: number, code: string) {
	const r = run(src);
	expect(r.stoppedAt, src).toBe(line);
	const n = r.notices.at(-1);
	expect(n?.kind, src).toBe('syntax');
	expect(n?.code, src).toBe(code);
}

describe('円弧（平面・単位・中心の取り方）', () => {
	test('G18 と G19 の R の円弧', () => {
		// G18: (X0, Z10) → (X10, Z0)。+Y から見て反時計回り 90°（G3 R10）で中心は原点
		const g18 = run('G18\nG0 Z10\nG3 X10 Z0 R10 F100');
		expect(g18.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
		close(lastCut(g18), [10, 0, 0]);
		expect(cutPoints(g18).every(p => Math.abs(Math.hypot(p[0], p[2]) - 10) < 1e-3 && p[1] === 0)).toBe(true);
		// R が負なら 270° 側。中心は (X10, Z10)
		const g18n = run('G18\nG0 Z10\nG3 X10 Z0 R-10 F100');
		expect(g18n.cutLength).toBeCloseTo(Math.PI * 10 * 1.5, 6);
		expect(cutPoints(g18n).every(p => Math.abs(Math.hypot(p[0] - 10, p[2] - 10) - 10) < 1e-3)).toBe(true);
		// G19: (Y10, Z0) → (Y0, Z10)。+X から見て反時計回り 90°（G3 R10）で中心は原点
		const g19 = run('G19\nG0 Y10\nG3 Y0 Z10 R10 F100');
		expect(g19.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
		close(lastCut(g19), [0, 0, 10]);
		expect(cutPoints(g19).every(p => Math.abs(Math.hypot(p[1], p[2]) - 10) < 1e-3 && p[0] === 0)).toBe(true);
		const g19cw = run('G19\nG0 Y10\nG2 Y0 Z10 R10 F100');
		expect(g19cw.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
		// 時計回りの 90° は中心 (Y10, Z10)
		expect(cutPoints(g19cw).every(p => Math.abs(Math.hypot(p[1] - 10, p[2] - 10) - 10) < 1e-3)).toBe(true);
	});

	test('G20 では I・J・R も inch から mm に直す', () => {
		const ij = run('G20\nG0 X1\nG3 X0 Y1 I-1 J0 F10');
		close(lastCut(ij), [0, 25.4, 0]);
		expect(ij.cutLength).toBeCloseTo(Math.PI * 25.4 / 2, 4);
		expect(cutPoints(ij).every(p => Math.abs(Math.hypot(p[0], p[1]) - 25.4) < 1e-3)).toBe(true);
		const r = run('G20\nG0 X1\nG3 X0 Y1 R1 F10');
		expect(r.cutLength).toBeCloseTo(Math.PI * 25.4 / 2, 4);
		// 1 in の半径で 2 in の弦（半円）は届く。mm のままなら届かない
		expect(run('G20\nG2 X2 R1 F10').stoppedAt).toBeNull();
	});

	test('G90.1（中心を絶対）と G91（終点を増分）の組み合わせ', () => {
		// 始点 (10,10)、終点は増分で (0,20)、中心は絶対で (0,10)
		const a = run('G90.1\nG0 X10 Y10\nG91\nG3 X-10 Y10 I0 J10 F100');
		close(lastCut(a), [0, 20, 0]);
		expect(a.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
		expect(cutPoints(a).every(p => Math.abs(Math.hypot(p[0], p[1] - 10) - 10) < 1e-3)).toBe(true);
		// G91 と G91.1（既定）: どちらも増分
		const b = run('G0 X10 Y10\nG91\nG3 X-10 Y10 I-10 J0 F100');
		close(lastCut(b), [0, 20, 0]);
		expect(b.cutLength).toBeCloseTo(Math.PI * 10 / 2, 6);
	});

	test('G2・G3 の P は回る数（P2 の全円は 4πr、終点は始点）', () => {
		const full = run('G0 X10\nG2 I-10 P2 F100');
		expect(full.cutLength).toBeCloseTo(4 * Math.PI * 10, 6);
		close(lastCut(full), [10, 0, 0]);
		// 90° の円弧に 1 周を足す
		const quarter = run('G0 X10\nG3 X0 Y10 I-10 J0 P2 F100');
		expect(quarter.cutLength).toBeCloseTo(Math.PI * 10 / 2 + 2 * Math.PI * 10, 6);
		close(lastCut(quarter), [0, 10, 0]);
		// つる巻きの P は Z を回る数で分ける
		const helix = run('G0 X10\nG3 X10 Y0 Z-6 I-10 P3 F100');
		expect(helix.cutLength).toBeCloseTo(Math.hypot(3 * 2 * Math.PI * 10, 6), 6);
		close(lastCut(helix), [10, 0, -6]);
		// 整数でない・0・大きすぎる P は読めない
		for (const p of ['1.5', '0', '101']) expect(run(`G0 X10\nG2 I-10 P${p} F100`).stoppedAt).toBe(2);
	});
});

describe('行の区切りと長さ', () => {
	test('\\r\\n と \\r でも行に分ける（行番号は同じ）', () => {
		for (const nl of ['\r\n', '\r', '\n']) {
			const r = run(['G0 X10', 'G1 Y10 F100', 'G28', 'G1 X0'].join(nl));
			expect(r.stoppedAt, JSON.stringify(nl)).toBe(3);
			close(lastCut(r), [10, 10, 0]);
		}
	});

	test('1 行の長さの上限（超えたら中を見ずに止める）', () => {
		expect(GCODE_MAX_LINE_LENGTH).toBe(1000);
		const ok = 'G1 X2' + ' '.repeat(GCODE_MAX_LINE_LENGTH - 5);
		expect(ok.length).toBe(GCODE_MAX_LINE_LENGTH);
		expect(run(`G1 X1 F1\n${ok}`).stoppedAt).toBeNull();
		expectSyntax(`G1 X1 F1\n${ok} `, 2, 'range:line');
		expect(gcodeSyntaxReason('range:line')).toEqual({ reason: 'range', word: 'line' });
		// 改行の無い 4 MiB の 1 行も、すぐ止まる（同じ M が並んでも積まない）
		const big = 'M3 '.repeat(4 * 1024 * 1024 / 3);
		const it = new GcodeInterpreter(OPTS);
		expect(it.line(big, 1)).toBe('stop');
		expect(it.result().notices).toEqual([{ line: 1, code: 'range:line', kind: 'syntax' }]);
	});
});

describe('黙って捨てない語', () => {
	test('G0・G1 のときの I・J・K だけの行は読めない', () => {
		expectSyntax('G1 X1 F1\nI5 J5', 2, 'word:I');
		expectSyntax('G0 X1\nK5', 2, 'word:K');
		expectSyntax('J5', 1, 'word:J');
		// R だけの行も同じ
		expectSyntax('G1 X1 F1\nR5', 2, 'word:R');
		expectSyntax('G1 R5', 1, 'word:R');
		// 円弧のモーダルで座標の無い R は円弧が決まらない
		expectSyntax('G0 X10\nG2 X0 Y10 R10 F100\nR5', 3, 'arc');
	});

	test('同じグループの M が 2 つは読めない（M7 と M8 は使える）', () => {
		expectSyntax('M3 M5', 1, 'group:M5');
		expectSyntax('M3 S1000 M3', 1, 'group:M3');
		expectSyntax('G1 X1 F1\nM8 M9', 2, 'group:M9');
		expectSyntax('M2 M30', 1, 'group:M30');
		expectSyntax('M0 M1', 1, 'group:M1');
		const both = run('M7 M8\nM3 M8\nG1 X1 F1');
		expect(both.stoppedAt).toBeNull();
		expect(both.cutLength).toBeCloseTo(1, 9);
		expect(gcodeSyntaxReason('group:M5')).toEqual({ reason: 'group', word: 'M5' });
	});

	test('円弧の平面に垂直な軸の中心（G17 の K・G18 の J・G19 の I）は読めない', () => {
		expectSyntax('G0 X10\nG2 X0 Y10 I-10 K5 F100', 2, 'word:K');
		expectSyntax('G0 X10\nG2 I-10 K0 F100', 2, 'word:K');
		expectSyntax('G0 X10\nG3 X0 Y10 R10 K5 F100', 2, 'word:K');
		expectSyntax('G18\nG0 Z10\nG3 X10 Z0 I0 K-10 J1 F100', 3, 'word:J');
		expectSyntax('G19\nG0 Y10\nG3 Y0 Z10 J-10 K0 I0 F100', 3, 'word:I');
		// その平面の中の中心は使える
		expect(run('G18\nG0 Z10\nG3 X10 Z0 I0 K-10 F100').stoppedAt).toBeNull();
		expect(run('G19\nG0 Y10\nG3 Y0 Z10 J-10 K0 F100').stoppedAt).toBeNull();
	});

	test('使い道の無い P・L・Q・H・D は読めない', () => {
		for (const letter of ['P', 'L', 'Q', 'H', 'D']) {
			expectSyntax(`G1 X1 F1 ${letter}5`, 1, `word:${letter}`);
			expectSyntax(`G0 X1\nG0 X2 ${letter}1`, 2, `word:${letter}`);
			expectSyntax(`G0 X1\nY2 ${letter}1`, 2, `word:${letter}`);
			expectSyntax(`M3 S1000 ${letter}2`, 1, `word:${letter}`);
		}
		// 使う命令と同じ行なら読み捨てる
		const ok = run('G4 P1\nG64 P0.01 Q0.01\nG43 H1\nG0 X10\nG2 I-10 P2 F100\nG90 G1 X20');
		expect(ok.stoppedAt).toBeNull();
		expect(ok.notices.map(n => n.code)).toEqual(['G4', 'G64', 'G43']);
		// 止める命令の引数（D・Q・L）は止める命令として知らせる
		for (const [src, code] of [['G41 D1', 'G41'], ['G83 Z-5 R2 Q1', 'G83'], ['G81 Z-5 R2 L3', 'G81']]) {
			const r = run(src);
			expect(r.notices[0]).toEqual({ line: 1, code, kind: 'stopped' });
		}
		// 円弧でも座標の無い行の P は読めない
		expectSyntax('G0 X10\nG2 I-10 F100\nP2', 3, 'word:P');
	});
});

describe('図の下の文に要る値', () => {
	test('止めたら何行目までの分か（止めた行の前）、全部読んだら null', () => {
		const stop = gcodeSummary(run('G0 X10\nG1 Y10 F100\nG28\nG1 X0'));
		expect(stop.partialLine).toBe(2);
		expect(stop.hasCut).toBe(true);
		expect(stop.extent).toEqual({ min: [10, 0, 0], max: [10, 10, 0] });
		expect(stop.cutLength).toBeCloseTo(10, 9);
		const full = gcodeSummary(run('G0 X10\nG1 Y10 F100'));
		expect(full.partialLine).toBeNull();
		// 時間切れは読み終えた行を渡す
		expect(gcodeSummary(run('G0 X10'), 7).partialLine).toBe(7);
		// 打ち切りも止めた行の前まで
		const it = new GcodeInterpreter({ rapid: 5000, maxSegments: 50 });
		it.line('G0 X10', 1);
		it.line('G1 Y10 F100', 2);
		it.line('G2 I-10', 3);
		expect(gcodeSummary(it.result()).partialLine).toBe(2);
		// 早送りだけなら全体の外形
		const rapid = gcodeSummary(run('G0 X10 Y5'));
		expect(rapid.hasCut).toBe(false);
		expect(rapid.extent).toEqual({ min: [0, 0, 0], max: [10, 5, 0] });
		expect('cut' in rapid).toBe(false);
	});

	test('加工時間の時計', () => {
		expect(gcodeClock(0)).toBe('0:00');
		expect(gcodeClock(1.5)).toBe('1:30');
		expect(gcodeClock(61 + 1 / 60)).toBe('1:01:01');
		expect(gcodeClock(-1)).toBe('0:00');
		expect(gcodeClock(NaN)).toBe('0:00');
	});

	test('keepMoves が false なら動きの一覧を作らない（結果は同じ）', () => {
		const src = 'G0 X10\nG1 Y10 F100\nG2 X20 R5';
		const a = new GcodeInterpreter(OPTS);
		const b = new GcodeInterpreter({ ...OPTS, keepMoves: false });
		src.split('\n').forEach((l, i) => { a.line(l, i + 1); b.line(l, i + 1); });
		expect(a.moves()).toHaveLength(3);
		expect(b.moves()).toHaveLength(0);
		const ra = a.result();
		const rb = b.result();
		expect(rb.cutLength).toBe(ra.cutLength);
		expect(rb.timeMin).toBe(ra.timeMin);
		expect(Array.from(rb.cut)).toEqual(Array.from(ra.cut));
	});
});

describe('gcode: 長い行の数え方', () => {
	test('; より後の長いコメントは長さに数えない', () => {
		const it = new GcodeInterpreter(OPTS);
		expect(it.line('G1 X1 F100 ;' + 'c'.repeat(2000), 1)).toBe('ok');
		expect(it.line('G1 X2' + ' '.repeat(1000), 2)).toBe('stop');
	});
});
