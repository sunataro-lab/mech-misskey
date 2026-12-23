/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// G コードを読んで、工具の通る線（早送りと切削）・長さ・加工時間の見積もりを出す芯（Mech-Misskey で追加。mech.14）。
// MFM の $[gcode …] と、添付の G コードの 3D プレビューが使う。
//
// 扱う範囲（RS274NGC の一部。原典: T. R. Kramer, F. M. Proctor, E. Messina, The NIST RS274NGC Interpreter – Version 3,
// NISTIR 6556, 2000 と LinuxCNC Documentation "G Codes"）:
//   描く: G0〜G3、G17〜G19、G20/G21、G90/G91、G90.1/G91.1（既定は G91.1）、F、S、M3〜M5、M2/M30（終わり）、N、コメント ( ) と ;
//   読み飛ばして知らせる: G54〜G59、G43/G49、T、M6、M7〜M9、M0/M1、G94、G64、G40、G80、G4、%、O 番号、E
//   止める（そこまでを描く）: G41/G42、G81〜G89、G28/G30、G92、G53
//   式 […]・変数 #・O の呼び出し・知らない命令は読めない行として止める。
//   次も LinuxCNC と同じく読めない行にする: 同じグループの G・M が 1 行に 2 つ（M7 と M8 は同時に使えるので除く）、
//   円弧の平面に垂直な軸の I・J・K（G17 の K など）、円弧でない行の I・J・K・R、使い道のない P・Q・H・D・L
//   （P は G4・G64・円弧の回る数、Q は G64、H は G43 のときだけ）、GCODE_MAX_LINE_LENGTH 字を超える行
// 円弧の向きは「その平面に垂直な軸の正の側から見て」G2 が時計回り、G3 が反時計回り（LinuxCNC の文書）。
// 平面の座標は G17 が (X, Y)、G18 が (Z, X)、G19 が (Y, Z) で、どれも 1 つ目 × 2 つ目 が垂直な軸の正の向きになる。
// 始点は原点（0, 0, 0）。工具の径・加減速は考えない。値はすべて mm に直して持つ

export type Vec3 = [number, number, number];
export type GcodeNotice = { line: number; code: string; kind: 'skipped' | 'stopped' | 'syntax' };
export type GcodeOptions = {
	/** 早送りの速さ mm/min */
	rapid: number;
	/** 円弧を折れ線にした後の線分の数の上限 */
	maxSegments: number;
	/** 動きの一覧（moves）を作るか。既定は作る。再生しない添付では作らない */
	keepMoves?: boolean;
};
export type GcodeResult = {
	/** 早送りの線分。[x0,y0,z0,x1,y1,z1, …]（mm） */
	rapid: Float32Array;
	/** 切削の線分（G1・G2・G3）。同じ形 */
	cut: Float32Array;
	/** 切削の線分の外形（無ければ早送りも含めて、それも無ければ null） */
	bounds: { min: Vec3; max: Vec3 } | null;
	cutLength: number;
	rapidLength: number;
	/** 加工時間の見積もり（分）。切削の長さ/送り + 早送りの長さ/rapid。F が一度も無い切削があれば null */
	timeMin: number | null;
	/** 読んだ行の数 */
	lines: number;
	/** 読み飛ばした命令（種類ごとに最初の 1 回）と、止めた命令・読めない行 */
	notices: GcodeNotice[];
	/** 止めた行の番号（そこまでを描く） */
	stoppedAt: number | null;
	/** 線分の上限で打ち切った */
	truncated: boolean;
	/** 最後の単位の指定（値はすべて mm に直して持つ） */
	units: 'mm' | 'inch';
};

/** 1 つの動き（再生の順番に使う）。seg0〜seg1（seg1 は含まない）は rapid か cut の配列の線分の番号 */
export type GcodeMove = {
	kind: 'rapid' | 'cut';
	seg0: number;
	seg1: number;
	/** mm */
	length: number;
	/** 分。早送りは rapid の速さで、切削は F が無ければ null */
	minutes: number | null;
	line: number;
};

/** 読めない行の理由（syntax の notice の code は `理由` か `理由:語`） */
export type GcodeSyntaxReason =
	| 'comment' // 閉じていない (
	| 'expr' // 式 […]
	| 'var' // 変数 #
	| 'ocall' // O の呼び出し
	| 'word' // 読めない語・同じ語が 2 つ・使い道のない語
	| 'group' // 同じグループの G か M が 2 つ（語は G… か M…）
	| 'unsupported' // 扱わない G・M
	| 'axis' // A B C U V W の軸
	| 'motion' // 動きの G が無いのに座標がある
	| 'arc' // 円弧が決まらない
	| 'range' // 値が大きすぎる・負の送り（語が line なら 1 行が長すぎる）
	| 'number'; // 数が読めない

/** 止める命令の理由 */
export type GcodeStopReason = 'cutterComp' | 'cycle' | 'home' | 'offset' | 'machine';

/** MFM の原文の上限 */
export const GCODE_MFM_MAX_LENGTH = 3000;
export const GCODE_MFM_MAX_LINES = 300;
export const GCODE_MFM_MAX_SEGMENTS = 20000;
/** 早送りの速さの既定 [mm/min]（仮の値。機械ごとに違う） */
export const GCODE_DEFAULT_RAPID = 5000;
export const GCODE_RAPID_MIN = 100;
export const GCODE_RAPID_MAX = 100000;
/** 座標・円弧の値の上限 [mm]（これを超える値は読めない行にする） */
export const GCODE_MAX_COORD = 100000;
/** 1 行の長さの上限 [字]。改行の無い大きなファイルで主スレッドを長く止めないため（超えたら読めない行） */
export const GCODE_MAX_LINE_LENGTH = 1000;
/** 円弧を折れ線にするときの弦の誤差の目安 [mm]。1 本あたりの角は 1°〜5° */
const CHORD_TOL = 0.01;
const STEP_MIN = Math.PI / 180;
const STEP_MAX = 5 * Math.PI / 180;
/** 円弧の終点の半径が始点の半径と違ってよい幅（LinuxCNC: 0.5 mm を超えるか、0.005 mm かつ半径の 0.1% を超えると誤り） */
const RADIUS_TOL_ABS = 0.5;
const RADIUS_TOL_SMALL = 0.005;
const RADIUS_TOL_REL = 0.001;
const INCH = 25.4;

/** 止める命令の理由 */
export function gcodeStopReason(code: string): GcodeStopReason {
	const v = Number(code.slice(1));
	if (v === 41 || v === 42 || v === 41.1 || v === 42.1) return 'cutterComp';
	if (v >= 81 && v <= 89) return 'cycle';
	if (v === 28 || v === 30 || v === 28.1 || v === 30.1) return 'home';
	if (v === 53) return 'machine';
	return 'offset';
}

/** syntax の notice の code を理由と語に分ける */
export function gcodeSyntaxReason(code: string): { reason: GcodeSyntaxReason; word: string } {
	const i = code.indexOf(':');
	return i < 0 ? { reason: code as GcodeSyntaxReason, word: '' } : { reason: code.slice(0, i) as GcodeSyntaxReason, word: code.slice(i + 1) };
}

// ---- 命令の分け方 ----

type GAction = 'draw' | 'skip' | 'stop';
type GInfo = { group: string; action: GAction };

const G_TABLE = new Map<number, GInfo>();

function gdef(codes: number[], group: string, action: GAction) {
	for (const c of codes) G_TABLE.set(c, { group, action });
}

gdef([0, 1, 2, 3], 'motion', 'draw');
gdef([80], 'motion', 'skip');
gdef([81, 82, 83, 84, 85, 86, 87, 88, 89], 'motion', 'stop');
gdef([17, 18, 19], 'plane', 'draw');
gdef([90, 91], 'distance', 'draw');
gdef([90.1, 91.1], 'arcDistance', 'draw');
gdef([94], 'feedMode', 'skip');
gdef([20, 21], 'units', 'draw');
gdef([40], 'comp', 'skip');
gdef([41, 42, 41.1, 42.1], 'comp', 'stop');
gdef([43, 49], 'toolLength', 'skip');
gdef([54, 55, 56, 57, 58, 59], 'coord', 'skip');
gdef([64], 'path', 'skip');
gdef([4], 'nonModal', 'skip');
gdef([28, 30, 28.1, 30.1, 53, 92, 92.1, 92.2, 92.3], 'nonModal', 'stop');

type MAction = 'ok' | 'end' | 'skip';
/** M: 番号 → 扱いとグループ（RS274NGC の modal group 4・6・7・8） */
const M_TABLE = new Map<number, { act: MAction; group: string }>([
	[0, { act: 'skip', group: 'stopping' }], [1, { act: 'skip', group: 'stopping' }],
	[2, { act: 'end', group: 'stopping' }], [30, { act: 'end', group: 'stopping' }],
	[3, { act: 'ok', group: 'spindle' }], [4, { act: 'ok', group: 'spindle' }], [5, { act: 'ok', group: 'spindle' }],
	[6, { act: 'skip', group: 'toolChange' }],
	[7, { act: 'skip', group: 'coolant' }], [8, { act: 'skip', group: 'coolant' }], [9, { act: 'skip', group: 'coolant' }],
]);

/** 形に関係しないので読み捨てる語（N は行番号、S は回転数） */
const IGNORED_WORDS = new Set(['N', 'S']);
/** 使える命令が同じ行にあるときだけ読み捨てる語（無ければ読めない行） */
const ARG_WORDS = new Set(['P', 'Q', 'H', 'D', 'L']);
const AXIS_WORDS = new Set(['A', 'B', 'C', 'U', 'V', 'W']);
const WORD_RE = /([A-Z])([+-]?(?:\d+\.?\d*|\.\d+))/y;

function codeName(letter: string, v: number): string {
	return `${letter}${Number(v.toFixed(4))}`;
}

/** 平面ごとの軸の番号（u, v, 垂直な軸 w。u × v = w） */
const PLANES: Record<17 | 18 | 19, [number, number, number]> = {
	17: [0, 1, 2],
	18: [2, 0, 1],
	19: [1, 2, 0],
};
const OFFSET_LETTER = ['I', 'J', 'K'] as const;
const AXIS_LETTER = ['X', 'Y', 'Z'] as const;

/** 伸びる Float32Array（線分の座標をためる） */
class SegBuffer {
	private buf = new Float32Array(6 * 64);
	public count = 0;

	push(a: Vec3, b: Vec3) {
		if ((this.count + 1) * 6 > this.buf.length) {
			const next = new Float32Array(this.buf.length * 2);
			next.set(this.buf);
			this.buf = next;
		}
		const o = this.count * 6;
		this.buf[o] = a[0]; this.buf[o + 1] = a[1]; this.buf[o + 2] = a[2];
		this.buf[o + 3] = b[0]; this.buf[o + 4] = b[1]; this.buf[o + 5] = b[2];
		this.count++;
	}

	toArray(): Float32Array {
		return this.buf.slice(0, this.count * 6);
	}
}

class LineError extends Error {
	constructor(public code: string) {
		super(code);
	}
}

export class GcodeInterpreter {
	private opts: GcodeOptions;
	private pos: Vec3 = [0, 0, 0];
	private motion: 0 | 1 | 2 | 3 | null = null;
	private plane: 17 | 18 | 19 = 17;
	private units: 'mm' | 'inch' = 'mm';
	private absolute = true;
	private arcAbsolute = false;
	/** mm/min。無ければ null */
	private feed: number | null = null;
	private ended = false;
	private halted: 'stop' | 'limit' | null = null;
	private rapidBuf = new SegBuffer();
	private cutBuf = new SegBuffer();
	private cutLength = 0;
	private rapidLength = 0;
	private cutMinutes = 0;
	private cutNoFeed = false;
	private lineCount = 0;
	private notices: GcodeNotice[] = [];
	private seen = new Set<string>();
	private stoppedAt: number | null = null;
	private truncated = false;
	private moveList: GcodeMove[] = [];

	constructor(opts: GcodeOptions) {
		this.opts = opts;
	}

	/** M2・M30 で終わった */
	get finished(): boolean {
		return this.ended;
	}

	/** 1 行を読む。'stop' は止める命令か読めない行、'limit' は線分の上限。どちらも以後は読まない */
	line(text: string, lineNo: number): 'ok' | 'stop' | 'limit' {
		if (this.halted != null) return this.halted;
		if (this.ended) return 'ok';
		this.lineCount++;
		// とても長い行は中を見ずに止める（改行の無い大きなファイルなど）。; より後のコメントは数えない
		const semi = text.indexOf(';');
		if ((semi < 0 ? text.length : semi) > GCODE_MAX_LINE_LENGTH) return this.stop(lineNo, 'range:line', 'syntax');
		try {
			return this.readLine(text, lineNo);
		} catch (err) {
			if (err instanceof LineError) return this.stop(lineNo, err.code, 'syntax');
			throw err;
		}
	}

	/** 動きの順番（再生に使う）。keepMoves が false なら空 */
	moves(): readonly GcodeMove[] {
		return this.moveList;
	}

	result(): GcodeResult {
		const rapid = this.rapidBuf.toArray();
		const cut = this.cutBuf.toArray();
		const bounds = boundsOf(cut.length > 0 ? [cut] : rapid.length > 0 ? [rapid] : []);
		const timeMin = this.cutNoFeed ? null : this.cutMinutes + this.rapidLength / this.opts.rapid;
		return {
			rapid,
			cut,
			bounds,
			cutLength: this.cutLength,
			rapidLength: this.rapidLength,
			timeMin,
			lines: this.lineCount,
			notices: this.notices.slice(),
			stoppedAt: this.stoppedAt,
			truncated: this.truncated,
			units: this.units,
		};
	}

	private stop(lineNo: number, code: string, kind: 'stopped' | 'syntax'): 'stop' {
		this.notices.push({ line: lineNo, code, kind });
		this.stoppedAt = lineNo;
		this.halted = 'stop';
		return 'stop';
	}

	private skip(lineNo: number, code: string) {
		if (this.seen.has(code)) return;
		this.seen.add(code);
		this.notices.push({ line: lineNo, code, kind: 'skipped' });
	}

	private readLine(text: string, lineNo: number): 'ok' | 'stop' | 'limit' {
		// コメントを除く
		let body = '';
		for (let i = 0; i < text.length; i++) {
			const ch = text[i];
			if (ch === ';') break;
			if (ch === '(') {
				const j = text.indexOf(')', i + 1);
				if (j < 0) throw new LineError('comment');
				i = j;
				continue;
			}
			body += ch;
		}
		body = body.replace(/\s+/g, '').toUpperCase();
		if (body.startsWith('/')) body = body.slice(1);
		if (body === '') return 'ok';
		if (body === '%') {
			this.skip(lineNo, '%');
			return 'ok';
		}
		if (body.includes('[') || body.includes(']')) throw new LineError('expr');
		if (body.includes('#')) throw new LineError('var');
		if (body.startsWith('O')) {
			if (/^O\d+$/.test(body)) {
				this.skip(lineNo, 'O');
				return 'ok';
			}
			throw new LineError('ocall');
		}

		// 語に分ける
		const gs: number[] = [];
		const ms: number[] = [];
		const words = new Map<string, number>();
		WORD_RE.lastIndex = 0;
		let at = 0;
		while (at < body.length) {
			WORD_RE.lastIndex = at;
			const m = WORD_RE.exec(body);
			if (m == null) {
				const letter = body[at];
				if (letter === 'O') throw new LineError('ocall');
				if (/[A-Z]/.test(letter)) throw new LineError(`number:${letter}`);
				throw new LineError(`word:${letter}`);
			}
			at = WORD_RE.lastIndex;
			const letter = m[1];
			const v = Number(m[2]);
			if (!Number.isFinite(v)) throw new LineError(`number:${letter}`);
			if (letter === 'G') gs.push(v);
			else if (letter === 'M') ms.push(v);
			else {
				if (AXIS_WORDS.has(letter)) throw new LineError(`axis:${letter}`);
				if (letter === 'O') throw new LineError('ocall');
				if (words.has(letter)) throw new LineError(`word:${letter}`);
				words.set(letter, v);
			}
		}

		// G を確かめる（同じ群は 1 つだけ）
		const infos: { v: number; info: GInfo }[] = [];
		const groups = new Set<string>();
		for (const v of gs) {
			const r = Math.round(v * 10) / 10;
			const info = G_TABLE.get(r);
			if (info == null || r !== v) throw new LineError(`unsupported:${codeName('G', v)}`);
			if (groups.has(info.group)) throw new LineError(`group:${codeName('G', v)}`);
			groups.add(info.group);
			infos.push({ v: r, info });
		}
		const mActs: { v: number; act: MAction }[] = [];
		const mGroups = new Map<string, number>();
		for (const v of ms) {
			const m = Number.isInteger(v) ? M_TABLE.get(v) : undefined;
			if (m == null) throw new LineError(`unsupported:${codeName('M', v)}`);
			const prev = mGroups.get(m.group);
			// M7（ミスト）と M8（フラッド）は同時に使える（RS274NGC の例外）
			if (prev != null && !(m.group === 'coolant' && prev !== v && prev !== 9 && v !== 9)) throw new LineError(`group:${codeName('M', v)}`);
			mGroups.set(m.group, v);
			mActs.push({ v, act: m.act });
		}
		for (const letter of words.keys()) {
			if (letter === 'T' || letter === 'E' || letter === 'F' || IGNORED_WORDS.has(letter) || ARG_WORDS.has(letter)) continue;
			if ('XYZIJKR'.includes(letter)) continue;
			throw new LineError(`word:${letter}`);
		}

		// 止める命令（その行は描かない）
		const stopG = infos.find(x => x.info.action === 'stop');
		if (stopG != null) return this.stop(lineNo, codeName('G', stopG.v), 'stopped');

		// 読み飛ばす命令
		for (const g of infos) {
			if (g.info.action === 'skip') this.skip(lineNo, codeName('G', g.v));
		}
		for (const m of mActs) {
			if (m.act === 'skip') this.skip(lineNo, codeName('M', m.v));
		}
		if (words.has('T')) this.skip(lineNo, 'T');
		if (words.has('E')) this.skip(lineNo, 'E');

		// モーダルの値（単位を先に決め、その行の F も新しい単位で読む）
		for (const { v } of infos) {
			if (v === 20) this.units = 'inch';
			else if (v === 21) this.units = 'mm';
		}
		const k = this.units === 'inch' ? INCH : 1;
		const f = words.get('F');
		if (f != null) {
			if (f < 0) throw new LineError('range:F');
			this.feed = f * k;
		}
		for (const { v } of infos) {
			if (v === 17 || v === 18 || v === 19) this.plane = v;
			else if (v === 90) this.absolute = true;
			else if (v === 91) this.absolute = false;
			else if (v === 90.1) this.arcAbsolute = true;
			else if (v === 91.1) this.arcAbsolute = false;
			else if (v === 0 || v === 1 || v === 2 || v === 3) this.motion = v;
			else if (v === 80) this.motion = null;
		}

		// 値（mm に直す）
		const val = (letter: string): number | undefined => {
			const raw = words.get(letter);
			if (raw == null) return undefined;
			const x = raw * k;
			if (Math.abs(x) > GCODE_MAX_COORD) throw new LineError(`range:${letter}`);
			return x;
		};
		const axisVals = AXIS_LETTER.map(val);
		const offVals = OFFSET_LETTER.map(val);
		const r = val('R');
		const hasAxis = axisVals.some(x => x != null);
		const hasOffset = offVals.some(x => x != null);
		const isArc = this.motion === 2 || this.motion === 3;
		const firstOffset = () => OFFSET_LETTER[offVals.findIndex(x => x != null)];

		// P・Q・H・D・L は使う命令が同じ行にあるときだけ（LinuxCNC と同じ。黙って捨てない）
		const gOn = (g: number) => infos.some(x => x.v === g);
		const argOk: Record<string, boolean> = {
			P: gOn(4) || gOn(64) || (isArc && (hasAxis || hasOffset)),
			Q: gOn(64),
			H: gOn(43),
			D: false,
			L: false,
		};
		for (const letter of ARG_WORDS) {
			if (words.has(letter) && !argOk[letter]) throw new LineError(`word:${letter}`);
		}

		let result: 'ok' | 'limit' = 'ok';
		if (hasAxis || (isArc && hasOffset)) {
			if (this.motion == null) throw new LineError('motion');
			if (!isArc && (hasOffset || r != null)) throw new LineError(`word:${hasOffset ? firstOffset() : 'R'}`);
			// 円弧の平面に垂直な軸の中心（G17 の K・G18 の J・G19 の I）は使えない
			if (isArc && offVals[PLANES[this.plane][2]] != null) throw new LineError(`word:${OFFSET_LETTER[PLANES[this.plane][2]]}`);
			const target: Vec3 = [0, 1, 2].map(i => {
				const x = axisVals[i];
				if (x == null) return this.pos[i];
				return this.absolute ? x : this.pos[i] + x;
			}) as Vec3;
			if (target.some(x => Math.abs(x) > GCODE_MAX_COORD)) throw new LineError('range');
			if (isArc) result = this.arc(target, axisVals, offVals, r, words.get('P'), lineNo);
			else result = this.straight(this.motion === 0 ? 'rapid' : 'cut', target, lineNo);
		} else if (r != null || hasOffset) {
			// 座標の無い R、円弧でない行の I・J・K（G1 の次の行の I5 J5 など）は黙って捨てない
			if (isArc) throw new LineError('arc');
			throw new LineError(`word:${r != null ? 'R' : firstOffset()}`);
		}
		if (result === 'limit') return 'limit';

		if (mActs.some(m => m.act === 'end')) this.ended = true;
		return 'ok';
	}

	private limit(lineNo: number): 'limit' {
		this.truncated = true;
		this.stoppedAt = lineNo;
		this.halted = 'limit';
		return 'limit';
	}

	private record(kind: 'rapid' | 'cut', seg0: number, seg1: number, length: number, lineNo: number) {
		let minutes: number | null;
		if (kind === 'rapid') {
			this.rapidLength += length;
			minutes = length / this.opts.rapid;
		} else {
			this.cutLength += length;
			if (this.feed != null && this.feed > 0) {
				minutes = length / this.feed;
				this.cutMinutes += minutes;
			} else {
				minutes = null;
				this.cutNoFeed = true;
			}
		}
		if (this.opts.keepMoves !== false) this.moveList.push({ kind, seg0, seg1, length, minutes, line: lineNo });
	}

	private straight(kind: 'rapid' | 'cut', target: Vec3, lineNo: number): 'ok' | 'limit' {
		const len = Math.hypot(target[0] - this.pos[0], target[1] - this.pos[1], target[2] - this.pos[2]);
		if (!(len > 0)) return 'ok';
		if (this.rapidBuf.count + this.cutBuf.count + 1 > this.opts.maxSegments) return this.limit(lineNo);
		const buf = kind === 'rapid' ? this.rapidBuf : this.cutBuf;
		const seg0 = buf.count;
		buf.push(this.pos, target);
		this.record(kind, seg0, buf.count, len, lineNo);
		this.pos = target;
		return 'ok';
	}

	private arc(target: Vec3, axisVals: (number | undefined)[], offVals: (number | undefined)[], r: number | undefined, p: number | undefined, lineNo: number): 'ok' | 'limit' {
		const [iu, iv, iw] = PLANES[this.plane];
		const ccw = this.motion === 3;
		const su = this.pos[iu];
		const sv = this.pos[iv];
		const eu = target[iu];
		const ev = target[iv];
		let cu: number;
		let cv: number;
		if (r != null) {
			if (offVals[iu] != null || offVals[iv] != null) throw new LineError('arc');
			if (axisVals[iu] == null && axisVals[iv] == null) throw new LineError('arc');
			const d = Math.hypot(eu - su, ev - sv);
			const ra = Math.abs(r);
			if (!(d > 1e-9) || !(ra > 0)) throw new LineError('arc');
			const half = d / 2;
			if (half > ra * (1 + 1e-6) + 1e-4) throw new LineError('arc');
			const h = Math.sqrt(Math.max(0, ra * ra - half * half));
			// 弦の左の法線。反時計回りで 180° 以下なら中心は左
			const nu = -(ev - sv) / d;
			const nv = (eu - su) / d;
			const s = (ccw !== (r < 0)) ? 1 : -1;
			cu = (su + eu) / 2 + s * h * nu;
			cv = (sv + ev) / 2 + s * h * nv;
		} else {
			const ou = offVals[iu];
			const ov = offVals[iv];
			if (ou == null && ov == null) throw new LineError('arc');
			if (this.arcAbsolute) {
				if (ou == null || ov == null) throw new LineError('arc');
				cu = ou;
				cv = ov;
			} else {
				cu = su + (ou ?? 0);
				cv = sv + (ov ?? 0);
			}
		}
		const r0 = Math.hypot(su - cu, sv - cv);
		const r1 = Math.hypot(eu - cu, ev - cv);
		if (!(r0 > 1e-9) || !(r1 > 1e-9)) throw new LineError('arc');
		const dr = Math.abs(r1 - r0);
		if (dr > RADIUS_TOL_ABS || (dr > RADIUS_TOL_SMALL && dr > RADIUS_TOL_REL * r0)) throw new LineError('arc');
		let turns = 1;
		if (p != null) {
			if (!Number.isInteger(p) || p < 1 || p > 100) throw new LineError('arc');
			turns = p;
		}
		const a0 = Math.atan2(sv - cv, su - cu);
		const a1 = Math.atan2(ev - cv, eu - cu);
		const TWO_PI = 2 * Math.PI;
		const norm = (x: number) => {
			const y = ((x % TWO_PI) + TWO_PI) % TWO_PI;
			return y < 1e-9 || TWO_PI - y < 1e-9 ? TWO_PI : y;
		};
		let sweep = ccw ? norm(a1 - a0) : -norm(a0 - a1);
		sweep += (ccw ? 1 : -1) * TWO_PI * (turns - 1);
		const w0 = this.pos[iw];
		const w1 = target[iw];
		const rmax = Math.max(r0, r1);
		const step = Math.max(STEP_MIN, Math.min(STEP_MAX, CHORD_TOL < rmax ? 2 * Math.acos(1 - CHORD_TOL / rmax) : STEP_MAX));
		const n = Math.max(1, Math.ceil(Math.abs(sweep) / step - 1e-9));
		if (this.rapidBuf.count + this.cutBuf.count + n > this.opts.maxSegments) return this.limit(lineNo);
		const seg0 = this.cutBuf.count;
		let prev: Vec3 = this.pos;
		for (let i = 1; i <= n; i++) {
			let q: Vec3;
			if (i === n) q = target;
			else {
				const t = i / n;
				const a = a0 + sweep * t;
				const rr = r0 + (r1 - r0) * t;
				q = [0, 0, 0];
				q[iu] = cu + rr * Math.cos(a);
				q[iv] = cv + rr * Math.sin(a);
				q[iw] = w0 + (w1 - w0) * t;
			}
			this.cutBuf.push(prev, q);
			prev = q;
		}
		// 長さ: 平面の中は半径の平均 × 角（渦巻きの近似）、垂直な軸の動きと合わせてつる巻き
		const length = Math.hypot(Math.abs(sweep) * (r0 + r1) / 2, w1 - w0);
		this.record('cut', seg0, this.cutBuf.count, length, lineNo);
		this.pos = target;
		return 'ok';
	}
}

function boundsOf(arrays: Float32Array[]): { min: Vec3; max: Vec3 } | null {
	const min: Vec3 = [Infinity, Infinity, Infinity];
	const max: Vec3 = [-Infinity, -Infinity, -Infinity];
	let any = false;
	for (const a of arrays) {
		for (let i = 0; i < a.length; i += 3) {
			any = true;
			for (let k = 0; k < 3; k++) {
				const x = a[i + k];
				if (x < min[k]) min[k] = x;
				if (x > max[k]) max[k] = x;
			}
		}
	}
	return any ? { min, max } : null;
}

/** 原文を行に分ける */
export function gcodeLines(src: string): string[] {
	return src.split(/\r\n|\r|\n/);
}

function runLines(lines: string[], interp: GcodeInterpreter): void {
	for (let i = 0; i < lines.length; i++) {
		if (interp.line(lines[i], i + 1) !== 'ok' || interp.finished) break;
	}
}

/** 全体を一度に（MFM 用） */
export function interpretGcode(src: string, opts: GcodeOptions): GcodeResult {
	const interp = new GcodeInterpreter(opts);
	runLines(gcodeLines(src), interp);
	return interp.result();
}

// ---- MFM の $[gcode …] ----

/** NUL などの制御文字・置き換え文字（バイナリのようなもの） */
const BINARY_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFD]/;

export type GcodeMfmError =
	| { code: 'empty' | 'binary' | 'nothing' }
	| { code: 'tooLong'; max: number }
	| { code: 'tooManyLines'; max: number }
	| { code: 'args'; name: string }
	| { code: 'rapid'; min: number; max: number }
	| { code: 'segments'; max: number; line: number }
	| { code: 'stopped'; notice: GcodeNotice };

export type GcodeMfmInput = {
	/** 引数の行を空にした原文（行番号は原文と同じ） */
	body: string;
	rapid: number;
	/** 最初の行が引数の行 */
	hasArgs: boolean;
};

/** 最初の行が `名前=値` だけなら引数の行（G コードの語には = が無い） */
function argsLine(line: string): Map<string, string> | null {
	const tokens = line.trim().split(/\s+/).filter(x => x !== '');
	if (tokens.length === 0) return null;
	const kv = new Map<string, string>();
	for (const t of tokens) {
		const m = /^([A-Za-z][A-Za-z0-9_]*)=(\S*)$/.exec(t);
		if (m == null) return null;
		kv.set(m[1].toLowerCase(), m[2]);
	}
	return kv;
}

/** $[gcode …] の原文を確かめる（上限・バイナリ・引数）。解くのは runGcodeMfm */
export function readGcodeMfm(src: string): GcodeMfmInput | GcodeMfmError {
	if (src.length > GCODE_MFM_MAX_LENGTH) return { code: 'tooLong', max: GCODE_MFM_MAX_LENGTH };
	if (BINARY_RE.test(src)) return { code: 'binary' };
	const lines = gcodeLines(src);
	if (lines.length > GCODE_MFM_MAX_LINES) return { code: 'tooManyLines', max: GCODE_MFM_MAX_LINES };
	let rapid = GCODE_DEFAULT_RAPID;
	const kv = argsLine(lines[0]);
	if (kv != null) {
		for (const [name, raw] of kv) {
			if (name !== 'rapid') return { code: 'args', name };
			const v = /^(?:\d+\.?\d*|\.\d+)$/.test(raw) ? Number(raw) : NaN;
			if (!(v >= GCODE_RAPID_MIN && v <= GCODE_RAPID_MAX)) return { code: 'rapid', min: GCODE_RAPID_MIN, max: GCODE_RAPID_MAX };
			rapid = v;
		}
		lines[0] = '';
	}
	const body = lines.join('\n');
	if (body.trim() === '') return { code: 'empty' };
	return { body, rapid, hasArgs: kv != null };
}

/** $[gcode …] を解く。描くものが無い・線分の上限を超えたときはエラー */
export function runGcodeMfm(input: GcodeMfmInput): { result: GcodeResult; moves: readonly GcodeMove[] } | GcodeMfmError {
	const interp = new GcodeInterpreter({ rapid: input.rapid, maxSegments: GCODE_MFM_MAX_SEGMENTS });
	runLines(gcodeLines(input.body), interp);
	const result = interp.result();
	if (result.truncated) return { code: 'segments', max: GCODE_MFM_MAX_SEGMENTS, line: result.stoppedAt ?? 0 };
	if (result.cut.length === 0 && result.rapid.length === 0) {
		const stop = result.notices.find(n => n.kind !== 'skipped');
		return stop != null ? { code: 'stopped', notice: stop } : { code: 'nothing' };
	}
	return { result, moves: interp.moves() };
}

/** 線分の配列の i 本目の始点と終点 */
export function segmentAt(a: Float32Array, i: number): [Vec3, Vec3] {
	const o = i * 6;
	return [[a[o], a[o + 1], a[o + 2]], [a[o + 3], a[o + 4], a[o + 5]]];
}

// ---- 図と再生（MFM の部品が使う） ----

/** 早送りも含めた全部の線分の外形（無ければ null） */
export function gcodeExtent(res: GcodeResult): { min: Vec3; max: Vec3 } | null {
	return boundsOf([res.cut, res.rapid].filter(a => a.length > 0));
}

/** 図の下の文に要る値だけ（線分の配列は持たない。添付で大きな配列を持ち続けないため） */
export type GcodeSummary = Pick<GcodeResult, 'cutLength' | 'rapidLength' | 'timeMin' | 'lines' | 'notices' | 'stoppedAt' | 'truncated' | 'units'> & {
	hasCut: boolean;
	/** 切削があれば切削の外形、無ければ早送りも含めた外形 */
	extent: { min: Vec3; max: Vec3 } | null;
	/**
	 * 長さと加工時間が途中までの分のとき、何行目までか（止めた・打ち切った行の前の行）。全部読んだら null。
	 * 時間切れで止めたときは、読み終えた行を partialLine に入れて渡す
	 */
	partialLine: number | null;
};

export function gcodeSummary(res: GcodeResult, timedOutAt: number | null = null): GcodeSummary {
	const hasCut = res.cut.length > 0;
	return {
		cutLength: res.cutLength,
		rapidLength: res.rapidLength,
		timeMin: res.timeMin,
		lines: res.lines,
		notices: res.notices.slice(),
		stoppedAt: res.stoppedAt,
		truncated: res.truncated,
		units: res.units,
		hasCut,
		extent: hasCut ? res.bounds : gcodeExtent(res),
		partialLine: res.stoppedAt != null ? res.stoppedAt - 1 : timedOutAt,
	};
}

/** 分を m:ss（1 時間以上は h:mm:ss）に */
export function gcodeClock(min: number): string {
	const s = Number.isFinite(min) ? Math.max(0, Math.round(min * 60)) : 0;
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const ss = String(s % 60).padStart(2, '0');
	return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/**
 * 再生の時間の目盛り。動きごとの重みの累計（先頭は 0、長さは moves.length + 1）。
 * 加工時間の見積もりがあれば時間で、無ければ長さで重みを付ける
 */
export function gcodeTimeline(moves: readonly GcodeMove[], byTime: boolean): number[] {
	const cum = [0];
	for (const m of moves) cum.push(cum[cum.length - 1] + (byTime && m.minutes != null ? m.minutes : m.length));
	return cum;
}

/** 目盛りの上の位置 t（0〜最後）が、何番目の動きのどこ（0〜1）か */
export function gcodeLocate(cum: readonly number[], t: number): { move: number; frac: number } {
	const n = cum.length - 1;
	if (n <= 0) return { move: 0, frac: 1 };
	if (!(t > 0)) return { move: 0, frac: 0 };
	if (t >= cum[n]) return { move: n - 1, frac: 1 };
	let lo = 0;
	let hi = n - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (cum[mid] <= t) lo = mid; else hi = mid - 1;
	}
	const span = cum[lo + 1] - cum[lo];
	return { move: lo, frac: span > 0 ? Math.min(1, (t - cum[lo]) / span) : 1 };
}

export type GcodeRun = { kind: 'rapid' | 'cut'; done: boolean; pts: Vec3[] };

/**
 * 動きの順に、同じ種類・同じ済み/まだの線分を 1 本の折れ線にまとめる。
 * at の動きの途中までを済み（done）にし、工具の位置を返す。at が null なら全部済みで、工具は最後の点
 */
export function gcodeRuns(res: GcodeResult, moves: readonly GcodeMove[], at: { move: number; frac: number } | null): { runs: GcodeRun[]; tool: Vec3 } {
	const runs: GcodeRun[] = [];
	let tool: Vec3 = [0, 0, 0];
	const add = (kind: 'rapid' | 'cut', done: boolean, a: Vec3, b: Vec3) => {
		const last = runs[runs.length - 1];
		if (last != null && last.kind === kind && last.done === done) {
			last.pts.push(b);
		} else {
			runs.push({ kind, done, pts: [a, b] });
		}
	};
	moves.forEach((m, i) => {
		const arr = m.kind === 'rapid' ? res.rapid : res.cut;
		const nseg = m.seg1 - m.seg0;
		// この動きのうち済みの線分の数（端数は線分の途中で分ける）
		const doneUpTo = at == null || i < at.move ? nseg : i > at.move ? 0 : at.frac * nseg;
		for (let s = 0; s < nseg; s++) {
			const [a, b] = segmentAt(arr, m.seg0 + s);
			if (s + 1 <= doneUpTo) {
				add(m.kind, true, a, b);
				tool = b;
			} else if (s < doneUpTo) {
				const f = doneUpTo - s;
				const c: Vec3 = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
				add(m.kind, true, a, c);
				add(m.kind, false, c, b);
				tool = c;
			} else {
				if (s === 0 && i === (at?.move ?? -1) && doneUpTo === 0) tool = a;
				add(m.kind, false, a, b);
			}
		}
	});
	return { runs, tool };
}
