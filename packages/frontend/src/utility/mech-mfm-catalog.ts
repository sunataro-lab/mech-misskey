/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 独自の MFM の目録（Mech-Misskey で追加。mech.7）。工房のページの分野分け・見本・組み立て器はここから作る。
// 値の範囲と既定値は各 MFM の読み取りの関数が正本なので、ここには書かない（見本が読めることは単体試験で確かめる）

import { finiteNumber, splitKeyValues } from '@/utility/mech-expr.js';

/** 分野（並べる順） */
export const MFM_FIELDS = ['common', 'structure', 'composite', 'fracture', 'dynamics', 'thermo', 'heat', 'fluid', 'turbomachinery', 'sph', 'mechanism', 'electric', 'control', 'mechatronics', 'manufacturing', 'quality', 'design', 'tribology', 'acoustics', 'reliability', 'measure', 'automotive', 'aerospace'] as const;
export type MfmField = typeof MFM_FIELDS[number];

export type MfmCatalogEntry = {
	/** MFM の名前（$[名前 …]） */
	name: string;
	field: MfmField;
	/** そのまま描ける見本（使い方のページの例と同じもの） */
	example: string;
};

export const MFM_CATALOG: readonly MfmCatalogEntry[] = [
	{ name: 'plot', field: 'common', example: '$[plot sin(x);x^2/10 x=-5,5 y=-2,3]' },
	{ name: 'countdown', field: 'common', example: '$[countdown 2027-01-01T00:00:00+09:00]' },
	{ name: 'sandglass', field: 'common', example: '$[sandglass 3m]' },
	{ name: 'beam', field: 'structure', example: '$[beam simple L=6 w=2 P=10@3]' },
	{ name: 'mohr', field: 'structure', example: '$[mohr sx=80 sy=-20 txy=30]' },
	{ name: 'truss', field: 'structure', example: '$[truss warren panels=4 span=12 h=3 P=10]' },
	{ name: 'buckling', field: 'structure', example: '$[buckling L=1000 d=20 end=pinned]' },
	{ name: 'cae', field: 'structure', example: '$[cae plate-hole w=200 h=100 r=10 load=10kN]' },
	{ name: 'frame3d', field: 'structure', example: '$[frame3d tower levels=4 P=20]' },
	{ name: 'mixrule', field: 'composite', example: '$[mixrule Vf=0.6 fiber=cf matrix=ep]' },
	{ name: 'shortfiber', field: 'composite', example: '$[shortfiber Vf=0.3 l=3 d=0.007 a11=0.7 fiber=cf matrix=ep]' },
	{ name: 'laminate', field: 'composite', example: '$[laminate (0/±45/90)s mat=cfrp Nx=100 dT=-150]' },
	{ name: 'plyfail', field: 'composite', example: '$[plyfail (0/90)s mat=cfrp crit=tsaiwu Nx=100 Ny=50]' },
	{ name: 'epolar', field: 'composite', example: '$[epolar (0/±45)s mat=cfrp]' },
	{ name: 'sandwich', field: 'composite', example: '$[sandwich L=1000 b=100 tf=1 tc=20 Ef=70000 Gc=50 P=1000]' },
	{ name: 'sif', field: 'fracture', example: '$[sif center a=10 W=100 sigma=100 KIc=30]' },
	{ name: 'crackgrowth', field: 'fracture', example: '$[crackgrowth C=1e-11 m=3 shape=center a0=1 W=100 ds=100 KIc=30]' },
	{ name: 'goodman', field: 'fracture', example: '$[goodman Su=400 Se=200 Sy=300 sm=100 sa=80]' },
	{ name: 'miner', field: 'fracture', example: '$[miner blocks=200,1e4;150,1e5;100,5e5 sn=900,-0.1]' },
	{ name: 'vib', field: 'dynamics', example: '$[vib m=1 k=100 zeta=0.05 F=1 w=8]' },
	{ name: 'vib2', field: 'dynamics', example: '$[vib2 m1=1 k1=100 m2=0.1 k2=8 c2=0.3]' },
	{ name: 'dpend', field: 'dynamics', example: '$[dpend th1=120 th2=-10 d=0.01]' },
	{ name: 'critspeed', field: 'dynamics', example: '$[critspeed L=1000 d=30 disk=300,5;700,10]' },
	{ name: 'balance', field: 'dynamics', example: '$[balance planes=0,300 mass=0.2,100,0,50;0.1,80,120,250 rc=100 n=3000]' },
	{ name: 'chladni', field: 'dynamics', example: '$[chladni a=1 b=1 mode=5]' },
	{ name: 'cycle', field: 'thermo', example: '$[cycle otto r=10]' },
	{ name: 'heat', field: 'heat', example: '$[heat L=100 left=100 right=conv h=25 mat=al]' },
	{ name: 'fin', field: 'heat', example: '$[fin L=50 d=5 h=25 k=200 Tb=100 Tinf=20]' },
	{ name: 'hx', field: 'heat', example: '$[hx Th=150 Tc=20 Ch=2000 Cc=4000 UA=1500 flow=counter]' },
	{ name: 'windtunnel', field: 'fluid', example: '$[windtunnel 0012 aoa=-4]' },
	{ name: 'cfd', field: 'fluid', example: '$[cfd cylinder re=100]' },
	{ name: 'flow', field: 'fluid', example: '$[flow cylinder U=1 R=1 G=4]' },
	{ name: 'pipe', field: 'fluid', example: '$[pipe D=50 L=10 V=2 e=0.045]' },
	{ name: 'pump', field: 'fluid', example: '$[pump H0=30 Q0=0.02 Hs=5 K=20000]' },
	{ name: 'windturbine', field: 'turbomachinery', example: '$[windturbine B=3 R=40 tsr=7 naca=4412 V=10]' },
	{ name: 'prop', field: 'turbomachinery', example: '$[prop D=0.25 pitch=0.11 B=2 n=8000]' },
	{ name: 'specspeed', field: 'turbomachinery', example: '$[specspeed pump Q=2 H=30 n=1450]' },
	{ name: 'orifice', field: 'sph', example: '$[orifice h=100 d=10 W=60]' },
	{ name: 'poiseuille', field: 'sph', example: '$[poiseuille H=1 nu=1 dpdx=-10]' },
	{ name: 'hele', field: 'sph', example: '$[hele ratio=10]' },
	{ name: 'linkage', field: 'mechanism', example: '$[linkage 40 100 120 80 point=50,20]' },
	{ name: 'gear', field: 'mechanism', example: '$[gear m2 z20 z40]' },
	{ name: 'cam', field: 'mechanism', example: '$[cam cycloid h=20 rise=120 top=60 fall=120 rb=40 rr=10]' },
	{ name: 'arm2', field: 'mechanism', example: '$[arm2 L1=1 L2=0.8 x=1.2 y=0.6]' },
	{ name: 'arm6', field: 'mechanism', example: '$[arm6 x=0.5 y=0.2 z=0.6 pitch=90]' },
	{ name: 'planet', field: 'mechanism', example: '$[planet Zs=24 Zr=72 N=3 fix=ring in=sun n=1000]' },
	{ name: 'circuit', field: 'electric', example: '$[circuit sk-low R1=10k R2=10k C1=20n C2=10n GBW=1M]' },
	{ name: 'step', field: 'control', example: '$[step 10/(s^2+2s+10)]' },
	{ name: 'bode', field: 'control', example: '$[bode 1/(s(s+1)(s+2))]' },
	{ name: 'nyquist', field: 'control', example: '$[nyquist 2/((s+1)(s+2)(s+3))]' },
	{ name: 'pzmap', field: 'control', example: '$[pzmap (s+3)/(s^2+2s+5)]' },
	{ name: 'pid', field: 'control', example: '$[pid 1/((s+1)(s+2)(s+3)) kp=20]' },
	{ name: 'pendulum', field: 'control', example: '$[pendulum kp=40 kd=8]' },
	{ name: 'place', field: 'control', example: '$[place A=0,1;-2,-3 B=0;1 poles=-2+2i,-2-2i]' },
	{ name: 'c2d', field: 'control', example: '$[c2d 10/(s^2+2s+10) T=0.1]' },
	{ name: 'dcmotor', field: 'mechatronics', example: '$[dcmotor V=12 R=1 L=0.5 Kt=0.01 J=0.01 b=0.1]' },
	{ name: 'stepper', field: 'mechatronics', example: '$[stepper steps=200 micro=16 pps=3200 lead=8]' },
	{ name: 'inertia', field: 'mechatronics', example: '$[inertia Jm=2e-5 JL=4e-3 N=10 eff=0.9 Tm=0.5 TL=0.2]' },
	{ name: 'gcode', field: 'manufacturing', example: '$[gcode rapid=5000\nG21 G90 G17 (50x40 R5)\nG0 Z5\nG0 X5 Y0\nG1 Z-1 F200\nG1 X45 F600\nG3 X50 Y5 R5\nG1 Y35\nG3 X45 Y40 R5\nG1 X5\nG3 X0 Y35 R5\nG1 Y5\nG3 X5 Y0 R5\nG0 Z5\nM30]' },
	{ name: 'cutting', field: 'manufacturing', example: '$[cutting D=10 z=4 vc=120 fz=0.05 ap=5 ae=2 L=200]' },
	{ name: 'xbar', field: 'quality', example: '$[xbar 10.2 10.4 9.8 10.0 10.1\n10.3 10.1 10.0 9.9 10.2\n9.9 10.0 10.2 10.1 10.0\n10.1 10.3 10.0 9.8 10.1\n10.0 10.2 10.1 10.0 9.9\n10.4 10.6 10.5 10.3 10.6]' },
	{ name: 'cpk', field: 'quality', example: '$[cpk lsl=9.5 usl=10.5\n10.2 10.4 9.8 10.0 10.1\n10.3 10.1 10.0 9.9 10.2\n9.9 10.0 10.2 10.1 10.0\n10.1 10.3 10.0 9.8 10.1\n10.0 10.2 10.1 10.0 9.9]' },
	{ name: 'doe', field: 'quality', example: '$[doe L4 k=2 sn=larger\n12.1 12.5\n11.8 11.9\n13.0 13.4\n12.2 12.0]' },
	{ name: 'naca', field: 'design', example: '$[naca 2412]' },
	{ name: 'unit', field: 'design', example: '$[unit 10 N*m to=kgf*m,lbf*ft]' },
	{ name: 'ra', field: 'design', example: '$[ra 1.6]' },
	{ name: 'gdt', field: 'design', example: '$[gdt position dia0.05(M) A B]' },
	{ name: 'rbearing', field: 'design', example: '$[rbearing ball C=30 Fr=3 Fa=1 X=0.56 Y=1.6 e=0.27 n=1500]' },
	{ name: 'spring', field: 'design', example: '$[spring d=4 D=32 Na=8 G=78.5 F=100]' },
	{ name: 'shaft', field: 'design', example: '$[shaft M=200 T=300 sa=60 ta=40]' },
	{ name: 'hertz', field: 'tribology', example: '$[hertz sphere R1=10 F=100]' },
	{ name: 'stribeck', field: 'tribology', example: '$[stribeck mub=0.12 mumin=0.005 hersey=1e-6]' },
	{ name: 'jbearing', field: 'tribology', example: '$[jbearing D=50 L=25 c=0.025 W=2000 n=3000 eta=20]' },
	{ name: 'spl', field: 'acoustics', example: '$[spl L=80,85,90 src=point r=1 to=10]' },
	{ name: 'tube', field: 'acoustics', example: '$[tube open L=0.5 n=3 T=20]' },
	{ name: 'aweight', field: 'acoustics', example: '$[aweight 63:70 125:72 250:75 500:73 1k:70 2k:65 4k:60 8k:55]' },
	{ name: 'masslaw', field: 'acoustics', example: '$[masslaw m=20 f=500]' },
	{ name: 'weibull', field: 'reliability', example: '$[weibull 120,190,250,300,410+,500]' },
	{ name: 'rbd', field: 'reliability', example: '$[rbd series(0.95,parallel(0.9,0.9),kofn(2,3,0.98))]' },
	{ name: 'mtbf', field: 'reliability', example: '$[mtbf MTBF=2000 MTTR=8 t=100]' },
	{ name: 'fft', field: 'measure', example: '$[fft sin(2*pi*50*t)+0.5*sin(2*pi*120*t) fs=1000 n=1024]' },
	{ name: 'uncertainty', field: 'measure', example: '$[uncertainty R=V/I V=5±0.01 I=0.1±0.001]' },
	{ name: 'bridge', field: 'measure', example: '$[bridge half V=5 K=2.1 e=500]' },
	{ name: 'csv', field: 'measure', example: '$[csv scatter t,v;0,0;1,4.8;2,19.7;3,44.0;4,78.9]' },
	{ name: 'engine', field: 'automotive', example: '$[engine T=150@4000 P=80@6000 vd=1.5 s=86]' },
	{ name: 'vehicle', field: 'automotive', example: '$[vehicle m=1200 T=150@4000 P=80@6000 ig=3.5,2.0,1.4,1.0,0.8 if=4.1 r=0.3]' },
	{ name: 'quartercar', field: 'automotive', example: '$[quartercar ms=350 mu=40 ks=20 cs=1.5 kt=200 bump=30 gd=16 v=20]' },
	{ name: 'tire', field: 'automotive', example: '$[tire Fz=4000 C=60 mu=0.9 Fx=0,1500,3000]' },
	{ name: 'atm', field: 'aerospace', example: '$[atm h=10000]' },
	{ name: 'orbit', field: 'aerospace', example: '$[orbit h1=300 h2=35786]' },
	{ name: 'groundtrack', field: 'aerospace', example: '$[groundtrack alt=420 i=51.6 orbits=3]' },
	{ name: 'reentry', field: 'aerospace', example: '$[reentry v=7.8 gamma=5 beta=300]' },
	{ name: 'attitude', field: 'aerospace', example: '$[attitude umax=0.1 hmax=0.3]' },
	{ name: 'windtri', field: 'aerospace', example: '$[windtri tas=120 tc=90 wd=30 ws=20]' },
	{ name: 'wbal', field: 'aerospace', example: '$[wbal empty=700@2.2 pilot=77@2.3 pax=77@2.3 fuel=110@2.4 bag=20@3.2 env=2.0,500;2.0,880;2.15,1100;2.4,1100;2.4,500 burn=60]' },
	{ name: 'takeoff', field: 'aerospace', example: '$[takeoff w=3000 s=15 t=5300]' },
	{ name: 'rocket', field: 'aerospace', example: '$[rocket isp=300,350 mr=4,3]' },
	{ name: 'nozzle', field: 'aerospace', example: '$[nozzle area=4 gamma=1.4 shock=2]' },
	{ name: 'aircraft', field: 'aerospace', example: '$[aircraft W=50000 S=30 CD0=0.025 AR=8 e=0.8]' },
	{ name: 'wing', field: 'aerospace', example: '$[wing AR=8 taper=0.5 aoa=5]' },
	{ name: 'calc', field: 'common', example: '$[calc mass=2 kg; v=3 m/s; 0.5*mass*v^2 to=J]' },
	{ name: 'matrix', field: 'common', example: '$[matrix 4,1;1,3 op=eig]' },
	{ name: 'ode', field: 'common', example: '$[ode x\'=v; v\'=-x-0.2*v x0=1 t=0,20]' },
];

/** 見本の `$[名前 中身]` から中身を取り出す。形が違えば null */
export function exampleBody(entry: MfmCatalogEntry): string | null {
	const prefix = `$[${entry.name} `;
	if (!entry.example.startsWith(prefix) || !entry.example.endsWith(']')) return null;
	return entry.example.slice(prefix.length, -1);
}

/** 組み立て器で値を変えられる形（先頭に語を 1 つまで、残りは `名前=数` だけ） */
export type BuilderForm = { word: string | null; keys: { key: string; value: number }[] };

/**
 * 見本が「数の引数だけ」なら、組み立て器のための形を返す。式・組・単位つきの値などを含むものは null
 * （それらは組み立て器では見本の文字を直す欄で扱う。2026-12-13 の決定）
 */
export function builderForm(entry: MfmCatalogEntry): BuilderForm | null {
	const body = exampleBody(entry);
	if (body == null) return null;
	const { kv, rest, dup } = splitKeyValues(body);
	if (dup.length > 0 || rest.length > 1 || kv.size === 0) return null;
	const word = rest[0] ?? null;
	// 先頭の語は英字の名前だけ（数や式は語として扱わない）
	if (word != null && !/^[a-z][a-z0-9-]*$/i.test(word)) return null;
	const keys: BuilderForm['keys'] = [];
	for (const [key, raw] of kv) {
		const value = finiteNumber(raw);
		if (value == null) return null;
		keys.push({ key, value });
	}
	return { word, keys };
}

/** 組み立て器の形から、ノートに貼る文字を作る */
export function buildMfm(name: string, form: BuilderForm): string {
	const parts = [form.word, ...form.keys.map(k => `${k.key}=${k.value}`)].filter((p): p is string => p != null);
	return `$[${name} ${parts.join(' ')}]`;
}

/** 名前・分野の名前・見出しの言葉で絞り込む（大文字と小文字は区別しない。空なら全部） */
export function filterCatalog(entries: readonly MfmCatalogEntry[], query: string, label: (e: MfmCatalogEntry) => string): MfmCatalogEntry[] {
	const q = query.trim().toLowerCase();
	if (q === '') return [...entries];
	return entries.filter(e => e.name.toLowerCase().includes(q) || label(e).toLowerCase().includes(q));
}

/**
 * 今日のサンプル（Mech Lab. の上に出す。mech.11 の画面の改善 B5）。端末の日付（その地の暦）から選ぶので、サーバーは要らない。
 * 毎日 stride ずつ進めて、続く日に同じ分野が並びにくくする（stride と数が互いに素なら、数の日数で全部を 1 回ずつ通る）
 */
export function todaysSample(date: Date = new Date(), entries: readonly MfmCatalogEntry[] = MFM_CATALOG): MfmCatalogEntry | null {
	const n = entries.length;
	if (n === 0 || !Number.isFinite(date.getTime())) return null;
	const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
	// 数が 37 の倍数（74 など）のときも 1 ずつ進めず、37 から上で互いに素なものを使う（1 ずつだと同じ分野が続く）
	let stride = 37;
	while (gcd(stride, n) !== 1) stride++;
	const i = ((day * stride) % n + n) % n;
	return entries[i] ?? null;
}

function gcd(a: number, b: number): number {
	while (b !== 0) [a, b] = [b, a % b];
	return Math.abs(a);
}
