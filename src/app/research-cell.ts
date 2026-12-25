import { C, F, S, stime, type WH, type XYWH } from "@thegraid/common-lib";
import { CenterText, NamedContainer, RectShape, UtilButton, type DragInfo, type Paintable, type TextInRectOptions } from "@thegraid/easeljs-lib";
import type { DisplayObject } from "@thegraid/easeljs-module";
import type { HasDragger } from "@thegraid/hexlib";
import { type Faction } from "./factions";
import { gemlockIcon } from "./functions";
import { type PriceToken } from "./meeples";
import type { Player } from "./player";
import { CO, pricePhases, TP, type CB, type PricePhase } from "./table-params";


// %, Energy, Gem, Card, Build, Recruit, Leader, Harvest, Move,
// Upgrade(leader), Attribute(upgrade), Token(place), Flip(token)
// Primary:  %    B     E+H   R    M+C
// Auxilly: E:G, E:B | C, E:G, E:L, E:U,
// Immedia: E2 | G1, E3 | C, E4 | G2; F | C, T, F, G1 | C, E3, R2 | C
export type ResSpec = [ P: string, A: string, I?: string, gl?: boolean ];  // tuple; Default: ResSpecs[4].I = -G;
export type ResSpecs = ResSpec[];
export type ResGrid = Record<PricePhase, ResSpecs>;
export const ResGrid: ResGrid = {
  Discovery:   [['%', 'G2:%'], ['%', 'G2:%', 'E2 | G1' ], ['%', 'G1:%', 'E3 | C' ], ['%', 'G1:%', 'E4 | G2' ], ['% %', 'G1:C', 'C' ]],
  Build:       [['B', 'E4:B'], ['B', 'E3:B', 'F | C'], ['B B', 'E4:B'], ['B B', 'E3:B', 'F | C'], ['B B B', 'E2:C']],
  Harvest:[['E4_H1', 'E2:G1'], ['E5_H2', 'E2:G1'], ['E6_H2', 'E2:G1', 'PT'], ['E7_H3', 'E2:G1'], ['E9_H3', 'E4:G2', 'UT']],
  Recruit:     [['R2', 'E4:L'], ['R4', 'E5:L'], ['R5', 'E4:L', 'G1 | C'], ['R7', 'E4:L'], ['R9', 'E3:L', 'E3']],
  Move:        [['M2', 'E5:U'], ['M3', 'E5:U'], ['M4', 'E4:U', '', true], ['M5', 'E4:U', 'R2 | C'], ['M6', 'E4:U']],
}

/** RectShape that appears on ResearchCell to indicate its level in the given phaseRow */
export class ResearchLevel extends RectShape {
  _level = 0;
  get level() { return this._level }
  set level(level: number) {
    this._level = level;
    // set location within ResearchCell:
    const { width, height } = this.getBounds()
    this.x = (this.faction.player.index - (TP.numPlayers-1)/2) * width;
    this.y = - height * .5;
    this.phaseRow[level].addChild(this); // phaseRow contains ResearchCell
  }

  // pricePhases.forEach(pName) => pAPL[pName] = ResGrid[pName].map((rs, n) => new ResearchCell(pNmae, n, rs).matchv().pv)
  static phaseActionsPerLevel: Record<PricePhase, number[]> = {
    Discovery: [1, 1, 1, 1, 2],
    Build:     [1, 1, 2, 2, 3],
    Harvest:   [1, 2, 2, 3, 3], //<-- hv, not pv
    Recruit:   [2, 4, 5, 7, 9],
    Move:      [2, 3, 4, 5, 6],
  }

  get researchCell() { return this.phaseRow[this.level] }
  get nPrimaryActions() {
    return ResearchLevel.phaseActionsPerLevel[this.pricePhase][this.level]
  }

  constructor(public faction: Faction, public phaseRow: ResearchCell[], public pricePhase: PricePhase, level = 0) {
    const dx = TP.hexRad * .9/5-2, dy = dx;
    super({ x: -dx/2, y: -dy/2, w: dx, h: dy });
    this.level = level;    // place in ResearchCell per level
    this.makeDragable(faction.player.gamePlay.table); // maybe not (cheat and fix)
    this.paint(faction.player.color);
  }

  makeDragable(table: HasDragger) {
    table.dragger.makeDragable(this, this, this.dragFunc, this.dropFunc)
  }
  override_makeShape(size?: number): Paintable {
    const dx = TP.hexRad * .9/5-2, dy = dx;
    return new RectShape({ x: -dx/2, y: -dy/2, w: dx, h: dy })
  }

  dragFunc(dispObj: DisplayObject, info?: DragInfo): void {
  }
  // for manual patching
  // dispObj is 'this' ResearchLevel
  dropFunc(dispObj: DisplayObject, info?: DragInfo): void {
    if (!info) { debugger; return }
    // Assert dispObj == this (unless it is a Container(this)...)
    const parent = info.srcCont.parent; // ResLines Container of all ResearchCells
    const pt = dispObj.parent.localToLocal(dispObj.x, dispObj.y, parent); // srcCont = RCPhase_n --> ResLines
    const objs = parent.getObjectsUnderPoint(pt.x, pt.y, 1).filter(obj => obj !=dispObj);
    const rect = objs.find(obj => this.phaseRow.includes(obj.parent as ResearchCell));
    const cell = rect?.parent as ResearchCell | undefined;
    this.level = cell?.level ?? this.level;  // ResearchCell.addChild(this)
  }

}

/** Container of Primary, Immediate, Auxillary Icons, and whichever [ResearchLevel of Faction]s */
export class ResearchCell extends NamedContainer {
  pName: PricePhase;
  level = 0;       // 0 -- 4; indicates column in neutal panel AND nPrimaryActions

  ps: string;      // primary
  as: string;      // auxilliary
  is?: string;     // immediate (middle row)

  fs = 10;         // fontsize
  font: string;    // fontSpec

  gemlock = false; // true if gemLock req'd to achieve
  gemlockIcon?: DisplayObject;

  pButton: RC_Button;
  iButton: RC_Button;
  aButton: RC_Button;

  constructor(pName: PricePhase, level: number, spec: ResSpec, public wh: WH = { width: TP.hexRad * .8, height: TP.hexRad*1 }) {
    super(`RC${pName}_${level}`);
    this.pName = pName;
    this.level = level;
    const [p, a, i, gl] = spec; // primary, auxiallary, immediate, gemlock
    this.ps = p;
    this.as = a;
    this.is = i;

    const fs = this.fs = Math.round(this.wh.height*.2);  // fontSize
    this.font = F.fontSpec(fs); // TODO: font family & weight

    const w = this.wh.width, h = this.wh.height;
    const box = new RectShape({ x: -w/2, y: -w/2, w, h }, CO.dmauve); // dark...
    this.addChild(box);
    this.fillBox();
    if (gl) {
      this.gemlock = true;
      const gl = this.gemlockIcon = gemlockIcon(-.55 * wh.width, .15 * wh.height);
      this.addChild(gl)
    }
    const opts: TextInRectOptions = {}
    this.pButton = this.makeButton({ x: -fs*.4, w: w * .6, h: fs*.7, y: + fs * .3 - h * .5 });
    this.iButton = this.makeButton({ x: -fs*.4, w: w * .6, h: fs*.7, y: + fs * .3 + h * .0 });
    this.aButton = this.makeButton({ x: -fs*.4, w: w * .6, h: fs*.5, y: - fs * 1. + h * .5 });
    this.addChild(this.pButton, this.iButton, this.aButton);
  }

  // Faction needs to do this, consulting faction.researchLevelOfPhase
  // pa (row-phase), a (row-phase)
  // first light them both; pay priceToken; (a-> are you sure?)
  // then light only aux (); pay to bank;
  // pcb: after_primary; acb=after_aux
  // TODO: confirm ability to pay before activating?
  /**
   *
   * @param faction
   * @param pcb primary callback; defined if primary is to be enabled
   * @param acb aux callback; defined iff auxillary is to be enabled
   */
  activateForAction(faction: Faction, pcb?: CB, acb?: CB) {
    const panel = faction.player.gamePlay.table.neutralPanel; // faction.player.panel;
    // console.log(stime(this, `.activateForAction(${this.pName}):`), !!pcb, !!acb, faction.name);
    if (pcb) {
      this.pButton.on(S.click, () => {
        this.pButton.activate(false);
        this.primary(faction, pcb);
      }, this, true)
      const cost = this.primaryCost(faction);
      const activateX = faction.player.canPayEnergy(cost) || 'x';
      this.pButton.activate(activateX);
    } else {
      this.pButton.activate(false);
    }
    if (acb) {
      this.aButton.on(S.click, (evt) => {
        TP.aButtonEvent = evt;
        if (this.pButton.isActive) {
          panel.areYouSure(`Skip primary action?`, () => {
            this.pButton.activate(false);
            this.auxillary(faction, acb);
          }, () => {
            this.activateForAction(faction);             // disable both
            this.activateForAction(faction, pcb, acb);   // reenable both
          });
        } else {
          this.auxillary(faction, acb);
        }
      }, this, true);
      const cost = this.primaryCost(faction); // TODO: Discovery has Gem cost! [aux cost changes if % -> Discovery!]
      const activateX = faction.player.canPayEnergy(cost) || 'x';
      this.aButton.activate(activateX);
    } else {
      this.aButton.activate(false);
    }
  }

  // i (%-action, disc-phase); Advance a Token, gemLock, iBonus
  /** enable iButton; click -> set faction to selected level
   * @param activate [true] to enable iButton -> immediate() -> cb(); false to deactivate iButton.
   */
  activateForDiscovery(faction: Faction, activate = true, cb: () => void) {
    if (activate) {
      // TODO: stash state of pButton & aButton while selecting iButton;
      // cb should restore or recompute aButton
      this.iButton.on(S.click, () => this.immediate(faction, cb), this, true); // once!
    }
    this.iButton.activate(activate);
  }

  primaryCost(faction: Faction) {
    const pt = this.getPriceToken(faction);
    return (pt.facId == faction.facId) ? 0 : pt.vid;
  }

  payPrimaryCost(pt: PriceToken, player: Player) {
    const gamePlay = pt.gamePlay;
    // pay for action
    const [toFac, toBank, toLeft, toRight] = pt.vdist;
    if (toLeft !== undefined || toRight !== undefined) {
      const lNdx = gamePlay.gameState.nextNdx(+1), lplyr = gamePlay.allPlayers[lNdx];
      const rNdx = gamePlay.gameState.nextNdx(-1), rplyr = gamePlay.allPlayers[rNdx];
      player.payEnergy(toLeft, lplyr);
      player.payEnergy(toRight, rplyr);
    }
    player.payEnergy(toFac, gamePlay.playerByFacId(pt.facId));
    player.payEnergy(toBank);
  }
  /** @return tokenOnPhase[pName] */
  getPriceToken(faction: Faction) {
    return faction.player.gamePlay.gameState.priceToken(this.pName)!;
  }
  // p: '%'|'B'|'E'|'R'|'M'
  matchv(ps = this.ps, p = ps.substring(0, 1) as '%'|'B'|'E'|'R'|'M') {
    // % B E H R M
    let hv = 0;
    const match = ps.match(`${p}(\\d)?(_H(\\d))?`); // (p)_H(hv)
    if (!match) return { p, pv: 0, hv };  // never; indicates string/config error
    const np = ps.split(' ').length;
    const pv = Number.parseInt(match[1] ?? `${np}`); // repetions of p: 'M3' or 'B B B'
    if (Number.isNaN(pv)) debugger;
    hv = (match[3] !== undefined) ? Number.parseInt(match[3]) : 1; // assert: (bv > 1) only if (b == 'G')
    if (Number.isNaN(hv)) debugger;
    return { p, pv, hv };
  }

  /** Do primary action for this phase at this level; pay Bank/Pricer */
  primary(faction: Faction, cb: CB = () => {}) {
    this.pButton.activate(false); // redundant? see above: activateForAction
    const player = faction.player;
    const pt = this.getPriceToken(faction);
    console.log(stime(this, `.primary(${faction.name}) ${this.pName}: ${this.ps}`));
    // pt.facId gets the primary action for free:
    const cost = this.primaryCost(faction);
    if (cost > 0) {
      if (cost > player.coins) {
        console.log(stime(this, `.primary: unable to pay (${pt.vid} > ${player.coins})`))
        this.aButton.activate(false);
        return; // unable to pay
      }
      this.payPrimaryCost(pt, player)
    }
    // % B E H R M
    const { p, pv, hv } = this.matchv();
    switch (p) {
      case '%': {
        let pvv = pv;
        const pvcb = () => {
          if (pvv-- > 0) {
            faction.offerDiscoveryAction(true, pvcb); // TODO: set Panel Buttons (ex: use only 1 of 2 Discovery)
          } else {
            cb();
          }
        }
        return pvcb();
      }
      case 'B': {
        return faction.offerBuildAction(pv, cb, 'primary'); // Build: pv actions; TODO; check Foundation placement
      }
      case 'E': {
        player.coins += pv;                   // Harvest: pv Energy & hv actions
        return faction.offerHarvestActions(hv, cb);
      }
      case 'R': {
        return faction.offerRecruit(pv, cb);  // Recruit: pv Recruits
      }
      case 'M': {
        return faction.moveFaction(pv);       // Move: pv movePoints;
      }
    }
  }

  /** advance ResearchLevel, apply Bonus; pay gemLock */
  immediate(faction: Faction, cb: CB = () => {}) {
    if (this.gemlock) {
      if (!faction.player.payGemlock()) return;
      // Assert: player will eventually choose coins or Gem.
    }
    faction.researchLevelOfPhase[this.pName].level = this.level;  // RL is moved!
    this.iButton.activate(false);
    // check for immediate bonus:
    if (this.is) {
      const bs = this.is;
      if (bs.includes(' | ')) {
        const [lb, rb] = bs.split(' | ');
        const lf = () => faction.doImmediateBonus(lb, cb)
        const rf = () => faction.doImmediateBonus(rb, cb)
        faction.player.gamePlay.neutralPlayer.panel.popupChoice(lb, rb, lf, rf)
      } else {
        faction.doImmediateBonus(this.is, cb);
      }
    } else {
      cb();   // outer caller can clean up.
    }
    this.stage.update();
  }

  // TODO: exception for Oxataya (TODO: only once when 2-player; allow choice)
  /** aButton.onClick: try pay Bank & do aux action
   * @param acb -- generally a NOOP: () => {}; terminate using table.doneButton(phaseName)
   */
  auxillary(faction: Faction, acb: () => void = () => {}) {
    const player = faction.player;
    const pt = this.getPriceToken(faction);
    const maybeFree = !!TP.freeAuxForOxataya && (faction.facId == 5) && (pt.facId == 5);

    // use match to determine cost(c) and benefit(b)
    let match: RegExpMatchArray | null, cv!: number, bv!: number;
    const matchv = (c: 'E'|'G', b: '%'|'G'|'C'|'B'|'L'|'U') => {
      match = this.as.match(`${c}(\\d):${b}(\\d)?`); // cost : benefit
      if (!match) return;
      cv = Number.parseInt(match[1])
      if (Number.isNaN(cv)) debugger;
      bv = (match[2] !== undefined) ? Number.parseInt(match[2]) : 1; // assert: (bv > 1) only if (b == 'G')
      if (Number.isNaN(bv)) debugger;
      return cv;
    }
    const npcb = (v?: any) => {
      console.log(stime(this, `.aux: ${this.as} no pay! ${v}`), faction.name);
      acb();
    }
    const payForAux = (payEnergy: boolean, aux: () => void) => {
      const normal = () => {
        if (payEnergy ? player.payEnergy(cv) : player.payGems(cv)) {
          aux();
        } else {
          npcb(cv);
        }
      }
      if (maybeFree) {
        const free = () => { TP.freeAuxForOxataya = ''; aux() }  // only once per round
        if (TP.freeAuxForOxataya == 'ask') {
          player.panel.popupChoice('Yes', 'No', free, normal, `Use free Auxillary action?`)
        } else {
          free();
        }
      } else {
        normal()
      }
    }
    this.aButton.activate(false);
    // parse as; do it;
    console.log(stime(this, `.auxillary: as=${this.as}`));
    if (matchv('G', '%')) {       // Discovery
      payForAux(false, () => faction.offerDiscoveryAction(false, acb))

    } else if (matchv('G', 'C')) {  // Discovey @ 4
      payForAux(false, () => { player.gainCard(); acb() });

    } else if (matchv('E', 'B')) { // Aux Build
      payForAux(true, () => faction.offerBuildAction(1, acb, 'auxillary'))

    } else if (matchv('E', 'C')) {  // Aux Discovery | Build @ level 4
      payForAux(true, () => { player.gainCard(); acb() })

    } else if (matchv('E', 'G')) {  // Aux Harvest En:Gm
      payForAux(true, () => { player.gems += bv; acb() })

    } else if (matchv('E', 'L')) {  // Aux Recruit
      payForAux(true, () => faction.offerRecruitLeader(acb));

    } else if (matchv ('E', 'U')) { // Aux Move
      payForAux(true, () => faction.offerUpgradeLeader(acb));
    }
  }

  makeButton(xywh: XYWH) {
    // use UtilButton, but tweak the borders to get the desired size. (see also LeaderIcon: TextInBox)
    const { x, y, w, h } = xywh;
    const button = new RC_Button('', { bgColor: 'white', fontSize: 1, border: [w/2, w/2, h/2, h/2] })
    button.x = x; button.y = y;
    return button;
  }
  addText(str: string, dy = 0) {
    const txt = new CenterText(str, this.font, C.white);
    txt.y = dy;
    this.addChild(txt);
    return txt;
  }
  fillBox() {
    const mdy = -.33 * this.wh.height;
    const pdy = +.4 * this.wh.height;
    const l0 = this.addText(this.ps, mdy)
    const l3 = this.addText(this.as, pdy)
    if (this.is) {
      const mlh = l3.getMeasuredLineHeight();
      this.addText(this.is, pdy - mlh * 1.2)
    }
  }


  arrive() {
    // detect and do from this.is
  }

  prime() {
    // detect and do from this.ps
  }

  aux() {
    // detect and do from this.as
  }
}

export class RC_Button extends UtilButton {
  bgColor0 = 'rgba(200, 200, 200, 0.3)';
  bgColorX = 'rgba(240, 3, 3, 0.43)';
  // activate('x') uses alternate color
  override activate(active?: (boolean | 'x'), vis?: boolean, update?: boolean): this {
    this.paint((active == 'x') ? this.bgColorX : this.bgColor0);
    super.activate(!!active, vis, update);
    if (!active) this.removeAllEventListeners(S.click);
    return this;
  }
}
