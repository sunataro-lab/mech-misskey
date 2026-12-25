/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// DOI の試験で使う、作り物の返事

export const crossref = {
	status: 'ok',
	message: {
		title: ['Stress in <mml:math><mml:msub><mml:mi>H</mml:mi><mml:mn>2</mml:mn></mml:msub><mml:mi>O</mml:mi><mml:annotation encoding="tex">H_2O</mml:annotation></mml:math>\n plates'],
		author: [{ given: 'John Andrew', family: 'Smith' }, { given: 'Jean-Paul', family: 'Dupont' }],
		'container-title': ['Journal of Tests', 'J. Tests'],
		volume: '12',
		issue: '3',
		page: '45-67',
		issued: { 'date-parts': [[2019, 4, 1]] },
		abstract: 'x',
	},
};

export const csl = {
	title: '繊維の配向',
	author: [{ family: '山田', given: '太郎' }, { name: '日本試験学会' }],
	'container-title': '試験論文集',
	volume: 5,
	'article-number': '19-00012',
	issued: { 'date-parts': [['2020']] },
};

export const cleanTextCases: [unknown, string][] = [
	['A <i>b</i> c', 'A b c'],
	['A &amp; B &lt;i&gt;c&lt;/i&gt; &#215; &#x3b1;', 'A & B c × α'],
	['a < b and c > d', 'a < b and c > d'],
	['line\r\none\u2028two\ttab', 'line one two tab'],
	['<script>alert(1)</script>', 'alert(1)'],
	['&bogus; &#0; &#xD800;', '&bogus; &#0; &#xD800;'],
	[12, '12'],
	[null, ''],
	[{}, ''],
];
