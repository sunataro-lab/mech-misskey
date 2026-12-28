/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 力学の砂場の解き方（Mech-Misskey で追加）。2 次元の剛体を、次の順で 1/960 秒ずつ進める。
//   力（重力・ばね・置いた力）→ 速度 → はね返り → 棒・ピン・モーター・ダンパ・接触の反復 → 位置
// 速度は半ステップずらして持つ（はじめの 1 歩だけ半分の時間で加速する）。モーター・ダンパ・接触は、速度の条件を順に当てて
// 反復する（sequential impulse）。棒とピンは、つながった組ごとに連立方程式で一度に合わせて、反復の 1 つとして入れる。
// 棒とピンのずれと、めり込みは、1 ステップに 0.2 倍ずつ戻す。戻す速度は位置を動かすのに使うだけで、運動の速度には足さない
// （足すと、鎖の先が振り切れるときや、積んだ箱が落ち着くときに、エネルギーが増える）。
// ばね・はね返り係数・クーロン摩擦・拘束の式は教科書の標準の式。原典とは突き合わせていない。
//
// 端末が違っても同じ結果になるように、このファイルでは + − × ÷ と Math.sqrt・abs・min・max だけを使う
// （Math.sin などは端末ごとに最後の 1 桁が違いうる）。時計・乱数・描く回数にもよらない。反復は入力の順

import { DYN_FRAME, DYN_SUBSTEPS } from '@/utility/dyn-model.js';
import { rotateBy, shapeHalfThickness, shapeInertia, shapePoints, shapeRadius } from '@/utility/dyn-geometry.js';
import { collide, newManifold } from '@/utility/dyn-collide.js';
import type { Collider } from '@/utility/dyn-collide.js';
import type { DynAnchor, DynBody, DynDoc } from '@/utility/dyn-model.js';

/**
 * nan は数が壊れた、fast は速すぎる（200 m/s・300 rad/s 以上）、far は原点から 1 km 以上、strain は棒が伸びたかピンが離れた。
 * ok 以外になると step() は何もしない
 */
export type DynStatus = 'ok' | 'nan' | 'fast' | 'far' | 'strain';

/** turn は始めからの回転角 [rad]（何周しても続く。向きは c・s）。ax・ay は衝突の撃力を含まない加速度 */
export type DynBodyState = { x: number; y: number; c: number; s: number; vx: number; vy: number; w: number; ax: number; ay: number; turn: number };
export type DynEnergy = { kinetic: number; potential: number; spring: number; total: number };
/** 両端の座標、長さ、力（ばねとダンパの和。引っ張りが正） */
export type DynSpringState = { ax: number; ay: number; bx: number; by: number; length: number; force: number };
/** 両端の座標と、棒の力（引っ張りが正）またはピンの力の大きさ [N]、モーターのトルク [N·m]（無ければ 0） */
export type DynJointState = { ax: number; ay: number; bx: number; by: number; force: number; torque: number };
/** 接触点と、向き（単位ベクトル）、押し合う力 [N] */
export type DynContact = { x: number; y: number; nx: number; ny: number; force: number };

/**
 * stiff: 物体につながるばねが硬すぎる（id は物体）。rodGap: 棒の長さと両端の距離が合わない。rodShort: 棒が短すぎる。
 * pinGap: ピンの 2 点が離れている。fixedEnds: 両端とも動かない物につながっている。sameBody: 両端が同じ物体
 */
export type DynProblem = { kind: 'stiff' | 'rodGap' | 'rodShort' | 'pinGap' | 'fixedEnds' | 'sameBody'; id: string };

const H = DYN_FRAME / DYN_SUBSTEPS;
/** 位置のずれを 1 ステップで戻す割合 */
const BETA = 0.2;
/** めり込みを見逃す深さ [m] と、めり込みを戻す速さの上限 [m/s] */
const SLOP = 1e-4;
const PUSH_MAX = 2;
/** 反復を打ち切る速度の変化 [m/s・rad/s] と回数。回数は状態だけで決まる（時計は見ない） */
const SOLVE_TOL = 1e-9;
const SOLVE_MAX = 60;
/** 棒とピンの速さの目標を反復の中で求め直すのは、変化が前の回のこの割合までに縮む間だけ */
const AIM_SHRINK = 0.5;
/** 接触があるときは、この回数のあとは粗い条件で打ち切る（多く分けたステップでは share 倍） */
const CONTACT_ITER = 24;
const CONTACT_TOL = 1e-4;
/** 棒とピンの連立方程式の対角に足す割合 */
const SOFT = 1e-5;
const PUSH_ITER = 16;
const IMPACT_ITER = 40;
/** 1 ステップの衝突の計算の手間の上限（反復 1 回を 1 とし、棒とピンの条件式が多いほど大きく数える） */
const IMPACT_WORK = 1200;
/** はね返す速さの下限 [m/s]（これに、重力が 1 ステップで足す速さを加える） */
const BOUNCE_MIN = 0.02;
/** 速い物体があるときに 1 ステップを分ける数の上限 */
const SPLIT_MAX = 16;
/** 棒とピンでつないだ物が、分けた 1 ステップに回ってよい角度の目安 [rad] */
const LINK_TURN = 0.01;
/** 分け方を決めるときに、いまの加速度で何ステップ先の速度を見込むか。1 で次のステップの真ん中になるが、エネルギーがわずかに増えることがあるので、少し手前にする */
const LEAD = 0.75;
/** この数より多く分けたら、分けたステップごとの手間の上限を、反比例で減らす */
const SPLIT_FULL = 4;
/** 棒とピンの力で物体が横に揺れる角振動数 × 分けたステップの上限の目安 */
const SWING_MAX = 0.4;
/** 棒の伸び縮み（長さに対する割合）と、ピンの 2 点のずれ（つないだ物体の大きさに対する割合）の、止める境目 */
const ROD_STRAIN = 0.05;
const PIN_STRAIN = 0.2;
/** ピンのずれは、大きい物体でもこれまで [m] */
const PIN_GAP_MAX = 0.05;
/** 始める前に許すずれ（2e-4 m ほど）では止まらないように、これより小さいずれは見逃す [m] */
const STRAIN_MIN = 1e-3;
const SPEED_STOP = 200;
const SPIN_STOP = 300;
const FAR_STOP = 1000;
/** 棒の長さの下限 [m] */
const ROD_MIN = 1e-3;
/** 固有角振動数 × ステップの上限（ばねが硬すぎるかの判定） */
const STIFF_MAX = 0.3;

/** 棒・ピン・ばねの端の、つながる物体の番号と取り付ける点 */
type Ends = { n: number; ia: Int32Array; ib: Int32Array; lax: Float64Array; lay: Float64Array; lbx: Float64Array; lby: Float64Array; rax: Float64Array; ray: Float64Array; rbx: Float64Array; rby: Float64Array };

function makeEnds(list: readonly { a: DynAnchor; b: DynAnchor }[], find: (id: string | null) => number): Ends {
	const n = list.length;
	const f = (pick: (v: { a: DynAnchor; b: DynAnchor }) => number): Float64Array => Float64Array.from(list, pick);
	return {
		n,
		ia: Int32Array.from(list, v => find(v.a.body)), ib: Int32Array.from(list, v => find(v.b.body)),
		lax: f(v => v.a.x), lay: f(v => v.a.y), lbx: f(v => v.b.x), lby: f(v => v.b.y),
		rax: new Float64Array(n), ray: new Float64Array(n), rbx: new Float64Array(n), rby: new Float64Array(n),
	};
}

/** 棒とピンでつながった物体の組の、条件式の番号と連立方程式。行 i は first[i] 列から始まる（その前は 0） */
type Group = { eqs: Int32Array; first: Int32Array; low: Float64Array; inv: Float64Array; soft: Float64Array; z: Float64Array };

type Velocity = { vx: Float64Array; vy: Float64Array; w: Float64Array };

export class DynSim {
	private frames = 0;
	private state: DynStatus = 'ok';

	// 物体（最後の 1 つは地面）
	private readonly nb: number;
	private readonly x: Float64Array;
	private readonly y: Float64Array;
	private readonly c: Float64Array;
	private readonly s: Float64Array;
	private readonly vx: Float64Array;
	private readonly vy: Float64Array;
	private readonly w: Float64Array;
	private readonly m: Float64Array;
	private readonly inertia: Float64Array;
	/** 質量と慣性モーメントの逆数（動かない物は 0） */
	private readonly im: Float64Array;
	private readonly ii: Float64Array;
	private readonly fx: Float64Array;
	private readonly fy: Float64Array;
	private readonly tq: Float64Array;
	/** 衝突を済ませたあとの、力をかける前の速度。加速度とエネルギーを出すのに使う */
	private readonly ux: Float64Array;
	private readonly uy: Float64Array;
	private readonly uw: Float64Array;
	private readonly ax: Float64Array;
	private readonly ay: Float64Array;
	private readonly aw: Float64Array;
	private readonly turn: Float64Array;
	/** めり込みを戻すためだけの速度（運動エネルギーに入れない） */
	private readonly px: Float64Array;
	private readonly py: Float64Array;
	private readonly pw: Float64Array;
	private readonly mu: Float64Array;
	private readonly bounce: Float64Array;
	private readonly radius: Float64Array;
	private readonly half: Float64Array;
	private readonly round: Uint8Array;
	private readonly shapes: Collider[];
	private readonly gx: number;
	private readonly gy: number;

	// ばねとダンパ
	private readonly sp: Ends;
	private readonly sk: Float64Array;
	private readonly sc: Float64Array;
	private readonly s0: Float64Array;
	private readonly sux: Float64Array;
	private readonly suy: Float64Array;
	private readonly seff: Float64Array;
	private readonly ssoft: Float64Array;
	private readonly sj: Float64Array;

	// 棒とピン。棒は 1 つ、ピンは 2 つ（x と y）の条件式を持つ。番号は棒が先で、ピン k は 棒の数 + 2k から
	private readonly rod: Ends;
	private readonly rl: Float64Array;
	private readonly pin: Ends;
	/** 条件式ごとの、つながる物体・向き・腕と向きの外積・目標の速さ・力積。jback はずれを戻す速さ、jkeep・jsum は作業用 */
	private readonly ja: Int32Array;
	private readonly jb: Int32Array;
	private readonly jux: Float64Array;
	private readonly juy: Float64Array;
	private readonly jca: Float64Array;
	private readonly jcb: Float64Array;
	private readonly jt: Float64Array;
	/** 棒の両端の、いまの距離 */
	private readonly jlen: Float64Array;
	private readonly jj: Float64Array;
	private readonly jkeep: Float64Array;
	private readonly jback: Float64Array;
	private readonly jsum: Float64Array;
	private readonly groups: Group[];
	/** 物体の番号 → 棒とピンでつながった組（無ければ null） */
	private readonly groupOf: (Group | null)[];

	// モーター
	private readonly motorOn: Uint8Array;
	private readonly mw: Float64Array;
	private readonly mt: Float64Array;
	private readonly meff: Float64Array;
	private readonly mj: Float64Array;

	private readonly forces: { i: number; x: number; y: number; fx: number; fy: number; follow: boolean }[];

	// 接触。当たりうる物体の組と、その組の前のステップの力積
	private readonly pairA: Int32Array;
	private readonly pairB: Int32Array;
	private readonly pairMu: Float64Array;
	private readonly pairE: Float64Array;
	private readonly oldId: Int32Array;
	private readonly oldN: Float64Array;
	private readonly oldT: Float64Array;
	private readonly near: Uint8Array;
	private nc = 0;
	private readonly cp: Int32Array;
	private readonly cid: Int32Array;
	private readonly cn: Uint8Array;
	private readonly cnx: Float64Array;
	private readonly cny: Float64Array;
	/** 接触点（1 つの接触に 2 点まで。番号は接触 × 2 + 0・1） */
	private readonly qslot: Uint8Array;
	private readonly qx: Float64Array;
	private readonly qy: Float64Array;
	private readonly qsep: Float64Array;
	private readonly qran: Float64Array;
	private readonly qrbn: Float64Array;
	private readonly qrat: Float64Array;
	private readonly qrbt: Float64Array;
	private readonly qen: Float64Array;
	private readonly qet: Float64Array;
	private readonly qload: Float64Array;
	private readonly qjn: Float64Array;
	private readonly qjt: Float64Array;
	private readonly man = newManifold();
	/** 衝突の前の速度と、作業用の速度 */
	private readonly hold: Velocity;
	private readonly made: Velocity;

	/** 1 コマの始めの値。止まったときに、ここまで戻す（接触は contacts() で読む分） */
	private readonly live: (Float64Array | Uint8Array)[];
	private readonly kept: (Float64Array | Uint8Array)[];

	private hPrev = 0;
	private dtLast = 0;
	private last: DynEnergy;

	/** i は doc.bodies などの番号。doc は書き換えない。dynProblems が空の doc を渡す */
	constructor(doc: DynDoc) {
		const nb = this.nb = doc.bodies.length;
		const N = nb + 1;
		const ids = new Map(doc.bodies.map((b, i) => [b.id, i]));
		const find = (id: string | null): number => {
			if (id == null) return nb;
			const i = ids.get(id);
			if (i == null) throw new Error(`unknown body: ${id}`);
			return i;
		};
		const of = (pick: (b: DynBody) => number, ground = 0): Float64Array => Float64Array.from({ length: N }, (_, i) => i < nb ? pick(doc.bodies[i]) : ground);
		const zero = (n = N): Float64Array => new Float64Array(n);
		this.x = of(b => b.x);
		this.y = of(b => b.y);
		this.c = of(b => b.c, 1);
		this.s = of(b => b.s);
		this.vx = of(b => b.fixed ? 0 : b.vx);
		this.vy = of(b => b.fixed ? 0 : b.vy);
		this.w = of(b => b.fixed ? 0 : b.w);
		this.m = of(b => b.m);
		this.inertia = of(b => shapeInertia(b.shape, b.m));
		this.im = of(b => b.fixed ? 0 : 1 / b.m);
		this.ii = of(b => b.fixed ? 0 : 1 / shapeInertia(b.shape, b.m));
		this.mu = of(b => b.mu);
		this.bounce = of(b => b.e);
		this.radius = of(b => shapeRadius(b.shape));
		this.half = of(b => shapeHalfThickness(b.shape));
		this.round = Uint8Array.from(doc.bodies, b => b.shape.kind === 'circle' ? 1 : 0);
		this.shapes = doc.bodies.map((b): Collider => {
			const pts = shapePoints(b.shape);
			if (pts == null) return { n: 0, r: (b.shape as { r: number }).r, local: zero(0), normal: zero(0), p: zero(2), q: zero(0), x0: 0, y0: 0, x1: 0, y1: 0 };
			const normal = zero(pts.length * 2);
			pts.forEach(([ax, ay], i) => {
				const [bx, by] = pts[(i + 1) % pts.length];
				const len = Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
				normal[2 * i] = (by - ay) / len;
				normal[2 * i + 1] = (ax - bx) / len;
			});
			return { n: pts.length, r: 0, local: Float64Array.from(pts.flat()), normal, p: zero(pts.length * 2), q: zero(pts.length * 2), x0: 0, y0: 0, x1: 0, y1: 0 };
		});
		this.gx = doc.g[0];
		this.gy = doc.g[1];
		this.fx = zero(); this.fy = zero(); this.tq = zero();
		this.ux = zero(); this.uy = zero(); this.uw = zero();
		this.ax = zero(); this.ay = zero(); this.aw = zero();
		this.turn = zero();
		this.px = zero(); this.py = zero(); this.pw = zero();

		const ns = doc.springs.length;
		this.sp = makeEnds(doc.springs, find);
		this.sk = Float64Array.from(doc.springs, v => v.k);
		this.sc = Float64Array.from(doc.springs, v => v.c);
		this.s0 = Float64Array.from(doc.springs, v => v.L0);
		this.sux = zero(ns); this.suy = zero(ns); this.seff = zero(ns); this.ssoft = zero(ns); this.sj = zero(ns);

		const nr = doc.rods.length;
		this.rod = makeEnds(doc.rods, find);
		this.rl = Float64Array.from(doc.rods, v => v.L);
		const np = doc.pins.length;
		this.pin = makeEnds(doc.pins, find);
		const ne = nr + 2 * np;
		this.ja = Int32Array.from({ length: ne }, (_, e) => e < nr ? this.rod.ia[e] : this.pin.ia[(e - nr) >> 1]);
		this.jb = Int32Array.from({ length: ne }, (_, e) => e < nr ? this.rod.ib[e] : this.pin.ib[(e - nr) >> 1]);
		this.jux = zero(ne); this.juy = zero(ne); this.jca = zero(ne); this.jcb = zero(ne);
		this.jt = zero(ne); this.jlen = zero(nr); this.jj = zero(ne); this.jkeep = zero(ne); this.jback = zero(ne); this.jsum = zero(ne);
		for (let k = 0; k < np; k++) {
			this.jux[nr + 2 * k] = 1;
			this.juy[nr + 2 * k + 1] = 1;
		}
		this.motorOn = Uint8Array.from(doc.pins, v => v.motor != null ? 1 : 0);
		this.mw = Float64Array.from(doc.pins, v => v.motor?.w ?? 0);
		this.mt = Float64Array.from(doc.pins, v => v.motor?.T ?? 0);
		this.meff = zero(np); this.mj = zero(np);

		this.forces = doc.forces.map(f => ({ i: find(f.body), x: f.x, y: f.y, fx: f.fx, fy: f.fy, follow: f.follow }));

		// 棒とピンでつながった組。動かない物はつながりを伝えない
		const group = Array.from({ length: N }, (_, i) => i);
		const root = (i: number): number => {
			while (group[i] !== i) i = group[i];
			return i;
		};
		const joined = new Set<number>();
		for (let e = 0; e < ne; e++) {
			const a = this.ja[e];
			const b = this.jb[e];
			joined.add(Math.min(a, b) * N + Math.max(a, b));
			if (this.im[a] > 0 && this.im[b] > 0) group[root(a)] = root(b);
		}
		const byRoot = new Map<number, number[]>();
		for (let e = 0; e < ne; e++) {
			const i = this.im[this.ja[e]] > 0 ? this.ja[e] : this.jb[e];
			if (this.im[i] === 0) continue;
			const r = root(i);
			const list = byRoot.get(r);
			if (list == null) byRoot.set(r, [e]);
			else list.push(e);
		}
		const made = new Map([...byRoot].map(([r, eqs]) => [r, this.makeGroup(eqs)]));
		this.groups = [...made.values()];
		this.groupOf = Array.from({ length: N }, (_, i) => this.im[i] > 0 ? made.get(root(i)) ?? null : null);

		// 当たりうる組。動かない物どうしと、棒かピンでつないだ物どうしは当てない。
		// 摩擦係数は 2 つの値の相乗平均、はね返り係数は大きい方
		const pairs: [number, number][] = [];
		for (let i = 0; i < nb; i++) {
			for (let j = i + 1; j < nb; j++) {
				if (this.im[i] + this.im[j] > 0 && !joined.has(i * N + j)) pairs.push([i, j]);
			}
		}
		const n2 = pairs.length;
		this.pairA = Int32Array.from(pairs, p => p[0]);
		this.pairB = Int32Array.from(pairs, p => p[1]);
		this.pairMu = Float64Array.from(pairs, ([i, j]) => Math.sqrt(this.mu[i] * this.mu[j]));
		this.pairE = Float64Array.from(pairs, ([i, j]) => Math.max(this.bounce[i], this.bounce[j]));
		this.oldId = new Int32Array(n2).fill(-1);
		this.oldN = zero(2 * n2); this.oldT = zero(2 * n2);
		this.near = new Uint8Array(n2);
		this.cp = new Int32Array(n2); this.cid = new Int32Array(n2); this.cn = new Uint8Array(n2);
		this.cnx = zero(n2); this.cny = zero(n2);
		this.qslot = new Uint8Array(2 * n2);
		this.qx = zero(2 * n2); this.qy = zero(2 * n2); this.qsep = zero(2 * n2);
		this.qran = zero(2 * n2); this.qrbn = zero(2 * n2); this.qrat = zero(2 * n2); this.qrbt = zero(2 * n2);
		this.qload = zero(2 * n2); this.qen = zero(2 * n2); this.qet = zero(2 * n2); this.qjn = zero(2 * n2); this.qjt = zero(2 * n2);

		this.hold = { vx: zero(), vy: zero(), w: zero() };
		this.made = { vx: zero(), vy: zero(), w: zero() };
		this.live = [this.x, this.y, this.c, this.s, this.turn, this.vx, this.vy, this.w, this.ax, this.ay, this.aw, this.jj, this.mj, this.cn, this.cnx, this.cny, this.qx, this.qy, this.qjn];
		this.kept = this.live.map(v => v.slice());

		// 動き出す前の値
		this.last = { kinetic: 0, potential: 0, spring: 0, total: 0 };
		this.applyForces();
		this.ux.set(this.vx);
		this.uy.set(this.vy);
		this.uw.set(this.w);
		this.record(0);
		for (let i = 0; i < nb; i++) {
			this.ax[i] = this.fx[i] * this.im[i];
			this.ay[i] = this.fy[i] * this.im[i];
		}
	}

	/** 時刻 [s] */
	public get t(): number {
		return this.frames / 60;
	}

	public get status(): DynStatus {
		return this.state;
	}

	/** 1/60 秒進める。途中で止まる条件に当たったら、t も形もこのコマの始めのままにして、status だけを変える */
	public step(): void {
		if (this.state !== 'ok') return;
		const { live, kept, hPrev, dtLast, nc } = this;
		for (let i = 0; i < live.length; i++) kept[i].set(live[i]);
		const energy = { ...this.last };
		for (let k = 0; k < DYN_SUBSTEPS && this.state === 'ok'; k++) {
			const n = this.splits();
			const h = H / n;
			this.share = Math.min(1, SPLIT_FULL / n);
			for (let j = 0; j < n && this.state === 'ok'; j++) this.substep(h, j > 0);
		}
		if (this.strained()) this.state = 'strain';
		if (this.state === 'ok') {
			this.frames++;
			return;
		}
		for (let i = 0; i < live.length; i++) live[i].set(kept[i]);
		this.hPrev = hPrev;
		this.dtLast = dtLast;
		this.nc = nc;
		this.last = energy;
	}

	/** 棒の長さかピンの 2 点が、見て分かるほどずれたか。速すぎて止まるときも、ずれが元のことがある */
	private strained(): boolean {
		const { rod, pin, radius } = this;
		for (let k = 0; k < rod.n; k++) {
			const p = this.ends(rod, k);
			const dx = p.bx - p.ax;
			const dy = p.by - p.ay;
			if (Math.abs(Math.sqrt(dx * dx + dy * dy) - this.rl[k]) > Math.max(STRAIN_MIN, ROD_STRAIN * this.rl[k])) return true;
		}
		for (let k = 0; k < pin.n; k++) {
			const p = this.ends(pin, k);
			const dx = p.bx - p.ax;
			const dy = p.by - p.ay;
			const a = pin.ia[k];
			const b = pin.ib[k];
			const size = a === this.nb ? radius[b] : b === this.nb ? radius[a] : Math.min(radius[a], radius[b]);
			if (Math.sqrt(dx * dx + dy * dy) > Math.max(STRAIN_MIN, Math.min(PIN_GAP_MAX, PIN_STRAIN * size))) return true;
		}
		return false;
	}

	//#region 値を読む

	public body(i: number): DynBodyState {
		// 速度は半ステップ前の値なので、位置と同じ時刻まで進めて返す
		const d = this.hPrev / 2;
		return {
			x: this.x[i], y: this.y[i], c: this.c[i], s: this.s[i],
			vx: this.vx[i] + this.ax[i] * d, vy: this.vy[i] + this.ay[i] * d, w: this.w[i] + this.aw[i] * d,
			ax: this.ax[i], ay: this.ay[i], turn: this.turn[i],
		};
	}

	/** 最後のステップの始めのエネルギー [J]。速さは前後の半ステップの平均。位置エネルギーは原点の高さで 0 */
	public energy(): DynEnergy {
		return { ...this.last };
	}

	public springState(i: number): DynSpringState {
		const p = this.ends(this.sp, i);
		const dx = p.bx - p.ax;
		const dy = p.by - p.ay;
		const length = Math.sqrt(dx * dx + dy * dy);
		const a = this.sp.ia[i];
		const b = this.sp.ib[i];
		const A = this.body(a);
		const B = this.body(b);
		const vx = (B.vx - B.w * (p.by - B.y)) - (A.vx - A.w * (p.ay - A.y));
		const vy = (B.vy + B.w * (p.bx - B.x)) - (A.vy + A.w * (p.ax - A.x));
		const rate = length > 0 ? (dx * vx + dy * vy) / length : 0;
		return { ...p, length, force: this.sk[i] * (length - this.s0[i]) + this.sc[i] * rate };
	}

	public jointState(kind: 'rod' | 'pin', i: number): DynJointState {
		const dt = this.dtLast > 0 ? this.dtLast : 1;
		if (kind === 'rod') return { ...this.ends(this.rod, i), force: -this.jj[i] / dt, torque: 0 };
		const fx = this.jj[this.rod.n + 2 * i];
		const fy = this.jj[this.rod.n + 2 * i + 1];
		return { ...this.ends(this.pin, i), force: Math.sqrt(fx * fx + fy * fy) / dt, torque: this.mj[i] / dt };
	}

	/** いま押し合っている接触点 */
	public contacts(): DynContact[] {
		const out: DynContact[] = [];
		for (let k = 0; k < this.nc; k++) {
			for (let q = 2 * k; q < 2 * k + this.cn[k]; q++) {
				if (this.qjn[q] > 0) out.push({ x: this.qx[q], y: this.qy[q], nx: this.cnx[k], ny: this.cny[k], force: this.qjn[q] / this.dtLast });
			}
		}
		return out;
	}

	private ends(e: Ends, i: number): { ax: number; ay: number; bx: number; by: number } {
		const a = e.ia[i];
		const b = e.ib[i];
		return {
			ax: this.x[a] + this.c[a] * e.lax[i] - this.s[a] * e.lay[i],
			ay: this.y[a] + this.s[a] * e.lax[i] + this.c[a] * e.lay[i],
			bx: this.x[b] + this.c[b] * e.lbx[i] - this.s[b] * e.lby[i],
			by: this.y[b] + this.s[b] * e.lbx[i] + this.c[b] * e.lby[i],
		};
	}

	//#endregion

	//#region 1 ステップ

	/** 物体の周りの箱を置き直す */
	private bounds(): void {
		for (let i = 0; i < this.nb; i++) {
			const g = this.shapes[i];
			const x = this.x[i];
			const y = this.y[i];
			if (g.n === 0) {
				g.p[0] = x;
				g.p[1] = y;
				g.x0 = x - g.r; g.x1 = x + g.r;
				g.y0 = y - g.r; g.y1 = y + g.r;
				continue;
			}
			const c = this.c[i];
			const s = this.s[i];
			let x0 = Infinity;
			let y0 = Infinity;
			let x1 = -Infinity;
			let y1 = -Infinity;
			for (let k = 0; k < 2 * g.n; k += 2) {
				const lx = g.local[k];
				const ly = g.local[k + 1];
				const wx = x + c * lx - s * ly;
				const wy = y + s * lx + c * ly;
				g.p[k] = wx;
				g.p[k + 1] = wy;
				if (wx < x0) x0 = wx;
				if (wx > x1) x1 = wx;
				if (wy < y0) y0 = wy;
				if (wy > y1) y1 = wy;
				const nx = g.normal[k];
				const ny = g.normal[k + 1];
				g.q[k] = c * nx - s * ny;
				g.q[k + 1] = s * nx + c * ny;
			}
			g.x0 = x0; g.x1 = x1; g.y0 = y0; g.y1 = y1;
		}
	}

	/** 時間 h に物体の表面が動く距離の上限 [m] */
	private travel(i: number, h: number): number {
		const v = Math.sqrt(this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i]);
		return (this.round[i] === 1 ? v : v + Math.abs(this.w[i]) * this.radius[i]) * h;
	}

	/** ぶつかりそうな物体が、1 ステップに自分の大きさの半分より進むなら、その分だけステップを分ける（2 の累乗で 16 まで） */
	private splits(): number {
		this.bounds();
		let need = 1;
		for (let k = 0; k < this.pairA.length; k++) {
			const i = this.pairA[k];
			const j = this.pairB[k];
			const di = this.travel(i, H);
			const dj = this.travel(j, H);
			this.near[k] = this.apart(i, j, di + dj) ? 0 : 1;
			if (this.near[k] === 0) continue;
			if (this.im[i] > 0) need = Math.max(need, di / this.half[i]);
			if (this.im[j] > 0) need = Math.max(need, dj / this.half[j]);
		}
		// 棒やピンでつないだ物が 1 ステップに大きく回るときも分ける（鎖の先が振り切れるときに、エネルギーがずれないように）。
		// 速度は半ステップ前の値なので、これから進む間の速度を見込んで決める。いまの値で決めると、速くなるときは分けるのが遅れ、
		// 遅くなるときは分けすぎて、振り切れるたびにエネルギーが同じ向きにずれる
		let turn = 0;
		const { rod, pin, px: vx, py: vy, pw: w } = this;
		const lead = LEAD * H;
		for (let i = 0; i < this.nb; i++) {
			vx[i] = this.vx[i] + this.ax[i] * lead;
			vy[i] = this.vy[i] + this.ay[i] * lead;
			w[i] = this.w[i] + this.aw[i] * lead;
		}
		for (let k = 0; k < rod.n; k++) {
			const p = this.ends(rod, k);
			const a = rod.ia[k];
			const b = rod.ib[k];
			const dx = vx[b] - w[b] * (p.by - this.y[b]) - vx[a] + w[a] * (p.ay - this.y[a]);
			const dy = vy[b] + w[b] * (p.bx - this.x[b]) - vy[a] - w[a] * (p.ax - this.x[a]);
			turn = Math.max(turn, Math.sqrt(dx * dx + dy * dy) / this.rl[k]);
		}
		for (let k = 0; k < pin.n; k++) {
			// 重心に付けたピン（車輪の軸）は、回っても点が動かない
			if (pin.lax[k] !== 0 || pin.lay[k] !== 0) turn = Math.max(turn, Math.abs(w[pin.ia[k]]));
			if (pin.lbx[k] !== 0 || pin.lby[k] !== 0) turn = Math.max(turn, Math.abs(w[pin.ib[k]]));
		}
		need = Math.max(need, turn * H / LINK_TURN, Math.sqrt(this.swing()) * H / SWING_MAX);
		let n = 1;
		while (n < need && n < SPLIT_MAX) n *= 2;
		return n;
	}

	/**
	 * 棒とピンの力で物体が横に揺れる速さ（角振動数の 2 乗の見積もり）。重い物を軽い鎖でつるすと、弦のように速く揺れる。
	 * 力 T、長さ L の棒なら T·(1/m1 + 1/m2)/L、重心から r の点を引かれる物体の回転なら T·r/I
	 */
	private swing(): number {
		if (this.dtLast === 0) return 0;
		const { rod, pin, im, ii, jj } = this;
		let fast = 0;
		for (let k = 0; k < rod.n; k++) {
			const a = rod.ia[k];
			const b = rod.ib[k];
			const qa = rod.lax[k] * rod.lax[k] + rod.lay[k] * rod.lay[k];
			const qb = rod.lbx[k] * rod.lbx[k] + rod.lby[k] * rod.lby[k];
			fast = Math.max(fast, Math.abs(jj[k]) * ((im[a] + im[b] + ii[a] * qa + ii[b] * qb) / this.rl[k] + ii[a] * Math.sqrt(qa) + ii[b] * Math.sqrt(qb)));
		}
		for (let k = 0; k < pin.n; k++) {
			const a = pin.ia[k];
			const b = pin.ib[k];
			const e = rod.n + 2 * k;
			const force = Math.sqrt(jj[e] * jj[e] + jj[e + 1] * jj[e + 1]);
			const ra = Math.sqrt(pin.lax[k] * pin.lax[k] + pin.lay[k] * pin.lay[k]);
			const rb = Math.sqrt(pin.lbx[k] * pin.lbx[k] + pin.lby[k] * pin.lby[k]);
			fast = Math.max(fast, force * (ii[a] * ra + ii[b] * rb));
		}
		return fast / this.dtLast;
	}

	private apart(i: number, j: number, margin: number): boolean {
		const a = this.shapes[i];
		const b = this.shapes[j];
		const pad = margin + 4 * SLOP;
		return a.x0 > b.x1 + pad || b.x0 > a.x1 + pad || a.y0 > b.y1 + pad || b.y0 > a.y1 + pad;
	}

	/** again は、分けたステップの 2 回目からか（1 回目は splits が箱を置いたばかり） */
	private substep(h: number, again: boolean): void {
		const { nb, vx, vy, w, im, ii, fx, fy, tq, x, y } = this;
		// 力をかける時間は、前の半ステップと次の半ステップの分
		const h1 = this.hPrev / 2;
		const h2 = h / 2;
		const dt = h1 + h2;
		if (again) this.bounds();
		this.applyForces();
		for (let i = 0; i < nb; i++) {
			vx[i] += fx[i] * im[i] * h1;
			vy[i] += fy[i] * im[i] * h1;
			w[i] += tq[i] * ii[i] * h1;
		}
		this.detect(h);
		this.setupJoints(h, dt);
		if (this.dtLast === 0 && this.groups.length > 0) {
			// 置いたときの速度が棒やピンと両立しないことがある。先に両立する速度にそろえる（撃力なので、エネルギーは増えない）
			this.jsum.fill(0);
			for (const g of this.groups) this.fixGroup(g, vx, vy, w, null, this.jsum);
			this.setupJoints(h, dt);
		}
		if (this.nc > 0) this.impacts(h, h1);
		for (let i = 0; i < nb; i++) {
			const jx = fx[i] * im[i];
			const jy = fy[i] * im[i];
			const jw = tq[i] * ii[i];
			this.ux[i] = vx[i] - jx * h1;
			this.uy[i] = vy[i] - jy * h1;
			this.uw[i] = w[i] - jw * h1;
			vx[i] += jx * h2;
			vy[i] += jy * h2;
			w[i] += jw * h2;
		}
		this.solve(h, dt);
		for (let i = 0; i < nb; i++) {
			if (im[i] === 0) continue;
			if (!Number.isFinite(vx[i]) || !Number.isFinite(vy[i]) || !Number.isFinite(w[i])) {
				this.state = 'nan';
				return;
			}
			if (vx[i] * vx[i] + vy[i] * vy[i] >= SPEED_STOP * SPEED_STOP || Math.abs(w[i]) >= SPIN_STOP) this.state = 'fast';
		}
		if (this.state !== 'ok') return;
		for (let i = 0; i < nb; i++) {
			this.ax[i] = (vx[i] - this.ux[i]) / dt;
			this.ay[i] = (vy[i] - this.uy[i]) / dt;
			this.aw[i] = (w[i] - this.uw[i]) / dt;
		}
		this.record(h1);
		const pushed = this.push(h);
		for (let i = 0; i < nb; i++) {
			if (im[i] === 0) continue;
			const spin = pushed ? w[i] + this.pw[i] : w[i];
			x[i] += (pushed ? vx[i] + this.px[i] : vx[i]) * h;
			y[i] += (pushed ? vy[i] + this.py[i] : vy[i]) * h;
			[this.c[i], this.s[i]] = rotateBy(this.c[i], this.s[i], spin * h);
			this.turn[i] += spin * h;
			if (x[i] * x[i] + y[i] * y[i] >= FAR_STOP * FAR_STOP) this.state = 'far';
		}
		this.hPrev = h;
		this.dtLast = dt;
	}

	/** 取り付けた点の、重心からの向き */
	private arms(e: Ends): void {
		for (let k = 0; k < e.n; k++) {
			const a = e.ia[k];
			const b = e.ib[k];
			e.rax[k] = this.c[a] * e.lax[k] - this.s[a] * e.lay[k];
			e.ray[k] = this.s[a] * e.lax[k] + this.c[a] * e.lay[k];
			e.rbx[k] = this.c[b] * e.lbx[k] - this.s[b] * e.lby[k];
			e.rby[k] = this.s[b] * e.lbx[k] + this.c[b] * e.lby[k];
		}
	}

	/** 重力・ばね・置いた力 */
	private applyForces(): void {
		const { fx, fy, tq, sp } = this;
		for (let i = 0; i < this.nb; i++) {
			fx[i] = this.m[i] * this.gx;
			fy[i] = this.m[i] * this.gy;
			tq[i] = 0;
		}
		for (const f of this.forces) {
			const c = this.c[f.i];
			const s = this.s[f.i];
			const px = f.follow ? c * f.fx - s * f.fy : f.fx;
			const py = f.follow ? s * f.fx + c * f.fy : f.fy;
			fx[f.i] += px;
			fy[f.i] += py;
			tq[f.i] += (c * f.x - s * f.y) * py - (s * f.x + c * f.y) * px;
		}
		this.arms(sp);
		let stored = 0;
		for (let k = 0; k < sp.n; k++) {
			const a = sp.ia[k];
			const b = sp.ib[k];
			const dx = this.x[b] + sp.rbx[k] - this.x[a] - sp.rax[k];
			const dy = this.y[b] + sp.rby[k] - this.y[a] - sp.ray[k];
			const len = Math.sqrt(dx * dx + dy * dy);
			const ux = this.sux[k] = len > 1e-9 ? dx / len : 0;
			const uy = this.suy[k] = len > 1e-9 ? dy / len : 0;
			const stretch = len - this.s0[k];
			stored += this.sk[k] * stretch * stretch / 2;
			const f = this.sk[k] * stretch;
			fx[a] += f * ux;
			fy[a] += f * uy;
			tq[a] += f * (sp.rax[k] * uy - sp.ray[k] * ux);
			fx[b] -= f * ux;
			fy[b] -= f * uy;
			tq[b] -= f * (sp.rbx[k] * uy - sp.rby[k] * ux);
		}
		this.last.spring = stored;
	}

	/** この時刻のエネルギー。h1 は、力をかける前の速度（u）からこの時刻までの時間 */
	private record(h1: number): void {
		const e = this.last;
		let kinetic = 0;
		let potential = 0;
		for (let i = 0; i < this.nb; i++) {
			if (this.im[i] === 0) continue;
			const vx = this.ux[i] + this.ax[i] * h1;
			const vy = this.uy[i] + this.ay[i] * h1;
			const w = this.uw[i] + this.aw[i] * h1;
			kinetic += (this.m[i] * (vx * vx + vy * vy) + this.inertia[i] * w * w) / 2;
			potential -= this.m[i] * (this.gx * this.x[i] + this.gy * this.y[i]);
		}
		e.kinetic = kinetic;
		e.potential = potential;
		e.total = kinetic + potential + e.spring;
	}

	//#endregion

	//#region 棒・ピン・モーター・ダンパ

	private setupJoints(h: number, dt: number): void {
		const { x, y, im, ii, rod, pin, sp } = this;
		const push = BETA / h;
		this.arms(rod);
		for (let k = 0; k < rod.n; k++) {
			const a = rod.ia[k];
			const b = rod.ib[k];
			const rax = rod.rax[k];
			const ray = rod.ray[k];
			const rbx = rod.rbx[k];
			const rby = rod.rby[k];
			const dx = x[b] + rbx - x[a] - rax;
			const dy = y[b] + rby - y[a] - ray;
			const len = Math.sqrt(dx * dx + dy * dy);
			const ux = this.jux[k] = len > 1e-9 ? dx / len : 0;
			const uy = this.juy[k] = len > 1e-9 ? dy / len : 0;
			this.jca[k] = rax * uy - ray * ux;
			this.jcb[k] = rbx * uy - rby * ux;
			this.jlen[k] = len;
			this.jback[k] = -push * (len - this.rl[k]);
		}
		this.arms(pin);
		for (let k = 0; k < pin.n; k++) {
			const a = pin.ia[k];
			const b = pin.ib[k];
			const rax = pin.rax[k];
			const ray = pin.ray[k];
			const rbx = pin.rbx[k];
			const rby = pin.rby[k];
			const e = rod.n + 2 * k;
			this.jca[e] = -ray;
			this.jcb[e] = -rby;
			this.jca[e + 1] = rax;
			this.jcb[e + 1] = rbx;
			this.jback[e] = -push * (x[b] + rbx - x[a] - rax);
			this.jback[e + 1] = -push * (y[b] + rby - y[a] - ray);
			const spin = ii[a] + ii[b];
			this.meff[k] = this.motorOn[k] === 1 && spin > 0 ? 1 / spin : 0;
		}
		this.aim(h);
		for (const g of this.groups) this.factor(g);
		for (let k = 0; k < sp.n; k++) {
			if (this.sc[k] === 0) continue;
			const a = sp.ia[k];
			const b = sp.ib[k];
			const ca = sp.rax[k] * this.suy[k] - sp.ray[k] * this.sux[k];
			const cb = sp.rbx[k] * this.suy[k] - sp.rby[k] * this.sux[k];
			const inv = im[a] + im[b] + ii[a] * ca * ca + ii[b] * cb * cb;
			// 陰的な形: 速さは 1/(1 + c·dt/m) 倍になる。どれだけ強くても行き過ぎない
			this.ssoft[k] = 1 / (this.sc[k] * dt);
			this.seff[k] = inv > 0 ? 1 / (inv + this.ssoft[k]) : 0;
		}
	}

	/**
	 * 棒とピンの速さの目標。いまの速度で h だけまっすぐ進むと、回った分だけ棒が伸びてピンが離れるので、その分を先に引いておく。
	 * 反復のたびに求め直すと、進んだあとの形で長さが合う（始めの速度だけで決めると、振り切れるときにずれて、エネルギーが減る）。
	 * 返す値は、目標の変化の最大 [m/s]
	 */
	private aim(h: number): number {
		const { vx, vy, w, rod, pin, jt } = this;
		let change = 0;
		const set = (e: number, v: number): void => {
			change = Math.max(change, Math.abs(v - jt[e]));
			jt[e] = v;
		};
		for (let k = 0; k < rod.n; k++) {
			const len = this.jlen[k];
			if (!(len > 1e-9)) {
				set(k, 0);
				continue;
			}
			const a = rod.ia[k];
			const b = rod.ib[k];
			const ux = this.jux[k];
			const uy = this.juy[k];
			// 取り付けた点は円を描くので、重心の向きへ w²·h/2 ずつ寄る
			const wa = h / 2 * w[a] * w[a];
			const wb = h / 2 * w[b] * w[b];
			const dvx = vx[b] - w[b] * rod.rby[k] - wb * rod.rbx[k] - vx[a] + w[a] * rod.ray[k] + wa * rod.rax[k];
			const dvy = vy[b] + w[b] * rod.rbx[k] - wb * rod.rby[k] - vy[a] - w[a] * rod.rax[k] + wa * rod.ray[k];
			const side = (ux * dvy - uy * dvx) * h;
			const inward = wb * (rod.rbx[k] * ux + rod.rby[k] * uy) - wa * (rod.rax[k] * ux + rod.ray[k] * uy);
			// 横に side 進んで長さが変わらない縮み len − √(len² − side²)
			set(k, inward - side * side / (len + Math.sqrt(Math.max(0, len * len - side * side))) / h);
		}
		for (let k = 0; k < pin.n; k++) {
			const wa = h / 2 * w[pin.ia[k]] * w[pin.ia[k]];
			const wb = h / 2 * w[pin.ib[k]] * w[pin.ib[k]];
			const e = rod.n + 2 * k;
			set(e, wb * pin.rbx[k] - wa * pin.rax[k]);
			set(e + 1, wb * pin.rby[k] - wa * pin.ray[k]);
		}
		return change;
	}

	private kick(e: Ends, k: number, vx: Float64Array, vy: Float64Array, w: Float64Array, jx: number, jy: number): void {
		const a = e.ia[k];
		const b = e.ib[k];
		vx[a] -= jx * this.im[a];
		vy[a] -= jy * this.im[a];
		w[a] -= (e.rax[k] * jy - e.ray[k] * jx) * this.ii[a];
		vx[b] += jx * this.im[b];
		vy[b] += jy * this.im[b];
		w[b] += (e.rbx[k] * jy - e.rby[k] * jx) * this.ii[b];
	}

	/** いまの反復での、条件からの外れの最大 [m/s] */
	private gap = 0;
	/** このステップの衝突の計算にかけた手間 */
	private work = 0;
	/** 細かく分けたステップでは、反復と衝突の手間の上限をこの割合に減らす（前の力積から始めるので、刻みが細かいほど少ない回数で合う） */
	private share = 1;

	private makeGroup(list: number[]): Group {
		const eqs = this.sortGroup(list);
		const n = eqs.length;
		const share = (e: number, f: number): boolean => [this.ja[f], this.jb[f]].some(i => this.im[i] > 0 && (i === this.ja[e] || i === this.jb[e]));
		return {
			eqs: Int32Array.from(eqs),
			first: Int32Array.from(eqs, (e, i) => eqs.findIndex((f, j) => j === i || share(e, f))),
			low: new Float64Array(n * n), inv: new Float64Array(n), soft: new Float64Array(n), z: new Float64Array(n),
		};
	}

	/** 条件式を、つながりの端から順に並べる（連立方程式の 0 でない所が対角の近くに集まり、長い鎖でも早く解ける） */
	private sortGroup(list: number[]): number[] {
		const at = new Map<number, number[]>();
		for (const e of list) {
			for (const i of [this.ja[e], this.jb[e]]) {
				if (this.im[i] === 0) continue;
				const v = at.get(i);
				if (v == null) at.set(i, [e]);
				else v.push(e);
			}
		}
		const walk = (from: number): { eqs: number[]; end: number } => {
			const seen = new Set([from]);
			const used = new Set<number>();
			const queue = [from];
			for (const i of queue) {
				for (const e of at.get(i) ?? []) {
					used.add(e);
					const j = this.ja[e] === i ? this.jb[e] : this.ja[e];
					if (this.im[j] === 0 || seen.has(j)) continue;
					seen.add(j);
					queue.push(j);
				}
			}
			return { eqs: [...used], end: queue[queue.length - 1] };
		};
		const start = this.im[this.ja[list[0]]] > 0 ? this.ja[list[0]] : this.jb[list[0]];
		return walk(walk(start).end).eqs;
	}

	/** 条件式 e と f の、力積 1 どうしの響き合い（J M⁻¹ Jᵀ の成分） */
	private couple(e: number, f: number): number {
		const { ja, jb, jca, jcb, im, ii } = this;
		const dot = this.jux[e] * this.jux[f] + this.juy[e] * this.juy[f];
		const a = ja[e];
		const b = jb[e];
		let v = 0;
		if (a === ja[f]) v += im[a] * dot + ii[a] * jca[e] * jca[f];
		else if (a === jb[f]) v -= im[a] * dot + ii[a] * jca[e] * jcb[f];
		if (b === jb[f]) v += im[b] * dot + ii[b] * jcb[e] * jcb[f];
		else if (b === ja[f]) v -= im[b] * dot + ii[b] * jcb[e] * jca[f];
		return v;
	}

	/**
	 * 棒とピンは、つながった組ごとに連立方程式（J M⁻¹ Jᵀ λ = b）を LDLᵀ 分解して一度に合わせる。
	 * 1 つずつ当てる反復だけでは、長い鎖で収まりきらず、エネルギーが減っていく。
	 * 対角に少し足して（棒がごくわずかに伸びるのと同じ）、条件が重なる形（余分な棒、伸びきったリンク）でも力が無限に大きくならないようにする
	 */
	private factor(g: Group): void {
		const { eqs, first, low, inv, soft } = g;
		const n = eqs.length;
		for (let i = 0; i < n; i++) {
			const ri = i * n;
			for (let j = first[i]; j <= i; j++) low[ri + j] = this.couple(eqs[i], eqs[j]);
			const own = low[ri + i];
			soft[i] = own * SOFT;
			let d = own + soft[i];
			for (let j = first[i]; j < i; j++) {
				const rj = j * n;
				let v = low[ri + j];
				for (let k = Math.max(first[i], first[j]); k < j; k++) v -= low[ri + k] * low[rj + k];
				low[ri + j] = v;
			}
			for (let j = first[i]; j < i; j++) {
				const v = low[ri + j];
				const l = v * inv[j];
				d -= v * l;
				low[ri + j] = l;
			}
			inv[i] = d > own * SOFT / 2 ? 1 / d : 0;
		}
	}

	/** 条件式 e の、伸びる速さ */
	private jointSpeed(e: number, vx: Float64Array, vy: Float64Array, w: Float64Array): number {
		const a = this.ja[e];
		const b = this.jb[e];
		return this.jux[e] * (vx[b] - vx[a]) + this.juy[e] * (vy[b] - vy[a]) + w[b] * this.jcb[e] - w[a] * this.jca[e];
	}

	private jointKick(e: number, vx: Float64Array, vy: Float64Array, w: Float64Array, j: number): void {
		const { im, ii } = this;
		const a = this.ja[e];
		const b = this.jb[e];
		const jx = j * this.jux[e];
		const jy = j * this.juy[e];
		vx[a] -= jx * im[a];
		vy[a] -= jy * im[a];
		w[a] -= j * this.jca[e] * ii[a];
		vx[b] += jx * im[b];
		vy[b] += jy * im[b];
		w[b] += j * this.jcb[e] * ii[b];
	}

	/** 組の棒とピンの速さを、target に合わせる。sum はこれまでの力積の和 */
	private fixGroup(g: Group, vx: Float64Array, vy: Float64Array, w: Float64Array, target: Float64Array | null, sum: Float64Array): void {
		const { eqs, first, low, inv, soft, z } = g;
		const n = eqs.length;
		let worst = 0;
		for (let i = 0; i < n; i++) {
			let v = (target == null ? 0 : target[eqs[i]]) - this.jointSpeed(eqs[i], vx, vy, w) - soft[i] * sum[eqs[i]];
			worst = Math.max(worst, Math.abs(v));
			for (let j = first[i]; j < i; j++) v -= low[i * n + j] * z[j];
			z[i] = v;
		}
		this.gap = Math.max(this.gap, worst);
		if (worst < SOLVE_TOL) return;
		for (let i = 0; i < n; i++) z[i] *= inv[i];
		for (let i = n - 1; i >= 0; i--) {
			const v = z[i];
			for (let j = first[i]; j < i; j++) z[j] -= low[i * n + j] * v;
		}
		for (let i = 0; i < n; i++) {
			this.jointKick(eqs[i], vx, vy, w, z[i]);
			sum[eqs[i]] += z[i];
		}
	}

	private solve(h: number, dt: number): void {
		const { vx, vy, w, ii, pin, sp } = this;
		// 前のステップの力積から始める
		const ratio = this.dtLast > 0 ? dt / this.dtLast : 0;
		for (let k = 0; k < sp.n; k++) {
			if (this.sc[k] === 0) continue;
			this.sj[k] *= ratio;
			this.kick(sp, k, vx, vy, w, this.sj[k] * this.sux[k], this.sj[k] * this.suy[k]);
		}
		for (let e = 0; e < this.jj.length; e++) {
			this.jj[e] *= ratio;
			this.jointKick(e, vx, vy, w, this.jj[e]);
		}
		for (let k = 0; k < pin.n; k++) {
			if (this.meff[k] === 0) continue;
			this.mj[k] *= ratio;
			w[pin.ia[k]] -= this.mj[k] * ii[pin.ia[k]];
			w[pin.ib[k]] += this.mj[k] * ii[pin.ib[k]];
		}
		for (let k = 0; k < this.nc; k++) {
			const p = this.cp[k];
			for (let q = 2 * k; q < 2 * k + this.cn[k]; q++) {
				const old = 2 * p + this.qslot[q];
				const same = this.oldId[p] === this.cid[k];
				this.qjn[q] = same ? this.oldN[old] * ratio : 0;
				this.qjt[q] = same ? this.oldT[old] * ratio : 0;
				this.hit(k, q, vx, vy, w, this.qjn[q], this.qjt[q]);
			}
		}

		// 目標（jt）は反復のたびに求め直す。変化が小さくなっていかないとき（伸びきったリンクなど）は、始めの目標に戻して固定する
		let aiming = this.groups.length > 0;
		let change = Infinity;
		this.jkeep.set(this.jt);
		for (let it = 0; it < SOLVE_MAX * this.share; it++) {
			this.gap = 0;
			for (let k = 0; k < sp.n; k++) {
				if (this.sc[k] === 0) continue;
				const a = sp.ia[k];
				const b = sp.ib[k];
				const ux = this.sux[k];
				const uy = this.suy[k];
				const v = ux * (vx[b] - w[b] * sp.rby[k] - vx[a] + w[a] * sp.ray[k]) + uy * (vy[b] + w[b] * sp.rbx[k] - vy[a] - w[a] * sp.rax[k]);
				const err = -(v + this.ssoft[k] * this.sj[k]);
				const j = err * this.seff[k];
				this.sj[k] += j;
				this.kick(sp, k, vx, vy, w, j * ux, j * uy);
				if (this.seff[k] > 0) this.gap = Math.max(this.gap, Math.abs(j / this.seff[k]) * (1 - this.ssoft[k] * this.seff[k]));
			}
			for (let k = 0; k < pin.n; k++) {
				if (this.meff[k] === 0) continue;
				const a = pin.ia[k];
				const b = pin.ib[k];
				const lim = this.mt[k] * dt;
				const old = this.mj[k];
				this.mj[k] = Math.max(-lim, Math.min(lim, old + (this.mw[k] - w[b] + w[a]) * this.meff[k]));
				const j = this.mj[k] - old;
				w[a] -= j * ii[a];
				w[b] += j * ii[b];
				this.gap = Math.max(this.gap, Math.abs(j) / this.meff[k]);
			}
			if (it > 0 && aiming) {
				const next = this.aim(h);
				aiming = next <= Math.max(SOLVE_TOL, change * AIM_SHRINK);
				if (!aiming) this.jt.set(this.jkeep);
				change = next;
			}
			for (const g of this.groups) this.fixGroup(g, vx, vy, w, this.jt, this.jj);
			for (let k = 0; k < this.nc; k++) this.fixContact(k, h);
			if (this.gap < SOLVE_TOL || (it >= CONTACT_ITER * this.share && this.nc > 0 && this.gap < CONTACT_TOL)) break;
		}

		this.oldId.fill(-1);
		for (let k = 0; k < this.nc; k++) {
			const p = this.cp[k];
			this.oldId[p] = this.cid[k];
			this.oldN[2 * p] = this.oldN[2 * p + 1] = this.oldT[2 * p] = this.oldT[2 * p + 1] = 0;
			for (let q = 2 * k; q < 2 * k + this.cn[k]; q++) {
				this.oldN[2 * p + this.qslot[q]] = this.qjn[q];
				this.oldT[2 * p + this.qslot[q]] = this.qjt[q];
			}
		}
	}

	//#endregion

	//#region 接触

	private detect(h: number): void {
		const { x, y, im, ii, man } = this;
		let nc = 0;
		for (let p = 0; p < this.pairA.length; p++) {
			if (this.near[p] === 0) continue;
			const a = this.pairA[p];
			const b = this.pairB[p];
			// このステップで届きうる距離まで先に見ておき、すき間の分だけ近づくのを許す（すり抜けとめり込みを防ぐ）
			const margin = this.travel(a, h) + this.travel(b, h) + 2 * SLOP;
			if (this.apart(a, b, margin)) continue;
			collide(this.shapes[a], this.shapes[b], margin, man);
			if (man.n === 0) continue;
			const k = nc++;
			const nx = man.nx;
			const ny = man.ny;
			this.cp[k] = p;
			this.cid[k] = man.id;
			this.cn[k] = man.n;
			this.cnx[k] = nx;
			this.cny[k] = ny;
			for (let i = 0; i < man.n; i++) {
				const q = 2 * k + i;
				const rax = man.x[i] - x[a];
				const ray = man.y[i] - y[a];
				const rbx = man.x[i] - x[b];
				const rby = man.y[i] - y[b];
				this.qslot[q] = man.slot[i];
				this.qx[q] = man.x[i];
				this.qy[q] = man.y[i];
				this.qsep[q] = man.sep[i];
				const ran = this.qran[q] = rax * ny - ray * nx;
				const rbn = this.qrbn[q] = rbx * ny - rby * nx;
				// 接線は法線を 90° 回した向き (−ny, nx)
				const rat = this.qrat[q] = rax * nx + ray * ny;
				const rbt = this.qrbt[q] = rbx * nx + rby * ny;
				const mass = im[a] + im[b];
				this.qen[q] = 1 / (mass + ii[a] * ran * ran + ii[b] * rbn * rbn);
				this.qet[q] = 1 / (mass + ii[a] * rat * rat + ii[b] * rbt * rbt);
			}
		}
		this.nc = nc;
	}

	/** 接触点 q に、法線の力積 jn と接線の力積 jt を与える */
	private hit(k: number, q: number, vx: Float64Array, vy: Float64Array, w: Float64Array, jn: number, jt: number): void {
		const p = this.cp[k];
		const a = this.pairA[p];
		const b = this.pairB[p];
		const jx = jn * this.cnx[k] - jt * this.cny[k];
		const jy = jn * this.cny[k] + jt * this.cnx[k];
		vx[a] -= jx * this.im[a];
		vy[a] -= jy * this.im[a];
		w[a] -= (this.qran[q] * jn + this.qrat[q] * jt) * this.ii[a];
		vx[b] += jx * this.im[b];
		vy[b] += jy * this.im[b];
		w[b] += (this.qrbn[q] * jn + this.qrbt[q] * jt) * this.ii[b];
	}

	/** 接触点 q で、b が a から離れる速さ */
	private normalSpeed(k: number, q: number, vx: Float64Array, vy: Float64Array, w: Float64Array): number {
		const p = this.cp[k];
		const a = this.pairA[p];
		const b = this.pairB[p];
		return this.cnx[k] * (vx[b] - vx[a]) + this.cny[k] * (vy[b] - vy[a]) + w[b] * this.qrbn[q] - w[a] * this.qran[q];
	}

	private slideSpeed(k: number, q: number): number {
		const p = this.cp[k];
		const a = this.pairA[p];
		const b = this.pairB[p];
		return this.cnx[k] * (this.vy[b] - this.vy[a]) - this.cny[k] * (this.vx[b] - this.vx[a]) + this.w[b] * this.qrbt[q] - this.w[a] * this.qrat[q];
	}

	private fixContact(k: number, h: number): void {
		const { vx, vy, w } = this;
		const mu = this.pairMu[this.cp[k]];
		for (let q = 2 * k; q < 2 * k + this.cn[k]; q++) {
			const lim = mu * this.qjn[q];
			const oldT = this.qjt[q];
			this.qjt[q] = Math.max(-lim, Math.min(lim, oldT - this.slideSpeed(k, q) * this.qet[q]));
			const jt = this.qjt[q] - oldT;
			this.hit(k, q, vx, vy, w, 0, jt);
			const oldN = this.qjn[q];
			this.qjn[q] = Math.max(0, oldN - (this.normalSpeed(k, q, vx, vy, w) + Math.max(0, this.qsep[q]) / h) * this.qen[q]);
			const jn = this.qjn[q] - oldN;
			this.hit(k, q, vx, vy, w, jn, 0);
			this.gap = Math.max(this.gap, Math.abs(jn) / this.qen[q], Math.abs(jt) / this.qet[q]);
		}
	}

	/**
	 * 衝突。先に当たるものから 1 組ずつ、はね返り係数に合わせて速度を変える（同時に解くと、ゆりかごの端の球だけが飛ぶ形にならない）。
	 * ゆっくり近づくもの（しきい値より遅い）は、はね返さずに接触として解く。力で押し付けられて近づく分は、しきい値と比べるときに除く
	 */
	private impacts(h: number, h1: number): void {
		const { vx, vy, w, nc, px, py, pw } = this;
		for (let i = 0; i < this.nb; i++) {
			px[i] = this.fx[i] * this.im[i] * h1;
			py[i] = this.fy[i] * this.im[i] * h1;
			pw[i] = this.tq[i] * this.ii[i] * h1;
		}
		for (let k = 0; k < nc; k++) {
			for (let q = 2 * k; q < 2 * k + this.cn[k]; q++) this.qload[q] = Math.min(0, this.normalSpeed(k, q, px, py, pw));
		}
		const slow = BOUNCE_MIN + (Math.abs(this.gx) + Math.abs(this.gy)) * h;
		this.work = 0;
		// 手間の上限を超えたら、残りははね返さずに接触として解く（こみ入った場面で止まって見えないように）
		while (this.work < IMPACT_WORK * this.share) {
			let first = -1;
			let soon = Infinity;
			for (let k = 0; k < nc; k++) {
				for (let q = 2 * k; q < 2 * k + this.cn[k]; q++) {
					const v = this.normalSpeed(k, q, vx, vy, w);
					if (!(v - this.qload[q] < -slow) || this.qsep[q] + v * h > 0) continue;
					const time = Math.max(0, this.qsep[q]) / -v;
					if (time < soon) {
						soon = time;
						first = k;
					}
				}
			}
			if (first < 0) return;
			this.impact(first, h, slow);
		}
	}

	/** 接触 k の衝突。はね返り係数の式は、摩擦や棒のある衝突でエネルギーを増やすことがあるので、増えないところまで戻す */
	private impact(k: number, h: number, slow: number): void {
		const { vx, vy, w, hold, made } = this;
		const e = this.pairE[this.cp[k]];
		const goal: [number, number] = [0, 0];
		for (let i = 0; i < this.cn[k]; i++) {
			const v = this.normalSpeed(k, 2 * k + i, vx, vy, w);
			// はね返らない接触は、すき間を閉じるところまで近づける
			goal[i] = v < -slow && e > 0 ? -e * v : -Math.max(0, this.qsep[2 * k + i]) / h;
		}
		const before = this.product(vx, vy, w, vx, vy, w);
		hold.vx.set(vx); hold.vy.set(vy); hold.w.set(w);
		this.resolve(k, goal);
		if (!(this.product(vx, vy, w, vx, vy, w) > before * (1 + 1e-12))) return;

		// はね返らない解（エネルギーは増えない）と、いまの解の間で、エネルギーがちょうど変わらない所を取る
		made.vx.set(vx); made.vy.set(vy); made.w.set(w);
		vx.set(hold.vx); vy.set(hold.vy); w.set(hold.w);
		this.resolve(k, [0, 0]);
		for (let i = 0; i < this.nb; i++) {
			made.vx[i] -= vx[i];
			made.vy[i] -= vy[i];
			made.w[i] -= w[i];
		}
		const room = Math.max(0, before - this.product(vx, vy, w, vx, vy, w));
		const a = this.product(made.vx, made.vy, made.w, made.vx, made.vy, made.w);
		const b = this.product(vx, vy, w, made.vx, made.vy, made.w);
		const t = a > 0 ? Math.max(0, Math.min(1, (Math.sqrt(b * b + a * room) - b) / a)) : 0;
		for (let i = 0; i < this.nb; i++) {
			vx[i] += t * made.vx[i];
			vy[i] += t * made.vy[i];
			w[i] += t * made.w[i];
		}
	}

	/** 質量を重みにした速度どうしの内積（同じ速度なら運動エネルギーの 2 倍） */
	private product(ax: Float64Array, ay: Float64Array, aw: Float64Array, bx: Float64Array, by: Float64Array, bw: Float64Array): number {
		let sum = 0;
		for (let i = 0; i < this.nb; i++) {
			if (this.im[i] > 0) sum += this.m[i] * (ax[i] * bx[i] + ay[i] * by[i]) + this.inertia[i] * aw[i] * bw[i];
		}
		return sum;
	}

	/** 接触 k の離れる速さが goal になるように、当たった 2 つと、そこに棒とピンでつながる物体の速度を変える */
	private resolve(k: number, goal: [number, number]): void {
		const { vx, vy, w } = this;
		const p = this.cp[k];
		const mu = this.pairMu[p];
		const q0 = 2 * k;
		const count = this.cn[k];
		const jn = [0, 0];
		const jt = [0, 0];
		// 当たった物体につながる棒とピンは、衝突の前後で伸び縮みの速さを変えない
		const ga = this.groupOf[this.pairA[p]];
		const gb = this.groupOf[this.pairB[p]];
		if (ga != null) for (const i of ga.eqs) this.jkeep[i] = this.jointSpeed(i, vx, vy, w);
		if (gb != null) for (const i of gb.eqs) this.jkeep[i] = this.jointSpeed(i, vx, vy, w);
		this.jsum.fill(0);
		const cost = 1 + ((ga?.eqs.length ?? 0) + (gb != null && gb !== ga ? gb.eqs.length : 0)) / 8;
		for (let it = 0; it < IMPACT_ITER; it++) {
			this.work += cost;
			this.gap = 0;
			for (let i = 0; i < count; i++) {
				const q = q0 + i;
				const lim = mu * jn[i];
				const nextT = Math.max(-lim, Math.min(lim, jt[i] - this.slideSpeed(k, q) * this.qet[q]));
				this.hit(k, q, vx, vy, w, 0, nextT - jt[i]);
				const nextN = Math.max(0, jn[i] + (goal[i] - this.normalSpeed(k, q, vx, vy, w)) * this.qen[q]);
				this.hit(k, q, vx, vy, w, nextN - jn[i], 0);
				this.gap = Math.max(this.gap, Math.abs(nextN - jn[i]) / this.qen[q], Math.abs(nextT - jt[i]) / this.qet[q]);
				jn[i] = nextN;
				jt[i] = nextT;
			}
			if (ga != null) this.fixGroup(ga, vx, vy, w, this.jkeep, this.jsum);
			if (gb != null && gb !== ga) this.fixGroup(gb, vx, vy, w, this.jkeep, this.jsum);
			if (this.gap < SOLVE_TOL) break;
		}
	}

	/** めり込みを戻す速度を px・py・pw に出す。運動の速度には足さないので、運動エネルギーは増えない */
	private push(h: number): boolean {
		let deep = false;
		for (let k = 0; k < this.nc && !deep; k++) {
			for (let q = 2 * k; q < 2 * k + this.cn[k]; q++) if (this.qsep[q] < -SLOP) deep = true;
		}
		if (!deep && this.jj.length === 0) return false;
		const { px, py, pw } = this;
		px.fill(0); py.fill(0); pw.fill(0);
		const sum = new Float64Array(2 * this.nc);
		this.jsum.fill(0);
		for (let it = 0; it < PUSH_ITER; it++) {
			this.gap = 0;
			if (deep) for (let k = 0; k < this.nc; k++) {
				for (let q = 2 * k; q < 2 * k + this.cn[k]; q++) {
					// めり込んでいない接触点は、いまのすき間より近づけない
					const goal = this.qsep[q] < -SLOP ? Math.min(PUSH_MAX, BETA / h * (-this.qsep[q] - SLOP)) : -Math.max(0, this.qsep[q]) / h;
					const next = Math.max(0, sum[q] + (goal - this.normalSpeed(k, q, px, py, pw)) * this.qen[q]);
					this.gap = Math.max(this.gap, Math.abs(next - sum[q]) / this.qen[q]);
					this.hit(k, q, px, py, pw, next - sum[q], 0);
					sum[q] = next;
				}
			}
			for (const g of this.groups) this.fixGroup(g, px, py, pw, this.jback, this.jsum);
			if (this.gap < 1e-7) break;
		}
		return true;
	}

	//#endregion
}

/** 始める前の確かめ。空なら始めてよい */
export function dynProblems(doc: DynDoc): DynProblem[] {
	const out: DynProblem[] = [];
	const bodies = new Map(doc.bodies.map(b => [b.id, b]));
	const free = (a: DynAnchor): DynBody | null => {
		const b = a.body == null ? null : bodies.get(a.body);
		return b == null || b.fixed ? null : b;
	};
	const point = (a: DynAnchor): [number, number] => {
		const b = a.body == null ? null : bodies.get(a.body);
		return b == null ? [a.x, a.y] : [b.x + b.c * a.x - b.s * a.y, b.y + b.s * a.x + b.c * a.y];
	};
	const distance = (a: DynAnchor, b: DynAnchor): number => {
		const p = point(a);
		const q = point(b);
		return Math.sqrt((p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]));
	};
	const endsOk = (v: { id: string; a: DynAnchor; b: DynAnchor }): boolean => {
		if (free(v.a) == null && free(v.b) == null) out.push({ kind: 'fixedEnds', id: v.id });
		else if (v.a.body === v.b.body) out.push({ kind: 'sameBody', id: v.id });
		else return true;
		return false;
	};
	/** 取り付けた点での換算質量の逆数（回りやすさを含む。いちばん軽く見える向き） */
	const light = (a: DynAnchor): number => {
		const b = free(a);
		return b == null ? 0 : 1 / b.m + (a.x * a.x + a.y * a.y) / shapeInertia(b.shape, b.m);
	};

	// 物体ごとに、つながるばねを合わせて見る（1 本ずつでは、同じ物体に何本も付けたときに見逃す）
	const sums = new Map<string, number>();
	for (const v of doc.springs) {
		if (!endsOk(v)) continue;
		const q = v.k * (light(v.a) + light(v.b));
		for (const b of [free(v.a), free(v.b)]) if (b != null) sums.set(b.id, (sums.get(b.id) ?? 0) + q);
	}
	for (const v of doc.rods) {
		if (!endsOk(v)) continue;
		if (v.L < ROD_MIN) out.push({ kind: 'rodShort', id: v.id });
		else if (Math.abs(distance(v.a, v.b) - v.L) > 2e-4 + 1e-4 * v.L) out.push({ kind: 'rodGap', id: v.id });
	}
	for (const v of doc.pins) {
		if (endsOk(v) && distance(v.a, v.b) > 2e-4) out.push({ kind: 'pinGap', id: v.id });
	}
	for (const b of doc.bodies) {
		if (Math.sqrt(sums.get(b.id) ?? 0) * H > STIFF_MAX) out.push({ kind: 'stiff', id: b.id });
	}
	return out;
}
