/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent } from 'vue';
import { createMfmRenderer } from '@@/js/mfm-renderer.js';
import type { MfmBaseProps } from '@@/js/mfm-renderer.js';
import type { MkABehavior } from '@/components/global/MkA.vue';
import MkUrl from '@/components/global/MkUrl.vue';
import MkTime from '@/components/global/MkTime.vue';
import MkLink from '@/components/MkLink.vue';
import MkMention from '@/components/MkMention.vue';
import MkEmoji from '@/components/global/MkEmoji.vue';
import MkCustomEmoji from '@/components/global/MkCustomEmoji.vue';
import MkCode from '@/components/MkCode.vue';
import MkCodeInline from '@/components/MkCodeInline.vue';
import MkGoogle from '@/components/MkGoogle.vue';
import MkSparkle from '@/components/MkSparkle.vue';
import MkMath from '@/components/MkMath.vue';
import MkMfmCountdown from '@/components/MkMfmCountdown.vue';
import MkMfmUnit from '@/components/MkMfmUnit.vue';
import MkMfmRa from '@/components/MkMfmRa.vue';
import MkMfmGdt from '@/components/MkMfmGdt.vue';
import MkA from '@/components/global/MkA.vue';
import { prefer } from '@/preferences.js';

type MfmProps = MfmBaseProps & {
	enableEmojiMenu?: boolean;
	enableEmojiMenuReaction?: boolean;
	linkNavigationBehavior?: MkABehavior;
};

// 機械の MFM は、使うノートが出たときに読む（起動のときに全部は読まない）。
// 文の中に並ぶ小さなもの（countdown・unit・ra・gdt）だけは、あとから出ると行がずれるので最初に読む
const MkMfmNaca = defineAsyncComponent(() => import('@/components/MkMfmNaca.vue'));
const MkMfmSandglass = defineAsyncComponent(() => import('@/components/MkMfmSandglass.vue'));
const MkMfmLinkage = defineAsyncComponent(() => import('@/components/MkMfmLinkage.vue'));
const MkMfmBode = defineAsyncComponent(() => import('@/components/MkMfmBode.vue'));
const MkMfmStep = defineAsyncComponent(() => import('@/components/MkMfmStep.vue'));
const MkMfmPid = defineAsyncComponent(() => import('@/components/MkMfmPid.vue'));
const MkMfmGear = defineAsyncComponent(() => import('@/components/MkMfmGear.vue'));
const MkMfmNyquist = defineAsyncComponent(() => import('@/components/MkMfmNyquist.vue'));
const MkMfmPzmap = defineAsyncComponent(() => import('@/components/MkMfmPzmap.vue'));
const MkMfmPendulum = defineAsyncComponent(() => import('@/components/MkMfmPendulum.vue'));
const MkMfmBeam = defineAsyncComponent(() => import('@/components/MkMfmBeam.vue'));
const MkMfmMohr = defineAsyncComponent(() => import('@/components/MkMfmMohr.vue'));
const MkMfmTruss = defineAsyncComponent(() => import('@/components/MkMfmTruss.vue'));
const MkMfmBuckling = defineAsyncComponent(() => import('@/components/MkMfmBuckling.vue'));
const MkMfmUncertainty = defineAsyncComponent(() => import('@/components/MkMfmUncertainty.vue'));
const MkMfmBridge = defineAsyncComponent(() => import('@/components/MkMfmBridge.vue'));
const MkMfmCycle = defineAsyncComponent(() => import('@/components/MkMfmCycle.vue'));
const MkMfmHeat = defineAsyncComponent(() => import('@/components/MkMfmHeat.vue'));
const MkMfmFin = defineAsyncComponent(() => import('@/components/MkMfmFin.vue'));
const MkMfmHx = defineAsyncComponent(() => import('@/components/MkMfmHx.vue'));
const MkMfmFlow = defineAsyncComponent(() => import('@/components/MkMfmFlow.vue'));
const MkMfmPipe = defineAsyncComponent(() => import('@/components/MkMfmPipe.vue'));
const MkMfmPump = defineAsyncComponent(() => import('@/components/MkMfmPump.vue'));
const MkMfmVib = defineAsyncComponent(() => import('@/components/MkMfmVib.vue'));
const MkMfmVib2 = defineAsyncComponent(() => import('@/components/MkMfmVib2.vue'));
const MkMfmDpend = defineAsyncComponent(() => import('@/components/MkMfmDpend.vue'));
const MkMfmCritspeed = defineAsyncComponent(() => import('@/components/MkMfmCritspeed.vue'));
const MkMfmBalance = defineAsyncComponent(() => import('@/components/MkMfmBalance.vue'));
const MkMfmAtm = defineAsyncComponent(() => import('@/components/MkMfmAtm.vue'));
const MkMfmOrbit = defineAsyncComponent(() => import('@/components/MkMfmOrbit.vue'));
const MkMfmRocket = defineAsyncComponent(() => import('@/components/MkMfmRocket.vue'));
const MkMfmNozzle = defineAsyncComponent(() => import('@/components/MkMfmNozzle.vue'));
const MkMfmAircraft = defineAsyncComponent(() => import('@/components/MkMfmAircraft.vue'));
const MkMfmWing = defineAsyncComponent(() => import('@/components/MkMfmWing.vue'));
const MkMfmMixrule = defineAsyncComponent(() => import('@/components/MkMfmMixrule.vue'));
const MkMfmLaminate = defineAsyncComponent(() => import('@/components/MkMfmLaminate.vue'));
const MkMfmPlyfail = defineAsyncComponent(() => import('@/components/MkMfmPlyfail.vue'));
const MkMfmEpolar = defineAsyncComponent(() => import('@/components/MkMfmEpolar.vue'));
const MkMfmSandwich = defineAsyncComponent(() => import('@/components/MkMfmSandwich.vue'));
const MkMfmSif = defineAsyncComponent(() => import('@/components/MkMfmSif.vue'));
const MkMfmCrackgrowth = defineAsyncComponent(() => import('@/components/MkMfmCrackgrowth.vue'));
const MkMfmGoodman = defineAsyncComponent(() => import('@/components/MkMfmGoodman.vue'));
const MkMfmMiner = defineAsyncComponent(() => import('@/components/MkMfmMiner.vue'));
const MkMfmHertz = defineAsyncComponent(() => import('@/components/MkMfmHertz.vue'));
const MkMfmStribeck = defineAsyncComponent(() => import('@/components/MkMfmStribeck.vue'));
const MkMfmJbearing = defineAsyncComponent(() => import('@/components/MkMfmJbearing.vue'));
const MkMfmSpl = defineAsyncComponent(() => import('@/components/MkMfmSpl.vue'));
const MkMfmTube = defineAsyncComponent(() => import('@/components/MkMfmTube.vue'));
const MkMfmAweight = defineAsyncComponent(() => import('@/components/MkMfmAweight.vue'));
const MkMfmMasslaw = defineAsyncComponent(() => import('@/components/MkMfmMasslaw.vue'));
const MkMfmWeibull = defineAsyncComponent(() => import('@/components/MkMfmWeibull.vue'));
const MkMfmRbd = defineAsyncComponent(() => import('@/components/MkMfmRbd.vue'));
const MkMfmMtbf = defineAsyncComponent(() => import('@/components/MkMfmMtbf.vue'));
const MkMfmCam = defineAsyncComponent(() => import('@/components/MkMfmCam.vue'));
const MkMfmArm2 = defineAsyncComponent(() => import('@/components/MkMfmArm2.vue'));
const MkMfmPlanet = defineAsyncComponent(() => import('@/components/MkMfmPlanet.vue'));
const MkMfmRbearing = defineAsyncComponent(() => import('@/components/MkMfmRbearing.vue'));
const MkMfmSpring = defineAsyncComponent(() => import('@/components/MkMfmSpring.vue'));
const MkMfmShaft = defineAsyncComponent(() => import('@/components/MkMfmShaft.vue'));
const MkMfmCsv = defineAsyncComponent(() => import('@/components/MkMfmCsv.vue'));
const MkMfmCalc = defineAsyncComponent(() => import('@/components/MkMfmCalc.vue'));
// 行列は KaTeX で組むので、使うときだけ読み込む（mech.12）
const MkMfmMatrix = defineAsyncComponent(() => import('@/components/MkMfmMatrix.vue'));
const MkMfmOde = defineAsyncComponent(() => import('@/components/MkMfmOde.vue'));
const MkMfmFrame3d = defineAsyncComponent(() => import('@/components/MkMfmFrame3d.vue'));
const MkMfmArm6 = defineAsyncComponent(() => import('@/components/MkMfmArm6.vue'));
const MkMfmChladni = defineAsyncComponent(() => import('@/components/MkMfmChladni.vue'));
const MkMfmGroundtrack = defineAsyncComponent(() => import('@/components/MkMfmGroundtrack.vue'));
const MkMfmReentry = defineAsyncComponent(() => import('@/components/MkMfmReentry.vue'));
const MkMfmAttitude = defineAsyncComponent(() => import('@/components/MkMfmAttitude.vue'));
const MkMfmWindtri = defineAsyncComponent(() => import('@/components/MkMfmWindtri.vue'));
const MkMfmWbal = defineAsyncComponent(() => import('@/components/MkMfmWbal.vue'));
const MkMfmTakeoff = defineAsyncComponent(() => import('@/components/MkMfmTakeoff.vue'));
const MkMfmCfd = defineAsyncComponent(() => import('@/components/MkMfmCfd.vue'));
const MkMfmPlace = defineAsyncComponent(() => import('@/components/MkMfmPlace.vue'));
const MkMfmC2d = defineAsyncComponent(() => import('@/components/MkMfmC2d.vue'));
const MkMfmDcmotor = defineAsyncComponent(() => import('@/components/MkMfmDcmotor.vue'));
const MkMfmStepper = defineAsyncComponent(() => import('@/components/MkMfmStepper.vue'));
const MkMfmInertia = defineAsyncComponent(() => import('@/components/MkMfmInertia.vue'));
const MkMfmGcode = defineAsyncComponent(() => import('@/components/MkMfmGcode.vue'));
const MkMfmCutting = defineAsyncComponent(() => import('@/components/MkMfmCutting.vue'));
const MkMfmXbar = defineAsyncComponent(() => import('@/components/MkMfmXbar.vue'));
const MkMfmCpk = defineAsyncComponent(() => import('@/components/MkMfmCpk.vue'));
const MkMfmDoe = defineAsyncComponent(() => import('@/components/MkMfmDoe.vue'));
const MkMfmEngine = defineAsyncComponent(() => import('@/components/MkMfmEngine.vue'));
const MkMfmVehicle = defineAsyncComponent(() => import('@/components/MkMfmVehicle.vue'));
const MkMfmQuartercar = defineAsyncComponent(() => import('@/components/MkMfmQuartercar.vue'));
const MkMfmTire = defineAsyncComponent(() => import('@/components/MkMfmTire.vue'));
const MkMfmWindturbine = defineAsyncComponent(() => import('@/components/MkMfmWindturbine.vue'));
const MkMfmProp = defineAsyncComponent(() => import('@/components/MkMfmProp.vue'));
const MkMfmSpecspeed = defineAsyncComponent(() => import('@/components/MkMfmSpecspeed.vue'));
const MkMfmWindtunnel = defineAsyncComponent(() => import('@/components/MkMfmWindtunnel.vue'));
const MkMfmFft = defineAsyncComponent(() => import('@/components/MkMfmFft.vue'));
const MkMfmCae = defineAsyncComponent(() => import('@/components/MkMfmCae.vue'));
const MkMfmOrifice = defineAsyncComponent(() => import('@/components/MkMfmOrifice.vue'));
const MkMfmPoiseuille = defineAsyncComponent(() => import('@/components/MkMfmPoiseuille.vue'));
const MkMfmHele = defineAsyncComponent(() => import('@/components/MkMfmHele.vue'));
const MkMfmFnplot = defineAsyncComponent(() => import('@/components/MkMfmFnplot.vue'));

// eslint-disable-next-line import/no-default-export
export default createMfmRenderer<MfmProps>({
	components: () => ({
		Url: MkUrl,
		Link: MkLink,
		Mention: MkMention,
		A: MkA,
		Time: MkTime,
		Emoji: MkEmoji,
		CustomEmoji: MkCustomEmoji,
		Code: MkCode,
		CodeInline: MkCodeInline,
		Search: MkGoogle,
		Sparkle: MkSparkle,
		Math: MkMath,
		Naca: MkMfmNaca,
		Countdown: MkMfmCountdown,
		Sandglass: MkMfmSandglass,
		Linkage: MkMfmLinkage,
		Bode: MkMfmBode,
		Step: MkMfmStep,
		Pid: MkMfmPid,
		Windtunnel: MkMfmWindtunnel,
		Unit: MkMfmUnit,
		Gear: MkMfmGear,
		Ra: MkMfmRa,
		Gdt: MkMfmGdt,
		Nyquist: MkMfmNyquist,
		Pzmap: MkMfmPzmap,
		Pendulum: MkMfmPendulum,
		Beam: MkMfmBeam,
		Mohr: MkMfmMohr,
		Truss: MkMfmTruss,
		Buckling: MkMfmBuckling,
		Fft: MkMfmFft,
		Uncertainty: MkMfmUncertainty,
		Bridge: MkMfmBridge,
		Cae: MkMfmCae,
		Cycle: MkMfmCycle,
		Heat: MkMfmHeat,
		Fin: MkMfmFin,
		Hx: MkMfmHx,
		Flow: MkMfmFlow,
		Pipe: MkMfmPipe,
		Pump: MkMfmPump,
		Vib: MkMfmVib,
		Vib2: MkMfmVib2,
		Dpend: MkMfmDpend,
		Critspeed: MkMfmCritspeed,
		Balance: MkMfmBalance,
		Atm: MkMfmAtm,
		Orbit: MkMfmOrbit,
		Rocket: MkMfmRocket,
		Nozzle: MkMfmNozzle,
		Aircraft: MkMfmAircraft,
		Wing: MkMfmWing,
		Mixrule: MkMfmMixrule,
		Laminate: MkMfmLaminate,
		Plyfail: MkMfmPlyfail,
		Epolar: MkMfmEpolar,
		Sandwich: MkMfmSandwich,
		Sif: MkMfmSif,
		Crackgrowth: MkMfmCrackgrowth,
		Goodman: MkMfmGoodman,
		Miner: MkMfmMiner,
		Orifice: MkMfmOrifice,
		Poiseuille: MkMfmPoiseuille,
		Hele: MkMfmHele,
		Hertz: MkMfmHertz,
		Stribeck: MkMfmStribeck,
		Jbearing: MkMfmJbearing,
		Spl: MkMfmSpl,
		Tube: MkMfmTube,
		Aweight: MkMfmAweight,
		Masslaw: MkMfmMasslaw,
		Weibull: MkMfmWeibull,
		Rbd: MkMfmRbd,
		Mtbf: MkMfmMtbf,
		Cam: MkMfmCam,
		Arm2: MkMfmArm2,
		Planet: MkMfmPlanet,
		Rbearing: MkMfmRbearing,
		Spring: MkMfmSpring,
		Shaft: MkMfmShaft,
		Fnplot: MkMfmFnplot,
		Csv: MkMfmCsv,
		Calc: MkMfmCalc,
		Matrix: MkMfmMatrix,
		Ode: MkMfmOde,
		Frame3d: MkMfmFrame3d,
		Arm6: MkMfmArm6,
		Chladni: MkMfmChladni,
		Groundtrack: MkMfmGroundtrack,
		Reentry: MkMfmReentry,
		Attitude: MkMfmAttitude,
		Windtri: MkMfmWindtri,
		Wbal: MkMfmWbal,
		Takeoff: MkMfmTakeoff,
		Cfd: MkMfmCfd,
		Place: MkMfmPlace,
		C2d: MkMfmC2d,
		Dcmotor: MkMfmDcmotor,
		Stepper: MkMfmStepper,
		Inertia: MkMfmInertia,
		Gcode: MkMfmGcode,
		Cutting: MkMfmCutting,
		Xbar: MkMfmXbar,
		Cpk: MkMfmCpk,
		Doe: MkMfmDoe,
		Engine: MkMfmEngine,
		Vehicle: MkMfmVehicle,
		Quartercar: MkMfmQuartercar,
		Tire: MkMfmTire,
		Windturbine: MkMfmWindturbine,
		Prop: MkMfmProp,
		Specspeed: MkMfmSpecspeed,
	}),
	getOptions: () => ({
		advancedMfm: prefer.s.advancedMfm,
		animatedMfm: prefer.s.animatedMfm,
	}),
	supports: {
		navigationBehavior: true,
		emojiMenu: true,
	},
});
