import { permute, S, stime } from "@thegraid/common-lib";
import { KeyBinder, TextInRect } from "@thegraid/easeljs-lib";
import { GamePlay as GamePlayLib, SetupElt, TP as TPLib } from "@thegraid/hexlib";
import type { ChaosHex2 as Hex2, HexMap2 } from "./chaos-hex";
import type { ChaosTable } from "./chaos-table";
import { PairTarget, type BONUS, type ChaosTile, type FactionOnTile, type TERRAIN } from "./chaos-tile";
import type { Circadian, FactionId } from "./factions";
import { BgFound } from "./foundation";
import type { GameSetup } from "./game-setup";
import { GameState, type BattleFoTs, type PlayerId } from "./game-state";
import { Relic } from "./meeples";
import type { Player } from "./player";
import { ScenarioParser } from "./scenario-parser";
import { priceNames, TP, type CB } from "./table-params";
import type { SpecGen, TacticsCard } from "./tactics-card";

export type Wheel =   'd_s' | 's_a' | 'a4a' |'aDs' | 'sDd' | 'dRd';
export type BattleSAD = { str: number, atk: number, def: number, die: number, wheel: Wheel, card?: TacticsCard }
/** a Region in conflict and 2 contestant Player */
export class Battle {
  fots!: BattleFoTs;
  // result.txt has commentary; Leader or Faction effects
  result?: { winner: 0|1, retreat: 0|1|undefined, wounds: number[], sad: BattleSAD[], txt: string }
  constructor(bf: BattleFoTs) {
    this.fots = bf;
  }
}

export class GamePlay extends GamePlayLib {
  neutralPlayer!: Player;

  declare _allPlayers: Player[]

  constructor (gameSetup: GameSetup, scenario: SetupElt) {
    super(gameSetup, scenario);
  }
  override readonly gameState: GameState = new GameState(this);
  declare gameSetup: GameSetup;
  declare hexMap: HexMap2;
  declare table: ChaosTable;

  /** the generally accessible Tiles ['Swamp', 'Cliffs', 'Plains', 'Lake'], excluding Mtn, Base */
  tilesInPlay: ChaosTile[] = [];

  specGen!: SpecGen

  /** Players in table order; the order they were created. */
  override get allPlayers() { return super.allPlayers as Player[] }
  playerByFacId(facId: FactionId) {
    return this.allPlayers.find(plyr => (plyr.facId == facId))
  }
  // override for type Player:
  override forEachPlayer(f: (p: Player, index: number, players: Player[]) => void) {
    this.allPlayers.forEach((p, index, players) => f(p, index, players));
  }

  override get curPlayer() { return super.curPlayer as Player; }
  override set curPlayer(plyr: Player) { this._curPlayer = plyr; } // proforma, must reassert the setter!

  /** highligh panel of curPlayer: */
  override setCurPlayer(player: Player): void {
    this.curPlayer?.panel?.showPlayer(false);
    super.setCurPlayer(player);
    this.curPlayer?.panel?.showPlayer(true);
  }

  override startTurn() {
  }

  get pairTargets() { return PairTarget.targets }

  /** placeBase or MoveInPlay */
  removeTargets() {
    this.pairTargets.forEach(pt => pt.parent?.removeChild(pt));
    this.pairTargets.length = 0;
  }

  // used during initial bringup: Faction chooses a PricePhase
  // TODO: implement retrieval from vault
  autoSetPrices(ndx: PlayerId) {
    const plyr = this.allPlayers[ndx];
    const tokens = plyr.panel.priceTokens;
    const tokensInPlay = tokens.filter(pt => pt.status == 'inplay');
    if (tokensInPlay.length <= (TP.numPlayers == 2 ? 1 : 0)) {
      const token = tokens.filter(pt => pt.status == 'avail').sort((a, b) => b.vid - a.vid)[0];
      const tokenOnPhase = this.gameState.tokenOnPhase;
      // choose MoveLast, Disc, Recruit, Build, Harvest (not optimal)
      const priceIndex = [5, 0, 3, 1, 2].find(ndx => !tokenOnPhase[priceNames[ndx]])!
      token.setTokenOnPhase(priceIndex);
      token.stage.update();
    }
    this.gameState.state.done!(ndx);
  }

  awardPriceBonuses() {
    this.gameState.tokenOnPhase['Build']?.player.gemCounter.incValue(1);
    this.gameState.tokenOnPhase['Recruit']?.player.coinCounter.incValue(2);
    this.gameState.tokenOnPhase['MoveFirst']?.player.gainCard();
  }

  setPriceNeutral() {
    const plyr = this.neutralPlayer;
    // plyr.panel.priceTokens; // [5,3] or [5,4,3,2]
    const p2a = [3], p2b = [5], p3a = [2, 3], p3b = [3, 4], p3c = [4, 5], p4a = [3], p4b = [5];
    // vs looking for a special attribute on the token:
    const plan = [[p2a, p2a, p2a, p2a, p2b, p2b], [p3a, p3a, p3b, p3b, p3c, p3c], [p4a, p4a, p4a, p4a, p4b, p4b]];
    const np2 = TP.numPlayers - 2, rn = this.gameState.roundNum;
    const tokens = plan[np2][rn];   // use 2 tokens when np == 3
    let tndx = 0;
    priceNames.forEach((priceName, ndx) => {
      if (this.gameState.priceToken(priceName) == undefined && tndx < tokens.length) {
        const tid = tokens[tndx++];   // assert: will never get to MoveLast
        const token = this.neutralPlayer.panel.priceTokens.find(pt => pt && pt.vid == tid)!;
        token.setTokenOnPhase(ndx);
      }
    })
  }

  /** end of SetPricing; cleanup */
  movePendingToAvail() {
    this.allPlayers.forEach(plyr => {
      plyr.panel.priceTokens.forEach(pt => {
        if (pt.status == 'pending') pt.setAvailable();
      })
    })
  }

  moveInPlayToInVault() {
    priceNames.forEach(pn => {
      const pt = this.gameState.tokenOnPhase[pn];
      this.gameState.tokenOnPhase[pn] = undefined;
      pt?.moveToVault();
    })
  }

  /** parseScenario() makes a new ScenarioParser for each invocation */
  override makeScenarioParser(hexMap = this.hexMap): ScenarioParser {
    return new ScenarioParser(hexMap, this);
  }
  // Note: at this point foundations[1] indicates 'ctile has a Relic OR baseFoundation'
  placeInitialRelics() {
    const map = this.hexMap;
    const relics = Relic.allRelics.filter(rel => !rel.foundation.onTile);
    const terr: TERRAIN[] = ['Cliffs', 'Swamp', 'Plains'];
    const hexes = map.filterEachHex(hex => terr.includes(hex.ctile?.terrain ?? 'Base') && (!hex.ctile!.foundations[1]) )
    permute(hexes);
    const empty = permute(['E2', 'G1', 'C'] as BONUS[]).map(b => new BgFound(`noR_${b}`, b));
    hexes.forEach(hex => {
      const relic = relics.pop();
      if (relic) {
        relic.placeRelic(hex);
      } else {
        hex.ctile?.addFoundation(empty.pop()!, true);
      }
    })
  }

  hexOfRelic(rn: number) {
    return Relic.allRelics[rn-1].hex as Hex2;
  }

  // TODO:
  // General: TacticsCard.onScreenRadius: use static makeShape()
  // General: MoveIcon mis-clicks?
  // General: AI moving to swamp through Mtn!
  // General: Ctl-click to show upgrade (Leader & Attribute) [right-click! done...]
  // General: doImmediate ('L') ('U') Recruit:, Move: [12/20]
  // General: show Circadian Ship: +2F, +1D; [done]
  // Setup: Circadian Base [~done] Dropship[10/11]
  // Setup: place Relics on Foundations; player choice? [8/17]
  // Setup: layout FactionOnTile (v & ^) [8/20]
  // Setup: Rhyzu.setPlayer() & popup-card [8/28] (8/29)
  // Setup: Leader as: Icon_on_FoT, Card-on-Panel, Card-popup [9/1]
  // Setup: choose Leaders & starting Leader 'DeployLeaders' [10/1]
  // Setup: place Leader on Map (on base Foundation Regions) -- manual [10/1]
  // Setup: place Fighters on Map (on base Foundation Regions) [10/1]
  // Setup: place Leader & Fighters in Base (Fighters as Counter, leader w/clicktext [8/26])
  // Setup/phase: show FlareGun indication on faction Panel [8/26]
  // SetPrices: Move --> FlareGun (gunPlayer) [8/26]
  // SetPrices: Recruit, Build, MoveLast --> Energy & Gem & Card [8/26]
  // SetPrices: JRayek: mark & recruit Rhyzu; assign Player & place on map
  // SetPrices: logic to place & show Rhyzu.Token when Rhyzu is recruited/onMap/assigned to Player
  // Each Phase: start with Pricer (or Neutral --> gunPlayer) [8/26]
  // Each Phase: player to pay or pass; pay for auxillary [~9/23]
  // Setup: display Production Tokens [10/1]
  // Any Phase: Zcharo offerAction one level higher [11/19]
  // Discover: advancement bonus; give E,G,C; Move(3) R2; doImmediate: [10/1]
  // Discover: present Production Tokens, allow selection & placement for Harvest(2); Build(1,3) Foundation [10/1]
  // Discover: click to select Primary & Auxillary Research. (inc ResearchLevel) [~9/28]
  // Build: D&D a Foundation; D&D a Building; [~9/29] w/gemLocks
  // Harvest: click-to-Harvest (enable eligble Regions) E, G, C, R, %, etc (ProdToken) [~9/29]
  // Harvest: highlight harvestable ProdTokens [10/4]
  // Harvest: Circadian Harvest from Ship [12/8]
  // Harvest: Counter in Base, similar to Recruit
  // Recruit: click-to-Recruit [done] (Oxataya: option to move Fighters to Strongholds)
  // Recruit: Aux: select/deploy (& pay gem) Leader: offerRecruitUpgrade('L') [12/20]
  // Move: offerPrimaryAndAux() [10/6]
  // Move: select & show 'bridge' between src->dest Region. [9/16]
  // Move: select Fighters & Leaders, Drag to next Region. Fighters[9/16]
  // Move: delete moveInPlay when incr --> 0 (conservation of movepoints) [~done]
  // Move: hack so swamps are adjacent for Leyrein: TeleGraphic [9/21]
  // Move: Aux: select Leader card to upgrade (& pay gem). [10/6]
  // Move: Dropship on Mtn [10/12]
  // Move: Dropship (MP > 0); decrement MP; Load & Unload (MP or end of Move) [10/13]
  // Move: Dropship unload at end of Move: emptyTheDropship [12/10]
  // Move: offerUpgradeLeader('U') [12/20]
  // Combat: choose opponent, (enable Ochara) [10/23]
  // Combat: choose wheel, card; commit --> reveal
  // Combat: auto resolve, remove casualties/buildings, [10/23]
  // Combat: assign Fame (AI, Zcharo, JReyak, Oxataya)
  // Combat: GUI for Retreat/Redeploy ~[10/23]
  // Income: choose E/C, E/%; <-- button are active, just do it.
  // Income: compute/choose Region Count (AI, Circadian); enable Redeploy,
  // Income: Attribute Upgrade (various effects)
  // Income: Faction specific Income: Leyrien,
  // Relics: Win?; assign Relic do Bonus (Research, Upgrade-Circadian)
  // ... next round


  /** Faction's turn to Move, with nMove movepoints */

  /** player currently enabled to Move (not always curPlayer!) controls visibility of MoveIcon & (fighters == 0) */
  movePlayer?: Player;
  /** initial number of move points, for resetMove */
  movePoints = 0;

  /** endMove phase: erase movesInPlay, set FoT.fighterCounter vis */
  endMoveFaction() {
    if (!this.movePlayer) return;
    const faction = this.movePlayer.faction;
    this.movePlayer.movesInPlay.forEach(mip => mip.parent?.removeChild(mip));
    this.movePlayer.movesInPlay.length = 0;
    this.movePlayer = undefined;
    const moveCounter = faction.player.panel.baseTile.moveCounter;
    moveCounter.value = 0;
    moveCounter.visible = false;
    faction.endMove();                 // Leyrien, Circadian?
    faction.player.setAllFighterVis(); // touch all FoT, setting visibility
    this.table.stage.update();
  }

  /** undo, stop and re-start moveFaction() */
  resetMove() {
    if (!this.movePlayer) return;
    const faction = this.movePlayer.faction
    ; (faction as Circadian).dropship?.resetDropship();
    this.movePlayer.fotPresence.forEach(fot => fot.resetFoT());
    this.endMoveFaction();                       // this.movePlayer = undefined
    faction.moveFaction(this.movePoints);  // this.movePlayer = faction.player;
  }

  newBattle(bf: BattleFoTs) {
    return new Battle(bf);
  }

  /** Remove empty FoTs, before Combat & after each Battle is resolved */
  removeEmptyFoTs() {
    this.tilesInPlay.forEach(tile => {
      tile.factions.forEach((fot, n) => fot?.isOccupied || (tile.factions[n] = undefined))
    })
  }

  /** Tiles with given Faction and another FoT */
  conflictTiles(facId: FactionId) {
    return this.tilesInPlay.filter(tile => tile.hasFoT(facId)?.isOccupied && tile.factionsPresent.length > 1)
  }

  /** list each pair of [FoT(pid), FoT]; initiator is in slot[0] */
  battleFoTs(confTiles: ChaosTile[], facId: FactionId) {
    const battles = [] as [FactionOnTile, FactionOnTile][];
    confTiles.forEach(ctile => {
      const pfot = ctile.hasFoT(facId)!.clearWheel;  // assert pfot is non-null & isOccupied
      ctile.factionsPresent.filter(fot => (fot !== pfot) && battles.push([pfot, fot.clearWheel]) )
    })
    return battles;
  }

  get dieRoll() {
    return permute([1, 2, 2, 3, 3, 4])[0];
  }

  /** return { strength, damage, shields } */
  resolveWheel(fot: FactionOnTile): BattleSAD {
    const wheel = fot.wheel!, card = fot.tcard;
    let [str, txt] = fot.faction.strengthInRegion(fot.tile);
    let [atk, atxt] = fot.faction.attackInRegion(fot.tile);
    let [def, dtxt] = fot.faction.defenceInRegion(fot.tile);
    let die = 0, cstr = 0;
    const nleft = card?.nLeft ?? 1, nright = card?.nRight ?? 1;
    const dieRoll = this.dieRoll;

    if (wheel == 'dRd') {
      def += card ? (nleft + nright) : - 2;
    } else if (wheel == 'd_s') {
      def += nleft;
      str += (cstr = nright);
    } else if (wheel == 's_a') {
      str += (cstr = nleft);
      atk += nright;
    } else if (wheel == 'a4a') {
      atk += nleft + nright;
    } else if (wheel == 'aDs') { if (fot.player.gems < 1) debugger;
      fot.player.gems -= 1;
      atk += nleft;
      str += (cstr = nright) + (die = dieRoll);
    } else if (wheel == 'sDd') {
      fot.player.gems -= 1;
      str += (cstr = nleft) + (die = dieRoll);
      def += nright;
    }
    if (die == 1) def += 1;
    def = Math.max(0, def);
    atk = Math.max(0, atk);
    card?.pFunc?.();   // TODO: all of this...
    console.log(stime(this, `.Wheel: ${fot.facId}`), { wheel, str, atk, def, die, cstr, txt })
    return { str, atk, def, die, wheel, card }
  }

        // resolve battle
        // commit and resolve (lose: Leaders, Fighters, Buildings) (retreat: Leader, redeploy)
        // -- auto if no choices [or no conflict]
        // after Battle: advance Fame for Oxataya, JRayek, [Zcharo, AI, Leyrien]
        // -- test for WIN
  /** resolve strength, damage-shields, remove losing units/buildings */
  resolveBattle(battle: Battle, cb: CB) {
    // BattleSAD[]: wheel, card, str, atk, def, die, cstr, txt
    const sad = battle.fots.map(fot => this.resolveWheel(fot));
    // TODO: Oachra
    const maxStr = sad[0].str >= sad[1].str ? 0 : 1;
    const retreat = (sad[0].wheel == 'dRd' && sad[1].wheel == 'dRd') ? maxStr // stronger retreats
                  : sad[0].wheel == 'dRd' ? 0    // initiator
                  : sad[1].wheel == 'dRd' ? 1    // defender
                  : undefined;                   // nobody
    const [fot0, fot1] = battle.fots;
    const winner = (retreat != undefined ? (1 - retreat) : maxStr) as 0 | 1;
    const wound0 = Math.min(4, fot0.fighters, Math.max(0, sad[1].atk - sad[0].def)); // wounds received
    const wound1 = Math.min(4, fot1.fighters, Math.max(0, sad[0].atk - sad[1].def));
    battle.result = { winner, retreat, wounds: [wound0, wound1], sad, txt: '' }
    console.log(stime(this, `.Battle: result =`), { winner, retreat, w0: wound0, w1: wound1, sad } );
    battle.fots.forEach(fot => fot.battleResult(battle));
    this.displayResult(battle, () => {
      battle.fots.forEach(fot => {
        fot.player.panel.battlePanel.visible = false;
        fot.tcard?.moveTo(this.table.cardDiscard.hex as Hex2)
      });

      // now: inflict the damage:
    fot0.faction.woundOtherFighters(wound1, fot1); // AI may override/augment; Jrayek.aggressive
    fot1.faction.woundOtherFighters(wound0, fot0);
    // remove buildings of loser:
    const loserFoT = [fot1, fot0][winner];
    const loserBldgs = loserFoT.buildings.slice();

    loserFoT.buildings.length = 0;
    loserBldgs.forEach(bldg => {
      bldg.sendHome();
      const bonus = bldg.found.bonus;    //  E2, C, G1
      bldg.player.faction.doImmediateBonus(bonus)
    })
    // remove Units of loser:
    if (retreat !== undefined) {
      // if loser Retreats, deal with that:
      const rfot = battle.fots[retreat];
      const leadersToBase = () => {
        // remaining Leaders go to baseTile (after Zoey decides)
        rfot.leaders.forEach(ldr => {
          rfot.player.panel.baseTile.getFoT(ldr.player).addLeader(ldr);
        })
      }
      rfot.player.retreat(rfot, leadersToBase);       // ASYNC!  fighters 'reploy' as retreat:
    } else {
      // defeated Fighters to Base, Leaders.sendHome()
      loserFoT.leaders.slice().forEach(ldr => ldr.sendHome());
      loserFoT.leaders.length = 0;
      loserFoT.player.panel.baseTile.getFoT(loserFoT.player).addFighter(loserFoT.fighters, loserFoT);
    }
    cb();
  })
  }

  displayResult(battle: Battle, cb: CB) {
    // show: winner [retreat]
    // fac0: str, 1.atk - def, battel.result.wounds0
    // fac1: str, 0.atk - def, battel.result.wounds1
    // const resultPanel = new NamedContainer('result')
    const { fots, result } = battle;
    const { winner, retreat, wounds, sad, txt } = result!;
    let str = `Victor: ${fots[winner].faction.facName}`;
    if (retreat !== undefined) {
      str = `${str} [${fots[retreat].faction.facName} retreats]`
    }
    const f0 = fots[0], f1 = fots[1], n0 = f0.faction.facName, n1 = f1.faction.facName;
    const pn =  20 - (n0.length + n1.length)
    const padn = ''.padStart(pn)
    const padk = ''.padStart((n0.length + n1.length)/2);
    const padw = ''.padStart(pn-3);
    str = `${str}\n${n0}${padn}${n1}`

    const keys = ['str', 'die', 'atk', 'def'] as (keyof BattleSAD)[];
    keys.forEach(k => {
      str = `${str}\n${sad[0][k] ?? 0}${padk}:${k}:${padk}${sad[1][k] ?? 0}`
    })
    str = `${str}\nwounded: ${wounds[0]}${padw}wounded: ${wounds[1]}`;
    const resultText = new TextInRect(str, { bgColor: 'rgba(194, 194, 194, 0.75)' })
    resultText.x  = f0.tile.x; resultText.y = f0.tile.y;
    this.table.hexMap.mapCont.overCont.addChild(resultText);
    const done = () => {
      resultText.parent.removeChild(resultText);
      cb();
    }
    resultText.on(S.click, done, resultText, true);
    resultText.stage.update();
  }

  brake = false; // for debugger
  /** for conditional breakpoints while dragging; inject into any object. */
  toggleBrake() {
    const brake = (this.brake = !this.brake);
    ;(this.table as any)['brake'] = brake;
    ;(this.hexMap.mapCont.markCont as any)['brake'] = brake;
    console.log(stime(this, `.toggleBreak:`), brake)
  }

  override bindKeys(): void {
    super.bindKeys();
    const table = this.table;
    KeyBinder.keyBinder.setKey('C-d', () => this.toggleBrake());
    KeyBinder.keyBinder.setKey('r', () => this.resetMove())
    KeyBinder.keyBinder.setKey('M-c', () => {
      const tp=TP, tpl=TPLib
      const scale = TP.cacheTiles
      table.reCacheTiles()}
    )
    KeyBinder.keyBinder.setKey('B', () => this.curPlayer.faction.offerBuildAction(2, ()=>{}, 'B key'))
    KeyBinder.keyBinder.setKey('R', () => this.curPlayer.faction.offerRecruit(2, ()=>{}))
    KeyBinder.keyBinder.setKey('H', () => this.curPlayer.faction.offerHarvestActions(2, ()=>{}))
    KeyBinder.keyBinder.setKey('M', () => this.curPlayer.faction.moveFaction()); // use nPrimary()
    KeyBinder.keyBinder.setKey('C-M', () => this.endMoveFaction());
  }
}
