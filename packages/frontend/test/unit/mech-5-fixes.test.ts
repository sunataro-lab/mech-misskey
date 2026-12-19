/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey の mech.5 で直した、前の版（mech.4）の不具合の試験

import { afterEach, describe, expect, test } from 'vitest';
import { gearDims, parseGear } from '@/utility/gear.js';
import { hasRepeatedAxisRoot, nyquist, poleZero } from '@/utility/control-complex.js';
import { parseTransferFunction } from '@/utility/control.js';
import { emptyDoc, outputTorque, solveSandbox } from '@/utility/gear-sandbox.js';
import type { SandboxDoc, SandboxPart, Shaft } from '@/utility/gear-sandbox.js';
import { parseGdt, parseRa } from '@/utility/drawing-symbols.js';
import { MECH_MFM_LIMITS, MECH_MFM_TOTAL, mechMfmAllowed } from '@@/js/mfm-extra.js';
import { naca4Params } from '@/utility/naca4.js';
import type { Point } from '@/utility/naca4.js';
import { panelNodes, selfIntersects, surfaceAt, trySolveAirfoil } from '@/utility/panel.js';
import { windtunnelFor } from '@/utility/windtunnel.js';
import { StlFormatError, StlTooLargeError, checkStl, fetchWithLimit } from '@/utility/stl.js';

describe('歯車: かみ合いが成り立たない転位の組', () => {
	test('inv αw ≤ 0 の組は寸法を出さない', () => {
		const r = gearDims(parseGear('m2 z20 z20 x=-1,-1')!);
		expect(r.noMesh).toBe(true);
		expect(r.pair).toBeNull();
		// 1 枚ずつの寸法は出す
		expect(r.gears.length).toBe(2);
	});

	test('ふつうの組はこれまでどおり', () => {
		const r = gearDims(parseGear('m2 z20 z40')!);
		expect(r.noMesh).toBe(false);
		expect(r.pair!.a).toBeCloseTo(60, 9);
		expect(r.pair!.operatingAngle).toBeCloseTo(20, 9);
		const s = gearDims(parseGear('m2 z12 z30 x=0.5,0')!);
		expect(s.noMesh).toBe(false);
		expect(s.pair!.operatingAngle).toBeGreaterThan(20);
	});
});

describe('極の配置: 虚軸の上の重根', () => {
	test('重根なら不安定、単根なら安定限界', () => {
		expect(poleZero(parseTransferFunction('1/s^2')).stability).toBe('unstable');
		expect(poleZero(parseTransferFunction('1/(s^2+4)^2')).stability).toBe('unstable');
		expect(poleZero(parseTransferFunction('1/(s(s+1))')).stability).toBe('marginal');
		expect(poleZero(parseTransferFunction('1/(s^2+4)')).stability).toBe('marginal');
		expect(poleZero(parseTransferFunction('1/((s+1)^2)')).stability).toBe('stable');
	});

	test('数値の計算で割れた重根もまとめて見る', () => {
		expect(hasRepeatedAxisRoot([[1e-9, 2], [-1e-9, 2.0000001], [1e-9, -2], [-1e-9, -2.0000001]])).toBe(true);
		expect(hasRepeatedAxisRoot([[0, 2], [0, -2], [0, 3], [0, -3]])).toBe(false);
		// 近いだけの別々の単根（±j と ±1.0005j）は重根でない
		expect(hasRepeatedAxisRoot([[0, 1], [0, -1], [0, 1.0005], [0, -1.0005]])).toBe(false);
	});

	test('近い 2 つの単根は安定限界、3 重根は不安定', () => {
		expect(poleZero(parseTransferFunction('1/((s^2+1)(s^2+1.001))')).stability).toBe('marginal');
		expect(poleZero(parseTransferFunction('1/s^3')).stability).toBe('unstable');
		expect(poleZero(parseTransferFunction('1/(s^2+1)^3')).stability).toBe('unstable');
		// 4 重・5 重の根（10 次まで）も不安定（2 回目の審査。数値の割れが大きくなる）
		for (const f of ['1/s^4', '1/s^5', '1/(s^2+1)^4', '1/(s^2+1)^5', '1/(s^2+4)^4', '1/(s(s^2+1)^4)', '1/(s^2+9)^5']) {
			expect(poleZero(parseTransferFunction(f)).stability, f).toBe('unstable');
		}
	});

	test('ナイキスト: 閉ループの極が虚軸の上の重根なら印を立てる', () => {
		// 閉ループの特性多項式 den + num = s^4 + 2 s^2 + 1 = (s^2 + 1)^2 になる例（den = s^4、num = 2 s^2 + 1）
		const r = nyquist(parseTransferFunction('(2s^2+1)/s^4'), [-2, 2], 50);
		expect(r.closedAxisRepeated).toBe(true);
		const q = nyquist(parseTransferFunction('1/(s+1)'), [-2, 2], 50);
		expect(q.closedAxisRepeated).toBe(false);
	});
});

describe('歯車の砂場: 動力の合計', () => {
	const shaft = (id: string, x: number, y: number, extra: Partial<Shaft> = {}): Shaft => ({ id, x, y, mount: null, motor: null, brake: false, output: false, ...extra });
	const gear = (id: string, s: string, z: number): SandboxPart => ({ id, kind: 'gear', shaft: s, layer: 0, z, m: 2 });
	const doc = (shafts: Shaft[], parts: SandboxPart[]): SandboxDoc => ({ ...emptyDoc(), shafts, parts, belts: [] });

	test('逆向きに回るモーター 2 つの動力が打ち消し合わない', () => {
		// a は +100 rpm・1 N·m、b は −50 rpm・2 N·m（かみ合いで向きが逆になるので食い違わない）
		const d = doc(
			[shaft('a', 0, 0, { motor: { rpm: 100, torque: 1 } }), shaft('b', 60, 0, { motor: { rpm: -50, torque: 2 } }), shaft('c', 0, 60, { output: true })],
			[gear('g1', 'a', 20), gear('g2', 'b', 40), gear('g3', 'c', 40)],
		);
		const sol = solveSandbox(d);
		expect(sol.jammed).toBe(false);
		const k = 2 * Math.PI / 60;
		expect(sol.power).toBeCloseTo(1 * 100 * k + 2 * 50 * k, 9);
		// 出力の軸 c は a とかみ合って −50 rpm
		expect(sol.shafts.c.rpm).toBeCloseTo(-50, 9);
		expect(outputTorque(sol, 'c')!).toBeCloseTo(-(1 * 100 * k + 2 * 50 * k) / (50 * k), 9);
	});
});

describe('表面粗さ: プロトタイプの名前を通さない', () => {
	test('constructor などは読めない', () => {
		expect(parseRa('constructor')).toBeNull();
		expect(parseRa('1.6 toString')).toBeNull();
		expect(parseRa('__proto__')).toBeNull();
		expect(parseRa('1.6 any')).not.toBeNull();
	});
});

describe('1 つのノートに置ける数（mech.5 の D）', () => {
	test('種類ごとの上限を超えたら置かない', () => {
		const counts = new Map<string, number>();
		for (let i = 0; i < MECH_MFM_LIMITS.windtunnel; i++) expect(mechMfmAllowed(counts, 'windtunnel')).toBe(true);
		expect(mechMfmAllowed(counts, 'windtunnel')).toBe(false);
		// ほかの種類は別に数える
		expect(mechMfmAllowed(counts, 'cae')).toBe(true);
	});

	test('種類を問わない合計にも上限がある', () => {
		const counts = new Map<string, number>();
		let allowed = 0;
		for (const name of Object.keys(MECH_MFM_LIMITS)) {
			for (let i = 0; i < 40; i++) if (mechMfmAllowed(counts, name)) allowed++;
		}
		expect(allowed).toBe(MECH_MFM_TOTAL);
	});

	test('本家の MFM と、表に無い名前は数えない', () => {
		const counts = new Map<string, number>();
		for (let i = 0; i < 100; i++) {
			expect(mechMfmAllowed(counts, 'spin')).toBe(true);
			expect(mechMfmAllowed(counts, '__proto__')).toBe(true);
			expect(mechMfmAllowed(counts, 'toString')).toBe(true);
		}
		expect(counts.size).toBe(0);
	});
});

describe('風洞: 解けない翼を受け止める（mech.3 の要修正 1〜3）', () => {
	test('読めるすべての番号が、本番と同じパネル 80 枚で解け、Cl・Cm・Cp が有限', () => {
		// 2026-12-11 に確かめた結果: 読める 9009 個の番号は、80 枚で輪郭が自分と交わるものも解けないものも無い。
		// 交わりを見分ける道は、読める範囲の外の形（下の試験）のための守り
		let n = 0;
		const unsolvable: string[] = [];
		for (let i = 0; i < 10000; i++) {
			const code = String(i).padStart(4, '0');
			const p = naca4Params(code);
			if (p == null) continue;
			const sol = trySolveAirfoil(p, 80);
			if (sol == null) {
				unsolvable.push(code);
				continue;
			}
			const s = surfaceAt(sol, 0.1);
			if (!Number.isFinite(s.cl) || !Number.isFinite(s.cm) || !s.cp.every(Number.isFinite)) throw new Error(code);
			n++;
		}
		expect(unsolvable).toEqual([]);
		expect(n).toBe(9009);
	}, 120000);

	test('輪郭が自分と交わる形は解かずに null', () => {
		for (const p of [{ m: 0.5, p: 0.1, t: 0.3 }, { m: 0.9, p: 0.1, t: 0.99 }]) {
			expect(selfIntersects(panelNodes(p, 80))).toBe(true);
			expect(trySolveAirfoil(p, 80)).toBeNull();
		}
	});

	test('自分と交わる輪郭を見分ける', () => {
		const eight: Point[] = [[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]];
		expect(selfIntersects(eight)).toBe(true);
		expect(selfIntersects(panelNodes(naca4Params('0012')!, 80))).toBe(false);
		expect(selfIntersects(panelNodes(naca4Params('2412')!, 80))).toBe(false);
	});

	test('同じ番号の風洞は 1 回だけ解き、読めない番号は null', () => {
		const a = windtunnelFor('2412');
		expect(a).not.toBeNull();
		expect(windtunnelFor('2412')).toBe(a);
		expect(windtunnelFor('abcd')).toBeNull();
		// 何種類も開いても、古いものから捨てる（同じ番号はまた解き直す）
		for (const code of ['0006', '0008', '0010', '0012', '0015', '0018', '0021', '0024', '0030']) windtunnelFor(code);
		expect(windtunnelFor('2412')).not.toBe(a);
	});
});

function binaryStl(declared: number, actual: number, header = 'binary'): ArrayBuffer {
	const buf = new ArrayBuffer(84 + 50 * actual);
	new Uint8Array(buf).set(new TextEncoder().encode(header));
	new DataView(buf).setUint32(80, declared, true);
	return buf;
}

const ascii = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const FACET_SOLID = 'solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid a\n';

describe('STL: 読む前に大きさと形を確かめる（mech.2 の要修正 1）', () => {
	test('大きさの合うバイナリと、閉じた ASCII は通す', () => {
		expect(checkStl(binaryStl(3, 3))).toBe('binary');
		// ヘッダーが solid で始まるバイナリ（よくある）でも、大きさが合えばバイナリ
		expect(checkStl(binaryStl(2, 2, 'solid part'))).toBe('binary');
		// BOM などのあと（0〜4 バイト目）から solid が始まるものは、STLLoader と同じく ASCII と見る
		expect(checkStl(ascii('\ufeffsolid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid a\n'))).toBe('ascii');
		expect(() => checkStl(binaryStl(1, 1, 'xxsolid header'))).not.toThrow();
		expect(checkStl(ascii('solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid a\n'))).toBe('ascii');
	});

	test('三角形の数がうそのバイナリ・短すぎるもの・切れた ASCII は読まない', () => {
		const bad: ArrayBuffer[] = [
			binaryStl(0xffffffff, 1),
			binaryStl(1000, 2),
			binaryStl(0, 0),
			new ArrayBuffer(10),
			new ArrayBuffer(0),
			ascii('solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\n'),
			ascii('solid a\nendsolid a\n'),
			// STLLoader と見分け方が食い違わないこと（2 回目の審査）: 先頭に空白が 5 バイト以上ある solid はバイナリとして読まれる
			binaryStl(0xffffff, 1, '      solid a facet endfacet endsolid'),
			// endfacet の無い facet がたくさん並ぶもの
			ascii('solid a\n' + 'facet normal 0 0 1\n'.repeat(1000) + 'endfacet\nendsolid a\n'),
			// 数は合っても順が崩れたもの（3 回目の審査）: endfacet を先に並べ、facet をあとに並べる
			ascii('solid a\n' + 'endfacet\n'.repeat(1000) + 'facet normal 0 0 1\n'.repeat(1000) + 'endsolid a\n'),
			// 正しい solid のあとに、閉じの無い solid がたくさん並ぶもの（endsolid はあるので、有無だけでは通っていた）
			ascii(FACET_SOLID + 'solid\n'.repeat(1000)),
			// facet の中の endsolid、solid の外の facet
			ascii('solid a\nfacet normal 0 0 1\nendsolid a\nendfacet\n'),
			ascii(FACET_SOLID + 'facet normal 0 0 1\nendfacet\n'),
		];
		for (const b of bad) expect(() => checkStl(b)).toThrow(StlFormatError);
	});

	test('正しく閉じた solid が続くものは通し、大きなものも一度で読み終える', () => {
		expect(checkStl(ascii(FACET_SOLID + FACET_SOLID))).toBe('ascii');
		// 名前に小文字の solid を含むもの（mech.12 で通すようにした。solid の中の solid は数えない）
		expect(checkStl(ascii('solid solidbody\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid solidbody\n'))).toBe('ascii');
		const facet = 'facet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\n';
		const big = ascii('solid a\n' + facet.repeat(100000) + 'endsolid a\n');
		const t0 = performance.now();
		expect(checkStl(big)).toBe('ascii');
		expect(performance.now() - t0).toBeLessThan(5000);
	});
});

describe('fetchWithLimit: 上限を超えたら途中でやめる（mech.2 の要修正 3）', () => {
	// happy-dom では window の fetch を差し替え、window の無いところ（bun など）では window ごと置く
	const g = globalThis as unknown as { window?: { fetch: unknown } };
	const hadWindow = g.window != null;
	const realFetch = g.window?.fetch;

	function stubFetch(make: () => Response) {
		const fetch = async () => make();
		if (hadWindow) g.window!.fetch = fetch;
		else g.window = { fetch };
	}

	function restore() {
		if (hadWindow) g.window!.fetch = realFetch;
		else delete g.window;
	}

	afterEach(restore);

	test('上限までなら全部読む', async () => {
		stubFetch(() => new Response(new Uint8Array(100)));
		expect((await fetchWithLimit('https://example.invalid/a', 100)).byteLength).toBe(100);
	});

	test('Content-Length が上限を超えると読まない', async () => {
		stubFetch(() => new Response(new Uint8Array(10), { headers: { 'content-length': '1000' } }));
		await expect(fetchWithLimit('https://example.invalid/a', 100)).rejects.toBeInstanceOf(StlTooLargeError);
	});

	test('Content-Length を付けない・偽る相手でも、読んだ量で止める', async () => {
		let pulled = 0;
		stubFetch(() => new Response(new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled++;
				controller.enqueue(new Uint8Array(64));
				if (pulled > 1000) controller.close();
			},
		})));
		await expect(fetchWithLimit('https://example.invalid/a', 200)).rejects.toBeInstanceOf(StlTooLargeError);
		expect(pulled).toBeLessThan(20);
	});

	test('HTTP のエラーは投げる', async () => {
		stubFetch(() => new Response('no', { status: 404 }));
		await expect(fetchWithLimit('https://example.invalid/a', 100)).rejects.toThrow('HTTP 404');
	});
});

describe('表面粗さ・幾何公差: 数の桁に上限（mech.4 の軽微）', () => {
	test('ふつうの桁は通す', () => {
		expect(parseRa('Ra0.0125')?.value).toBe('0.0125');
		expect(parseRa('Rz1600')).toBeNull(); // 1000 を超える
		expect(parseRa('Rz400')?.value).toBe('400');
		expect('params' in parseGdt('position dia0.05 A B')).toBe(true);
	});

	test('桁の多い数は読まない', () => {
		expect(parseRa('Ra1.6000000000')).toBeNull();
		expect(parseRa('Ra0.0010000000000')).toBeNull();
		expect(parseGdt('flatness 0.0500000000')).toEqual({ error: 'invalid' });
	});
});
