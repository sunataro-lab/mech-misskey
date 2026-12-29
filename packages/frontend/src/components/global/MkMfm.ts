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
const MkMfmNaca = defineMfmComponent(() => import('@/components/MkMfmNaca.vue'), 'naca');
const MkMfmSandglass = defineMfmComponent(() => import('@/components/MkMfmSandglass.vue'), 'sandglass');
const MkMfmLinkage = defineMfmComponent(() => import('@/components/MkMfmLinkage.vue'), 'linkage');
const MkMfmBode = defineMfmComponent(() => import('@/components/MkMfmBode.vue'), 'bode');
const MkMfmStep = defineMfmComponent(() => import('@/components/MkMfmStep.vue'), 'step');
const MkMfmPid = defineMfmComponent(() => import('@/components/MkMfmPid.vue'), 'pid');
const MkMfmGear = defineMfmComponent(() => import('@/components/MkMfmGear.vue'), 'gear');
const MkMfmNyquist = defineMfmComponent(() => import('@/components/MkMfmNyquist.vue'), 'nyquist');
const MkMfmPzmap = defineMfmComponent(() => import('@/components/MkMfmPzmap.vue'), 'pzmap');
const MkMfmPendulum = defineMfmComponent(() => import('@/components/MkMfmPendulum.vue'), 'pendulum');
const MkMfmBeam = defineMfmComponent(() => import('@/components/MkMfmBeam.vue'), 'beam');
const MkMfmMohr = defineMfmComponent(() => import('@/components/MkMfmMohr.vue'), 'mohr');
const MkMfmTruss = defineMfmComponent(() => import('@/components/MkMfmTruss.vue'), 'truss');
const MkMfmBuckling = defineMfmComponent(() => import('@/components/MkMfmBuckling.vue'), 'buckling');
const MkMfmUncertainty = defineMfmComponent(() => import('@/components/MkMfmUncertainty.vue'), 'uncertainty');
const MkMfmBridge = defineMfmComponent(() => import('@/components/MkMfmBridge.vue'), 'bridge');
const MkMfmCycle = defineMfmComponent(() => import('@/components/MkMfmCycle.vue'), 'cycle');
const MkMfmHeat = defineMfmComponent(() => import('@/components/MkMfmHeat.vue'), 'heat');
const MkMfmFin = defineMfmComponent(() => import('@/components/MkMfmFin.vue'), 'fin');
const MkMfmHx = defineMfmComponent(() => import('@/components/MkMfmHx.vue'), 'hx');
const MkMfmFlow = defineMfmComponent(() => import('@/components/MkMfmFlow.vue'), 'flow');
const MkMfmPipe = defineMfmComponent(() => import('@/components/MkMfmPipe.vue'), 'pipe');
const MkMfmPump = defineMfmComponent(() => import('@/components/MkMfmPump.vue'), 'pump');
const MkMfmVib = defineMfmComponent(() => import('@/components/MkMfmVib.vue'), 'vib');
const MkMfmVib2 = defineMfmComponent(() => import('@/components/MkMfmVib2.vue'), 'vib2');
const MkMfmDpend = defineMfmComponent(() => import('@/components/MkMfmDpend.vue'), 'dpend');
const MkMfmCritspeed = defineMfmComponent(() => import('@/components/MkMfmCritspeed.vue'), 'critspeed');
const MkMfmBalance = defineMfmComponent(() => import('@/components/MkMfmBalance.vue'), 'balance');
const MkMfmAtm = defineMfmComponent(() => import('@/components/MkMfmAtm.vue'), 'atm');
const MkMfmOrbit = defineMfmComponent(() => import('@/components/MkMfmOrbit.vue'), 'orbit');
const MkMfmRocket = defineMfmComponent(() => import('@/components/MkMfmRocket.vue'), 'rocket');
const MkMfmNozzle = defineMfmComponent(() => import('@/components/MkMfmNozzle.vue'), 'nozzle');
const MkMfmAircraft = defineMfmComponent(() => import('@/components/MkMfmAircraft.vue'), 'aircraft');
const MkMfmWing = defineMfmComponent(() => import('@/components/MkMfmWing.vue'), 'wing');
const MkMfmMixrule = defineMfmComponent(() => import('@/components/MkMfmMixrule.vue'), 'mixrule');
const MkMfmLaminate = defineMfmComponent(() => import('@/components/MkMfmLaminate.vue'), 'laminate');
const MkMfmPlyfail = defineMfmComponent(() => import('@/components/MkMfmPlyfail.vue'), 'plyfail');
const MkMfmEpolar = defineMfmComponent(() => import('@/components/MkMfmEpolar.vue'), 'epolar');
const MkMfmSandwich = defineMfmComponent(() => import('@/components/MkMfmSandwich.vue'), 'sandwich');
const MkMfmSif = defineMfmComponent(() => import('@/components/MkMfmSif.vue'), 'sif');
const MkMfmCrackgrowth = defineMfmComponent(() => import('@/components/MkMfmCrackgrowth.vue'), 'crackgrowth');
const MkMfmGoodman = defineMfmComponent(() => import('@/components/MkMfmGoodman.vue'), 'goodman');
const MkMfmMiner = defineMfmComponent(() => import('@/components/MkMfmMiner.vue'), 'miner');
const MkMfmHertz = defineMfmComponent(() => import('@/components/MkMfmHertz.vue'), 'hertz');
const MkMfmStribeck = defineMfmComponent(() => import('@/components/MkMfmStribeck.vue'), 'stribeck');
const MkMfmJbearing = defineMfmComponent(() => import('@/components/MkMfmJbearing.vue'), 'jbearing');
const MkMfmSpl = defineMfmComponent(() => import('@/components/MkMfmSpl.vue'), 'spl');
const MkMfmTube = defineMfmComponent(() => import('@/components/MkMfmTube.vue'), 'tube');
const MkMfmAweight = defineMfmComponent(() => import('@/components/MkMfmAweight.vue'), 'aweight');
const MkMfmMasslaw = defineMfmComponent(() => import('@/components/MkMfmMasslaw.vue'), 'masslaw');
const MkMfmWeibull = defineMfmComponent(() => import('@/components/MkMfmWeibull.vue'), 'weibull');
const MkMfmRbd = defineMfmComponent(() => import('@/components/MkMfmRbd.vue'), 'rbd');
const MkMfmMtbf = defineMfmComponent(() => import('@/components/MkMfmMtbf.vue'), 'mtbf');
const MkMfmCam = defineMfmComponent(() => import('@/components/MkMfmCam.vue'), 'cam');
const MkMfmArm2 = defineMfmComponent(() => import('@/components/MkMfmArm2.vue'), 'arm2');
const MkMfmPlanet = defineMfmComponent(() => import('@/components/MkMfmPlanet.vue'), 'planet');
const MkMfmRbearing = defineMfmComponent(() => import('@/components/MkMfmRbearing.vue'), 'rbearing');
const MkMfmSpring = defineMfmComponent(() => import('@/components/MkMfmSpring.vue'), 'spring');
const MkMfmShaft = defineMfmComponent(() => import('@/components/MkMfmShaft.vue'), 'shaft');
const MkMfmCsv = defineMfmComponent(() => import('@/components/MkMfmCsv.vue'), 'csv');
const MkMfmCalc = defineMfmComponent(() => import('@/components/MkMfmCalc.vue'), 'calc');
// 行列は KaTeX で組むので、使うときだけ読み込む（mech.12）
const MkMfmMatrix = defineMfmComponent(() => import('@/components/MkMfmMatrix.vue'), 'matrix');
const MkMfmOde = defineMfmComponent(() => import('@/components/MkMfmOde.vue'), 'ode');
const MkMfmFrame3d = defineMfmComponent(() => import('@/components/MkMfmFrame3d.vue'), 'frame3d');
const MkMfmArm6 = defineMfmComponent(() => import('@/components/MkMfmArm6.vue'), 'arm6');
const MkMfmChladni = defineMfmComponent(() => import('@/components/MkMfmChladni.vue'), 'chladni');
const MkMfmGroundtrack = defineMfmComponent(() => import('@/components/MkMfmGroundtrack.vue'), 'groundtrack');
const MkMfmReentry = defineMfmComponent(() => import('@/components/MkMfmReentry.vue'), 'reentry');
const MkMfmAttitude = defineMfmComponent(() => import('@/components/MkMfmAttitude.vue'), 'attitude');
const MkMfmWindtri = defineMfmComponent(() => import('@/components/MkMfmWindtri.vue'), 'windtri');
const MkMfmWbal = defineMfmComponent(() => import('@/components/MkMfmWbal.vue'), 'wbal');
const MkMfmTakeoff = defineMfmComponent(() => import('@/components/MkMfmTakeoff.vue'), 'takeoff');
const MkMfmCfd = defineMfmComponent(() => import('@/components/MkMfmCfd.vue'), 'cfd');
const MkMfmPlace = defineMfmComponent(() => import('@/components/MkMfmPlace.vue'), 'place');
const MkMfmC2d = defineMfmComponent(() => import('@/components/MkMfmC2d.vue'), 'c2d');
const MkMfmDcmotor = defineMfmComponent(() => import('@/components/MkMfmDcmotor.vue'), 'dcmotor');
const MkMfmStepper = defineMfmComponent(() => import('@/components/MkMfmStepper.vue'), 'stepper');
const MkMfmInertia = defineMfmComponent(() => import('@/components/MkMfmInertia.vue'), 'inertia');
const MkMfmGcode = defineMfmComponent(() => import('@/components/MkMfmGcode.vue'), 'gcode');
const MkMfmCutting = defineMfmComponent(() => import('@/components/MkMfmCutting.vue'), 'cutting');
const MkMfmXbar = defineMfmComponent(() => import('@/components/MkMfmXbar.vue'), 'xbar');
const MkMfmCpk = defineMfmComponent(() => import('@/components/MkMfmCpk.vue'), 'cpk');
const MkMfmDoe = defineMfmComponent(() => import('@/components/MkMfmDoe.vue'), 'doe');
const MkMfmEngine = defineMfmComponent(() => import('@/components/MkMfmEngine.vue'), 'engine');
const MkMfmVehicle = defineMfmComponent(() => import('@/components/MkMfmVehicle.vue'), 'vehicle');
const MkMfmQuartercar = defineMfmComponent(() => import('@/components/MkMfmQuartercar.vue'), 'quartercar');
const MkMfmTire = defineMfmComponent(() => import('@/components/MkMfmTire.vue'), 'tire');
const MkMfmWindturbine = defineMfmComponent(() => import('@/components/MkMfmWindturbine.vue'), 'windturbine');
const MkMfmProp = defineMfmComponent(() => import('@/components/MkMfmProp.vue'), 'prop');
const MkMfmSpecspeed = defineMfmComponent(() => import('@/components/MkMfmSpecspeed.vue'), 'specspeed');
const MkMfmCircuit = defineMfmComponent(() => import('@/components/MkMfmCircuit.vue'), 'circuit');
const MkMfmShortfiber = defineMfmComponent(() => import('@/components/MkMfmShortfiber.vue'), 'shortfiber');
const MkMfmWindtunnel = defineMfmComponent(() => import('@/components/MkMfmWindtunnel.vue'), 'windtunnel');
const MkMfmFft = defineMfmComponent(() => import('@/components/MkMfmFft.vue'), 'fft');
const MkMfmCae = defineMfmComponent(() => import('@/components/MkMfmCae.vue'), 'cae');
const MkMfmOrifice = defineMfmComponent(() => import('@/components/MkMfmOrifice.vue'), 'orifice');
const MkMfmPoiseuille = defineMfmComponent(() => import('@/components/MkMfmPoiseuille.vue'), 'poiseuille');
const MkMfmHele = defineMfmComponent(() => import('@/components/MkMfmHele.vue'), 'hele');
const MkMfmFnplot = defineMfmComponent(() => import('@/components/MkMfmFnplot.vue'), 'plot');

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
