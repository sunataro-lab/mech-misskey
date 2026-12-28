/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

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
import { defineMfmComponent } from '@/utility/define-mfm-component.js';

type MfmProps = MfmBaseProps & {
	enableEmojiMenu?: boolean;
	enableEmojiMenuReaction?: boolean;
	linkNavigationBehavior?: MkABehavior;
};

// 機械の MFM は、使うノートが出たときに読む（起動のときに全部は読まない）。
// 文の中に並ぶ小さなもの（countdown・unit・ra・gdt）だけは、あとから出ると行がずれるので最初に読む
const MkMfmNaca = defineMfmComponent(() => import('@/components/MkMfmNaca.vue'));
const MkMfmSandglass = defineMfmComponent(() => import('@/components/MkMfmSandglass.vue'));
const MkMfmLinkage = defineMfmComponent(() => import('@/components/MkMfmLinkage.vue'));
const MkMfmBode = defineMfmComponent(() => import('@/components/MkMfmBode.vue'));
const MkMfmStep = defineMfmComponent(() => import('@/components/MkMfmStep.vue'));
const MkMfmPid = defineMfmComponent(() => import('@/components/MkMfmPid.vue'));
const MkMfmGear = defineMfmComponent(() => import('@/components/MkMfmGear.vue'));
const MkMfmNyquist = defineMfmComponent(() => import('@/components/MkMfmNyquist.vue'));
const MkMfmPzmap = defineMfmComponent(() => import('@/components/MkMfmPzmap.vue'));
const MkMfmPendulum = defineMfmComponent(() => import('@/components/MkMfmPendulum.vue'));
const MkMfmBeam = defineMfmComponent(() => import('@/components/MkMfmBeam.vue'));
const MkMfmMohr = defineMfmComponent(() => import('@/components/MkMfmMohr.vue'));
const MkMfmTruss = defineMfmComponent(() => import('@/components/MkMfmTruss.vue'));
const MkMfmBuckling = defineMfmComponent(() => import('@/components/MkMfmBuckling.vue'));
const MkMfmUncertainty = defineMfmComponent(() => import('@/components/MkMfmUncertainty.vue'));
const MkMfmBridge = defineMfmComponent(() => import('@/components/MkMfmBridge.vue'));
const MkMfmCycle = defineMfmComponent(() => import('@/components/MkMfmCycle.vue'));
const MkMfmHeat = defineMfmComponent(() => import('@/components/MkMfmHeat.vue'));
const MkMfmFin = defineMfmComponent(() => import('@/components/MkMfmFin.vue'));
const MkMfmHx = defineMfmComponent(() => import('@/components/MkMfmHx.vue'));
const MkMfmFlow = defineMfmComponent(() => import('@/components/MkMfmFlow.vue'));
const MkMfmPipe = defineMfmComponent(() => import('@/components/MkMfmPipe.vue'));
const MkMfmPump = defineMfmComponent(() => import('@/components/MkMfmPump.vue'));
const MkMfmVib = defineMfmComponent(() => import('@/components/MkMfmVib.vue'));
const MkMfmVib2 = defineMfmComponent(() => import('@/components/MkMfmVib2.vue'));
const MkMfmDpend = defineMfmComponent(() => import('@/components/MkMfmDpend.vue'));
const MkMfmCritspeed = defineMfmComponent(() => import('@/components/MkMfmCritspeed.vue'));
const MkMfmBalance = defineMfmComponent(() => import('@/components/MkMfmBalance.vue'));
const MkMfmAtm = defineMfmComponent(() => import('@/components/MkMfmAtm.vue'));
const MkMfmOrbit = defineMfmComponent(() => import('@/components/MkMfmOrbit.vue'));
const MkMfmRocket = defineMfmComponent(() => import('@/components/MkMfmRocket.vue'));
const MkMfmNozzle = defineMfmComponent(() => import('@/components/MkMfmNozzle.vue'));
const MkMfmAircraft = defineMfmComponent(() => import('@/components/MkMfmAircraft.vue'));
const MkMfmWing = defineMfmComponent(() => import('@/components/MkMfmWing.vue'));
const MkMfmMixrule = defineMfmComponent(() => import('@/components/MkMfmMixrule.vue'));
const MkMfmLaminate = defineMfmComponent(() => import('@/components/MkMfmLaminate.vue'));
const MkMfmPlyfail = defineMfmComponent(() => import('@/components/MkMfmPlyfail.vue'));
const MkMfmEpolar = defineMfmComponent(() => import('@/components/MkMfmEpolar.vue'));
const MkMfmSandwich = defineMfmComponent(() => import('@/components/MkMfmSandwich.vue'));
const MkMfmSif = defineMfmComponent(() => import('@/components/MkMfmSif.vue'));
const MkMfmCrackgrowth = defineMfmComponent(() => import('@/components/MkMfmCrackgrowth.vue'));
const MkMfmGoodman = defineMfmComponent(() => import('@/components/MkMfmGoodman.vue'));
const MkMfmMiner = defineMfmComponent(() => import('@/components/MkMfmMiner.vue'));
const MkMfmHertz = defineMfmComponent(() => import('@/components/MkMfmHertz.vue'));
const MkMfmStribeck = defineMfmComponent(() => import('@/components/MkMfmStribeck.vue'));
const MkMfmJbearing = defineMfmComponent(() => import('@/components/MkMfmJbearing.vue'));
const MkMfmSpl = defineMfmComponent(() => import('@/components/MkMfmSpl.vue'));
const MkMfmTube = defineMfmComponent(() => import('@/components/MkMfmTube.vue'));
const MkMfmAweight = defineMfmComponent(() => import('@/components/MkMfmAweight.vue'));
const MkMfmMasslaw = defineMfmComponent(() => import('@/components/MkMfmMasslaw.vue'));
const MkMfmWeibull = defineMfmComponent(() => import('@/components/MkMfmWeibull.vue'));
const MkMfmRbd = defineMfmComponent(() => import('@/components/MkMfmRbd.vue'));
const MkMfmMtbf = defineMfmComponent(() => import('@/components/MkMfmMtbf.vue'));
const MkMfmCam = defineMfmComponent(() => import('@/components/MkMfmCam.vue'));
const MkMfmArm2 = defineMfmComponent(() => import('@/components/MkMfmArm2.vue'));
const MkMfmPlanet = defineMfmComponent(() => import('@/components/MkMfmPlanet.vue'));
const MkMfmRbearing = defineMfmComponent(() => import('@/components/MkMfmRbearing.vue'));
const MkMfmSpring = defineMfmComponent(() => import('@/components/MkMfmSpring.vue'));
const MkMfmShaft = defineMfmComponent(() => import('@/components/MkMfmShaft.vue'));
const MkMfmCsv = defineMfmComponent(() => import('@/components/MkMfmCsv.vue'));
const MkMfmCalc = defineMfmComponent(() => import('@/components/MkMfmCalc.vue'));
// 行列は KaTeX で組むので、使うときだけ読み込む（mech.12）
const MkMfmMatrix = defineMfmComponent(() => import('@/components/MkMfmMatrix.vue'));
const MkMfmOde = defineMfmComponent(() => import('@/components/MkMfmOde.vue'));
const MkMfmFrame3d = defineMfmComponent(() => import('@/components/MkMfmFrame3d.vue'));
const MkMfmArm6 = defineMfmComponent(() => import('@/components/MkMfmArm6.vue'));
const MkMfmChladni = defineMfmComponent(() => import('@/components/MkMfmChladni.vue'));
const MkMfmGroundtrack = defineMfmComponent(() => import('@/components/MkMfmGroundtrack.vue'));
const MkMfmReentry = defineMfmComponent(() => import('@/components/MkMfmReentry.vue'));
const MkMfmAttitude = defineMfmComponent(() => import('@/components/MkMfmAttitude.vue'));
const MkMfmWindtri = defineMfmComponent(() => import('@/components/MkMfmWindtri.vue'));
const MkMfmWbal = defineMfmComponent(() => import('@/components/MkMfmWbal.vue'));
const MkMfmTakeoff = defineMfmComponent(() => import('@/components/MkMfmTakeoff.vue'));
const MkMfmCfd = defineMfmComponent(() => import('@/components/MkMfmCfd.vue'));
const MkMfmPlace = defineMfmComponent(() => import('@/components/MkMfmPlace.vue'));
const MkMfmC2d = defineMfmComponent(() => import('@/components/MkMfmC2d.vue'));
const MkMfmDcmotor = defineMfmComponent(() => import('@/components/MkMfmDcmotor.vue'));
const MkMfmStepper = defineMfmComponent(() => import('@/components/MkMfmStepper.vue'));
const MkMfmInertia = defineMfmComponent(() => import('@/components/MkMfmInertia.vue'));
const MkMfmGcode = defineMfmComponent(() => import('@/components/MkMfmGcode.vue'));
const MkMfmCutting = defineMfmComponent(() => import('@/components/MkMfmCutting.vue'));
const MkMfmXbar = defineMfmComponent(() => import('@/components/MkMfmXbar.vue'));
const MkMfmCpk = defineMfmComponent(() => import('@/components/MkMfmCpk.vue'));
const MkMfmDoe = defineMfmComponent(() => import('@/components/MkMfmDoe.vue'));
const MkMfmEngine = defineMfmComponent(() => import('@/components/MkMfmEngine.vue'));
const MkMfmVehicle = defineMfmComponent(() => import('@/components/MkMfmVehicle.vue'));
const MkMfmQuartercar = defineMfmComponent(() => import('@/components/MkMfmQuartercar.vue'));
const MkMfmTire = defineMfmComponent(() => import('@/components/MkMfmTire.vue'));
const MkMfmWindturbine = defineMfmComponent(() => import('@/components/MkMfmWindturbine.vue'));
const MkMfmProp = defineMfmComponent(() => import('@/components/MkMfmProp.vue'));
const MkMfmSpecspeed = defineMfmComponent(() => import('@/components/MkMfmSpecspeed.vue'));
const MkMfmCircuit = defineMfmComponent(() => import('@/components/MkMfmCircuit.vue'));
const MkMfmShortfiber = defineMfmComponent(() => import('@/components/MkMfmShortfiber.vue'));
const MkMfmWindtunnel = defineMfmComponent(() => import('@/components/MkMfmWindtunnel.vue'));
const MkMfmFft = defineMfmComponent(() => import('@/components/MkMfmFft.vue'));
const MkMfmCae = defineMfmComponent(() => import('@/components/MkMfmCae.vue'));
const MkMfmOrifice = defineMfmComponent(() => import('@/components/MkMfmOrifice.vue'));
const MkMfmPoiseuille = defineMfmComponent(() => import('@/components/MkMfmPoiseuille.vue'));
const MkMfmHele = defineMfmComponent(() => import('@/components/MkMfmHele.vue'));
const MkMfmFnplot = defineMfmComponent(() => import('@/components/MkMfmFnplot.vue'));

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
		Circuit: MkMfmCircuit,
		Shortfiber: MkMfmShortfiber,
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
