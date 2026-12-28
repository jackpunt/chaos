import { arrayN, C, removeEltFromArray, S, stime, type Constructor } from "@thegraid/common-lib";
import { CenterText, CircleShape, NamedContainer, UtilButton, type Paintable } from "@thegraid/easeljs-lib";
import type { DisplayObject, Graphics } from "@thegraid/easeljs-module";
import { H, type DragContext, type HexDir, type IHex2, type Table } from "@thegraid/hexlib";
import type { ChaosHex2 as Hex2 } from "./chaos-hex";
import { BONUS, ChaosTile, FactionOnTile, FAME_BONUS, HARVEST, HexPair } from "./chaos-tile";
import type { Foundation } from "./foundation";
import { rotationAtPoint } from "./functions";
import { ChaosMeeple, Leader, Morale, Outpost, PathShapeMeeple, Stronghold, type ChaosBuilding } from "./meeples";
import { type Panel, type Player, type SwampTile } from "./player";
import { type ResearchCell, type ResearchLevel } from "./research-cell";
import { pricePhases, TP, type CB, type PhaseName, type PricePhase } from "./table-params";
//
function expandArray<T>(rec: Record<number, T>): (T | undefined)[] {
  const length = Math.max(-1, ...Object.keys(rec).map(Number)) + 1; // .filter(k ->!isNan(k))
  return Array.from({ length }, (_, index) => rec[index]);
}
function expandArray0<T>(rec: Record<number, T>): (T | undefined)[] {
  const keys = Object.keys(rec).map(Number);
  const max = Math.max(-1, ...keys); // .filter(k ->!isNan(k))
  const rv: T[] = new Array(max + 1);
  keys.forEach(key => rv[key] = rec[key]);
  return rv;
}

/**                          Circadian   AI   Zcharo   Leyrien   JRayek   Oxataya   (& Neutral: brown) */
export const factionColors = ['gold', 'grey', 'blue', 'green', 'orange', 'violet', 'brown'] as const;
type FactionColor = typeof factionColors[number];

/** presentation name of each Faction */  // TODO: move these to Scenario & parser?
export const factionNames = ['Circadian', 'AI', 'Zcharo', 'Leyrien', 'Jrayek', 'Oxataya'] as const;
export const factionNeutral = ['Circadian', 'AI', 'Zcharo', 'Leyrien', 'Jrayek', 'Oxataya', 'Neutral'] as const;
export type FactionName = typeof factionNeutral[number];
export type FactionId = 0 | 1 | 2 | 3 | 4 | 5;  // at most 5 Factions in game

const attrNames = [
  'proficient', 'seclusive', 'resilient', 'tenacius', // zcharo
  'expeditious', 'optomistic', 'spirited', 'protective', // Leyrien
  'resourceful', 'subterranean', 'symbiotic', 'volatile', // Oxataya
  'aggressive', 'assertive', 'hostile', 'fortified',  // Jrayek
  'cunning', 'copious', 'destructive', 'ominous',     // AI
  'covert', 'militarized', 'tactical', 'mobile', 'perceptive', // Circadian
] as const;
type AttrName = typeof attrNames[number];
const factionAttrs = {
  Circadian: ['covert', 'militarized', 'tactical', 'mobile', 'perceptive'],
  AI: ['cunning', 'copious', 'destructive', 'ominous'],
  Zcharo: ['proficient', 'seclusive', 'resilient', 'tenacius'],
  Leyrien: ['expeditious', 'optomistic', 'spirited', 'protective'],
  Jrayek: ['aggressive', 'assertive', 'hostile', 'fortified'],
  Oxataya: ['resourceful', 'subterranean', 'symbiotic', 'volatile'],
 } as Record<FactionName, AttrName[]>;


export class Attribute {
  Aname!: AttrName;
  t1!: string;  // basic text
  t2!: string;  // upgraded text
  upgradeEffect!: string;
  upgraded = false;
  constructor() {

  }
}
/** bh: HARVEST in base, bf: beginning Foundations */
export type BaseSpec = {name: FactionName, bh?: HARVEST, bf?: [HARVEST, HARVEST] }
/** rb: RelicBonus, fg: foundation w/gem, serial [0..4], bg: building w/gemlock (index per type), nr: number in recruit, r3: alt_recruit
 *
 * bh: base_Harvest BONUS, bf: base_Foundations [HARVEST, HARVEST]
 */
export type FacSpec = {name: FactionName, rb: string[], fg: number, bg: number[][], nr: number[], ft: number, r3: BONUS } & BaseSpec;

export class Faction {
  //
  // Factory: Energy2, Baracks: Card, Stronghold: Gem (--> %)
  // Stronghold = sf?: () => void;
  // Circadian: Build:restrict, Income: +region
  // Zcharo: Combat: strength
  // AI: Move: trap, Income: reset
  // Leyrien: Build: restrict, Combat: +strength, Income: +Fame
  // Jrayek: Combat: +str, +shield
  // Oxataya: Recruit: placement option
  /** sparse Map of instantiated Factions */
  static factionById = new Map<FactionId, Faction>();

  /** Faction Constructor for FactionId */
  static facCbyId(facId: FactionId) {
    return factionsCbyName[factionNeutral[facId]];
  }

  /** Array of all extant Faction instances */
  static get allFactions() {
    return Array.from(Faction.factionById).map(([facId, fac]) => fac);
  }
  /** Array of names of extant Factions */
  static get allFactionNames() {
    return Array.from(Faction.factionById).map(([facId, fac]) => fac.name);
    // return Faction.allFactions.map(f => f.name)
  }

  // Relic bonus = rb: G: Gem, F: Fame, E: Energy, M: Morale, Up: Upgrade Attribute(flip),
  // Bldg gemlock= bg: [[0, 1, 1], [0, 0, 1, 1], [0, 1]] <== Zcharo! always 9 there are
  // Base income = bi?: 3 | undefined => 2/G
  // Num recruit = nr: [8, 6, 6] initial number of Fighters in each stage & base
  // Foundation w/gem = fg: 1-4 (0 is implicit) [gem->res, ubiq harv, ubiq adj, gemlock, handlim]
  static facSpecs: FacSpec[] = [
    { name: 'Circadian', rb: ['G1', 'Up', 'G1', 'Up', 'Up',], fg: 2, bg: [[3, 0, 0, 0], [0, 0, 0], [1, 1, 1]], nr: [6, 2, 0, 2], ft: 3, r3: 'G1', }, // no base; 10 Fighters
    { name: 'AI',        rb: ['F1', 'F2', 'F2', 'F3', 'F4',], fg: 2, bg: [[3, 0, 0, 0], [1, 1, 1], [0, 1, 1]], nr: [13, 7],    ft: 0, r3: 'G1',}, // +10 on copious
    { name: 'Zcharo',    rb: ['G1', 'G1', 'G1', 'G1', 'G1',], fg: 3, bg: [[2, 0, 1, 1], [0, 0, 1, 1], [0, 1]], nr: [9, 5, 6],  ft: 1, r3: 'C', },
    { name: 'Leyrien',   rb: ['M0', 'F2', 'F2', 'F3', 'F3',], fg: 1, bg: [[2, 0, 0, 1], [0, 0, 1], [1, 1, 1]], nr: [8, 6, 6],  ft: 1, r3: 'C',},
    { name: 'Jrayek',    rb: ['E2', 'F1', 'E3', 'F1', 'F1',], fg: 2, bg: [[2, 0, 0, 1], [0, 1, 1], [0, 0, 1]], nr: [10, 4, 6], ft: 1, r3: 'C', },
    { name: 'Oxataya',   rb: ['F1', 'F1', 'F1', 'F2', 'F3',], fg: 1, bg: [[2, 0, 1, 1], [0, 0, 1], [0, 1, 1]], nr: [12, 3, 5], ft: 1, r3: 'C', },
  ];

  // Base harvest= bh?: E1, E2, G1, R1
  // Base foundations = bf: [string, string]
  static baseSpecs: BaseSpec[] = [
    { name: 'Circadian', bh: '-',  bf: ['%', 'E2'] }, // no base; ship can do 1 harvest without a building
    { name: 'AI',        bh: 'E1', bf: ['G1', 'E2'] },
    { name: 'Zcharo',    bh: 'E2', bf: ['C', 'G1'] },
    { name: 'Leyrien',   bh: 'E2', bf: ['C', 'E2'] },
    { name: 'Jrayek',    bh: 'G1', bf: ['G1', '%'] },
    { name: 'Oxataya',   bh: 'R1', bf: ['C', 'C'] },
  ];

  /** identify bonuses awarded on each faction's fameTrack */
  static fameTrackSpecs: Record<number, FAME_BONUS>[] = [
    { 1: 'M1', 2: 'E1', 4: 'Win' },                              // Circadian
    { 5: 'E1', 10: 'G1', 13: 'R1', 18: 'Win' },                  // AI
    { 3: 'E1', 5: 'R1', 8: 'E1', 13: 'R1', 18: 'C', 20: 'End' }, // Zcharo
    { 1: 'R1', 3: 'R1', 5: '%', 7: 'R1', 8: 'R1', 11: 'G1', 14: 'Win' },  // Leyrien
    { 1: 'E2', 2: 'E2', 3: 'R2', 4: 'G1', 5: 'Win' },            // Jrayek
    { 1: 'E1', 3: 'G1', 5: '%', 7: 'C', 9: 'Win' },              // Oxataya
  ]

  static fameTracks = Faction.fameTrackSpecs.map((rec, n) => {
    const ft = expandArray0(rec);
    // console.log(stime('Faction', `.static: ft[${n}] =`), ft, ft[3])
    return ft;
  });

  static {
    // append/include baseSpecs in facSpecs:
    this.facSpecs.forEach((fs, ndx) => Object.assign(fs, this.baseSpecs[ndx]));
  }
  /** display name of Faction */
  name!: FactionName;
  /** Relic BONUS on Panel */
  rb!: BONUS[];
  /** Panel Foundation with Gemlock (other than 0: Stronghold_Gem -> Research) */
  fg!: number;
  /** Buildings w/Gemlock; bg[0][0] is Energy Bonus for Income; [[F0-Ex, Fg, Fg, Fg], [Og, Og, Og], [Sg, Sg, Sg]] */
  bg!: number[][];
  /** number of Fighters in each recruit stage */
  nr!: number[];
  /** Base Harvest Icon */
  bh!: BONUS;
  /** tuple: BONUS for the 2 starting Foundations */
  bf!: [BONUS, BONUS];
  /** ft: cost for Fast Track recruiting */
  ft!: number;
  /** r3: trade R3 for BONUS resource. */
  r3!: BONUS;
  attributes: Partial<Record<AttrName, Attribute>> = {};

  /** ResearchLevel for each Phase */
  researchLevelOfPhase!: Record<PricePhase, ResearchLevel>;
  researchCellOfPhase(pName: PricePhase) {
    return this.researchLevelOfPhase[pName].researchCell;
  }

  /** available Leaders */
  leaders: Leader[] = [];

  get coins() { return this.player.coinCounter?.value; }
  set coins(v) { this.player.coinCounter?.updateValue(v); }

  get gems() { return this.player.coinCounter?.value; }
  set gems(v) { this.player.coinCounter?.updateValue(v); }

  facId!: FactionId;
  get facName() { return factionNames[this.facId] }

  constructor(facId: FactionId, public player: Player) {
    this.facId = facId;
    const facSpec = Faction.facSpecs[facId] ?? { name: 'Neutral', bh: '-' };
    Object.assign(this, facSpec);        // initialize all facSpec fields
    Faction.factionById.set(facId, this);
    this.fameTrack = Faction.fameTracks[facId]
  }

  _fame = 0;
  fameTrack: (FAME_BONUS | undefined)[];

  get fame() { return this._fame; } // readonly

  factionPanel(panel: Panel) {
    // override for specific adds during layoutPanel
  }

  afterPlaceBase(baseHex: Hex2, adjRegions: HexPair) {

  }

  /** number of units this FactionOnTile would pin */
  pins(fot: FactionOnTile) {
    return fot.fighters + fot.leaders.length; // each unit pins 1
  }

  /** number of this Faction's units (which would be) pinned on given Region */
  numPinned(tile: ChaosTile) {
    // the OTHER Factions present on tile:
    const fots = tile.factionsPresent.filter(fot => fot.facId !== this.facId);
    const pins = Math.max(... fots.map(fot => fot.pins));
    return pins;
  }

  incFame() {
    this._fame += 1;
    const bonus = this.fameTrack[this.fame];
    if (bonus) {
      // TODO: implement bonus
      switch (bonus) {
        case "E1": {
          this.coins += 1;
          break;
        }
        case "E2": {
          this.coins += 2;
          break;
        }
        case "G1": {
          this.gems += 1;
          break;
        }
        // TODO: Player choice/actions and completion:
        case "C": // draw, show, (maybe discard/play), wait for ack/continue
        case "%": // wait for click on track;
        case "R1": // wait for choice to fast-track
        case "R2": // wait for choice to fast-track
        case "M1": // wait for choice of Redeploy
        case 'Win': // signal instant win
      }
    }
  }

  // for given Phase: offer primary and aux;
  offerPrimaryAndAux(pName: PricePhase, activate = true) {
    const rc = this.researchCellOfPhase(pName);
    if (activate) {
      rc.activateForAction(this, () => {}, () => {} ); // primary(this, cb), auxillary(this, cb)
    } else {
      rc.activateForAction(this);
    }
  }

  // offer a Discovery action ('%')
  // when someone buys 'Discovery' phase OR when recieve a %-Bonus
  // for each phase, activate mid-row of next level; then turn them all off
  /**
   * @param primary true if invoked as paid/primary action, false if Aux or Bonus
   * @param cb continuation after player's choice
   */
  offerDiscoveryAction(primary = false, cb: CB = () => {}) {
    pricePhases.forEach(pName => {
      const { phaseRow, level, researchCell: rc0 } = this.researchLevelOfPhase[pName];
      console.log(stime(this, `.offerDiscoveryAction: primary=${primary}, pName=${pName} level=`), level)
      // in Discovery phase: if primary action advances Discovery --> advance auxillary
      const mcb = primary
        ? () => {
          if (pName == 'Discovery') {
            const { level: nlevel, researchCell: rc1 } = this.researchLevelOfPhase[pName];
            if (rc1 != rc0) {
              rc0.aButton.activate(false);                    // disable orig Aux-Discovery
              rc1.activateForAction(this, undefined, () => {}); // enable new Aux-Discovery
            }
          }
          this.deactivateDiscovery(cb);
        }
        : () => this.deactivateDiscovery(cb);

      if (level+1 < phaseRow.length) {
        // TODO: stash & 'restore/recompute' status of enabled aButton
        // click -> rl.level = rc.level
        // TODO: do not activate if gemlock && player can't pay?
        phaseRow[level+1].activateForDiscovery(this, true, mcb);
      }
    })
  }

  deactivateDiscovery(cb: CB) {
    pricePhases.forEach(pName => {
      const { phaseRow, level } = this.researchLevelOfPhase[pName];
      if (level < phaseRow.length - 1) {
        phaseRow[level+1].activateForDiscovery(this, false, () => {});
      }
    })
    cb();
  }

  /** not allowed to drag ChaosBuilding; true for immediateBonus(F) */
  onlyFoundation = false;

  /** allow drag from ProdTokenPool, then invoke CB */
  allowProdTokenPoolCB?: CB;

  /** Number of primary actions in given PricePhase for this Faction; alternative to parsing the text */
  nPrimaryActionsIn(phase: PricePhase) {
    return this.researchLevelOfPhase[phase].nPrimaryActions;
  }

  /** used to track Build actions */
  newlyBuilt: (ChaosBuilding | Foundation)[] = [];

  get toBuild() { return this.pv - this.newlyBuilt.length; }

  /** Build action: Before-Advice callback on placeBuilding(hex) or placeFoundation(hex)  */
  whenBuildingPlaced = (building: ChaosBuilding | Foundation, hex?: Hex2) => {
    const newlyBuilt = this.newlyBuilt;
    const bldg = building as ChaosBuilding, found = building as Foundation;
    const [onMap, fromMap] = (building.isMeep) ? [!!bldg.found.onTile, !bldg.fromPanel] : [!!found.onTile, found.fromMap]
    console.log(stime(this, `.whenBuildingPlacedCB:`), building.Aname, {onMap, fromMap}, newlyBuilt);
    if (onMap && !fromMap) {
      newlyBuilt.includes(building) || newlyBuilt.push(building);  // will be newly placed on hex
      this.setBuildingDoneButtons()
    } else if (!onMap && fromMap) {
      removeEltFromArray(building, newlyBuilt);  // unbuild; pvcb will see length changed
    } // else: ignore Move from map to map, or pick&drop on panel
  };

  pv!: number;
  buildingDoneCB?: () => void;

  /** recurse until pv buildings or doneButton */
  setBuildingDoneButtons() {
    const newlyBuilt = this.newlyBuilt, pv = this.pv;
    const panel = this.player.panel;
    panel.setDoneButton(`Build Done ${this.toBuild}`, () => {
      console.log(stime(this, `.buildDone: ? newlyBuilt=)`), newlyBuilt)
      panel.deactivateButtons();
      this.buildingDoneCB && this.buildingDoneCB();
    });
    panel.setResetButton(`Reset Build`, () => {
      console.log(stime(this, `.resetBuild: newlyBuilt.forEach(b => b.sendHome() ?)`), newlyBuilt)
      this.setBuildingDoneButtons();
    });
    if (this.toBuild > 0) {
      console.log(stime(this, `.buildAction(${pv}) toBuild: ${this.toBuild}`))
    } else {
      console.log(stime(this, `.pvcb: all Build Points used:`), newlyBuilt);
    }
  };   // pvcb()

  /** allow Build Action (pv times) then run cb() */
  offerBuildAction(pv: number, cb?: CB, log?: any) {
    if (log) { console.log(stime(this, `.offerBuildAction:`), log)}
    this.newlyBuilt.length = 0;    // reset for this Player's turn.
    this.pv = pv;                  // allow pv Build actions:
    this.buildingDoneCB = cb;      // not used at this time. (the cb arg is supplied: () => {})
    this.setBuildingDoneButtons(); // recursive loop until all BuildActions used and panel doneButton clicked.
  }

  /** return all Tile/Regions where this Faction can Harvest */
  allHarvestTiles() {
    const allHarvest = !!this.player.panel.foundations['harvest'].hex?.isOnMap; // ubiquitous Harvest Foundation
    const hfot = this.player.fotPresence.filter(fot => fot.tile.isBase || (allHarvest ? fot.buildings.length > 0 : fot.buildings.find(b => b.Aname.startsWith('F'))))
    return hfot.map(fot => fot.tile)
  }

  offerHarvestActions(hv: number, cb: CB) {
    // enable UtilButton on each Tile where Faction has harvest-enabled ChaosBuilding
    const htiles = this.allHarvestTiles();
    const dragger = this.player.gamePlay.table.dragger;
    const enableHarvest = (tile: ChaosTile) => {
      const pToken = tile.prodToken; {
        dragger.stopDragable(pToken);   // forever on its Tile; removeEventListeners
        dragger.stopDragable(tile);     // forever on its Hex; removeEventListeners
      }
      const ptb = pToken.baseShape;
      const clickToHarvest = (evt: Object) => {
        ptb.activate(false, true);
        this.doImmediateBonus(pToken.harvest, checkHarvestDone);
      }
      ptb.on(S.click, clickToHarvest, this, true);
      ptb.activate(true);
    }
    const stillHarvestable = () => {
      return this.allHarvestTiles().filter(tile => tile.prodToken.baseShape.isActive)
    }
    this.player.panel.baseTile.harvPoints = hv;
    const checkHarvestDone = () => {
      if (--this.player.panel.baseTile.harvPoints <= 0 || stillHarvestable().length == 0 ) {
        this.player.panel.baseTile.harvPoints = -1;
        htiles.forEach(tile => {
          tile.prodToken.baseShape.activate(false, true, false)
          tile.prodToken.baseShape.removeAllEventListeners(S.click); // un-invoked one-shot listeners
        })
        htiles[0].stage?.update();
        cb();
      }
      return;
    }

    // enableAllHarvest:
    htiles.forEach(tile => enableHarvest(tile))
    this.player.gamePlay.hexMap.update();
  }

  // Discovery: En, Gn, Rn, C, (place) F, PT, UT;
  // Foundation: En, Gn, C, %
  // Income: from ProdToken!
  // Note: 'this' may be undefined! (from afterUpdate(..., panel))
  doImmediateBonus(bs: string, cb: CB = () => {} ) {
    const player = this.player;
    // use match to determine repetition value (v)
    let match: RegExpMatchArray | null, iv!: number;
    const matchv = (b: 'E'|'G'|'R') => {
      match = bs!.match(`${b}(\\d)`); // immediate is only benefit
      if (!match) return;
      iv = Number.parseInt(match[1])
      if (Number.isNaN(iv)) debugger;
      return iv;
    }
    console.log(stime(this, `.doImmediateBonus: bs=${bs}`));
    if (bs == 'C') {
      player.gainCard();
      cb();
    } else if (bs == '%') {
      this.offerDiscoveryAction(false, cb)
    } else if (bs == 'F') {
      this.onlyFoundation = true;
      this.offerBuildAction(1, () => { this.onlyFoundation = false; cb() }, 'doImmediateBonus.onlyFoundation');
    } else if (bs == 'PT') {
      console.log(stime(this, `.doImmediateBonus: this.offerProdToken(cb)`));
      this.allowProdTokenPoolCB = cb;
      // TODO: activate panelReset/Done(cb)
      cb(); // temp
    } else if (bs == 'UT') {
      console.log(stime(this, `.doImmediateBonus: this.offerPTokenUpgrade(cb)`));
      // Generally a Faction has access to only one ProdToken, if so flip it.
      // Oxataya or anyone who controls Region where (for ex Circ) left a ProdToken may need to offer choice
      cb();
    } else if (matchv('E')) {
      player.coins += iv;
      cb();
    } else if (matchv('G')) {
      player.gems += iv;
      cb();
    } else if (matchv('R')) {
      this.offerRecruit(iv, cb)
    } else {
      debugger;
    }
  }

  /** set nRecruit, activate Buttons for Reset & Done --> cb() */
  offerRecruit(nRecruit: number, cb: CB) {
    const player = this.player;
    const panel = player.panel;
    const reset = {
      recruits: panel.recruits.map(rc => rc.value),
      coins: player.coins,
      gems: player.gems,
      cards: player.cards,
    }
    // TODO: setResetButton() --> all the recruit counters, coins, cards/gems
    panel.setDoneButton(`Done Recruit ${nRecruit}`, () => {
      panel.deactivateButtons();
      this.moveRecruitsToBase();
      cb();
    })
    panel.setResetButton(`Reset`, () => {
      const { recruits, coins, gems, cards } = reset;
      panel.recruits.forEach((rc, n) => rc.value = recruits[n]);
      player.coins = coins;
      player.gems = gems;
      panel.cardPanel.resetCards(cards);
      this.offerRecruit(nRecruit, cb);
    })
    panel.recruitPoints = nRecruit;
  }

  moveRecruitsToBase(player = this.player) {
    // move fighters from Panel to Base; TODO: (facId == 5) allow recruit to Stronghold
    const panel = player.panel;
    const nRecruit = panel.baseRecruitCounter.value;
    panel.baseTile.getFoT(player).addFighter(nRecruit);
    panel.baseRecruitCounter.value = 0;
    panel.recruitPoints = 0;  // unused RPs are lost.
  }

  offerRecruitLeader(cb: CB) {
    // Leader is dragable, just drop one on the BaseTile. then hit DoneButton
    // Pay gem(s) as necessary!
    cb();
  }

  offerUpgradeLeader(cb: CB) {
    //
    TP.upgradeLeaderCB = cb;
    this.leaders.forEach(ldr => {
      ldr.showLeaderCard();
    })
    cb();
  }

  /** Faction's turn to Move, with nMove movepoints */
  moveFaction(nMove = this.nPrimaryActionsIn('Move')) {
    const player = this.player, gamePlay = player.gamePlay;
    gamePlay.movePoints = nMove;
    gamePlay.movePlayer = player;
    const baseTile = player.panel.baseTile;
    baseTile.moveCounter.value = nMove;
    baseTile.moveCounter.visible = true;
    // set visibity on fot.moveIcon & fot.fighterIcon; set pre-Move state
    player.presence.forEach(fot => { fot.setFighterVis(); fot.setPreMove(); });

    console.log(stime(this, `.moveFaction(n=${nMove}): preFighters=`), player.presence.map(fot => fot.preFighters));
    baseTile.stage.update();
    // TODO: D&D stuff for MoveShape [8/12]
    // TODO: after 'done' find & clear all the MoveShape on all MapTile [8/12]
    // start() -> saveState(player, phase); state.restart() -> restore state(player, phase)
    // TODO: create "bridge" [srcTile, toRegion] with counter
    // TODO: more in chaos-tile.MoveShape
  }

  endMove() {
  }

  /** Faction/Leader actions at end of any Phase */
  endPhase(pName: PhaseName, cb: CB) {
    cb();
  }

  fighterStr (fot: FactionOnTile) {
    return fot.fighters;
  }
  leaderStr(fot: FactionOnTile) {
    return Math.sum(...fot.leaders.map(ldr => ldr.stats[0]));
  }
  buildingStr(fot: FactionOnTile) {
    return Math.sum(...fot.buildings.map(b => b.strength));
  }
  leaderAtk(fot: FactionOnTile) {
    return Math.sum(...fot.leaders.map(ldr => ldr.stats[1]));
  }
  leaderDef(fot: FactionOnTile) {
    return Math.sum(...fot.leaders.map(ldr => ldr.stats[2]));
  }

  // while computing Strength, also build a text block to explain the source
  /** sum of all  Strength components: Fighters, Leader(s), Rhyzu, Terrain/Faction effects */
  strengthInRegion(region: ChaosTile): [number, string] {
    const fot = region.hasFoT(this.facId);
    let str = 0, txt = '';
    if (fot) {
      const addValueTxt = (ds: number, src: string) => {
        str = str + ds;
        txt = (ds > 0) ? `${txt}${txt?'\n':''}${src} ${ds}` : txt;
      }
      addValueTxt(this.fighterStr (fot), 'Fighters:  ');
      addValueTxt(this.leaderStr  (fot), 'Leaders:  ');
      addValueTxt(this.buildingStr(fot), 'Buildings:');
    }
    return [str, txt];
  }

  attackInRegion(region: ChaosTile): [number, string] {
    const fot = region.hasFoT(this.facId);
    let str = 0, txt = '';
    const addValueTxt = (ds: number, src: string) => {
      str = str + ds;
      txt = (ds > 0) ? `${txt}${txt?'\n':''}${src} ${ds}` : txt;
    }
    if (fot) {
      addValueTxt(this.leaderAtk  (fot), 'Leaders:  ');
    }
    return [str, txt];
  }
  defenceInRegion(region: ChaosTile): [number, string] {
    const fot = region.hasFoT(this.facId);
    let str = 0, txt = '';
    const addValueTxt = (ds: number, src: string) => {
      str = str + ds;
      txt = (ds > 0) ? `${txt}${txt?'\n':''}${src} ${ds}` : txt;
    }
    if (fot) {
      addValueTxt(this.leaderDef  (fot), 'Leaders:  ');
    }
    return [str, txt];
  }

  /** resolve wounded opponents from Battle; AI to override to get Fame. */
  woundOtherFighters(n = 0, fot: FactionOnTile) {
    fot.addFighter(-n);
    fot.player.panel.woundedToRecruit(n);
  }
}

/** LegalMark for Dropship on Edge of Hex */
export class EdgeMark extends CircleShape {
  static colora = 'rgba(193, 161, 55, 0.75)'
  static colorb = 'rgba(193, 161, 55, 0.45)'

  edge!: HexPair;
  dirRot!: number;
  dropship: Dropship;

  /**
   * Create or clone an EdgeMark for given Dropship.
   * @param dropship -- if EdgeMark is supplied, clone it
   */
  constructor(dropship: Dropship | EdgeMark) {
    const em = dropship as EdgeMark;
    if (dropship instanceof EdgeMark) {
      dropship = em.dropship;
    }
    super(EdgeMark.colora, TP.hexRad * .4, '');
    if (em instanceof EdgeMark) {
      this.edge = em.edge;
      this.dirRot = em.dirRot;
    }
    this.dropship = dropship;
    this.visible = false;
  }
  override toString(): string {
    return `${this.constructor.name}:${this.edge[0].Aname}-${this.edge[1].Aname}`
  }

  set highlight(value: boolean) {
    this.paint(value ? EdgeMark.colora : EdgeMark.colorb);
  }

  /** show EdgeMark (LegalMark) on edge between given HexPair: */
  setOnEdge(edge: HexPair, dir: HexDir) {
    this.edge = edge;
    this.dirRot = H.dirRot[dir];
    this.dropship.placeOnEdge(...edge, this); // put on overCont (temporary)
    edge[0].mapCont.markCont.addChild(this);  // move EdgeMark to markCont
    this.visible = true;
  }

  isSameEdge([hex0, hex1]: HexPair) {
    const [te0, te1] = this.edge;
    return te0 == hex0 ? te1 == hex1 : te0 == hex1 ? te1 == hex0 : false;
  }

  isSameMark(that: EdgeMark) {
    return this.isSameEdge(that.edge);
  }
}

/** Dropship for Circadian Faction */
class Dropship extends ChaosMeeple {
  /** placement at start of Move phase; for MoveInPlay.reset() */
  fromEdge?: HexPair;
  /** current placement of Dropship */
  edge!: HexPair;
  /** EdgeMark on this.edge; set in placeLegalMarks */
  fromMark: EdgeMark;
  /** true when dropship is over an useable edge  */
  isOverMark = false;
  /** private slot, behind toMark */
  _toMark!: EdgeMark
  /** active EdgeMark, where dropship will drop */
  get toMark() { return this._toMark }
  set toMark(mark: EdgeMark) {
    this._toMark.highlight = false;
    this._toMark = mark;
    this._toMark.highlight = true;
    rotationAtPoint(this, mark.dirRot)
    // this.rotation = mark.dirRot;
  }
  /** a pool of EdgeMark; see EdgeMark.setOnEdge */
  edgeMarkPool: EdgeMark[]; // active/placed marks have (visible == true)


  constructor(Aname: string, player: Player) {
    super(Aname, player)
    const fillc = 'rgb(216, 173, 55)'; // off from player.color
    this.paint(fillc);
    // make 11 EdgeMarks for future use;
    this.edgeMarkPool = arrayN(11).map(i => new EdgeMark(this));
    this._toMark = this.fromMark = this.edgeMarkPool[0]; // initialize to any non-null EdgeMark
  }

  override makeShape(size?: number): Paintable {
    return new class DropshipShape extends PathShapeMeeple {
      override strokec = '';

      constructor(pColor?: string, radius = TP.meepleRad * .5, g0?: Graphics) {
        const fillc = C.WHITE;  // temp color; re-paint in Drophship constructor
        super({ fillc, scaleXY: radius, tilt: 90 })
      }
      static override pointAry = this.symmetricPoints(
        [0, -.77],
        [.2, -.8],
        [.1, -.65],
        [.1, .1],
        [.35, .2],
        [.1, .5],
        [0, .8],
      ) // narrrow image so it does not obscure FoT graphics
    }()
  }

  isOnHex(hex: Hex2) {
    return this.edge.includes(hex);
  }

  /** Tiles/Regions to which this dropship is adjacent */
  get adjacentTiles() {
    return this.edge?.map(hex => hex.ctile!) ?? [];  // ASSERT: edge is between 2 ChaosTile
  }

  strengthInRegion(region: ChaosTile): [number, string] {
    if (!this.adjacentTiles.includes(region)) return [0, '']; // not in region
    const str = (this.player.faction.attributes['tactical']?.upgraded ? 4 : 2)
    const txt = `Dropship: ${str}`;
    return [str, txt]
  }

  defenceInRegion(region: ChaosTile): [number, string] {
    if (!this.adjacentTiles.includes(region)) return [0, '']; // not in region
    const def = (this.player.faction.attributes['tactical']?.upgraded ? 2 : 1)
    const txt = `Dropship: ${def}`;
    return [def, txt]
  }

  // mostly for initial placement from placeBase; Table.dragStart() --> tile.moveTo(undefined)
  override moveTo(hex0?: Hex2, hex1?: Hex2): void {
    if (!hex0 || !hex1) return;          // if invoked from Table.dragStart()
    const map = hex0.map;
    if (map.findMtn(hex0, hex1)) {
      map.removeMtn(hex0, hex1);
      map.relink(hex0, hex1);    // replace links beneath Mtn on 2-player map (edge0->S->edge1)
    }
    // place Dropship, rotate to edge direction
    this.placeOnEdge(hex0, hex1);  // throw if not adjacent
    return;
  }

  /** place Dropship (or EdgeMark/LegalMark), rotate to edge direction */
  placeOnEdge(hex0: Hex2, hex1: Hex2, dObj: DisplayObject = this) {
    const mtnDir = () => {
      const mtn = hex0.map.findMtn(hex0, hex1); // may return Mountain(hex1, hex0)
      return mtn ? ((mtn.hex0 == hex0) ? mtn.dir : H.dirRev[mtn.dir]) : undefined;
    }
    const dir01 = hex0.findLinkHex(hex => (hex == hex1)) ?? mtnDir();
    if (!dir01) {
      throw(`placeOnEdge: hexes ${[hex0, hex1]} are not adjacent`);
    }
    dObj.rotation = (H.dirRot[dir01]);        // axial angle: edge is +/- 90 deg
    hex0.edgePoint(dir01, 1, dObj);           // set dObj (this Dropship) on edge [hex0, hex1]
    hex0.map.mapCont.overCont.addChild(dObj); // place on top of other tiles
    if (dObj instanceof Dropship) {
      dObj.edge =  [hex0, hex1];
      hex0.ctile?.getFoT(dObj.player).update(); // update stats
      hex1.ctile?.getFoT(dObj.player).update();
    }
  }

  get hasMoved() {
    return !!this.player.movesInPlay.find(mip => mip.isDropship);
  }

  resetDropship() {
    if (this.hasMoved) {
      this.placeOnEdge(...this.fromEdge!);
    }
  }

  // table.dragStart() {
  //   tile.cantBeMovedby(); tile.dragStart();
  //   table.markLegalHexes() --> tile.markLegal() { forEach(hex): --> tile.isLegalTarget(hex) && hex.setIsLegal}
  //   tile.moveTo(undef)}

  override isLegalTarget(toHex: Hex2, ctx?: DragContext) { return false }
  override markLegal(table: Table, setLegal?: (hex: IHex2) => void, ctx?: DragContext): void {}
  // markLegal never calls setLegal, so (ctx.nLegal == 0) but we don't care
  override noLegalTarget(ctx: DragContext): void {}

  placeLegalMarks() {
    let ndx = 0;      // next mark from edgeMarkPool
    this.edge.forEach(hex0 => {
      const map = hex0.map;
      map.adjacentToRowCol(hex0).forEach(({ hex: hex1, dir }) => {
        if (!hex1.ctile || hex1.ctile.isMtn || hex1.ctile.isBase) return;
        if (map.findMtn(hex0, hex1)) {};
        if (hex1 == this.edge[0]) return;  // skip [edge[1], edge[0]]
        const mark = this.edgeMarkPool[ndx++];
        mark.setOnEdge([hex0, hex1], dir)
        if (hex1 == this.edge[1]) {
          this.toMark = this.fromMark = mark; // EdgeMark @ [hex0, hex1]: highlight
        }
      })
    })
  }

  override cantBeMovedBy(player: Player, ctx: DragContext): string | boolean | undefined {
    if (player.facId !== 0) return "Not your Dropship";
    if (!(ctx.gameState.isPhase('Move') && this.player.hasMP))
        return `No move points: ${this.player.movesLeft} = ${this.gamePlay.movePoints} - ${this.player.movesInPlay.length}`;
    return undefined;
  }

  override dragStart(ctx: DragContext): void {
    this.isOverMark = true;
    super.dragStart(ctx); // no-op
    this.placeLegalMarks();
  }

  override dragFunc(hex: IHex2 | undefined, ctx: DragContext): void {
    const hexMap = ctx.gameState.gamePlay.table?.hexMap!;
    const sx = ctx.info.event.stageX, sy = ctx.info.event.stageY;
    const pm = hexMap.mapCont.markCont.globalToLocal(sx, sy);
    const mark = hexMap.mapCont.markCont.getObjectUnderPoint(pm.x, pm.y, 1) as EdgeMark | undefined;
    // update toMark when isOverMark changes:
    if (mark && !this.isOverMark) {
      this.toMark = mark;
    } else if (!mark && this.isOverMark) {
      this.toMark = this.fromMark;
    }
    this.isOverMark = !!mark;
  }

  // Note: targetHex == ctx.targetHex;
  // Dropship ignores targetHex and uses isOverMark ? toMark : fromMark;
  override dropFunc(targetHex: Hex2, ctx: DragContext): void {
    const toMark = this.toMark;
    // if preemptive drop then maybe !toMark.visible
    if (toMark.visible) {
      if (!toMark.isSameEdge(this.edge)) {
        if (!this.hasMoved) {
          this.fromEdge = this.edge;  // record location before FIRST MoveOfShip for this turn.
        }
        this.player.newMoveOfShip(this.fromMark, toMark);
      }
      this.edge = toMark.edge;
    }
    this.placeOnEdge(...this.edge);
    this.edgeMarkPool.forEach(m => m.visible = false);
  }
}


export class Circadian extends Faction {

  dropship: Dropship;

  constructor(facId: FactionId, player: Player) {
    super(facId, player); player.facName
    this.dropship  = new Dropship(`DropShip`, this.player);
  }

  override allHarvestTiles(): ChaosTile[] {
    const htiles = super.allHarvestTiles();
    // if both dropship adjacent tiles are not in htiles:
    // add listener to each that will disable the other (or both) when either is clicked
    const special = this.dropship.adjacentTiles.filter(tile => !htiles.includes(tile))
    if (special.length == 2) {
      // set this click listener *before* the listener set by super.offerHarvestActions
      // _dispatchEvent gets arr = _listeners[type].slice() *before* we set _listeners[type] = null
      const disable = () => special.forEach(tile => {
        tile.prodToken.baseShape.activate(false, true, false);
        tile.prodToken.baseShape.removeAllEventListeners(S.click); // un-invoked one-shot listeners
      });
      special.forEach(tile => tile.prodToken.baseShape.on(S.click, disable, this, true))
    }
    return [...htiles, ...special];
  }

  // block Circadian Base from all adjacent tiles: (cosmetic; Circadian 'Base' is not accessible)
  // Circadian DropShip parks on an edge between Regions;
  // Circadian Base has TeleGraphic tunnels to each adjacent Region of DropShip.
  // During 'Move' phase, can load or unload dropship with a movepoint & MoveInPlay. (bi-directional ?!)
  // At end of 'Move' phase, eject Leader/Fighters with MoveInPlay on each tunnel.
  override afterPlaceBase(baseHex: Hex2, adjRegions: HexPair): void {
    baseHex.forEachLinkHex(hex => !hex.ctile?.isMtn && baseHex.map.placeMtn(baseHex, hex))
    this.dropship.moveTo(...adjRegions);
  }

  override pins(fot: FactionOnTile) {
    const renzo = Leader.allLeadersByName.get('Renzo')!, rup = renzo && renzo.upgraded;
    const rpins = (!fot.leaders.includes(renzo) ? 0 : rup ? 4 : 2); // +1 implicitly include
    return super.pins(fot) + rpins;
  }

  override numPinned(tile: ChaosTile): number {
  // Leaders are pinned 1:1 except Renzo is 3:1 or 5:1
    return Math.floor(super.numPinned(tile) / 2);   // approximate, Leaders pin differently, esp Renzo
  }

  override fighterStr(fot: FactionOnTile) {
    return fot.fighters * (this.attributes['militarized']?.upgraded ? 3 : 2);
  }

  override strengthInRegion(region: ChaosTile): [number, string] {
    const [str, txt] = super.strengthInRegion(region)
    const [dstr, dtxt] = this.dropship.strengthInRegion(region)
    return dstr ? [str + dstr, `${txt}\n${dtxt}`] : [str, txt];
  }

  override defenceInRegion(region: ChaosTile): [number, string] {
    const [str, txt] = super.defenceInRegion(region)
    const [dstr, dtxt] = this.dropship.defenceInRegion(region)
    return dstr ? [str + dstr, `${txt}\n${dtxt}`] : [str, txt];
  }

  dropButton: UtilButton = new UtilButton('Dropship\nEmpty', { bgColor: this.player.color, fontSize: 10, strokec: C.BLACK, ss: 2 });
  setDropButton() {
    const baseTile = this.player.panel.baseTile, button = this.dropButton;
    const { x, y } = baseTile, r = baseTile.radius;
    // const cont = baseTile.hex!.map.mapCont.overCont;
    // baseTile.parent.localToLocal(x, y + r/2, cont, button);
    button.y = r * 0.5;
    baseTile.addChild(button);
    button.removeAllEventListeners();
    button.on(S.click, this.emptyTheDropship, this, true);
    button.activate(true, true, true);
  }
  /** Circadian Move is done when the dropship is empty (as empty as it can be) */
  emptyTheDropshipCB!: CB;

  // TODO: allow Move INTO/ Dropship() !!
  // similar to GameState.DeployLeaders & Fighters
  /**
   *
   * @param evt Either the event when button is clicked OR a callback to invoke when button is clicked.
   * @returns true
   */
  emptyTheDropship(evt: CB | Object) {
    const plyr = this.player, baseTile = plyr.panel.baseTile;
    const { leaders, fighters } = baseTile.getFoT(plyr);
    if (leaders.length > 0 || fighters > 0) {
      // TODO: (leader.length > 0) if both edge regions have a leader, do not continue
      plyr.faction.moveFaction(2); // move Fighters to 2 dropship.edges
      plyr.presence.forEach(fot => { fot.setFighterVis(fot.tile == baseTile); fot.setPreMove(); });
      this.dropship.edge?.forEach(hex => {
        plyr.newMoveInPlay(baseTile, hex.ctile!); // DeployLeaders & Fighters
      });
      this.setDropButton();
    } else {
      this.dropButton.activate(false);
      this.player.gamePlay.endMoveFaction();  // remove the moveInPlay graphics
      this.emptyTheDropshipCB?.();  // TODO: ensure some callback is supplied
    }
    if (typeof evt == 'function') {
      this.emptyTheDropshipCB = evt as CB;
    }
    return true;   // indicates faction IS Circadian, and CB will (or has been) be invoked
  }

  override endMove() {
    // remove Telegraphics created for emptyTheDropship:
    const fot = this.player.panel.baseTile.getFoT(this.player);
    const tgs = (fot.tile as SwampTile).teleGraphics;
    tgs && tgs.forEach(tg => tg.erase());
  }

  override endPhase(pName: PhaseName, cb: CB) {
    // Recruit - Akira: spend 1/0 Energy to gain a Gem
    cb();
  }
}

class AI extends Faction {

}
class Zcharo extends Faction {
  up_rc?: ResearchCell;  // deactivate this cell

  override researchCellOfPhase(pName: PricePhase): ResearchCell {
    return this.up_rc ?? super.researchCellOfPhase(pName);
  }

  // TODO: fix -- Discovery, use uplevel -> Harvest sets aux-harvest!
  // offerDiscoveryAction(true, ..) ??

  override offerPrimaryAndAux(pName: PricePhase, activate = true): void {
    const { phaseRow, level } = this.researchLevelOfPhase[pName];
    const myPrice = this.player.gamePlay.gameState.priceToken(pName)?.player == this.player;
    // upLevelForZcharo == 'ask' if 2P and not yet used.
    if (activate && myPrice && (level < phaseRow.length - 1) && !!TP.upLevelForZcharo) {
        const normal = () => {
          TP.upLevelForZcharo = 'use';   // second time with 2P: just use it
          super.offerPrimaryAndAux(pName, activate);
        };
        const uplevel = () => {
          TP.upLevelForZcharo = '';  // use or ask only once per round
          this.up_rc = phaseRow[level + 1];
          this.up_rc.activateForAction(this, () => {}, () => {} );
        }
      if (TP.upLevelForZcharo == 'use') {
        uplevel();
      } else {
        this.player.gamePlay.gameState.isAutoPhase() ? normal() :
        this.player.panel.popupChoice('Uplevel', 'Normal', uplevel, normal, 'Use up-level Research?')
      }
    } else {
      super.offerPrimaryAndAux(pName, activate);
      this.up_rc = undefined;
    }
  }

  override strengthInRegion(region: ChaosTile) {
    const [str, txt] = super.strengthInRegion(region)
    const res = (region.isPlains) ? (this.attributes['resilient']?.upgraded ? 2 : 1) : 0;
    const txr = (region.isPlains) ? `${txt}\non Plains: ${res}` : txt;
    return [str+res, txr] as [number, string];
  }

  override endPhase(pName: PhaseName, cb: CB) {
    // Harvest - Zucalah: 1/0 Energy to gain TacticsCard
    cb();
  }
}

export class Leyrien extends Faction {

  mcCont!: NamedContainer;
  miCont!: NamedContainer;

  override factionPanel(panel: Panel): void {
    // row for Combat Morale, row for Income(Fame) Morale
    const wh = panel.wh, col = 8, rowc = 6, rowi = rowc+1, w = 5 * wh * .9;
    panel.addIconStripe(col, rowc, w, 'Combat');
    panel.addIconStripe(col, rowi, w, 'Income');

    const mcCont = this.mcCont = new NamedContainer('MoraleStr'); // Combat
    const miCont = this.miCont = new NamedContainer('MoraleFame'); // Income
    mcCont.y = (rowc+.55) * wh; miCont.y = (rowi+.55) * wh;
    mcCont.x = (col +1.5) * wh; miCont.x = (col +1.5) * wh;
    panel.addChild(this.mcCont, this.miCont);

    const baseSize = TP.meepleRad * .45;
    arrayN(8).forEach((c, i) => {
      const moralToken = new Morale(`Morale`, this.player);
      moralToken.sendHome(); // --> placeMoraleOnPanel
      const mbs = new NamedContainer('moraleBase');  // new MoraleBase(moralToken)
      mbs.addChild(moralToken.makeShape(baseSize));
      mbs.addChild(new CenterText(`${moralToken.onPanel}+${i==1?2:1}`, baseSize*.45))
      mbs.x = moralToken.x; moralToken.y = moralToken.y;
      moralToken.parent.addChildAt(mbs, 0);  // slide mb underneath all the moraleToken.
    });
  }

  // need array of [4] for each; D&D to place on Tile; keep balanced.
  moraleStr:  Morale[] = [];     // push 4 Morale
  moraleFame: Morale[] = [];     // push 4 Morale
  get moraleIncome() { return [5, 3, 2, 1, 0][this.moraleFame.length] }
  get moraleCombat() { return 4 - this.moraleStr.length }


  /**
   * Morale.sendHome()
   * @param moraleToken
   * @param auto 'str' | 'fame' | '' (choose)
   */
  placeMoraleOnPanel(moraleToken: Morale, auto = 'str' as 'str' | 'fame' | '') {
    const ms = this.moraleStr, mf = this.moraleFame;
    const place = (str: 'str' | 'fame' | '') => {
      moraleToken.onPanel = str;
      const ma = (str == 'str') ? ms : mf;
      const cont = (str == 'str') ? this.mcCont : this.miCont;
      ma.push(moraleToken); cont.addChild(moraleToken);
      moraleToken.x = (4 - ma.length) * this.player.panel.wh;
      moraleToken.y = 0;
      cont.stage.update();
    }

    moraleToken.onPanel = '';
    // include cb if necessary:
    const lcs = () => { place('str') }, rif = () => { place('fame') };
    (ms.length < mf.length) ? lcs() : (ms.length > mf.length) ? rif ()
      : (auto == 'str') ? lcs() : (auto == 'fame') ? rif()
      : this.player.panel.popupChoice('strength', 'fame', lcs, rif, 'Choose to Cover:')
    return moraleToken.onPanel;
  }

  removeFromStripe(moraleToken: Morale, ma: Morale[]) {
    const rm = removeEltFromArray(moraleToken, ma);
    if (rm.length > 0) ma.forEach((moraleToken, len) => {
      moraleToken.x = (3 - len) * this.player.panel.wh;
    })
  }

  // cleanup TeleGraphics
  // TODO: Veylac can make a free move!
  // TODO: Rylach boost Morale if on Plains or Cliffs
  // Note: Ivi may end movement with another Leader
  override endMove() {
    this.player.fotPresence.forEach(fot => {
      // Leyrien: for each potential fHex.ctile, remove & delete any TeleGraphics
      const tgs = (fot.tile as SwampTile).teleGraphics;
      tgs && tgs.forEach(tg => tg.erase());
    })
  }

  override strengthInRegion(region: ChaosTile): [number, string] {
    const [str, txt] = super.strengthInRegion(region)
    const hasMor = (region.special?.isA('Morale'));
    const mor = hasMor ? this.moraleCombat : 0;
    const txm = hasMor ? `${txt}\nMorale: ${mor}` : txt;
    return [str + mor, txm] as [number, string];
  }
}

class Jrayek extends Faction {

  override strengthInRegion(region: ChaosTile): [number, string] {
    const [str, txt] = super.attackInRegion(region);
    if (region.isCliffs) {
      const cs = this.attributes['hostile']?.upgraded ? 4 : 2;
      return [str + cs, `${txt}\nCliffs`];
    }
    return [str, txt];
  }

  override attackInRegion(region: ChaosTile): [number, string] {
    const [atk, txt] = super.attackInRegion(region);
    const bldgs = region.hasFoT(this.facId)?.buildings;
    if (bldgs?.find(bldg => (bldg.player.facId == this.facId) && (bldg instanceof Stronghold))) {
      return [atk + 2, `${txt}\nStronghold`];
    }
    return [atk, txt];
  }

  override defenceInRegion(region: ChaosTile): [number, string] {
    const [def, txt] = super.defenceInRegion(region);
    const bldgs = region.hasFoT(this.facId)?.buildings;
    if (bldgs?.find(bldg => (bldg.player.facId == this.facId) && (bldg instanceof Stronghold))) {
      return [def + 1, `${txt}\nStronghold`];
    }
    return [def, txt];
  }

  // fortified.upgraded: each of my bldgs pins 1
  override pins(fot: FactionOnTile) {
    if (!this.attributes['fortified']?.upgraded) return super.pins(fot);
    const blds = fot.buildings.filter(bldg => (bldg.player.facId == this.facId)
      && ((bldg instanceof Outpost) || (bldg instanceof Stronghold)))
    return super.pins(fot) + blds.length;
  }

  // fortified.!upgraded: each of their bldgs pins 2
  override numPinned(tile: ChaosTile): number {
    if (this.attributes['fortified']?.upgraded) return super.numPinned(tile);
    const fots = tile.factionsPresent.filter(fot => fot.facId !== this.facId)
    const blds = fots.flatMap(fot => fot.buildings.filter(bldg => (bldg.player.facId !== this.facId)
      && ((bldg instanceof Outpost) || (bldg instanceof Stronghold))));
    return super.numPinned(tile) + blds.length * 2;
  }

  override endPhase(pName: PhaseName, cb: CB) {
    // Income = Ikryla: gain TacticsCard or Gem if in a Relic Region
    cb();
  }
}

class Oxataya extends Faction {

  // block Oxataya from any adjacent Lake:
  override afterPlaceBase(baseHex: Hex2, adjRegions: HexPair): void {
    baseHex.forEachLinkHex(hex => !!hex.ctile?.isLake && baseHex.map.placeMtn(baseHex, hex))
  }
  // Note: Onari moving off Lakes is a free move

  override endPhase(pName: PhaseName, cb: CB) {
    // Recruit - Xanya gets a Free Move; without/with Fighters
    cb();
  }
}

class Neutral extends Faction {}


/** alist of each Faction Constructor */
const factionsCbyName: Record<FactionName, Constructor<Faction>> = {
  Circadian: Circadian, AI: AI, Zcharo: Zcharo, Leyrien: Leyrien, Jrayek: Jrayek, Oxataya: Oxataya,
  Neutral: Neutral
} as const;

