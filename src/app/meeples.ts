import { C, Constructor, F, S, stime, type XY, type XYWH } from "@thegraid/common-lib";
import { CenterText, NamedContainer, PathShape, RectShape, TextInRect, UtilButton, type Paintable, type RectWithDispOptions } from "@thegraid/easeljs-lib";
import { Container, Graphics, MouseEvent } from "@thegraid/easeljs-module";
import { Meeple, rightClickable, Table, Tile, type DragContext, type DragFuncs, type HasDragger, type Hex, type Hex1, type HexM, type IHex2 } from "@thegraid/hexlib";
import { CardShape } from "./card-shape";
import { TokenHex, type ChaosHex2 as Hex2, type HexMap2 } from "./chaos-hex";
import { type BASE_PROD_TOKEN, type BONUS, type ChaosTile, type FactionOnTile, type HARVEST, type LeaderTile, type TERRAIN } from "./chaos-tile";
import { type FactionId, type FactionName, type Leyrien } from "./factions";
import { BgFound, Foundation } from "./foundation";
import { bonusIcon, phaseIcon, plGemIcon, TextInBox, upGemIcon } from "./functions";
import type { GamePlay } from "./game-play";
import type { GameState } from "./game-state";
import type { MoveInPlay, Player } from "./player";
import type { Special } from "./scenario-parser";
import { CO, priceNames, TP, type PhaseName, type PriceName } from "./table-params";
import { ChaosTweaker } from "./tactics-card";
import { type TWEAKS } from "./text-tweaks";


type BackSide = ChaosUnit['baseShape']['backSide'];
/** an [x, y] pair or tuple */
type XYp = [x: number, y: number];

const chaosUnitType = ['Fighter', 'Leader'] as const;
export type ChaosUnitType = typeof chaosUnitType[number];

const chaosBuildingType = ['Factory', 'Outpost', 'Stronghold'] as const;
export type ChaosBuildingType = typeof chaosBuildingType[number];
export class PaintableCont extends NamedContainer implements Paintable {

  constructor(Aname = '', cx = 0, cy = 0) {
    super(Aname, cx, cy);
  }
  paint(colorn?: string, force?: boolean): Graphics {
    let rv = new Graphics();
    this.children.forEach(child => {
      const pc = child as Paintable;
      if (typeof pc.paint == 'function') {
        rv = pc.paint(colorn, force); // capture the last Paintable Graphics
      }
    })
    return rv;
  }

  calcBounds(): XYWH {
    const { x, y, width: w, height: h } = this.getBounds();
    return {x, y, w, h};
  }

  /** ensure PaintableCont is cached; uses getBounds() ?? calcBounds().
   *
   * copied from PaintableShape
   *
   * @param scale [1] scale to use if cache is created
   */
  setCacheID(scale = 1) {
    if (this.cacheID) return;  // also: if already cached, get/setBounds is useless
    const b = this.getBounds();
    if (b) {
      this.cache(b.x, b.y, b.width, b.height, scale);
    } else {
      const { x, y, w, h } = this.calcBounds();
      this.cache(x, y, w, h, scale);
    }
  }
}

/** constructor sets this.pColor, this.radius.
 *
 * subclass can override static pointAry, static get points, or mscgf(...)
 */
export class PathShapeMeeple extends PathShape {
  /** points returned by static get points(); override here! */
  static pointAry = [[-1,0], [1,0], [1,1], [-1,1]];

  /** return this.pointAry [static] */
  static get points(): XYp[] { return  this.pointAry as XYp[] };

  /** static helper function: */
  static symmetricPoints(...pts: XYp[]) {
    const pts2 = pts.map(([x, y]) => [-x, y]).slice(0, -1).reverse() as XYp[];
    return pts.concat(pts2);
  }

  constructor(ptfs:
    { points?: [number, number][], tilt?: number, fillc?: string, strokec?: string, scaleXY?: number }, g0?: Graphics) {
    const ptfs2 = { points: PathShapeMeeple.pointAry as XYp[], ... ptfs }
    super(ptfs2, (g0 ?? new Graphics()).ss(1, undefined, undefined, undefined, true))
    this.scaleX = this.scaleY = ptfs.scaleXY ?? 1;
    this.points = this.makePoints();
  }

  /** instance method to morph the static point array */
  makePoints(points = (this.constructor as typeof PathShapeMeeple).points) {
    return points;
  }
  override pscgf(fillc = this.colorn, g = this.g0) {
    ((this.colorn = fillc) ? g.f(fillc) : g.ef());
    (this.strokec ? g.s(this.strokec) : g.es());
    // g.ss(1, undefined, undefined, undefined, true);
    g.pg(this.points, true); // close the loop
    return g;
  }
}
class FactoryShape extends PathShapeMeeple {
  /** flatish pentagon */
  static override pointAry = [[-1, 1], [-1, 0], [0, -.25], [1, 0], [1, 1]] as XYp[];
}
class OutpostShape extends PathShapeMeeple {
  static makePointAry() {
    // enforce symmetry:
    const leftPts = [[-1, 1], [-1, -.4], [-.8, -.4], [-.8, 0], [0, -.5]] as XYp[];
    const rightPts = leftPts.map(([x, y]) => [-x, y]).slice(0, -1).reverse() as XYp[];
    return leftPts.concat(rightPts);
  }
  /** larger, w/walls */
  static override pointAry = OutpostShape.makePointAry();
}
class StrongholdShape extends PathShapeMeeple {
  /** larget, w/tower */
  static override pointAry = [[-1, 1], [-1, -1], [-.8, -1], [-.8, -.4], [-.6, -.4], [.15, -1], [1, -.5], [1, 1]] as XYp[];
}




// change moveTo->unitCollision to allow send multiple meeps on hex:
// put a TileSource<Fighter> on each hex? then .get & .put & .available
// if !!meep.hex;  sourceHexUnit is the only one actually *on* the hex.
// the others are stacked on 'available'
// Plan B: Fighters are just a 'count' of units on that FactionOnTile

// most ChaosMeeples have a TileSource<ChaosMeeple>
// homeHex = TileSource.hex
// other have unitary homeHex (LeaderCard)

/** ChaosMeeple [moveable/dragable objects] comprises:
 * - ChaosPresence: ChaosUnit(Leader, Fighter) & ChaosBuilding(Factory, Outpost, Stronghold)
 * - Relic
 * - PriceToken
 *
 * Note: ChaosToken (Trap, Morale, Foundation), PriceToken, 'Relic', is NOT Presence
 */
export class ChaosMeeple extends Meeple {
  declare gamePlay: GamePlay;
  declare player: Player;
  homeXY!: XY;                // sendHome location, if needed

  /** invoke from startDrag() to prevent movement */
  stopDrag(targetHex?: Hex2) {
    const test = true;
    if (test && (Table.table.dragger.dragCont.children[0] != this)) debugger;
    // --> dragger.stopDrag(); which looks at dragCont.children[0]
    Table.table.stopDragging(targetHex)
  }

}

/** A ChaosMeeple denoting Faction presence in a Region: ChaosUnit (Fighter, Leader) & ChaosBuilding */
export class ChaosPresence extends ChaosMeeple {
  /** @returns ChaosTile if presense is on the map. */
  get inRegion(): ChaosTile | undefined {
    return undefined;
  }
}

export class ChaosUnit extends ChaosPresence {
}

// Meeple has unMove & faceUp

// These are more Tile-like: See also: Foundation (TODO: merge)
/** subclass may have a slot on ChaosHex, but does not confer faction 'presence' */
export class ChaosToken extends Tile {
  declare gamePlay: GamePlay;
  declare player: Player;
  homeXY!: XY;                // sendHome location, if needed
}

/** ProdTokens which can be flipped; E2:L/U = Leader deploy/upgrade; E1:B = Build, B_ul = Build ignore gemlock */
export const baseProdTokenIds =    ['%',   'R3', 'G2',    'E4', 'E1_C', 'R1_C', 'E2:L/U', 'E1:B'] as const; // 8 basic
export const upgradeProdTokenIds = ['%E2', 'R4', 'G2_R1', 'E6', 'E3_C', 'R2_C', 'L/U', 'B_ul'] as const; // upgraded
// B_ul = Build w/free gemlock

/** ProdButton is the baseShape of a ProdToken */
class ProdButton extends UtilButton {

  override activate(active?: boolean, vis = true, update = (vis !== this.visible)): this {
    this.scaleX = this.scaleY = (active ? 1.5 : 1.0);
    super.activate(active, vis, false);
    (this.parent as ProdToken)?.updateCache();
    if (update) this.stage?.update();
    return this
  }
}


/** Basic Harvest icon or one of the eight placeable production tokens.
 *
 * baseShape is a UtilButton showing a bonusIcon.
 *
 * @param homeCont provided for moveable ProdToken
*/
export class ProdToken extends ChaosMeeple {

  /** obtain ID for upgrade side of ProdToken */
  static upgradeId(basic: BASE_PROD_TOKEN) {
    const ndx = baseProdTokenIds.indexOf(basic)
    return upgradeProdTokenIds[ndx];
  }

  harvest!: HARVEST;
  homeCont?: Container;
  declare baseShape: ProdButton;

  constructor(harvest: HARVEST, homeCont?: Container) {
    super(`Prod_${harvest}`);
    this.setHarvest(harvest);
    this.homeCont = homeCont;
  }

  setHarvest(harvest: HARVEST) {
    this.baseShape.removeAllEventListeners();
    this.removeAllChildren();
    this.harvest = harvest;
    this.baseShape = this.bonusButton(harvest);
    const bi = bonusIcon(harvest);    // baseShape is not active, not mouseEnabled for drag
    bi.x = this.baseShape.x; bi.y = this.baseShape.y;
    this.addChild(bi, this.baseShape, this.nameText);
  }

  upgrade() {
    this.setHarvest(ProdToken.upgradeId(this.harvest as BASE_PROD_TOKEN))
    // this.stage.update();
  }

  /** bonusIcon on a ProdButton > UtilButton */
  bonusButton(harvest: HARVEST)  {
    const ub = new ProdButton('.', { fontSize: .1 })   // small TextRect, to be obscured by clickable bonusIcon
    ub.activate(false, true);
    ub.addChild(bonusIcon(harvest)!)
    ub.setBounds(undefined, 0, 0, 0);
    ub.y = TP.hexRad * .41;
    return ub;
  }

  override makeDragable(table: HasDragger & DragFuncs): void {
    if (!this.homeCont) return;  // origToken is not Dragable!
    super.makeDragable(table);
  }

  override cantBeMovedBy(player: Player, ctx: DragContext): string | boolean | undefined {
      return this.gamePlay.curPlayer.faction.allowProdTokenPoolCB ? undefined : 'ProdToken not available';
  }

  override isLegalTarget(toHex: Hex2, ctx?: DragContext): boolean {
    if (toHex.Aname.startsWith('ProdTokenPool')) return true;
    if (!toHex.ctile || toHex.ctile.isMtn) return false;
    if (!this.gamePlay.curPlayer.isOnHex(toHex) ) return false;
      // && this.player.gamePlay.curPlayer.panel.baseTile.hex != toHex) return false; // check for curPlayer presence
    return super.isLegalTarget(toHex, ctx);  // checks for hex.meep
  }

  override dragStart(ctx: DragContext): void {
    const fromHex = (this.fromHex as Hex2|undefined);
    const fromTile = fromHex?.ctile;
    if (!this.gamePlay.curPlayer.faction.allowProdTokenPoolCB && !ctx.lastShift) {
      this.stopDrag();         // return to this.fromHex if any
      if (!fromTile) {
        this.sendHome();       // return to ProdTokenPool
      }
    } else {
      if (fromTile) {
        fromTile.addHarvest(fromTile.origToken); // restore underlying original Harvest on tile.
      }
      super.dragStart(ctx);   // proforma
    }
  }

  override dropFunc(targetHex: Hex2, ctx: DragContext): void {
    if (!targetHex || targetHex.Aname.startsWith('ProdTokenPool')) {
      this.sendHome();
    } else {
      targetHex.ctile?.addHarvest(this);
      const cb = this.gamePlay.curPlayer.faction.allowProdTokenPoolCB;
      this.gamePlay.curPlayer.faction.allowProdTokenPoolCB = undefined;  // one-shot drop
      cb && cb();       // this.dragStart() confirmed CB! (but: lastShift!)
    }
  }

  // return moveable to ProdTokenPool on neutralPanel
  override sendHome(): void {
    this.x = this.homeXY.x;
    this.y = this.homeXY.y;
    this.homeCont?.addChild(this);
  }
}


type CombatStats = [ str: number, atk: number, shield: number ];

interface LeaderSpec {
  facId: FactionId;
  name: string;
  stats0: CombatStats; // initial
  stats2: CombatStats; // ugraded
  t1?: string;         // Text on card
  t2?: string;         // Upgrade Text; default: same as T1
  P?: PhaseName,       // default: 'Combat'
  isRhyzu?: number;    // default 0 (not a Rhyzu) 1, 3, 6 --> PriceToken to summon
  plGem?: number;        // default: 0, isRhyzu --> 0
  upGem?: number;        // default: 0
  upPlace?: number;      // upPlace: 1 (except: Injura = 2, Demo = 0, isRhyzu = 0)
}
export interface ILeader extends LeaderSpec {
  stats: CombatStats;    // current/actual
  upgraded: boolean;
  onBoard: boolean;     // false: not recruited/deployed
  special: () => CombatStats; // also effects before-during-after combat, or move or recruit or ...
  // specialByPhase: Map<phase, function>
}

/** maybe someday itemize them */
export type LeaderName = string;

//  ' F ' --> Fist (strength), * --> Attack, # --> Shield/Defense
export class Leader extends ChaosUnit implements LeaderSpec {

  static leaderSpecs: LeaderSpec[] = [
    // Circadian: 0
    { facId: 0, name: 'Sable', stats0: [2, 0, 1], stats2: [4, 2, 1], plGem: 1,
      t1: "OPPONENTS MUST REVEAL THEIR COMBAT WHEEL AND TACTICS CARD FIRST", },
    { facId: 0, name: 'Akira', stats0: [2, 0, 2], stats2: [4, 0, 4], upGem: 1, P: 'Recruit',
      t1: "MAY SPEND 1 ENERGY TO GAIN 1 GEM",
      t2: "GAIN ONE GEM", },
    { facId: 0, name: 'Renzo', stats0: [3, 2, 0], stats2: [5, 3, 0], upGem: 1,
      t1: "PINS 3 OPPOSING UNITS AND REQUIRES 3 OPPOSING UNITS TO BE PINNED",
      t2: "PINS 5 OPPOSING UNITS AND REQUIRES 5 OPPOSING UNITS TO BE PINNED", },
    { facId: 0, name: 'Zoey',  stats0: [2, 2, 0], stats2: [3, 3, 0],
      t1: "MAY STAY WITH FIGHTERS IF RETREATING. THIS MAY BE TO NON-ADJACENT REGIONS", },
    { facId: 0, name: 'Melvan', stats0: [2, 0, 0], stats2: [3, 1, 1],
      t1: "2 $S IF NOT ADJACENT TO THE DROP SHIP",
      t2: "3 $S IF NOT ADJACENT TO THE DROP SHIP", },
    // AI: 1
    { facId: 1, name: 'Adecai', stats0: [3, 0, 0], stats2: [5, 0, 0], plGem: 1,
      t1: "WOUND 1 OPPOSING FIGHTER AFTER EACH VICTORY", }, // (limit 4) },
    { facId: 1, name: 'Injura', stats0: [-2, 3, 0], stats2: [2, 4, 0], plGem: 1, upGem: 1,
      t1: "1 $A AFTER EACH VICTORY", }, // (Shieldable, limit 4)
    { facId: 1, name: 'Xiao',   stats0: [2, 1, 1], stats2: [3, 3, 1], upGem: 1,
      t1: "GAIN 1 RESEARCH IF NO OPPOSING FIGHTERS ARE WOUNDED IN BATTLE",
      t2: "GAIN 2 RESEARCH IF NO OPPOSING FIGHTERS ARE WOUNDED IN BATTLE", },
    { facId: 1, name: 'Phoros', stats0: [-2, 3, 0], stats2: [2, 4, 0], plGem: 1,
      t1: "MAY USE $A $A SECTION OF THE WHEEL OR PAY NO GEM IF ROLLING A DIE", },
    { facId: 1, name: 'Demo', stats0: [2, 1, 0], stats2: [4, 2, 0], upGem: 2,
      t1: "RETURN TO BASE IF DEFEATED", },
    // Zcharo: 2
    { facId: 2, name: 'Oachra', stats0: [2, 2, 0], stats2: [3, 3, 0], plGem: 1,
      t1: "ZCHARO ATTACKS ARE RESOLVED BEFORE RESOLVING STRENGTH", },
    { facId: 2, name: 'Cahzor', stats0: [2, 0, 0], stats2: [4, 0, 0],
      t1: "1 $S IF IN A REGION WITH 1 OR MORE OPPOSING BUILDINGS",
      t2: "1 $S PER OPPOSING BUILDING", },
    { facId: 2, name: 'Zucalah', stats0: [3, 0, 0], stats2: [6, 0, 0], P: 'Harvest',
      t1: "MAY SPEND 1 ENERGY TO GAIN 1 TACTICS CARD",
      t2: "GAIN 1 TACTICS CARD", },
    { facId: 2, name: 'Ejax', stats0: [1, 1, 0], stats2: [2, 1, 2],
      t1: "GAIN F EQUAL TO THE CURRENT ROUND", },    // +str per Round
    { facId: 2, name: 'Urzo', stats0: [3, 0, 0], stats2: [5, 0, 0], plGem: 1,
      t1: "GAIN OPPONENT'S USED TACTICS CARD UNLESS YOU CHOOSE TO RETREAT", }, // gain oppo Card (unless Urzo retreats)
    // Leyrien: 3
    { facId: 3, name: 'Niruveh', stats0: [2, 0, 1], stats2: [3, 0, 3], P: 'Build',
      t1: "DOUBLE ALL LOCATION REWARDS",
      t2: "DOUBLE ALL LOCATION REWARDS. FOUNDATIONS ARE NOT REQUIRED", }, // Build: double found rewards, no found req'd
    { facId: 3, name: 'Eeyla', stats0: [2, 2, 0], stats2: [4, 3, 0], plGem: 1,
      t1: "GAIN ONE FAME AFTER EACH VICTORY", },
    { facId: 3, name: 'Vehlac', stats0: [3, 0, 0], stats2: [6, 0, 0], plGem: 1, P: "Move",
      t1: "MAY MAKE A FREE MOVE WITHOUT OTHER UNITS [END OF PHASE]", },
    { facId: 3, name: 'Ivi', stats0: [2, 0, 0], stats2: [3, 1, 1], P: 'Move',
      t1: "MAY MOVE AND ATTACK WITH AN ALLIED LEADER", },
    { facId: 3, name: 'Rylach', stats0: [1, 0, 1], stats2: [3, 0, 2], plGem: 1, P: 'Move',
      t1: "BOOST MORALE IF ENDING MOVEMENT ON A CLIFFS OR PLAINS REGION", },
    // Jrayek: 4
    { facId: 4, name: 'Jayen', stats0: [4, 0, 1], stats2: [7, 0, 2], plGem: 1,
      t1: "LOSE HALF HIS FIGHTERS [ROUNDED UP] AFTER EACH VICTORY", }, // (before atk v shields)
    { facId: 4, name: 'Ikryla', stats0: [2, 0, 0], stats2: [4, 2, 0], P: "Income",
      t1: "GAIN 1 TACTICS CARD OR 1 GEM IF IN A RELIC REGION",  },
    { facId: 4, name: 'Lynke', stats0: [1, 2, 0], stats2: [3, 4, 0], upGem: 1,
      t1: "1 $D PER 2 $A", }, // 1 str per 2 atk
    { facId: 4, name: 'Vahla', stats0: [2, 0, 0], stats2: [2, 0, 2], upGem: 2,
      t1: "4 $S IF FIGHTING AN OPPOSING RHY-ZU",
      t2: "4 $S IF FIGHTING WITH 1 OR MORE ALLIED OR OPPOSING RHY-ZU", },  // +4 str against, (or with) a Rhyzu
    { facId: 4, name: 'Kajali', stats0: [2, 1, 0], stats2: [4, 2, 0], plGem: 1,
      t1: "OPPONENT CANNOT SELECT ANY BATTLES IN THIS REGION", },
    // Rhyzu: 4
    { facId: 4, name: 'Uryk', stats0: [2, 2, 0], stats2: [3, 3, 0], isRhyzu: 1,    // -E3, +E1
      t1: "CANNOT ENTER LAKES BATTLE VICTOR GAINS CONTROL OF URYK", },
    { facId: 4, name: 'Halke', stats0: [2, 0, 2], stats2: [3, 0, 3], isRhyzu: 3,   // -E2, +E1
      t1: "CANNOT ENTER LAKES BATTLE VICTOR GAINS CONTROL OF HALKE", },
    { facId: 4, name: 'Katarin', stats0: [3, 0, 0], stats2: [5, 0, 0], isRhyzu: 6, // -G1, +G1
      t1: "CANNOT ENTER LAKES BATTLE VICTOR GAINS CONTROL OF KATARIN", },
    // Oxataya: 5
    { facId: 5, name: 'Tovati', stats0: [1, 2, 0], stats2: [3, 3, 0], upGem: 1,
      t1: "2 $S IF FIGHTING WITHOUT ALLIED LEADERS OR RHY-ZU", },
    { facId: 5, name: 'Azaru', stats0: [2, 0, 0], stats2: [3, 0, 0], plGem: 1,
      t1: "GAIN 1 TACTICS CARD BEFORE EACH BATTLE", t2: "GAIN 1 TACTICS CARD AND 1 GEM BEFORE EACH BATTLE"},
    { facId: 5, name: 'Xanya', stats0: [2, 0, 1], stats2: [4, 0, 2], P: 'Recruit',
      t1: "MAY MAKE A FREE MOVE WITHOUT OTHER UNITS [END OF PHASE]",
      t2: "MAY MAKE A FREE MOVE WITH ANY NUMBER OF FIGHTERS [END OF PHASE]", },
    { facId: 5, name: 'Rhan', stats0: [2, 0, 2], stats2: [3, 0, 2], plGem: 1, upGem: 1,
      t1: "2 $S FOR EACH OTHER OXATAYA LEADER",
      t2: "3 $S FOR EACH OTHER OXATAYA LEADER", },
    { facId: 5, name: 'Onari', stats0: [1, 1, 0], stats2: [3, 2, 1], plGem: 1, P: 'Move',
      t1: "MOVING OFF LAKES WITH ANY NUMBER OF UNITS IS A FREE MOVE", },
    { facId: 5, name: 'Latanja', stats0: [2, 0, 0], stats2: [3, 1, 0], upGem: 1,
      t1: "MAY REDEPLOY UP TO 4 FIGHTERS FROM HER REGION IF VICTORIOUS",
      t2: "MAY REDEPLOY UP TO 10 FIGHTERS FROM HER REGION IF VICTORIOUS", }, // may redploy 4, 10 fighters when victorious
    { facId: 6 as FactionId, name: 'Fake', stats0: [0, 0, 0], stats2: [1,1,1], t1: "FAKE-1", t2: "FAKE-2"},
  ];

  static allLeaders: Leader[] = [];
  static allLeadersByName = new Map<LeaderName, Leader>();

  declare fromHex: Hex2;
  /** records location of Leader: src & dst for D&D */
  inFoT?: FactionOnTile;

  facId: FactionId;
  get stats() { return this.upgraded ? this.stats2 : this.stats0 }
  stats0: CombatStats;
  stats2: CombatStats;
  t1: string;        // initial text
  t2: string;        // updgraded text
  tp: PhaseName;     // phase when text is in effect
  upgraded = false;  // set true when upgraded
  onBoard = false;   // in play: on map, on a ctile/fac vs waiting on Leader.homeHex
  plGem = 0;         // gem(s) required to place Leader
  upGem = 0;         // gem(s) required to upgrade Leader
  upPlace = 0;       // gem(s) required to place upgraded Leader
  isRhyzu = 0;       // which instance of Rhyzu, to align with Rhyzu bonus tokens
  isaRhyzu(): this is Rhyzu {
    return this.isRhyzu > 0;   // versus instanceof
  }
  movesThisRound: MoveInPlay[] = [];

  /** two-sided LeaderCard; use leaderCard.otherSide when upgraded */
  leaderCard!: LeaderCard;
  get card() { return this.upgraded ? this.leaderCard.otherSide : this.leaderCard; }

  constructor(Aname: string, player: Player) {
    super(`${Aname}`, player); // Note: Tile/Meeple (Container) caches itself. so it all drags & drops
    Leader.allLeaders.push(this);
    Leader.allLeadersByName.set(Aname, this);

    const lspec = Leader.leaderSpecs.find(spec => spec.name == Aname)!
    const { name, facId, stats0, stats2, t1, t2, P, isRhyzu, plGem, upGem } = lspec;
    this.facId = facId;
    this.stats0 = stats0;
    this.stats2 = stats2;
    this.t1 = t1 ?? 'Leader Text';
    this.t2 = t2 ?? this.t1;
    this.tp = P ?? 'Combat';
    this.isRhyzu = isRhyzu ?? 0;
    this.plGem = plGem ?? 0;
    this.upGem = upGem ?? 0;
    this.upPlace = (name == 'Injura' ? 2 : name == 'Demo' ? 0 : isRhyzu ? 0 : 1);
    this.leaderCard = this.makeCard();
    this.rightClickable()
  }

  override get inRegion(): ChaosTile | undefined {
    return this.inFoT?.tile.chex.isOnMap ? this.inFoT?.tile : undefined;
  }

  // make [current state of] card visible, and scale up:
  override onRightClick(evt: MouseEvent) {
    evt.stopImmediatePropagation();
    this.showLeaderCard();
  }

  showLeaderCard(vis = true, act = !!TP.upgradeLeaderCB && !this.upgraded) {
    if (!this.inFoT) return;  // if Leader is stuck in drag... TODO: can we force a drop here?
    const tile = this.inFoT!.tile;
    const card = this.card, parCont = tile.hex!.map.mapCont.overCont;
    const otherSide = card.otherSide;
    card.scale = 1.6;        //
    this.baseShape.parent.localToLocal(this.baseShape.x, this.baseShape.y, parCont, card);
    otherSide.x = card.x; otherSide.y = card.y; otherSide.scale = card.scaleX;
    parCont.addChild(card, otherSide);  // baseTile.FoT or overCont
    card.visible = vis;
    card.activateUpgradeButtons(act);
    card.reCache(0); card.otherSide.reCache(0); // Why?
    card.on(S.click, () => { card.visible = false; card.stage.update()}, this, true)
    card.stage.update();
  }

  /** the small, D&D/on-map shape; rightClick to expand the larger leaderCard */
  static LeaderIcon = class LeaderIcon2 extends PaintableCont {
    rectShape: RectShape;
    constructor(inst: Leader, opts?: RectWithDispOptions) {
      const { strokec, ss } = { strokec: 'white', ss: 1, ...opts };
      const ntext = `${inst.Aname.substring(0,2)}`, wide = inst.radius * .35, fontSize = inst.radius * .25;
      const bgColor = inst.player.color;
      super(`${inst.Aname}_icon`);
      const text = new CenterText(ntext, fontSize, C.WHITE);
      this.rectShape = new RectShape({ x: -wide/2, y: -wide/2, w: wide, h: wide, s: ss, r: 2}, bgColor, strokec)
      this.addChild(this.rectShape, text);
    }
  }
  declare baseShape: TextInRect & { backSide: Paintable };
  override makeShape(size?: number, opts?: RectWithDispOptions) {
    return new Leader.LeaderIcon(this, opts);
  }

  /** Fill a container with the info from a Leader card.
   *
   * ILeader: facId/isRhyzu (bgColor), Name, stats, upgraded (border: gold),
   *
   * plGem, upGem, upPlace
   *
   * onBoard: obvious from location of baseShape (baseShape on Card OR Card [popup] on baseShape)
   */
  makeCard() {
    const baseCard = new LeaderCard(this);
    const otherSide = new LeaderCard(this, false, true);
    baseCard.otherSide = otherSide;
    otherSide.otherSide = baseCard;
    return baseCard;
  }

  homeTile?: ReturnType<Leader['makeLeaderHomeTile']>;    // typically on Panel, start & return Tile on this.homeHex
  /** make homeTile = LeaderTile on this.homeHex; homeTile.addLeader(this)
   *
   * Use LeaderCard as baseShape of LeaderTile
   *
   * called from Panel.makeLeaders();
   *
   * @param player owner of LeaderTile [this.player] (Rhyzu: neutralPlayer)
   * @param pColor color to paint LeaderTile [player.color] (Rhyzu: CO.rhy_zu)
   * @returns LeaderTile: Constructor from Panel, to avoid circular load from chaos-tile.ts
   */
  makeLeaderHomeTile(player = this.player, pColor = player.color, LeaderTile: Constructor<LeaderTile>) {
    /** a place to drop Leader on Panel when not recruited to map */
    const homeTile = new LeaderTile(this, player, pColor);
    this.homeTile = homeTile as any;   // else tsc see a type-dependency loop
    return homeTile;
  }

  /** Rhy-zu indicator on Card */
  rhyzuIcon(card: Container, ntext = 'Rhy-zu') {
    const font = F.fontSpec(this.radius * .3, undefined, 'bold');
    const wide = card.children[0].getBounds().width * .8; // extract the baseShape
    const border = [0, 0, .1, -.0] as [number, number, number, number];
    return new TextInBox(ntext, font, wide, { bgColor: C.grey128, border, textColors: [C.WHITE] });
  }

  // show with gold border:
  upgrade() {
    this.upgraded = true;
    const rs = this.baseShape.rectShape; {
      rs.strokec = C.briteGold;
      rs.paint(rs.colorn, true);
    }
    this.reCache();
    this.inFoT?.update();
    if (TP.upgradeLeaderCB) {
      const cb = TP.upgradeLeaderCB;
      TP.upgradeLeaderCB = undefined;
      this.player.faction.leaders.forEach(ldr =>  ldr.showLeaderCard(false, false));
      cb();
    }
  }

  // Note: common pattern in PriceToken (below)
  /** a CardShape targetMark for Leader  */
  static targetMark = new class LeaderMark extends CardShape {
    constructor(rad = .7) {
      super('rgba(130, 130, 130, 0.4)', '', rad);
      this.visible = false;
    }
  }();

  override showTargetMark(hex: IHex2 | undefined, ctx: DragContext): void {
    const map = (ctx.targetHex ? ctx.targetHex.map : this.gamePlay.hexMap) as HexMap2;
    const mark = (this.constructor as typeof Leader).targetMark;
    map?.showMark(ctx.targetHex, mark);
    map?.mapCont.overCont?.addChild(mark); // move to overCont
  }

  get isOnMap() {
    return this.inFoT?.tile.isOnMap
  }

  override cantBeMovedBy(player: Player, ctx: DragContext): string | boolean | undefined {
    // if moving from panel, must pay plGem:
    const plGem = this.upgraded ? this.upPlace : this.plGem;
    if (!this.isOnMap && plGem) {
      if (plGem > player.gems) return `${plGem} Gem${plGem > 1 ? 's' : ''} to recruit`;
    }
    return super.cantBeMovedBy(player, ctx);
  }

  override isLegalTarget(toHex: Hex2, ctx?: DragContext): boolean {
    if (toHex == this.fromHex) return true;
    if (!toHex.ctile || toHex.ctile.isMtn) return false;
    if (toHex.ctile.isLake && this.facId !== 5) return false;
    if (toHex == this.homeHex) return true;
    if (toHex.ctile.baseShape instanceof LeaderCard) return false; // is not *our* homeHex
    const gameState = ctx!.gameState as GameState;
    if (gameState.isPhase('DeployLeaders')) {
      // Note: Rhyzu(neutralPlayer) has no baseTile, so: false (deploy during SetPrices)
      if (this.player.panel.baseTile?.baseRegions!.includes(toHex)) return true;
      return false;
    }
    // from Panel (any phase, but intentionally for: SetPrices and Recruit)
    if (!this.fromHex.isOnMap ) return this.isaRhyzu() ? true : (toHex.ctile == this.player.panel.baseTile);
    // Move: [Combat retreat for special Leader]
    if (gameState.gamePlay.movePlayer == this.player) {
      if (ctx!.lastShift) return true;
      if (this.movesThisRound.slice(0, -1).find(mip => mip.from.chex == toHex)) return false; // no looping back
      const fromTile = this.fromHex.ctile!, toTile = toHex.ctile;
      if (this.player.movesInPlay.find(mip => mip.matches(fromTile, toTile))) return true;
      if (this.movesThisRound.at(-1)?.matches(toTile, fromTile)) return true;
    }
    return false;
  }

  /** the ChaosTile that is/was holding Leader before dragStart. */
  inFoTile(ctx?: DragContext) {
    // Assert: Leader always comes from a FoT; (ctx.info.srcCont is overCont)
    return this.inFoT!.tile;
  }

  override dragStart(ctx: DragContext): void {
    super.dragStart(ctx);
    ctx.targetHex = this.fromHex = this.inFoTile(ctx).chex;  // how to find ldr.fromHex
    // remove leaderIcon from ctile:
    this.inFoTile(ctx).addLeader(this, false);
  }

  override dropFunc(targetHex: Hex2, ctx: DragContext): void {
    const ctile = targetHex?.ctile ?? this.inFoTile(ctx);
    this.recordMove(ctile, ctx);
    // place leaderIcon on ctile:
    ctile.getFoT(this.player).addLeader(this);
  }

  // detect ldr moving *back* to previous tile, trigger undoMove? or otherwise incr moveCounter
  // TODO: put leader back during player.undoMove, incr moveCounter if leader was only referent in mip
  recordMove(toTile: ChaosTile, ctx: DragContext) {
    if (!this.gamePlay.isPhase('Move')) return;
    const fromTile = (this.fromHex as Hex2)?.ctile;
    if (!fromTile) { return; } // from stopDrag()
    // isLegalTarget generally verifies that there is a MoveInPlay for this move:
    const mip = this.player.movesInPlay.find(mip => mip.matches(fromTile, toTile));
    // if (ctx.lastShift) {} // mip could be undefined! Shift gives a free Move!
    if (mip)  {
      this.movesThisRound.push(mip);
      mip.moveLeader(this);  // mip.leaders.push(this)
      return;
    }
    // Leader moved back to prev Tile/FoT
    if (this.movesThisRound.at(-1)?.matches(toTile, fromTile)) {
      const mip = this.movesThisRound.pop()!
      mip.removeLeader(this);
      // undoMove if this is the last Leader using mip (and no Fighters)
      if (mip.counter.value == 0 && mip.leaders.length == 0) {
        mip.undoMove();
        fromTile.getFoT(this.player).setFighterVis(false)
      }
      return;
    }
  }
}

/** Used as baseShape for LeaderTile and as pop-up enlargement for LeaderIcon */
export class LeaderCard extends PaintableCont {
  leader!: Leader;
  otherSide!: LeaderCard;
  cardShape!: CardShape;
  rzIcon?: Paintable;
  upgradeButton = new UtilButton('upgrade', { fontSize: 10, bgColor: C.briteGold });  // activate when TP.upgradeLeaderOffered == true
  set scale(xy: number)  { this.scaleX = this.scaleY = xy; }

  constructor(leader?: Leader, vis = false, upgraded = false) {
    super('LeaderCard');  // minimal Container
    this.cardShape = new CardShape(C.grey, upgraded ? C.briteGold : C.WHITE); // unknown leader
    this.addChild(this.cardShape); // empty Container confuses get/setBounds()
    if (leader) {
      this.setLeader(leader, vis, upgraded); // add stuff if given a Leader; else wait for setLeader()
    }
  }
  /**
   * Default constructor returns an empty PaintableCont.
   *
   * This method fills the Container with CardShape and leader stats.
   * @param Aname
   * @param leader
   * @param vis
   */
  setLeader(leader: Leader, vis = false, upgraded = false) {
    this.Aname = leader.Aname;
    this.leader = leader;
    const color = leader.isRhyzu ? CO.rhy_zu : leader.pColor;
    const cardShape = this.cardShape;
    const fontSize = leader.radius * .3;
    const top = -cardShape._rect.h/2, left = cardShape._rect.x, right = -left;
    const nText = new CenterText(this.Aname, fontSize, C.WHITE);
    nText.y = fontSize * .9 + top;
    cardShape.paint(color, true);
    this.addChild(cardShape);
    this.addChild(nText);
    this.addStats(leader, fontSize, 2.1 * fontSize + top, upgraded);
    const plGem = upgraded ? leader.upPlace : leader.plGem;
    if (plGem) this.addChild(plGemIcon(plGem, fontSize, top, left))
    if (upgraded ? false : leader.upGem) this.addChild(upGemIcon(leader.upGem, fontSize, top, left))
    this.addText(leader, fontSize, top, left, upgraded);
    this.scale = .45;
    this.visible = vis;
    rightClickable(this, (evt: MouseEvent) => this.doRightClick(evt));
    this.upgradeButton.on(S.click, () => this.leader.upgrade());
    this.addChild(this.upgradeButton);
  }

  doRightClick(evt: MouseEvent) {
    evt.stopImmediatePropagation();
    this.switchSides(evt);
  }

  switchSides(evt: MouseEvent, setBase = false) {
    if (this.parent == this.leader.homeTile) {
      // this is the home tile.baseShape, not a real LeaderCard:
      this.leader.onRightClick(evt);  // retarget click to the LeaderIcon; put card on stage
      return;
    }
    const baseSide = this.leader.leaderCard.visible ? this.leader.leaderCard : this.leader.leaderCard.otherSide;
    const otherSide = baseSide.otherSide;
    baseSide.visible = setBase ? true : false;
    otherSide.visible = !baseSide.visible;
    const card = baseSide.visible ? baseSide : otherSide;
    card.on(S.click, () => { card.visible = false; card.stage.update()}, this, true)
    rightClickable(card, (evt: MouseEvent) => this.doRightClick(evt));
    card.stage?.update();
  }

  /** add Stats text to Shape/Back */
  addStats(ldr: Leader, fontSize = ldr.radius * .3, y = 0, upgraded = false ) {
    const [str, atk, shld] = upgraded ? ldr.stats2 : ldr.stats0;
    const stats1 = new CenterText(`$S  $A  $D`, fontSize * .84, C.WHITE);
    const stats2 = new CenterText(`${str}   ${atk}   ${shld}`, fontSize, C.WHITE) ;
    const tweaker = new ChaosTweaker(this, fontSize);
    const tweaks: TWEAKS = { dy: y, align: 'center', baseline: 'middle', color: C.WHITE }
    tweaker.setTextTweaks(stats1, 'ignore', tweaks);
    tweaks.dx = 0;
    tweaks.dy! += fontSize;
    tweaker.setTextTweaks(stats2, 'ingore', tweaks );
    // stats1.y = stats2.y = y;
    // this.addChild(stats1, stats2);
  }

  addText(ldr: Leader, fontSize = 16, top = -80, left = -55, upgraded = false) {
    const tt = upgraded ? ldr.t2 : ldr.t1;
    const t0 = new CenterText(tt || 'Leader text', fontSize * .5, C.WHITE);
    const lineWidth = -left * 1.8;
    const tcont = new Container()
    const tweaker = new ChaosTweaker(tcont, fontSize * .5);
    const dx = left + fontSize * .3, dy = 0;
    const tweaks: TWEAKS = { dx, dy, baseline: "bottom", align: 'left', lineWidth, color: C.WHITE };
    const t1 = tweaker.setTextTweaks(t0, 'ignore', tweaks);
    tcont.y = - top - Math.max(t1.getMeasuredLineHeight() * 3.3, tweaks.dy!);
    this.addChild(tcont);
    const tpIcon = phaseIcon(ldr.tp, ldr.radius * .3);
    tpIcon.y = tcont.y - tpIcon.label.getMeasuredLineHeight() * 1.1;
    this.addChild(tpIcon);
  }

  activateUpgradeButtons(act = false) {
    this.upgradeButton.activate(act);
    this.otherSide.upgradeButton.activate(act);
  }
}

export class Rhyzu extends Leader {
  // cost/benefit during Income phase:
  static rhyzuCost: ('-' | 'E3' | 'E2' | 'G1')[] = ['-', 'E3', '-', 'E2', '-', '-', 'G1']; // if Jrayek controls
  static rhyzuInc:  ('-' | 'E1' | 'G1')[] = ['-', 'E1', '-', 'E1', '-', '-', 'G1']; // if opponent controls
  /** Each Rhyzu(1, 3, 6) in order [0, 1, 2] */
  static get allRhyzu() { return (Leader.allLeaders.filter(ldr => ldr.isaRhyzu()) as Rhyzu[]).sort((a, b) => a.isRhyzu - b.isRhyzu);}

  // -------- created by Panel; not on Hex ---------
  // Drop the Rhy-zu Leader on a Faction's Base|Panel and game can handle the token.
  // move it to JReyek Panel in correct orientation (faceUp)
  static Token = class Token extends ChaosToken {
    static size = TP.meepleRad * .8; // Size of Rhyzu.Token
    cost: NamedContainer;
    inc: NamedContainer;
    constructor(public leader: Rhyzu ) {
      super(leader.Aname);    // player is undefined: blocks Tile.paintInConstructor
      this.cost = new NamedContainer(`rhyzu_cost`);
      const icon = bonusIcon(Rhyzu.rhyzuCost[leader.index]);
      // this.cost.addChild(icon); // new CenterText(Rhyzu.rhyzuCost[leader.isRhyzu], undefined, 'red')
      this.cost.addChild(new CenterText(Rhyzu.rhyzuCost[leader.isRhyzu], undefined, C.RED));
      this.inc = new NamedContainer(`rhyzu_inc`);  // maintenance income or cost for this Rhyzu
      this.inc.addChild(new CenterText(Rhyzu.rhyzuInc[leader.isRhyzu], undefined, C.coinGold))
      this.addChild(this.cost, this.inc);
      this.paint(); // set cost/inc not visible
    }
    override makeShape(size?: number): Paintable {
      const ts = Token.size;
      return new RectShape({ x: -ts/2, y: -ts/2, w: ts, h: ts }, C.grey128, C.BLACK)
    }
    /** show cost/income (& controller?) */
    override paint(colorn?: string, force?: boolean): void {
      this.inc.visible = this.cost.visible = false;  // it is possible to remove Rhyzu from board...
      if (this.leader.onBoard) {
        const isJrayek = (this.leader.player?.facId == 4);
        this.inc.visible = !isJrayek;
        this.cost.visible = isJrayek;
      }
      super.paint(colorn, force);
      this.reCache(0);
    }
  }

  index: number; // index of Token
  token: InstanceType<typeof Rhyzu.Token>;

  constructor(Aname: string, player: Player) {
    super(Aname, player);   // player initially neutralPlayer!
    this.index = Rhyzu.allRhyzu.indexOf(this);
    this.token = new Rhyzu.Token(this);

    this.addRzIcon(this.card); // fields (rzIcon) get [re]initialized after super()
    this.paint(CO.rhy_zu, true);   // paint this.rzIcon
    this.baseShape.paint(undefined, true); // Icon
    // add icon to Jrayek's PriceTokens:
    const pt = this.gamePlay.playerByFacId(4)!.panel.priceTokens[this.isRhyzu]; //
    pt.addRhyzuIcon(this.makeShape());
  }
  override makeShape(size?: number) {
    return super.makeShape(size, { strokec: C.BLACK, ss: .5 });  // Rhyzu Icon distinguished by black outline
  }


  // update rzIcon color when setPlayer()
  override paint(colorn?: string, force?: boolean): void {
    if (this.card.rzIcon) {       // super.constructor invokes paint before setRzIcon()
      const iColor = this.onBoard ? this.pColor : CO.rhy_zu
      this.card.rzIcon.paint(iColor);
      this.card.reCache(0);
      const homeTileBase = this.homeTile?.baseShape as LeaderCard | undefined;
      homeTileBase?.rzIcon?.paint(iColor);
      this.homeHex?.tile?.reCache(0);
      this.inFoT?.update();
    }
    super.paint(CO.rhy_zu, force);   // --> baseShape.paint()
  }

  // Specialize player and color of LeaderTile
  override makeLeaderHomeTile(player = this.player, pColor = CO.rhy_zu, LeaderTile: Constructor<LeaderTile>) {
    this.player = player;
    const rv = super.makeLeaderHomeTile(player, pColor, LeaderTile);
    this.addRzIcon(rv.baseShape);  // after this.makeShape in LeaderTile constructor
    this.paint(pColor);            // and re-paint
    return rv
  }

  /** rzIcon of this.card... set after return from super() */
  addRzIcon(card = this.card) {
    const rzIcon = card.rzIcon = this.rhyzuIcon(card);
    rzIcon.y = 0;
    card.addChild(rzIcon)
  }

  setPlayer(player: Player) {
    this.player = player;
    this.onBoard = (player.facId <= 5);   // NeutralPlayer signifies Rhyzu was returned from board (Jrayek fails to pay)
    this.token.paint();   // show cost/income (& controller?)
    this.paint();
  }

  override isLegalTarget(toHex: Hex2, ctx?: DragContext): boolean {
    const ctile = toHex?.ctile;
    if (ctile?.isLdr) return (ctile == this.homeTile);
    if (ctile?.isBase) return true;
    return super.isLegalTarget(toHex, ctx);
  }
  override dropFunc(targetHex: Hex2, ctx: DragContext): void {
    if (targetHex == this.homeHex) {
      this.setPlayer((ctx.gameState as GameState).gamePlay.neutralPlayer)
    } else
    if (targetHex?.ctile?.isBase) {
      this.setPlayer(targetHex.ctile.player!)
    }
    super.dropFunc(targetHex, ctx);
  }
}

// methods in common to Buildings
// TerraMystica-like filling of homeAry
//
// player moves during Build phase, auto-move during Combat phase
// subtypes may contribute Strength
//
// Panel has FHex[9], FoundationTile has a FHex (when face up)
//
export class ChaosBuilding extends ChaosPresence {
  strength = 0;    // maybe something more general with Effects or Advice
  declare player: Player;

  override get hex() { return this.found.hex }
  override set hex(hex: Hex1 | undefined) {}

  override get radius() { return TP.meepleRad; }
  readonly bText!: BONUS;           // 'E2' 'C' 'G1'
  homeAry!: Foundation[];  // buildings in residence (take/put from left)

  _found!: Foundation;
  /** Assert Building is always assigned to *some* Foundation: panel or map */
  get found() { return this._found }
  set found(f: Foundation) {
    if (this._found && this._found != f) {
      this._found.bldg = undefined;   // release that foundation.
    }
    this._found = f;
    f.bldg = this;       // inform foundation it is occupied.
  }

  constructor(Aname: string, player: Player, f: Foundation, homeAry: Foundation[]) {
    super(Aname, player);
    this.homeAry = homeAry;
    this.nameText.y += this.radius/4;
  }

  override get inRegion(): ChaosTile | undefined {
    return this.found.hex?.isOnMap ? (this.found.hex as Hex2).ctile : undefined
  }

  override makeShape(size = this.radius/2): Paintable {
    const bShape = this.makeShape0(size);
    return bShape;
  }

  makeShape0(size = 20): Paintable {
    // default Building; subclass & override:
    return new RectShape({ x: -size/2, y: -size/2, w: size, h: size, }, 'rgba(0, 0, 0, 0.3)', 'black')
  }

  override isLegalTarget(toHex: Hex2, ctx?: DragContext): boolean {
    const tile = toHex.ctile;
    if (!this.player.isOnHex(toHex)) return false;
    return !!tile?.foundations.find(f => f && (!f.bldg || f.bldg == this))
  }

  get isNewlyBuilt() { return this.player.faction.newlyBuilt.includes(this) }

  override noLegalTarget(ctx: DragContext): void {
    if (this.isNewlyBuilt) return;
    console.log(stime(this, `.dragStart:`), "no legal target")
    super.noLegalTarget(ctx)
  }

  override cantBeMovedBy(player: Player, ctx: DragContext): string | boolean | undefined {
    if (ctx.lastShift) return undefined;   // Override everything!
    const reason = super.cantBeMovedBy(player, ctx); // check (player == this.player)
    if (reason) return reason;  // Not your tile
    if (player.faction.onlyFoundation) return "can only place a Foundation";
    if (this.isNewlyBuilt) return undefined;
    if (player.faction.toBuild <= 0) return "no Build Points";
    if (!this.fromPanel) return "not newly built";
    if (this.found.gemlock && !player.canPayGemlock.canpay) return 'Can\'t pay gemlock'
    return undefined;
  }

  override sendHome(): void {
    super.sendHome
    const lim = this.homeAry.length - 1;
    // ASSERT there is always an open slot
    const rndx = this.homeAry.toReversed().findIndex(f => f.bldg == undefined || f.bldg == this);
    const ndx = lim - (rndx < 0 ? 0 : rndx);
    this.found = this.homeAry[ndx];
  }

  /** true if dragStart from panel; useful for determining 'Move' direction. */
  fromPanel = true;   // initially all Buildings are on panel.

  override dragStart(ctx: DragContext): void {
    const ndx = this.homeAry.findIndex(f => f.bldg == this); // Panel slot of this Building's current Foundation
    if (ndx < 0) {
      this.fromPanel = false;
      this.placeBuilding(ctx.targetHex as Hex2, false)  // not coming from Panel, rm from tile
      return;        // OK to drag
    }
    // check that this is coming from the left-most slot of homeAry:
    const fndx = this.homeAry.findIndex(f => f.bldg !== undefined)
    if (ndx == fndx) {
      this.fromPanel = true;
      this.homeAry[ndx].bldg = undefined; // OK to drag; remove from Panel
    } else {
      console.log(stime(this, `.dragStart:`), "must build left-most building")
      this.stopDrag();          // leave on Panel
    }
  }

  zoomed = false;
  zoom(z = true, zf = Foundation.mapScale) {
    if (this.zoomed == z) return; // nothing to do
    if (this.zoomed) {
      this.zoomed = z; // true
      this.gamePlay.table.zoom(zf);
    } else {
      this.zoomed = z; // false
      this.gamePlay.table.zoom(1/zf);
    }
  }

  markMap?: HexM<Hex>;
  override showTargetMark(hex: IHex2 | undefined, ctx: DragContext) {
    if (ctx.targetHex) {
      this.markMap = ctx.targetHex.map;
      this.markMap.showMark(ctx.targetHex)
      // this.zoom(true);
    } else {
      this.markMap?.showMark(undefined);
      // this.zoom(false)
    }
  }

  override dropFunc(targetHex: Hex2, ctx: DragContext): void {
    this.placeBuilding(targetHex);
  }

  placeBuilding(targetHex?: Hex2, add = true) {
    // Assert: if (!add) then !!targetHex
    if (!targetHex) {
      this.sendHome();
    } else if (add) {
      // ASSERT: there is a Foundation! from isLegalTarget()
      // on targetHex (on map), place on Foundation.
      const fnd = this.findFoundation(targetHex)
      this.scaleX = this.scaleY = add ? Foundation.mapScale : 1;
      this.x = fnd.x; this.y = fnd.y;
      fnd.parent.addChild(this);
      if (fnd.bldg == this) return;  // cantBeMovedBy --> dragStop --> dropFunc; bldg not moved/placed; no bonus
      fnd.bldg = this;   // mark Foundation occupied
      if (fnd.bonus !== '-') {
        this.player.faction.doImmediateBonus(fnd.bonus);
      }
      fnd.onTile!.addBuilding(this, true);
    } else {
      if (this.isNewlyBuilt) { // return bonus if able: (un-doImmediateBonus)
        const fnd = this.found;
        if (fnd.bonus == 'E2') this.player.coins -= 2;
        else if (fnd.bonus == 'G1') this.player.gems -= 1;
        else if (fnd.bonus == 'C') {
          this.player.cards.at(-1)?.sendHome();
          this.player.panel.cardPanel.addCard(); // update number
        }
        else console.log(stime(this, `.removeBuilding: CHEAT! unreturned bonus: [${fnd.bonus}]`));
      }
      (this.hex as Hex2).ctile!.addBuilding(this, false); // remove from FoT; (dragStart removed it from foundation)
    }
    this.player.faction.whenBuildingPlaced(this, targetHex);  // build or un-build, depending on targetHex
  }
  // invoke before super.dropFunc -> moveTo(hex)
  // but after dragger.drop: dropCont.addChild(dobj)
  // this.parent = tileCont ie: meepleCont
  // this.hex = hexMap@[r,c]
  findFoundation(hex2: Hex2) {
    const ctile = hex2.ctile!;
    const p = this.parent.localToLocal(this.x, this.y, ctile.parent);
    // ASSERT: there is an empty Foundation, else not isLegalTarget!
    const fs = ctile?.foundations.filter(f => f && (!f.bldg || f.bldg == this)) as Foundation[];
    const f = fs.sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x))[0];
    return f;  // the nearest Foundation
  }
}

export class Factory extends ChaosBuilding {
  override bText = 'E2' as BONUS;
  override makeShape0(size = TP.meepleRad): Paintable {
    return new FactoryShape({ scaleXY: size })
  }
}

export class Outpost extends ChaosBuilding {
  override bText = 'C' as BONUS;
  override makeShape0(size = TP.meepleRad): Paintable {
    return new OutpostShape({ scaleXY: size })
  }
  override strength = 2;
}

export class Stronghold extends ChaosBuilding {
  override bText = 'G1' as BONUS;
  override makeShape0(size = TP.meepleRad): Paintable {
    return new StrongholdShape({ scaleXY: size });
  }
}

// Each Faction has a specialized Stronghold
class CircadianStronghold extends Stronghold {
  static bldgByTerrain: Partial<Record<TERRAIN, CircadianStronghold>> = {};
  // max 1 Cliffs, 1 Swamp, 1 Plains
  // may count as Region for Income phase
  override isLegalTarget(toHex: Hex2, ctx?: DragContext): boolean {
    // if terrain type alreay occupied:
    const terr = toHex.ctile?.terrain
    if (terr && CircadianStronghold.bldgByTerrain[terr]) return false;
    return super.isLegalTarget(toHex, ctx);
  }

  override placeBuilding(targetHex?: Hex2, add?: boolean): void {
    const byTerrain = CircadianStronghold.bldgByTerrain;
    if (!targetHex) {
      // removing building: TODO: see which works:
      if (this.fromHex) {
        delete byTerrain[(this.fromHex as Hex2).ctile!.terrain]
      } else {
        const terr = (Object.keys(byTerrain) as TERRAIN[]).find(key => byTerrain[key] == this)!;
        delete byTerrain[terr];
      }
    } else {
      byTerrain[targetHex.ctile!.terrain] = this;
    }
    super.placeBuilding(targetHex, add)
  }
}
class AIStronghold extends Stronghold {
  // set AI_Trap
}
class ZcharoStronghold extends Stronghold {
  override strength = 1;
}
class LeyrienStronghold extends Stronghold {
  // Boost Morale, cant be build in Swamp
  override isLegalTarget(toHex: Hex2, ctx?: DragContext): boolean {
    if (toHex.ctile?.isSwamp) return false;
    return super.isLegalTarget(toHex, ctx);
  }
}
class JrayekStronghold extends Stronghold {
  // Atk = 2
  // Shields = 1
}
class OxatayaStronghold extends Stronghold {
  // offerRecruitToStronghold
}


/** Indirect reference by name, to avoid loader circularity */
export const buildingCbyName = {
  CircadianStronghold: CircadianStronghold,
  AIStronghold: AIStronghold,
  ZcharoStronghold: ZcharoStronghold,
  LeyrienStronghold: LeyrienStronghold,
  JrayekStronghold: JrayekStronghold,
  OxatayaStronghold: OxatayaStronghold,
} as Record<string, Constructor<ChaosBuilding>>

// Player moves only during initial game startup;
// Auto moves during Relics phase
export class Relic extends ChaosMeeple {
  static bonus = ['E2', 'G1', 'C', '%', '%', '-'] as BONUS[];

  static allRelics: Relic[] = [];

  bText = '%' as BONUS;   // placeholder

  override makeShape(size = TP.meepleRad): Paintable {
    const rc = size * .4;
    return new RectShape({ x: -size/2, y: -size * .5, w: size, h: size, rr: [rc, rc, 2, 2] }, C.grey32);
  }
  readonly foundation: Foundation; // placed on map hex by placeRelic(hex)
  override get hex() { return this.foundation.hex }
  /**
   *
   * @param n Relic number (1..6)
   * @param player NeutralPlayer
   * @param homeXY location for sendHome
   */
  constructor(n: number, player: Player, homeXY: XY) {
    const Aname = `Relic${n}`;
    super(Aname, player);
    const {y: bsy, width: bsh} = this.baseShape.getBounds()
    const dy = bsh/2 + bsy;
    homeXY.y -= dy;
    this.homeXY = homeXY;
    const fs = this.baseShape.getBounds().height*.9;
    const label = new CenterText(`${n}`, F.fontSpec(fs, 'Arial Rounded MT Bold'), C.WHITE);
    label.y = dy + this.radius * .1;
    this.addChild(label);
    this.foundation = new BgFound(`RF_${n}`, Relic.bonus[n]);
    Relic.allRelics.push(this);
    this.sendHome();
    this.rightClickable()
  }

  override onRightClick(evt: MouseEvent): void {
    // super.onRightClick(evt);
    this.toMapScale(false);
    this.stage.update();
    this.on(S.click, () => { this.toMapScale(true); setTimeout(this.stage.update, 4)}, this, true)
  }

  override sendHome(): void {
    const f = this.foundation;
    f.onTile?.removeFoundation(f);
    f.x = this.homeXY.x; f.y = this.homeXY.y;
    this.player.panel.addChild(this);
    this.scaleX = this.scaleY = 1;
    this.x = f.x; this.y = f.y;
    this.fromHex = undefined!;
  }

  isAdjacentCurPlayerBaseFoundations(toHex: Hex2) {
    const cpbf = this.player.gamePlay.curPlayer?.panel.baseTile.baseRegions;
    if (!cpbf) return false;
    return cpbf[0].linkHexes.includes(toHex) || cpbf[1].linkHexes.includes(toHex);
  }

  override cantBeMovedBy(player: Player, ctx: DragContext): string | boolean | undefined {
    if (ctx.lastShift) return false;
    if (this.foundation.onTile) {
      this.fromHex = this.foundation.onTile.chex; // table.stopDragging() will drop this on this.fromHex!
      return 'already in place';
    }
    if (ctx.gameState.isPhase('PlaceRelic') && ctx.gameState.curPlayer == player) return false;
    return 'only move in PlaceRelic phase';
  }

  override isLegalTarget(toHex: Hex2, ctx: DragContext): boolean {
    if (toHex == this.foundation.onTile?.chex) return true; // Relic is not 'on' a Hex or Tile; is on its Foundation.
    if ((['Base', 'Mtn', 'Lake'] as TERRAIN[]).includes(toHex.ctile?.terrain ?? 'Base')) return false;
    const adjacent = this.isAdjacentCurPlayerBaseFoundations(toHex) && !ctx.lastCtrl;
    return !!toHex.tile && !toHex.ctile?.foundations[1] && !adjacent;
  }

  override dragStart(ctx: DragContext): void {
    super.dragStart(ctx)
    this.toMapScale(false);
  }

  override dropFunc(targetHex: Hex2, ctx: DragContext): void {
    this.placeRelic(targetHex);
    this.toMapScale(!this.gamePlay.gameState.isPhase('PlaceRelic'));
    if (!targetHex) this.gamePlay.hexMap.showMark();
  }

  // on targetHex (on map), place on Foundation
  placeRelic(targetHex: Hex2)  {
    const f = this.foundation;
    if (!targetHex) {
      this.sendHome();
    } else {
      // move foundation to new mapTile:
      if (f.onTile !== targetHex.ctile) {
        f.onTile?.removeFoundation(f);
        targetHex.ctile?.addFoundation(f); // sets f.scaleX, f.scaleY
      }
      this.x = f.x; this.y = f.y;
      f.parent.addChild(this);
      return;
    }
  }

  toMapScale(shrink = true) {
    Relic.allRelics.forEach(rel => {
      if (!!rel.foundation.parent) {
        rel.scaleX = rel.scaleY = shrink ? Foundation.mapScale : 1;
      }
    })
  }
}

// Has a slot on ChaosHex
// Auto-drop mostly; player selects Strength or Fame when there is a choice.
export class Morale extends ChaosToken implements Special {
  static pathPoints = (dx = TP.meepleRad * .4, dxb = .8 * dx, dy = dx * .55) =>
    [[-dx, dy], [dx, dy], [dxb, -dy], [-dxb, -dy], [-dx, dy]] as [number, number][]

  status = 'M1' as "M1" | "M2";  // M2 when it flips? (Atk+2)
  onPanel: 'str' | 'fame' | '' = 'str'; // set by dragStart/sendHome, so dropFunc returns to original spot.

  constructor(Aname: string, player?: Player) {
    super(Aname, player);
    this.addChild(new CenterText(`${this.id}`, 5))
  }
  isA(t: string) { return t == 'Morale'}

  // 'str' or 'fame'
  override sendHome(auto = this.onPanel): void {
    const faction = (this.player.faction as Leyrien);
    faction.placeMoraleOnPanel(this);
  }

  /**
   *
   * @param size [TP.meepleRad * .4 from Morale.pathPoints]
   * @returns
   */
  override makeShape(size?: number): Paintable {
    const points = Morale.pathPoints(size);
    const shape = new PathShape({ points, fillc: C.GREEN });  // default color until painted
    // TODO: include upgrade Atk mark (using cgf?)
    return shape;
  }

  override paint(colorn?: string, force?: boolean): void {
    super.paint(this.player.color, force);  // it's always Leyrien green
  }

  removeFromPanel() {
    const faction = (this.player.faction as Leyrien);
    faction.removeFromStripe(this, faction.moraleStr);
    faction.removeFromStripe(this, faction.moraleFame);
  }

  override cantBeMovedBy(player: Player, ctx: DragContext): string | boolean | undefined {
    this.removeFromPanel();   // clear the space for dropFunc/sendHome
    return super.cantBeMovedBy(player, ctx);
  }

  override dropFunc(targetHex: IHex2, ctx: DragContext): void {
    if (targetHex) {
      if (ctx.lastCtrl) {
        this.sendHome((this.onPanel == 'str') ? 'fame' : 'str'); // toggle
        return;
      }
      super.dropFunc(targetHex, ctx)
      this.onPanel = '';
    } else {
      this.sendHome()
    }
  }
}

// Drop Stronghold on hex/foundation and game can move the Trap.
// resetTile() during Income phase
export class AI_Trap extends ChaosToken implements Special {
  status = 'T1' as "T1" | "T0";   // T0 when triggered

  isA(t: string) { return t == 'AI_Trap'}
}


export type PriceId = 1 | 2 | 3 | 4 | 5 | 6;
export type PriceBonus = '^'|'C'|'%';
type VDIST = [ toFac: number, toBank: number, toLeft?: number, toRight?: number, expire?: number ];
type PT_Status = 'avail' | 'inplay' | 'invault' | 'pending'; // pending-->avail at end of round (or: after SetPrices phase)
// Auto-move during SetPrices phase (just click on track, place token)


export class PriceToken extends ChaosMeeple {

  static bonus35 = [ ['^', 'C'], ['', '%']] as PriceBonus[][];
  static bonus_2 = [ ['^'], ['^']] as PriceBonus[][];

  // distinguish for number of players;
  // 3-5 players: 1 & 2 contribnute to player; only 1 has '^' retrieval bonus
  static dist35 = [
    // ^ C  [%]     3      4      5     [6]
    [1,0], [1,1], [1,2], [2,2], [2,3], [3,3],
  ]
  // 2 players: 1 & 2 vdist --> Bank; have '^' retreival bonus
  static dist2 = [
    // ^    [^]     3      4      5     [6]
    [0,1], [0,2], [1,2], [2,2], [2,3], [3,3],
  ]
  // elt 4 = eject: round when token is removed; coded in 'gamePlay.setPriceNeutral()'
  static neutral = [
      [], [0, 0, 1, 1, 2], [0, 3, undefined, undefined, 4], [0, 2, 1 ,1], [0, 5] , [],
  ] as VDIST[]; // [ toPlayer, toBank, toLeft, toRight, expire ]

  declare baseShape: PTokenShape;

  facId: FactionId;      // 6 for Neutral Tokens
  facName!: FactionName; // for console.log

  /** distribution of funds */
  readonly vdist: VDIST;
  // string[] indicating each PriceBonus:
  readonly bTexts?: PriceBonus[];

  // extra things that happen when used to price a phase; for ex: gain ('%' or 'C'), place Rhyzu or retrieve from vault
  effect() { }

  // when played to price: move to 'inplay'
  // at end of SetPrices phase: if vid==1 is 'inplay', move Tokens from 'invault' to 'avail'
  // at end of 'Move' (or 'Income' ?) phase: move from 'inplay' to 'invault'
  _status: PT_Status = 'avail';
  get status() { return this._status }
  set status(state: PT_Status) {
    this._status = state;
    // TODO: move to right place? remove from Panel?
  }
  // when 'inplay' onPhase is set:
  onPhase?: PriceName; // subset of GameState.state.Aname

  /** some would have called it 'rad' or 'size' */
  wh: number;

  /**
   *
   * @param vid  ValueId: 1 .. 6 (or: 2, 3, 4, 5) (or: 3, 5)
   * @param xy homeXY for sendHome()
   * @param player for super; (& to get facId)
   */
  constructor(public vid: PriceId, xy: XY = { x: 0, y: 0 }, player: Player) {
    const facId = player.facId;                 // 6 = Neutral Player
    super(`F${facId}:PT${vid}`, player);        // construct baseShape
    this.wh = this.gamePlay.hexMap.xywh().dxdc;
    this.homeXY = xy;
    this.facId = facId;
    this.facName = player.facName;  // suitable for log writing
    const np = TP.numPlayers
    if (facId <= 5) {
      this.vdist = (np == 2 ? PriceToken.dist2 : PriceToken.dist35)[vid-1] as VDIST;
    } else {
      this.vdist = (PriceToken.neutral)[vid-1] as VDIST;
    }
    this.baseShape.paint(player.color);
    this.bTexts = ((np == 2) ? PriceToken.bonus_2 : PriceToken.bonus35)[this.vid-1];
    this.fillCont(this);
    this.status = ['avail', 'invault', 'avail', 'avail', 'avail', 'invault'][vid-1] as PT_Status;
    if (facId == 5 + 1) this.status = 'avail';  // neutral faction
    if (this.status == 'avail') { this.setAvailable() } else { this.moveToVault() }
    // TODO: implement expiration, and (%) and retrieve(^) and card(C)
    this.effect = () => {};
  }

  // add content above the PricingToken baseShape:
  fillCont(cont: NamedContainer, size = (this.baseShape).getBounds().width) {
    const ss = this.baseShape._sSiz;
    const over = new PTOverShape({ ...this.baseShape._rect, s: ss });
    over.paint(this.pColor, true);
    cont.addChild(over)

    const textBlock = (text: string, bgColor: string, fs = s * .5) => {
      const fontSpec = F.fontSpec(fs, 'sans-serif', '600');
      const border = [0, 0, .13, -.09] as [number, number, number, number];
      return new TextInRect(text, { bgColor, fontSpec, border })
    }
    // make TextRect for number/icon:
    const setTR = (tr: TextInRect, w = 10, x = 0, y = 0) => {
      tr.rectShape.setRectRad({ w, x: tr.rectShape.x - w/2 }) ;
      tr.x = x; tr.y = y;
      cont.addChild(tr);
      tr.paint(tr.bgColor, true);  // repaint with new width
    }
    const [ bText0, bText1 ] = this.bTexts ?? ['', ''];
    const [ toFac, toBank, left, right, eject ] = this.vdist ?? [];
    const s = size-ss*4, x1 = -s/4, x2 = +s/4, y1 = +s/4, y2 = -s/4; // y1: lower, y2: upper
    const neutral = (left !== undefined);
    if (neutral && left > 0) {
      const lt = textBlock(`${left}`, C.BLACK)
      setTR(lt, s*.45, x1, y2)
      const rt = textBlock(`${right}`, C.WHITE)
      setTR(rt, s*.45, x2, y2)
    }
    if (toFac > 0 && toBank > 0) {
      const tf = textBlock(`${toFac}`, this.pColor!)
      setTR(tf, s*.45, x1, y1);
      const tb = textBlock(`${toBank}`, CO.bColor)
      setTR(tb, s*.45, x2, y1);
    } else if (toFac > 0 && bText0 == '^') {
      const tf = textBlock(`${toFac}`, this.pColor!)
      setTR(tf, s*.45, x1, y1)
      const tb = textBlock(`^`, CO.bColor)
      setTR(tb, s*.45, x2, y1);
    } else if (toBank > 0 && bText0 == '^') {
      const tf = textBlock(`^`, this.pColor!)
      setTR(tf, s*.45, x1, y1)
      const tb = textBlock(`${toBank}`, CO.bColor)
      setTR(tb, s*.45, x2, y1);
    } else if (toFac > 0) {  // single payment to Faction:
      const tf = textBlock(`${toFac}`, this.pColor!)
      setTR(tf, s*.7, 0, y1)
    } else if (!neutral && toBank > 0) { // single payment to Bank
      const tb = textBlock(`${toBank}`, CO.bColor)
      setTR(tb, s*.7, 0, y1)
    }
    if (neutral) {
      if (toBank > 0) {
        const tb = textBlock(`${toBank}`, CO.bColor, s * .4)
        setTR(tb, s*.7, 0, y1)
      }
      if (eject !== undefined) {  // LR / E+B or E / B
        const tir = textBlock(`x${eject}`, C.transparent, s * .3); // smaller font
        setTR(tir, s*.4, 0, left > 0 ? y1 : y2) // y1 (lower), y2 (upper)
      }
    }
    // static bonus35 = [ ['^', 'C'], ['', '%']]
    // static bonus_2 = [ ['^'],      ['^']]
    // place '^' in slot for Player or Bank, whichever is otherwise 0
    // place 'C' to right (cardIcon?), place '%' in center
    // bTexts[(pt#1), (pt#2)]  -- bonus_2 or bonus35
    if (!neutral && bText1) {
      const bi = bonusIcon(bText1)
      bi.x = 0, bi.y = y2 * 1.1;
      cont.addChild(bi);
    }
    return cont;
  }
  override makeShape(size = TP.meepleRad): Paintable {
    return new PTokenShape(size)
  }

  addRhyzuIcon(icon: Paintable) {
    icon.paint(CO.rhy_zu)
    if (this.bTexts?.[1]) {
      const lastChild = this.children[this.numChildren-1];
      lastChild.x  = -lastChild.y;  // move bonus graphic to the right.
    }
    icon.y = this.getBounds().y + icon.getBounds().height * .55;
    icon.x = this.getBounds().x + icon.getBounds().width * .55;
    this.addChild(icon)
  }

  /** the TargetMark for PriceToken  */
  static targetMark = new class PTMark extends RectShape {
    constructor(wh = TP.meepleRad * 1.9) {
      super({x: -wh/2, y: -wh/2, w: wh, h: wh}, 'rgba(130, 130, 130, 0.4)', '');
      this.visible = false;
    }
  }();

  override showTargetMark(hex: IHex2 | undefined, ctx: DragContext): void {
    const map = (ctx.targetHex ? ctx.targetHex.map : this.gamePlay.hexMap) as HexMap2;
    const mark = (this.constructor as typeof PriceToken).targetMark
    map?.showMark(ctx.targetHex, mark);
    map?.mapCont.overCont?.addChild(mark); // move to overCont
  }

  override isLegalTarget(toHex: Hex2, ctx?: DragContext): boolean {
    return ((toHex instanceof TokenHex) && !toHex.meep && !toHex.otherMoveHex?.meep);
  }

  // return token to place on panel
  override sendHome(): void {
    this.x = this.homeXY.x;
    this.y = this.homeXY.y;
    this.player!.panel.avail.addChild(this);
  }

  override dragStart(ctx: DragContext): void {
    if (this.status !== 'avail' && !ctx.lastShift) this.stopDrag();
  }

  // For unknown reason, the PricingToken.mark interferes with normal hexUnderObj()
  // workaround: showTargetMark puts PTMark on hexMap.overCont (instead of .markCont)

  override dragFunc0(hex: IHex2 | undefined, ctx: DragContext): void {
    ctx.targetHex = hex?.isLegal ? hex : this.fromHex;
    this.showTargetMark(hex, ctx);      // move mark to target = this.fromHex
    this.dragFunc(hex, ctx);
  }

  override dropFunc(targetHex: IHex2, ctx: DragContext): void {
    if (!targetHex) {
      this.sendHome();
    } else {
      this.x = 0; this.y = 0;
      const priceIndex = this.gamePlay.table.priceHex.findIndex(ph => ph == targetHex)
      this.setTokenOnPhase(priceIndex);
      // do not advance state when Shift used by alternate player...
      if (this.gamePlay.isPhase('SetPrices') && this.player == this.gamePlay.curPlayer) {
        this.gamePlay.gameState.state.done!(this.player.index);
      }
    }
  }

  // TODO: add code for moveTokenToVault, gainTokenFromVault
  setTokenOnPhase(priceIndex: number) {
    const priceName = priceNames[priceIndex];
    this.moveTo(this.gamePlay.table.priceHex[priceIndex]);
    this.onPhase = priceName;
    this.status = 'inplay';
    this.gamePlay.gameState.tokenOnPhase[priceName] = this;
    if (this.gamePlay.isPhase('SetPrices') && priceName.startsWith('Move')) this.gamePlay.gameState.advanceGun();
    if (this.bTexts?.[0] == '^') {
      this.player.panel.priceTokens.filter(pt => pt.status == 'invault').forEach(pt => pt.retrieveFromVault())
    }
    console.log(stime(this, `.setTokenOnPhase: ${this.facName} w/${this.Aname} ->`), priceName )
  }

  /** remove from pricing, place in vault */
  moveToVault() {
    this.moveTo(undefined);   // release priceHex
    this.x = this.y = 0;
    this.player.panel.vault.addChild(this);
    this.status = 'invault';
    const round = this.gamePlay.gameState.roundNum;
    const vis = (this.facId <= 5 ? false : (round < this.vdist[4]!));
    this.visible = (this.facId <= 5 ? false : (round < this.vdist[4]!));
    this.stage.update();
  }

  /** put on panel, but stats = 'pending' */
  retrieveFromVault() {
    this.sendHome();
    this.status = 'pending';  // flipped down...
    this.visible = true;      // TODO: visually dim, disable mouse
    this.mouseEnabled = false;
    this.rotation = 10;
    this.faceUp(false)
  }

  /** mark token available for use */
  setAvailable() {
    this.status = 'avail';
    // TODO: full visiblitiy & mouse enable
    this.mouseEnabled = true;
    this.rotation = 0;
    this.faceUp(true);
  }

  override cantBeMovedBy(player: Player, ctx: DragContext): string | boolean | undefined {
    if (ctx.phase !== 'SetPrices') return "Only moves during SetPrices"; // 'inplay', 'avail'
    if (this.status == 'pending') return "Not available until next round";
    if (this.status == 'invault') return "In Vault -- Not available";
    return undefined;
  }
}

/** PriceToken.baseShape, also the 'hex' on which PriceToken is placed. */
export class PTokenShape extends RectShape {

  constructor(public size = TP.meepleRad, strokec = 'black', g0 = new Graphics) {
    super({ x: -size/2, y: -size/2,  w: size, h: size, s: 2 }, CO.dColor, strokec, g0);
  }
  override paint(colorn?: string, force?: boolean): Graphics {
    return super.paint(colorn ?? this.colorn, force)
  }
}

/** gradient-filled overlay for PTokenShape */
class PTOverShape extends RectShape {
  // created with { ...PriceToken.baseShape._rect, s: PriceToken.baseShape._sSiz }
  override rscgf(fillc: string, g = new Graphics()): Graphics {
    const { x, y, width, height } = this.getBounds();
    // fill overlay (inside the stroke) with (tilted) linear gradient:
    const ss = this._sSiz, s2 = ss * 2, xtilt = 8;
    g.lf([fillc, CO.dColor], [.2, .9], xtilt, y, -xtilt, y + height);
    g.dr(x + ss, y + ss, width - s2, height - s2);
    return g;
  }
}

// Also: factory, outpost, stronghold, foundation, relic, discovery-marker?, fame-marker?
// and cardboard: rhy-zu-token, morale {fame, strength}, ai-trap,
