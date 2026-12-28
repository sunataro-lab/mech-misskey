/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// MFM の $[circuit …] の回路図（Mech-Misskey で追加）。描く座標だけを決める（色と線の太さは部品の側）。
// 抵抗は JIS C 0617 と同じ長方形、オペアンプは教科書でよく見る三角形で描く

import { engText, unitOf } from '@/utility/circuit.js';
import type { CircuitInput, CircuitPart } from '@/utility/circuit.js';

export type DrawText = { x: number; y: number; text: string; anchor: 'start' | 'middle' | 'end' };

export type CircuitDrawing = {
	w: number;
	h: number;
	/** 線（配線・コンデンサ・コイル・接地・三角形） */
	path: string;
	/** 抵抗の長方形 */
	boxes: { x: number; y: number; w: number; h: number }[];
	/** 線のつなぎ目の黒丸 */
	dots: [number, number][];
	/** 端子の白丸 */
	terminals: [number, number][];
	texts: DrawText[];
};

const W = 300;

class Pen {
	public path = '';
	public boxes: CircuitDrawing['boxes'] = [];
	public dots: [number, number][] = [];
	public terminals: [number, number][] = [];
	public texts: DrawText[] = [];

	constructor(private input: CircuitInput) {}

	/** 折れ線 */
	wire(...points: [number, number][]): void {
		this.path += points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join('');
	}

	text(x: number, y: number, text: string, anchor: DrawText['anchor'] = 'middle'): void {
		this.texts.push({ x, y, text, anchor });
	}

	/** 部品の名前と値を 2 行で */
	private label(part: CircuitPart, x: number, y1: number, y2: number, anchor: DrawText['anchor']): void {
		this.text(x, y1, part, anchor);
		this.text(x, y2, engText(this.input.parts[part] ?? 0, unitOf(part)), anchor);
	}

	/** x1 から x2 までの横の線の上（cx）に部品を置く。名前は上、値は下 */
	h(part: CircuitPart, x1: number, x2: number, y: number, cx = (x1 + x2) / 2): void {
		const half = part.startsWith('C') ? 3 : 14;
		this.wire([x1, y], [cx - half, y]);
		this.wire([cx + half, y], [x2, y]);
		if (part.startsWith('R')) this.boxes.push({ x: cx - half, y: y - 5, w: 2 * half, h: 10 });
		else if (part.startsWith('C')) {
			this.wire([cx - half, y - 8], [cx - half, y + 8]);
			this.wire([cx + half, y - 8], [cx + half, y + 8]);
		} else this.path += `M${cx - half},${y}${'a3.5,3.5 0 0 1 7,0'.repeat(4)}`;
		this.label(part, cx, y - 10, y + 17, 'middle');
	}

	/** y1 から y2 までの縦の線の真ん中に部品を置く。名前と値は右（left なら左） */
	v(part: CircuitPart, x: number, y1: number, y2: number, left = false): void {
		const half = part.startsWith('C') ? 3 : 14;
		const cy = (y1 + y2) / 2;
		this.wire([x, y1], [x, cy - half]);
		this.wire([x, cy + half], [x, y2]);
		if (part.startsWith('R')) this.boxes.push({ x: x - 5, y: cy - half, w: 10, h: 2 * half });
		else if (part.startsWith('C')) {
			this.wire([x - 8, cy - half], [x + 8, cy - half]);
			this.wire([x - 8, cy + half], [x + 8, cy + half]);
		} else this.path += `M${x},${cy - half}${'a3.5,3.5 0 0 1 0,7'.repeat(4)}`;
		this.label(part, left ? x - 12 : x + 12, cy - 2, cy + 9, left ? 'end' : 'start');
	}

	ground(x: number, y: number): void {
		this.wire([x - 7, y], [x + 7, y]);
		this.wire([x - 4.5, y + 3], [x + 4.5, y + 3]);
		this.wire([x - 2, y + 6], [x + 2, y + 6]);
	}

	/** 三角形。左の辺の x と、上下の入力の y（top と top + 24）。upper は上の入力の符号 */
	opamp(x: number, top: number, upper: '+' | '−'): void {
		this.path += `M${x},${top - 10}L${x},${top + 34}L${x + 42},${top + 12}Z`;
		this.text(x + 7, top + 3, upper);
		this.text(x + 7, top + 27, upper === '+' ? '−' : '+');
	}

	gbw(x: number, y: number): void {
		if (this.input.gbw == null) return;
		this.text(x, y, 'GBW', 'start');
		this.text(x, y + 11, engText(this.input.gbw, 'Hz'), 'start');
	}

	/** 出力の線と端子（y の高さで x から右の端まで） */
	output(x: number, y: number): void {
		this.wire([x, y], [281, y]);
		this.terminals.push([284, y]);
		this.text(296, y - 8, 'Vout', 'end');
	}

	/** 入力の端子（y の高さで左の端から） */
	source(y: number, name = 'Vin'): void {
		this.terminals.push([12, y]);
		this.text(4, y - 8, name, 'start');
	}

	done(h: number): CircuitDrawing {
		return { w: W, h, path: this.path, boxes: this.boxes, dots: this.dots, terminals: this.terminals, texts: this.texts };
	}
}

/** 直列の部品 series と、出力を取る部品 shunt（上から順） */
function divider(pen: Pen, series: CircuitPart[], shunt: CircuitPart[]): CircuitDrawing {
	const top = 28;
	const bottom = shunt.length > 1 ? 116 : 92;
	const x = 205;
	pen.terminals.push([12, top], [12, bottom], [284, top], [284, bottom]);
	const from = 15;
	const step = (x - from) / series.length;
	series.forEach((part, i) => pen.h(part, from + step * i, from + step * (i + 1), top));
	const each = (bottom - top) / shunt.length;
	shunt.forEach((part, i) => pen.v(part, x, top + each * i, top + each * (i + 1)));
	pen.wire([15, bottom], [281, bottom]);
	pen.wire([x, top], [281, top]);
	pen.dots.push([x, top], [x, bottom]);
	pen.text(4, (top + bottom) / 2 + 3, 'Vin', 'start');
	pen.text(296, (top + bottom) / 2 + 3, 'Vout', 'end');
	return pen.done(bottom + 8);
}

/** 反転の形（入力の部品 a と、帰還の部品 f）。差動なら + の側にも同じ組 */
function invertingForm(pen: Pen, a: CircuitPart, f: CircuitPart, difference = false): CircuitDrawing {
	pen.source(54, difference ? 'V1' : 'Vin');
	pen.h(a, 15, 104, 54);
	pen.wire([104, 54], [140, 54]);
	pen.opamp(140, 54, '−');
	pen.wire([104, 54], [104, 20]);
	pen.h(f, 104, 224, 20);
	pen.wire([224, 20], [224, 66]);
	pen.wire([182, 66], [224, 66]);
	pen.output(224, 66);
	pen.dots.push([104, 54], [224, 66]);
	pen.gbw(182, 90);
	if (!difference) {
		pen.wire([140, 78], [126, 78], [126, 92]);
		pen.ground(126, 92);
		return pen.done(106);
	}
	pen.source(104, 'V2');
	pen.h(a, 15, 118, 104, 59);
	pen.wire([140, 78], [118, 78], [118, 104]);
	pen.v(f, 118, 104, 148);
	pen.ground(118, 148);
	pen.dots.push([118, 104]);
	return pen.done(160);
}

/** サレン・キー（利得 1）。a・b が直列、s が接地の側、f が帰還の側 */
function sallenKey(pen: Pen, a: CircuitPart, b: CircuitPart, s: CircuitPart, f: CircuitPart): CircuitDrawing {
	pen.source(76);
	pen.h(a, 15, 84, 76);
	pen.h(b, 84, 156, 76);
	pen.wire([156, 76], [184, 76]);
	pen.v(s, 156, 76, 124);
	pen.ground(156, 124);
	pen.opamp(184, 52, '−');
	pen.wire([84, 76], [84, 20]);
	pen.h(f, 84, 256, 20, 120);
	pen.wire([256, 20], [256, 64]);
	pen.wire([184, 52], [172, 52], [172, 32], [240, 32], [240, 64]);
	pen.wire([226, 64], [256, 64]);
	pen.output(256, 64);
	pen.dots.push([84, 76], [156, 76], [240, 64], [256, 64]);
	pen.gbw(236, 88);
	return pen.done(138);
}

export function drawCircuit(input: CircuitInput): CircuitDrawing {
	const pen = new Pen(input);
	switch (input.kind) {
		case 'rc-low': return divider(pen, ['R'], ['C']);
		case 'rc-high': return divider(pen, ['C'], ['R']);
		case 'rlc-low': return divider(pen, ['R', 'L'], ['C']);
		case 'rlc-high': return divider(pen, ['R', 'C'], ['L']);
		case 'rlc-band': return divider(pen, ['L', 'C'], ['R']);
		case 'rlc-notch': return divider(pen, ['R'], ['L', 'C']);
		case 'sk-low': return sallenKey(pen, 'R1', 'R2', 'C2', 'C1');
		case 'sk-high': return sallenKey(pen, 'C1', 'C2', 'R2', 'R1');
		case 'inverting': return invertingForm(pen, 'R1', 'R2');
		case 'difference': return invertingForm(pen, 'R1', 'R2', true);
		case 'integrator': return invertingForm(pen, 'R', 'C');
		case 'differentiator': return invertingForm(pen, 'C', 'R');
		case 'noninverting': {
			pen.source(40);
			pen.wire([15, 40], [120, 40]);
			pen.opamp(120, 40, '+');
			pen.wire([120, 64], [100, 64], [100, 104]);
			pen.h('R2', 100, 210, 104);
			pen.wire([210, 104], [210, 52]);
			pen.wire([162, 52], [210, 52]);
			pen.output(210, 52);
			pen.v('R1', 100, 104, 150, true);
			pen.ground(100, 150);
			pen.dots.push([100, 104], [210, 52]);
			pen.gbw(150, 18);
			return pen.done(162);
		}
		case 'follower': {
			pen.source(40);
			pen.wire([15, 40], [120, 40]);
			pen.opamp(120, 40, '+');
			pen.wire([120, 64], [104, 64], [104, 90], [200, 90], [200, 52]);
			pen.wire([162, 52], [200, 52]);
			pen.output(200, 52);
			pen.dots.push([200, 52]);
			pen.gbw(150, 18);
			return pen.done(98);
		}
	}
}
