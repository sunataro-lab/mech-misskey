/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey: グライダーの滑空のゲーム（/mech-glider）と風洞（$[windtunnel]）の計算の試験

import { assert, describe, test } from 'vitest';
import { parseWindtunnel } from '@@/js/mfm-extra.js';
import { naca4Params } from '@/utility/naca4.js';
import { solveAirfoil } from '@/utility/panel.js';
import { GLIDER, gliderCoefficients, groundHeight, sampleAt, simulateGlide } from '@/utility/glider.js';
import { VIEW, WindtunnelFlow, spawnParticle, stepParticles, streamline, toAirfoil, toWind } from '@/utility/windtunnel.js';

const DEG = Math.PI / 180;
const n2412 = solveAirfoil(naca4Params('2412')!);

describe('$[windtunnel] の書き方', () => {
	test('読めるもの', () => {
		assert.deepEqual(parseWindtunnel('2412'), { code: '2412', aoa: 4 });
		assert.deepEqual(parseWindtunnel('NACA 0012 aoa=-3.5'), { code: '0012', aoa: -3.5 });
		assert.deepEqual(parseWindtunnel('4412 a=12'), { code: '4412', aoa: 12 });
		assert.deepEqual(parseWindtunnel('naca 2412 AOA=20'), { code: '2412', aoa: 20 });
	});

	test('読めないもの', () => {
		for (const src of ['', '241', '2012', '2400', '2412 aoa=21', '2412 aoa=-10.5', '2412 aoa=4.25', '2412 x=4', '2412 aoa=4 a=5', 'aoa=4']) {
			assert.isNull(parseWindtunnel(src), src);
		}
	});
});

describe('風洞の座標', () => {
	test('迎角が正なら前縁が上がり、往復で元に戻る', () => {
		const a = 10 * DEG;
		const le = toWind(a, [0, 0]);
		const te = toWind(a, [1, 0]);
		assert.isAbove(le[1], 0);
		assert.isBelow(te[1], 0);
		const back = toAirfoil(a, toWind(a, [0.7, -0.03]));
		assert.closeTo(back[0], 0.7, 1e-12);
		assert.closeTo(back[1], -0.03, 1e-12);
	});

	test('画面の座標では、遠くの流れは左から右へ水平', () => {
		const flow = new WindtunnelFlow(n2412);
		for (const a of [0, 8 * DEG, -6 * DEG]) {
			const v = flow.velocity(a, [VIEW.x0, VIEW.y1])!;
			assert.closeTo(v[0], 1, 0.1);
			assert.closeTo(v[1], 0, 0.1);
		}
		// 翼の中は読まない
		assert.isNull(flow.velocity(0, toWind(0, [0.3, 0.02])));
	});

	test('流線は翼の上下に分かれて右の端まで届き、上を通るものは揚力の向きに曲がる（前で持ち上がる）', () => {
		const flow = new WindtunnelFlow(n2412);
		const a = 6 * DEG;
		const above = streamline(flow, a, 0.1);
		const last = above[above.length - 1];
		assert.isAbove(last[0], VIEW.x1 - 0.05);
		// 翼の前（x = 0 の少し前）で、流れは迎角のぶん上向き（upwash）
		const nearLe = above.reduce((best, p) => Math.abs(p[0] + 0.1) < Math.abs(best[0] + 0.1) ? p : best);
		assert.isAbove(nearLe[1], 0.1);
	});

	test('粒子は進み、外に出たものは左の端に戻る', () => {
		const flow = new WindtunnelFlow(n2412);
		let seed = 1;
		const rand = () => {
			seed = (seed * 16807) % 2147483647;
			return seed / 2147483647;
		};
		const particles = Array.from({ length: 20 }, () => spawnParticle(rand));
		const x0 = particles.map(p => p.p[0]);
		stepParticles(flow, 4 * DEG, particles, 0.05, rand);
		particles.forEach((p, i) => assert.isAbove(p.p[0], x0[i]));
		particles[0].p = [VIEW.x1 + 0.1, 0];
		stepParticles(flow, 4 * DEG, particles, 0.05, rand);
		assert.equal(particles[0].p[0], VIEW.x0);
		assert.equal(particles[0].trail.length, 0);
	});
});

describe('グライダーの滑空', () => {
	test('丘の上と平地', () => {
		assert.equal(groundHeight(-1), GLIDER.hillHeight);
		assert.equal(groundHeight(1), 0);
	});

	test('揚力は仕事をしないので、力学的エネルギーは減る一方', () => {
		for (const [aoa, speed] of [[4, 12], [2, 25], [10, 6], [16, 18]]) {
			const r = simulateGlide(n2412, aoa, speed);
			const energy = r.samples.map(s => GLIDER.g * s.y + (s.vx ** 2 + s.vy ** 2) / 2);
			for (let i = 1; i < energy.length; i++) {
				assert.isAtMost(energy[i], energy[i - 1] + 1e-6, `aoa=${aoa} speed=${speed} i=${i}`);
			}
			assert.isFalse(r.timedOut);
			assert.closeTo(r.samples[r.samples.length - 1].y, 0, 1e-9);
		}
	});

	test('定常の速さで投げると、おおよそ「揚抗比 × 高さ」だけ進む', () => {
		const aoa = 5;
		const { cl, cd } = gliderCoefficients(n2412, aoa);
		const trim = Math.sqrt(2 * GLIDER.massPerRhoArea * GLIDER.g / Math.hypot(cl, cd));
		const r = simulateGlide(n2412, aoa, trim);
		assert.closeTo(r.trimSpeed!, trim, 1e-9);
		const ideal = r.glideRatio * GLIDER.hillHeight;
		assert.closeTo(r.distance, ideal, ideal * 0.25);
		// 手で投げるグライダーの揚抗比（10〜20 の間）
		assert.isAbove(r.glideRatio, 10);
		assert.isBelow(r.glideRatio, 20);
	});

	test('失速すると距離が落ちる', () => {
		const good = simulateGlide(n2412, 5, 12);
		const bad = simulateGlide(n2412, 18, 12);
		assert.isFalse(good.stalled);
		assert.isTrue(bad.stalled);
		assert.isBelow(bad.distance, good.distance * 0.7);
	});

	test('時刻での補間', () => {
		const r = simulateGlide(n2412, 4, 12);
		const mid = sampleAt(r.samples, r.time / 2);
		assert.isAbove(mid.x, 0);
		assert.isBelow(mid.x, r.distance);
		assert.deepEqual(sampleAt(r.samples, -1), r.samples[0]);
		assert.deepEqual(sampleAt(r.samples, r.time + 10), r.samples[r.samples.length - 1]);
	});
});
