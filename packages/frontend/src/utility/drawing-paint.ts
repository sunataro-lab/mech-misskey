/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 図面を少しずつ描くときの、区切り方と上限（Mech-Misskey で追加。mech.16）。DXF と Gerber で共通。
// 1 つのパスが大きいほど、また中の辺が交わるほど、塗る時間は辺の数の 2 乗に近く伸びるので、パスを小さく分ける

/** 1 つのパスに入れる線・図形の数の目安 */
export const PATH_MAX_ITEMS = 200;
/** 1 つのパスに入れる、円弧を分けたあとの線分の数の目安 */
export const PATH_MAX_EDGES = 10000;
/** 図形 1 つの、円弧を分けたあとの辺の数の上限 */
export const SHAPE_MAX_EDGES = 400000;
/**
 * 図形 1 つの「辺の数 × 横に切ったときに横切る辺の数の平均」の上限。
 * でたらめに交わる 1 本の輪郭なら約 13,000 辺、間を空けて並ぶ配線の面なら 10 万辺を超えても収まる
 */
export const SHAPE_MAX_WORK = 6e7;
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
