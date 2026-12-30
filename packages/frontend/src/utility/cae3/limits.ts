/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// STL の 3 次元 CAE の上限（Mech-Misskey で追加）

import { STL_MAX_BYTES } from '@/utility/stl.js';

export const CAE3_LIMITS = {
	/** STL のファイルの大きさ [byte]（3D 表示と同じ） */
	stlBytes: STL_MAX_BYTES,
	/** 解析できる三角形の数 */
	triangles: 200_000,
	/** 要素の数（形の中の要素と、面にかかる要素の合計） */
	cellsMin: 200,
	cellsDefault: 2000,
	cellsMax: 6000,
	/** 粗いほうの要素の数は、細かいほうのこの割合 */
	coarseRatio: 0.35,
	/** 粗いほうの要素の数の下限 */
	coarseMin: 60,
	/** 粗いほうの要素の数が、細かいほうのこの割合を超えたら、2 つの差は細かさの影響の目安にならない */
	coarseClose: 0.6,
	/** 形を囲む直方体の格子の数（細長い形を斜めに置いたときに大きくなる） */
	gridCells: 1_000_000,
	/** 計算の配列の合計の見積もり [byte] */
	memory: 150 * 1024 * 1024,
	/** 粗いのと細かいのを合わせた時間 [ms]（順番を待つ時間は入れない） */
	timeout: 180_000,
	/** 共役勾配法の反復 */
	iterations: 1500,
	/** 固定と荷重を付ける面の数の合計 */
	faces: 32,
	/** 面を広げる角度 [°] */
	angleMin: 0.1,
	angleMax: 80,
	/** 形の大きさ（囲む直方体のいちばん長い辺） [mm] */
	sizeMin: 1e-3,
	sizeMax: 1e6,
	/** 力 [N]、圧力 [MPa]、加速度 [m/s²] の大きさ */
	force: 1e9,
	pressure: 1e5,
	accel: 1e5,
	/** JSON のファイルの大きさ [byte] */
	fileBytes: 64 * 1024,
	/** 材料の名前と、STL のファイルの名前の長さ [文字] */
	materialName: 40,
	stlName: 200,
} as const;
