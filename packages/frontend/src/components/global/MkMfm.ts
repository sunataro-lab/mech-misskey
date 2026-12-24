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
import MkMfmNaca from '@/components/MkMfmNaca.vue';
import MkMfmCountdown from '@/components/MkMfmCountdown.vue';
import MkMfmSandglass from '@/components/MkMfmSandglass.vue';
import MkMfmLinkage from '@/components/MkMfmLinkage.vue';
import MkMfmBode from '@/components/MkMfmBode.vue';
import MkMfmStep from '@/components/MkMfmStep.vue';
import MkMfmPid from '@/components/MkMfmPid.vue';
import MkMfmUnit from '@/components/MkMfmUnit.vue';
import MkMfmGear from '@/components/MkMfmGear.vue';
import MkMfmRa from '@/components/MkMfmRa.vue';
import MkMfmGdt from '@/components/MkMfmGdt.vue';
import MkMfmNyquist from '@/components/MkMfmNyquist.vue';
import MkMfmPzmap from '@/components/MkMfmPzmap.vue';
import MkMfmPendulum from '@/components/MkMfmPendulum.vue';
import MkMfmBeam from '@/components/MkMfmBeam.vue';
import MkMfmMohr from '@/components/MkMfmMohr.vue';
import MkMfmTruss from '@/components/MkMfmTruss.vue';
import MkMfmBuckling from '@/components/MkMfmBuckling.vue';
import MkMfmUncertainty from '@/components/MkMfmUncertainty.vue';
import MkMfmBridge from '@/components/MkMfmBridge.vue';
import MkMfmCycle from '@/components/MkMfmCycle.vue';
import MkMfmHeat from '@/components/MkMfmHeat.vue';
import MkMfmFin from '@/components/MkMfmFin.vue';
import MkMfmHx from '@/components/MkMfmHx.vue';
import MkMfmFlow from '@/components/MkMfmFlow.vue';
import MkMfmPipe from '@/components/MkMfmPipe.vue';
import MkMfmPump from '@/components/MkMfmPump.vue';
import MkMfmVib from '@/components/MkMfmVib.vue';
import MkMfmVib2 from '@/components/MkMfmVib2.vue';
import MkMfmDpend from '@/components/MkMfmDpend.vue';
import MkMfmCritspeed from '@/components/MkMfmCritspeed.vue';
import MkMfmBalance from '@/components/MkMfmBalance.vue';
import MkMfmAtm from '@/components/MkMfmAtm.vue';
import MkMfmOrbit from '@/components/MkMfmOrbit.vue';
import MkMfmRocket from '@/components/MkMfmRocket.vue';
import MkMfmNozzle from '@/components/MkMfmNozzle.vue';
import MkMfmAircraft from '@/components/MkMfmAircraft.vue';
import MkMfmWing from '@/components/MkMfmWing.vue';
import MkMfmMixrule from '@/components/MkMfmMixrule.vue';
import MkMfmLaminate from '@/components/MkMfmLaminate.vue';
import MkMfmPlyfail from '@/components/MkMfmPlyfail.vue';
import MkMfmEpolar from '@/components/MkMfmEpolar.vue';
import MkMfmSandwich from '@/components/MkMfmSandwich.vue';
import MkMfmSif from '@/components/MkMfmSif.vue';
import MkMfmCrackgrowth from '@/components/MkMfmCrackgrowth.vue';
import MkMfmGoodman from '@/components/MkMfmGoodman.vue';
import MkMfmMiner from '@/components/MkMfmMiner.vue';
import MkMfmHertz from '@/components/MkMfmHertz.vue';
import MkMfmStribeck from '@/components/MkMfmStribeck.vue';
import MkMfmJbearing from '@/components/MkMfmJbearing.vue';
import MkMfmSpl from '@/components/MkMfmSpl.vue';
import MkMfmTube from '@/components/MkMfmTube.vue';
import MkMfmAweight from '@/components/MkMfmAweight.vue';
import MkMfmMasslaw from '@/components/MkMfmMasslaw.vue';
import MkMfmWeibull from '@/components/MkMfmWeibull.vue';
import MkMfmRbd from '@/components/MkMfmRbd.vue';
import MkMfmMtbf from '@/components/MkMfmMtbf.vue';
import MkMfmCam from '@/components/MkMfmCam.vue';
import MkMfmArm2 from '@/components/MkMfmArm2.vue';
import MkMfmPlanet from '@/components/MkMfmPlanet.vue';
import MkMfmRbearing from '@/components/MkMfmRbearing.vue';
import MkMfmSpring from '@/components/MkMfmSpring.vue';
import MkMfmShaft from '@/components/MkMfmShaft.vue';
import MkMfmCsv from '@/components/MkMfmCsv.vue';
import MkMfmCalc from '@/components/MkMfmCalc.vue';
import MkA from '@/components/global/MkA.vue';
import { prefer } from '@/preferences.js';

type MfmProps = MfmBaseProps & {
	enableEmojiMenu?: boolean;
	enableEmojiMenuReaction?: boolean;
	linkNavigationBehavior?: MkABehavior;
};

// 計算や描画の重い MFM は、使うノートが出たときに読む（ノートの一覧を開くたびに読まない）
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
