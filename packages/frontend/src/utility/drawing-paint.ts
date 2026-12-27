/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 図面を少しずつ描くときの、区切り方と上限（Mech-Misskey で追加。mech.16）。DXF と Gerber で共通。
// 1 つのパスの中で辺が交わるほど、塗る時間は辺の数の 2 乗に近く伸びるので、パスを小さく分け、
// 分けられない図形は、交わりうる辺の組の数（FillLoad）が多すぎれば塗らない

/** 1 つのパスに入れる線・図形の数の目安 */
export const PATH_MAX_ITEMS = 200;
/** 1 つのパスに入れる、円弧を分けたあとの線分の数の目安 */
export const PATH_MAX_EDGES = 10000;
/**
 * 引くだけのパスに入れる、円弧を分けたあとの線分の数の目安。太い円弧は、
 * 線分ごとにできる継ぎ目の辺が円の真ん中で交わるので、塗るときより小さく分ける
 */
export const STROKE_MAX_EDGES = 1000;
/** 図形 1 つの、円弧を分けたあとの辺の数の上限 */
export const SHAPE_MAX_EDGES = 400000;
/**
 * 図形 1 つの手間（FillLoad の work）の上限。塗るのに 200 ms ほど掛かる大きさ。
 * でたらめに交わる 1 本の輪郭なら約 1 万辺、穴や格子のように交わらない面なら 15 万辺を超えても収まる
 */
export const SHAPE_MAX_WORK = 3e7;
/** 高さ 1 px の辺を塗る手間を、辺の組いくつ分と数えるか */
const ROW_COST = 6;
/** 交わりうる辺の組を数えるときに、画面を分ける数（縦と横） */
const LOAD_BANDS = 64;
const LOAD_COLUMNS = 512;
/** 1 行が横切る辺の数（帯の中の平均）の上限。交わらなくても、多いと並びをたどる手間が増える */
const ROW_MAX_EDGES = 40000;
/** 描く命令を、およそ何個ためるごとに描き終えさせて時計を見るか */
const PAINT_STEP = 5000;
/** パス 1 つを塗る・引く手間を、線分いくつ分と数えるか */
const DRAW_COST = 100;

export type PaintResult = {
	/** 時間の上限で止めずに、終わりまで描いた */
	complete: boolean;
	/** 辺の交わりが多すぎて塗らなかった図形の数 */
	skipped: number;
};

/**
 * 図形 1 つを塗る手間の見積もり。塗る処理は、横の 1 行ごとに、横切る辺を左から順に並べ直すので、
 * 手間は「辺の高さの合計」と「辺が交わって入れ替わる回数」で決まる。
 * 交わる回数は、画面を縦に LOAD_BANDS の帯に分け、同じ帯の中で x の範囲が重なる辺の組を数えて代える。
 * 交わる 2 辺は、交わる所の帯で必ず重なり、範囲は升目の外側へ広げて数えるので、分け方が粗くても少なくはならない
 */
export class FillLoad {
	private starts = new Int32Array(LOAD_BANDS * LOAD_COLUMNS);
	/** 範囲がその升目で終わる辺の数 */
	private ends = new Int32Array(LOAD_BANDS * LOAD_COLUMNS);
	/** 帯ごとの、辺の高さの合計 [px] */
	private heights = new Float64Array(LOAD_BANDS);
	private rows = 0;

	constructor(private width: number, private height: number) {}

	public clear(): void {
		this.starts.fill(0);
		this.ends.fill(0);
		this.heights.fill(0);
		this.rows = 0;
	}

	/** 高さだけで上限を超えた */
	private get isTall(): boolean {
		return this.rows * ROW_COST > SHAPE_MAX_WORK;
	}

	/** 辺を足す。座標は px */
	public add(ax: number, ay: number, bx: number, by: number): void {
		// 水平な辺は、どの行も横切らない
		if (ay === by) return;
		const [x0, y0, x1, y1] = ay < by ? [ax, ay, bx, by] : [bx, by, ax, ay];
		if (y1 < 0 || y0 > this.height) return;
		const top = Math.max(0, y0);
		const bottom = Math.min(this.height, y1);
		this.rows += bottom - top;
		// 画面の左右の外にある所では、交わりは計算されない
		if (Math.max(x0, x1) < 0 || Math.min(x0, x1) > this.width || this.isTall) return;
		const band = this.height / LOAD_BANDS;
		const last = Math.min(LOAD_BANDS - 1, Math.floor(bottom / band));
		// ごく薄い辺は、割り算の誤差が大きいので、どの帯でも全体の幅で数える
		const slope = y1 - y0 < 0.01 ? null : (x1 - x0) / (y1 - y0);
		for (let r = Math.min(last, Math.floor(top / band)); r <= last; r++) {
			const p = slope == null ? x0 : x0 + (Math.max(top, r * band) - y0) * slope;
			const q = slope == null ? x1 : x0 + (Math.min(bottom, (r + 1) * band) - y0) * slope;
			const left = Math.min(p, q);
			const right = Math.max(p, q);
			if (right < 0 || left > this.width) continue;
			this.starts[r * LOAD_COLUMNS + this.column(left)]++;
			this.ends[r * LOAD_COLUMNS + this.column(right)]++;
			this.heights[r] += Math.min(bottom, (r + 1) * band) - Math.max(top, r * band);
		}
	}

	private column(x: number): number {
		return Math.max(0, Math.min(LOAD_COLUMNS - 1, Math.floor(x / this.width * LOAD_COLUMNS)));
	}

	/** 交わりうる辺の組の数。同じ組が 2 つの帯で重なれば 2 つと数える */
	public pairs(): number {
		let n = 0;
		for (let r = 0; r < LOAD_BANDS; r++) {
			let open = 0;
			for (let k = r * LOAD_COLUMNS; k < (r + 1) * LOAD_COLUMNS; k++) {
				const s = this.starts[k];
				n += s * open + s * (s - 1) / 2;
				open += s - this.ends[k];
			}
		}
		return n;
	}

	public work(): number {
		if (this.isTall || Math.max(...this.heights) > ROW_MAX_EDGES * this.height / LOAD_BANDS) return Infinity;
		return this.pairs() + this.rows * ROW_COST;
	}

	/** 辺の数だけから分かる、手間の上限。これが小さければ、数えなくてよい */
	public static most(edges: number, height: number): number {
		return edges * (edges - 1) / 2 + edges * height * ROW_COST;
	}
}

/** 描いた手間を数え、区切りごとに、ためてある命令を実際に描かせる */
export class PaintMeter {
	private cost = 0;

	constructor(private ctx: Pick<CanvasRenderingContext2D, 'getImageData'>) {}

	/** edges は足した線分、draws は塗った・引いたパスの数。区切りに届いたら true */
	public isFull(edges: number, draws: number, extra = 0): boolean {
		this.cost += edges + draws * DRAW_COST + extra;
		if (this.cost < PAINT_STEP) return false;
		this.cost = 0;
		// canvas は命令をためて後で描くので、1 点を読んで描き終えさせる
		this.ctx.getImageData(0, 0, 1, 1);
		return true;
	}
}
