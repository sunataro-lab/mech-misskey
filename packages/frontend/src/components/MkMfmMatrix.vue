<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MFM の $[matrix 4,1;1,3 op=eig]: 小さい行列の行列式・逆行列・階数・連立方程式・固有値・LU 分解・トレース（Mech-Misskey で追加。mech.12） -->
<template>
<MkMfmMechCard v-model:seen="seen" :source="source" name="matrix" :pendingHeight="pendingHeight" :error="seen ? view.error : null" :title="seen ? view.title : ''">
	<template v-if="view.r != null">
		<span v-for="(f, i) in view.formulas" :key="i" :class="$style.math">
			<MkMath :formula="f" :display="true"/>
		</span>
		<span :class="$style.info">{{ view.info }}</span>
		<span v-for="(n, i) in view.notes" :key="i" :class="[$style.note, n.warn ? $style.warn : null]">
			<i v-if="n.warn" class="ti ti-alert-triangle"></i> {{ n.text }}
		</span>
	</template>
</MkMfmMechCard>
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import MkMfmMechCard from '@/components/MkMfmMechCard.vue';
import MkMath from '@/components/MkMath.vue';
import { evaluateMatrix, MATRIX_MAX_LENGTH, MATRIX_MAX_SIZE, MatrixError, readMatrix, runMatrix, texComplex, texMatrix, texNumber, texVector } from '@/utility/mech-matrix.js';
import type { MatrixResult, MatrixShape } from '@/utility/mech-matrix.js';
import { fmt } from '@/utility/mech-expr.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	/** 関数の中身の原文（行は ; か改行、列は ,。op= と b=） */
	source: string;
}>();

// 形（行と列の数・op=・b=）を読むのは 1 回だけ。成分の式の計算と行列の計算は見えてから
const parsed = ((): { p: MatrixShape | null; err: MatrixError | null } => {
	try {
		return { p: readMatrix(props.source), err: null };
	} catch (err) {
		if (err instanceof MatrixError) return { p: null, err };
		return { p: null, err: new MatrixError('syntax') };
	}
})();

const seen = ref(false);
const pendingHeight = parsed.p != null ? 60 + parsed.p.cells.length * 26 : undefined;

function message(err: MatrixError): string {
	const c = i18n.ts._mech._matrix;
	switch (err.code) {
		case 'tooLong': return i18n.tsx._mech._matrix.tooLong({ max: MATRIX_MAX_LENGTH });
		case 'tooLarge': return i18n.tsx._mech._matrix.tooLarge({ n: MATRIX_MAX_SIZE });
		case 'ragged': return c.ragged;
		case 'cell': return i18n.tsx._mech._matrix.cell({ cell: err.detail });
		case 'unknownOp': return i18n.tsx._mech._matrix.unknownOp({ op: err.detail });
		case 'notSquare': return c.notSquare;
		case 'bSize': return c.bSize;
		case 'noB': return c.noB;
		case 'singular': return c.singular;
		case 'noConverge': return c.noConverge;
		default: return c.invalid;
	}
}

function formulas(r: MatrixResult): string[] {
	const a = `A=${texMatrix(r.a)}`;
	const scale = Math.max(...r.a.map(row => Math.max(...row.map(Math.abs))), 0);
	switch (r.op) {
		case 'det': return [`${a},\\quad\\det A=${texNumber(r.det!)}`];
		case 'tr': return [`${a},\\quad\\operatorname{tr}A=${texNumber(r.trace!)}`];
		case 'rank': return [`${a},\\quad\\operatorname{rank}A=${r.rank}`];
		case 'inv': return [a, `A^{-1}=${texMatrix(r.inv!)}`];
		case 'solve': return [`${a},\\quad\\boldsymbol{b}=${texVector(r.b!)}`, `\\boldsymbol{x}=A^{-1}\\boldsymbol{b}=${texVector(r.x!)}`];
		case 'lu': {
			const lu = r.lu!;
			// perm[i] は PA の i 行目が A の何行目か。P の i 行目は perm[i] 列目が 1
			const pm = lu.perm.map(k => lu.perm.map((_, j) => (j === k ? 1 : 0)));
			return [a, `PA=LU,\\quad P=${texMatrix(pm)}`, `L=${texMatrix(lu.l)},\\quad U=${texMatrix(lu.u)}`];
		}
		case 'eig': {
			const e = r.eig!;
			const values = e.values.map((v, k) => `\\lambda_{${k + 1}}=${texComplex(v, scale)}`).join(',\\;');
			const out = [a, values];
			if (e.vectors != null) {
				// 固有ベクトルを列に並べる
				const n = e.vectors.length;
				const v = Array.from({ length: n }, (_, i) => e.vectors!.map(vec => vec[i]));
				out.push(`V=\\begin{bmatrix}\\boldsymbol{v}_1&\\cdots&\\boldsymbol{v}_{${n}}\\end{bmatrix}=${texMatrix(v)}`);
			}
			return out;
		}
		default: {
			const parts = [`\\operatorname{rank}A=${r.rank}`];
			if (r.det != null) parts.push(`\\det A=${texNumber(r.det)}`);
			if (r.trace != null) parts.push(`\\operatorname{tr}A=${texNumber(r.trace)}`);
			return [a, parts.join(',\\quad ')];
		}
	}
}

const view = computed((): { error: string | null; title: string; r: MatrixResult | null; formulas: string[]; info: string; notes: { text: string; warn: boolean }[] } => {
	const none = { title: '', r: null, formulas: [], info: '', notes: [] };
	if (!seen.value) return { error: null, ...none };
	if (parsed.p == null) return { error: message(parsed.err!), ...none };
	try {
		const r = runMatrix(evaluateMatrix(parsed.p));
		const c = i18n.ts._mech._matrix;
		const notes: { text: string; warn: boolean }[] = [];
		if (r.singular) notes.push({ text: c.singularNote, warn: true });
		if (r.illConditioned) notes.push({ text: c.illConditioned, warn: true });
		if (r.eig != null && !r.eig.symmetric) notes.push({ text: c.nonSymmetric, warn: false });
		const info = i18n.tsx._mech._matrix.info({ rows: r.rows, cols: r.cols, rank: r.rank, cond: Number.isFinite(r.cond) ? fmt(r.cond, 3) : '∞' });
		return { error: null, title: c.ops[r.op], r, formulas: formulas(r), info, notes };
	} catch (err) {
		if (err instanceof MatrixError) return { error: message(err), ...none };
		// 思わぬ失敗でもノートの表示を壊さない（原文を出す）
		return { error: i18n.ts._mech._matrix.invalid, ...none };
	}
});
</script>

<style module lang="scss">
.math {
	display: block;
	overflow-x: auto;
	overflow-y: hidden;
	max-width: 100%;
}

.info {
	font-size: 80%;
	font-family: monospace;
	opacity: 0.8;
}

.note {
	font-size: 75%;
	opacity: 0.7;
}

.warn {
	color: var(--MI_THEME-warn);
	opacity: 1;
}
</style>
