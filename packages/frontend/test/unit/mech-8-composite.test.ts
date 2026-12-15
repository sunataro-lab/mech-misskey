/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した複合材料の芯（mech.8: 積層の書き方・古典積層理論・破壊基準・複合則・向きごとの弾性率・サンドイッチパネル）の試験

import { describe, expect, test } from 'vitest';
import {
	LAMINA_PRESETS, abd, bendTwist, effectiveModuli, failureEnvelope, failureIndex, firstPlyFailure, halpinTsai, isSymmetric,
	laminaProblem, layupLabel, loadFactor, mixture, offAxisEx, parseEpolar, parseLaminate, parseLayup, parseMixrule,
	parsePlyfail, parseSandwich, respond, rotatedModuli, solveSandwich,
} from '@/utility/composite.js';
import type { Lamina, V3 } from '@/utility/composite.js';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

const iso = (E: number, nu: number, t: number): Lamina => ({
	E1: E, E2: E, G12: E / (2 * (1 + nu)), nu12: nu, a1: 0, a2: 0, Xt: 100, Xc: 100, Yt: 100, Yc: 100, S: 50, t,
});

describe('積層の書き方', () => {
	test('かっこ・±・対称・繰り返し・同じ層の枚数を読む', () => {
		expect(parseLayup('(0/±45/90)s')).toEqual([0, 45, -45, 90, 90, -45, 45, 0]);
		expect(parseLayup('(0/+-45/90)s')).toEqual([0, 45, -45, 90, 90, -45, 45, 0]);
		expect(parseLayup('(0/90)2s')).toEqual([0, 90, 0, 90, 90, 0, 90, 0]);
		expect(parseLayup('(0/90)2')).toEqual([0, 90, 0, 90]);
		expect(parseLayup('0_2/90')).toEqual([0, 0, 90]);
		expect(parseLayup('0')).toEqual([0]);
		expect(parseLayup('−30/30')).toEqual([-30, 30]);
		expect(parseLayup('(±0)s')).toEqual([0, 0, 0, 0]);
	});

	test('読めない書き方は null（角かっこ・入れ子・範囲の外・数の書き間違い）', () => {
		for (const s of ['[0/90]s', '(0/(90))s', '((0/90))', '0/90s', '(0/90)9', '(0/90)0', '91', '0/', '/0', '0_17', '0_0', 'a', '', '(0/90)s2', '0//90']) {
			expect(parseLayup(s), s).toBeNull();
		}
	});

	test('層の数は展開する前に数え、64 枚まで', () => {
		expect(parseLayup('(0_16/90_16)s')?.length).toBe(64);
		expect(parseLayup('(0_16/90_16)8s')).toBeNull();
		expect(parseLayup('(0_16/90_16/45)s')).toBeNull();
		expect(parseLayup('(±45_16/0)2s')).toBeNull();
		expect(parseLayup(`(${Array(20).fill('0').join('/')})`)).toHaveLength(20);
		// 80 字を超える原文は読まない
		expect(parseLayup(Array(41).fill('0').join('/'))).toBeNull();
	});

	test('短い書き方に戻す（対称なら半分と s）', () => {
		expect(layupLabel([0, 45, -45, 90, 90, -45, 45, 0])).toBe('(0/45/-45/90)s');
		expect(layupLabel([0, 90])).toBe('(0/90)');
	});
});

describe('材料', () => {
	test('例の材料はどれも剛性の行列が正定値の範囲にある', () => {
		for (const m of Object.values(LAMINA_PRESETS)) expect(laminaProblem(m), m.name).toBeNull();
	});

	test('ν12² ≥ E1/E2 になる組み合わせは成り立たない', () => {
		const bad: Lamina = { ...LAMINA_PRESETS.cfrp, E1: 10000, E2: 100000, nu12: 0.4 };
		expect(laminaProblem(bad)).toBe('nu12');
		expect(parseLaminate('0 E1=10000 E2=100000 nu12=0.4')).toBeNull();
		expect(parseLaminate('0 E1=10000 E2=100000 nu12=0.3')).not.toBeNull();
	});

	test('知らない材料・知らない引数・同じ引数の 2 度書き・積層の 2 語は読まない', () => {
		expect(parseLaminate('0 mat=wood')).toBeNull();
		expect(parseLaminate('0 foo=1')).toBeNull();
		expect(parseLaminate('0 Nx=1 Nx=2')).toBeNull();
		expect(parseLaminate('0 90')).toBeNull();
		expect(parseLaminate('mat=cfrp')).toBeNull();
		expect(parseLaminate('0 t=0')).toBeNull();
	});
});

describe('古典積層理論', () => {
	test('等方の材料を積むと、等方の板の A・D と一致する（どの角度でも）', () => {
		const E = 70000; const nu = 0.3; const t = 0.5;
		const r = abd({ angles: [0, 30, -60, 90], lamina: iso(E, nu, t) })!;
		const h = 4 * t;
		expect(rel(r.A[0], E * h / (1 - nu * nu))).toBeLessThan(1e-12);
		expect(rel(r.A[1], nu * E * h / (1 - nu * nu))).toBeLessThan(1e-12);
		expect(rel(r.A[8], E / (2 * (1 + nu)) * h)).toBeLessThan(1e-12);
		expect(rel(r.D[0], E * h ** 3 / (12 * (1 - nu * nu)))).toBeLessThan(1e-12);
		expect(r.B.every(v => v === 0)).toBe(true);
		expect(r.A[2]).toBe(0);
	});

	test('(0/90)s と (90/0)s は A が同じで D11 が違う。非対称の (0/90) は B が 0 でない', () => {
		const l = LAMINA_PRESETS.cfrp;
		const a = abd({ angles: parseLayup('(0/90)s')!, lamina: l })!;
		const b = abd({ angles: parseLayup('(90/0)s')!, lamina: l })!;
		for (let i = 0; i < 9; i++) expect(Math.abs(a.A[i] - b.A[i])).toBeLessThan(1e-6 * a.A[0]);
		expect(a.D[0]).toBeGreaterThan(b.D[0] * 2);
		expect(isSymmetric(a)).toBe(true);
		const c = abd({ angles: [0, 90], lamina: l })!;
		expect(isSymmetric(c)).toBe(false);
		expect(c.B[0]).not.toBe(0);
	});

	test('Roylance の教材の例: 0/90 の 2 層（E1 230 GPa・E2 6.6 GPa・ν12 0.25・G12 4.8 GPa、厚さ合わせて 1）で Ex ≈ 39.2 GPa', () => {
		const l: Lamina = { ...LAMINA_PRESETS.cfrp, E1: 230000, E2: 6600, nu12: 0.25, G12: 4800, t: 0.5 };
		const r = abd({ angles: [0, 90], lamina: l })!;
		const m = effectiveModuli(r);
		// 教材の値はコンプライアンスの 1/1 が 0.2548 × 10⁻¹⁰（1/Pa・m）→ Ex = 1/0.2548e-10 Pa
		expect(rel(m.Ex, 1 / 0.2548e-10 / 1e6)).toBeLessThan(2e-3);
		expect(rel(m.Ey, m.Ex)).toBeLessThan(1e-9);
	});

	test('Roylance の教材の例: Kevlar/epoxy の 30° の層（E1 82 GPa・E2 4 GPa・G12 2.8 GPa・ν12 0.25）で Ex ≈ 11.3 GPa', () => {
		const l: Lamina = { ...LAMINA_PRESETS.afrp, E1: 82000, E2: 4000, G12: 2800, nu12: 0.25 };
		// 教材の S̄11 = 0.8828 × 10⁻¹⁰ 1/Pa
		expect(rel(offAxisEx(l, 30), 1 / 0.8828e-10 / 1e6)).toBeLessThan(2e-3);
		// 積層の形で回しても同じ
		expect(rel(rotatedModuli({ angles: [0], lamina: l }, 30)!.Ex, offAxisEx(l, 30))).toBeLessThan(1e-9);
	});

	test('一方向材の Ex(θ) は 0° で E1、90° で E2。準等方の (0/±45/90)s は向きによらない', () => {
		const l = LAMINA_PRESETS.cfrp;
		expect(rel(rotatedModuli({ angles: [0], lamina: l }, 0)!.Ex, l.E1)).toBeLessThan(1e-9);
		expect(rel(rotatedModuli({ angles: [0], lamina: l }, 90)!.Ex, l.E2)).toBeLessThan(1e-9);
		const q = { angles: parseLayup('(0/±45/90)s')!, lamina: l };
		const e0 = rotatedModuli(q, 0)!.Ex;
		for (const phi of [7, 22.5, 45, 63, 90, 133]) expect(rel(rotatedModuli(q, phi)!.Ex, e0)).toBeLessThan(1e-9);
	});

	test('温度差だけ: 1 層は自由に伸びて応力が出ない。対称の積層は応力が出るが、合力は 0', () => {
		const l = LAMINA_PRESETS.cfrp;
		const one = { angles: [30], lamina: l };
		const r1 = respond(one, abd(one)!, { N: [0, 0, 0], M: [0, 0, 0], dT: -150 });
		for (const f of r1.faces) for (const s of f.sigXY) expect(Math.abs(s)).toBeLessThan(1e-9);
		const lam = { angles: parseLayup('(0/90)s')!, lamina: l };
		const r = abd(lam)!;
		const res = respond(lam, r, { N: [0, 0, 0], M: [0, 0, 0], dT: -150 });
		let nx = 0;
		for (let k = 0; k < lam.angles.length; k++) nx += (res.faces[2 * k].sigXY[0] + res.faces[2 * k + 1].sigXY[0]) / 2 * l.t;
		expect(Math.abs(nx)).toBeLessThan(1e-9);
		expect(Math.abs(res.faces[0].sig12[1])).toBeGreaterThan(1);
		// 対称なので曲がらない
		for (const k of res.kappa) expect(Math.abs(k)).toBeLessThan(1e-15);
	});

	test('非対称の (0/90) は、温度差で反る（曲率が出る）', () => {
		const lam = { angles: [0, 90], lamina: LAMINA_PRESETS.cfrp };
		const res = respond(lam, abd(lam)!, { N: [0, 0, 0], M: [0, 0, 0], dT: -150 });
		expect(Math.abs(res.kappa[0])).toBeGreaterThan(1e-5);
		expect(Math.sign(res.kappa[0])).toBe(-Math.sign(res.kappa[1]));
	});

	test('正の Mx では z の負の側（最初の層の下面）が縮み、z の正の側が伸びる。大きさは同じ', () => {
		const lam = { angles: parseLayup('(0/90)s')!, lamina: LAMINA_PRESETS.cfrp };
		const res = respond(lam, abd(lam)!, { N: [0, 0, 0], M: [10, 0, 0], dT: 0 });
		const bottom = res.faces[0].sigXY[0];
		const top = res.faces[res.faces.length - 1].sigXY[0];
		expect(bottom).toBeLessThan(0);
		expect(top).toBeGreaterThan(0);
		expect(rel(bottom, -top)).toBeLessThan(1e-9);
	});
});

describe('曲げとねじれの連成', () => {
	test('(0/90)s と 0° だけは D16・D26 が 0、±45 を含む対称の積層は 0 でない', () => {
		const l = LAMINA_PRESETS.cfrp;
		const of = (s: string) => abd({ angles: parseLayup(s)!, lamina: l })!;
		expect(bendTwist(of('(0/90)s'))).toBe(false);
		expect(bendTwist(of('(0)4'))).toBe(false);
		expect(bendTwist(of('(0/±45/90)s'))).toBe(true);
		expect(bendTwist(of('(45/-45)s'))).toBe(true);
	});
});

describe('破壊基準', () => {
	const l = LAMINA_PRESETS.cfrp;
	const zero: V3 = [0, 0, 0];

	test('一軸の引張り・圧縮・せん断で、どの基準も強度ちょうどで壊れる', () => {
		const cases: [V3, number][] = [[[1, 0, 0], l.Xt], [[-1, 0, 0], l.Xc], [[0, 1, 0], l.Yt], [[0, -1, 0], l.Yc], [[0, 0, 1], l.S], [[0, 0, -1], l.S]];
		for (const crit of ['maxstress', 'tsaihill', 'tsaiwu'] as const) {
			for (const [dir, strength] of cases) {
				expect(rel(loadFactor(zero, dir, l, crit), strength), `${crit} ${dir}`).toBeLessThan(1e-9);
				const at: V3 = [dir[0] * strength, dir[1] * strength, dir[2] * strength];
				expect(Math.abs(failureIndex(at, l, crit) - 1), `${crit} ${dir}`).toBeLessThan(1e-9);
			}
		}
	});

	test('すでに壊れている応力の倍率は 0、荷重が 0 なら壊れない', () => {
		expect(loadFactor([2 * l.Xt, 0, 0], [1, 0, 0], l, 'tsaiwu')).toBe(0);
		expect(loadFactor([10, 0, 0], zero, l, 'maxstress')).toBe(Infinity);
	});

	test('Tsai-Hill: σ0 と σm の符号が逆で途中で σ1・σ2 の符号が変わっても、倍率で指数がちょうど 1 になる', () => {
		// 走査で最初に 1 を越える R を探して比べる
		const scan = (s0: V3, sm: V3) => {
			let lo = 0;
			let hi = 1;
			const fi = (r: number) => failureIndex([s0[0] + r * sm[0], s0[1] + r * sm[1], s0[2] + r * sm[2]], l, 'tsaihill');
			while (fi(hi) < 1) hi *= 2;
			// 細かく刻んで最初に越える区間を見つけ、二分法で詰める
			const n = 20000;
			for (let i = 1; i <= n; i++) {
				const r = hi * i / n;
				if (fi(r) >= 1) { lo = hi * (i - 1) / n; hi = r; break; }
			}
			for (let k = 0; k < 80; k++) {
				const m = (lo + hi) / 2;
				if (fi(m) >= 1) hi = m; else lo = m;
			}
			return hi;
		};
		const cases: [V3, V3][] = [
			[[300, 10, 0], [-1, 0, 0]], // σ1 が引張りから圧縮へ
			[[0, 20, 10], [0, -1, 0.1]], // σ2 が引張りから圧縮へ
			[[-200, -50, 0], [2, 1, 0.5]], // 両方が圧縮から引張りへ
			[[500, -20, 5], [-3, 0.2, 0.1]],
		];
		for (const [s0, sm] of cases) {
			const r = loadFactor(s0, sm, l, 'tsaihill');
			expect(Number.isFinite(r) && r > 0, `${s0} ${sm}`).toBe(true);
			expect(rel(r, scan(s0, sm)), `${s0} ${sm}`).toBeLessThan(1e-6);
			const at: V3 = [s0[0] + r * sm[0], s0[1] + r * sm[1], s0[2] + r * sm[2]];
			expect(Math.abs(failureIndex(at, l, 'tsaihill') - 1), `${s0} ${sm}`).toBeLessThan(1e-9);
		}
	});

	test('最初の層の破壊: (0/90)s の Nx では 90° の層が先に壊れる（横の強度が小さい）', () => {
		const lam = { angles: parseLayup('(0/90)s')!, lamina: l };
		const r = abd(lam)!;
		const fp = firstPlyFailure(lam, r, { N: [1, 0, 0], M: [0, 0, 0], dT: 0 }, 'maxstress')!;
		expect(fp.angle).toBe(90);
		// 90° の層の ε = Nx·a11 で、σ2 = Q̄ε の y の成分…の代わりに、倍率で出した荷重で指数がちょうど 1 になることを確かめる
		const res = respond(lam, r, { N: [fp.factor, 0, 0], M: [0, 0, 0], dT: 0 });
		const worst = Math.max(...res.faces.map(f => failureIndex(f.sig12, l, 'maxstress')));
		expect(Math.abs(worst - 1)).toBeLessThan(1e-9);
	});

	test('包絡線は閉じていて、x 軸の上の点が Nx だけのときの最初の層の破壊と一致する', () => {
		const lam = { angles: parseLayup('(0/±45/90)s')!, lamina: l };
		const r = abd(lam)!;
		const env = failureEnvelope(lam, r, 'tsaiwu', -0.5, 0, 0, 2);
		expect(env.length).toBe(181);
		expect(env[0]).toEqual(env[env.length - 1]);
		const fp = firstPlyFailure(lam, r, { N: [1, 0, 0], M: [0, 0, 0], dT: 0 }, 'tsaiwu')!;
		expect(rel(env[0][0], fp.factor)).toBeLessThan(1e-12);
	});

	test('plyfail の引数: f12 は −1 より大きく 1 より小さい。crit は 3 つのどれか', () => {
		expect(parsePlyfail('(0/90)s f12=1')).toBeNull();
		expect(parsePlyfail('(0/90)s f12=-1')).toBeNull();
		expect(parsePlyfail('(0/90)s f12=-0.99')?.f12).toBe(-0.99);
		expect(parsePlyfail('(0/90)s crit=hashin')).toBeNull();
		expect(parsePlyfail('(0/90)s mat=gfrp crit=tsaihill Nx=100 Ny=50')?.crit).toBe('tsaihill');
	});
});

describe('複合則と Halpin-Tsai', () => {
	test('Vf = 0 で樹脂、Vf = 1 で繊維の値。ξ → ∞ で複合則、ξ = 0 で逆数の複合則', () => {
		expect(halpinTsai(80000, 3500, 2, 0)).toBe(3500);
		expect(rel(halpinTsai(80000, 3500, 2, 1), 80000)).toBeLessThan(1e-12);
		expect(rel(halpinTsai(80000, 3500, 1e9, 0.6), 80000 * 0.6 + 3500 * 0.4)).toBeLessThan(1e-6);
		expect(rel(halpinTsai(80000, 3500, 0, 0.6), 1 / (0.6 / 80000 + 0.4 / 3500))).toBeLessThan(1e-12);
	});

	test('E1 は複合則。E2 は繊維の横の値で出すので、炭素繊維は等方として計算するより小さい', () => {
		const m = parseMixrule('Vf=0.6 fiber=cf matrix=ep')!;
		const r = mixture(m);
		expect(rel(r.E1, 229000 * 0.6 + 3500 * 0.4)).toBeLessThan(1e-12);
		const isoFiber = mixture({ ...m, fiber: { ...m.fiber, E2: m.fiber.E1 } });
		expect(r.E2).toBeLessThan(isoFiber.E2 / 1.5);
		expect(r.E2).toBeGreaterThan(3500);
	});

	test('mixrule の引数', () => {
		expect(parseMixrule('')?.Vf).toBe(0.6);
		expect(parseMixrule('Vf=0.9')).toBeNull();
		expect(parseMixrule('fiber=boron')).toBeNull();
		expect(parseMixrule('Ef2=20000 Gf12=15000')?.fiber.name.endsWith('*')).toBe(true);
		expect(parseMixrule('Vf=0.6 Vf=0.5')).toBeNull();
		expect(parseMixrule('0.6')).toBeNull();
	});
});

describe('epolar・laminate の引数', () => {
	test('積層の書き方は 1 語', () => {
		expect(parseEpolar('0 mat=gfrp')?.lam.angles).toEqual([0]);
		expect(parseEpolar('(0/±45/90)s')?.lam.angles).toHaveLength(8);
		expect(parseEpolar('(0/±45/90)s Nx=1')).toBeNull();
		expect(parseLaminate('(0/±45/90)s mat=cfrp t=0.125 Nx=100 dT=-150')?.load.dT).toBe(-150);
	});
});

describe('サンドイッチパネル', () => {
	test('手で計算した値と合う（単純支持の中央に集中荷重）', () => {
		const s = parseSandwich('L=1000 b=100 tf=1 tc=20 Ef=70000 Gc=50 rhof=2700 rhoc=80 P=1000 support=simple')!;
		const r = solveSandwich(s);
		const d = 21;
		const D = 70000 * 100 * 1 / 6 + 70000 * 100 * 1 * d * d / 2;
		expect(rel(r.D, D)).toBeLessThan(1e-12);
		expect(rel(r.wBend, 1000 * 1000 ** 3 / (48 * D))).toBeLessThan(1e-12);
		expect(rel(r.wShear, 1000 * 1000 / (4 * 50 * 100 * d * d / 20))).toBeLessThan(1e-12);
		expect(rel(r.sigmaF, 1000 * 1000 / 4 / (1 * d * 100))).toBeLessThan(1e-12);
		expect(rel(r.tauC, 500 / (d * 100))).toBeLessThan(1e-12);
		// 同じ曲げ剛性の一枚板より軽い
		expect(r.massRatio).toBeLessThan(0.5);
	});

	test('片持ちと、読めない引数', () => {
		const r = solveSandwich(parseSandwich('support=cantilever P=10 L=500')!);
		expect(rel(r.M, 5000)).toBeLessThan(1e-12);
		expect(parseSandwich('support=fixed')).toBeNull();
		expect(parseSandwich('tc=0')).toBeNull();
		expect(parseSandwich('L=1000 extra')).toBeNull();
	});
});

describe('工房の見本', () => {
	test('複合材料の分野の見本はそれぞれの読み取りで読める', async () => {
		const { MFM_CATALOG, exampleBody } = await import('@/utility/mech-mfm-catalog.js');
		const parsers: Record<string, (s: string) => unknown> = {
			mixrule: parseMixrule, laminate: parseLaminate, plyfail: parsePlyfail, epolar: parseEpolar, sandwich: parseSandwich,
		};
		for (const [name, parse] of Object.entries(parsers)) {
			const e = MFM_CATALOG.find(x => x.name === name);
			expect(e?.field, name).toBe('composite');
			expect(parse(exampleBody(e!)!), name).not.toBeNull();
		}
	});
});
