/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 工学ノートブックの見本 4 冊（Mech-Misskey で追加。2026.12.0-mech.9）。文と注釈は、開いたときの表示の言語で作る。
//
// 使った式:
// - 片持ちはり: 先端のたわみ PL³/(3EI)、たわみの曲線 Px²(3L − x)/(6EI)、曲げ応力 M/Z
// - 丸軸のねじり: τ = 16T/(πd³)、θ = TL/(GI_p)、I_p = πd⁴/32
// - 向流の熱交換器: ε = (1 − exp(−NTU(1 − C_r)))/(1 − C_r exp(−NTU(1 − C_r)))
// - 楕円翼の揚力線理論: C_Lα = 2π/(1 + 2/AR)、C_Di = C_L²/(πAR)

import { i18n } from '@/i18n.js';
import type { Notebook, NotebookCell } from '@/utility/notebook-file.js';

export const NOTEBOOK_SAMPLES = ['beam', 'shaft', 'hx', 'wing'] as const;
export type NotebookSample = typeof NOTEBOOK_SAMPLES[number];

const text = (t: string): NotebookCell => ({ kind: 'text', text: t });
/** 式と注釈の組から、計算のセルを作る */
const calc = (...lines: [expr: string, note?: string][]): NotebookCell => ({ kind: 'calc', text: lines.map(([expr, note]) => note != null ? `${expr} # ${note}` : expr).join('\n') });
const figure = (t: string): NotebookCell => ({ kind: 'figure', text: t });
const book = (title: string, ...cells: NotebookCell[]): Notebook => ({ type: 'mech-notebook', version: 1, title, cells });

function beam(): Notebook {
	return book(
		i18n.ts._mech._notebook._sample.beam.title,
		text(`${i18n.ts._mech._notebook._sample.beam.intro}\n$$\\delta = \\frac{PL^3}{3EI}, \\qquad \\sigma = \\frac{PL}{Z}$$`),
		calc(
			['P = 500 N', i18n.ts._mech._notebook._sample.beam.P],
			['L = 1 m', i18n.ts._mech._notebook._sample.beam.L],
			['b = 30 mm', i18n.ts._mech._notebook._sample.beam.b],
			['h = 40 mm', i18n.ts._mech._notebook._sample.beam.h],
			['E = 200 GPa', i18n.ts._mech._notebook._sample.beam.E],
		),
		calc(
			['I = b*h^3/12 → mm^4', i18n.ts._mech._notebook._sample.beam.I],
			['EI = E*I → kN*m^2', i18n.ts._mech._notebook._sample.beam.EI],
			['Z = b*h^2/6 → mm^3', i18n.ts._mech._notebook._sample.beam.Z],
			['sigma = P*L/Z → MPa', i18n.ts._mech._notebook._sample.beam.sigma],
			['delta = P*L^3/(3*EI) → mm', i18n.ts._mech._notebook._sample.beam.delta],
		),
		{ kind: 'plot', text: `P*x^2*(3*L - x)/(6*EI) # ${i18n.ts._mech._notebook._sample.beam.curve}`, x: { name: 'x', unit: 'm', from: '0', to: 'L' }, y: { unit: 'mm', from: '', to: '' } },
		figure('$[beam cantilever L={L:m} P={P:kN} EI={EI:kN*m^2}]'),
	);
}

function shaft(): Notebook {
	return book(
		i18n.ts._mech._notebook._sample.shaft.title,
		text(`${i18n.ts._mech._notebook._sample.shaft.intro}\n$$\\tau = \\frac{16T}{\\pi d^3}, \\qquad \\theta = \\frac{TL}{GI_p}$$`),
		calc(
			['T = 200 N*m', i18n.ts._mech._notebook._sample.shaft.T],
			['d = 30 mm', i18n.ts._mech._notebook._sample.shaft.d],
			['L = 500 mm', i18n.ts._mech._notebook._sample.shaft.L],
			['G = 79 GPa', i18n.ts._mech._notebook._sample.shaft.G],
		),
		calc(
			['Ip = pi*d^4/32 → mm^4', i18n.ts._mech._notebook._sample.shaft.Ip],
			['tau = 16*T/(pi*d^3) → MPa', i18n.ts._mech._notebook._sample.shaft.tau],
			['theta = T*L/(G*Ip) → deg', i18n.ts._mech._notebook._sample.shaft.theta],
		),
		{ kind: 'plot', text: `16*T/(pi*D^3) # ${i18n.ts._mech._notebook._sample.shaft.curve}`, x: { name: 'D', unit: 'mm', from: 'd/2', to: 'd*2' }, y: { unit: 'MPa', from: '', to: '' } },
		text(i18n.ts._mech._notebook._sample.shaft.figure),
		figure('$[mohr sx=0 sy=0 txy={tau:MPa}]'),
	);
}

function hx(): Notebook {
	return book(
		i18n.ts._mech._notebook._sample.hx.title,
		text(`${i18n.ts._mech._notebook._sample.hx.intro}\n$$\\varepsilon = \\frac{1 - e^{-NTU(1 - C_r)}}{1 - C_r e^{-NTU(1 - C_r)}}$$`),
		calc(
			['Thi = 150 °C', i18n.ts._mech._notebook._sample.hx.Thi],
			['Tci = 20 °C', i18n.ts._mech._notebook._sample.hx.Tci],
			['Ch = 2 kW/K', i18n.ts._mech._notebook._sample.hx.Ch],
			['Cc = 4 kW/K', i18n.ts._mech._notebook._sample.hx.Cc],
			['UA = 1.5 kW/K', i18n.ts._mech._notebook._sample.hx.UA],
		),
		calc(
			['NTU = UA/min(Ch, Cc)', i18n.ts._mech._notebook._sample.hx.NTU],
			['Cr = min(Ch, Cc)/max(Ch, Cc)', i18n.ts._mech._notebook._sample.hx.Cr],
			['eff = (1 - exp(-NTU*(1 - Cr)))/(1 - Cr*exp(-NTU*(1 - Cr)))', i18n.ts._mech._notebook._sample.hx.eff],
			['Q = eff*min(Ch, Cc)*(Thi - Tci) → kW', i18n.ts._mech._notebook._sample.hx.Q],
			['Tho = Thi - Q/Ch → °C', i18n.ts._mech._notebook._sample.hx.Tho],
			['Tco = Tci + Q/Cc → °C', i18n.ts._mech._notebook._sample.hx.Tco],
		),
		{ kind: 'plot', text: `(1 - exp(-N*(1 - Cr)))/(1 - Cr*exp(-N*(1 - Cr))) # ${i18n.ts._mech._notebook._sample.hx.eff}`, x: { name: 'N', unit: '', from: '0', to: '5' }, y: { unit: '', from: '0', to: '1' } },
		figure('$[hx Th={Thi:°C} Tc={Tci:°C} Ch={Ch:W/K} Cc={Cc:W/K} UA={UA:W/K} flow=counter]'),
	);
}

function wing(): Notebook {
	return book(
		i18n.ts._mech._notebook._sample.wing.title,
		text(`${i18n.ts._mech._notebook._sample.wing.intro}\n$$C_L = \\frac{2\\pi}{1 + 2/AR}\\alpha, \\qquad L = \\frac{1}{2}\\rho V^2 S C_L$$`),
		calc(
			['rho = 1.225 kg/m^3', i18n.ts._mech._notebook._sample.wing.rho],
			['V = 50 m/s', i18n.ts._mech._notebook._sample.wing.V],
			['S = 16 m^2', i18n.ts._mech._notebook._sample.wing.S],
			['AR = 8', i18n.ts._mech._notebook._sample.wing.AR],
			['alpha = 5 deg', i18n.ts._mech._notebook._sample.wing.alpha],
		),
		calc(
			['a = 2*pi/(1 + 2/AR)', i18n.ts._mech._notebook._sample.wing.slope],
			['CL = a*alpha', i18n.ts._mech._notebook._sample.wing.CL],
			['CDi = CL^2/(pi*AR)', i18n.ts._mech._notebook._sample.wing.drag],
			['q = rho*V^2/2 → Pa', i18n.ts._mech._notebook._sample.wing.q],
			['L = q*S*CL → kN', i18n.ts._mech._notebook._sample.wing.lift],
		),
		{ kind: 'plot', text: `rho*v^2/2*S*CL # ${i18n.ts._mech._notebook._sample.wing.curve}`, x: { name: 'v', unit: 'm/s', from: '0', to: '1.5*V' }, y: { unit: 'kN', from: '', to: '' } },
		figure('$[wing AR={AR} aoa={alpha:deg}]'),
	);
}

/** 見本を作る */
export function buildNotebookSample(key: NotebookSample): Notebook {
	return { beam, shaft, hx, wing }[key]();
}
