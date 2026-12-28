/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MechMokumokuService } from '@/core/MechMokumokuService.js';
import { mokumokuPhases, mokumokuTags, mokumokuTimers } from '@/misc/mech-mokumoku.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { ApiError } from '@/server/api/error.js';

export const meta = {
	tags: ['mech'],

	requireCredential: true,

	prohibitMoved: true,

	// 外部アプリのトークンから、部屋にいる人を記録し続けられないようにする
	secure: true,

	limit: {
		duration: ms('1min'),
		max: 10,
	},

	errors: {
		roomIsFull: {
			message: 'The room is full.',
			code: 'ROOM_IS_FULL',
			id: '531ee023-aafb-4d9a-95ef-404aecccbd59',
		},
	},

	res: {
		type: 'object',
		optional: false, nullable: false,
		properties: {
			// keep で呼んだときに、もう部屋にいなければ false
			joined: {
				type: 'boolean',
				optional: false, nullable: false,
			},
			// 端末の時計とのずれを直すため
			serverTime: {
				type: 'string',
				optional: false, nullable: false,
				format: 'date-time',
			},
			// 自分が先頭で、あとは新しく入った順
			members: {
				type: 'array',
				optional: false, nullable: false,
				items: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						user: {
							type: 'object',
							optional: false, nullable: false,
							ref: 'UserLite',
						},
						tag: {
							type: 'string',
							optional: false, nullable: false,
							enum: mokumokuTags,
						},
						startedAt: {
							type: 'string',
							optional: false, nullable: false,
							format: 'date-time',
						},
						timer: {
							type: 'string',
							optional: false, nullable: false,
							enum: mokumokuTimers,
						},
						phase: {
							type: 'string',
							optional: false, nullable: true,
							enum: [...mokumokuPhases, null],
						},
						phaseEndsAt: {
							type: 'string',
							optional: false, nullable: true,
							format: 'date-time',
						},
					},
				},
			},
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		tag: { type: 'string', enum: mokumokuTags },
		timer: { type: 'string', enum: mokumokuTimers },
		phase: { type: 'string', enum: mokumokuPhases, default: 'work' },
		// いまの段の残りの秒。省くと、段の頭から始める
		remaining: { type: 'integer', minimum: 0, maximum: 3600, nullable: true },
		// 部屋にい続けるだけの呼び出し。カテゴリとタイマーは変えない
		keep: { type: 'boolean', default: false },
	},
	required: ['tag', 'timer'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mechMokumokuService: MechMokumokuService,
	) {
		super(meta, paramDef, async (ps, me) => {
			let joined = true;
			if (ps.keep) {
				joined = await this.mechMokumokuService.keep(me);
			} else {
				await this.mechMokumokuService.enter(me, {
					tag: ps.tag,
					timer: ps.timer,
					phase: ps.phase,
					remaining: ps.remaining ?? null,
				}).catch(err => {
					if (err instanceof IdentifiableError && err.id === '3a6e90a9-2705-47ff-8887-3817ea375ea2') throw new ApiError(meta.errors.roomIsFull);
					throw err;
				});
			}

			return {
				joined,
				serverTime: new Date().toISOString(),
				members: joined ? await this.mechMokumokuService.getList(me) : [],
			};
		});
	}
}
