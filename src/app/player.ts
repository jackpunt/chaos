import { arrayN, C, Constructor, permute, removeEltFromArray, S, stime } from "@thegraid/common-lib";
import { AliasLoader, CenterText, CircleShape, DropdownButton, DropdownChoice, NamedContainer, PathShape, RectShape, TextInRect, UtilButton, type ChoiceItem, type DropdownItem, type DropdownStyle, type Paintable } from "@thegraid/easeljs-lib";
import type { Container, DisplayObject, MouseEvent } from "@thegraid/easeljs-module";
import { Bitmap, Graphics, Rectangle, Shape } from "@thegraid/easeljs-module";
import { H, LegalMark, newPlanner, NumCounter, Player as PlayerLib, PlayerPanel, TP, type HexDir, type IHex2, type MapCont } from "@thegraid/hexlib";
import { CardShape } from "./card-shape";
import { ChaosHex2 as Hex2, HexMap2 } from "./chaos-hex";
import { type ChaosTable, type ChaosTable as Table } from "./chaos-table";
import { BaseTile, ChaosTile, FighterCounter, LeaderTile, PairTarget, type BONUS, type FactionOnTile, type HARVEST, type HexPair } from "./chaos-tile";
import { EdgeMark, Faction, factionColors, factionNeutral, type FactionId, type FactionName } from "./factions";
import { BgFound, Foundation } from "./foundation";
import { bonusIcon, dist, pentagon, pointsAtDistance } from "./functions";
import { type Battle, type GamePlay, type Wheel } from "./game-play";
import { type BattleFoTs, type PlayerId } from "./game-state";
import { baseProdTokenIds, buildingCbyName, ChaosBuilding, ChaosUnit, Factory, Leader, Outpost, PriceToken, ProdToken, PTokenShape, Rhyzu, type ChaosUnitType, type PriceId } from "./meeples";
import { ResearchCell, ResearchLevel, ResGrid } from "./research-cell";
import { CO, pricePhases, type CB, type PhaseName } from "./table-params";
import { CardBack, CardHex, CardPanel, TacticsCard } from "./tactics-card";

/** Canonical Faction colors, aligned with gameSetup.factionNames.
 *
 * Each canonical color is mapped to an HTML color string for display: Player.colorScheme[cname]
 */
const playerColors = factionColors;
export type PlayerColor = typeof playerColors[number];

// 5 Bonus Foundations, named for the bonus they give; stronghold & one other have gemlock
const foundationIds = ['research', 'harvest', 'adjacent', 'unlock', 'handlimit'] as const;
export type FoundationId = typeof foundationIds[number];

/** strings to annotate PricingSlot */
export const PriceBonus = ['', 'G1', '', 'E2', 'C'];


export class Player extends PlayerLib {
  static initialCoins = 6;
  static initialGems = 1;

  // {gold: 'gold', lightblue: 'lightblue', violet: 'Violet', blue: 'blue', orange: 'orange' };
  /** Record<FactionColors: HTML_Color\> */
  static override colorScheme = {
      // colors for 6 Factions & Neutral
      'gold': 'rgb(221, 190, 110)',   // Circadian
      'grey': 'rgb(168, 167, 167)',   // AI: between 128 & 224
      'blue': 'rgb(1, 161, 230)',     // Zcharo
      'green': 'green',                 // Leyrien
      'orange': 'rgb(195, 34, 34)',   // Jrayek
      'violet': 'rgb(123, 91, 153)', // Oxataya
      'brown' : 'rgb(90, 26, 0)',     // Neutral
  } as typeof PlayerLib.colorScheme;

  // QQQ: Player.color -> PlayerPanel, or PlayerPanel.color -> Player
  // QQQ: the distinction of Player is their Panel? or do we also subclass the Player?
  // If so: we don't need to subclass Player, put all the specialization into the Panel
  // which is going to be distinct in every case.
  // override get color(): PlayerColor { return super.color as PlayerColor; }
  // override set color(c: PlayerColor) { super.color = c; }
  // factionId!: number; // TODO: remove/change to get from Panel

  declare gamePlay: GamePlay;
  declare panel: Panel;

  declare index: PlayerId;
  readonly facId: FactionId;
  readonly faction: Faction;
  readonly facName: FactionName;

  constructor(index: number, gamePlay: GamePlay) {
    super(index, gamePlay); // <-- index is 'table ordinal'
    const facId = gamePlay.gameSetup.facIds[index];     // Aname and HTML color should be aligned with facId
    this.facId = facId;
    const cname = playerColors[facId];
    ;(this as any).Aname = `P${index}:${cname}`
    this.color = (this.constructor as typeof Player).colorScheme[cname];
    this.facName = factionNeutral[facId];
    // Make subclass for each Faction;
    this.faction = Faction.factionById.get(facId) ?? this.newFaction(facId, this);
  }

  newFaction(facId: FactionId, player = this) {
    const FactionC = Faction.facCbyId(facId);  // map from facId --> Constructor<Faction>;
    return new FactionC(facId, player);     // specialized Faction class
  }

  /**
   * Before start each new game.
   *
   * [make newPlanner for this Player]
   */
  override newGame(gamePlay: GamePlay, url = TP.networkUrl) {
    super.newGame(gamePlay, url);
    this.planner = newPlanner(gamePlay.hexMap, this.index)
  }
  // only invoked on the newly curPlayer!
  override newTurn() {
    // nothing to do... until 'Move' action.
    // this.ships.forEach(ship => ship.newTurn());
    // return;
  }

  /** if Planner is not running, maybe start it; else wait for GUI */ // TODO: move Table.dragger to HumanPlanner
  override playerMove(useRobo = this.useRobo, incb = 0) {
    let running = this.plannerRunning
    // feedback for KeyMove:

    TP.log > 0 && console.log(stime(this, `(${this.plyrId}).playerMove(${useRobo}): useRobo=${this.useRobo}, running=${running}`))
    if (running) return
    if (useRobo || this.useRobo) {
      // continue any semi-auto moves
    }
    return      // robo or GUI will invoke gamePlay.doPlayerMove(...)
  }

  // Test/demo EditNumber
  override makePlayerBits(): void {
    super.makePlayerBits();  // this.coinCounter = new NumCounter('coins', 0)
    // display coin counter:
    const { wide, gap } = this.panel.metrics;
    const fs = TP.hexRad * .5;
    const ic = Player.initialCoins;

    const cc = this.coinCounter = new NumCounter('coins', ic, C.YELLOW, fs); // TODO: lightening bolt?
    cc.clickToInc();
    cc.x = 2 * gap; cc.y = cc.high / 2 + 2 * gap;
    cc.boxAlign('left');
    this.panel.addChild(cc);

    const ig = Player.initialGems;
    const gc = this.gemCounter = new NumCounter('gems', ig, C.RED, fs);
    gc.clickToInc();
    gc.x = cc.wide + 3 * gap; gc.y = cc.high / 2 + 2 * gap;
    gc.boxAlign('left');
    this.panel.addChild(gc);
    this.panel.initializeResearchLevels(this.faction);
  }

  /** count gems for this player */
  gemCounter!: NumCounter;
  get gems() { return this.gemCounter?.value; }
  set gems(v) { this.gemCounter?.updateValue(v); }

  payGems(n = 1) {
    if (this.gems >= n) {
      this.gems -= n;
      return true;
    } else {
      return false;
    }
  }

  canPayEnergy(n = 0) { return (this.coins >= n) }

  payEnergy(n = 1, toPlayer?: Player) {
    if (this.coins >= n) {
      this.coins -= n;
      if (toPlayer) toPlayer.coins += n; // else coins go to 'bank'
      return true;
    } else {
      return false;
    }
  }

  get canPayGemlock() {
    const agem = (this.gems >= 1);
    const unlock = !!this.panel.foundations['unlock']!.hex?.isOnMap && (this.coins >= 2);
    // return [agem || unlock, agem, unlock] as [boolean, boolean, boolean];
    return { canpay: agem || unlock, agem, unlock };
  }

  payGemlock() {
    const { canpay, agem, unlock } = this.canPayGemlock
    if (!canpay) return false;
    // setup choice for 'Gem' or 'E2'
    const gf = () => this.payGems(1), ef = () => this.payEnergy(2);
    if (agem && unlock) {
      this.gamePlay.neutralPlayer.panel.popupChoice('Gem', 'E2', gf, ef);
    } else if (agem) { gf() } else { ef() }
    return true;
  }

  /** Array of FoT with every extant FoT for this Player */
  get fotPresence() {
    const rv: FactionOnTile[] = [];
    this.gamePlay.hexMap.forEachHex(hex => {
      const fot = hex.ctile?.hasFoT(this.facId);
      if (!!fot) rv.push(fot);
    })
    return rv;
  }

  setAllFighterVis() {
    return this.fotPresence.filter(fot => fot.setFighterVis())
  }

  /** Array of FoT for this Player with fighters, leaders or buildings; setFighterVis() */
  get presence() {
    return this.fotPresence.filter(fot => fot.isOccupied)
  }

  /** return true if player.facId has FoT with fighters, leaders or buildings */
  isOnTile(ctile?: ChaosTile, fot = ctile?.hasFoT?.(this.facId)) {
    return fot && fot.isOccupied;
  }

  /** true if Player has presence on Hex, includes player's Base */
  isOnHex(hex: Hex2) {
    return this.isOnTile(hex.ctile) || (hex.ctile?.isBase && hex.ctile.player == this)
  }


  /** Tiles containing Units or Buildings of this Player */
  get inRegions() { return this.presence.map(pres => pres.tile) }
  /** Tiles constaining Units or Buildings of this Player */
  get regionSet() { return [...new Set(this.inRegions)] }

  /** moves by curPlayer... */
  movesInPlay: MoveInPlay[] = [];
  // Assert: this == gamePlay.gameState.curPlayer; Note: using moveCounter vs gamePlay.movePoints
  get movesLeft() { return this.panel.baseTile.moveCounter.value }
  get hasMP() { return this.movesLeft > 0 }

  /** where player has presence but not control (multip players present) */
  get conflict() { return [] as ChaosTile[] } // presence.filter( !control )

  /** where player has presence and no conflict */
  get control() { return [] as ChaosTile[] }  // presence.filter( ... )

  /** Hex2[] on which to place Tiles */

  get units() { return this.allOf(ChaosUnit) }
  /** all Buildings(player) on the map */
  get buildings() { return this.allOf(ChaosBuilding)}

  /** shortcut to panel.cardRack */
  get cardRack() { return this.panel.cardRack; }
  /** put cardRack on a movable CardPanel; PlayerPanel ISA HexMap, and cardPanel is its mapCont. */
  makeCardRack(table: Table, row?: number, ncols = 6) {
  }
  /** take Card from deck and add to hand.  TODO: enforce hand limit */
  gainCard() {
    const card = this.gamePlay.table.takeCard();
    const hex = this.panel.cardPanel.addCard(card);
    if (card && !hex) {
      const { width, height } = card.getBounds()
      this.gamePlay.table.startDragging(card, { x: width * .75, y: height * .75 } )
    }
  }

  addCard(card?: TacticsCard) {
    const hex2 = this.cardRack.find(hex => !hex.tile) as Hex2;
    if (!hex2) return;
    if (!card) card = this.gamePlay.table.takeCard(); // sourcHexUnit assured to be undefined (see takeUnit())
    card?.placeTile(hex2);
    return card;
  }
  /** remove the indicated TacticsCard from cardRack */
  rmCard(ndx: number) {
    const hex = this.cardRack[ndx], tcard = hex?.tcard;
    if (!tcard) return undefined;
    tcard.moveTo(undefined);   // vacate the hex
    return tcard;
  }

  /** for ScenarioParser.saveState() */ // TODO: code cards with index, or string->card
  get cards() { return this.cardRack.map(hex => hex.tcard).filter(card => !!card) }

  addNewMove(newMove: MoveInPlay) {
    this.movesInPlay.push(newMove);   // moveInPlay.length is "MovePoints consumed".
    this.panel.baseTile.moveCounter.incValue(-1);
    return newMove;
  }
  /** new MoveInPlay factory */
  newMoveInPlay(from: ChaosTile, to: ChaosTile) {
    if (this.movesInPlay.find(mip => mip.from == from && mip.to == to)) return undefined;
    const newMove = new MoveInPlay(this, from, to);
    this.addNewMove(newMove);
    return newMove;
  }

  newMoveOfShip(from: EdgeMark, to: EdgeMark) {
    // no good reason to move ship to where it was previously, but we allow it
    // to undo a dropship Move, reset to beginning of Move
    const newMove = new MoveOfShip(this, from, to);
    this.addNewMove(newMove);
    return newMove;
  }

  // include: facId, coins, gems, cards[], pricingTokens[],
  saveState() {
    const coins = this.coins;
    const gems = this.gems;
    const cards = this.cards.map(card => card?.name);
    const recruits = this.panel.recruits.map(ctr => ctr.value);
    return {coins, gems, cards, recruits }
  }

  // find a 'Base' tile on map and move (D&D) our BaseTile to it.
  autoPlaceBase(doneFunc: () => void) {
    const map = this.gamePlay.hexMap;
    const emptyHexes = permute(map.filterEachHex(hex => !hex.tile)); // suitable for placing a Base tile
    const prefBase = (pred:(hex: Hex2) => boolean) => permute(emptyHexes.filter(pred))[0];
    let pref: Hex2 | undefined;
    if (this.facId == 5) {  // Oxataya by bottom Lake:
      pref = prefBase(hex => hex.rcText.text == "6,4" || hex.rcText.text == "7,4")
    }
    if (this.facId == 3) {  // Leyrien adjacent to a swamp:
      pref = prefBase(hex => !!map.adjacentToRowCol(hex).map(v => v.hex).find(h => h.ctile!.isSwamp));
    }
    const targetHex = pref ?? emptyHexes[0];
    const baseTile = this.panel.baseTile;
    this.gamePlay.table.dragStartAndDrop(baseTile, targetHex); // --> placeBaseAndFoundations()
    const pairTargets = permute(this.gamePlay.pairTargets);
    let pair: HexPair | undefined;
    if (this.facId == 3) {
      pair = pairTargets.find(p => p.pair[0].ctile!.isSwamp || p.pair[1].ctile!.isSwamp)?.pair;
    }
    if (pairTargets.length > 1) {
      baseTile.chooseGivenPair(pair ?? pairTargets[0].pair);
    }
    doneFunc();
  }

  /** display available opponent FoTs, choose one -> cb */
  chooseBattleFoT(battleFoTs: BattleFoTs[], cb: (bf: BattleFoTs) => void)  {
    if (battleFoTs.length == 1) {
      setTimeout(() => cb(battleFoTs[0]), 10);
      return;
    }
    battleFoTs.forEach(bfp => {
      bfp[1].setButton((evt) => {
        battleFoTs.forEach(bfp => bfp[1].button.visible = false);   // deactivate
        cb(bfp)
      });
    })
  }

  /** select fot.wheel & fot.card for the given Battle, then invoke cb() */
  setBattlePlan(battle: Battle, cb: () => void) {
    // oh, sure: plyr2 can see the stat1.wheel & card...
    const fot = (battle.fots[0].player == this) ? battle.fots[0] : battle.fots[1];
    const bp = this.panel.battlePanel;
    const db = bp.doneButton;
    const done = () => {
      fot.wheel = bp.wheel;
      fot.tcard = this.panel.battlePanel.battleCardHex.tcard;
      db.activate(false);
      cb();
    }
    db.on(S.click, done, bp, true);
    bp.visible = true;
    bp.doneButton.activate();
    // player select Card & Wheel; click Commit --> gameState.cb()
    // TODO: put up a 'Commit' button, maybe even areYouSure?
  }

  /** true to restrict movement for Redeploy */
  moveIsRedoploy?: (toHex: Hex2) => void; // invoked by MoveIcon.dropFunc()

  /** FoT has chosen to retreat; move to adjacent w/presence (or base) */
  // TODO: need some way to delegate to Faction (Circ: Zoey)
  retreat(fot: FactionOnTile, cb: CB) {
    // fot.moveIcon.activate(), movePoints = 1, moveIsRedeploy
    const moveFighters = (toHex: Hex2) => {
      const tfot = toHex.ctile!.getFoT(this);
      tfot.addFighter(fot.fighters, fot);
      this.panel.deactivateButtons();
      const zoey = Leader.allLeadersByName.get('Zoey')!;
      if (fot.leaders.includes(zoey)) {
        this.panel.popupChoice('redeploy Zoey', 'Zoey to Base',
          () => { tfot.addLeader(zoey); cb() }, cb )
      }
    }
    this.moveIsRedoploy = moveFighters;   // invoked by moveIcon.dropFunc()
    fot.setFighterVis(true);              // activate fot.moveIcon;
  }
}

/** PlayerPanel with its own mapCont;
 * GameSetup hacks PlayerPanel.prototype to inherit HexMap
 * so ancillary methods can be found (topo, xywh)
 */
export class Panel extends PlayerPanel {

  faction: Faction;

  declare mapCont: MapCont;            // player.makeCardRack() will set mapCont = cardPanel
  declare player: Player;
  declare table: ChaosTable;

  /** faction id (0..5) */
  get factionId() { return this.player.facId }
  /** player color (HTML) */
  get pColor() { return this.player.color }

  // TODO: remove Partial<>
  // QQQ: is UnitRack based on Hex2[] or TileSource?
  // ANS: Hex2[], and ChaosMeeple has specialized unit.sendHome()
  readonly unitHomes: Partial<Record<ChaosUnitType, Hex2[]>> = {};
  readonly bgFoundHomes: Hex2[][] = [];  // fill per spec -> Building.homeAry [TBD...]

  /** place to put Hex2 drag targets on this Panel (or cardPanel) */
  panelMap: HexMap2 & { mapCont: MapCont }; // ChoasHexMap<ChaosHex2>

  /** the 'hand' of TacticsCards */
  readonly cardRack: CardHex[] = [];
  cardPanel!: CardPanel;
  battlePanel!: BattlePanel;
  avail: NamedContainer;
  vault: NamedContainer;

  /** common wh for relics & foundations & buildings & PriceToken */
  wh = TP.meepleRad;

  constructor(table: Table, player: Player, high: number, wide: number, row: number, col: number, dir?: number) {
    const hexMap = table.hexMap;
    super(table, player, high, wide, row, col, dir); // make a PlayerPanel
    // Object.assign(this, hexMap);       // assign hexMap instance variables
    this.Aname = player.Aname;         // reset Aname
    // this.player.color = Player.playerColor(this.player.cname!); // override Player.colorScheme
    const faction = this.faction = this.player.faction;
    console.log(stime(this, `.constructor: factionId=${this.factionId} cname=${this.player.cname} ${faction.name}`))
    player.panel = this;       // set it so layout can easily find the Player
    this.avail = new NamedContainer('PT_avail'); // place to show available PriceToken[]
    this.addChild(this.avail)
    this.vault = table.tokenVault[faction.facId];// place to show 'invault' PriceToken (faction.image)
    this.vault.visible = true;
    this.panelMap = table.gamePlay.gameSetup.makeHexMap();
  }

  popupChoice(ltext: string, rtext: string, lf: CB, rf: CB, qtext = 'Choose') {
    const cStrings = ['', ltext, rtext]
    this.areYouSure(qtext, lf, rf, () => {}, cStrings);
  }

  /** set disp on this.parent @ panel's wh grid(xy)
   * disp: DisplayObject with parent (on stage)
   * x, y: offsets in units of this.wh (TP.meepleRad)
   */
  moveToWH(disp: DisplayObject, x = 0, y = 0) {
    const wh = this.wh, x0 = wh * .55, y0 = wh * .55, s1 = wh * 1.1;
    this.localToLocal(x0 + x * s1, y0 + y * s1, disp.parent, disp);
  }

  /** set faction's ResearchLevel on each phase */
  initializeResearchCells(faction: Faction, level = 0) {
    const neutralPanel = faction.player.gamePlay.neutralPlayer.panel as NeutralPanel;
    const cells = neutralPanel.researchCells; // initialized in [neutral] Panel.addResearchLines()
    return cells.map((phaseRow, n) => new ResearchLevel(faction, phaseRow, pricePhases[n], level))
  }

  // invoked from Player.addPlayerBits *after* NeutralPanel is created.
  initializeResearchLevels(faction: Faction) {
    // Array of RLs for each Phase: Discovery, Build, Harvest, Recruit, Move
    const researchLevelsByPhase = faction.player.panel.initializeResearchCells(faction);
    const [Discovery, Build, Harvest, Recruit, Move] = researchLevelsByPhase;
    faction.researchLevelOfPhase = { Discovery, Build, Harvest, Recruit, Move };
  }

  /**
   * add components:
   * - place for Relics [bonus: Fame, Gem, Flip]
   * - Income stripe & Buildings (Factory, Baracks, Strongholds)
   * - - Each cell: Shape, Gemlock, Features
   * - Foundations
   * - Handlimit
   * - Recruit counters 3 -> 2 -> 1 -> 0 = Base
   * - Special: Ry-zhu status, Trap status, Morale status
   *
   * Also: setup Base hex: [Ship, E1, E2, E2, G1, R1]
   */
  layoutPanel(table: ChaosTable) {
    const faction = this.faction;
    this.wh = TP.meepleRad; // TODO: integrate with panel.metrics (so counters align with wh & gap)
    this.addRelics(faction);
    this.addBuildings(faction);
    this.addFoundations(faction, table);
    this.addRecruits(faction);
    this.addPriceTokens(table, 7);
    this.setupBase(faction);
    this.makeLeaders();
    if (this.factionId == 4) this.addRhyzu();
    this.addButtons(this.player.color);

    this.cardPanel = this.addCardPanel(table);
    this.battlePanel = new BattlePanel(this);
    this.addChild(this.battlePanel);

    faction.factionPanel(this);
    return this.children;
  }
  override bg0 = 'rgb(82, 81, 81)';
  override bg1 = this.bg0;

  // Buttons to control Actions: [Discovery], Build, Harvest, Recruit, Move
  resetButton!: UtilButton;
  doneButton!: UtilButton;
  addButtons(bgColor: string) {
    const nb = (wx: number, wy: number, txt = 'label') => {
      const fontSize = this.wh * .3, strokec = C.WHITE;
      const b = new UtilButton(txt, { bgColor, fontSize, strokec });
      b.x = this.wh * wx;
      b.y = this.wh * wy;
      this.addChild(b);
      return b;
    }
    this.doneButton = nb(7.0, 4.8, 'done');
    this.resetButton = nb(4.5, 4.8, 'reset');
  }
  /** set text and the function to run when button is clicked (one-shot) */
  setButton(b = this.doneButton, text = b.label_text, cb?: CB) {
    b.label_text = text;
    b.activate(true);
    if (cb) {
      b.removeAllEventListeners(S.click);
      b.on(S.click, (evt) => { b.activate(false); cb(); }, this, true)
    }
  }
  setDoneButton(text: string, cb: CB) {
    this.setButton(this.doneButton, text, cb)
  }
  setResetButton(text: string, cb: CB) {
    this.setButton(this.resetButton, text, cb)
  }
  deactivateButtons() {
    this.doneButton.activate(false);
    this.resetButton.activate(false);
  }


  addImage(x = this.wh, y = this.wh * 3) {
    const img = AliasLoader.loader.getBitmap(this.player.facName);
    img.x = x;
    img.y = y;
    this.addChild(img);
  }

  /** place Rhyzu CostToken on IncomeStripe
   * @param row: align with PriceTokens
   * @param col: align with LeaderHex
   */
  addRhyzu(row = 7, col = 8) {
    const wh = this.wh, x0 = wh * .55, y0 = wh * .55;
    this.addIconStripe(col, row, 3.7 * this.wh);
    Rhyzu.allRhyzu.forEach((rz, ndx) => {
      const rzToken = rz.token;
      rzToken.x = x0 + (col + 1 + ndx) * wh;
      rzToken.y = y0 + (row) * wh;
      this.addChild(rzToken);
    })
  }

  /** a row of icon pairs: [ % bonus ] */  // TODO: create Foundations for the Relic targets on Panel
  addRelics(spec: Faction) {
    const { x, y } = this.getBounds();
    const h = this.wh, w = h * 2, gap = h * .15;
    const x0 = x + w * 1.76, y0 = y + h * .65;
    const rb = spec.rb;
    arrayN(5).forEach(n => {
      const cont = new NamedContainer(`Relic${n}`)
      const foreColor = C.nameToRgbaString(this.player.color, .2);
      const bgrect = new RectShape({ x: -w/2, y: -h/2, w, h, s: 0 }, foreColor, '');
      const fs = h / 2, dx = w * .23;
      const resIcon = bonusIcon('%', fs*.8)!;
      resIcon.x = - dx; resIcon.y = 0;
      const specIcon = rb[n] ? bonusIcon(rb[n], fs*.8) : new CenterText(rb[n], fs, C.white);
      specIcon.x = + dx; specIcon.y = 0;
      cont.addChild(bgrect, resIcon, specIcon);
      cont.x = x0 + n * (w + gap);
      cont.y = y0;
      this.addChild(cont);
    });
    return;
  }

  /**
   * place Icon and orange stripe.
   * @param xcol (per this.wh)
   * @param yrow (per this.wh)
   * @param w total width
   */
  addIconStripe(xcol = 0, yrow = 1.1, w = 6 * this.wh, phase: PhaseName = 'Income') {
    const wh = this.wh, x0 = wh * .55, y0 = wh * .55;
    const x = x0 + wh * xcol, y = y0 + wh * yrow, h = wh * .5;
    const stripe = new RectShape({ x, y: y-h/2, w, h }, CO.orange, '')
    const icon = (phase == 'Income') ? new CircleShape(CO.orange, h, '') :
      new TextInRect(phase, { bgColor: CO.orange, fontSize: 10 });
    icon.x = x; icon.y = y;
    this.addChild(stripe, icon);
  }

  buildings: ChaosBuilding[] = [];
  // add Income & Buildings; set playerColor & Harvest icon on Base.
  // FacSpec.bg: number[][] building w/gemlock(0, 1) | (foundatation bonus) [index per type];
  /** 10 Foundations and 9 Buildings */
  addBuildings(faction: Faction, row = 1.1, col = 2.4) {
    const wh = this.wh, x0 = wh * .55, y0 = wh * .55, fs = wh * .2; // fs = foundation size
    this.addIconStripe(0, row, this.getBounds().width - this.wh);
    const specBg = faction.bg;      // buildings with #gemLocks (and F0-Ex)
    const StrongC = buildingCbyName[`${faction.name}Stronghold`]; // faction-specific Stronghold
    let x00 = x0 + wh * col;
    // bldgs: [0/1] building is gemLocked
    specBg.forEach((bldgs, btype) => {  // btype: 0: Factory, 1: Outpost, 2: Stronghold
      const nbldgs = bldgs.length;
      const homeAry = new Array<Foundation>(nbldgs); // each Factory instance shares the same homeAry
      const [BC, bText, bid] = [
        [Factory, 'E2', 'F'],    // Foundry
        [Outpost,  'C', 'P'],    // outPost
        [StrongC, 'G1', 'S'],    // Stronghold
      ][btype] as [Constructor<ChaosBuilding>, BONUS, string]
      const F0_btext = 'E2  /    \n/\n    /  G1';   // for (ftype == 2) income for F0

      bldgs.toReversed().forEach((ftype, rndx) => {
        const ndx = nbldgs - 1 - rndx; // actual ndx in homeAry
        const x = x00 + ndx * wh * 1.01; // place bgf from left-to-right
        const y = y0 + wh * row;
        // TODO: use TextTweaks to convert E*, C, G* to glyphs?
        // [ftype] 0: no-gem; 1: add gemLock; 2: E2/G; 3: E3 (for F0 Income)
        const bonus = [bText, bText, F0_btext, 'E3'][ftype] as BONUS;
        const Aname = `${bid}${this.player.facId}.${ndx}`;  // F, P, S identifies type of Building!
        const bgf = homeAry[ndx] = new BgFound(Aname, bonus, fs); // background Foundation on Panel
        if (ftype == 1) bgf.addGemLock(-.29, -.41);
        this.addChild(bgf); bgf.x = x; bgf.y = y;
        if (ftype == 2 || ftype == 3) {
          bgf.reCache(0);
          return; // no building in Factory slot 0
        }
        const bldg = new BC(Aname, this.player, bgf, homeAry); // new BuildingClass
        this.buildings.push(bldg);
        bldg.sendHome();
        bldg.paint(this.pColor);
      })
      x00 += (wh) * nbldgs + wh * .29;
    })
  }

  /** the 5 Foundations:  */
  foundations!: Record<FoundationId, Foundation>;

  /** the 5 left-side bonus Foundations; also put Faction Image on this Panel */
  addFoundations(spec: Faction, table: Table) {
    const gl = spec.fg, r = [ 1, 2, 3, 2, 3 ], c = [ 1, 1, 1, 0, 0 ];
    const bgText: Record<FoundationId, string> = {
      research: 'Gem\n---->\nResearch',
      harvest: 'All\n\nHarvest',
      adjacent: 'All\n\nadjacent',
      unlock: '-E2\nv\nunlock',
      handlimit: '+E2\n\n5 Cards'
    }
    const wh = this.wh, x0 = wh * .55, y0 = wh * .55, s1 = wh * 1.1;
    const fs = wh * .2;
    const foundations: Partial<Record<FoundationId, Foundation>> = {}
    foundationIds.forEach((fid, ndx) => {
      const bText = bgText[fid];
      const x = x0 + s1 * c[ndx];
      const y = y0 + s1 * r[ndx];
      const bg = new BgFound(fid, bText as BONUS, fs);; // could have been the 'hexShape' of a newHex() ?
      const fg = new Foundation(fid, '-', fs);  // the dragable Foundation.
      fg.player = this.player;
      foundations[fid] = fg;               // retain for future reference.
      if (ndx == 0 || ndx == gl) {
        fg.addGemLock(.35, 0);
      }
      bg.x = x;
      bg.y = y;
      fg.homeXY = { x, y };
      fg.sendHome();
      this.addChild(bg);
    })
    this.foundations = foundations as Record<FoundationId, Foundation>;
    this.addChild(...Object.values(foundations));
    this.addImage(x0 + s1 * 2, y0 + s1 * 3)
  }

  /** fighters available in each stage of recruiting; [0] is fast-trackable; [lim] is in Base */
  recruits = [] as NumCounter[];
  /** wounded fighters appear in recruits[0] */
  woundedToRecruit(n = 0) {
    this.recruits[0].incValue(n);
  }
  /** available recruit actions */
  _recruitCounter!: NumCounter;
  get recruitPoints() { return this._recruitCounter.value; }
  set recruitPoints(n: number) {
    this._recruitCounter.value = n;
    this.stage.update();
  }
  /** a Counters & Buttons to move recruits into Base */
  addRecruits(spec: Faction, tw = this.wh * 4) {
    const wh = this.wh, x0 = wh * .55, y0 = wh * .55, s1 = wh * 1.1;
    const nr = spec.nr, ft = spec.ft, c = this.pColor, fs = wh * .5, bfs = wh * .25;
    const dx = tw / (nr.length - 1), base = nr.length - 1;
    const bdr = [.3, .2, .3, .0];
    const bx = wh * .45;
    const by = - wh * .6;
    const cont = new NamedContainer(`recruits`, x0 + s1 * 3, y0 + s1 * 3);
    this.addChild(cont);     // A black bar to hold the recruit counters & buttons:
    cont.addChild(new RectShape({ x: -wh/2, y: -y0, w: tw + wh, h: 2 * y0 }, 'black', ''))
    const addButton = (name: string, x0: number, y0: number, border0: (number | (number|undefined)[]) = .3) => {
      const border = border0 as [number | undefined, number | undefined, number | undefined, number | undefined];
      const button = new UtilButton(name, { bgColor: CO.orange, active: true, fontSize: bfs, border });
      const { width } = button.getBounds();
      button.x = x0 + (y0 == 0 ? 0 : width/2); // mainline centered, button above: align left
      button.y = y0;           // align center
      cont.addChild(button);
      return button;
    }
    // count the available recruit actions
    const ravail = this._recruitCounter = new NumCounter(`ravail`, 0, C.white, fs)
    ravail.clickToInc();
    ravail.x += 0;
    ravail.y = by;
    cont.addChild(ravail)

    // Exchange 3 recruits for a Card or Gem:
    const r3button = addButton(`R3 -> ${spec.r3}`, bx, by - wh * .4, bdr);
    r3button.on('click', () => {
      if (ravail.value >= 3) {
        ravail.incValue(-3);
        if (spec.r3 == 'G1') {
          this.player.gems += 1;
        } else if (spec.r3 == 'C') {
          // if (spec.r3 == 'C') draw a card into hand
          this.player.gainCard();
          this.toggleCards(true);
          this.stage.update()
        }
      }
    })
    // Fast track:
    if (ft > 0) { // AI does not have a FT button.
      const ft_button = addButton(`R1 + E${ft}  ----->    `, bx, by, bdr);
      const ftc = spec.ft;      // fast track cost
      ft_button.on('click', () => {
        if (ravail.value > 0 && this.player.coins >= ftc) {
          this.player.coinCounter.incValue(-ftc); // pay fast-track cost
          ravail.incValue(-1);     // consume a Recruit action
          rctrs[0].incValue(-1);   // decrement Unit count is left-most fighter supply.
          rctrs[base].incValue(1); // <-- into base
        }
      });
    }
    // counters at each stage of recruit; last one represents the Base.
    const rctrs = this.recruits;
    nr.forEach((nr, i, ary) =>  {
      const rc = new NumCounter(`nr[${i}]`, nr, c, fs, undefined, [C.BLACK, C.WHITE]);
      rctrs[i] = rc; // rctrs.push(rc);
      this.baseRecruitCounter = rc;  // overwrite until we have the final counter
      rc.x = i * dx;
      cont.addChild(rc);
      if (i == base) {
        rc.x += 0;
      } else {
        const rcb = addButton(`->`, rc.x + dx/2, 0);
        rcb.on('click', () => {
          if (ravail.value > 0 && rctrs[i].value > 0) {
            ravail.incValue(-1);
            rctrs[i].incValue(-1);
            rctrs[i+1].incValue(1);
          }
        })
      }
    })
    // TODO: add reset [start over] & done [send to baseTile] buttons
  }

  baseRecruitCounter!: NumCounter;

  // increase fighters in Base by n (presumably also decrement some recruit counter)
  // override for Oxataya: allow recruit to Stronghold
  // at end of Recruit phase/action
  recruitToBase(n = this.baseRecruitCounter.value) {
    this.baseTile.addFighter(this.player, n);
    this.baseRecruitCounter.incValue(-n);
  }

  /** place for baseTile on panel */
  baseHex!: IHex2;
  /** Faction's baseTile */
  baseTile!: BaseTile;
  // make ChaosTile, set color, set Harvest token
  setupBase(faction: Faction) {
    const baseTile = this.baseTile = new BaseTile(faction);
    const bColor = faction.facId == 0 ? this.pColor : CO.btColor;
    const color = C.nameToRgbaString(bColor, .8), wh = this.wh;
    baseTile.paint(bColor);
    const hex = this.baseHex = this.table.newHex2(0, 0, `${this.faction.name}Base`, Hex2);
    hex.cont.visible = false; // So baseHex does not overlap panel.doneButton!
    // move hex to center-center of this Panel:
    this.localToLocal(6.5 * wh, 5.7 * wh, hex.cont.parent, hex.cont)
    hex.legalMark.setOnHex(hex);
    baseTile.moveTo(hex);
    this.recruitToBase(); // the left-over fighters
  }

  // Make a homeHex for 3 or 4 leaders (TODO: 3 for Rhyzu)
  // Also: a 'recycle' Hex to remove a Leader from game.
  // (a legalTarget only during setup: PlaceBase ? move 2 to Recycle, rest to homeHex[i])
  /** make Leaders for this.player.facId */
  makeLeaders(player = this.player ) {
    const wh = this.wh, x0 = wh * .55, y0 = wh * .55;
    const facId = player.facId;
    const leaders = Leader.leaderSpecs.filter(lspec => lspec.facId == facId);
    const leaderRad = TP.meepleRad * 1.0; // width of leader.card

    /** a Hex to hold a LeaderTile */
    const LeaderHex = class LeaderHex extends Hex2 {
      override makeHexShape(colorn?: string): Paintable {
        return new CardShape(colorn, '', leaderRad)
      }
      override makeLegalMark(): LegalMark {
        return new class extends LegalMark {
          override doGraphics(): void {
            this.removeAllChildren();
            this.addChild(new CardShape(C.legalGreen, '', leaderRad/2)); // @(0, 0)
          }
        }
      }
    }

    this.faction.leaders = leaders.map((lspec, n) => {
      const neutralPlayer = this.player.gamePlay.neutralPlayer;
      const ldr = !lspec.isRhyzu ? new Leader(lspec.name, player) : new Rhyzu(lspec.name, neutralPlayer);
      const name = `${ldr.Aname.substring(0,2)}_home`;
      const cn = ldr.isRhyzu ? n + 1 : n;
      const hx = x0 + (9 + cn % 3) * wh;
      const hy = y0 + (2.4 * wh + Math.floor(cn / 3) * leaderRad * 1.4);
      const homeHex = ldr.homeHex = this.table.newHex2(0, 0, name, LeaderHex, );
      this.localToLocal(hx, hy, homeHex.cont.parent, homeHex.cont);
      homeHex.legalMark.setOnHex(homeHex);

      // Allow Leader to supply args for new LeaderTile(...) so Rhyzu can be special
      const homeTile = ldr.makeLeaderHomeTile(ldr.player, undefined, LeaderTile);
      homeTile.moveTo(homeHex);  // homeTile on hex on map with mapCont
      homeTile.addLeader(ldr);   // add to mapCont.overCont
      return ldr;
    });
    return this.faction.leaders
  }

  /** discard 2; can supply indices of one or two to automate */
  discardLeaders(disc: number[] = []) {
    // TODO: make a leaderPanel, populate with (UtilButtons holding a) leaderCard, click to discard.
    // move to panel with (3 or 4) newHex for each leader/leaderCard
  }

  /** a sub-panel that holds the hand of TacticsCards
   * @param table for hexMap & dydr, dxdc
   * @param row [0 = align to bottom of Panel] else row * dydr
   * @param ncols [6] number of card spaces to allocate
   * @returns
   */
  addCardPanel(table: Table, row = 0, ncols = 6) {
    const table0 = this.table;
    // ChaosPlayerPanel { this.mapCont = new CardPanel(table); this.addChild(this.mapCont); }
    const wh = this.wh, x0 = wh * .55, y0 = wh * .55, s1 = wh * 1.1;
    const { dydr, dxdc } = this.panelMap.xywh();
    const cardH = CardBack.bounds.height;
    const high = cardH * 1.01 / dydr;  // units of hex.dydr (a bit larger than cardH)
    const wide = table.panelWidth;
    row = (row != 0) ? row : - high;   // up by high, align CardPanel bottom to Panel bottom
    row = (row >= 0) ? row : row + (this.getBounds().height - 8)/dydr;  // up for border width
    const cardPanel = new CardPanel(this, high, wide, row, 0); // becomes the MapCont its own hexMap
    cardPanel.makeDragable(table);
    cardPanel.visible = false;
    this.addChild(cardPanel);
    cardPanel.fillAryWithCardHex(this, this.cardRack, high/2, ncols)

    // a Button to toggle visibility:
    const cButton = this.cButton = new UtilButton('Cards', { active: true, corner: .1, fontSize: dxdc * .2, border: [.1, .1, .2, 0] });
    cButton.x = x0 + s1 * 1;
    cButton.y = y0 + s1 * 3.8; //height - 1.7 * dydr;
    this.addChild(cButton);
    cButton.on('click', () => this.toggleCards());
    return cardPanel;
  }

  /** button to show/hide CardPanel */
  cButton!: UtilButton;
  toggleCards(vis = !this.cardPanel.visible) {
    const cardPanel = this.cardPanel;
    this.addChild(cardPanel);                // to top of display
    cardPanel.visible = vis;                 // toggle visibility
    // this.avail.visible = !cardPanel.visible; // cardPanel & avail mutually exclusive
    this.stage.update();
  }

  /** PriceToken[] for this player/faction */
  priceTokens = [] as PriceToken[];
  /**
   * A row of 6 PricingToken with a home on this Panel.avail
   * @param table (not used)
   * @param row vertical offset on this panel
   * @param pids PriceToken ids (1--6) or subset for neutralPlayer
   */
  addPriceTokens(table: Table, row = 0, pids = arrayN(6, (i)=>i+1)) {
    const wh = this.wh, gap = wh * .1;
    const x0 = wh * .55, y0 = wh * .55;
    const x = x0 + wh * 0;
    const y = y0 + row * wh;
    this.avail.x = x; this.avail.y = y;

    this.priceTokens.length = 0;
    pids.forEach(i => {
      const xy = { x: i * (1.1 * wh), y: 0 };
      const pt = new PriceToken(i as PriceId, xy, this.player);
      pt.sendHome()
      this.priceTokens[i] = pt;
    })
  }
}

export class NeutralPanel extends Panel {

  /** special Panel with Pricing & ResearchCell matrix */
  override layoutPanel(table: ChaosTable) {
    this.setOutline(4, 'rgba(241, 226, 165, 0.3)');
    const np = table.gamePlay.allPlayers.length, wh = this.wh;
    const ptIds = [[],[], [5, 3], [5, 4, 3, 2], [5, 3], [], []][np];
    this.addPriceTokens(table, -1.16, ptIds); // make the row, then stack them on the edge:
    const y = wh * (.55 - 1.16); // row = -1.16
    const x = wh * .55;  // stack the Neutral tiles above phase pricing slots
    // stack in order (TODO: two stacks for 3-player)
    ptIds.forEach(pid => {
      const pt = this.priceTokens[pid];
      pt.homeXY = { ...pt.homeXY, x };
      pt.sendHome()
    });
    this.addPriceSlots()
    this.addResearchLines()
    this.localToLocal(wh * 2.93, y, table.vault.parent, table.vault); // position vault above Panel
    this.addProdTokenPool(wh * 10, wh * .5)
    return [];
  }

  rowh = 1.35;    // includes space for PhaseName label
  /** NeutralPanel: column of TokenHex to hold 'inplay' PriceToken */
  addPriceSlots() {
    const wh = this.wh, fs = wh * .15, x0 = wh * .5, y0 = wh * .5, rowh = this.rowh * wh;
    pricePhases.forEach((pName, i) => {
      // place a tokenShape suitable for PricingToken
      const tokenShape = (dy = 0, label4 = (i == 4) ? 'FIRST' : '') => {
        const isLast = (label4 == 'LAST');   // as given parametar
        const tShape = new PTokenShape(wh, C.white);
        tShape.paint('rgb(155, 139, 161)');
        slot.addChild(tShape);
        const cx = tShape.x = x0;
        const cy = tShape.y = y0 + dy; // 'LAST' is moved down on slot
        const bonusTxt = PriceBonus[i];
        if (bonusTxt && !isLast) {
          const bonus = bonusIcon(bonusTxt as HARVEST, fs);
          bonus.x = cx;
          bonus.y = cy - wh * .2;
          slot.addChild(bonus)
        }
        if (label4) {   // 'FIRST' or 'LAST' aka: (i == 4)
          const mtext = new CenterText(label4, fs);
          mtext.x = cx;
          mtext.y = cy + wh * .2;
          slot.addChild(mtext)
        }
        const thex = this.table.makeTokenHexForObj(tShape, `${label4 ?? pName}`);
        const di = (isLast ? i + 1 : i);
        this.table.priceHex[di] = thex;
      }
      const slot = new NamedContainer(`p_${pName}`)
      slot.x = wh * .6;
      slot.y = wh * .3 + i * rowh;
      this.addChild(slot)
      tokenShape();
      if (i == 4) {
        tokenShape(wh * 1.1, 'LAST');
        // cross link for isLegalHex:
        this.table.priceHex[4].otherMoveHex = this.table.priceHex[5];
        this.table.priceHex[5].otherMoveHex = this.table.priceHex[4];
      }
      const label = new CenterText(pName, fs, C.white )
      label.textAlign = 'left';
      label.textBaseline = 'bottom'
      const name = new TextInRect(label, { bgColor: CO.mauve })
      name.x = -wh * .1;
      name.y = -wh * .07;     // ~fs/2;
      slot.addChild(name);    // TODO: show Phase Icons!
    })
  }

  /** (only on neutralPanel) Array[][] of all the ResearchCells: [row=phase][col=level] */
  researchCells!: ResearchCell[][];
  /** (only on neutralPanel) Container of all the ResearchCells; parent = neutralPanel */
  researchLines!: NamedContainer;

  /** (only on neutralPanel) A Container with a row of ResearchCells for each PricePhase */
  addResearchLines() {
    this.researchCells = [];
    const rls = this.researchLines = new NamedContainer('ResLines');
    const wh = this.wh;
    const dy = wh * this.rowh;
    const dx = wh * 1.35;
    pricePhases.forEach((pName, i) => {
      const phaseRow = this.researchCells[i] = [] as ResearchCell[];
      const resSpecs = ResGrid[pName];
      resSpecs.forEach((rs, j) => {
        rs[3] ||=  (j == 4);   // add gemLock to level-4
        const cell = new ResearchCell(pName, j, rs, { width: wh * 1.2, height: wh * 1.2 })
        phaseRow.push(cell);        // cell into next column
        cell.x = j * dx;
        cell.y = i * dy;
        rls.addChild(cell);
      })
    })
    this.addChild(rls);
    rls.x = wh * 3;
    rls.y = wh * .9;

    return rls;
  }

  /** (only on neutralPanel) Container of dragable ProdToken */
  addProdTokenPool(x = 40, y = 20) {
    const cont = new NamedContainer('ProdTokenPool', x, y)
    this.addChild(cont); // show pool on Panel
    this.table.newHex2(-.5, 5.9, 'ProdTokenPool', Hex2, this.panelMap); // allow return to pool

    const dx = this.wh * .67, dy = dx;
    const table = this.table;
    baseProdTokenIds.forEach((pid, n) => {
      const pt: ProdToken = new ProdToken(pid, cont);
      const yn = Math.floor(n/3), xn = n % 3;
      pt.homeXY = { x: dx * xn, y: dy * yn } // ??? or localToLocal?
      pt.sendHome();
      // pt.makeDragable(this.table); // does not matter; table.startGame runs makeDragable on everything.
      // pt.mouseEnabled = true;
    })
  }
}

export class BattlePanel extends CardPanel {
  static fnames: Wheel[] = ["d_s" , "s_a" , "a4a" , "aDs" , "sDd" , "dRd"].reverse() as Wheel[];
  battleCardHex: CardHex;
  bitmapByName: Map<Wheel, Bitmap> = new Map();
  doneButton = new UtilButton('Commit');

  wheel!: Wheel;

  // TODO: add wheel selector; 'Commit' button
  // TODO: include this.battleCardHex in TacticsCard.isLegalTarget (when this.visible)
  constructor(panel: Panel) {
    const col = panel.table.panelWidth / 2;
    const dydr = panel.panelMap.xywh().dydr;
    const { height, width } = CardBack.bounds;
    const high = height / dydr, dHigh = 1.191;
    super(panel, dHigh * high, 1.2, 0, col);
    this.Aname = 'BattlePanel';
    this.x -= width / 2;
    this.battleCardHex = this.fillAryWithCardHex(panel, [], (dHigh - .5) * high, 1)[0];
    this.battleCardHex.Aname = 'battleCardHex';
    this.visible = false;
    this.addWheel()
    this.doneButton.y = -30; this.doneButton.x = 50;
    this.addChild(this.doneButton)
  }

  getBitmaps(sizeX: number, trimy?: number) {
    const bm0 = AliasLoader.loader.getBitmap('BattleWheel', 0); // full scale
    const wheels: Wheel[] = BattlePanel.fnames;
    const { x, y, height, width } = bm0.getBounds();
    const dy = height / 6, bmh = trimy ?? dy;
    return wheels.map((name, n) => {
      const bm = new Bitmap(bm0.image)
      bm.name = name;
      bm.sourceRect = new Rectangle(x, y + dy * n, width, bmh)
      // bm.regX = width/2;
      // bm.regY = height/2;
      bm.scaleX = bm.scaleY = sizeX/width;
      this.bitmapByName.set(name, bm);
      return bm;
    })
  }

  addWheel() {
    // "d_s" | "s_a" | "a4a" | "aDs" | "sDd" | "dRd"
    const wheels: Wheel[] = BattlePanel.fnames;
    const { width, height } = this.getBounds(), high = .15 * height;
    const bitmaps = this.getBitmaps(width, 250);
    const items = wheels.map((wheel, n) => {
      const bm = bitmaps[n];
      const button = new DropdownBitmap(wheel, width, 20, 0);
      const item: DropdownItem = { text: wheel, value: bm, button: button }
      return item;
    })
    const style: DropdownStyle = { fillColor: 'lightblue', fontSize: 16, spacing: 2, arrowColor: '0' }
    const choice = new BitmapChoice(items, width, high, style)
    choice.onItemChanged((item) => this.itemChanged(item))
    this.addChild(choice);
  }

  itemChanged(item: ChoiceItem) {
    this.wheel = item.text as Wheel;
    console.log(stime(this, `.itemChanged:`), item.text);
  }
}

class DDBwtshape extends DropdownButton {
  tshape?: Shape;  // do not intitilize?
}

class DropdownBitmap extends DropdownButton {
  // this.shape: target for all the listeners:
  static override makeShape(): DisplayObject {
    return new NamedContainer('ddBitmap')
  }

  declare shape: Container;
  declare tshape: Shape;     // RoundRect or RectShape; QQQ: DropdownaButton could be UtilButton w/TextInRect + Arrow ?
  bitmap!: Bitmap;    // BattleWheel.png

  constructor(text: string, w: number, h: number, r: number, click?:(e: MouseEvent)=>any, style?: DropdownStyle) {
    super(text, w, h, r, click, style)
    // shape is already initialized by super(); tshape = shape.getChildAt(0)
    this.tshape = this.shape.getChildAt(0) as Shape;
    this.shape.removeAllEventListeners(S.pressup);     // do not re-render...
    // this.bitmap will be added by BitmapChoice.constructor
  }

  override renderShape(shape = this.shape, andUpdate = true): void {
    if (!this.tshape) {
      // super constructor initialization; _rootbutton needs a clickable Shape:
      const tshape = DropdownButton.makeShape() as Shape; // new Shape();
      super.renderShape(tshape, false); // drawRoundedRect(fillColor?fillColorOver)
      shape.addChild(tshape);      // this.tshape not yet available; this.constructor resets tshape?.
    } else {
      shape.addChild(this.bitmap);
      andUpdate && this.stage?.update();
    }
  }
}

class BitmapChoice extends DropdownChoice {  // CycleChoice or maybe DropupChoice?

  static override makeButton(text: string, w: number, h: number, r: number, click?: ((e: MouseEvent) => any) | undefined, style?: DropdownStyle): DropdownButton {
    return new DropdownBitmap(text, w, h, r, click, style);
  }

  constructor(items: DropdownItem[], item_w: number, item_h: number, style?: DropdownStyle) {
    super(items, item_w, item_h, style);  // set _rootButton
    this._rootButton.text.visible = false;
    items.forEach(item => {
      const ddBitmap = item.button as DropdownBitmap;
      const bm = item.value;
      item.button!.text.visible = false; // hide the text name;
      ddBitmap.bitmap = bm;  // put bitmap into DropdownButton
      if (!ddBitmap.bitmap) debugger;
      ddBitmap.shape.addChild(bm); // above the other children
    })
  }
  override select(item: DropdownItem): DropdownItem {
    const rv = super.select(item); // new item, changed(item)->_itemChanged(item); _rootButton.text; update()
    const rootShape = this._rootButton.shape as Container;
    if (rootShape.numChildren < 2) {
      rootShape.addChild(rv.value); // show selected item in rootbutton
      this.stage?.update();
    }
    return rv
  }

  protected override dropdown(expand?: boolean): void {
    super.dropdown(expand);
    this.stage?.update();
  }

  override changed(item: ChoiceItem): void {
    super.changed(item);
  }
}

/** Player uses a MovePoint to move Units from srcTile to toRegion .
 *
 * contains a FighterCounter and an Arrow pointing at tHex.
 *
 * tHex is either Adjacent (pentagon arrow) or SwampAdj (corner --> tHex.FoT)
 *
 * OR: (tHex == fHex) --> MoveOfShip (fat beige line from edge-to-edge)
 *
 * Generic MoveInPlay: Fighters/Leaders --> Adjacent Tile
 * Leyrien SwampMove: TeleGraphic move
 * Circadian MoveShip: EdgeMark to EdgeMark
 * Circadian LoadShip: Tile --> BaseTile (maybe with a TeleGraphic?)
 * Circadian UnloadShip: BaseTile --> Tile (maybe with a TeleGraphic?)
 */

export class MoveInPlay extends NamedContainer {
  from: ChaosTile;
  to: ChaosTile;
  /** Fighters using this Move */
  counter!: FighterCounter;
  /** Leaders using this Move */
  leaders!: Leader[];
  isDropship = false;        // true for MoveOfShip; vs import for (instanceof MoveOfShip)
  teleGraphic?: TeleGraphic; // iff this is Leyrien swamp move
  get fromFot() { return this.from.getFoT(this.player); }
  get toFot() { return this.to.getFoT(this.player); }

  constructor(public player: Player, from: ChaosTile, to: ChaosTile) {
    super(`Move:${from.name}-${to.name}`);
    this.from = from;
    this.to = to;
    this.setupCounter();
    this.addArrowGraphic();
    this.toFot.setFighterVis(); // set visible
  }

  setupCounter() {
    const counter = this.counter = new FighterCounter(this, `moveFighters`, 0, this.player.color); // (TP.hexSize * .2)
    this.addChild(counter);
    counter.clickToInc(true, 5, 1); // --> incValueOnClick(evt, ...) --> incValue(incv)
    const onIncr = (evt: Object) => {
      // Note: counter never *increments* to zero, must have been ctrl|right click
      if (this.counter.value == 0 && (this.leaders ? this.leaders.length == 0 : true)) {
        this.undoMove();
      }
    }
    counter.on('incr', onIncr);
  }

  /** include ldr in this.leaders */
  moveLeader(ldr: Leader) {
    this.leaders || (this.leaders = []);
    this.leaders.push(ldr);
  }
  /** exclude ldr from this.leaders */
  removeLeader(ldr: Leader) {
    this.leaders && removeEltFromArray(ldr, this.leaders);
  }

  /** remove from player.movesInPlay; when Fighter, Leaders, (dropship?)  */
  undoMove() {
    removeEltFromArray(this, this.player.movesInPlay);
    if (this.teleGraphic) {
      const tgs = (this.from as SwampTile).teleGraphics;
      tgs && removeEltFromArray(this.teleGraphic, tgs);
    }
    // remove from fHex.map...overCont:
    this.parent.removeChild(this); // PairTarget(pent) & TeleGraphic(this, line) are children of this!
    this.player.panel.baseTile.moveCounter.incValue(1);  // another move available
    // this.player.gamePlay.table.stage.update();
    this.to.getFoT(this.player).setFighterVis(false).update();   // erase if possible
  }

  matches(from: ChaosTile, to: ChaosTile) {
    return (from == this.from) && (to == this.to);
  }

  /** add pentagon and move children to PairTarget on edge between fHex and tHex */
  addArrowGraphic() {
    const pair = [this.from.chex, this.to.chex] as HexPair;
    if (pair[0].linkHexes.includes(pair[1])) {
      // AdjGraphic: container(pent, counter)
      const color = C.nameToRgbaString(this.player.color, .5);
      const pent = pentagon(TP.hexRad * .16, TP.hexRad * .1, color, 0, '');
      pent.y -= TP.hexRad * .15;
      // Borrow PairTarget to get edge location and rotation:
      const edgeCont = new PairTarget(pair, pent, false, .95); // PT -> fHex.map...overCont @ fHex.edgePoint()
      // put this @ edgeCont; put edgeCont in this
      this.x = edgeCont.x; this.y = edgeCont.y;
      edgeCont.parent.addChild(this);   // on overCont
      edgeCont.x = 0; edgeCont.y = 0;
      this.addChildAt(edgeCont, 0);     // under the counter

      // overcont->PairTarget->this->[Arrow, Counter]
      // this.counter.rotation = -pairGraphic.rotation; // Arrow tilts, Counter stays vertical
    } else {
      // Leyrein in swamp! (Tunnels work as adjacent) OR Circadian Dropship
      // A Swamp has at most 5 normal adjacent neighbors (T4,3 T4,5 have adj Lake)
      // A Swamp has at most 6 "swamp adjacent" connections
      console.log(stime(this, `.addTeleGraphic:`), pair);
      const [fHex, tHex] = pair;
      // overcont->TG->[this->[Counter], line]
      this.teleGraphic = new TeleGraphic(this, pair); // TG -> fHex.map...overCont @ fHex.cornerXY
      return;
    }
  }

  clearMovePairs() {
  }
  /** update Fighter counters: plus or minus */
  moveFighters(incr: number) {
    return this.counter.incValue(incr);
  }
}

// TeleGraphic for SwampCnx
// There no HexDir or Edge associated with swamp teleportation.
// place figherCounter in a corner of from Hex.
//
// green hex with a fighterCounter, in 'a corner' of the fromHex
// with a line pointing to the toHex.FoT(Leyrien)
/** Graphic indicating Leyrien teleportation via Swamp */
export class TeleGraphic extends NamedContainer {

  /** fromTile -> SwampGraphic(s) in use */
  static teleGraphics: Map<ChaosTile, TeleGraphic[]> = new Map<ChaosTile, TeleGraphic[]>();

  pair: HexPair;
  dir: HexDir;
  constructor(mip: MoveInPlay, pair: HexPair) {
    super('TeleGraphic');
    const [fHex, tHex] = this.pair = pair;
    const ffot = (fHex.ctile!.getFoT(mip.player));
    const tfot = (tHex.ctile!.getFoT(mip.player));
    mip.addChild(this); // this.addChild(mip); // mip is just the counter @ (0, 0)
    const { pt: cpt, dir } = this.pickCorner(ffot, tfot);
    this.dir = dir;
    mip.x = cpt.x; mip.y = cpt.y; // x,y on overCont: += (fHex.x, fHex.y)
    // find coords relative to cpt ( => fHex.xy + corner.xy )
    const tx = (tHex.x + tfot.x) - cpt.x;
    const ty = (tHex.y + tfot.y) - cpt.y;
    const points = pointsAtDistance([0, 0], [tx, ty], TP.hexRad * .25);
    const arrow = new PathShape({ points, fillc: C.BLACK, strokec: C.BLACK });
    this.addChild(arrow);
    fHex.map.mapCont.overCont.addChild(mip); // TG -> fHex.map...overCont @ fHex.cornerXY
  }

  /** corner of pair.fHex that is empty and is closest to pair.tHex
   * @param pair
   * @returns \{ dir: ewDir, pt: XY }
   */
  pickCorner(ffot: FactionOnTile, tfot: FactionOnTile) {
    const swampTile = (ffot.tile as SwampTile);   // source Tile for TeleGraphic implements "SwampTile"
    const fHex = ffot.tile.chex!, tHex = tfot.tile.chex!;
    const toxy = { x: tfot.x + tHex.x, y: tfot.y + tHex.y };
    const tgs = swampTile.teleGraphics ?? (swampTile.teleGraphics = []);
    const rad = TP.hexRad * .8; // inside the corner
    const cdirs = H.ewDirs.filter(d => !tgs.find(tg => tg.dir == d)); // for nsTopo: corners are on ewDirs
    const pts = cdirs.map(cdir => ({ dir: cdir, pt: fHex.cornerXY(cdir, rad) }));
    const p0 = pts.map(cpt => (cpt.pt.x += fHex.x, cpt.pt.y += fHex.y, cpt))
      .sort((a, b) => dist(a.pt, toxy) - dist(b.pt, toxy))[0];
    tgs.push(this);
    return p0;
  }

  /** remove Telegraphic for endMove() */
  erase() {
    this.parent.removeChild(this);
    const tgs = (this.pair[0].ctile as SwampTile).teleGraphics;
    tgs && removeEltFromArray(this, tgs);
  }
}

/** attach a teleGraphics: TeleGraphic[] field to each Swamp: */
export interface SwampTile extends ChaosTile {
  teleGraphics?: TeleGraphic[];
}

class MoveOfShip extends MoveInPlay {
  fromMark: EdgeMark;
  toMark: EdgeMark;
  constructor(player: Player, fromMark: EdgeMark, toMark: EdgeMark) {
    // fromMark and toMark must share a hex, find it:
    const hex = fromMark.edge[0] == toMark.edge[0] ? toMark.edge[0]
        : fromMark.edge[0] == toMark.edge[1] ? toMark.edge[1]
        : fromMark.edge[1]; // must == toMark.edge[0] or toMark.edge[1]
    const tile = hex.ctile!;
    super(player, tile, tile); // unique in movesInPlay
    this.isDropship = true;    // vs import for (instanceof MoveOfShip)
    this.fromMark = fromMark;
    this.toMark = toMark;
    this.addArrowGraphic();    // now that fromMark is set
  }

  override setupCounter(): void {
  }

  override undoMove(): void {
    // TODO: implement undoMove
  }

  override addArrowGraphic(): void {
    super.addArrowGraphic
    if (!this.fromMark) return;
    const strokec = Player.colorScheme[factionColors[0]];
    const { x: fx, y: fy } = this.fromMark;
    const { x: tx, y: ty } = this.toMark;
    const points = pointsAtDistance([fx, fy], [tx, ty], TP.hexRad * .25);
    const arrow = new PathShape({ points, fillc: C.BLACK, strokec }, new Graphics().ss(3));
    // const arrow = new PathShape({ points: [[fx, fy], [fx+2, fy+2], [(fx+tx)/2, (fy+ty)/2], [tx, ty], [tx-2, ty-2]], fillc: C.BLACK, strokec: C.BLACK })
    this.addChild(arrow);
    this.fromMark.edge[0].map.mapCont.overCont.addChild(this); // TG -> fHex.map...overCont @ fHex.cornerXY
    // TODO: remove graphics when endMove
    // TODO: put right-click on Dropship (or arrow line?) to undo last MoveOfShip
  }
  // TODO: fix moving Leader!
}
