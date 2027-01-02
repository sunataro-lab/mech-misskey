<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 遊び方・計算のしかた・実際に打ち上げるときの決まり（/mech-rocket。Mech-Misskey で追加） -->
<template>
<div class="_panel _gaps_m" :class="$style.panel">
	<div>
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-help-circle"></i> {{ i18n.ts._mech._modelRocket.howToPlay }}</div>
		<ol :class="$style.list">
			<li>{{ i18n.ts._mech._modelRocket.howToPlay1 }}</li>
			<li>{{ i18n.ts._mech._modelRocket.howToPlay2 }}</li>
			<li>{{ i18n.ts._mech._modelRocket.howToPlay3 }}</li>
			<li>{{ i18n.ts._mech._modelRocket.howToPlay4 }}</li>
		</ol>
	</div>
	<div>
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-math-function"></i> {{ i18n.ts._mech._modelRocket.modelTitle }}</div>
		<ul :class="$style.list">
			<li>{{ i18n.ts._mech._modelRocket.modelAccuracy }}</li>
			<li>{{ i18n.ts._mech._modelRocket.modelCp }}</li>
			<li>{{ i18n.ts._mech._modelRocket.modelFlight }}</li>
			<li>{{ i18n.tsx._mech._modelRocket.modelEngine({ peak: ENGINE_ASSUMPTION.peak, flat: ENGINE_ASSUMPTION.plateau, isp: ENGINE_ASSUMPTION.isp }) }}</li>
			<li>{{ i18n.tsx._mech._modelRocket.modelMass({ t: ROCKET_MATERIAL.finThickness * 1000, d: ROCKET_MATERIAL.chuteDiameter * 1000 }) }}</li>
		</ul>
	</div>
	<div>
		<div :class="$style.subtitle" role="heading" aria-level="2"><i class="ti ti-alert-triangle"></i> {{ i18n.ts._mech._modelRocket.realTitle }}</div>
		<ul :class="$style.list">
			<li>{{ i18n.ts._mech._modelRocket.notForReal }}</li>
			<li>{{ i18n.ts._mech._modelRocket.realLaw }} <MkLink :url="LAW_URL">{{ i18n.ts._mech._modelRocket.realLawLink }}</MkLink></li>
			<li>{{ i18n.ts._mech._modelRocket.realLicense }} <MkLink :url="JAR_URL">{{ i18n.ts._mech._modelRocket.realLicenseLink }}</MkLink></li>
		</ul>
	</div>
</div>
</template>

<script lang="ts" setup>
import MkLink from '@/components/MkLink.vue';
import { ENGINE_ASSUMPTION, ROCKET_MATERIAL } from '@/utility/model-rocket.js';
import { i18n } from '@/i18n.js';

/** 平成 7 年通商産業省告示第 578 号。第 1 条の四に「模型ロケットに装てんできる火薬の総量は、二十グラムを超えないこと」とある（2027-01-02 に確認） */
const LAW_URL = 'https://www.meti.go.jp/policy/safety_security/industrial_safety/law/files/09_578.pdf';
/** 従事者の資格の級と、自主消費基準へのリンクがあるページ（2027-01-02 に確認） */
const JAR_URL = 'https://jar.or.jp/license/';
</script>

<style module lang="scss">
.panel {
	padding: 16px;
	border-radius: 16px;
}

.subtitle {
	font-weight: bold;
}

.list {
	margin: 8px 0 0;
	padding-left: 1.5em;
	font-size: 90%;
}
</style>
