import type { AppState, BatterBox, Player } from "./types";

const ownPlayers: Omit<Player, "rowId" | "batterBox">[] = [
  { battingOrder: "1", positionNumber: "3", jerseyNumber: "3", name: "川崎" },
  { battingOrder: "2", positionNumber: "8", jerseyNumber: "5", name: "小山" },
  { battingOrder: "3", positionNumber: "1", jerseyNumber: "10", name: "高市" },
  { battingOrder: "4", positionNumber: "2", jerseyNumber: "2", name: "牛山" },
  { battingOrder: "5", positionNumber: "5", jerseyNumber: "6", name: "塚本" },
  { battingOrder: "6", positionNumber: "4", jerseyNumber: "1", name: "湊谷" },
  { battingOrder: "7", positionNumber: "7", jerseyNumber: "9", name: "入澤" },
  { battingOrder: "8", positionNumber: "6", jerseyNumber: "4", name: "松長" },
  { battingOrder: "9", positionNumber: "9", jerseyNumber: "14", name: "植原" },
  { battingOrder: "", positionNumber: "", jerseyNumber: "11", name: "平木" },
  { battingOrder: "", positionNumber: "", jerseyNumber: "8", name: "橋本" },
  { battingOrder: "", positionNumber: "", jerseyNumber: "12", name: "浅井" },
  { battingOrder: "", positionNumber: "", jerseyNumber: "7", name: "望月" },
  { battingOrder: "", positionNumber: "", jerseyNumber: "13", name: "伊藤" }
];

export const maxOrderRows = 21;
// A roster still has 21 players. Nine extra row IDs let the batting slots
// stay anonymous until those same players are identified at the plate.
export const maxRosterPlayers = maxOrderRows;
export const maxLineupRows = 9 + maxRosterPlayers;

export function hasPlayerInfo(p: Player) {
  return !!(p.jerseyNumber.trim() || p.name.trim());
}

export function hasRosterSpace(rows: Player[]) {
  return rows.filter(hasPlayerInfo).length < maxRosterPlayers;
}

function getDefaultBatterBox(jerseyNumber: string): BatterBox {
  return ["10", "11", "13", "14"].includes(jerseyNumber) ? "left" : "right";
}

export const initialState: AppState = {
  ownTeam: {
    id: "higashimurayama-dream",
    name: "東村山ドリーム",
    shortName: "東村山",
    color: "red",
    colorHex: "#ff4048",
    battingSide: "top"
  },
  opponentTeam: {
    name: "",
    color: "blue",
    colorHex: "#2a8dff"
  },
  ownOrder: ownPlayers.map((player, index) => ({
    ...player,
    batterBox: getDefaultBatterBox(player.jerseyNumber),
    rowId: `own-${player.jerseyNumber || index}`
  })),
  opponentOrder: Array.from({ length: maxOrderRows }, (_, index) => ({
    rowId: `opponent-${index + 1}`,
    battingOrder: "",
    positionNumber: "",
    jerseyNumber: "",
    name: "",
    batterBox: "right"
  })),
  game: {
    inning: 1,
    half: "表",
    balls: 0,
    strikes: 0,
    outs: 0,
    ownScore: 0,
    opponentScore: 0,
    ownBattingOrder: 1,
    opponentBattingOrder: 1,
    battingOrder: 1,
    currentBatterJerseyNumber: "3",
    currentOpponentBatterJerseyNumber: "",
    currentPitcherJerseyNumber: "",
    currentOpponentPitcherJerseyNumber: "",
    hitType: "",
    firstPitchEntered: false,
    gameStarted: false,
    runnerFirst: false,
    runners: {
      first: null,
      second: null,
      third: null
    }
  },
  plate: {
    pitches: [],
    result: "",
    outNumber: 0
  },
  promptedBatterKeys: [],
  scoreLog: []
};
