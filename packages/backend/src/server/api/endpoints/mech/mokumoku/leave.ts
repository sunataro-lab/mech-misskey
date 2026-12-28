/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import ms from 'ms';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { MechMokumokuService } from '@/core/MechMokumokuService.js';

export const meta = {
	tags: ['mech'],

	requireCredential: true,

	secure: true,

	limit: {
		duration: ms('1min'),
		max: 10,
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {},
	required: [],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		private mechMokumokuService: MechMokumokuService,
	) {
		super(meta, paramDef, async (ps, me) => {
			await this.mechMokumokuService.leave(me);
		});
	}
}
