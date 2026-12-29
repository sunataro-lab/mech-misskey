/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 2 次元の CAE の 1 回の計算（メッシュを作って解く）。Web Worker の中でも、画面の側でも同じものを使う（Mech-Misskey で追加。mech.5）

import { MeshError, buildMesh } from '@/utility/cae-mesh.js';
import type { CaeMesh } from '@/utility/cae-mesh.js';
import { CaeSolveError, optimizeTopology, solveModes, solveStatic } from '@/utility/cae-fem.js';
import type { CaeField, CaeMode, TopoStep } from '@/utility/cae-fem.js';
import { estimateError, refineStatic, sharpCorners, singularAt } from '@/utility/cae-adapt.js';
import type { AdaptRound, AdaptStop, CaeErrorEstimate } from '@/utility/cae-adapt.js';
import { solveBuckling } from '@/utility/cae-buckling.js';
import type { CaeBuckling } from '@/utility/cae-buckling.js';
import { solveHeat } from '@/utility/cae-heat.js';
import type { CaeHeatField } from '@/utility/cae-heat.js';
import { checkGeometry } from '@/utility/cae-model.js';
import type { CaeModel } from '@/utility/cae-model.js';
import { analysisProblem } from '@/utility/cae-presets.js';
import type { CaeAnalysis, CaeAnalysisProblem } from '@/utility/cae-presets.js';
import { meshFingerprint } from '@/utility/cae-export.js';

/** 節点の数の上限（静解析・固有振動・座屈・熱伝導。トポロジー最適化は繰り返すので小さく。熱は 1 節点 1 自由度なので静解析と同じでも軽い） */
export const CAE_MAX_NODES = { static: 6000, modal: 4000, buckling: 4000, topology: 1600, heat: 6000 } as const;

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
	/** 静解析で、誤差の目安を見ながらメッシュを自動で細かくして解き直す（2026.12.0-mech.8。押したときだけ） */
	refine?: boolean;
};

/** 自動の細分化の記録（2026.12.0-mech.8） */
export type CaeAdaptInfo = {
	/**
	 * 回ごとの節点の数、誤差の目安（0〜1）、最大のミーゼス応力 [MPa]（直交異方性の材料なら強度比の逆数）。
	 * bore は、細分化のあとに、中心の穴の面に節点を多く回して解き直したもの
	 */
	rounds: { nodes: number; eta: number; peak: number; bore?: true }[];
	/** 止めた理由。null はまだ途中。timeout・cancelled・failed では、そこまでの結果が残る */
	stop: AdaptStop | 'timeout' | 'cancelled' | null;
	/** 鋭い入り隅の頂点の番号（細かくするほど応力が上がり続ける所） */
	sharp: number[];
	/** 最大の応力の点が、応力がいくらでも大きくなりうる所の近くか（singularAt） */
	singular: 'sharp' | 'edge' | null;
};

export type CaeErrorCode = 'geometry' | 'tooMany' | 'holeSmall' | 'mesh' | 'unstable' | 'noSupport' | 'noLoad' | 'tempMismatch' | CaeAnalysisProblem | 'refineTemp' | 'failed' | 'timeout' | 'cancelled' | 'unsupported';

export type CaeStaticResult = { ok: true; analysis: 'static'; mesh: CaeMesh; field: CaeField; error: CaeErrorEstimate; adapt?: CaeAdaptInfo };

export type CaeResult =
	| CaeStaticResult
	| { ok: true; analysis: 'buckling'; mesh: CaeMesh; buckling: CaeBuckling }
	| { ok: true; analysis: 'modal'; mesh: CaeMesh; modes: CaeMode[] }
	| { ok: true; analysis: 'topology'; mesh: CaeMesh; topo: TopoStep }
	| { ok: true; analysis: 'heat'; mesh: CaeMesh; heat: CaeHeatField }
	| { ok: false; code: CaeErrorCode };

/** partial は、自動の細分化の途中の結果（時間切れや中止でも残す。2026.12.0-mech.8）。waiting は、ほかの計算が終わるのを待っている間だけ true（2026.12.0-mech.8） */
export type CaeProgress = { p: number; waiting?: boolean; mesh?: CaeMesh; density?: Float64Array; partial?: CaeStaticResult };

function meshErrorCode(err: MeshError): CaeErrorCode {
	return err.code === 'failed' ? 'mesh' : err.code;
}

/** 細分化の回数（初めのメッシュのあと） */
const REFINE_ROUNDS = 3;

/** 自動の細分化つきの静解析（2026.12.0-mech.8）。1 回解くたびに、そこまでの結果を onProgress で渡す */
function runRefine(req: CaeRequest, onProgress?: (p: CaeProgress) => void): CaeResult {
	// 熱伝導の温度の分布は、解いたときのメッシュの節点の値なので、メッシュが変わると合わない
	if (req.temp != null) return { ok: false, code: 'refineTemp' };
	const sharp = sharpCorners(req.model);
	const rounds: CaeAdaptInfo['rounds'] = [];
	const toResult = (r: AdaptRound, stop: AdaptStop | null): CaeStaticResult => ({ ok: true, analysis: 'static', mesh: r.mesh, field: r.field, error: r.error, adapt: { rounds: [...rounds], stop, sharp, singular: singularAt(req.model, r.mesh, r.peak.node) } });
	try {
		const done = refineStatic(req.model, {
			maxNodes: CAE_MAX_NODES.static,
			rounds: REFINE_ROUNDS,
			onRound: r => {
				rounds.push({ nodes: r.nodes, eta: r.error.eta, peak: r.peak.value, ...(r.bore ? { bore: true as const } : {}) });
				// 後の回ほど節点が多く、長くかかる
				onProgress?.({ p: [0.1, 0.25, 0.5, 1][Math.min(3, r.round)], partial: toResult(r, null) });
			},
		});
		return toResult(done.rounds[done.rounds.length - 1], done.stop);
	} catch (err) {
		if (err instanceof MeshError) return { ok: false, code: meshErrorCode(err) };
		if (err instanceof CaeSolveError) return { ok: false, code: err.code };
		return { ok: false, code: 'failed' };
	}
}

export function runCae(req: CaeRequest, onProgress?: (p: CaeProgress) => void): CaeResult {
	if (checkGeometry(req.model) !== 'ok') return { ok: false, code: 'geometry' };
	// モデルの中身がその計算に合わないものは、画面だけでなくここでも断る（2026.12.0-mech.8）
	const problem = analysisProblem(req.model, req.analysis);
	if (problem != null) return { ok: false, code: problem };
	if (req.analysis === 'static' && req.refine === true) return runRefine(req, onProgress);
	let mesh: CaeMesh;
	try {
		mesh = buildMesh(req.model, { maxNodes: CAE_MAX_NODES[req.analysis] });
	} catch (err) {
		return { ok: false, code: err instanceof MeshError ? meshErrorCode(err) : 'mesh' };
	}
	onProgress?.({ p: 0.05, mesh });
	try {
		switch (req.analysis) {
			case 'static': {
				let temp: Float64Array | null = null;
				if (req.temp != null) {
					if (meshFingerprint(mesh, req.model) !== req.temp.fingerprint) return { ok: false, code: 'tempMismatch' };
					temp = Float64Array.from(req.temp.dT);
				}
				const field = solveStatic(req.model, mesh, undefined, temp);
				return { ok: true, analysis: 'static', mesh, field, error: estimateError(req.model, mesh, field, temp) };
			}
			case 'modal':
				return { ok: true, analysis: 'modal', mesh, modes: solveModes(req.model, mesh, Math.min(6, Math.max(1, req.modes ?? 4)), p => onProgress?.({ p: 0.05 + 0.95 * p })) };
			case 'buckling':
				return { ok: true, analysis: 'buckling', mesh, buckling: solveBuckling(req.model, mesh, { count: 3, onProgress: p => onProgress?.({ p: 0.05 + 0.95 * p }) }) };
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
