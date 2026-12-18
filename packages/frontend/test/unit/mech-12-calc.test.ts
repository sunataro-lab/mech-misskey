/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[calc …]（単位付きの計算）と、unit.ts の直しの試験
// 表示は有効数字 4 桁なので、値は表示の数で比べる

import { describe, expect, test } from 'vitest';
import { CALC_MAX_LENGTH, CALC_MAX_LINES, CalcError, runCalc } from '@/utility/mech-calc.js';
import { convertUnit, convertUnitSource, parseUnit, UnitError } from '@/utility/unit.js';

function last(src: string) {
	const r = runCalc(src);
	const l = r.lines[r.lines.length - 1];
	return { value: Number(l.value.replace(/[^0-9eE.+-]/g, '')), unit: l.unit, raw: l.value, result: r };
}

function calcCode(src: string): string {
	try {
		runCalc(src);
	} catch (err) {
		if (err instanceof CalcError) return err.code;
		throw err;
	}
	return 'ok';
}

function unitCode(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof UnitError) return err.code;
		throw err;
	}
	return 'ok';
}

describe('calc の計算', () => {
	test('代入と単位の組み立て', () => {
		const r = last('mass=2 kg; v=3 m/s; 0.5*mass*v^2');
		expect(r.value).toBeCloseTo(9, 9);
		expect(r.unit).toBe('J');
		expect(r.result.lines.length).toBe(3);
		expect(r.result.lines[0].name).toBe('mass');
	});
	test('力', () => {
		const r = last('9.81 m/s^2 * 3 kg');
		expect(r.value).toBeCloseTo(29.43, 6);
		expect(r.unit).toBe('N');
	});
	test('平方根は次元の指数が割り切れるときだけ', () => {
		expect(last('sqrt(4 m^2)').unit).toBe('m');
		expect(calcCode('sqrt(2 m)')).toBe('dimFunc');
	});
	test('次元の違う足し算は止める', () => {
		expect(calcCode('1 m + 1 s')).toBe('dimAdd');
	});
	test('角度は無次元（rad = 1）、Hz は 1/s', () => {
		const a = last('3000 rpm');
		expect(a.value).toBeCloseTo(314.2, 6);
		expect(a.result.flags.angle).toBe(true);
		const b = last('3000 rpm to=Hz');
		expect(b.value).toBeCloseTo(314.2, 6);
		expect(b.result.hzAngle).toBe(true);
		expect(last('sin(30°)').value).toBeCloseTo(0.5, 9);
		expect(last('asin(0.5) to=deg').value).toBeCloseTo(30, 6);
		expect(last('2pi*50 Hz').value).toBeCloseTo(314.2, 6);
	});
	test('ばねと質量の固有角振動数', () => {
		const r = last('k=200 N/mm; mass=2 kg; sqrt(k/mass) to=1/s');
		expect(r.value).toBeCloseTo(316.2, 6);
	});
	test('温度は差として扱い、注記の印を立てる', () => {
		const r = last('20 °C + 5 K');
		expect(r.value).toBeCloseTo(25, 9);
		expect(r.result.flags.tempOffset).toBe(true);
	});
	test('mAh と Wh', () => {
		expect(last('1500 mAh*3.7 V to=Wh').value).toBeCloseTo(5.55, 9);
	});
	test('min は単位（分）と関数の両方', () => {
		expect(last('5 min to=s').value).toBeCloseTo(300, 9);
		const r = last('min(3 m, 2 m)');
		expect(r.value).toBeCloseTo(2, 9);
		expect(r.unit).toBe('m');
	});
	test('定数 g0 は * を付けて掛ける', () => {
		expect(last('2*g0').value).toBeCloseTo(19.61, 6);
		expect(calcCode('2 g0')).toBe('syntax');
	});
	test('知らない名前と単位', () => {
		expect(calcCode('0.5 rho*v^2')).toBe('unknownUnit');
		expect(calcCode('constructor')).toBe('unknownName');
		expect(calcCode('3 constructor')).toBe('unknownUnit');
		expect(calcCode('kg*g0')).toBe('unknownName');
	});
	test('単位や関数の名前には代入できない', () => {
		expect(calcCode('L=2.5 m')).toBe('reserved');
		expect(calcCode('t = 3 mm')).toBe('reserved');
		expect(calcCode('sin=3')).toBe('reserved');
		expect(calcCode('pi=3')).toBe('reserved');
	});
	test('0 での割り算と大きすぎる値', () => {
		expect(calcCode('1/0')).toBe('range');
		expect(calcCode('10^400')).toBe('range');
	});
	test('自動で選ぶ単位', () => {
		expect(last('2 J/kg·K * 3 kg').unit).toBe('J/K');
		expect(last('F=12 kN; len=2.5 m; F*len to=kN·m').value).toBeCloseTo(30, 9);
	});
	test('長さと行の数の上限', () => {
		expect(calcCode('1+'.repeat(CALC_MAX_LENGTH) + '1')).toBe('tooLong');
		expect(calcCode(Array.from({ length: CALC_MAX_LINES + 1 }, (_, i) => `a${i}=1`).join(';'))).toBe('tooLong');
	});
	test('深い入れ子は止める', () => {
		expect(calcCode('('.repeat(100) + '1' + ')'.repeat(100))).not.toBe('ok');
	});
	test('かっこの入れ子は文言どおり 40 段まで通る', () => {
		expect(last('('.repeat(40) + '1+1' + ')'.repeat(40)).value).toBe(2);
		expect(calcCode('('.repeat(41) + '1' + ')'.repeat(41))).toBe('tooLong');
		// 関数の呼び出しも 1 段に数える
		expect(last('abs('.repeat(40) + '-3' + ')'.repeat(40)).value).toBe(3);
		expect(calcCode('abs('.repeat(41) + '-3' + ')'.repeat(41))).toBe('tooLong');
	});
});

describe('単位のあとの掛け算', () => {
	test('単位の後ろに * と数を続けられる', () => {
		const a = last('3 m*1.5');
		expect(a.value).toBeCloseTo(4.5, 12);
		expect(a.unit).toBe(last('4.5 m').unit);
		const b = last('2 kg*1 m');
		expect(b.value).toBeCloseTo(2, 12);
		expect(b.unit).toBe(last('2 kg*m').unit);
		expect(last('2 m/4').value).toBeCloseTo(0.5, 12);
		// 単位どうしの積と指数はこれまでどおり
		expect(last('2 kg*m/s^2').unit).toBe(last('2 N').unit);
	});
});

describe('unit.ts の直し', () => {
	test('Object のプロパティ名を単位として読まない', () => {
		expect(unitCode(() => parseUnit('constructor'))).not.toBe('ok');
		expect(unitCode(() => parseUnit('toString'))).not.toBe('ok');
	});
	test('mAh', () => {
		expect(convertUnit(1500, parseUnit('mAh'), parseUnit('A·s'))).toBeCloseTo(5400, 9);
	});
	test('角度だけが違う換算は理由を分ける', () => {
		expect(unitCode(() => convertUnit(1, parseUnit('Hz'), parseUnit('1/s')))).toBe('angleMismatch');
		expect(convertUnit(60, parseUnit('rpm'), parseUnit('Hz'))).toBeCloseTo(1, 9);
		expect(unitCode(() => convertUnit(1, parseUnit('m'), parseUnit('s')))).toBe('mismatch');
	});
	test('有限でない結果は range', () => {
		expect(unitCode(() => convertUnitSource('1e308 km to=mm'))).toBe('range');
	});
});
