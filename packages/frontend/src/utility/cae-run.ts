/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の 1 回の計算（メッシュを作って解く）。Web Worker の中でも、画面の側でも同じものを使う（Mech-Misskey で追加。mech.5）

import { MeshError, buildMesh } from '@/utility/cae-mesh.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { CaeSolveError, optimizeTopology, solveModes, solveStatic } from '@/utility/cae-fem.js';
import type { CaeField, CaeMode, TopoStep } from '@/utility/cae-fem.js';
import { solveHeat } from '@/utility/cae-heat.js';
import type { CaeHeatField } from '@/utility/cae-heat.js';
import { checkGeometry } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { analysisProblem } from '@/utility/cae-presets.js';
import type { CaeAnalysis, CaeAnalysisProblem } from '@/utility/cae-presets.js';
import { meshFingerprint } from '@/utility/cae-export.js';

/** 節点の数の上限（静解析・固有振動・熱伝導。トポロジー最適化は繰り返すので小さく。熱は 1 節点 1 自由度なので静解析と同じでも軽い） */
export const CAE_MAX_NODES = { static: 6000, modal: 4000, topology: 1600, heat: 6000 } as const;

export type CaeRequest = {
	analysis: CaeAnalysis;
	model: CaeModel;
	/** 固有振動の数 */
	modes?: number;
	volFrac?: number;
	iterations?: number;
	/**
	 * 静解析で、一様な ΔT の代わりに使う節点ごとの温度の変化 [K]（熱伝導の温度 − 基準温度。mech.11、編集ページだけ）。
	 * fingerprint は熱伝導を解いたときのメッシュの印。作り直したメッシュの印と違えば解かない
	 */
	temp?: { dT: number[]; fingerprint: string };
};

export type CaeErrorCode = 'geometry' | 'tooMany' | 'holeSmall' | 'mesh' | 'unstable' | 'noSupport' | 'noLoad' | 'tempMismatch' | CaeAnalysisProblem | 'failed' | 'timeout' | 'cancelled' | 'unsupported';

export type CaeResult =
	| { ok: true; analysis: 'static'; mesh: CaeMesh; field: CaeField }
	| { ok: true; analysis: 'modal'; mesh: CaeMesh; modes: CaeMode[] }
	| { ok: true; analysis: 'topology'; mesh: CaeMesh; topo: TopoStep }
	| { ok: true; analysis: 'heat'; mesh: CaeMesh; heat: CaeHeatField }
	| { ok: false; code: CaeErrorCode };

/** waiting は、ほかの計算が終わるのを待っている間だけ true（2026.12.0-mech.8） */
export type CaeProgress = { p: number; waiting?: boolean; mesh?: CaeMesh; density?: Float64Array };

export function runCae(req: CaeRequest, onProgress?: (p: CaeProgress) => void): CaeResult {
	if (checkGeometry(req.model) !== 'ok') return { ok: false, code: 'geometry' };
	// モデルの中身がその計算に合わないものは、画面だけでなくここでも断る（2026.12.0-mech.8）
	const problem = analysisProblem(req.model, req.analysis);
	if (problem != null) return { ok: false, code: problem };
	let mesh: CaeMesh;
	try {
		mesh = buildMesh(req.model, { maxNodes: CAE_MAX_NODES[req.analysis] });
	} catch (err) {
		if (err instanceof MeshError) return { ok: false, code: err.code === 'failed' ? 'mesh' : err.code };
		return { ok: false, code: 'mesh' };
	}
	onProgress?.({ p: 0.05, mesh });
	try {
		switch (req.analysis) {
			case 'static': {
				let temp: Float64Array | null = null;
				if (req.temp != null) {
					if (meshFingerprint(mesh) !== req.temp.fingerprint) return { ok: false, code: 'tempMismatch' };
					temp = Float64Array.from(req.temp.dT);
				}
				return { ok: true, analysis: 'static', mesh, field: solveStatic(req.model, mesh, undefined, temp) };
			}
			case 'modal':
				return { ok: true, analysis: 'modal', mesh, modes: solveModes(req.model, mesh, Math.min(6, Math.max(1, req.modes ?? 4)), p => onProgress?.({ p: 0.05 + 0.95 * p })) };
			case 'topology': {
				const iterations = Math.min(80, Math.max(1, req.iterations ?? 40));
				const topo = optimizeTopology(req.model, mesh, {
					volFrac: req.volFrac,
					iterations,
					onStep: s => onProgress?.({ p: 0.05 + 0.95 * s.iteration / iterations, density: s.density }),
				});
				return { ok: true, analysis: 'topology', mesh, topo };
			}
			case 'heat':
				return { ok: true, analysis: 'heat', mesh, heat: solveHeat(req.model, mesh, p => onProgress?.({ p: 0.05 + 0.95 * p })) };
		}
	} catch (err) {
		if (err instanceof CaeSolveError) return { ok: false, code: err.code };
		return { ok: false, code: 'failed' };
	}
}
