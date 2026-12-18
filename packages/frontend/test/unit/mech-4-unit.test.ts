/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Mech-Misskey で足した MFM $[unit …]（単位の換算）の試験

import { assert, describe, test } from 'vitest';
import { convertUnit, convertUnitSource, formatUnitValue, parseUnit, prettyUnit, UnitError } from '@/utility/unit.js';

function close(actual: number, expected: number, rel = 1e-9) {
	assert.isTrue(Math.abs(actual - expected) <= Math.abs(expected) * rel + 1e-12, `${actual} ≠ ${expected}`);
}

function conv(v: number, from: string, to: string): number {
	return convertUnit(v, parseUnit(from), parseUnit(to));
}

function code(fn: () => unknown): string {
	try {
		fn();
	} catch (err) {
		if (err instanceof UnitError) return err.code;
		throw err;
	}
	return 'ok';
}

describe('単位の読み取り', () => {
	test('接頭語と組み合わせ', () => {
		close(conv(1, 'km', 'm'), 1000);
		close(conv(1, 'mm', 'µm'), 1000);
		close(conv(1, 'mm', 'μm'), 1000);
		close(conv(1, 'mm', 'um'), 1000);
		close(conv(1, 'MPa', 'N/mm^2'), 1);
		close(conv(1, 'MPa', 'N/mm²'), 1);
		close(conv(1, 'kgf/cm^2', 'kPa'), 98.0665);
		close(conv(1, 'N*m', 'J'), 1);
		close(conv(1, 'N·m', 'Nm'), 1);
		close(conv(1, 'kN.m', 'N·m'), 1000);
		close(conv(1, 'kWh', 'MJ'), 3.6);
		close(conv(1, 'hPa', 'Pa'), 100);
	});

	test('よく使う換算', () => {
		close(conv(100, 'km/h', 'm/s'), 100 / 3.6);
		close(conv(1, 'G', 'm/s^2'), 9.80665);
		close(conv(1, 'in', 'mm'), 25.4);
		close(conv(1, 'lbf', 'N'), 4.4482216152605);
		close(conv(1, 'psi', 'kPa'), 6.894757293168361);
		close(conv(1, 'PS', 'W'), 735.49875);
		close(conv(1, 'kcal', 'kJ'), 4.184);
		close(conv(1, 'kgf·m', 'N·m'), 9.80665);
		close(conv(1, 'g/cm^3', 'kg/m^3'), 1000);
		close(conv(1, 'L/min', 'm^3/h'), 0.06);
	});

	test('回転: rpm・Hz・rad/s', () => {
		close(conv(60, 'rpm', 'Hz'), 1);
		close(conv(1, 'Hz', 'rad/s'), 2 * Math.PI);
		close(conv(1000, 'rpm', 'rad/s'), 1000 * 2 * Math.PI / 60);
		close(conv(180, 'deg', 'rad'), Math.PI);
		close(conv(1, 'rev', '°'), 360);
	});

	test('分母は次の / までの積をまとめる', () => {
		close(conv(1, 'J/kg·K', 'J/(kg·K)'), 1);
		close(conv(1, 'm/s/s', 'm/s^2'), 1);
		close(conv(1, 'W/(m·K)', 'W/m/K'), 1);
	});

	test('温度は単独のときだけ零点をずらす', () => {
		close(conv(20, '°C', 'K'), 293.15);
		close(conv(100, '°C', '°F'), 212);
		close(conv(32, 'degF', 'degC'), 0);
		close(conv(0, 'K', '°C'), -273.15);
		// 組み合わせの中は温度差
		close(conv(1, 'W/(m·°C)', 'W/(m·K)'), 1);
		close(conv(1, 'kcal/(kg·°C)', 'kJ/(kg·K)'), 4.184);
	});

	test('読めないもの', () => {
		assert.equal(code(() => parseUnit('foo')), 'unknownUnit');
		assert.equal(code(() => parseUnit('m^')), 'syntax');
		assert.equal(code(() => parseUnit('m^9')), 'syntax');
		assert.equal(code(() => parseUnit('(m')), 'syntax');
		assert.equal(code(() => parseUnit('m s')), 'syntax');
		assert.equal(code(() => parseUnit('2m')), 'syntax');
		// 接頭語の付かない単位
		assert.equal(code(() => parseUnit('kin')), 'unknownUnit');
		assert.equal(code(() => parseUnit('k°C')), 'unknownUnit');
		assert.equal(code(() => conv(1, 'm', 's')), 'mismatch');
		// 角度の次元だけが違う（1/s と Hz）。理由を分けて知らせる（mech.12）
		assert.equal(code(() => conv(1, '1/s', 'Hz')), 'angleMismatch');
	});
});

describe('$[unit …] の中身', () => {
	test('to= を省くと、同じ次元の単位を並べる', () => {
		const r = convertUnitSource('9.81 m/s^2');
		assert.equal(r.value, '9.81');
		assert.equal(r.unit, 'm/s²');
		assert.deepEqual(r.results.map(x => x.unit), ['G', 'ft/s²']);
		assert.equal(r.results[0].value, '1');
	});

	test('値の大きさがほどよい単位を選ぶ', () => {
		const r = convertUnitSource('1500 mm');
		assert.deepEqual(r.results.map(x => x.unit), ['m', 'in', 'ft']);
		assert.deepEqual(r.results.map(x => x.value), ['1.5', '59.06', '4.921']);
	});

	test('N·m はトルクとして並べる', () => {
		assert.deepEqual(convertUnitSource('10 N·m').results.map(x => x.unit), ['kgf·m', 'lbf·ft', 'lbf·in']);
		assert.deepEqual(convertUnitSource('10 kJ').results.map(x => x.unit), ['J', 'MJ', 'kcal']);
	});

	test('to= で名指し', () => {
		const r = convertUnitSource('100km/h to=m/s,mph');
		assert.equal(r.unit, 'km/h');
		assert.deepEqual(r.results, [{ value: '27.78', unit: 'm/s' }, { value: '62.14', unit: 'mph' }]);
		assert.equal(convertUnitSource('20 °C to=°F,K').results[0].value, '68');
	});

	test('候補の無い次元は SI の組み合わせ', () => {
		const r = convertUnitSource('3 kg·m/s');
		assert.deepEqual(r.results, [{ value: '3', unit: 'kg·m·s⁻¹' }]);
	});

	test('読めないもの', () => {
		assert.equal(code(() => convertUnitSource('')), 'syntax');
		assert.equal(code(() => convertUnitSource('m/s')), 'syntax');
		assert.equal(code(() => convertUnitSource('5')), 'noUnit');
		assert.equal(code(() => convertUnitSource('5 m to=s')), 'mismatch');
		assert.equal(code(() => convertUnitSource('5 m to=a,b,c,d')), 'syntax');
		assert.equal(code(() => convertUnitSource(`5 ${'m·'.repeat(80)}m`)), 'syntax');
	});

	test('表示', () => {
		assert.equal(prettyUnit('kg*m^2/s^-1'), 'kg·m²/s⁻¹');
		assert.equal(prettyUnit('degC'), '°C');
		assert.equal(prettyUnit('um'), 'µm');
		assert.equal(formatUnitValue(1234567), '1.235×10⁶');
		assert.equal(formatUnitValue(0.000012), '1.2×10⁻⁵');
		assert.equal(formatUnitValue(0.5), '0.5');
	});
});
