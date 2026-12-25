/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 添付の GLB・3MF に共通の、形のデータと断る理由（Mech-Misskey で追加。mech.16）。three.js は使わない

/** 配置したあとの三角形の合計の上限（STL の上限 32 MB とほぼ同じ重さ） */
export const MESH_MAX_TRIANGLES = 700000;
/** 座標の大きさの上限 [mm]（配置したあと） */
export const MESH_MAX_COORD = 1e12;

/**
 * 断る理由。
 * broken 形が崩れている / empty 描く三角形が無い / external 外のファイルを参照 / unsupported 扱わない形式 /
 * split 部品が別のファイル / encrypted 暗号化 / coord 座標が大きすぎるか数でない / limit 上限を超えた（limit に何の上限か）
 */
export type MeshFileReason = 'broken' | 'empty' | 'external' | 'unsupported' | 'split' | 'encrypted' | 'coord' | 'limit';
export type MeshFileLimit = 'triangles' | 'placements' | 'draws' | 'nodes' | 'depth' | 'entries' | 'json' | 'unpacked';

export class MeshFileError extends Error {
	constructor(
		public readonly reason: MeshFileReason,
		detail: string,
		/** 超えた上限と、その値（reason が limit のとき） */
		public readonly limit: MeshFileLimit | null = null,
		public readonly max = 0,
	) {
		super(`${reason}: ${detail}`);
	}
}

export function overLimit(limit: MeshFileLimit, max: number, detail: string): MeshFileError {
	return new MeshFileError('limit', `${limit} ${detail}`, limit, max);
}

export type MeshData = {
	triangles: number;
	/** 外形の寸法 [mm]（x, y, z。Z が上） */
	size: [number, number, number];
	/** 三角形ごとの頂点（9 個ずつ）。外形の真ん中を原点に、真ん中から角までを 1 にそろえてある */
	positions: Float32Array;
	/** 頂点の色（線形 RGB を 0〜65535 で）。色の指定が無ければ null */
	colors: Uint16Array | null;
	/** 描かなかったものがある */
	skipped: boolean;
};

/** 頂点を 1 つ置く。x・y・z は配置したあとの mm（Z が上）、r・g・b は線形の 0〜1 */
export type PutVertex = (x: number, y: number, z: number, r: number, g: number, b: number) => void;

/**
 * 三角形の頂点を順に置いていく walk を 2 回呼び、1 回目で外形、2 回目で配列を作る
 * （原点から遠い形でも、単精度に直す前に真ん中を引けるように）。triangles は walk が置く三角形の数
 */
export async function buildMesh(triangles: number, hasColor: boolean, skipped: boolean, walk: (put: PutVertex) => Promise<void>): Promise<MeshData> {
	if (triangles === 0) throw new MeshFileError('empty', 'no triangles');
	if (!(triangles <= MESH_MAX_TRIANGLES)) throw overLimit('triangles', MESH_MAX_TRIANGLES, String(triangles));
	let x0 = Infinity; let y0 = Infinity; let z0 = Infinity;
	let x1 = -Infinity; let y1 = -Infinity; let z1 = -Infinity;
	let count = 0;
	await walk((x, y, z) => {
		// NaN もここで落ちる
		if (!(Math.abs(x) <= MESH_MAX_COORD && Math.abs(y) <= MESH_MAX_COORD && Math.abs(z) <= MESH_MAX_COORD)) {
			throw new MeshFileError('coord', `${x}, ${y}, ${z}`);
		}
		if (x < x0) x0 = x;
		if (x > x1) x1 = x;
		if (y < y0) y0 = y;
		if (y > y1) y1 = y;
		if (z < z0) z0 = z;
		if (z > z1) z1 = z;
		count++;
	});
	if (count !== triangles * 3) throw new MeshFileError('broken', 'vertex count mismatch');
	const size: [number, number, number] = [x1 - x0, y1 - y0, z1 - z0];
	const radius = Math.hypot(...size) / 2;
	if (!(radius > 0)) throw new MeshFileError('empty', 'all vertices are at one point');
	const cx = x0 + size[0] / 2;
	const cy = y0 + size[1] / 2;
	const cz = z0 + size[2] / 2;
	const positions = new Float32Array(triangles * 9);
	const colors = hasColor ? new Uint16Array(triangles * 9) : null;
	const to16 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 65535);
	let at = 0;
	await walk((x, y, z, r, g, b) => {
		positions[at] = (x - cx) / radius;
		positions[at + 1] = (y - cy) / radius;
		positions[at + 2] = (z - cz) / radius;
		if (colors != null) {
			colors[at] = to16(r);
			colors[at + 1] = to16(g);
			colors[at + 2] = to16(b);
		}
		at += 3;
	});
	return { triangles, size, positions, colors, skipped };
}

/** 何個の三角形ごとに時計を見るか */
export const MESH_TICK = 1024;
