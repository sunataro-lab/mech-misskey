/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent } from 'vue';
import type { AsyncComponentLoader } from 'vue';
import type { RouteDef } from '@/lib/nirax.js';
import { $i, iAmModerator } from '@/i.js';
import MkLoading from '@/pages/_loading_.vue';
import MkError from '@/pages/_error_.vue';

const pageLoaders = new WeakMap<object, AsyncComponentLoader>();

export const page = (loader: AsyncComponentLoader) => {
	const component = defineAsyncComponent({
		loader: loader,
		loadingComponent: MkLoading,
		errorComponent: MkError,
	});
	pageLoaders.set(component, loader);
	return component;
};

/** ページの部品を先に読み始める。失敗したときの扱いは、表示するときに任せる */
export function preloadPage(route: RouteDef) {
	if (!('component' in route)) return;
	pageLoaders.get(route.component)?.().catch(() => { /* empty */ });
}

const PageTimeline = page(() => import('@/pages/timeline.vue'));

function chatPage(...args: Parameters<typeof page>) {
	return $i?.policies.chatAvailability !== 'unavailable' ? page(...args) : page(() => import('@/pages/not-found.vue'));
}

export const ROUTE_DEF = [{
	name: 'index',
	path: '/',
	component: $i ? PageTimeline : page(() => import('@/pages/welcome.vue')),
}, {
	path: '/timeline',
	component: PageTimeline,
}, {
	path: '/@:username/pages/:pageName(*)',
	component: page(() => import('@/pages/page.vue')),
}, {
	path: '/@:acct/following',
	component: page(() => import('@/pages/user/following.vue')),
}, {
	path: '/@:acct/followers',
	component: page(() => import('@/pages/user/followers.vue')),
}, {
	name: 'user',
	path: '/@:acct/:page?',
	component: page(() => import('@/pages/user/index.vue')),
}, {
	name: 'note',
	path: '/notes/:noteId/:initialTab?',
	component: page(() => import('@/pages/note.vue')),
}, {
	name: 'list',
	path: '/list/:listId',
	component: page(() => import('@/pages/list.vue')),
}, {
	path: '/clips/:clipId',
	component: page(() => import('@/pages/clip.vue')),
}, {
	path: '/chat',
	component: chatPage(() => import('@/pages/chat/home.vue')),
	loginRequired: true,
}, {
	path: '/chat/user/:userId',
	component: chatPage(() => import('@/pages/chat/room.vue')),
	loginRequired: true,
}, {
	path: '/chat/room/:roomId',
	component: chatPage(() => import('@/pages/chat/room.vue')),
	loginRequired: true,
}, {
	path: '/chat/messages/:messageId',
	component: chatPage(() => import('@/pages/chat/message.vue')),
	loginRequired: true,
}, {
	path: '/instance-info/:host',
	component: page(() => import('@/pages/instance-info.vue')),
}, {
	name: 'settings',
	path: '/settings',
	component: page(() => import('@/pages/settings/index.vue')),
	loginRequired: true,
	children: [{
		path: '/profile',
		name: 'profile',
		component: page(() => import('@/pages/settings/profile.vue')),
	}, {
		path: '/avatar-decoration',
		name: 'avatarDecoration',
		component: page(() => import('@/pages/settings/avatar-decoration.vue')),
	}, {
		path: '/privacy',
		name: 'privacy',
		component: page(() => import('@/pages/settings/privacy.vue')),
	}, {
		path: '/emoji-palette',
		name: 'emoji-palette',
		component: page(() => import('@/pages/settings/emoji-palette.vue')),
	}, {
		path: '/drive',
		name: 'drive',
		component: page(() => import('@/pages/settings/drive.vue')),
	}, {
		path: '/drive/cleaner',
		name: 'drive',
		component: page(() => import('@/pages/settings/drive-cleaner.vue')),
	}, {
		path: '/notifications',
		name: 'notifications',
		component: page(() => import('@/pages/settings/notifications.vue')),
	}, {
		path: '/email',
		name: 'email',
		component: page(() => import('@/pages/settings/email.vue')),
	}, {
		path: '/security',
		name: 'security',
		component: page(() => import('@/pages/settings/security.vue')),
	}, {
		path: '/preferences',
		name: 'preferences',
		component: page(() => import('@/pages/settings/preferences.vue')),
	}, {
		path: '/theme/install',
		name: 'theme',
		component: page(() => import('@/pages/settings/theme.install.vue')),
	}, {
		path: '/theme/manage',
		name: 'theme',
		component: page(() => import('@/pages/settings/theme.manage.vue')),
	}, {
		path: '/theme',
		name: 'theme',
		component: page(() => import('@/pages/settings/theme.vue')),
	}, {
		path: '/navbar',
		name: 'navbar',
		component: page(() => import('@/pages/settings/navbar.vue')),
	}, {
		path: '/statusbar',
		name: 'statusbar',
		component: page(() => import('@/pages/settings/statusbar.vue')),
	}, {
		path: '/sounds',
		name: 'sounds',
		component: page(() => import('@/pages/settings/sounds.vue')),
	}, {
		path: '/plugin/install',
		name: 'plugin',
		component: page(() => import('@/pages/settings/plugin.install.vue')),
	}, {
		path: '/plugin',
		name: 'plugin',
		component: page(() => import('@/pages/settings/plugin.vue')),
	}, {
		path: '/account-data',
		name: 'account-data',
		component: page(() => import('@/pages/settings/account-data.vue')),
	}, {
		path: '/mute-block',
		name: 'mute-block',
		component: page(() => import('@/pages/settings/mute-block.vue')),
	}, {
		path: '/connect',
		name: 'connect',
		component: page(() => import('@/pages/settings/connect.vue')),
	}, {
		path: '/apps',
		name: 'connect',
		component: page(() => import('@/pages/settings/apps.vue')),
	}, {
		path: '/webhook/edit/:webhookId',
		name: 'connect',
		component: page(() => import('@/pages/settings/webhook.edit.vue')),
	}, {
		path: '/webhook/new',
		name: 'connect',
		component: page(() => import('@/pages/settings/webhook.new.vue')),
	}, {
		path: '/deck',
		name: 'deck',
		component: page(() => import('@/pages/settings/deck.vue')),
	}, {
		path: '/custom-css',
		name: 'preferences',
		component: page(() => import('@/pages/settings/custom-css.vue')),
	}, {
		path: '/profiles',
		name: 'profiles',
		component: page(() => import('@/pages/settings/profiles.vue')),
	}, {
		path: '/accounts',
		name: 'profile',
		component: page(() => import('@/pages/settings/accounts.vue')),
	}, {
		path: '/other',
		name: 'other',
		component: page(() => import('@/pages/settings/other.vue')),
	}, {
		path: '/',
		component: page(() => import('@/pages/_empty_.vue')),
	}],
}, {
	path: '/reset-password/:token?',
	component: page(() => import('@/pages/reset-password.vue')),
}, {
	path: '/signup-complete/:code',
	component: page(() => import('@/pages/signup-complete.vue')),
}, {
	path: '/verify-email/:code',
	component: page(() => import('@/pages/verify-email.vue')),
}, {
	path: '/announcements',
	component: page(() => import('@/pages/announcements.vue')),
}, {
	path: '/announcements/:announcementId',
	component: page(() => import('@/pages/announcement.vue')),
}, {
	path: '/about',
	component: page(() => import('@/pages/about.vue')),
	hash: 'initialTab',
}, {
	path: '/contact',
	component: page(() => import('@/pages/contact.vue')),
}, {
	path: '/about-misskey',
	component: page(() => import('@/pages/about-misskey.vue')),
}, {
	path: '/invite',
	name: 'invite',
	component: page(() => import('@/pages/invite.vue')),
}, {
	path: '/ads',
	component: page(() => import('@/pages/ads.vue')),
}, {
	path: '/theme-editor',
	component: page(() => import('@/pages/theme-editor.vue')),
	loginRequired: true,
}, {
	path: '/roles/:roleId',
	component: page(() => import('@/pages/role.vue')),
}, {
	path: '/user-tags/:tag',
	component: page(() => import('@/pages/user-tag.vue')),
}, {
	path: '/explore',
	component: page(() => import('@/pages/explore.vue')),
	hash: 'initialTab',
}, {
	path: '/search',
	component: page(() => import('@/pages/search.vue')),
	query: {
		q: 'query',
		userId: 'userId',
		username: 'username',
		host: 'host',
		channel: 'channel',
		type: 'type',
		origin: 'origin',
	},
}, {
	// Legacy Compatibility
	path: '/authorize-follow',
	redirect: '/lookup',
	loginRequired: true,
}, {
	// Mastodon Compatibility
	path: '/authorize_interaction',
	redirect: '/lookup',
	loginRequired: true,
}, {
	path: '/lookup',
	component: page(() => import('@/pages/lookup.vue')),
	loginRequired: true,
}, {
	path: '/share',
	component: page(() => import('@/pages/share.vue')),
	loginRequired: true,
}, {
	path: '/api-console',
	component: page(() => import('@/pages/api-console.vue')),
	loginRequired: true,
}, {
	path: '/scratchpad',
	component: page(() => import('@/pages/scratchpad.vue')),
}, {
	path: '/preview',
	component: page(() => import('@/pages/preview.vue')),
}, {
	path: '/auth/:token',
	component: page(() => import('@/pages/auth.vue')),
}, {
	path: '/miauth/:session',
	component: page(() => import('@/pages/miauth.vue')),
	query: {
		callback: 'callback',
		name: 'name',
		icon: 'icon',
		permission: 'permission',
	},
}, {
	path: '/oauth/authorize',
	component: page(() => import('@/pages/oauth.vue')),
}, {
	path: '/tags/:tag',
	component: page(() => import('@/pages/tag.vue')),
}, {
	path: '/pages/new',
	component: page(() => import('@/pages/page-editor/page-editor.vue')),
	loginRequired: true,
}, {
	path: '/pages/edit/:initPageId',
	component: page(() => import('@/pages/page-editor/page-editor.vue')),
	loginRequired: true,
}, {
	path: '/pages',
	component: page(() => import('@/pages/pages.vue')),
}, {
	path: '/play/:id/edit',
	component: page(() => import('@/pages/flash/flash-edit.vue')),
	loginRequired: true,
}, {
	path: '/play/new',
	component: page(() => import('@/pages/flash/flash-edit.vue')),
	loginRequired: true,
}, {
	path: '/play/:id',
	component: page(() => import('@/pages/flash/flash.vue')),
}, {
	path: '/play',
	component: page(() => import('@/pages/flash/flash-index.vue')),
}, {
	path: '/gallery/:postId/edit',
	component: page(() => import('@/pages/gallery/edit.vue')),
	loginRequired: true,
}, {
	path: '/gallery/new',
	component: page(() => import('@/pages/gallery/edit.vue')),
	loginRequired: true,
}, {
	path: '/gallery/:postId',
	component: page(() => import('@/pages/gallery/post.vue')),
}, {
	path: '/gallery',
	component: page(() => import('@/pages/gallery/index.vue')),
}, {
	path: '/channels/:channelId/edit',
	component: page(() => import('@/pages/channel-editor.vue')),
	loginRequired: true,
}, {
	path: '/channels/new',
	component: page(() => import('@/pages/channel-editor.vue')),
	loginRequired: true,
}, {
	path: '/channels/:channelId',
	component: page(() => import('@/pages/channel.vue')),
}, {
	path: '/channels',
	component: page(() => import('@/pages/channels.vue')),
}, {
	path: '/custom-emojis-manager',
	component: page(() => import('@/pages/custom-emojis-manager.vue')),
}, {
	path: '/avatar-decorations',
	name: 'avatarDecorations',
	component: page(() => import('@/pages/avatar-decorations.vue')),
}, {
	path: '/registry/keys/:domain/:path(*)?',
	component: page(() => import('@/pages/registry.keys.vue')),
}, {
	path: '/registry/value/:domain/:path(*)?',
	component: page(() => import('@/pages/registry.value.vue')),
}, {
	path: '/registry',
	component: page(() => import('@/pages/registry.vue')),
}, {
	path: '/install-extentions',
	redirect: '/install-extensions',
	loginRequired: true,
}, {
	path: '/install-extensions',
	component: page(() => import('@/pages/install-extensions.vue')),
	loginRequired: true,
}, {
	path: '/admin/user/:userId',
	component: iAmModerator ? page(() => import('@/pages/admin-user.vue')) : page(() => import('@/pages/not-found.vue')),
}, {
	path: '/admin/file/:fileId',
	component: iAmModerator ? page(() => import('@/pages/admin-file.vue')) : page(() => import('@/pages/not-found.vue')),
}, {
	path: '/admin',
	component: iAmModerator ? page(() => import('@/pages/admin/index.vue')) : page(() => import('@/pages/not-found.vue')),
	children: [{
		path: '/overview',
		name: 'overview',
		component: page(() => import('@/pages/admin/overview.vue')),
	}, {
		path: '/users',
		name: 'users',
		component: page(() => import('@/pages/admin/users.vue')),
	}, {
		path: '/emojis',
		name: 'emojis',
		component: page(() => import('@/pages/custom-emojis-manager.vue')),
	}, {
		path: '/emojis2',
		name: 'emojis2',
		component: page(() => import('@/pages/admin/custom-emojis-manager2.vue')),
	}, {
		path: '/avatar-decorations',
		name: 'avatarDecorations',
		component: page(() => import('@/pages/avatar-decorations.vue')),
	}, {
		path: '/federation-job-queue',
		name: 'federationJobQueue',
		component: page(() => import('@/pages/admin/federation-job-queue.vue')),
	}, {
		path: '/job-queue',
		name: 'jobQueue',
		component: page(() => import('@/pages/admin/job-queue.vue')),
	}, {
		path: '/files',
		name: 'files',
		component: page(() => import('@/pages/admin/files.vue')),
	}, {
		path: '/federation',
		name: 'federation',
		component: page(() => import('@/pages/admin/federation.vue')),
	}, {
		path: '/announcements',
		name: 'announcements',
		component: page(() => import('@/pages/admin/announcements.vue')),
	}, {
		path: '/ads',
		name: 'ads',
		component: page(() => import('@/pages/admin/ads.vue')),
	}, {
		path: '/roles/:id/edit',
		name: 'roles',
		component: page(() => import('@/pages/admin/roles.edit.vue')),
	}, {
		path: '/roles/new',
		name: 'roles',
		component: page(() => import('@/pages/admin/roles.edit.vue')),
	}, {
		path: '/roles/:id',
		name: 'roles',
		component: page(() => import('@/pages/admin/roles.role.vue')),
	}, {
		path: '/roles',
		name: 'roles',
		component: page(() => import('@/pages/admin/roles.vue')),
	}, {
		path: '/database',
		name: 'database',
		component: page(() => import('@/pages/admin/database.vue')),
	}, {
		path: '/abuses',
		name: 'abuses',
		component: page(() => import('@/pages/admin/abuses.vue')),
	}, {
		path: '/modlog',
		name: 'modlog',
		component: page(() => import('@/pages/admin/modlog.vue')),
	}, {
		path: '/settings',
		name: 'settings',
		component: page(() => import('@/pages/admin/settings.vue')),
	}, {
		path: '/branding',
		name: 'branding',
		component: page(() => import('@/pages/admin/branding.vue')),
	}, {
		path: '/moderation',
		name: 'moderation',
		component: page(() => import('@/pages/admin/moderation.vue')),
	}, {
		path: '/email-settings',
		name: 'email-settings',
		component: page(() => import('@/pages/admin/email-settings.vue')),
	}, {
		path: '/object-storage',
		name: 'object-storage',
		component: page(() => import('@/pages/admin/object-storage.vue')),
	}, {
		path: '/security',
		name: 'security',
		component: page(() => import('@/pages/admin/security.vue')),
	}, {
		path: '/relays',
		name: 'relays',
		component: page(() => import('@/pages/admin/relays.vue')),
	}, {
		path: '/external-services',
		name: 'external-services',
		component: page(() => import('@/pages/admin/external-services.vue')),
	}, {
		path: '/performance',
		name: 'performance',
		component: page(() => import('@/pages/admin/performance.vue')),
	}, {
		path: '/invites',
		name: 'invites',
		component: page(() => import('@/pages/admin/invites.vue')),
	}, {
		path: '/abuse-report-notification-recipient',
		name: 'abuse-report-notification-recipient',
		component: page(() => import('@/pages/admin/abuse-report/notification-recipient.vue')),
	}, {
		path: '/system-webhook',
		name: 'system-webhook',
		component: page(() => import('@/pages/admin/system-webhook.vue')),
	}, {
		path: '/',
		component: page(() => import('@/pages/_empty_.vue')),
	}],
}, {
	path: '/my/notifications',
	component: page(() => import('@/pages/notifications.vue')),
	loginRequired: true,
}, {
	path: '/my/favorites',
	component: page(() => import('@/pages/favorites.vue')),
	loginRequired: true,
}, {
	path: '/my/achievements',
	component: page(() => import('@/pages/achievements.vue')),
	loginRequired: true,
}, {
	path: '/my/drive/folder/:folder',
	component: page(() => import('@/pages/drive.vue')),
	loginRequired: true,
}, {
	path: '/my/drive',
	component: page(() => import('@/pages/drive.vue')),
	loginRequired: true,
}, {
	path: '/my/drive/file/:fileId',
	component: page(() => import('@/pages/drive.file.vue')),
	loginRequired: true,
}, {
	path: '/my/follow-requests',
	component: page(() => import('@/pages/follow-requests.vue')),
	loginRequired: true,
}, {
	path: '/my/lists/:listId',
	component: page(() => import('@/pages/my-lists/list.vue')),
	loginRequired: true,
}, {
	path: '/my/lists',
	component: page(() => import('@/pages/my-lists/index.vue')),
	loginRequired: true,
}, {
	path: '/my/clips',
	component: page(() => import('@/pages/my-clips/index.vue')),
	loginRequired: true,
}, {
	path: '/my/antennas/create',
	component: page(() => import('@/pages/my-antennas/create.vue')),
	loginRequired: true,
}, {
	path: '/my/antennas/:antennaId',
	component: page(() => import('@/pages/my-antennas/edit.vue')),
	loginRequired: true,
}, {
	path: '/my/antennas',
	component: page(() => import('@/pages/my-antennas/index.vue')),
	loginRequired: true,
}, {
	path: '/timeline/list/:listId',
	component: page(() => import('@/pages/user-list-timeline.vue')),
	loginRequired: true,
}, {
	path: '/timeline/antenna/:antennaId',
	component: page(() => import('@/pages/antenna-timeline.vue')),
	loginRequired: true,
}, {
	path: '/clicker',
	component: page(() => import('@/pages/clicker.vue')),
	loginRequired: true,
}, {
	path: '/games',
	component: page(() => import('@/pages/games.vue')),
	loginRequired: false,
}, {
	path: '/bubble-game',
	component: page(() => import('@/pages/drop-and-fusion.vue')),
	loginRequired: true,
}, {
	// Mech-Misskey: グライダーの滑空のゲーム（?wing=… は共有された自分の翼の設計。計算は画面だけ。記録の共有はノートで、ログインしているときだけ）
	path: '/mech-glider',
	component: page(() => import('@/pages/mech-glider.vue')),
	query: {
		wing: 'wing',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: モデルロケットのゲーム（?r=… は共有された設計。計算は画面だけ。記録の共有はノートで、ログインしているときだけ）
	path: '/mech-rocket',
	component: page(() => import('@/pages/mech-rocket.vue')),
	query: {
		r: 'r',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: もくもく部屋（作業中の人の一覧とタイマー。Redis だけに置く）
	path: '/mech-mokumoku',
	component: page(() => import('@/pages/mech-mokumoku.vue')),
	loginRequired: true,
}, {
	// Mech-Misskey: 工房（機械の遊び場と、製図・計算の MFM の入口）
	path: '/mech-lab',
	component: page(() => import('@/pages/mech-lab.vue')),
	loginRequired: false,
}, {
	// Mech-Misskey: 年末のふりかえり（?year=…。集計は押してから画面の中で。共有はノートで）
	path: '/mech-recap',
	component: page(() => import('@/pages/mech-recap.vue')),
	query: {
		year: 'year',
	},
	loginRequired: true,
}, {
	// Mech-Misskey: 歯車の砂場と歯車のパズル（?puzzle=…。計算は画面だけ。共有はノートで、ログインしているときだけ）
	path: '/mech-sandbox',
	component: page(() => import('@/pages/mech-sandbox.vue')),
	query: {
		puzzle: 'puzzle',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 力学の砂場（?open=handoff は添付の帯から。計算は画面だけ。共有はノートで、ログインしているときだけ）
	path: '/mech-dynamics',
	component: page(() => import('@/pages/mech-dynamics.vue')),
	query: {
		open: 'open',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 軌道に乗せるゲームと、ホーマン遷移のパズル（?puzzle=…。計算は画面だけ。共有はノートで、ログインしているときだけ）
	path: '/mech-orbit',
	component: page(() => import('@/pages/mech-orbit.vue')),
	query: {
		puzzle: 'puzzle',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 着陸のゲームと、着陸のパズル（?puzzle=…。?seed=…&body=… は共有された地形。計算は画面だけ。共有はノートで、ログインしているときだけ）
	path: '/mech-lander',
	component: page(() => import('@/pages/mech-lander.vue')),
	query: {
		puzzle: 'puzzle',
		seed: 'seed',
		body: 'body',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: ギア比で加速を競うゲームと、ギア比のパズル（?puzzle=…。?car=…&course=…&fd=…&ig=…&n=… は共有された設定。計算は画面だけ。共有はノートで、ログインしているときだけ）
	path: '/mech-drag',
	component: page(() => import('@/pages/mech-drag.vue')),
	query: {
		puzzle: 'puzzle',
		car: 'car',
		course: 'course',
		fd: 'fd',
		ig: 'ig',
		n: 'n',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 積層の設計パズル（?puzzle=…。計算は画面だけ。共有はノートで、ログインしているときだけ）
	path: '/mech-laminate',
	component: page(() => import('@/pages/mech-laminate.vue')),
	query: {
		puzzle: 'puzzle',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 橋を架けるゲーム（?puzzle=…。計算は画面だけ。作りかけは端末に残す。共有はノートで、ログインしているときだけ）
	path: '/mech-bridge',
	component: page(() => import('@/pages/mech-bridge.vue')),
	query: {
		puzzle: 'puzzle',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: ゲームをまとめたページ（グライダー・軌道・着陸・ギア比のゲームと、パズルの入口）
	path: '/mech-games',
	component: page(() => import('@/pages/mech-games.vue')),
	loginRequired: false,
}, {
	// Mech-Misskey: パズルをまとめたページ（歯車・軌道・積層・橋の一覧。2026-12-16）
	path: '/mech-puzzle',
	component: page(() => import('@/pages/mech-puzzle.vue')),
	loginRequired: false,
}, {
	// Mech-Misskey: 2 次元の CAE の編集ページ（?mfm=… は MFM の $[cae] から、?open=handoff は添付の帯から。計算は画面の Web Worker で。共有はノートで、ログインしているときだけ）
	path: '/mech-cae',
	component: page(() => import('@/pages/mech-cae.vue')),
	query: {
		mfm: 'mfm',
		open: 'open',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: STL の 3 次元 CAE（?open=handoff は添付の帯から。アドレスの引数でファイルは指せない。計算は押してから画面の Web Worker で。共有はノートで、ログインしているときだけ）
	path: '/mech-cae3',
	component: page(() => import('@/pages/mech-cae3.vue')),
	query: {
		open: 'open',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 工学ノートブック（?open=handoff は添付の帯から。計算は画面だけ。書きかけは端末に残す。共有はノートで、ログインしているときだけ。2026.12.0-mech.9）
	path: '/mech-notebook',
	component: page(() => import('@/pages/mech-notebook.vue')),
	query: {
		open: 'open',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 粒子法の工房（バードストライク。?open=handoff は添付の帯から。計算は押してから画面の Web Worker で。共有はノートで、ログインしているときだけ）
	path: '/mech-sph',
	component: page(() => import('@/pages/mech-sph.vue')),
	query: {
		open: 'open',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 格子法の工房（2 次元の流れ。?mfm=… は MFM の $[cfd] から。計算は押してから画面の Web Worker で。共有は MFM の文をコピーして。2026.12.0-mech.6）
	path: '/mech-cfd',
	component: page(() => import('@/pages/mech-cfd.vue')),
	query: {
		mfm: 'mfm',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: フォローの整理（一覧は開いている間だけ持つ）
	path: '/mech-following',
	component: page(() => import('@/pages/mech-following.vue')),
	loginRequired: true,
}, {
	// Mech-Misskey: ひとり 1 件のタイムライン（ホームのノートから画面で選ぶ）
	path: '/mech-latest',
	component: page(() => import('@/pages/mech-latest.vue')),
	loginRequired: true,
}, {
	// Mech-Misskey: クイズの答え（中身はアドレスの # のうしろだけ。サーバーには送らない）
	path: '/mech-quiz',
	component: page(() => import('@/pages/mech-quiz.vue')),
	hash: 'data',
	loginRequired: false,
}, {
	// Mech-Misskey: 実況モード（?tag=…。タグの付いたノートを字幕のように流す）
	path: '/mech-live',
	component: page(() => import('@/pages/mech-live.vue')),
	query: {
		tag: 'tag',
	},
	loginRequired: false,
}, {
	// Mech-Misskey: 描いて試すページ（描いた形の強度試験と、描いた絵の風洞。?s=… は共有された風洞の絵。計算は押してから画面の Web Worker で。共有はリンクかノートで）
	path: '/mech-sketch',
	component: page(() => import('@/pages/mech-sketch.vue')),
	query: {
		s: 's',
	},
	loginRequired: false,
}, {
	path: '/reversi',
	component: page(() => import('@/pages/reversi/index.vue')),
	loginRequired: false,
}, {
	path: '/reversi/g/:gameId',
	component: page(() => import('@/pages/reversi/game.vue')),
	loginRequired: false,
}, {
	path: '/qr',
	component: page(() => import('@/pages/qr.vue')),
	loginRequired: true,
}, {
	path: '/debug',
	component: page(() => import('@/pages/debug.vue')),
	loginRequired: false,
}, {
	// テスト用リダイレクト設定。ログイン中ユーザのプロフィールにリダイレクトする
	path: '/redirect-test',
	redirect: $i ? `@${$i.username}` : '/',
	loginRequired: true,
}, {
	path: '/:(*)',
	component: page(() => import('@/pages/not-found.vue')),
}] as const satisfies RouteDef[];
