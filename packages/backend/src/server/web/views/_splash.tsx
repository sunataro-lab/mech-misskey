/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export function Splash(props: {
	icon?: string | null;
	/**
	 * トップで JS を待たずに出す、サーバー名と説明文（Mech-Misskey で追加）。初めは隠れていて、ログインしていない人にだけ loader/preload.js が出す。
	 * 見た目は loader/style.css。入口のカードの説明文（MkVisitorDashboard.vue）と同じ幅で、少し大きい字にし、改行も残す。文字の面積が小さいと、あとから出るカードのほうが LCP（主な表示）として測られる（画面に入りきらない長い文では、カードが勝つことがある）。
	 * 色付きの歯車は字に重なるので、そのときは出さない
	 */
	about?: { name: string; description: string } | null;
}) {
	return (
		<div id="splash">
			<img id="splashIcon" src={props.icon || '/static-assets/splash.png'} />
			<div id="splashSpinner">
				<svg class="spinner bg" viewBox="0 0 152 152" xmlns="http://www.w3.org/2000/svg">
					<g transform="matrix(1,0,0,1,12,12)">
						<circle cx="64" cy="64" r="64" style="fill:none;stroke:currentColor;stroke-width:24px;"/>
					</g>
				</svg>
				<svg class="spinner fg" viewBox="0 0 152 152" xmlns="http://www.w3.org/2000/svg">
					<g transform="matrix(1,0,0,1,12,12)">
						<path d="M128,64C128,28.654 99.346,0 64,0C99.346,0 128,28.654 128,64Z" style="fill:none;stroke:currentColor;stroke-width:24px;"/>
					</g>
				</svg>
			</div>
			{props.about != null ? (
				<div id="splashAbout">
					<b safe>{props.about.name}</b>
					<p safe>{props.about.description}</p>
				</div>
			) : null}
		</div>
	);
}
