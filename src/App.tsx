import { DefenseEditor, DefenseField } from "./DefenseEditor";
import { availableBench, pendingFielders, previewDefense, observeUnlinkedOpponentPitcher, type DefenseDraft } from "./defense";
﻿import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SettingsButton, TeamColorDialog } from "./Settings";
import { useMarks } from "./preferences";
import { defaultMarks, displayMark, reserveLabel, pitchSymbol, type Marks } from "./notation";
import { bindSingleTap } from "./singleTap";
import type { CSSProperties, Dispatch, KeyboardEvent, PointerEvent, SetStateAction } from "react";
import type {
  AdvanceReason,
  DroppedStrikeCause,
  AppState,
  BaseKey,
  BatterRecord,
  BatterBox,
  PitchType,
  Player,
  HitType,
  RunnerDestination,
  RunnerSource,
  RunnerState,
  ScoreCellMark,
  ScoreLogEntry,
  TabKey,
  TeamKey
} from "./types";
import { startCorrection, mergeCorrection, restoreCorrectionLineup, restoreCorrectionPinchHitter, restoreCorrectionTieBreak } from "./correction";
import { fieldHint } from "./fieldHints";
import { separateThrow } from "./fieldGeometry";
import { fieldZones, infieldPickupZone, ZoneIcon, BallAtPoint, PitchFlight, ContactFlight, ThrowFlight, HIT_START_MS, type HitZone } from "./FieldMarks";
import { downloadSheets } from "./scorePdf";
import { GameResult, GameFileDialog, TransferIcon, type FileAction } from "./GameFiles";
import { ScoreLegend } from "./ScoreLegend";
import { BatterChangeWave, ScoreInk } from "./ScoreInk";
import { Lesson, LessonFinish, lessonStep, lessonDestination, type OutputLesson } from "./Lesson";
import { practiceId, practiceMemo, practiceState, preparePracticeRelay, sampleId } from "./sample";
import { initialState, maxOrderRows } from "./data";
import {
  addOwnReserve, blankOwnOrder, newGameWithStarters, ownTeamWithName, saveStartingOrder
} from "./startingOrder";
import { reviseDefense } from "./orderCorrection";
import { defenseRevisions, restoreCorrectionDefense, type DefenseRevision } from "./defenseRevision";
import { correctStarters, getStarters, editPlayerInfo, opponentRegistration, registerOpponentPlayer, type PlayerInfoField } from "./starterCorrection";
import { buildBatterAdvancePathD, buildLaterAdvancePathD, correctionGuide, SCORE_MATRIX_HIT_PATHS, FIRST_BASE_LINE, getFlyOutArcPath, getScoreMarkVisual, INFIELD_ARC, isNonHitAdvance, layoutPitches, layoutScoreMarks, scoreDisplayMarks, scoreInkScale } from "./scorebookGeometry";
import type { ScoreMarkArea, ScoreMarkPlacement } from "./scorebookGeometry";
import type { GameRecord, GameSummary, StateSnapshot } from "./persistence";
import { dismissFirstHint, showFirstHint, createNewGameId, deleteGame, loadGame, loadGameIndex, saveGame, stripScoreLog } from "./persistence";
import {
  addDelivery, explainAtBat, battingTotals, chargeStrikeoutToPreviousBatter, runsBattedIn, formatInnings, pitcherNumber, pitchingTotals, sameBatter,
  advanceReasonLabels,
  isBattingInterference,
  runnerAdvanceReasons,
  advanceRunner,
  applyFieldOut,
  applyHomeRun,
  applyHomeRunnerOut,
  applyInitialFieldError,
  applyThrowError,
  undoThrowError,
  isPitchMisplay,
  setDroppedStrikeCause,
  applyPitch,
  buildCurrentScoreCellMarks,
  buildHomeRunnerOutMarks,
  buildRunnerScoreCellMarks,
  buildScoreLogEntry,
  canUseDroppedThirdStrike, isStrikeout,
  canStartTieBreak, startTieBreak, removeUnusedTieBreak, battingTrip,
  classifyCurrentPlay,
  confirmPlateAppearance,
  fieldOutResultLabels,
  formatBasePlay,
  formatPlateMemo,
  formatCaughtStealingResultLabel,
  formatFlyOutResultLabel,
  formatJerseyNumber,
  formatPlayerLabel,
  getBattingTeamKey,
  getBatterHistory,
  selectBenchRunner, playerBattingTotals,
  getPitcherChanges, type PitcherChange,
  selectBenchBatter, assignPosition, exchangePlayers, changePitcher, updateLineup,
  getCurrentBatter,
  getCurrentOpponentBatter,
  getCurrentOwnBatter,
  getCurrentScoreLogKey,
  getCurrentAdvancePlayGroup,
  getLatestScoreLogEntries,
  getRunnerScoreLogIndex,
  getScorebookColumns,
  getScoreLogKey,
  getScoreHitType,
  getDuplicateValues,
  getDoublePlayParts, multipleOutLabel,
  type DoublePlayPart,
  coverSequence,
  getForcedRunnerBase,
  forcedRunnerBases,
  getFlyThrowOut,
  isCurrentBatterPlateAppearanceComplete,
  isCurrentBatterRunner as isScorebookCurrentBatterRunner,
  isOwnBattingNow,
  moveRunnerToDestination,
  releaseRetiredBase,
  normalizeNumber,
  refreshScoreLogWithRunners,
  shouldShowScorebookInningEndSlash,
  type ScoreCellPendingOut
} from "./scoreRules";

type DialogMode = "batter" | "pitcher" | null;
const baseNames = { first: "一塁", second: "二塁", third: "三塁" } as const;
type PendingFieldError = { nodeId: string; homeRunnerId?: string };
type PendingFieldOut = ScoreCellPendingOut & { nodeId: string; playOrder?: number };
type PitchAdvanceType = Extract<PitchType, "ball" | "dead">;
type PendingPitchContext = "live-count" | "dead-ball" | null;
type PitchInputOrigin = "button" | "field-foul";
type PitchAdvanceRequest = {
  id: number;
  type: PitchAdvanceType;
};
type CorrectionSession = {
  original: GameRecord;
  working: GameRecord;
  returnHistory: AppState[];
  startIndex: number;
};

const FIELD_IMAGE_WIDTH = 1254;
// Match the extended outfield in school-field.svg. All anchors, including
// the hit markers in FieldMarks.tsx, use the same 1254 × 1380 coordinate space.
const FIELD_IMAGE_HEIGHT = 1380;

const FIELD_IMAGE_POINTS = {
  "base-first": { x: 913.03, y: 832.84 },
  "base-second": { x: 626.48, y: 581.05 },
  "base-third": { x: 340.97, y: 832.84 },
  "base-home": { x: 626.39, y: 1103.12 },
  "foul-zone-left": { x: 274, y: 950 },
  "foul-zone-right": { x: 980, y: 950 },
  "foul-zone-back": { x: 627, y: 1318 },
  "position-1": { x: 627, y: 852 },
  "position-2": { x: 627, y: 1186 },
  "position-3": { x: 849, y: 780 },
  "position-4": { x: 757, y: 618 },
  "position-5": { x: 405, y: 780 },
  "position-6": { x: 497, y: 618 },
  "position-7": { x: 260, y: 304 },
  "position-8": { x: 627, y: 229 },
  "position-9": { x: 994, y: 304 },
  "runner-slot-first": { x: 1030, y: 859 },
  "runner-slot-second": { x: 753, y: 460 },
  "runner-slot-third": { x: 224, y: 859 },
  "batter-box-left": { x: 682.85, y: 1063 },
  "batter-box-right": { x: 571.47, y: 1063 }
} as const;

function batterAsset(ownBatting: boolean) {
  return ownBatting ? "assets/batter-red.svg" : "assets/batter-blue.svg";
}

const DROPPED_STRIKE_CALL = "dropped-third-strike-first";
type DroppedStrikeCall = DroppedStrikeCause | "out" | "pending" | null;

function getDroppedStrikeCall(state: AppState, outs: PendingFieldOut[]): DroppedStrikeCall {
  const runner = state.game.runners.first;
  if (state.plate.result !== advanceReasonLabels["dropped-third-strike"] || !runner || !isScorebookCurrentBatterRunner(state, runner)) return null;
  if (outs.some(out => out.nodeId === DROPPED_STRIKE_CALL)) return "out";
  // A drag to first starts a dropped third strike without assuming a passed ball.
  return runner.scoreCard.droppedStrikeCause ?? "pending";
}

const RUNNER_RED_ASSET = "assets/runner-red.svg";
const RUNNER_BLUE_ASSET = "assets/runner-blue.svg";
const RUNNER_PROGRESS_RANK: Record<RunnerSource | RunnerDestination, number> = {
  batter: 0,
  first: 1,
  second: 2,
  third: 3,
  home: 4
};

function ScoreMarkIcon({ type, className = "" }: { type: Exclude<PitchType, "strike">; className?: string }) {
  const prefs = useMarks();
  const symbol = prefs[type];
  if (symbol === "◎") {
    return (
      <svg className="pitch-mark-icon" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9">
        <circle cx="10" cy="10" r="8" />
        <circle cx="10" cy="10" r="4.1" />
      </svg>
    );
  }

  if (symbol === "×") {
    return (
      <svg className={`pitch-mark-icon stroke-mark ${className}`.trim()} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 6 L18 18" />
        <path d="M18 6 L6 18" />
      </svg>
    );
  }

  if (symbol === "●") {
    return (
      <svg className={`pitch-mark-icon fill-mark ${className}`.trim()} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="6.6" />
      </svg>
    );
  }

  if (symbol === "△") {
    return (
      <svg className={`pitch-mark-icon stroke-mark ${className}`.trim()} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 5 L19 18 H5 Z" />
      </svg>
    );
  }

  if (type !== "dead") {
    return <svg className="pitch-mark-icon" viewBox="-50 -50 100 100" aria-hidden="true">
      {renderScorePitchSymbol(symbol, 0, 0, 1.25, type, "currentColor")}
    </svg>;
  }
  return (
    <svg className={`pitch-mark-icon text-mark dead-mark ${className}`.trim()} viewBox={prefs.dead.length > 2 ? "-5 0 38 20" : "0 0 28 20"} aria-hidden="true">
      <text x="14" y="10.5">
        {prefs.dead}
      </text>
    </svg>
  );
}

function moveRow<T>(rows: T[], fromIndex: number, toIndex: number) {
  const next = [...rows];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function hexToRgbChannels(hex: string) {
  const normalized = hex.trim().replace("#", "");
  if (normalized.length !== 6) return "0 0 0";

  const r = Number.parseInt(normalized.slice(0, 2), 16);
  const g = Number.parseInt(normalized.slice(2, 4), 16);
  const b = Number.parseInt(normalized.slice(4, 6), 16);

  if ([r, g, b].some((value) => Number.isNaN(value))) return "0 0 0";
  return `${r} ${g} ${b}`;
}

function getBroadcastTeamName(name: string) {
  const normalizedName = name.trim();
  if (!normalizedName) return "";
  if (normalizedName === "\u76f8\u624b\u30c1\u30fc\u30e0" || normalizedName === "\u672a\u8a2d\u5b9a") return normalizedName;
  if (normalizedName.includes(" ")) {
    const parts = normalizedName.split(/\s+/);
    return parts[parts.length - 1] ?? normalizedName;
  }

  const suffixes = [
    "ドリーム",
    "スターズ",
    "クラブ",
    "ファイターズ",
    "ジャイアンツ",
    "イーグルス",
    "タイガース",
    "ベアーズ",
    "ホークス",
    "Dream",
    "Stars",
    "Club",
    "Fighters",
    "Giants",
    "Eagles",
    "Tigers",
    "Bears",
    "Hawks"
  ];
  const suffix = suffixes.find((teamSuffix) => normalizedName.endsWith(teamSuffix));
  if (suffix) return suffix;

  const japanesePrefix = normalizedName.match(/^[\u3400-\u9fff々〆ヶ]+(.+)$/u);
  return japanesePrefix?.[1] || normalizedName;
}

function getOpponentName(state: AppState) {
  return state.opponentTeam.name || "\u76f8\u624b\u30c1\u30fc\u30e0";
}

export function App() {
  const [state, setState] = useState<AppState>(initialState);
  const [currentGameId, setCurrentGameId] = useState<string | null>(null);
  const [hint, setHint] = useState(showFirstHint);
  const [saveFailed, setSaveFailed] = useState(false);
  const justLoaded = useRef(false);
  const practicing = currentGameId === practiceId;
  useEffect(() => { dismissFirstHint(); }, []);
  const [gameIndex, setGameIndex] = useState<GameSummary[]>(() => loadGameIndex());
  const [preAtBatSnapshots, setPreAtBatSnapshots] = useState<StateSnapshot[]>([]);
  const preAtBatSnapshotRef = useRef<StateSnapshot>(stripScoreLog(initialState));
  const openingOrders = useRef<GameRecord["openingOrders"]>(undefined);
  const [confirmDialog, setConfirmDialog] = useState<{ message: string; confirmLabel?: string; onConfirm: () => void } | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>("score");
  const [outputTeamKey, setOutputTeamKey] = useState<TeamKey | null>(null);
  const [dialogMode, setDialogMode] = useState<DialogMode>(null);
  const [pinchBase, setPinchBase] = useState<BaseKey | null>(null);
  const [defense, setDefense] = useState<DefenseDraft | null>(null);
  const [forceRegistration, setForceRegistration] = useState(false);
  const [selected, setSelected] = useState<OrderActions["selected"]>(null);
  const [dragging, setDragging] = useState<{ teamKey: TeamKey; rowId: string } | null>(null);
  const [fieldSelection, setFieldSelection] = useState<string | null>(null);
  const [needsPlateConfirm, setNeedsPlateConfirm] = useState(false);
  const [contactStarted, setContactStarted] = useState(false);
  const [fieldResetToken, setFieldResetToken] = useState(0);
  const [pendingFieldOuts, setPendingFieldOuts] = useState<PendingFieldOut[]>([]);
  const [pendingFieldErrors, setPendingFieldErrors] = useState<PendingFieldError[]>([]);
  const [pitchAdvanceRequest, setPitchAdvanceRequest] = useState<PitchAdvanceRequest | null>(null);
  const [pendingPitchContext, setPendingPitchContext] = useState<PendingPitchContext>(null);
  const [liveScorePreviewActive, setLiveScorePreviewActive] = useState(false);
  const [plateActionsLocked, setPlateActionsLocked] = useState(false);
  const [historyDepth, setHistoryDepth] = useState(0);
  const historyStackRef = useRef<AppState[]>([]);
  const playSnapshotTaken = useRef(false);
  const [showIntro, setShowIntro] = useState(false);
  const [orderLesson, setOrderLesson] = useState<"roster" | "swap" | "opponent" | "order">("roster");
  const [pdfLessonError, setPdfLessonError] = useState("");
  const gameSetButton = useRef<HTMLButtonElement>(null);
  const [gameSetVisible, setGameSetVisible] = useState(false);
  const [outputLesson, setOutputLesson] = useState<OutputLesson>("runnerWP");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [correctionConflict, setCorrectionConflict] = useState("");
  const [correctionActive, setCorrectionActive] = useState(false);
  const correctionRef = useRef<CorrectionSession | null>(null);
  const [defenseEdit, setDefenseEdit] = useState<{
    options: DefenseRevision[]; index: number; error?: string;
  } | null>(null);
  const revision = defenseEdit?.options[defenseEdit.index];

  const gamePhase = correctionActive ? "live" : state.game.gameEnded ? "ended" : state.game.gameStarted ? "live" : "ready";
  const canScore = gamePhase === "live";
  const betweenPlays = canScore && !correctionActive && !needsPlateConfirm &&
    !plateActionsLocked && !pitchAdvanceRequest && !fieldSelection && !contactStarted;
  const showGameSet = betweenPlays && !defense;
  const showTieBreak = showGameSet && !practicing && canStartTieBreak(state);

  // Only the chevron scrolls the score view. Keep the offscreen controls
  // out of the tab order until the scroll animation has revealed them.
  useLayoutEffect(() => {
    const button = gameSetButton.current;
    if (!button) {
      setGameSetVisible(false);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setGameSetVisible(entry.intersectionRatio >= .95);
    }, { root: button.closest(".score-view"), threshold: .95 });
    observer.observe(button);
    return () => observer.disconnect();
  }, [showGameSet, activeTab]);

  function scrollGameControls() {
    const view = gameSetButton.current?.closest(".score-view");
    if (!view) return;
    view.scrollTo({ top: gameSetVisible ? 0 : view.scrollHeight,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  function currentRecord(): GameRecord {
    return { state, notes, preAtBatSnapshots, currentAtBatStartSnapshot: preAtBatSnapshotRef.current,
      openingOrders: openingOrders.current };
  }

  function clearPitchHistory() {
    playSnapshotTaken.current = false;
    historyStackRef.current = [];
    setHistoryDepth(0);
  }

  useEffect(() => {
    if (!currentGameId || practicing || correctionActive) return;
    if (justLoaded.current) {
      justLoaded.current = false;
      return;
    }
    // An animated field play is provisional. Its verdict lives in the field
    // component, so never persist half of it as a completed play.
    if (needsPlateConfirm || pitchAdvanceRequest) return;
    if (!state.game.gameStarted && !state.scoreLog.length) preAtBatSnapshotRef.current = stripScoreLog(state);
    const ok = saveGame(currentGameId, currentRecord());
    setSaveFailed(!ok);
    setGameIndex(loadGameIndex());
  }, [state, preAtBatSnapshots, currentGameId, notes, correctionActive, needsPlateConfirm, pitchAdvanceRequest]);

  function applyRosterEdit({ record, history }: { record: GameRecord; history: AppState[] }) {
    openingOrders.current = record.openingOrders;
    historyStackRef.current = history;
    preAtBatSnapshotRef.current = record.currentAtBatStartSnapshot;
    setPreAtBatSnapshots(record.preAtBatSnapshots);
    setState(record.state);
  }

  const session = correctionRef.current;
  const defenseStaged = session && session.working !== session.original;
  const editCell = session && getLatestScoreLogEntries(session.working.state.scoreLog)[state.scoreLog.length];
  const canEditDefense = editCell && getScoreLogKey(editCell.entry) === getCurrentScoreLogKey(state) &&
    !editCell.entry.tieBreakBase && !state.plate.pitches.length && !state.plate.confirmedPlayCount;
  const starterCorrection: StarterCorrection | undefined =
    !currentGameId || practicing || !state.game.gameStarted || needsPlateConfirm || pitchAdvanceRequest || correctionActive
      ? undefined : {
        description: "試合開始時の打順・守備位置を直します。",
        get: team => getStarters(currentRecord(), team),
        apply(team, rows) {
          const result = correctStarters(currentRecord(), team, rows, historyStackRef.current);
          if ("conflict" in result) return result.conflict;
          if (!saveGame(currentGameId, result.record)) return "訂正を保存できません。端末の空き容量と設定を確認してください。";
          justLoaded.current = true;
          applyRosterEdit(result);
          setSaveFailed(false);
          setGameIndex(loadGameIndex());
        }
      };

  function playBall() {
    if (gamePhase !== "ready" || confirmDialog) return;
    const next = { ...state, game: { ...state.game, gameStarted: true } };
    openingOrders.current = structuredClone({ ownOrder: next.ownOrder, opponentOrder: next.opponentOrder });
    preAtBatSnapshotRef.current = stripScoreLog(next);
    clearPitchHistory();
    setState(next);
  }

  function requestTieBreak() {
    if (!showTieBreak || dialogMode || confirmDialog) return;
    const next = startTieBreak(state);
    const { inning, battingOrder, runners } = next.game;
    setConfirmDialog({
      message: `${inning}回表からタイブレークを開始しますか？　二塁に${runners.second!.battingOrder}番、一塁に${runners.first!.battingOrder}番を置き、${battingOrder}番から打ちます。この裏も次の回以降も、ノーアウト一・二塁で始まります。`,
      confirmLabel: "開始する",
      onConfirm: () => {
        captureInputSnapshot(state);
        const start = stripScoreLog(next);
        setPreAtBatSnapshots(current => [...current, start, start]);
        preAtBatSnapshotRef.current = start;
        setState(next);
        resetTransientInputState();
        gameSetButton.current?.closest(".score-view")?.scrollTo({ top: 0, behavior: "instant" });
      }
    });
  }

  function requestGameSet() {
    if (!showGameSet || dialogMode || confirmDialog) return;
    setConfirmDialog({
      message: "試合を終了しますか？　終了後は新しいプレーを入力できません。記録済みの打席は「スコア出力」から修正できます。",
      confirmLabel: "試合を終了",
      onConfirm: () => {
        clearPitchHistory();
        resetTransientInputState();
        closeDialog();
        const end = removeUnusedTieBreak(state);
        if (end !== state) {
          setPreAtBatSnapshots(current => current.slice(0, end.scoreLog.length));
          preAtBatSnapshotRef.current = stripScoreLog(end);
        }
        setState({ ...end, game: { ...end.game, gameEnded: true } });
      }
    });
  }

  function handleStartNewGame(lesson = false) {
    openingOrders.current = undefined;
    setHint(false);
    const id = lesson ? practiceId : createNewGameId();
    const freshState = lesson ? practiceState() : newGameWithStarters();
    setShowIntro(lesson);
    if (lesson) {
      setOrderLesson("roster");
      freshState.opponentOrder = structuredClone(initialState.opponentOrder);
      freshState.opponentOrder[0].jerseyNumber = "1";
      freshState.opponentOrder[0].positionNumber = "1";
      freshState.opponentOrder[9].jerseyNumber = "11";
      freshState.opponentOrder[10].jerseyNumber = "12";
      freshState.game.currentOpponentBatterJerseyNumber = "1";
      freshState.game.currentOpponentPitcherJerseyNumber = "1";
    }
    freshState.game.inningPlateIndex = 0;
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString();
    setNotes({ date: local.slice(0, 10), time: local.slice(11, 16) });
    setOutputTeamKey(null);
    setState(freshState);
    setPreAtBatSnapshots([]);
    preAtBatSnapshotRef.current = stripScoreLog(freshState);
    clearPitchHistory();
    setActiveTab("order");
    setCurrentGameId(id);
  }

  function nextIntroTab() {
    if (activeTab === "order") setActiveTab("score");
    else if (activeTab === "score") setActiveTab("output");
    else {
      setShowIntro(false);
      setActiveTab("order");
    }
  }

  function handleResumeGame(id: string) {
    const record = loadGame(id);
    if (!record) return;
    setHint(false);
    justLoaded.current = true;
    openingOrders.current = record.openingOrders;
    setOutputTeamKey(null);
    setNotes(record.notes ?? {});
    setState(record.state);
    setPreAtBatSnapshots(record.preAtBatSnapshots);
    preAtBatSnapshotRef.current = record.currentAtBatStartSnapshot;
    clearPitchHistory();
    setActiveTab(id === sampleId ? "output" : "score");
    setCurrentGameId(id);
  }

  function handleDeleteGame(id: string) {
    deleteGame(id);
    setGameIndex(loadGameIndex());
  }

  function handleReturnToTitle() {
    if (saveFailed) {
      requestConfirm("保存できていない変更があります。変更を破棄して一覧に戻りますか？", leaveGame);
      return;
    }
    if (needsPlateConfirm || pitchAdvanceRequest) {
      requestConfirm("未確定のプレーを取り消して試合一覧に戻りますか？", leaveGame);
      return;
    }
    leaveGame();
  }

  function leaveGame() {
    closeDefense();
    resetTransientInputState();
    clearPitchHistory();
    closeDialog();
    setDragging(null);
    setSelected(null);
    setConfirmDialog(null);
    openingOrders.current = undefined;
    setState(initialState);
    setShowIntro(false);
    setOutputLesson("runnerWP");
    setPdfLessonError("");
    setNotes({});
    setPreAtBatSnapshots([]);
    preAtBatSnapshotRef.current = stripScoreLog(initialState);
    setSaveFailed(false);
    justLoaded.current = false;
    setCurrentGameId(null);
    window.scrollTo(0,0);
    setGameIndex(loadGameIndex());
  }

  function requestConfirm(message: string, onConfirm: () => void) {
    setConfirmDialog({ message, onConfirm });
  }

  function resetTransientInputState() {
    setPendingFieldOuts([]);
    setPendingFieldErrors([]);
    setPitchAdvanceRequest(null);
    setPendingPitchContext(null);
    setLiveScorePreviewActive(false);
    setPlateActionsLocked(false);
    playSnapshotTaken.current = false;
    setContactStarted(false);
    setNeedsPlateConfirm(false);
    setFieldSelection(null);
    setFieldResetToken((token) => token + 1);
  }

  function handleStartCorrection(index: number) {
    const original = currentRecord();
    const edit = startCorrection(original, index);
    if (!edit) return;
    correctionRef.current = {
      original, working: original,
      returnHistory: historyStackRef.current,
      startIndex: edit.starts.length
    };
    historyStackRef.current = [];
    setHistoryDepth(0);
    // v192 and earlier may have captured the first at-bat before gameStarted was set.
    edit.state.game.gameStarted = true;
    delete edit.state.game.gameEnded;
    setState(edit.state);
    setPreAtBatSnapshots(edit.starts);
    preAtBatSnapshotRef.current = stripScoreLog(edit.state);
    setCorrectionActive(true);
    resetTransientInputState();
    setActiveTab("score");
  }

  const stagedCount = correctionRef.current
    ? state.scoreLog.slice(correctionRef.current.startIndex).filter(e => !e.tieBreakBase).length : 0;

  function finishCorrection(edited?: AppState, starts = preAtBatSnapshots) {
    const session = correctionRef.current;
    if (!session) return;
    if (edited) {
      const defenseOnly = session.working !== session.original &&
        edited.scoreLog.length === session.startIndex && !edited.plate.confirmedPlayCount;
      const result = defenseOnly ? { record: session.working } : mergeCorrection(session.working,
        edited, starts, edited.plate.confirmedPlayCount ? preAtBatSnapshotRef.current : undefined, session.startIndex);
      if ("conflict" in result) {
        setCorrectionConflict(result.conflict);
        return;
      }
      if (session.original.state.game.gameEnded) result.record.state.game.gameEnded = true;
      openingOrders.current = session.working.openingOrders;
      setState(result.record.state);
      setPreAtBatSnapshots(result.record.preAtBatSnapshots);
      preAtBatSnapshotRef.current = result.record.currentAtBatStartSnapshot;
      // Old live undo frames contain the pre-edit log and would undo the whole correction.
      clearPitchHistory();
    } else {
      setState(session.original.state);
      setPreAtBatSnapshots(session.original.preAtBatSnapshots);
      historyStackRef.current = session.returnHistory;
      setHistoryDepth(session.returnHistory.length);
      preAtBatSnapshotRef.current = session.original.currentAtBatStartSnapshot;
    }
    setCorrectionConflict("");
    closeDefense();
    correctionRef.current = null;
    setCorrectionActive(false);
    closeDialog();
    resetTransientInputState();
    setActiveTab("output");
  }

  // A third out prepares the next half for input. After Game Set, keep the
  // last actual match-up on screen without changing the saved replay cursor.
  const last = state.scoreLog[state.scoreLog.length - 1];
  const finalPlate = gamePhase === "ended" && last?.showInningEndSlash &&
    !state.game.inningPlateIndex && !state.game.firstPitchEntered ? last : undefined;
  const fieldView = useMemo<AppState>(() => finalPlate ? {
    ...state,
    game: { ...state.game, inning: finalPlate.inning, battingOrder: finalPlate.battingOrder, outs: 3,
      half: (state.ownTeam.battingSide === "top") === (finalPlate.teamKey === "own") ? "表" : "裏" }
  } : state, [state, finalPlate]);
  const ownBatting = isOwnBattingNow(fieldView);
  const battingTeamKey = getBattingTeamKey(state);
  const currentBatter = getCurrentBatter(state);
  const needsBatterRegistration = !normalizeNumber(currentBatter?.jerseyNumber) ||
    (battingTeamKey === "opponent" && !practicing && !currentBatter?.positionNumber);
  const currentOwnBatter = getCurrentOwnBatter(state);
  const currentOpponentBatter = getCurrentOpponentBatter(state);
  const correctionGhostEntry = (() => {
    if (!correctionActive || !correctionRef.current) return null;
    const log = correctionRef.current.working.state.scoreLog;
    for (let index = log.length - 1; index >= 0; index -= 1) {
      const entry = log[index];
      if (getScoreLogKey(entry) === getCurrentScoreLogKey(state)) {
        return entry;
      }
    }
    return null;
  })();
  const latestHistorySnapshot = historyStackRef.current.length > 0 ? historyStackRef.current[historyStackRef.current.length - 1] : null;
  const scoreDisplayState = needsPlateConfirm && latestHistorySnapshot ? latestHistorySnapshot : state;
  // A provisional run must disappear as soon as that runner is called out.
  const scoreBoardState = !liveScorePreviewActive ? scoreDisplayState
    : pendingFieldOuts.some(out => out.destination === "home") ? pendingPlateState() : state;
  // Use the pre-play runners for identity, including runners now home or out.
  const runnerScoreBaseState = needsPlateConfirm && latestHistorySnapshot ? latestHistorySnapshot : state;
  const currentPitcher =
    state.ownOrder.find((player) => player.jerseyNumber && player.jerseyNumber === state.game.currentPitcherJerseyNumber) ??
    state.ownOrder.find((player) => player.positionNumber === "1");
  const opponentPitcher =
    state.opponentOrder.find((player) => player.jerseyNumber && player.jerseyNumber === state.game.currentOpponentPitcherJerseyNumber) ??
    state.opponentOrder.find((player) => player.positionNumber === "1");

  useEffect(() => {
    document.documentElement.style.setProperty("--own-team-color", state.ownTeam.colorHex);
    document.documentElement.style.setProperty("--own-team-color-rgb", hexToRgbChannels(state.ownTeam.colorHex));
    document.documentElement.style.setProperty("--opponent-team-color", state.opponentTeam.colorHex);
    document.documentElement.style.setProperty("--opponent-team-color-rgb", hexToRgbChannels(state.opponentTeam.colorHex));
  }, [state.ownTeam.colorHex, state.opponentTeam.colorHex]);

  useEffect(() => {
    const preventDefault = (event: Event) => event.preventDefault();
    const preventMultiTouchZoom = (event: TouchEvent) => {
      if (event.touches.length > 1) event.preventDefault();
    };
    const preventZoomWheel = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };

    document.addEventListener("gesturestart", preventDefault as EventListener, { passive: false });
    document.addEventListener("gesturechange", preventDefault as EventListener, { passive: false });
    document.addEventListener("gestureend", preventDefault as EventListener, { passive: false });
    document.addEventListener("touchstart", preventMultiTouchZoom, { passive: false });
    document.addEventListener("touchmove", preventMultiTouchZoom, { passive: false });
    window.addEventListener("wheel", preventZoomWheel, { passive: false });

    return () => {
      document.removeEventListener("gesturestart", preventDefault as EventListener);
      document.removeEventListener("gesturechange", preventDefault as EventListener);
      document.removeEventListener("gestureend", preventDefault as EventListener);
      document.removeEventListener("touchstart", preventMultiTouchZoom);
      document.removeEventListener("touchmove", preventMultiTouchZoom);
      window.removeEventListener("wheel", preventZoomWheel);
    };
  }, []);

  useEffect(() => {
    if (!currentGameId || activeTab !== "score") return;

    const scrollPosition = { x: window.scrollX, y: window.scrollY };
    const html = document.documentElement;
    const body = document.body;
    const previousHtmlOverflow = html.style.overflow;
    const previousHtmlOverscrollBehavior = html.style.overscrollBehavior;
    const previousBodyOverflow = body.style.overflow;
    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    // Keep touch hit testing in normal document coordinates after iOS rotates.
    // The score view provides its own internal scroll container.
    window.scrollTo(0, 0);

    return () => {
      html.style.overflow = previousHtmlOverflow;
      html.style.overscrollBehavior = previousHtmlOverscrollBehavior;
      body.style.overflow = previousBodyOverflow;
      window.scrollTo(scrollPosition.x, scrollPosition.y);
    };
  }, [currentGameId, activeTab, practicing]);

  useEffect(() => {
    if (!currentGameId || activeTab !== "score" || correctionActive || !canScore) return;
    if (practicing && (battingTeamKey !== "opponent" || state.scoreLog.length !== 4)) return;
    if (!needsBatterRegistration) return;

    const key = getCurrentBatterPromptKey(state);
    if (state.promptedBatterKeys.includes(key)) return;

    setState((current) => ({
      ...current,
      promptedBatterKeys: [...current.promptedBatterKeys, key]
    }));
    setForceRegistration(true);
    setDialogMode("batter");
  }, [currentGameId, activeTab, practicing, canScore, correctionActive, state.scoreLog.length, battingTeamKey, needsBatterRegistration, state.game.battingOrder, state.game.half, state.game.inning, state.promptedBatterKeys]);

  useEffect(() => {
    if (canScore && state.plate.result) setNeedsPlateConfirm(true);
  }, [canScore, state.plate.result]);

  const ownPositionDuplicates = useMemo(() => getDuplicateValues(state.ownOrder.slice(0,9), "positionNumber"), [state.ownOrder]);
  const opponentPositionDuplicates = useMemo(() => getDuplicateValues(state.opponentOrder.slice(0,9), "positionNumber"), [state.opponentOrder]);

  function getCurrentBatterPromptKey(current: AppState) {
    return `${getBattingTeamKey(current)}-${current.game.inning}-${current.game.half}-${current.game.battingOrder}`;
  }

  function captureInputSnapshot(current: AppState) {
    // One undo per confirmed play. Throws and delayed runner animations can
    // call this multiple times, including before React renders the first update.
    if (playSnapshotTaken.current) return;
    playSnapshotTaken.current = true;
    // Include pre-pitch lineup and pitcher changes when this plate is edited later.
    if (!current.plate.confirmedPlayCount && !current.plate.pitches.length && !current.plate.result) {
      preAtBatSnapshotRef.current = stripScoreLog(current);
    }
    historyStackRef.current = [...historyStackRef.current, structuredClone(current)];
    setHistoryDepth(historyStackRef.current.length);
  }

  function updateTeamOrder(teamKey: TeamKey, updater: (rows: Player[]) => Player[], record = true) {
    setState(current => updateLineup(current, teamKey,
      updater(teamKey === "own" ? current.ownOrder : current.opponentOrder), record));
  }

  function updateOrderValue(teamKey: TeamKey, rowId: string, field: PlayerInfoField, value: string) {
    const input = field === "name" ? value : value.trim();
    if (state.game.gameStarted && !correctionActive && !practicing) {
      applyRosterEdit(editPlayerInfo(currentRecord(), teamKey, rowId, field, input, historyStackRef.current));
      return;
    }
    updateTeamOrder(teamKey, rows => rows.map(row => row.rowId === rowId ? { ...row, [field]: input } : row));
  }

  function selectOrderRow(team: TeamKey, index: number) {
    if (state.game.gameStarted || state.game.gameEnded) return;
    setSelected(current => selectOrderTarget(current, team, index));
  }

  function commitOrder(team: TeamKey, rows: Player[]) {
    if (state.game.gameStarted || state.game.gameEnded) return;
    updateTeamOrder(team, () => rows, false);
    setSelected(null);
  }

  function reorder(teamKey: TeamKey, fromRowId: string, to: number) {
    if (state.game.gameStarted || state.game.gameEnded) return;
    if (practicing && (teamKey !== "own" || fromRowId !== initialState.ownOrder[1].rowId)) return;
    const rows = teamKey === "own" ? state.ownOrder : state.opponentOrder;
    const from = rows.findIndex(p => p.rowId === fromRowId);
    if (from < 0 || from >= 9 || to < 0 || to >= 9 || from === to) return;
    updateTeamOrder(teamKey, current => moveRow(current,from,to));
  }

  function requestPitchInput(type: PitchType, origin: PitchInputOrigin = "button") {
    if (!canScore || confirmDialog) return false;
    if (needsBatterRegistration && !correctionActive) {
      const key = getCurrentBatterPromptKey(state);
      const alreadyPrompted = state.promptedBatterKeys.includes(key);

      if (!alreadyPrompted) {
        setState((current) =>
          current.promptedBatterKeys.includes(key)
            ? current
            : {
                ...current,
                promptedBatterKeys: [...current.promptedBatterKeys, key]
              }
        );
        setForceRegistration(true);
        setDialogMode("batter");
        return false;
      }
    }

    if (type === "dead" || (type === "ball" && state.game.balls >= 3)) {
      setPendingPitchContext("dead-ball");
      setPitchAdvanceRequest({ id: Date.now(), type });
      return true;
    }

    captureInputSnapshot(state);
    setState((current) => applyPitch(current, type));
    setNeedsPlateConfirm(true);
    if (type === "strike" || type === "swinging" || type === "looking" || type === "ball") {
      setPendingPitchContext("live-count");
    } else if (origin === "field-foul") {
      setPendingPitchContext(null);
    } else {
      setPendingPitchContext("dead-ball");
    }
    return true;
  }

  function handlePitch(type: PitchType) {
    requestPitchInput(type);
  }

  function handleFieldFoulStart() {
    return requestPitchInput("foul", "field-foul");
  }

  function handlePitchAdvanceAnimationComplete(type: PitchAdvanceType) {
    setPitchAdvanceRequest(null);
    captureInputSnapshot(state);
    setState((current) => applyPitch(current, type));
    setNeedsPlateConfirm(true);
    // A walk awards first but a loose fourth ball remains live.
    setPendingPitchContext(type === "ball" ? "live-count" : "dead-ball");
  }

  function handlePitchPointer(type: PitchType, event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    handlePitch(type);
  }

  function handlePitchKey(type: PitchType, event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    handlePitch(type);
  }

  function handleAdvance(source: RunnerSource, reason: AdvanceReason, hitLocation?: string) {
    captureInputSnapshot(state);
    setState((current) => advanceRunner(current, source, reason, hitLocation));
    setNeedsPlateConfirm(true);
  }

  function handleRunnerMove(
    source: RunnerSource,
    destination: RunnerDestination,
    reason: AdvanceReason,
    hitLocation?: string,
    resultLabel?: string
  ) {
    captureInputSnapshot(state);
    setState((current) => moveRunnerToDestination(
      releaseRetiredBase(current, destination, pendingFieldOuts), source, destination, reason, hitLocation, resultLabel
    ));
    setNeedsPlateConfirm(true);
  }

  function handleFieldOutDecision(decision: PendingFieldOut) {
    setPendingFieldErrors((current) => current.filter(error => error.nodeId !== decision.nodeId));
    setPendingFieldOuts(current => {
      const other = current.filter(out => out.nodeId !== decision.nodeId);
      if (state.game.outs + other.length >= 3) return current;
      // Re-selecting the first out of a double play must not reverse I and II.
      return [...other, decision].sort((a, b) => (a.playOrder ?? 0) - (b.playOrder ?? 0));
    });
    setNeedsPlateConfirm(true);
  }

  function handleInitialFieldErrorDecision(fieldingPosition: string, hitLocation?: string) {
    setState((current) => applyInitialFieldError(current, fieldingPosition, hitLocation));
    setNeedsPlateConfirm(true);
  }

  function handleThrowErrorDecision(resultLabel: string, destination: RunnerDestination, runnerId?: string) {
    setState((current) => applyThrowError(current, resultLabel, destination, runnerId));
    setNeedsPlateConfirm(true);
  }

  function recordFlyThrow(nodeId: string) {
    setPendingFieldOuts(current => current.map(out =>
      out.nodeId === nodeId && out.flyOut ? { ...out, flyThrow: true } : out));
  }

  function clearFieldOutDecision(nodeId: string, decision?: "safe" | "error", homeRunnerId?: string) {
    setPendingFieldOuts((current) => current.filter((fieldOut) => fieldOut.nodeId !== nodeId));
    if (decision) {
      setPendingFieldErrors((current) => [
        ...current.filter((error) => error.nodeId !== nodeId),
        ...(decision === "error" ? [{ nodeId, homeRunnerId }] : [])
      ]);
    }
  }

  function handleBatterBoxChange(box: BatterBox) {
    if (currentBatter && currentBatter.batterBox !== box)
      updateOrderValue(battingTeamKey, currentBatter.rowId, "batterBox", box);
  }

  function handleFieldPlayStarted(contact = false, bunt = false) {
    if (contact) setContactStarted(true);
    captureInputSnapshot(state);
    setState((current) => ({
      ...current,
      plate: contact ? { ...addDelivery(current), ...(bunt && {bunt}) } : current.plate,
      game: {
        ...current.game,
        gameStarted: true
      }
    }));
    setNeedsPlateConfirm(true);
  }

  function handleHomeRun(hitLocation?: string) {
    captureInputSnapshot(state);
    setState((current) => applyHomeRun(current, hitLocation));
    setNeedsPlateConfirm(true);
  }

  function resolvePendingFieldOutSource(current: AppState, fieldOut: PendingFieldOut): RunnerSource {
    if (fieldOut.source === "batter") return "batter";

    if (fieldOut.runnerId) {
      const currentBase = (["first", "second", "third"] as BaseKey[]).find((base) => current.game.runners[base]?.id === fieldOut.runnerId);
      if (currentBase) return currentBase;
    }

    return fieldOut.source;
  }

  function applyPendingFieldOutDecision(current: AppState, fieldOut: PendingFieldOut) {
    const runnerStillOnBase = fieldOut.runnerId
      ? (["first", "second", "third"] as BaseKey[]).some((base) => current.game.runners[base]?.id === fieldOut.runnerId)
      : false;

    if (fieldOut.destination === "home" && fieldOut.runnerId && !runnerStillOnBase) {
      return applyHomeRunnerOut(current, fieldOut.source, fieldOut.resultLabel, fieldOut.runnerId);
    }

    const next = applyFieldOut(current, resolvePendingFieldOutSource(current, fieldOut), fieldOut.resultLabel,
      fieldOut.destination, fieldOut.flyOut, fieldOut.pickoff, fieldOut.runnerId);
    // A third out at first cancels the automatic force advances from the drag.
    if (fieldOut.nodeId === DROPPED_STRIKE_CALL && next.game.outs === 3 && latestHistorySnapshot?.game.runners.first) {
      next.game.runners = structuredClone(latestHistorySnapshot.game.runners);
      next.game.runnerFirst = true;
      next.scoreLog = [...latestHistorySnapshot.scoreLog];
    }
    return next;
  }

  function pendingPlateState() {
    return refreshScoreLogWithRunners(
      pendingFieldOuts.reduce(
        (next, fieldOut) => applyPendingFieldOutDecision(next, fieldOut),
        classifyCurrentPlay(state, pendingFieldOuts, pendingFieldErrors)
      )
    );
  }

  function endsPlate(play: AppState) {
    return isCurrentBatterPlateAppearanceComplete(play) || play.game.outs >= 3;
  }

  const droppedStrikeAtFirst = needsPlateConfirm ? getDroppedStrikeCall(state, pendingFieldOuts) : null;
  // An infield spot needs a fielder. Provisional hits are not complete until the
  // forced advance animation has populated the runner scorecards.
  // Only lock actual contact. A cap can also receive a throw on a runner play.
  const contactPending = Boolean(droppedStrikeAtFirst === "pending" || fieldSelection?.startsWith("cover-") || fieldSelection?.startsWith("pickoff-") ||
    fieldSelection === "pitch-cause" || infieldPickupZone(fieldSelection) ||
    (contactStarted && !isCurrentBatterPlateAppearanceComplete(state) &&
     !pendingFieldOuts.some(out => out.source === "batter")));
  const pendingCorrection = correctionActive && needsPlateConfirm ? pendingPlateState() : null;
  const endsPendingPlate = pendingCorrection && endsPlate(pendingCorrection);
  const lastCorrection = (() => {
    if (!pendingCorrection || !endsPendingPlate) return false;
    const nextKey = getCurrentScoreLogKey(confirmPlateAppearance(pendingCorrection, pendingFieldErrors.length > 0));
    const next = getLatestScoreLogEntries(correctionRef.current!.working.state.scoreLog)
      .slice(state.scoreLog.length + 1).find(({ entry }) => !entry.tieBreakBase);
    return !next || getScoreLogKey(next.entry) !== nextKey;
  })();

  const confirmLabel = correctionActive ? (lastCorrection ? "修正を確定" : endsPendingPlate ? "次へ" : "プレーを記録") : "確定";

  function handleConfirmPlate(finish = false) {
    if (contactPending) return;
    const withFieldOuts = pendingPlateState();
    const endsAtBat = endsPlate(withFieldOuts);
    const nextScoreLog = endsAtBat
      ? [...withFieldOuts.scoreLog, buildScoreLogEntry(state, pendingFieldOuts, pendingFieldErrors.length > 0)]
      : withFieldOuts.scoreLog;
    let nextState: AppState = {
      ...confirmPlateAppearance({ ...withFieldOuts, scoreLog: nextScoreLog }, pendingFieldErrors.length > 0),
      promptedBatterKeys: endsAtBat ? [] : withFieldOuts.promptedBatterKeys
    };

    const session = correctionRef.current;
    if (session && !endsAtBat) {
      nextState = restoreCorrectionPinchHitter(nextState, session.working.state, session.working.preAtBatSnapshots);
      nextState = restoreCorrectionDefense(nextState, session.working);
    }
    if (finish && !endsAtBat) {
      finishCorrection(nextState);
      return;
    }
    if (endsAtBat) {
      if (session) nextState = restoreCorrectionTieBreak(nextState, session.working.state, session.working.preAtBatSnapshots);
      const starts = [...preAtBatSnapshots, preAtBatSnapshotRef.current];
      // The score log and its snapshots share indices, including both automatic TR cells.
      if (nextState.scoreLog.length === nextScoreLog.length + 2) {
        const start = stripScoreLog(nextState);
        starts.push(start, start);
      }
      if (finish) {
        finishCorrection(nextState, starts);
        return;
      }
      if (session) nextState = restoreCorrectionLineup(nextState, session.working.state, session.working.preAtBatSnapshots);
      if (practicing && state.game.inning === 1 && nextState.game.inning === 2) {
        starts.push(stripScoreLog(nextState));
        nextState = preparePracticeRelay(nextState);
      }
      setPreAtBatSnapshots(starts);
      preAtBatSnapshotRef.current = stripScoreLog(nextState);
    }

    setState(nextState);
    resetTransientInputState();
  }

  function handleRestoreHistoryStep() {
    const stack = historyStackRef.current;
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    historyStackRef.current = stack.slice(0, -1);
    setHistoryDepth(historyStackRef.current.length);
    const restored = structuredClone(previous);
    setState(restored);
    // Rewinding into an earlier at-bat: its entry is erased, so its start snapshot (about to
    // be truncated away) becomes the current at-bat's start again.
    const restoredAtBatStart = state.scoreLog[restored.scoreLog.length]?.tieBreakBase
      ? stripScoreLog(restored) : preAtBatSnapshots[restored.scoreLog.length];
    if (restoredAtBatStart) preAtBatSnapshotRef.current = structuredClone(restoredAtBatStart);
    else if (!restored.plate.confirmedPlayCount && !restored.plate.pitches.length)
      preAtBatSnapshotRef.current = stripScoreLog(restored);
    setPreAtBatSnapshots((current) => (current.length > restored.scoreLog.length ? current.slice(0, restored.scoreLog.length) : current));
    resetTransientInputState();
  }

  function closeDialog() {
    setDialogMode(null);
    setPinchBase(null);
    setForceRegistration(false);
  }

  function requestPinchRunner(base: BaseKey, rowId: string, jerseyNumber?: string) {
    const runner = state.game.runners[base];
    if (!runner) return;
    const next = selectBenchRunner(state, base, rowId, jerseyNumber);
    if (next === state) return;
    const label = (p: RunnerState) => p.name || formatJerseyNumber(p.jerseyNumber) || "未登録";
    closeDialog();
    requestConfirm(`${runner.battingOrder}番の${label(runner)}に代わって、${label(next.game.runners[base]!)}が${baseNames[base]}の代走として出場します。交代しますか？`, () => {
      captureInputSnapshot(state);
      playSnapshotTaken.current = false;
      if (!next.plate.confirmedPlayCount && !next.plate.pitches.length)
        preAtBatSnapshotRef.current = stripScoreLog(next);
      setState(next);
    });
  }

  function registerBatter(jerseyNumber: string, position = "") {
    const normalized = normalizeNumber(jerseyNumber);
    const target = currentBatter?.rowId;
    if (target && battingTeamKey === "opponent" && !correctionActive && !practicing) {
      applyRosterEdit(registerOpponentPlayer(currentRecord(), target, normalized, position, historyStackRef.current));
    } else if (target && battingTeamKey === "opponent") {
      updateTeamOrder("opponent", rows => rows.map(p => p.rowId === target ? {
        ...p, jerseyNumber: p.jerseyNumber || normalized, positionNumber: p.positionNumber || position
      } : p), false);
    } else if (normalized && target && !normalizeNumber(currentBatter.jerseyNumber)) {
      updateOrderValue(battingTeamKey, target, "jerseyNumber", normalized);
    }
    closeDialog();
  }

  function substituteBatter(rowId: string, jerseyNumber?: string) {
    if (!needsPlateConfirm && state.plate.pitches.length) {
      captureInputSnapshot(state);
      playSnapshotTaken.current = false;
    }
    setState(current => {
      const next = selectBenchBatter(current, rowId, jerseyNumber);
      if (next === current) return next;
      const key = getCurrentBatterPromptKey(next);
      return next.promptedBatterKeys.includes(key) ? next :
        { ...next, promptedBatterKeys: [...next.promptedBatterKeys, key] };
    });
    closeDialog();
  }

  function setOwnPitcher(player: Player) {
    updateTeamOrder("own", rows => changePitcher(rows, rows.findIndex(p => p.rowId === player.rowId)));
    closeDialog();
  }

  function setOpponentPitcher(jerseyNumber: string) {
    const number = normalizeNumber(jerseyNumber);
    if (!number) return;
    const pitcher = state.opponentOrder.find(p => p.positionNumber === "1");
    if (!pitcher) {
      const player = state.opponentOrder.find(p => normalizeNumber(p.jerseyNumber) === number);
      const pending = [...pendingFielders(state, "opponent").values()].find(p => p.positionNumber === "1");
      if (!player && pending?.playerRowId && !pending.jerseyNumber) {
        updateOrderValue("opponent", pending.playerRowId, "jerseyNumber", number);
        closeDialog();
        return;
      }
      if (!player || state.opponentOrder.indexOf(player) >= 9) {
        // The batting slot cannot be inferred from a pitcher's number.
        const next = observeUnlinkedOpponentPitcher(state, number);
        if (next !== state && (next.lineupChanges?.length ?? 0) > (state.lineupChanges?.length ?? 0)) {
          captureInputSnapshot(state);
          playSnapshotTaken.current = false;
          if (!state.plate.confirmedPlayCount && !state.plate.pitches.length)
            preAtBatSnapshotRef.current = stripScoreLog(next);
        }
        setState(next);
        closeDialog();
        return;
      }
      if (!player.positionNumber && !correctionActive && !practicing &&
          (!state.game.currentOpponentPitcherJerseyNumber || state.game.currentOpponentPitcherJerseyNumber === number)) {
        applyRosterEdit(registerOpponentPlayer(currentRecord(), player.rowId, number, "1", historyStackRef.current));
        closeDialog();
        return;
      }
    }
    if (pitcher && !pitcher.jerseyNumber && !state.opponentOrder.some(p => normalizeNumber(p.jerseyNumber) === number)) {
      updateOrderValue("opponent", pitcher.rowId, "jerseyNumber", number);
      closeDialog();
      return;
    }
    updateTeamOrder("opponent", rows => {
      const existing = rows.findIndex(p => normalizeNumber(p.jerseyNumber) === number);
      if (existing >= 0) return changePitcher(rows, existing);
      const current = rows.findIndex((p,i) => i < 9 && p.positionNumber === "1");
      const vacant = rows.findIndex((p,i) => (current < 0 || i >= 9) && !p.jerseyNumber && !p.name && !p.positionNumber);
      const index = vacant < 0 ? rows.length : vacant;
      const updated = [...rows];
      updated[index] = { ...(rows[index] ?? initialState.opponentOrder[0]), jerseyNumber: number,
        rowId: rows[index]?.rowId ?? "opponent-" + (index+1) };
      return changePitcher(updated, index);
    });
    closeDialog();
  }

  const batterText = finalPlate
    ? `${finalPlate.battingOrder}番 ${finalPlate.playerName || formatJerseyNumber(finalPlate.jerseyNumber) || "未登録"}`
    : ownBatting
    ? `${state.game.battingOrder}番 ${currentOwnBatter?.name.trim() || formatJerseyNumber(currentOwnBatter?.jerseyNumber) || "未登録"}`
    : `${state.game.battingOrder}番 ${formatPlayerLabel(currentOpponentBatter, state.game.currentOpponentBatterJerseyNumber) || positionName(currentOpponentBatter?.positionNumber ?? "") || "未登録"}`;
  const activePitcher = pitcherNumber(fieldView);
  const pitchCount = useMemo(() => pitchingTotals(state, finalPlate?.teamKey ?? battingTeamKey, correctionActive).rows.get(activePitcher)?.total ?? 0,
    [state, finalPlate, battingTeamKey, activePitcher, correctionActive]);
  const preview = defense && previewDefense(revision?.before ?? state, defense.changes);
  const pitcherText = preview ? formatPlayerLabel(preview.fielders["1"]) || "?" : ownBatting
    ? formatPlayerLabel(opponentPitcher, state.game.currentOpponentPitcherJerseyNumber) || "?"
    : formatPlayerLabel(currentPitcher, state.game.currentPitcherJerseyNumber) || "?";

  const canChangeDefense = correctionActive ? !!canEditDefense && !needsPlateConfirm &&
    !pitchAdvanceRequest && !plateActionsLocked && !contactStarted && !fieldSelection : betweenPlays;

  function openDefense() {
    if (!canChangeDefense) return;
    if (session && editCell) {
      const options = defenseRevisions(session.working, editCell.index);
      if (!options.length) return;
      setDefenseEdit({ options, index: Math.max(0, options.findIndex(o => o.original.length > 0)) });
    }
    setDefense({ selected: "", changes: [] });
  }

  function closeDefense() {
    setDefense(null);
    setDefenseEdit(null);
  }

  function stageDefense(replacement: AppState) {
    if (!session || !editCell || !defenseEdit || !revision) return;
    const result = reviseDefense(session.working, editCell.index, revision, replacement);
    if ("conflict" in result) {
      setDefenseEdit({ ...defenseEdit, error: result.conflict });
      return;
    }
    // Keep earlier re-entered plays intact. Only the outer confirmation saves the edit.
    const frame = result.record.preAtBatSnapshots[editCell.index];
    const next: AppState = { ...state, lineupChanges: frame.lineupChanges,
      ...(ownBatting ? { opponentOrder: frame.opponentOrder } : { ownOrder: frame.ownOrder }),
      game: { ...state.game, ...(ownBatting ? {
        currentOpponentPitcherJerseyNumber: frame.game.currentOpponentPitcherJerseyNumber,
        currentOpponentBatterJerseyNumber: frame.game.currentOpponentBatterJerseyNumber
      } : {
        currentPitcherJerseyNumber: frame.game.currentPitcherJerseyNumber,
        currentBatterJerseyNumber: frame.game.currentBatterJerseyNumber
      }) } };
    session.working = result.record;
    preAtBatSnapshotRef.current = stripScoreLog(next);
    setState(next);
    closeDefense();
  }

  function confirmDefense() {
    if (!canChangeDefense || !preview || preview.error || !defense?.changes.length || defense.selected) return;
    if (revision) return stageDefense(preview.next);
    if (preview.next === state) return;
    captureInputSnapshot(state);
    playSnapshotTaken.current = false;
    if (!state.plate.confirmedPlayCount && !state.plate.pitches.length)
      preAtBatSnapshotRef.current = stripScoreLog(preview.next);
    setState(preview.next);
    setDefense(null);
  }

  const swapped = !dragging && state.ownOrder[0]?.rowId === initialState.ownOrder[1].rowId;
  const lesson = practicing ? lessonStep(activeTab, state, needsPlateConfirm, pendingFieldOuts, fieldSelection,
    outputLesson, orderLesson === "swap" && swapped ? "reviewOrder" : orderLesson,
    forceRegistration ? "register" : dialogMode, defense ? { count:defense.changes.length, selected:defense.selected } : undefined,
    !!confirmDialog, gameSetVisible) : null;
  const reviewHit = lesson === "saveHit";
  // Keep the offscreen row out of the layout until the lesson teaches the chevron.
  const hideEndRow = practicing && lesson !== "scrollToEnd" && lesson !== "gameSet" && lesson !== "confirmGameSet";
  const practiceWildPitch = lesson === "memo" || lesson === "saveWildPitch";
  const retryHit = (reviewHit || lesson === "buntThrow" || lesson === "throw" || lesson === "unassisted") &&
    (pendingFieldOuts.some(out => out.flyOut) || pendingFieldErrors.length > 0);
  const retryFoulCatch = lesson === "saveFoulFly" && pendingFieldOuts.length === 0;
  const lessonGuide = (() => {
    if (!lesson || showIntro || activeTab !== "score") return;
    if (practiceWildPitch || lesson === "saveSteal" || lesson === "savePickoff" || lesson === "saveRelay") return "runner";
    if (retryFoulCatch || ["saveStrike", "foul", "saveFoul", "steal", "reason", "toThird", "passedBall", "selectWP", "catchFoul"].includes(lesson)) {
      return state.plate.pitches.some(Boolean) ? "pitches" : undefined;
    }
    if (!needsPlateConfirm) return;
    // A field animation may start before the first mark has been drawn.
    const marks = buildCurrentScoreCellMarks(state, pendingFieldOuts, pendingFieldErrors.length > 0);
    if (!marks.some(mark => mark.kind !== "pitch")) return;
    return reviewHit ? "hit" : "play";
  })();
  const confirmDialogElement = confirmDialog && (
    <div className="confirm-overlay" role="alertdialog" aria-modal="true">
      <div className="confirm-panel">
        <p>{confirmDialog.message}</p>
        <div className="confirm-actions">
          <button type="button" className="confirm-cancel" onClick={() => setConfirmDialog(null)}>
            キャンセル
          </button>
          <button
            type="button"
            className="confirm-ok"
            onClick={() => {
              confirmDialog.onConfirm();
              setConfirmDialog(null);
            }}
          >
            {confirmDialog.confirmLabel ?? "実行"}
          </button>
        </div>
      </div>
    </div>
  );

  if (!currentGameId) {
    return (
      <>
        <TitleScreen
          games={gameIndex}
          hint={hint}
          onLesson={() => handleStartNewGame(true)}
          onNewGame={() => handleStartNewGame()}
          onResumeGame={handleResumeGame}
          onDeleteGame={handleDeleteGame}
          onImportGame={() => setGameIndex(loadGameIndex())}
          onRequestConfirm={requestConfirm}
        />
        {confirmDialogElement}
      </>
    );
  }

  return (
    <>
      {correctionActive ? (
        <nav className="main-tabs correction-tabs" inert={!!defense} aria-label="打席の修正">
          <button type="button" onClick={() => requestConfirm("今回の修正をすべて取り消しますか？", () => finishCorrection())}>取消</button>
          <strong aria-live="polite">{defenseStaged && !stagedCount ? "守備交代を修正中" : "修正中・" + stagedCount + "打席"}</strong>
          <button type="button" className="correction-save"
            disabled={contactPending || plateActionsLocked || Boolean(pitchAdvanceRequest) || (!needsPlateConfirm &&
              (Boolean(fieldSelection) || (!defenseStaged && !stagedCount && !state.plate.confirmedPlayCount)))}
            onClick={() => needsPlateConfirm ? handleConfirmPlate(true) : finishCorrection(state)}>確定</button>
        </nav>
      ) : (
      <nav className="main-tabs" inert={!!defense} aria-label="メインメニュー">
        <button type="button" className="main-tabs-home" aria-label="試合一覧に戻る" onClick={handleReturnToTitle}>
          {"‹"}
        </button>
        {[
          ["order", "オーダー"],
          ["score", "スコア入力"],
          ["output", "スコア出力"]
        ].map(([key, label]) => (
          <button
            key={key}
            data-tab={key}
            type="button"
            className={activeTab === key ? "active" : ""}
            aria-current={activeTab === key ? "page" : undefined}
            onClick={() => {
              if (key === activeTab) return;
              closeDialog();
              setSelected(null);
              setDragging(null);
              if (needsPlateConfirm || pitchAdvanceRequest) {
                requestConfirm("未確定のプレーを取り消して画面を移動しますか？", () => {
                  if (pitchAdvanceRequest) resetTransientInputState();
                  else handleRestoreHistoryStep();
                  setOutputTeamKey(null);
                  setActiveTab(key as TabKey);
                });
                return;
              }
              if (key === "output") setOutputTeamKey(null);
              setActiveTab(key as TabKey);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      )}

      <main className={`phone-shell${activeTab === "score" ? " score-shell" : ""}`} aria-label="ドリームスコア 試合入力画面">
        {activeTab === "order" && (
          <OrderView
            state={state}
            dragging={dragging}
            rememberOrder={!practicing && currentGameId !== sampleId && !state.game.gameStarted}
            starterCorrection={starterCorrection}
            onClearPlayers={() => requestConfirm("自チームの選手を空欄にして、守備と左右打席を初期値に戻しますか？ チーム名とほかの試合の記録は残ります。", () => {
              setSelected(null);
              updateTeamOrder("own", blankOwnOrder, false);
            })}
            onAddReserve={!practicing && !state.game.gameEnded ? () => updateTeamOrder("own", addOwnReserve, false) : undefined}
            ownPositionDuplicates={ownPositionDuplicates}
            opponentPositionDuplicates={opponentPositionDuplicates}
            selected={selected}
            selectOrderRow={selectOrderRow}
            commitOrder={commitOrder}
            setDragging={value => { setSelected(null); setDragging(value); }}
            reorder={state.game.gameStarted || state.game.gameEnded ? undefined : reorder}
            updateOrderValue={updateOrderValue}
            setState={setState}
          />
        )}

        {activeTab === "score" && (
          <section className="view score-view" data-view="score" data-defense={ownBatting ? "opponent" : "own"} data-game-phase={gamePhase} data-guide={lessonGuide}>
            <section className="player-row" inert={!canScore || !!confirmDialog || !!defense} aria-label="current players">
              <div className="player-summary-card">
                <div className="player-summary-main">
                  <div className="player-battery-panel">
                    <div className="pitcher-controls">
                      <button className="pitcher-select battery-row pitcher-row" type="button" onClick={() => setDialogMode("pitcher")}>
                        <span>ピッチャー</span>
                        <b>
                          <span className="player-name-text">{pitcherText}</span>
                          <span className="edit-cue" aria-hidden="true" />
                        </b>
                      </button>
                      {canScore &&
                        <button type="button" className="defense-toggle"
                          disabled={!canChangeDefense || !!dialogMode || !!confirmDialog || !!defense}
                          onClick={openDefense}>守備交代</button>}
                    </div>
                    <div className="batter-row">
                      <img className="batter-icon" src={batterAsset(ownBatting)} alt="" />
                      <button className="player-copy batter-select battery-row" type="button"
                        disabled={endsPlate(state) || contactStarted || !!pitchAdvanceRequest || pendingFieldOuts.some(out => out.source === "batter")}
                        onClick={() => setDialogMode("batter")}>
                        <p>バッター</p>
                        <strong>
                          <span className="player-name-text">{batterText}</span>
                          <span className="edit-cue" aria-hidden="true" />
                        </strong>
                      </button>
                    </div>
                  </div>
                  <ScoreCell state={state} finalPlate={finalPlate} pendingOuts={pendingFieldOuts}
                    hasFieldError={pendingFieldErrors.length > 0} ghostEntry={correctionGhostEntry} />
                </div>
                <RunnerScoreStrip state={state} baseState={runnerScoreBaseState} pendingOuts={pendingFieldOuts} pendingErrors={pendingFieldErrors}
                  onPinchRun={(practicing && lesson !== "pinchRun") || needsPlateConfirm || pitchAdvanceRequest || plateActionsLocked || fieldSelection ? undefined :
                    base => { setPinchBase(base); setDialogMode("batter"); }} />
              </div>
            </section>

            {defense && preview ? (
              <DefenseEditor draft={defense} fielders={preview.fielders} reserves={preview.reserves}
                points={FIELD_IMAGE_POINTS} positionName={positionName}
                cap={ownBatting ? 'var(--opponent-cap, url("assets/cap-blue.svg"))' : 'var(--own-cap, url("assets/cap-red.svg"))'}
                revision={defenseEdit && revision ? {
                  times: defenseEdit.options.map(o => o.pitch), index: defenseEdit.index,
                  onSelect(index) {
                    setDefenseEdit({ options: defenseEdit.options, index });
                    setDefense({ selected: "", changes: [] });
                  },
                  onRemove: revision.original.length ? () => requestConfirm("この時点の守備交代を削除しますか？",
                    () => stageDefense(revision.before)) : undefined
                } : undefined}
                error={preview.error || defenseEdit?.error} onChange={draft => {
                  if (defenseEdit?.error) setDefenseEdit({ ...defenseEdit, error: undefined });
                  setDefense(draft);
                }} onCancel={closeDefense} onConfirm={confirmDefense} />
            ) : <>
            <FieldStage
              readOnly={!canScore || !!confirmDialog}
              practicing={practicing}
              thirdOut={fieldView.game.outs + pendingFieldOuts.length >= 3}
              practiceDestination={lesson && lessonDestination(lesson)}
              practiceFoulCatch={lesson === "saveFoulFly"}
              state={fieldView}
              pitchCount={pitchCount}
              displayOwnScore={scoreBoardState.game.ownScore}
              displayOpponentScore={scoreBoardState.game.opponentScore}
              fieldSelection={fieldSelection}
              resetToken={fieldResetToken}
              needsPlateConfirm={needsPlateConfirm}
              droppedStrikeAtFirst={droppedStrikeAtFirst}
              canRunOnThirdStrike={needsPlateConfirm && isStrikeout(state.plate.result) && canUseDroppedThirdStrike(scoreDisplayState)}
              pitchAdvanceRequest={pitchAdvanceRequest}
              pendingPitchContext={pendingPitchContext}
              onLiveScorePreview={() => setLiveScorePreviewActive(true)}
              setFieldSelection={setFieldSelection}
              onAdvance={handleAdvance}
              onRunnerMove={handleRunnerMove}
              onFieldOutDecision={handleFieldOutDecision}
              onInitialFieldErrorDecision={handleInitialFieldErrorDecision}
              onThrowErrorDecision={handleThrowErrorDecision}
              onRestorePlay={play => setState(current => ({ ...play, plate: { ...play.plate, memo: current.plate.memo } }))}
              onDroppedCause={cause => {
                setState(current => setDroppedStrikeCause(current, cause));
                clearFieldOutDecision(DROPPED_STRIKE_CALL, cause.includes("E") ? "error" : "safe");
              }}
              onFlyThrow={recordFlyThrow}
              onFieldDecisionCleared={clearFieldOutDecision}
              onLeadSafeFielder={(fielder) => setState(current => ({
                ...current, plate: { ...current.plate, leadSafeFielder: fielder }
              }))}
              onBatterBoxChange={handleBatterBoxChange}
              onFieldFoulStart={handleFieldFoulStart}
              onPitchAdvanceAnimationComplete={handlePitchAdvanceAnimationComplete}
              onFieldPlayStarted={handleFieldPlayStarted}
              onHomeRun={handleHomeRun}
              onPlateActionLockChange={setPlateActionsLocked}
              />

            <section className="pitch-buttons" inert={!!confirmDialog} aria-label={canScore ? "投球入力" : "試合の状態"}>
              {gamePhase === "ready" ? <button type="button" className="play-ball-button" onClick={playBall}>プレイボール</button> :
                gamePhase === "ended" ? <strong className="game-ended-label" role="status">試合終了</strong> : ([["swinging", "空振り"], ["looking", "見逃し"], ["ball", "ボール"], ["dead", "デッドボール"]] as const).map(([type, label]) => (
                <button
                  key={type}
                  className={type === "swinging" || type === "looking" ? `strike ${type}` : type}
                  type="button"
                  disabled={Boolean(state.plate.result) || needsPlateConfirm || Boolean(pitchAdvanceRequest)}
                  onClick={practicing ? () => handlePitch(type) : undefined}
                  onPointerDown={practicing ? undefined : event => handlePitchPointer(type, event)}
                  onKeyDown={event => handlePitchKey(type, event)}
                >
                  <ScoreMarkIcon type={type} />
                  {label}
                </button>
              ))}
            </section>

            <section className="plate-actions" inert={!!confirmDialog} data-game-set={showGameSet || undefined}
              data-memo={needsPlateConfirm || undefined} aria-label="試合の操作">
              {gamePhase === "ended" && (
                <button className="view-results-button" type="button" onClick={() => { setOutputTeamKey(null); setActiveTab("output"); }}>
                  スコア出力を見る
                </button>
              )}
              {canScore && (needsPlateConfirm || historyDepth > 0 || showGameSet) && !plateActionsLocked && (
                <>
                  {needsPlateConfirm ? (
                    <button className="plate-cancel-button" type="button" onClick={handleRestoreHistoryStep}>
                      キャンセル
                    </button>
                  ) : (
                    <button className="plate-rewind-button" type="button" disabled={!historyDepth} onClick={handleRestoreHistoryStep}>
                      巻き戻し
                    </button>
                  )}
                  {showGameSet && <>
                    <button type="button" className="game-set-more" aria-controls="end-game-row" inert={hideEndRow}
                      aria-label={gameSetVisible ? "スコア入力に戻る" : showTieBreak
                        ? "タイブレークとゲームセットを表示" : "ゲームセットを表示"}
                      aria-expanded={gameSetVisible} onClick={scrollGameControls}>
                      <svg width="24" height="20" viewBox="0 0 24 20" aria-hidden="true">
                        <path d="M5 3l7 6 7-6M5 10l7 6 7-6" fill="none" stroke="currentColor" strokeWidth="2"
                          strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    </button>
                    <div className="game-set-row" id="end-game-row" hidden={hideEndRow} inert={!gameSetVisible}>
                      {showTieBreak && <button className="tie-break-button" type="button" onClick={requestTieBreak}>タイブレーク</button>}
                      <button className="game-set-button" type="button" ref={gameSetButton} onClick={requestGameSet}>ゲームセット</button>
                    </div>
                  </>}
                  {needsPlateConfirm && (
                    <PlateMemo state={state} practicing={practiceWildPitch} onSave={memo => setState(current => ({
                      ...current, plate: { ...current.plate, memo }
                    }))}/>
                  )}
                  {needsPlateConfirm && (
                    <button className="plate-confirm-button" type="button" disabled={contactPending || retryHit || retryFoulCatch} onClick={() => handleConfirmPlate(lastCorrection)}>
                      {confirmLabel}
                    </button>
                  )}
                </>
              )}
            </section>
            </>}
          </section>
        )}

        {activeTab === "output" && (
          <ScoreOutputView
            state={state}
            teamKey={outputTeamKey ?? (state.ownTeam.battingSide === "top" ? "own" : "opponent")}
            setTeamKey={setOutputTeamKey}
            notes={notes}
            onNote={(key, value) => setNotes(current => ({ ...current, [key]: value }))}
            onExplanationClose={practicing ? () => setOutputLesson("pdf") : undefined}
            onPdfError={lesson === "pdf" ? setPdfLessonError : undefined}
            onPdfExported={lesson === "pdf" ? () => setOutputLesson("finish") : undefined}
            onRedoAtBat={handleStartCorrection}
            canRedo={index => Boolean(preAtBatSnapshots[index]) && !state.scoreLog[index]?.tieBreakBase}
          />
        )}

        {dialogMode && (
          <PlayerDialog
            state={state}
            mode={dialogMode}
            pinchBase={pinchBase}
            practiceJersey={lesson === "registerSecond" ? "2" : undefined}
            forceRegistration={forceRegistration}
            ownBatting={ownBatting}
            closeDialog={closeDialog}
            registerBatter={registerBatter}
            substituteBatter={pinchBase ? (id, jersey) => requestPinchRunner(pinchBase, id, jersey) : substituteBatter}
            setOwnPitcher={setOwnPitcher}
            setOpponentPitcher={setOpponentPitcher}
          />
        )}
      </main>
      {saveFailed && <div className="save-warning" role="alert">保存できません。端末の空き容量と設定を確認してください。</div>}
      {lesson === "finish" ? <LessonFinish onExit={leaveGame} /> : lesson && <Lesson step={lesson} pdfError={pdfLessonError} introTab={showIntro ? activeTab : undefined} reviewHit={reviewHit} retryHit={retryHit} retryFoulCatch={retryFoulCatch} onExit={leaveGame}
        nextReady={lesson !== "opponent" || state.opponentOrder[2].jerseyNumber === "3"}
        onNext={showIntro ? nextIntroTab
          : lesson === "roster" ? () => setOrderLesson("swap")
          : lesson === "reviewOrder" ? () => setOrderLesson("opponent")
          : lesson === "opponent" ? () => setOrderLesson("order")
          : lesson === "runnerWP" ? () => setOutputLesson("note")
          : lesson === "note" ? () => setOutputLesson("explain") : undefined}
        waiting={!retryHit && (lesson === "buntThrow" ? !state.game.runners.second :
          ["saveHit","throw","unassisted","double","relayPickup"].includes(lesson) && !state.game.runners.first)} />}
      {correctionConflict && (
        <div className="confirm-overlay" role="alertdialog" aria-modal="true" aria-label="修正内容の確認">
          <div className="confirm-panel">
            <p>{correctionConflict}</p>
            <p>「戻って続ける」を押すと、入力内容を残したまま修正画面に戻ります。{endsPendingPlate && !lastCorrection && "「次へ」で次の打席も修正できます。"}</p>
            <div className="confirm-actions">
              <button type="button" className="confirm-cancel" onClick={() => setCorrectionConflict("")}>戻って続ける</button>
              <button type="button" className="confirm-ok" onClick={() => finishCorrection()}>修正を取り消す</button>
            </div>
          </div>
        </div>
      )}
      {confirmDialogElement}
    </>
  );
}

type OrderActions = {
  selected: {team: TeamKey; index: number; reserveIndex?: number} | null;
  selectOrderRow: (team: TeamKey, index: number) => void;
  commitOrder: (team: TeamKey, rows: Player[]) => void;
  reorder?: (teamKey: TeamKey, fromRowId: string, to: number) => void;
};

type StarterCorrection = {
  description: string;
  get: (team: TeamKey) => Player[];
  apply: (team: TeamKey, rows: Player[]) => string | undefined;
};

function OrderView({
  selected, selectOrderRow, commitOrder, rememberOrder, onClearPlayers, onAddReserve, starterCorrection,
  state,
  dragging,
  ownPositionDuplicates,
  opponentPositionDuplicates,
  setDragging,
  reorder,
  updateOrderValue,
  setState
}: OrderActions & {
  state: AppState;
  dragging: { teamKey: TeamKey; rowId: string } | null;
  rememberOrder: boolean;
  onClearPlayers: () => void;
  onAddReserve?: () => void;
  starterCorrection?: StarterCorrection;
  ownPositionDuplicates: Set<string>;
  opponentPositionDuplicates: Set<string>;
  setDragging: (dragging: { teamKey: TeamKey; rowId: string } | null) => void;
  updateOrderValue: (teamKey: TeamKey, rowId: string, field: PlayerInfoField, value: string) => void;
  setState: Dispatch<SetStateAction<AppState>>;
}) {
  const [colorSide, setColorSide] = useState<TeamKey | null>(null);
  const [editingTeam, setEditingTeam] = useState<TeamKey | null>(null);
  const [orderSaved, setOrderSaved] = useState<boolean | null>(null);
  useEffect(() => setOrderSaved(null), [state.ownTeam.name, state.ownOrder]);

  function editStarters(team: TeamKey) {
    return starterCorrection && state.game.gameStarted && (
      <>
        <button type="button" className="starter-edit" aria-haspopup="dialog" aria-describedby={`starter-note-${team}`}
          onClick={() => { setDragging(null); setEditingTeam(team); }}>
          <Pencil/>スタメン訂正
        </button>
        <p className="starter-note" id={`starter-note-${team}`}>
          名前・背番号・打席はいつでも変更できます。<br/>
          先発の打順・守備位置は「スタメン訂正」で直せます。
        </p>
      </>
    );
  }
  return (
    <section className="view order-view">
      {colorSide && <TeamColorDialog side={colorSide} onClose={() => setColorSide(null)} />}
      {editingTeam && starterCorrection && <StarterDialog team={editingTeam} correction={starterCorrection}
        onClose={() => setEditingTeam(null)} />}
      <section className="order-team own-order" aria-label="自チームオーダー">
        <header>
          <button type="button" className="team-color-button" aria-haspopup="dialog"
            aria-label="自チームの帽子の色を変更" onClick={() => setColorSide("own")}>自チーム</button>
          <div className="own-team-header-controls">
            <input className="team-name-input" type="text" aria-label="自チーム名" placeholder="未設定"
              value={state.ownTeam.name} onChange={event => {
                const name = event.currentTarget.value;
                setState(current => ({ ...current, ownTeam: ownTeamWithName(current.ownTeam, name) }));
              }} />
            <select
              className="batting-side-select"
              aria-label="先攻後攻"
              value={state.ownTeam.battingSide}
              disabled={state.game.gameStarted}
              onChange={(event) =>
                setState((current) => ({
                  ...current,
                  ownTeam: { ...current.ownTeam, battingSide: event.target.value as "top" | "bottom" }
                }))
              }
            >
              <option value="top">先攻</option>
              <option value="bottom">後攻</option>
            </select>
          </div>
        </header>
        {rememberOrder && <div className="starting-order-tools">
          <span role={orderSaved === false ? "alert" : "status"}>
            {orderSaved === null ? "このオーダーを次回も使います" :
              orderSaved ? "次回用に保存しました" : "次回用に保存できません"}
          </span>
          <button type="button" className="save-starting-order"
            onClick={() => setOrderSaved(saveStartingOrder(state))}>保存</button>
          <button type="button" onClick={onClearPlayers}>選手をクリア</button>
        </div>}
        {editStarters("own")}
        <OrderError duplicates={ownPositionDuplicates} />
        <OrderList
          ended={state.game.gameEnded}
          assignments={pendingFielders(state, "own")}
          teamKey="own"
          selected={selected}
          selectOrderRow={selectOrderRow}
          commitOrder={commitOrder}
          rows={state.ownOrder}
          duplicates={ownPositionDuplicates}
          dragging={dragging}
          setDragging={setDragging}
          reorder={reorder}
          updateOrderValue={updateOrderValue}
        />
        {onAddReserve && state.ownOrder.length < maxOrderRows &&
          <button type="button" className="add-reserve" onClick={onAddReserve}>＋ 控え選手を追加</button>}
      </section>

      <section className="order-team opponent-order" aria-label="相手チームオーダー">
        <header>
          <button type="button" className="team-color-button" aria-haspopup="dialog"
            aria-label="相手チームの帽子の色を変更" onClick={() => setColorSide("opponent")}>相手チーム</button>
          <input
            className="team-name-input"
            type="text"
            value={state.opponentTeam.name}
            placeholder="未設定"
            aria-label="opponent team name"
            onChange={(event) =>
              setState((current) => ({
                ...current,
                opponentTeam: { ...current.opponentTeam, name: event.target.value }
              }))
            }
          />
        </header>
        {editStarters("opponent")}
        <OrderError duplicates={opponentPositionDuplicates} />
        <OrderList
          ended={state.game.gameEnded}
          assignments={pendingFielders(state, "opponent")}
          teamKey="opponent"
          selected={selected}
          selectOrderRow={selectOrderRow}
          commitOrder={commitOrder}
          rows={state.opponentOrder}
          duplicates={opponentPositionDuplicates}
          dragging={dragging}
          setDragging={setDragging}
          reorder={reorder}
          updateOrderValue={updateOrderValue}
        />
      </section>
    </section>
  );
}

function StarterDialog({ team, correction, onClose }: {
  team: TeamKey;
  correction: StarterCorrection;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState(() => correction.get(team));
  const [selected, setSelected] = useState<OrderActions["selected"]>(null);
  const [dragging, setDragging] = useState<{teamKey: TeamKey; rowId: string} | null>(null);
  const [error, setError] = useState("");
  const duplicates = getDuplicateValues(rows.slice(0, 9), "positionNumber");
  const invalid = duplicates.size > 0 || getDuplicateValues(rows, "jerseyNumber").size > 0;
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  // Only the draft changes here. In particular, bringing in a reserve must
  // never call the live pinch-runner or substitution handlers.
  function change(next: Player[]) {
    setRows(next);
    setError("");
  }
  function selectRow(side: TeamKey, index: number) {
    setSelected(current => selectOrderTarget(current, side, index));
  }

  function submit() {
    const warning = correction.apply(team, rows.map((row, index) => ({
      ...row, battingOrder: index < 9 ? String(index + 1) : "", positionNumber: index < 9 ? row.positionNumber : ""
    })));
    if (warning) setError(warning);
    else onClose();
  }

  return <dialog ref={dialog} className="starter-dialog" aria-labelledby="starter-heading" onCancel={onClose}>
    <header>
      <h2 id="starter-heading">{team === "own" ? "自チーム" : "相手チーム"}のスタメン訂正</h2>
      <p>{correction.description}</p>
    </header>
    <div className="order-team starter-content">
      <OrderError duplicates={duplicates}/>
      <OrderList teamKey={team} rows={rows} duplicates={duplicates}
        selected={selected} selectOrderRow={selectRow} dragging={dragging}
        commitOrder={(_, next) => { change(next); setSelected(null); }}
        setDragging={value => { setSelected(null); setDragging(value); }}
        reorder={(_, id, to) => {
          const from = rows.findIndex(row => row.rowId === id);
          if (from >= 0 && from !== to) change(moveRow(rows, from, to));
        }}
        updateOrderValue={(_, id, field, value) => change(rows.map(row =>
          row.rowId === id ? {...row, [field]: field === "name" ? value : value.trim()} : row))}
      />
      {team === "own" && rows.length < maxOrderRows &&
        <button type="button" className="add-reserve" onClick={() => change(addOwnReserve(rows))}>＋ 控え選手を追加</button>}
    </div>
    <footer>
      {(error || invalid) && <p role="alert">{error || "重複している守備位置や背番号を確認してください。"}</p>}
      <button type="button" onClick={onClose}>キャンセル</button>
      <button type="button" className="starter-apply" disabled={invalid || !!dragging} onClick={submit}>訂正完了</button>
    </footer>
  </dialog>;
}

const positionNames = ["", "投手", "捕手", "一塁手", "二塁手", "三塁手", "遊撃手", "左翼手", "中堅手", "右翼手"];
function positionName(number: string) {
  return /^[1-9]$/.test(number) ? positionNames[Number(number)] : "";
}

function OrderError({ duplicates }: { duplicates: Set<string> }) {
  const values = [...duplicates];
  return (
    <p className="order-error" role="alert" hidden={values.length === 0}>
      {values.length > 0 ? `守備位置 ${values.map(n => n + positionName(n).slice(0, 1)).join("・")} が重複しています` : ""}
    </p>
  );
}

// A reserve-first shortcut still opens a draft: no order changes before Confirm.
function selectOrderTarget(current: OrderActions["selected"], team: TeamKey, index: number): OrderActions["selected"] {
  if (current?.team === team && current.index === index) return null;
  return {team, index, reserveIndex: current?.team === team && current.index >= 9 && index < 9 ? current.index : undefined};
}

function OrderList({
  selected, selectOrderRow, commitOrder, ended, assignments,
  teamKey,
  rows,
  duplicates,
  dragging,
  setDragging,
  reorder,
  updateOrderValue
}: OrderActions & {
  ended?: boolean;
  assignments?: ReturnType<typeof pendingFielders>;
  teamKey: TeamKey;
  rows: Player[];
  duplicates: Set<string>;
  dragging: { teamKey: TeamKey; rowId: string } | null;
  setDragging: (dragging: { teamKey: TeamKey; rowId: string } | null) => void;
  updateOrderValue: (teamKey: TeamKey, rowId: string, field: PlayerInfoField, value: string) => void;
}) {
  const duplicateNumbers = getDuplicateValues(rows, "jerseyNumber");
  const lineupLocked = !reorder;
  // A reserve who has entered without a known batting slot is already on defense.
  const activePositions = new Map<string,string>();
  for (const player of assignments?.values() ?? []) {
    if (player.playerRowId) activePositions.set(player.playerRowId, player.positionNumber);
  }
  const waiting = rows.slice(9).filter(p => activePositions.has(p.rowId));
  const displayRows = waiting.length ? [...rows.slice(0,9), ...waiting,
    ...rows.slice(9).filter(p => !activePositions.has(p.rowId))] : rows;
  // Keep each player's DOM subtree intact until drop. Measure untransformed
  // slots once so the dragged row never becomes its own hit-test target.
  const gesture = useRef<{
    pointer: number; from: number; id: string; startY: number; tops: number[];
  } | null>(null);
  const [preview, setPreview] = useState<{ from: number; to: number; dy: number; tops: number[] } | null>(null);

  useEffect(() => {
    if (!dragging || dragging.teamKey !== teamKey) return;
    const cancel = () => {
      gesture.current = null;
      setPreview(null);
      setDragging(null);
    };
    window.addEventListener("orientationchange", cancel);
    window.addEventListener("resize", cancel);
    return () => {
      window.removeEventListener("orientationchange", cancel);
      window.removeEventListener("resize", cancel);
    };
  }, [dragging, teamKey, setDragging]);

  function startDrag(event: PointerEvent<HTMLElement>, from: number) {
    if (!reorder || !event.isPrimary || event.button !== 0 || gesture.current) return;
    const list = event.currentTarget.closest<HTMLElement>(".order-list");
    if (!list) return;
    event.preventDefault();
    list.setPointerCapture(event.pointerId);
    const id = rows[from].rowId;
    const tops = Array.from(list.querySelectorAll<HTMLElement>("[data-order-row]:not(.bench-row)"),
      row => row.getBoundingClientRect().top);
    gesture.current = {pointer: event.pointerId, from, id, startY: event.clientY, tops};
    setPreview({from, to: from, dy: 0, tops});
    setDragging({teamKey, rowId: id});
  }

  function dragPosition(event: PointerEvent<HTMLDivElement>) {
    const drag = gesture.current;
    if (!drag || drag.pointer !== event.pointerId) return;
    const {from, tops, startY} = drag;
    const y = Math.max(tops[0], Math.min(tops[tops.length - 1], tops[from] + event.clientY - startY));
    const to = tops.reduce((closest, top, i) =>
      Math.abs(top - y) < Math.abs(tops[closest] - y) ? i : closest, from);
    return {from, to, dy: y - tops[from], tops};
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const drag = gesture.current;
    const drop = dragPosition(event);
    if (!drag || !drop) return;
    gesture.current = null;
    setPreview(null);
    setDragging(null);
    if (!cancel) reorder?.(teamKey, drag.id, drop.to);
  }

  function slotFor(index: number) {
    if (!preview) return index;
    const { from, to } = preview;
    if (index === from) return to;
    if (index > from && index <= to) return index - 1;
    if (index < from && index >= to) return index + 1;
    return index;
  }

  return (
    <>
      {duplicateNumbers.size > 0 && <p className="order-error" role="alert">
        背番号 {[...duplicateNumbers].join("・")} が重複しています
      </p>}
      <div className="order-instructions">出場選手<span>{ended ? "試合終了" : lineupLocked ? "選手交代は「スコア入力」で" : "打順は上下にスライド　守備はタップ"}</span></div>
    <div className="order-list" data-fixed={!reorder || undefined}
      onPointerMove={event => {
        const position = dragPosition(event);
        if (position) setPreview(position);
      }}
      onPointerUp={event => finishDrag(event)}
      onPointerCancel={event => finishDrag(event, true)}
      onLostPointerCapture={event => { if (event.target === event.currentTarget) finishDrag(event, true); }}
    >
      <div className="order-row order-header">
        {reorder && <span></span>}
        <span>打順</span>
        <span>守備</span>
        <span>打席</span>
        <span>名前</span>
        <span>背番号</span>
      </div>
      {displayRows.map((player, index) => {
        const slot = slotFor(index);
        const shift = !preview || index >= 9 ? 0 : index === preview.from ? preview.dy
          : preview.tops[slot] - preview.tops[index];
        const active = selected?.team === teamKey && selected.index === index;
        const bench = index >= 9;
        const waitingPosition = activePositions.get(player.rowId);
        const positionNumber = waitingPosition || normalizeNumber(player.positionNumber);
        const position = positionName(positionNumber);
        const isDragging = dragging?.teamKey === teamKey && dragging.rowId === player.rowId;
        return (
          <Fragment key={player.rowId}>
          {index === 9 && !!waiting.length && <div className="order-instructions bench-title">出場中（打順未登録）</div>}
          {index === 9 + waiting.length && <div className="order-instructions bench-title">控え選手{!lineupLocked && <span>守備欄からまとめて入替</span>}</div>}
          <div
            data-order-row={player.rowId}
            data-order-team={teamKey}
            style={shift ? { transform: `translate3d(0,${shift}px,0)` } : undefined}
            className={`order-row${bench ? " bench-row" : ""}${active ? " is-selected" : ""}${isDragging ? " is-dragging" : ""}`}
          >
            {waitingPosition ? <span className="order-readonly order-position">{waitingPosition} {position[0]}</span> :
             bench ? (lineupLocked ? <span className="order-bench-space" aria-hidden="true" /> :
              <button type="button" className="bench-swap" aria-pressed={active}
                disabled={teamKey === "own" && !player.name && !player.jerseyNumber}
                onClick={e => { e.stopPropagation(); selectOrderRow(teamKey,index); }}>
                {active ? "選択中" : "入替"}
              </button>
            ) : <>
            {reorder && <button
              type="button"
              className="order-drag-handle"
              aria-label="drag to reorder"
              draggable={false}
              onPointerDown={event => startDrag(event,index)}
            />}
            <span className="order-readonly order-batting"
              onPointerDown={reorder ? event => startDrag(event,index) : undefined}>{slot + 1}</span>
            {lineupLocked ? <span className="order-readonly order-position"
              aria-label={position || "守備未設定"}>{position ? positionNumber + " " + position[0] : "—"}</span> :
            <button type="button" className={`order-input order-position${duplicates.has(positionNumber) ? " is-invalid" : ""}`}
              aria-expanded={active} aria-label={`${slot+1}番 ${position || "守備未設定"}`} aria-pressed={active}
              onClick={() => selectOrderRow(teamKey,index)}>
              {position ? positionNumber + " " + position[0] : "＋"}
            </button>}
            </>}
            <select
              className={`order-input order-batter-box batter-box-text ${player.batterBox}`}
              value={player.batterBox}
              aria-label="打席"
              onChange={(event) => updateOrderValue(teamKey, player.rowId, "batterBox", event.target.value)}
            >
              <option value="right">右</option>
              <option value="left">左</option>
            </select>
            <input
              className="order-input order-name"
              value={player.name}
              aria-label="名前"
              onChange={(event) => updateOrderValue(teamKey, player.rowId, "name", event.target.value)}
            />
            <input
              className={`order-input order-jersey${duplicateNumbers.has(player.jerseyNumber) ? " is-invalid" : ""}`}
              value={player.jerseyNumber}
              inputMode="numeric"
              aria-label="背番号"
              onChange={(event) => updateOrderValue(teamKey, player.rowId, "jerseyNumber", event.target.value)}
            />
          </div>

          </Fragment>
        );
      })}
    </div>
    {!lineupLocked && selected?.team === teamKey && selected.index < 9 &&
      <OrderPositionDialog key={rows[selected.index].rowId} team={teamKey} rows={rows} index={selected.index}
        reserveIndex={selected.reserveIndex}
        onCommit={next => commitOrder(teamKey, next)}
        onClose={() => selectOrderRow(teamKey, selected.index)} />}
    </>
  );
}

function OrderPositionDialog({ team, rows, index, reserveIndex, onCommit, onClose }: {
  team: TeamKey;
  rows: Player[];
  index: number;
  reserveIndex?: number;
  onCommit: (rows: Player[]) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [history, setHistory] = useState<Player[][]>(() =>
    reserveIndex === undefined ? [rows] : [rows, exchangePlayers(rows, index, reserveIndex)]);
  const [selected, setSelected] = useState<number | null>(reserveIndex === undefined ? index : null);
  const [showReserves, setShowReserves] = useState(false);
  const draft = history[history.length - 1];
  const fielders: Record<string, Player | undefined> = {};
  const battingOrders: Record<string, number> = {};
  const origins: Record<string, string> = {};
  const unplaced: number[] = [];
  const starters = draft.slice(0, 9);
  starters.forEach((row, i) => {
    const position = normalizeNumber(row.positionNumber);
    if (!positionName(position) || fielders[position]) {
      unplaced.push(i);
      return;
    }
    fielders[position] = row;
    battingOrders[position] = i + 1;
    const before = rows.findIndex(p => p.rowId === row.rowId);
    origins[position] = before >= 9 ? "" : positionName(rows[before]?.positionNumber ?? "") ?
      rows[before].positionNumber : position;
  });
  // Retain the largest unplaced panel in this draft so the field does not
  // jump under the user's finger as unregistered players are assigned.
  const maxUnplaced = Math.max(...history.map(order =>
    9 - new Set(order.slice(0, 9).map(row => normalizeNumber(row.positionNumber)).filter(positionName)).size));
  const reserves = draft.slice(9).map((row, i) => ({ row, index: i + 9 })).filter(({row}) =>
    team === "opponent" || !!(row.name || row.jerseyNumber));
  const currentPosition = selected === null || unplaced.includes(selected) ? "" : normalizeNumber(starters[selected].positionNumber);
  const identity = (row: Player) => [formatJerseyNumber(row.jerseyNumber), row.name.trim()].filter(Boolean).join(" ");
  const duplicates = getDuplicateValues(starters, "positionNumber");
  const changed = draft.some((row, i) => row.rowId !== rows[i]?.rowId || row.positionNumber !== rows[i]?.positionNumber);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function stage(next: Player[]) {
    if (next.some((row, i) => row !== draft[i])) setHistory(previous => [...previous, next]);
    setSelected(null);
    setShowReserves(false);
  }
  function choose(position: string) {
    const owner = (battingOrders[position] ?? 0) - 1;
    if (selected === null) {
      if (owner >= 0) setSelected(owner);
      return;
    }
    if (owner === selected) { setSelected(null); return; }
    // Duplicate positions in imported/old orders are shown in the unplaced list.
    // Treat the hidden duplicate as unassigned when moving it elsewhere.
    const base = unplaced.includes(selected) && starters[selected].positionNumber ?
      assignPosition(draft, selected, "") : draft;
    stage(assignPosition(base, selected, position));
  }
  function undo() {
    setHistory(previous => previous.length > 1 ? previous.slice(0, -1) : previous);
    setSelected(null);
    setShowReserves(false);
  }

  return <dialog ref={dialog} className="order-position-dialog" data-team={team}
    aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const r = event.currentTarget.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) onClose();
    }}>
    <div className="order-position-dialog-header">
      <strong id={heading}>{showReserves ? "控え選手を選択" : (team === "own" ? "自チーム" : "相手チーム") + "の守備配置"}</strong>
      <button type="button" className="order-position-close" aria-label="守備配置を取消" onClick={onClose} autoFocus>×</button>
    </div>
    {showReserves ? <>
      <div className="order-position-reserves">
        {reserves.map(({row, index: reserveIndex}) =>
          <button type="button" key={row.rowId} onClick={() => {
            if (selected !== null) stage(exchangePlayers(draft, selected, reserveIndex));
          }}>
            {identity(row) || "控え " + (reserveIndex - 8) + "（未登録）"}
          </button>)}
      </div>
      <div className="order-position-dialog-actions">
        <button type="button" onClick={() => setShowReserves(false)}>戻る</button>
      </div>
    </> : <>
      <DefenseField fielders={fielders} battingOrders={battingOrders} origins={origins} showVacant
        cap={team === "own" ? 'var(--own-cap, url("assets/cap-red.svg"))' : 'var(--opponent-cap, url("assets/cap-blue.svg"))'}
        points={FIELD_IMAGE_POINTS} positionName={positionName} selected={currentPosition} onChoose={choose} />
      <div className="order-position-body">
        <div className="order-position-instruction" aria-live="polite">
          {selected !== null ? <><strong>{selected + 1}番 {identity(starters[selected])}</strong><span>　守備位置を選択</span></> :
            <span>{unplaced.length ? "帽子または未配置の選手を選択" : "入れ替える帽子を2つ選択"}</span>}
        </div>
        {maxUnplaced > 0 && <div className="order-position-unplaced">
          <span>{unplaced.length ? "守備未配置" : "全員配置済み"}</span>
          <div className="order-position-unplaced-grid" data-rows-portrait={Math.ceil(maxUnplaced / 5)}
            data-rows-landscape={Math.ceil(maxUnplaced / 3)}>
            {unplaced.map(i => <button type="button" key={starters[i].rowId} aria-pressed={selected === i}
              data-order-slot={i + 1} aria-label={i + 1 + "番 " + identity(starters[i]) + " 守備未配置"}
              onClick={() => setSelected(current => current === i ? null : i)}>
              <b>{i + 1}番</b>{identity(starters[i]) && <small>{identity(starters[i])}</small>}
            </button>)}
          </div>
        </div>}
        {!!duplicates.size && <div role="alert" className="order-position-instruction">重複している守備位置を直してください</div>}
        <div className="order-position-dialog-actions">
          <button type="button" disabled={selected === null || !starters[selected].positionNumber} onClick={() => {
            if (selected !== null) stage(assignPosition(draft, selected, ""));
          }}>守備解除</button>
          <button type="button" disabled={selected === null || !reserves.length} onClick={() => setShowReserves(true)}>控えと入替</button>
        </div>
        <div className="order-position-dialog-actions order-position-final-actions">
          <button type="button" onClick={onClose}>取消</button>
          <button type="button" disabled={history.length <= 1} onClick={undo}>1つ戻す</button>
          <button type="button" className="order-position-confirm" disabled={!changed || !!duplicates.size}
            onClick={() => onCommit(draft)}>確定</button>
        </div>
      </div>
    </>}
  </dialog>;
}

const SCORE_MATRIX_BASE_PATHS: Record<RunnerDestination, { x1: number; y1: number; x2: number; y2: number }> = {
  first: FIRST_BASE_LINE,
  second: { x1: 1180, y1: 510, x2: 856, y2: 186 },
  third: { x1: 856, y1: 186, x2: 532, y2: 510 },
  home: { x1: 532, y1: 510, x2: 856, y2: 834 }
};

// The Yomogi prime (U+2032) sits at the top left of a full-width character.
// Center its ink, not its 1000-unit advance, and keep repeated primes together.
function TimingTicks({ number, x, y, width, height }: {
  number: number; x: number; y: number; width: number; height: number;
}) {
  const ticks = useMarks().timing;
  const count = Math.max(1, Math.min(99, Math.trunc(number)));
  const sy = height / 267;
  const sx = Math.min(sy, width / (count * 208));
  return <g className="matrix-timing" data-timing={count}
    transform={`translate(${x} ${y}) scale(${sx} ${sy})`} fill="#111">
    {ticks !== defaultMarks.timing ? Array.from({length:count},(_,i) =>
      <path key={i} transform={`translate(${(i-(count-1)/2)*208} 0)`}
        d="M-28 112 Q55 5 -7 -18 C-85 -47 -34 -139 29 -103 Q105 -60 5 126 Z"/>)
    : Array.from({ length: count }, (_, i) => <text key={i} x={320 + (i - (count - 1) / 2) * 208}
      y={680} style={{fontSize: 1000, dominantBaseline: "alphabetic"}}>′</text>)}
  </g>;
}

// All result/note/compound glyphs use the same quadrant-aware layout. Their
// local artwork stays centered in its measured design box before positioning.
function renderPlacedScoreMark(original: ScoreMarkPlacement, key: string, prefs: Marks, hit: HitType = "") {
  const placement = displayMark(original, prefs, hit);
  const { mark, decoration, lines, x, y, scale, area } = placement;
  // Yomogi has generous internal whitespace. Enlarge only the lettering,
  // leaving the placement, circles, dots and base paths fixed.
  const leftOnBase = mark.kind === "note" && mark.text === "l" && prefs.lob === "ℓ";
  const inkScale = scoreInkScale(placement);
  const sacrifice = decoration === "sacrificeFly";
  const arcPath = decoration === "fly" || decoration === "buntFly" || sacrifice ? getFlyOutArcPath(mark) : undefined;
  const size = (lines[0]?.fontSize ?? 0) * inkScale;
  const firstDigitX = -(lines[0]?.text.length - 1 || 0) * size / 4;
  const textClass = mark.kind === "hitLocation" ? "matrix-hit-location" :
    mark.kind === "result" ? "matrix-play" :
    mark.kind === "out" ? "matrix-out" : "matrix-note";
  const textFill = decoration === "score" || mark.kind === "hitLocation" && decoration !== "infield" ? "#e83b2e" :
    mark.text === "B" || mark.text === "IB" || mark.text === "HP" ? "#006fc9" : "#111";

  return (
    <g
      className={`matrix-placed-mark${decoration === "rbi" ? " matrix-rbi" : ""}`}
      data-area={area}
      data-kind={mark.kind}
      data-mark={mark.text}
      transform={`translate(${x} ${y}) scale(${scale})`}
      aria-label={leftOnBase ? "残塁" : mark.text === "振逃" ? ("振り逃げ" + (mark.droppedStrikeCause ? " " + lines[1].text : "")) :
        mark.sacrificeFly ? "犠牲フライ " + mark.text :
        mark.sacrificeBunt ? "犠牲バント " + mark.text :
        mark.text.endsWith("FC") ? "野手選択 " + mark.text :
        mark.text === "SK" ? "空振り三振" : lines.map(line => line.text).join(" ") || mark.text}
      key={key}
    >
      {decoration === "score" && (
        <circle className={`matrix-score-mark${mark.text === "E" && !lines.length ? " earned" : ""}`} cx="0" cy="0" r="86" />
      )}
      {decoration === "rbi" && <circle cx="0" cy="0" r="109" fill="none" stroke="#111" strokeWidth="12" />}
      {decoration === "swing" && <circle className="matrix-swing" r="132" fill="none" stroke="#111" strokeWidth="14"/>}
      {sacrifice && <path className="matrix-sacrifice-fly" d="M0 -162 L180 158 H-180 Z"
        stroke="#111" strokeWidth="14" strokeLinejoin="round" fill="none"/>}
      {decoration === "sacrificeBunt" && <path className="matrix-sacrifice-bunt" d="M-188 -105 H188 V105 H-188 Z"
        stroke="#111" strokeWidth="13" strokeLinejoin="round" fill="none"/>}
      {decoration === "ground" && (
        <path className="matrix-ground-arc" d="M-64 0 Q0 60 64 0"
          transform={`translate(${firstDigitX} ${-24 + size * .465}) scale(${size / 222})`}
          stroke="#111" strokeWidth="16" strokeLinecap="round" fill="none"/>
      )}
      {mark.timing && placement.timing && <TimingTicks number={mark.timing} {...placement.timing} />}
      {arcPath && (
        <g className="matrix-fly-arc" transform={sacrifice
          ? `translate(${mark.flyThrow ? -size / 4 : 0} 58) scale(${mark.flyThrow ? .55 : .66})`
          : decoration === "buntFly" ? `translate(${mark.flyThrow ? -size / 4 : 0} 94) scale(.7)`
          : `translate(${mark.flyThrow ? -size / 4 : 0} 25)`} aria-hidden="true">
          <path d={arcPath} fill="none" stroke="#fff" strokeWidth="30" strokeLinecap="round" />
          <path d={arcPath} fill="none" stroke="#111" strokeWidth="18" strokeLinecap="round" />
        </g>
      )}
      {decoration === "infield" && (
        <path className="matrix-infield-arc" d={INFIELD_ARC} fill="none" stroke="#e83b2e" strokeWidth="20" strokeLinecap="round" />
      )}
      {(decoration === "front" || decoration === "over") && (
        <circle className="matrix-hit-dot" data-location={decoration} cx={lines[0].text === mark.text ? 0 : 86} cy={decoration === "front" ? 100 : -100} r="21" />
      )}
      {leftOnBase ? (
        <path d="M-55 44 C-12 14 52 -40 41 -75 C29 -108 -26 -39 -31 22 C-37 87 -3 101 52 46"
          fill="none" stroke="#111" strokeWidth="15" strokeLinecap="round" />
      ) : lines.map((line, index) => line.reversedK ? (
        <g key={index} className="matrix-reversed-k" transform={`translate(0 ${line.y})`}>
          <g transform="scale(-1 1)">
            <ScoreInk className={textClass} text="K" size={line.fontSize * inkScale} outline={line.strokeWidth} />
          </g>
        </g>
      ) : (
        <ScoreInk key={index} className={textClass} text={line.text} y={line.y} x={index === 0 ? placement.timing?.labelX : 0}
          size={line.fontSize * inkScale} color={textFill} outline={line.strokeWidth}
          width={line.textLength ? line.textLength * 1.04 : undefined} />
      ))}
    </g>
  );
}

function renderScorePitchSymbol(symbol: string, x: number, y: number, scale: number, key: string, color = "#111") {
  if (symbol === "一" || symbol === "二重の×（NPB）") {
    return <path key={key} aria-label={symbol} className="score-symbol" fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
      transform={`translate(${x} ${y}) scale(${scale})`}
      d={symbol === "一" ? "M-33 0H33" : "M-32 -32L32 32M-34 15L15 -34M-15 34L34 -15"}/>;
  }
  // Use the same circle primitives in the live cell and PDF, independent of font support.
  if (symbol === "●") return <circle key={key} aria-label={symbol} className="score-symbol" cx={x} cy={y} r={25 * scale} />;
  if (symbol === "○" || symbol === "⊗" || symbol === "◎") return (
    <g key={key} aria-label={symbol} className="score-symbol" stroke={color} strokeWidth={6}
      transform={`translate(${x} ${y}) scale(${scale})`}>
      <circle r="30" fill="none" />
      {symbol === "⊗" && <path d="M-21 -21L21 21M-21 21L21 -21" fill="none" />}
      {symbol === "◎" && <circle r="15" fill="none" />}
    </g>
  );
  const glyph = symbol === "✕" ? "×" : symbol;
  const size = glyph === "×" ? 108 : glyph === "△" ? 82 : glyph === "V" ? 90 : 140;
  return (
    <ScoreInk className="score-symbol" color={color} text={glyph} x={x} y={y} key={key} size={size * scale} />
  );
}

// Isolate the actual score glyph for the legend without its surrounding grid.
function LegendSymbol({ mark, hitType="single" }: { mark: ScoreCellMark; hitType?:HitType }) {
  const prefs = useMarks();
  if (mark.kind === "pitch") {
    return <svg viewBox="-50 -50 100 100">{renderScorePitchSymbol(pitchSymbol(mark.text,prefs), 0, 0, 1, mark.text)}</svg>;
  }
  const base = getScoreMarkVisual(mark, hitType);
  if (!base) return null;
  const visual = reserveLabel(base,prefs,hitType);
  const height = Math.max(232, visual.height + 18);
  return <svg viewBox={[-height, -height / 2, height * 2, height].join(" ")}>
    {renderPlacedScoreMark({ ...visual, x: 0, y: 0, scale: 1 }, "legend",prefs,hitType)}
  </svg>;
}

// All innings share the same square scoring area and left pitch strip.
const matrixWidth = 1382;
const outputColumnWidth = 1 + 57 * matrixWidth / (matrixWidth - 350);

function DoublePlayBracket({ part, label = "DP" }: { part: DoublePlayPart; label?: "DP" | "TP" }) {
  const prefs = useMarks();
  const paths = {
    top: "M1400 460 Q1450 462 1450 550 V898 Q1450 1002 1500 1025",
    middle: "M1500 0 Q1450 23 1450 127 V1025",
    through: "M1450 0 V1025",
    end: "M1450 0 V475 Q1450 563 1400 565",
    bottom: "M1500 0 Q1450 23 1450 127 V475 Q1450 563 1400 565",
    split: "M1400 375 Q1450 375 1450 465 V625 Q1450 715 1400 715"
  };
  return (
    <g className="matrix-double-play" data-part={part} fill="#171717">
      <path d={paths[part]} fill="none" stroke="#171717" strokeWidth="22" strokeLinecap="round" />
      {(part === "top" || part === "split") && (
        <ScoreInk x={1600} y={912} width={207} size={178} outline={24} text={label === "TP" ? prefs.tp : prefs.dp} />
      )}
    </g>
  );
}

function PitcherChangeMarks({ changes, layout, marks }: {
  changes: PitcherChange[]; layout: ReturnType<typeof layoutPitches>; marks: ScoreCellMark[];
}) {
  return changes.map(({ afterPitch, label }) => {
    const { x, y } = layout.between(afterPitch);
    const timed = marks.some(m => m.kind === "timing" && m.pitchIndex === afterPitch);
    // On a shared gap leave the right half for the runner-event mark.
    const width = layout.columnCount === 1 ? 244 : 106;
    return afterPitch > 0 && (
      <g key={afterPitch} className="pitcher-change-wave" data-after-pitch={afterPitch} aria-label={label}
        transform={`translate(${x - width/2} ${y}) scale(${width / 240} 1)`}
        stroke="#db352c" fill="none" strokeWidth="15" strokeLinecap="round">
        <path d={"M0 0 q12 -18 24 0" + " t24 0".repeat(timed ? 3 : 9)} />
      </g>
    );
  });
}

// One arrow can span several bases. Keep its original shape in the
// untouched corners even after the start of the play has been replaced.
function CorrectionArrows({ covered, paths }: { covered: ReadonlySet<ScoreMarkArea>; paths: string[] }) {
  const id = useId();
  const corners = (["first", "second", "third", "home"] as const).filter(area => !covered.has(area));
  if (!corners.length) return null;
  return <>
    <defs>
      <clipPath id={id}>
        {corners.map(area => <rect key={area}
          x={area === "first" || area === "second" ? 856 : 350}
          y={area === "first" || area === "home" ? 510 : 0}
          width={area === "first" || area === "second" ? 526 : 506}
          height={area === "first" || area === "home" ? 515 : 510} />)}
      </clipPath>
    </defs>
    <g className="matrix-advance-arrows" clipPath={`url(#${id})`}>
      {paths.map(d => <path key={d} d={d} />)}
    </g>
  </>;
}

function ScoreMatrixMarksLayer({
  marks,
  hitType = "",
  showInningEndSlash = false,
  doublePlay,
  leftDP,
  pitching,
  pitchOffset = 0,
  covered,
  pitchLayout
}: {
  marks: ScoreCellMark[];
  hitType?: HitType;
  showInningEndSlash?: boolean;
  doublePlay?: DoublePlayPart;
  leftDP?: DoublePlayPart;
  pitching?: PitcherChange[];
  pitchOffset?: number;
  covered?: ReadonlySet<ScoreMarkArea>;
  pitchLayout: ReturnType<typeof layoutPitches>;
}) {
  const prefs = useMarks();
  const pitchMarks = marks.filter((mark) => mark.kind === "pitch");
  const advanceMarks = marks.filter((mark) => mark.kind === "advance" && mark.area);
  const relievers = pitching?.map(c => c.label).join("→");
  const hitAreas = advanceMarks.length
    ? advanceMarks.filter(m => !m.arrow && m.area !== "pitch" && !isNonHitAdvance(m, marks))
        .map(m => m.area as RunnerDestination)
    : hitType ? SCORE_MATRIX_HIT_PATHS[hitType] : [];
  const arrowEntries = advanceMarks
    .filter((mark) => mark.arrow)
    .map((mark) => ({ area: mark.area as RunnerDestination, group: mark.playGroup }));
  const laterPath = buildLaterAdvancePathD(arrowEntries);
  const batterPath = buildBatterAdvancePathD(marks);
  const arrows = [batterPath, laterPath].filter(Boolean);
  const { symbolScale: pitchSymbolScale, yGap, columnCount } = pitchLayout;
  const placements = layoutScoreMarks(scoreDisplayMarks(marks, hitType), hitType, hitAreas,
    laterPath ? arrowEntries.map(entry => entry.area) : [], showInningEndSlash, v => reserveLabel(v,prefs,hitType));

  return (
    <>
        <g className="matrix-advance-lines">
          {hitAreas.filter(area => !covered?.has(area)).map(area => <line {...SCORE_MATRIX_BASE_PATHS[area]} key={area} />)}
        </g>
        {covered && arrows.length > 0
          ? <CorrectionArrows covered={covered} paths={arrows} />
          : arrows.map(d => <g className="matrix-advance-arrows" key={d}><path d={d} /></g>)}
        {doublePlay && <DoublePlayBracket part={doublePlay} label={multipleOutLabel(marks.find(m => m.kind === "out")?.playGroup)} />}
        {pitching?.[0]?.afterPitch === 0 && (
          <path className="pitcher-change-wave" data-after-pitch="0" stroke="#db352c" strokeWidth="19" fill="none"
            strokeLinecap="round" d={"M 374 29 q 26 -32 52 0" + " t 52 0".repeat(18)} />
        )}
        {/* Leave room for the previous column's bracket and label without widening the grid. */}
        <g transform={leftDP ? (leftDP === "top" || leftDP === "split"
          ? "translate(84 0) scale(.75 .83)" : "translate(84 0) scale(.75 1)") : undefined}>
          {relievers && <text className="pitcher-change-name" x="196" y="83" fill="#111"
            fontSize="136" textLength={Math.min(263, relievers.length * (relievers.startsWith("#") ? 80 : 130))}
            lengthAdjust="spacingAndGlyphs">{relievers}</text>}
          <g transform={relievers ? "translate(0 111) scale(1 .89)" : undefined}>
            {pitching && <PitcherChangeMarks changes={pitching} layout={pitchLayout} marks={marks} />}
            {pitchMarks.map((mark, index) => {
              const pitchIndex = pitchOffset + index;
              const { x, y } = pitchLayout.pitch(pitchIndex);
              return <g key={index}>
                {renderScorePitchSymbol(pitchSymbol(mark.text,prefs), x, y, pitchSymbolScale, mark.text)}
                {mark.timing && <TimingTicks number={mark.timing} {...pitchLayout.pitchTiming(pitchIndex, mark.timing)} />}
              </g>;
            })}
            {marks.filter(m => m.kind === "timing").map((mark, index) => {
              const before = mark.pitchIndex ?? 0;
              const { x, y } = pitchLayout.between(before, mark.timing);
              const shared = before > 0 && pitching?.some(c => c.afterPitch === before);
              const space = columnCount === 1 ? 246 : 112;
              const width = space * (shared ? .5 : 1);
              return <TimingTicks key={index} number={mark.timing ?? 1}
                x={x + (shared ? space/4 : 0)}
                y={y} width={width * .85} height={Math.min(64, yGap * .47)} />;
            })}
          </g>
        </g>
        {showInningEndSlash && !covered?.has("center") && (
          <g className="matrix-inning-end-slash">
            <path d="M 1180 1068 L 1394 800" />
            <path d="M 1232 1068 L 1446 800" />
          </g>
        )}
        {placements.filter(p => !covered?.has(p.area)).map((placement, index) => renderPlacedScoreMark(placement, `${placement.mark.kind}-${index}`,prefs,hitType))}

    </>
  );
}

function getPinchRuns(state: AppState, key?: string) {
  return (state.lineupChanges ?? []).flatMap(({ pinchRun, after }) =>
    pinchRun && pinchRun.scoreLogKey === key ?
      [{ base: pinchRun.base, label: after.playerName || formatJerseyNumber(after.jerseyNumber) || "未登録" }] : []);
}

function PinchRunMark({ base }: { base: BaseKey }) {
  const {pr} = useMarks();
  const { x, y, path } = {
    first: { x: 1293, y: 510, path: "M 1130 510 q 10 -25 20 0" + " t 20 0".repeat(4) },
    second: { x: 856, y: 90, path: "M 856 246 q -25 -10 0 -20" + " t 0 -20".repeat(4) },
    third: { x: 420, y: 510, path: "M 585 510 q -10 -25 -20 0" + " t -20 0".repeat(4) }
  }[base];
  return <g className="pinch-run-wave" data-base={base} stroke="#db352c" strokeLinecap="round">
    <path d={path} fill="none" strokeWidth="16" />
    <text x={x} y={y} fill="#db352c" strokeWidth="6" fontSize={pr === "R" ? 136 : 100}>{pr}</text>
  </g>;
}

function ScoreMatrixGraphic({
  marks,
  batterChangeAfterPitch,
  hitType = "",
  className = "",
  showInningEndSlash = false,
  ghostMarks,
  ghostHitType = "",
  ghostShowInningEndSlash = false,
  doublePlay,
  leftDP,
  pitching,
  pinchRuns,
  paper = false
}: {
  marks: ScoreCellMark[];
  batterChangeAfterPitch?: number;
  hitType?: HitType;
  className?: string;
  showInningEndSlash?: boolean;
  ghostMarks?: ScoreCellMark[];
  ghostHitType?: HitType;
  ghostShowInningEndSlash?: boolean;
  doublePlay?: DoublePlayPart;
  leftDP?: DoublePlayPart;
  pitching?: PitcherChange[];
  pinchRuns?: ReturnType<typeof getPinchRuns>;
  paper?: boolean;
}) {
  const recordedHit = getScoreHitType(marks, hitType);
  const hitName = recordedHit === "two-base" ? "二塁打" : recordedHit === "three-base" ? "三塁打" : undefined;
  const mainPitchCount = marks.filter((mark) => mark.kind === "pitch").length;
  const guide = ghostMarks && correctionGuide(marks, recordedHit, ghostMarks, mainPitchCount);
  const pitchLayout = layoutPitches(guide?.totalPitches ?? mainPitchCount, guide ? [...marks, ...guide.marks] : marks);

  return (
    <div className={`score-matrix ${className}`.trim()} data-hit-type={recordedHit || undefined} title={hitName}>
      {paper ? (
        // On the paper grid the HTML table owns the shared outer edges.
        // Draw only the internal pitch divider and dotted base guides, so
        // adjacent filled and empty cells never get doubled green borders.
        <svg className="matrix-paper-template" viewBox={`0 0 ${matrixWidth} 1025`} preserveAspectRatio="none" aria-hidden="true">
          <path className="matrix-paper-divider" d="M 350 0 V 1025" />
          <g className="matrix-paper-guides">
            <path d="M 856 0 V 255 M 856 765 V 1025 M 350 510 H 606 M 1106 510 H 1382" />
            <path d="M 856 255 L 1106 510 L 856 765 L 606 510 Z" />
          </g>
        </svg>
      ) : (
        <img src="assets/score_matrix.png" alt="" />
      )}
      <svg className="matrix-overlay" viewBox={`0 0 ${matrixWidth} 1025`} preserveAspectRatio={paper ? "none" : undefined} aria-hidden="true">
        {guide && guide.marks.length > 0 && (
          <g className="matrix-ghost">
            <ScoreMatrixMarksLayer
              marks={guide.marks}
              covered={guide.covered}
              hitType={ghostHitType}
              showInningEndSlash={ghostShowInningEndSlash && !showInningEndSlash}
              pitchOffset={mainPitchCount}
              pitchLayout={pitchLayout}
            />
          </g>
        )}
        {batterChangeAfterPitch !== undefined && <BatterChangeWave afterPitch={batterChangeAfterPitch}
          {...pitchLayout.batterChange(batterChangeAfterPitch)} />}
        <ScoreMatrixMarksLayer marks={marks} doublePlay={doublePlay} leftDP={leftDP} pitching={pitching} hitType={recordedHit} showInningEndSlash={showInningEndSlash} pitchLayout={pitchLayout} />
        {pinchRuns && [...new Set(pinchRuns.map(run => run.base))].map(base => <PinchRunMark key={base} base={base} />)}
      </svg>
    </div>
  );
}

function TitleScreen({
  games, hint, onLesson,
  onNewGame,
  onResumeGame,
  onDeleteGame,
  onImportGame,
  onRequestConfirm
}: {
  games: GameSummary[];
  hint: boolean;
  onLesson: () => void;
  onNewGame: () => void;
  onResumeGame: (id: string) => void;
  onDeleteGame: (id: string) => void;
  onImportGame: () => void;
  onRequestConfirm: (message: string, onConfirm: () => void) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [action, setAction] = useState<FileAction | null>(null);
  const [addedId, setAddedId] = useState("");
  const added = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!addedId) return;
    added.current?.focus({preventScroll: true});
    added.current?.scrollIntoView({block: "nearest"});
  }, [addedId]);
  const ordered = [...games].sort((a, b) => Number(a.id === sampleId) - Number(b.id === sampleId) || b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
  return (
    <main className="phone-shell title-shell" aria-label="試合一覧">
      <header className="title-header">
        <h1>
          <svg width="36" height="36" viewBox="0 0 64 64" aria-hidden="true">
            <defs>
              <radialGradient id="ball-leather" cx="33%" cy="25%" r="78%">
                <stop offset="0" stopColor="#fff" />
                <stop offset=".68" stopColor="#fff9e8" />
                <stop offset="1" stopColor="#d1cbaf" />
              </radialGradient>
              <clipPath id="ball-edge"><circle cx="32" cy="32" r="29" /></clipPath>
            </defs>
            <circle cx="32" cy="34" r="30" fill="#082e2c" />
            <circle cx="32" cy="32" r="29" fill="url(#ball-leather)" stroke="#fff8e2" strokeWidth="1.5" />
            <g clipPath="url(#ball-edge)" transform="rotate(-30 32 32)" fill="none" strokeLinecap="round" strokeLinejoin="round">
              {[0, 180].map(angle => (
                <g key={angle} transform={`rotate(${angle} 32 32)`}>
                  <path d="M4 6 Q38 32 4 58" stroke="#a43824" strokeWidth="1.5" />
                  <path d="M7 14l5-1 1-5 M12 19l5-1 2-4 M16 24l4 1 3-4 M17 30l4 2 4-3 M17 36l3 3 5-2 M15 42l2 4 5-1 M10 48l1 4 5 1"
                    stroke="#d53925" strokeWidth="2.4" />
                </g>
              ))}
            </g>
          </svg>
          試合一覧
        </h1>
        <div className="game-toolbar">
          <input hidden type="file" accept=".json,application/json" ref={picker} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) setAction({ mode: "import", file });
          }}/>
          <button type="button" className="game-import" onClick={() => picker.current?.click()}>
            <TransferIcon mode="import"/>読み込み
          </button>
          <button type="button" className="title-new-game-button" onClick={onNewGame}>＋ 新規試合</button>
        </div>
      </header>
      <div className="title-tools">
      <button type="button" className={"lesson-link" + (hint ? " first-visit" : "")} onClick={onLesson}>
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 6Q7 3 2 5V19Q7 17 12 20Q17 17 22 19V5Q17 3 12 6V20"/>
          <path d="M5 9L9 10M5 13L9 14M15 10L19 9M15 14L19 13"/>
        </svg>
        <span><strong>チュートリアル</strong>{hint && <b>初めての方はここから</b>}
          {hint && <small>タップして練習。記録は残りません。</small>}</span>
        <span aria-hidden="true">›</span>
      </button>
      <SettingsButton Symbol={LegendSymbol}/>
      </div>
      <section className="title-game-list" aria-label="試合一覧">
        {games.length === 0 && <div className="title-empty">
          <img alt="" src="assets/school-field.svg" />
          <p>保存された試合はまだありません。</p>
        </div>}
        {ordered.map(game => (
          <div className="title-game-card" key={game.id} data-added={addedId === game.id || undefined}>
            <button type="button" className="title-game-row" ref={addedId === game.id ? added : undefined}
              onClick={() => onResumeGame(game.id)}>
              <span className="title-game-meta">
                <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                  <rect x="2" y="4" width="16" height="14" rx="2"/><path d="M6 2v4m8-4v4M2 9h16"/>
                </svg>
                {game.id === sampleId && <span className="sample-tag">サンプル</span>}
                {game.id === addedId && <span className="added-tag" role="status">追加済み</span>}
                {game.date ? game.date.replace(/-/g, "/") : "日付未設定"}
                {game.gameEnded && <span className="game-ended-tag">試合終了</span>}
              </span>
              {game.event && <span className="title-game-event">{game.event}</span>}
              <GameResult game={game} />
            </button>
            <button type="button" className="game-export" aria-haspopup="dialog"
              aria-label={game.date + " " + game.ownTeamName + " 対 " + game.opponentTeamName + " を書き出し"}
              onClick={() => setAction({mode:"export", game})}>
              <TransferIcon mode="export"/>書き出し
            </button>
            <button type="button" className="title-game-delete" aria-label="この試合を削除"
              onClick={() => onRequestConfirm(game.id === sampleId ? "サンプル試合を削除しますか？ 削除後は一覧に表示されません。" : "この試合の記録を削除しますか？", () => onDeleteGame(game.id))}>
              <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 5h16M7 5V2h6v3M4 5l1 13h10l1-13M8 8v7m4-7v7" />
              </svg>
            </button>
          </div>
        ))}
      </section>
      <small className="app-version">v218</small>
      {action && <GameFileDialog action={action} games={games} onClose={() => setAction(null)}
        onRetry={() => { setAction(null); picker.current?.click(); }}
        onAdded={id => { setAddedId(id); onImportGame(); }} />}
    </main>
  );
}

const battingColumns = [
  ["appearances", "打席"], ["runs", "得点"], ["hits", "安打"],
  ["rbi", "打点"], ["steals", "盗塁"], ["walks", "四球"], ["hbp", "死球"], ["strikeouts", "三振"]
] as const;

// After the third out the input state is already at the next half.
// A fresh half has no entries or live deliveries yet, so leave it blank.
function hasLivePlate(state: AppState, team: TeamKey) {
  return getBattingTeamKey(state) === team &&
    Boolean(state.game.firstPitchEntered || state.plate.pitchOwners?.length || state.plate.confirmedPlayCount);
}

function Scoreboard({ state, inningCount }: { state: AppState; inningCount: number }) {
  const teams: TeamKey[] = state.ownTeam.battingSide === "top" ? ["own", "opponent"] : ["opponent", "own"];
  const name = (key: TeamKey) => key === "own" ? state.ownTeam.name || state.ownTeam.shortName || "自チーム" : getOpponentName(state);
  const innings = Array.from({ length: inningCount }, (_, i) => i + 1);
  const entries = getLatestScoreLogEntries(state.scoreLog).map(item => item.entry);
  const inningHeaders = innings.map(i => <th key={i}>{i}</th>);
  const played = (team: TeamKey, i: number) => i === state.game.inning && hasLivePlate(state, team);
  return (
    <section className="game-tables" aria-label="試合集計">
      <div className="stat-scroll">
        <table className="inning-stats" aria-label="回別得点">
          <thead><tr><th>回別得点</th>{inningHeaders}<th>計</th><th>安打</th></tr></thead>
          <tbody>{teams.map(key => {
            const group = entries.filter(e => e.teamKey === key);
            return <tr key={key}><td><span className="score-team">{name(key)}</span></td>{innings.map(i => {
              const inning = group.filter(e => e.inning === i);
              return <td key={i}>{played(key, i) || inning.length ? battingTotals(inning).runs : ""}</td>;
            })}<td>{key === "own" ? state.game.ownScore : state.game.opponentScore}</td><td>{battingTotals(group).hits}</td></tr>;
          })}</tbody>
        </table>
      </div>
    </section>
  );
}

function TeamComparison({ state, teams }: { state: AppState; teams: TeamKey[] }) {
  const entries = getLatestScoreLogEntries(state.scoreLog).map(({entry}) => entry);
  return <section className="game-tables comparison">
    <div className="stat-scroll">
      <table className="inning-stats" aria-label="両チームの打撃成績">
        <thead><tr>
          {["打撃成績", "打席", "安打", "二塁打", "三塁打", "本塁打", "打点", "盗塁", "四球", "死球", "三振"].map(label => <th key={label}>{label}</th>)}
        </tr></thead>
        <tbody>{teams.map(team => {
          const records = entries.filter(e => e.teamKey === team);
          const totals = battingTotals(records);
          const hits = records.map(e => getScoreHitType(e.marks, e.hitType));
          const name = team === "own" ? state.ownTeam.name || state.ownTeam.shortName || "自チーム" : getOpponentName(state);
          return <tr key={team}>
            <td><span className="score-team">{name}</span></td><td>{totals.appearances}</td><td>{totals.hits}</td>
            {["two-base", "three-base", "home-run"].map(type => <td key={type}>{hits.filter(hit => hit === type).length}</td>)}
            <td>{totals.rbi}</td><td>{totals.steals}</td><td>{totals.walks}</td><td>{totals.hbp}</td><td>{totals.strikeouts}</td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

function PitchTable({ state, defense, inningCount, totals, slots }: {
  state: AppState; defense: TeamKey; inningCount: number; totals: ReturnType<typeof pitchingTotals>; slots: number;
}) {
  const batting = defense === "own" ? "opponent" : "own";
  const innings = Array.from({ length: inningCount }, (_, i) => i + 1);
  const played = (i: number) => (i === state.game.inning && hasLivePlate(state, batting)) ||
    state.scoreLog.some(entry => entry.teamKey === batting && entry.inning === i);
  const name = defense === "own" ? state.ownTeam.name || state.ownTeam.shortName || "自チーム" : getOpponentName(state);
  const { rows, estimated } = totals;
  const order = defense === "own" ? state.ownOrder : state.opponentOrder;
  const pitchers = [...rows.entries()];
  const columns = [
    ["total","投球数"], ["outs","投球回"], ["batters","打者"], ["hits","被安打"],
    ["homeRuns","被本塁打"], ["strikeouts","奪三振"], ["walks","四球"], ["hbp","死球"],
    ["runs","失点"], ["earned","自責点"]
  ] as const;
  function cells(row?: typeof totals.sum, sum = false) {
    return <>
      {columns.map(([key]) => <td key={key}>{row && (key === "outs" ? formatInnings(row.outs) : row[key])}</td>)}
      {innings.map(i => <td key={i}>{row?.innings[i] ?? (sum && played(i) ? 0 : "")}</td>)}
    </>;
  }
  return <section className="game-tables pitching">
    <h3>投手成績・回別投球数　<span>{name}</span></h3>
    <div className="stat-scroll">
      <table className="inning-stats" aria-label={name + "の投手成績と回別投球数"}>
        <thead><tr><th>投手</th>{columns.map(([key,label]) => <th key={key}>{label}</th>)}
          {innings.map(i => <th key={i} data-inning={i}>{i}回</th>)}</tr></thead>
        <tbody>{pitchers.map(([number, row]) => (
          <tr key={number}><td>{number ? formatPlayerLabel(order.find(p => p.jerseyNumber === number), number) : "投手不明"}</td>
            {cells(row)}</tr>
        ))}
        {Array.from({ length: slots - pitchers.length }, (_, i) => (
          <tr key={"blank-" + i} aria-hidden="true"><td />{cells()}</tr>
        ))}</tbody>
        <tfoot><tr><th>合計</th>{cells(totals.sum, true)}</tr></tfoot>
      </table>
    </div>
    <p>失点・自責点は参考値です。{estimated && "旧記録の球数は概算です。"}{totals.legacyOuts && "旧記録で投手を特定できないアウトは投手不明に含めます。"}</p>
  </section>;
}


interface SheetProps {
  onExplanationClose?: () => void;
  state: AppState;
  teamKey: TeamKey;
  notes: Record<string, string>;
  onNote: (key: string, value: string) => void;
  onRedoAtBat: (index: number) => void;
  canRedo: (index: number) => boolean;
}

function PlateMemo({state, practicing, onSave}: {state:AppState; practicing:boolean; onSave:(memo:string) => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [hasText, setHasText] = useState(false);
  return <>
    <button className="plate-memo-button" type="button" aria-haspopup="dialog"
      data-written={Boolean(state.plate.memo) || undefined} onClick={() => {
        input.current!.value = state.plate.memo || (practicing ? practiceMemo : "");
        if (practicing) setHasText(Boolean(input.current!.value.trim()));
        dialog.current!.showModal();
        if (!practicing) input.current!.focus();
      }}>
      <Pencil/>メモ
    </button>
    <dialog ref={dialog} className="plate-memo" aria-labelledby="plate-memo-title">
      <form method="dialog" onSubmit={() => onSave(input.current!.value.trim())}>
        <label htmlFor="plate-note" id="plate-memo-title">
          {state.game.inning}回{state.game.half}　{state.game.battingOrder}番の打席メモ
        </label>
        {practicing && <p id="memo-guide" tabIndex={-1}>あとで見直せるように、プレーの様子を残します。このまま「保存」をタップしましょう。</p>}
        <textarea id="plate-note" ref={input} rows={practicing ? 3 : 4}
          aria-describedby={practicing ? "memo-guide" : undefined}
          onChange={practicing ? e => setHasText(Boolean(e.currentTarget.value.trim())) : undefined}
          placeholder={practicing ? "例　" + practiceMemo : "例　守備妨害でアウト"}/>
        <footer>
          <button type="button" onClick={() => dialog.current?.close()}>キャンセル</button>
          <button type="submit" disabled={practicing && !hasText}>保存</button>
        </footer>
      </form>
    </dialog>
  </>;
}

function Pencil() {
  return <svg aria-hidden="true" className="sheet-pencil" width="13" height="13" viewBox="0 0 16 16"
    fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
    <path d="M2 14l1-4 9-9 3 3-9 9zM10 3l3 3M3 10l3 3" />
  </svg>;
}

// Measure the actual controls so textarea wrapping, explicit breaks and the
// handwriting font are all accounted for. Batch reads and writes per pass.
function fitSheetText(sheet: HTMLElement) {
  const fields = sheet.querySelectorAll<HTMLElement>([
    '.game-details input[type="text"]', 'textarea', '.sheet-name span', '.pitching h3 span',
    '.score-team', '.inning-stats td:not(:has(.score-team))', '.output-grid td:not(.output-cell):not(:has(textarea, svg, button))'
  ].join(','));
  for (const field of fields) field.style.removeProperty("font-size");
  const fits = (field: HTMLElement) => field.scrollWidth <= field.clientWidth &&
    (!(field instanceof HTMLTextAreaElement) || field.scrollHeight <= field.clientHeight);
  const crowded = Array.from(fields).filter(field => field.clientWidth && !fits(field))
    .map(field => ({ field, low: 0, high: parseFloat(getComputedStyle(field).fontSize) }));
  if (!crowded.length) return;
  for (let pass = 0; pass < 8; pass++) {
    for (const { field, low, high } of crowded) field.style.fontSize = (low + high) / 2 + "px";
    for (const item of crowded) {
      const mid = (item.low + item.high) / 2;
      if (fits(item.field)) item.low = mid;
      else item.high = mid;
    }
  }
  for (const { field, low } of crowded) {
    field.style.fontSize = Math.max(1, low) + "px";
    field.scrollLeft = field.scrollTop = 0;
  }
}

function ScoreOutputView(props: SheetProps & { onPdfError?: (error: string) => void; onPdfExported?: () => void; setTeamKey: (teamKey: TeamKey) => void }) {
  const { state, teamKey, setTeamKey, notes } = props;
  const teams: TeamKey[] = state.ownTeam.battingSide === "top" ? ["own", "opponent"] : ["opponent", "own"];
  const root = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const sheet = root.current!.querySelector<HTMLElement>('.score-paper[aria-hidden="false"]')!;
    const fit = () => fitSheetText(sheet);
    fit();
    window.addEventListener("resize", fit);
    document.fonts.addEventListener("loadingdone", fit);
    return () => {
      window.removeEventListener("resize", fit);
      document.fonts.removeEventListener("loadingdone", fit);
    };
  }, [teamKey, notes, state]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inningCount = Math.max(9, hasLivePlate(state,getBattingTeamKey(state)) ? state.game.inning : 0, ...state.scoreLog.map(e => e.inning));
  const pitching = useMemo(() => ({
    own: pitchingTotals(state, "opponent"),
    opponent: pitchingTotals(state, "own")
  }), [state]);
  const slots = Math.max(6, pitching.own.rows.size, pitching.opponent.rows.size);
  async function exportPdf() {
    if (!root.current || busy) return;
    setBusy(true);
    const reportError = props.onPdfError ?? setError;
    reportError("");
    try {
      await downloadSheets([...root.current.querySelectorAll<HTMLElement>(".score-paper")], notes, Boolean(props.onPdfExported));
      if (root.current) props.onPdfExported?.();
    } catch (err) {
      console.error(err);
      if (root.current) reportError("PDFを作成できませんでした。もう一度「PDF出力」をタップしてください。");
    } finally {
      setBusy(false);
    }
  }
  return <section ref={root} className="view output-view" data-view="output">
    <div className="sheet-toolbar">
      <div className="sheet-tabs" role="group" aria-label="スコア用紙">
        {teams.map((key, i) => <button type="button" key={key} aria-pressed={key === teamKey}
          onClick={() => { setTeamKey(key); window.scrollTo(0, 0); }}>{i ? "後攻" : "先攻"}</button>)}
      </div>
      <ScoreLegend Matrix={ScoreMatrixGraphic} Symbol={LegendSymbol} disabled={busy} />
      <button className="sheet-export" type="button" onClick={exportPdf} disabled={busy}>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M10 2v11m-5-5 5 5 5-5M3 13v4h14v-4" />
        </svg>{busy ? "作成中" : "PDF出力"}
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
    {teams.map((key, i) => {
      const name = key === "own" ? state.ownTeam.name || state.ownTeam.shortName || "自チーム" : getOpponentName(state);
      return <article className="score-paper" key={key} data-name={name} aria-hidden={key !== teamKey}
        inert={key !== teamKey || busy}>
        {i === 0 && <>
          <div className="game-details">
            <label>試合日<Pencil /><input type="date" value={notes.date ?? ""}
              onChange={e => props.onNote("date", e.currentTarget.value)} /></label>
            {([["event","大会名"], ["place","場所"]] as const).map(([field, label]) =>
              <label key={field}>{label}<Pencil /><input onBlur={e => { e.currentTarget.scrollLeft = 0; }} type="text" value={notes[field] ?? ""}
                onChange={e => props.onNote(field, e.currentTarget.value)} /></label>)}
          </div>
          <Scoreboard state={state} inningCount={inningCount} />
        </>}
        {i === 1 && <>
          <label className="game-memo">試合メモ<Pencil />
            <textarea value={notes.memo ?? ""} onChange={e => props.onNote("memo", e.currentTarget.value)} />
          </label>
          <TeamComparison state={state} teams={teams} />
        </>}
        <h2 className="sheet-name">{i ? "後攻" : "先攻"}<span>{name}</span><small>{i+1} / 2</small></h2>
        <ScoreGrid {...props} teamKey={key} inningCount={inningCount} />
        <PitchTable state={state} defense={key} inningCount={inningCount} totals={pitching[key]} slots={slots} />
      </article>;
    })}
  </section>;
}

function pinchHitText(entry: ScoreLogEntry) {
  if (!entry.pinchHitFor || !entry.pinchHitAfterPitch) return "";
  const name = (p: BatterRecord) => p.playerName || formatJerseyNumber(p.jerseyNumber);
  const before = name(entry.pinchHitFor);
  const after = name(entry);
  return `${entry.pinchHitAfterPitch}球目のあと、${before ? before + "に代わって" : ""}代打${after ? "の" + after : ""}が出ました。` +
    (chargeStrikeoutToPreviousBatter(entry) ? "2ストライクからの交代なので、打数と三振は交代前のバッターに付きます。" : "");
}

function pitcherChangeText(changes?: PitcherChange[]) {
  return changes?.map(({ afterPitch, label }) =>
    `${afterPitch ? afterPitch + "球目の後" : "この打席の前"}に、投手が${label}に交代しました。`
  ).join("");
}

function PlayPopup({ anchor, entry, records, half, rbi, onClose, onEdit, lesson, pitching, pinchRuns }: {
  pinchRuns: ReturnType<typeof getPinchRuns>;
  pitching?: PitcherChange[];
  lesson?: boolean;
  anchor: HTMLElement; entry: ScoreLogEntry; records: ScoreLogEntry[]; half: string; rbi: number;
  onClose: () => void; onEdit?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { play, moves, finish } = explainAtBat(entry, rbi, records);
  const pinch = pinchHitText(entry);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const place = () => {
      const cell = anchor.getBoundingClientRect();
      const center = cell.left + cell.width / 2;
      const left = Math.max(10, Math.min(center - dialog.offsetWidth / 2, window.innerWidth - dialog.offsetWidth - 10));
      const above = cell.top > window.innerHeight - cell.bottom;
      const space = above ? cell.top : window.innerHeight - cell.bottom;
      // Keep both actions visible on short screens during practice.
      if (lesson) dialog.style.maxHeight = "none";
      const floating = space >= (lesson ? dialog.offsetHeight + 26 : 230);
      dialog.style.maxHeight = (floating ? space - 26 : window.innerHeight - 40) + "px";
      dialog.style.left = left + "px";
      dialog.style.top = (floating ? above ? cell.top - dialog.offsetHeight - 12 : cell.bottom + 12 :
        (window.innerHeight - dialog.offsetHeight) / 2) + "px";
      dialog.dataset.side = floating ? above ? "above" : "below" : "center";
      dialog.style.setProperty("--tip", Math.max(22, Math.min(dialog.offsetWidth - 24, center - left)) + "px");
    };
    dialog.showModal();
    place();
    window.addEventListener("resize", place);
    return () => { window.removeEventListener("resize", place); dialog.close(); };
  }, [anchor, lesson]);
  return <dialog ref={ref} className="play-popup" aria-label="打席の解説"
    onCancel={onClose} onClick={e => { if (!lesson && e.target === e.currentTarget) onClose(); }}>
    <div className="play-content">
      <header>{entry.inning}回{half}　{entry.battingOrder}番　{entry.pinchHitFor && "代打 "}
        {entry.playerName || (entry.jerseyNumber ? "#" + entry.jerseyNumber : "")}
        {entry.pitchOwners && (entry.pitchOwners.length > 0 || entry.intentionalWalkPitcher !== undefined) &&
          <span>　{entry.pitchOwners.length}球</span>}</header>
      <div className="play-body">
        {pinch && <p>{pinch}</p>}
        {pitching && <p>{pitcherChangeText(pitching)}</p>}
        {play && <strong>{play}</strong>}
        {pinchRuns.map(({ base, label }, i) => <p key={i}>{baseNames[base]}で代走の{label}に交代しました。</p>)}
        {moves.length > 0 && <p>{moves.join("")}</p>}
        {finish && <p className="play-finish">{finish}</p>}
        {entry.memo && <p className="play-memo">メモ　{entry.memo}</p>}
        {!play && !moves.length && !finish && <p>打席結果の記録はありません。</p>}
        {!lesson && !onEdit && !entry.tieBreakBase && <p>打席開始時の記録がないため修正できません。</p>}
      </div>
      <footer>
        <button type="button" onClick={onClose} data-guide-close={lesson || undefined}>閉じる</button>
        {(lesson || onEdit) && <button type="button" disabled={lesson} onClick={onEdit}><Pencil />修正</button>}
      </footer>
    </div>
  </dialog>;
}

function ScoreGrid({ state, teamKey, onExplanationClose, notes, onNote, onRedoAtBat, canRedo, inningCount }: SheetProps & {inningCount: number}) {
  const prefs = useMarks();
  const order = teamKey === "own" ? state.ownOrder : state.opponentOrder;
  const entries = getLatestScoreLogEntries(state.scoreLog).filter(({ entry }) => entry.teamKey === teamKey);
  const records = entries.map(({entry}) => entry);
  const half = (state.ownTeam.battingSide === "top") === (teamKey === "own") ? "表" : "裏";
  function slotMemos(order: number) {
    const legacy = notes[teamKey + "-" + order];
    return [legacy, ...records.filter(e => e.battingOrder === order).map(e => formatPlateMemo(e,half,state.game.tieBreakInning))]
      .filter(Boolean).join("\n");
  }
  const credits = runsBattedIn(records);
  const pitcherChanges = getPitcherChanges(state, teamKey);
  const doublePlays = getDoublePlayParts(state.scoreLog);
  const entryByKey = new Map(entries.map((record) => [getScoreLogKey(record.entry), record]));
  const battingOrderSlots = Array.from({ length: 9 }, (_, index) => index + 1);

  // Extra trips through the order use the next printed column on this side only.
  const usedThrough = Math.max(hasLivePlate(state,teamKey) ? state.game.inning : 0, ...records.map(entry => entry.inning));
  const columns = getScorebookColumns(records, inningCount)
    .filter(({ inning }, index) => index < 9 || inning <= usedThrough)
    .map(({ inning, column }) => {
      const parts = battingOrderSlots.map(battingOrder =>
        doublePlays.get(getScoreLogKey({teamKey, inning, battingOrder, inningPlateIndex: column * 9})));
      return { inning, column, parts };
    });

  function getEntry(battingOrder: number, inning: number, column: number) {
    return entryByKey.get(getScoreLogKey({ teamKey, inning, battingOrder, inningPlateIndex: column * 9 }));
  }

  const SLOT_PLAYER_COUNT = 3;
  const SLOT_POSITION_COUNT = 3;

  function getSlotPlayers(battingOrder: number) {
    const { players, changes } = getBatterHistory(state.scoreLog, teamKey, battingOrder, state.lineupChanges, state);
    const unknown = entries.find(({entry}) => entry.battingOrder === battingOrder &&
      !players.some(player => sameBatter(player, entry)))?.entry;
    if (unknown) players.push({ ...unknown, positions: unknown.positionNumber ? [unknown.positionNumber] : [] });
    if (players.length === 0) {
      const fallback = order[battingOrder - 1];
      if (fallback) {
        players.push({
          positionNumber: fallback.positionNumber,
          jerseyNumber: fallback.jerseyNumber,
          playerName: fallback.name,
          batterBox: fallback.batterBox,
          positions: fallback.positionNumber ? [fallback.positionNumber] : []
        });
      }
    }

    const rows = Array.from({ length: Math.max(SLOT_PLAYER_COUNT, players.length) }, (_, playerIndex) => {
      const player = players[playerIndex] ?? null;
      const positions = Array.from({ length: SLOT_POSITION_COUNT }, (_, positionIndex) => player?.positions[positionIndex] ?? null);
      return { player, positions };
    });
    return { rows, changes };
  }

  function statCells(group: ScoreLogEntry[], player?: BatterRecord | null) {
    const stats = player === undefined ? battingTotals(group, credits)
      : player && playerBattingTotals(group, player, state.lineupChanges, credits);
    return battingColumns.map(([key]) => <td key={key} className="bat-stat">{stats?.[key] ?? ""}</td>);
  }

  const [selected, setSelected] = useState<{ anchor: HTMLElement; index: number } | null>(null);
  const current = selected && state.scoreLog[selected.index];
  return (
    <>
      {selected && current && <PlayPopup anchor={selected.anchor} entry={current} records={records}
        pinchRuns={getPinchRuns(state, getScoreLogKey(current))}
        pitching={pitcherChanges.get(getScoreLogKey(current))}
        half={half}
        rbi={credits.get(getScoreLogKey(current)) ?? 0}
        lesson={Boolean(onExplanationClose)} onClose={() => { setSelected(null); onExplanationClose?.(); }}
        onEdit={!onExplanationClose && canRedo(selected.index) ? () => { setSelected(null); onRedoAtBat(selected.index); } : undefined} />}
      <div className="output-grid-scroll">
        <table className="output-grid">
          <thead>
            <tr>
              <th className="output-col-order">打順</th>
              <th className="output-col-name">名前</th>
              <th className="output-col-position" colSpan={SLOT_POSITION_COUNT}>
                守備
              </th>
              <th className="output-col-box">左右</th>
              <th className="output-col-number">#</th>
              {columns.map(({ inning, column }, index) => (
                <th key={`${inning}-${column}`} className="output-col-inning" data-width={matrixWidth} style={{ minWidth: `var(--inning-width, ${outputColumnWidth}px)` }} aria-label={`${inning}回 ${column + 1}列目`}>
                  {index >= 9 ? <span className="written-inning">{inning}</span> :
                    index + 1 !== inning && inning <= usedThrough ?
                      <><s className="printed-inning">{index + 1}</s><span className="written-inning">{inning}</span></> :
                      index + 1}
                </th>
              ))}
              {battingColumns.map(([key, label]) => <th className="bat-stat" key={key}>{label}</th>)}
              <th className="output-col-supplement">補足</th>
            </tr>
          </thead>
          <tbody>
            {battingOrderSlots.flatMap((battingOrder) => {
              const { rows: slotPlayers, changes } = getSlotPlayers(battingOrder);
              return slotPlayers.map(({ player, positions }, playerIndex) => (
                <tr key={`${battingOrder}-${playerIndex}`}>
                  {playerIndex === 0 && (
                    <td className="output-col-order" rowSpan={slotPlayers.length}>
                      {battingOrder}
                    </td>
                  )}
                  <td className="output-col-name">
                    {player?.playerName}
                    {player?.fieldedAt && <small className="fielding-time">（{player.fieldedAt.join("、")}）</small>}
                  </td>
                  {positions.map((position, positionIndex) => (
                    <td className="output-col-position-cell" key={positionIndex}>
                      {position === "H" ? prefs.ph : position === "R" ? prefs.pr : position ?? ""}
                    </td>
                  ))}
                  <td className="output-col-box">{player ? (player.batterBox === "left" ? "左" : "右") : ""}</td>
                  <td className="output-col-number">{player ? player.jerseyNumber : ""}</td>
                  {playerIndex === 0 &&
                    columns.map(({ inning, column, parts }, columnIndex) => {
                      const found = getEntry(battingOrder, inning, column);
                      const dp = parts[battingOrder - 1];
                      const linkedOuts = dp && found && multipleOutLabel(found.entry.marks.find(m => m.kind === "out")?.playGroup);
                      const changed = found && changes.has(getScoreLogKey(found.entry));
                      const pitching = found && pitcherChanges.get(getScoreLogKey(found.entry));
                      return (
                        <td key={`${inning}-${column}`} className="output-cell" data-dp={dp} rowSpan={slotPlayers.length}>
                          {found ? (
                            <button
                              type="button"
                              className={found.entry.showInningEndSlash ? "output-cell-button inning-end" : "output-cell-button"}
                              aria-label={`${battingOrder}番 ${inning}回 ${found.entry.tieBreakBase ? "タイブレーク走者" : battingTrip(found.entry, state.game.tieBreakInning) + "巡目の打席"}の解説`}
                              aria-description={[
                                pinchHitText(found.entry),
                                pitcherChangeText(pitching),
                                linkedOuts === "TP" ? "三重殺 " + prefs.tp : linkedOuts === "DP" ? "併殺 " + prefs.dp : "",
                                found.entry.hitType === "two-base" ? "二塁打" : found.entry.hitType === "three-base" ? "三塁打" : ""
                              ].filter(Boolean).join(" ") || undefined}
                              title={changed ? (found.entry.pinchHitFor ? "代打 " : "打者変更 ") + (found.entry.playerName || formatJerseyNumber(found.entry.jerseyNumber)) : undefined}
                              aria-haspopup="dialog"
                              onClick={event => setSelected({ anchor: event.currentTarget, index: found.index })}
                            >
                              <ScoreMatrixGraphic
                                batterChangeAfterPitch={changed ? found.entry.pinchHitAfterPitch ?? 0 : undefined}
                                pitching={pitching}
                                pinchRuns={getPinchRuns(state, getScoreLogKey(found.entry))}
                                doublePlay={dp}
                                leftDP={columns[columnIndex - 1]?.parts[battingOrder - 1]}
                                marks={found.entry.marks}
                                hitType={found.entry.hitType}
                                showInningEndSlash={found.entry.showInningEndSlash}
                                className="score-matrix-output"
                                paper
                              />
                            </button>
                          ) : (
                            <ScoreMatrixGraphic marks={[]} doublePlay={dp} className="score-matrix-output" paper />
                          )}
                        </td>
                      );
                    })}
                  {statCells(records.filter(e => e.battingOrder === battingOrder), player)}
                  {playerIndex === 0 && <td className="output-cell output-cell-supplement" rowSpan={slotPlayers.length}>
                    <textarea aria-label={battingOrder + "番の補足"} key={teamKey} readOnly
                      value={slotMemos(battingOrder)} />
                  </td>}
                </tr>
              ));
            })}
          </tbody>
          <tfoot><tr><th colSpan={7}>得点</th>
            {columns.map(({ inning, column }) => {
              const group = records.filter(e => e.inning === inning);
              return <td key={inning + "-" + column}>{column === 0 && group.length ? battingTotals(group).runs : ""}</td>;
            })}
            {statCells(records)}
            <td className="output-cell-supplement">
              <Pencil />
              <textarea aria-label="得点の補足" value={notes[teamKey + "-runs"] ?? ""}
                onChange={event => onNote(teamKey + "-runs", event.currentTarget.value)} />
            </td>
          </tr></tfoot>
        </table>
      </div>

    </>
  );
}

function ScoreCell({
  state,
  finalPlate,
  pendingOuts = [],
  hasFieldError = false,
  ghostEntry = null
}: {
  state: AppState;
  pendingOuts?: PendingFieldOut[];
  hasFieldError?: boolean;
  ghostEntry?: ScoreLogEntry | null;
  finalPlate?: ScoreLogEntry;
}) {
  const hitType = finalPlate?.hitType ?? state.game.hitType;
  const marks = finalPlate?.marks ?? buildCurrentScoreCellMarks(state, pendingOuts, hasFieldError);
  const showInningEndSlash = finalPlate?.showInningEndSlash ?? shouldShowScorebookInningEndSlash(state, pendingOuts);
  return (
    <article className="score-cell" aria-label="current score cell">
      <ScoreMatrixGraphic
        marks={marks}
        batterChangeAfterPitch={finalPlate?.pinchHitAfterPitch ?? (state.plate.pinchHit ? state.plate.pinchHit.afterPitch ?? 0 : undefined)}
        hitType={hitType}
        className="score-matrix-current"
        showInningEndSlash={showInningEndSlash}
        ghostMarks={ghostEntry?.marks}
        ghostHitType={ghostEntry?.hitType ?? ""}
        ghostShowInningEndSlash={ghostEntry?.showInningEndSlash ?? false}
      />
    </article>
  );
}

function RunnerScoreStrip({
  state: rawState,
  baseState,
  onPinchRun,
  pendingOuts = [],
  pendingErrors = []
}: {
  state: AppState;
  baseState: AppState;
  onPinchRun?: (base: BaseKey) => void;
  pendingOuts?: PendingFieldOut[];
  pendingErrors?: PendingFieldError[];
}) {
  const state = classifyCurrentPlay(rawState, pendingOuts, pendingErrors);
  const flyThrowOut = getFlyThrowOut(pendingOuts);
  function getRunnerForScoreStrip(runner: RunnerState | null) {
    if (isScorebookCurrentBatterRunner(state, runner)) return null;
    return runner;
  }

  function getCurrentRunnerEntryById(runner: RunnerState | null) {
    if (!runner) return { runner: null, currentBase: null };
    const currentBase = (["third", "second", "first"] as BaseKey[]).find((base) => state.game.runners[base]?.id === runner.id) ?? null;
    const retired = state.plate.displacedRunners?.find(r => r.id === runner.id);
    return {
      runner: currentBase ? state.game.runners[currentBase] : retired ?? runner,
      currentBase,
      // A runner no longer on any base (scored or out mid-play) shows their up-to-date
      // logged cell -- including the advance arrows, run mark, and RBI number.
      loggedEntry: currentBase || retired ? null : getLoggedEntryForRunner(runner)
    };
  }

  function getLoggedEntryForRunner(runner: RunnerState): ScoreLogEntry | null {
    const index = getRunnerScoreLogIndex(state, runner);
    return state.scoreLog[index] ?? null;
  }

  const runnerCells: { key: BaseKey; label: string; runner: RunnerState | null; currentBase: BaseKey | null; loggedEntry?: ScoreLogEntry | null }[] = [
    { key: "third", label: "3塁", ...getCurrentRunnerEntryById(getRunnerForScoreStrip(baseState.game.runners.third)) },
    { key: "second", label: "2塁", ...getCurrentRunnerEntryById(getRunnerForScoreStrip(baseState.game.runners.second)) },
    { key: "first", label: "1塁", ...getCurrentRunnerEntryById(getRunnerForScoreStrip(baseState.game.runners.first)) }
  ];
  // An out changes the marks, not the runner's displayed slot, until 確定.
  // Keep the source key for scoring. If a runner at home still needs that
  // slot, retain the original arrangement so neither record is hidden.
  const locations = new Map<BaseKey, typeof runnerCells[number]>();
  for (const cell of runnerCells) {
    if (!cell.runner) continue;
    const at = cell.currentBase ?? cell.key;
    if (locations.has(at)) {
      locations.clear();
      break;
    }
    locations.set(at, cell);
  }
  const inningEndingOutIndex = pendingOuts.findIndex((_, index) => Math.min(3, state.game.outs + index + 1) === 3);
  const inningEndsWithPendingOut = inningEndingOutIndex >= 0;

  function getPendingRunnerOut(runner: RunnerState, base: BaseKey) {
    const index = pendingOuts.findIndex((fieldOut) => {
      if (fieldOut.runnerId) return fieldOut.runnerId === runner.id;
      if (fieldOut.source === "batter") return isScorebookCurrentBatterRunner(state, runner);
      return fieldOut.source === base;
    });

    if (index < 0) return null;
    return {
      ...pendingOuts[index],
      flyThrow: pendingOuts[index] === flyThrowOut,
      playGroup: getCurrentAdvancePlayGroup(state),
      outNumber: Math.min(3, state.game.outs + index + 1)
    };
  }

  function getPendingRunnerMark(runner: RunnerState, base: BaseKey): ScoreCellPendingOut | null {
    const pendingOut = getPendingRunnerOut(runner, base);
    if (pendingOut) return pendingOut;
    return inningEndsWithPendingOut ? { source: base, leftOnBase: true } : null;
  }

  return (
    <section className="runner-score-strip" aria-label="runner score cells">
      {runnerCells.map((slot) => {
        const cell = !locations.size ? slot : locations.get(slot.key) ??
          { ...slot, runner: null, currentBase: null, loggedEntry: null };
        const pendingOut = cell.runner ? getPendingRunnerMark(cell.runner, cell.key) : null;
        const pinchRuns = getPinchRuns(state, cell.runner?.scoreLogKey);
        const runnerLabel = cell.runner && (formatPlayerLabel(cell.runner) ||
          (cell.runner.scoreCard.tieBreakBase ? cell.runner.battingOrder + "番" : "？"));
        const loggedMarks = cell.loggedEntry && pendingOut?.destination === "home" && pendingOut.outNumber
          ? buildHomeRunnerOutMarks(cell.loggedEntry.marks, pendingOut.resultLabel, pendingOut.outNumber, state, pendingOut.flyThrow)
          : cell.loggedEntry?.marks;
        return (
          <article className={`runner-score-card${cell.runner ? " occupied" : ""}`} key={slot.key}
            data-updated={cell.runner && (pendingOut || cell.currentBase !== cell.key) ? true : undefined}>
            <div className="runner-score-title">
              <span>{slot.label}</span>
              {runnerLabel && (onPinchRun && cell.currentBase === slot.key ?
                <button type="button" className="pinch-run-select"
                  aria-label={`${baseNames[slot.key]} ${runnerLabel}の代走を選択`}
                  onClick={() => onPinchRun(slot.key)}><b>{runnerLabel}</b></button> : <b>{runnerLabel}</b>)}
            </div>
            {cell.loggedEntry ? (
              <ScoreMatrixGraphic
                marks={loggedMarks ?? cell.loggedEntry.marks}
                batterChangeAfterPitch={cell.loggedEntry.pinchHitFor ? cell.loggedEntry.pinchHitAfterPitch ?? 0 : undefined}
                pinchRuns={pinchRuns}
                hitType={cell.loggedEntry.hitType}
                showInningEndSlash={cell.loggedEntry.showInningEndSlash}
                className="runner-score-matrix"
              />
            ) : (
              <ScoreMatrixGraphic
                pinchRuns={pinchRuns}
                marks={buildRunnerScoreCellMarks(
                  cell.runner,
                  pendingOut,
                  cell.currentBase,
                  state
                )}
                hitType={cell.runner?.scoreCard.hitType ?? ""}
                className="runner-score-matrix"
              />
            )}
          </article>
        );
      })}
    </section>
  );
}

function PitchCauseButtons({onSelect}: {onSelect: (cause: "PB" | "WP") => void}) {
  const {passed} = useMarks();
  return <>
    <button type="button" data-pitch-cause="PB" onClick={() => onSelect("PB")}>{passed} 捕逸</button>
    <button type="button" data-pitch-cause="WP" onClick={() => onSelect("WP")}>WP 暴投</button>
  </>;
}

type FieldChoice = {
  nodeId: string;
  positions: string[];
};

// Keep the follow-up at the original call. No error is committed until
// a side is selected, and a tap outside simply returns to the verdict.
function CallChoice({choice, close, onError, onPitch}: {
  choice: FieldChoice; close: () => void;
  onError: (side: "throw-error" | "error") => void;
  onPitch: (cause: "PB" | "WP") => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { positions } = choice;
  const sender = positions[positions.length - 2];
  const receiver = positions[positions.length - 1];
  const title = sender ? "どっちのエラー？" : "捕逸？　暴投？";
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  // The bubble is repositioned when the score sheet rotates or resizes.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    function position() {
      const rect = dialog.parentElement!.getBoundingClientRect();
      const fit = (center: number, size: number, limit: number) =>
        Math.max(6, Math.min(limit - size - 6, center - size / 2)) + "px";
      dialog.style.left = fit(rect.x + rect.width / 2, dialog.offsetWidth, window.innerWidth);
      dialog.style.top = fit(rect.y + rect.height / 2, dialog.offsetHeight, window.innerHeight);
    }
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  });
  return <dialog ref={ref} className="call-choice" aria-label={title}
    onCancel={close} onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <button className="choice-back" type="button" onClick={close} aria-label="判定に戻る">{title}</button>
    <div className="play-decision-actions">
      {sender ? <>
        <button type="button" data-error-side="throw" onClick={() => onError("throw-error")}>{sender} 送球</button>
        <button type="button" data-error-side="catch" onClick={() => onError("error")}>{receiver} 捕球</button>
      </> : <PitchCauseButtons onSelect={onPitch}/>}
    </div>
  </dialog>;
}

function FieldStage({
  readOnly,
  practicing,
  thirdOut,
  practiceFoulCatch,
  practiceDestination,
  state,
  pitchCount,
  displayOwnScore,
  displayOpponentScore,
  fieldSelection,
  resetToken,
  needsPlateConfirm,
  canRunOnThirdStrike,
  droppedStrikeAtFirst,
  pitchAdvanceRequest,
  pendingPitchContext,
  onLiveScorePreview,
  onAdvance,
  onRunnerMove,
  onFieldOutDecision,
  onInitialFieldErrorDecision,
  onThrowErrorDecision,
  onRestorePlay,
  onDroppedCause,
  onFlyThrow,
  onFieldDecisionCleared,
  onLeadSafeFielder,
  onBatterBoxChange,
  onFieldFoulStart,
  onPitchAdvanceAnimationComplete,
  onFieldPlayStarted,
  onHomeRun,
  onPlateActionLockChange,
  setFieldSelection
}: {
  state: AppState;
  readOnly: boolean;
  practicing: boolean;
  thirdOut: boolean;
  practiceDestination?: RunnerDestination | BatterBox | null;
  practiceFoulCatch: boolean;
  pitchCount: number;
  displayOwnScore: number;
  displayOpponentScore: number;
  fieldSelection: string | null;
  resetToken: number;
  needsPlateConfirm: boolean;
  canRunOnThirdStrike: boolean;
  droppedStrikeAtFirst: DroppedStrikeCall;
  pitchAdvanceRequest: PitchAdvanceRequest | null;
  pendingPitchContext: PendingPitchContext;
  onLiveScorePreview: () => void;
  onAdvance: (source: RunnerSource, reason: AdvanceReason, hitLocation?: string) => void;
  onRunnerMove: (
    source: RunnerSource,
    destination: RunnerDestination,
    reason: AdvanceReason,
    hitLocation?: string,
    resultLabel?: string
  ) => void;
  onFieldOutDecision: (decision: PendingFieldOut) => void;
  onInitialFieldErrorDecision: (fieldingPosition: string, hitLocation?: string) => void;
  onThrowErrorDecision: (resultLabel: string, destination: RunnerDestination, runnerId?: string) => void;
  onRestorePlay: (snapshot: AppState) => void;
  onDroppedCause: (cause: DroppedStrikeCause) => void;
  onFlyThrow: (nodeId: string) => void;
  onFieldDecisionCleared: (nodeId: string, decision?: "safe" | "error", homeRunnerId?: string) => void;
  onLeadSafeFielder: (fielder?: string) => void;
  onBatterBoxChange: (box: BatterBox) => void;
  onFieldFoulStart: () => boolean;
  onPitchAdvanceAnimationComplete: (type: PitchAdvanceType) => void;
  onFieldPlayStarted: (contact?: boolean, bunt?: boolean) => void;
  onHomeRun: (hitLocation?: string) => void;
  onPlateActionLockChange: (locked: boolean) => void;
  setFieldSelection: Dispatch<SetStateAction<string | null>>;
}) {
  type FieldDecision = "fly-out" | "out" | "safe" | "error" | "home-run";
  type FieldPoint = { x: number; y: number };
  type FieldTarget = {
    key: string;
    className: string;
    label: string;
    kind: "base" | "position" | "foul";
    point?: FieldPoint;
    runnerSource?: RunnerSource | null;
    runnerId?: string;
    destination?: RunnerDestination | null;
    suppressDecisionBubble?: boolean;
    marker?: HitZone;
    pickupPoint?: FieldPoint;
  };
  type FieldPlayNode = FieldTarget & {
    id: string;
    point: FieldPoint;
    displayPoint?: FieldPoint;
    showPositionTrail?: boolean;
    subject: string;
    runnerSource: RunnerSource | null;
    runnerId?: string;
    decision?: FieldDecision;
    decisionEnabled?: boolean;
    pickoff?: boolean;
    selfCover?: boolean;
    // Fielders at the time of this call, including the pitcher or catcher.
    touches?: string[];
    advanceReason?: AdvanceReason;
    // Freeze the error at the time of the call, before any relay to the next bag.
    throwErrorLabel?: string;
    bubbleOpen?: boolean;
  };
  type FieldPlaySegment = {
    id: string;
    fromNodeId: string | null;
    toNodeId: string;
    from: FieldPoint;
    to: FieldPoint;
    kind: "hit" | "throw" | "run";
  };
  type AdvanceChoice = {
    reason: AdvanceReason;
    label: string;
  };
  type AdvanceTarget = {
    source: RunnerSource;
    destination: RunnerDestination;
    title: string;
    choices: AdvanceChoice[];
  };
  type ManualAdvancePlay = {
    source: RunnerSource;
    destination: RunnerDestination;
    reason?: AdvanceReason;
  };
  type RunnerDrag = {
    source: RunnerSource;
    startY: number;
    x: number;
    y: number;
  };
  type RunnerAnimation = {
    contactDelay?: number;
    id: string;
    source: RunnerSource;
    from: FieldPoint;
    to: FieldPoint;
    fromBox?: boolean;
  };
  type ScoredRunnerVisual = {
    id: string;
    source: RunnerSource;
    teamKey: TeamKey;
    imageSrc: string;
    batter: boolean;
    arrived: boolean;
    committed: boolean;
  };
  type FieldArtBox = {
    left: number;
    top: number;
    width: number;
    height: number;
    iconScale: number;
    splitPitchCount: boolean;
    landscape: boolean;
  };

  const stageRef = useRef<HTMLElement | null>(null);
  const fieldArtRef = useRef<HTMLImageElement | null>(null);
  const fieldLayerRef = useRef<HTMLDivElement | null>(null);
  const targetRefs = useRef<Record<string, HTMLElement | null>>({});
  const runnerAnimationTimerRef = useRef<number | null>(null);
  const preForcedAdvanceRef = useRef<AppState | null>(null);
  const beforeThrowErrors = useRef(new Map<string, AppState>());
  const positionMoveAnimationFrameRefs = useRef<Record<string, number>>({});
  const advanceTargetTimerRef = useRef<number | null>(null);
  const homeRunAnimationTimerRefs = useRef<number[]>([]);
  const handledPitchAdvanceRequestRef = useRef<number | null>(null);
  const boardRef = useRef<HTMLElement | null>(null);
  const ownBatting = isOwnBattingNow(state);
  const currentBatterBox = getCurrentBatter(state)?.batterBox ?? "right";
  const battingTeamKey = getBattingTeamKey(state);
  const homeRunPlayLocked = state.plate.result === "本" || state.game.hitType === "home-run";
  const currentBatterIsOnBase = Object.values(state.game.runners).some(
    (runner) => isScorebookCurrentBatterRunner(state, runner)
  );
  const [fieldPlay, setFieldPlay] = useState<{
    activeNodeId: string | null;
    ballNodeId: string | null;
    nodes: FieldPlayNode[];
    segments: FieldPlaySegment[];
    zone?: HitZone;
  }>({
    activeNodeId: null,
    ballNodeId: null,
    nodes: [],
    segments: []
  });
  const [callChoice, setCallChoice] = useState<FieldChoice | null>(null);
  const [advanceTarget, setAdvanceTarget] = useState<AdvanceTarget | null>(null);
  const [manualAdvancePlay, setManualAdvancePlay] = useState<ManualAdvancePlay | null>(null);
  const [runnerDrag, setRunnerDrag] = useState<RunnerDrag | null>(null);
  const [contactFlight, setContactFlight] = useState(false);
  const finishContactFlight = useCallback(() => setContactFlight(false), []);
  // Segments are appended in play order. Keep the visual cursor separate from
  // the ball holder so quick relay taps and judgements take effect immediately.
  const [nextThrowIndex, setNextThrowIndex] = useState(0);
  const finishThrowFlight = useCallback((index: number) => setNextThrowIndex(index + 1), []);
  const [runnerAnimations, setRunnerAnimations] = useState<RunnerAnimation[]>([]);
  const [homeRunAnimating, setHomeRunAnimating] = useState(false);
  const [positionMovePoints, setPositionMovePoints] = useState<Record<string, FieldPoint>>({});
  const [scoredRunners, setScoredRunners] = useState<ScoredRunnerVisual[]>([]);
  const currentBatterScored = scoredRunners.some((runner) => runner.source === "batter");
  const showBatterRunner = !currentBatterIsOnBase && !currentBatterScored && (!state.plate.result || canRunOnThirdStrike);
  const forcedBases = forcedRunnerBases(state.game.runners);
  // Preview the same force chain that the selected first-base award will apply.
  // Closing the menu discards the preview without moving or scoring anyone.
  const previewBases = manualAdvancePlay?.source === "batter" && !manualAdvancePlay.reason && showBatterRunner
    ? forcedBases : [];
  const [fieldArtBox, setFieldArtBox] = useState<FieldArtBox | null>(null);
  const previousArtBox = useRef<FieldArtBox | null>(null);
  const isPendingAdvanceDisplayNode = (node: FieldPlayNode) => {
    if (node.kind !== "base" || !node.runnerSource || node.decision || node.decisionEnabled) return false;

    const destination = getBaseDestinationFromKey(node.key);
    const matchesAdvanceTarget =
      advanceTarget?.source === node.runnerSource && advanceTarget.destination === destination;
    const matchesManualAdvance =
      manualAdvancePlay?.source === node.runnerSource &&
      manualAdvancePlay.destination === destination &&
      !manualAdvancePlay.reason;

    return matchesAdvanceTarget || matchesManualAdvance;
  };
  // An unmarked arrival is safe. Keep the actual runner draggable for the next play.
  function keepRunnerButton(node: FieldPlayNode) {
    return node.decisionEnabled && node.decision !== "out" && isRunnerAlreadyOnNodeBase(node);
  }
  const basePlayRunnerNodes = fieldPlay.nodes.filter(
    (node) =>
      node.kind === "base" &&
      node.runnerSource &&
      !isRunnerBeyondNodeBase(node) &&
      (Boolean(node.decision) || Boolean(node.decisionEnabled) || (!node.decision && (node.bubbleOpen || isPendingAdvanceDisplayNode(node)))) &&
      !keepRunnerButton(node)
  );
  const homePlayRunnerNodes = basePlayRunnerNodes.filter((node) => getBaseDestinationFromKey(node.key) === "home");
  const basePlayHiddenRunnerNodes = fieldPlay.nodes.filter(
    (node) =>
      node.kind === "base" &&
      node.runnerSource &&
      !isRunnerBeyondNodeBase(node) &&
      (getBaseDestinationFromKey(node.key) === "home" ||
        node.decision === "out" ||
        (node.decisionEnabled && !keepRunnerButton(node)) ||
        isPendingAdvanceDisplayNode(node))
  );
  const basePlayRunnerIds = new Set(basePlayHiddenRunnerNodes.filter((node) => node.runnerId).map((node) => node.runnerId as string));
  const basePlayRunnerSources = new Set(basePlayHiddenRunnerNodes.filter((node) => !node.runnerId).map((node) => node.runnerSource));
  const decisionTargetRunnerNodes = fieldPlay.nodes.filter(
    (node) => node.kind === "base" && node.runnerSource && node.decisionEnabled && (node.bubbleOpen || node.decision)
  );
  const decisionTargetRunnerIds = new Set(
    decisionTargetRunnerNodes.filter((node) => node.runnerId).map((node) => node.runnerId as string)
  );
  const decisionTargetRunnerSources = new Set(
    decisionTargetRunnerNodes.filter((node) => !node.runnerId).map((node) => node.runnerSource)
  );
  const outRunnerIds = new Set(
    fieldPlay.nodes
      .filter((node) => (node.decision === "out" || node.decision === "fly-out") && node.runnerId)
      .map((node) => node.runnerId as string)
  );
  const outRunnerSources = new Set(
    fieldPlay.nodes
      .filter((node) => (node.decision === "out" || node.decision === "fly-out") && !node.runnerId && node.runnerSource)
      .map((node) => node.runnerSource)
  );
  const droppedStrikeOut = droppedStrikeAtFirst === "out";
  const droppedStrikePending = droppedStrikeAtFirst === "pending";
  if (droppedStrikeOut) outRunnerSources.add("batter");
  const droppedCause = droppedStrikeOut ? undefined : Object.values(state.game.runners).find(runner =>
    runner && isScorebookCurrentBatterRunner(state, runner))?.scoreCard.droppedStrikeCause;
  const droppedStrikeError = Boolean(droppedCause?.includes("E"));
  const droppedStrikeSafe = droppedCause === "PB" || droppedCause === "WP";
  const animatingRunnerSources = new Set(runnerAnimations.map((animation) => animation.source));
  const batterWaitMs = runnerAnimations.find(a => a.fromBox)?.contactDelay ?? 0;
  const previewHome = previewBases.includes("third") && !animatingRunnerSources.has("third");
  const ownSlot = {
    key: "own",
    name: state.ownTeam.name === initialState.ownTeam.name
      ? getBroadcastTeamName(state.ownTeam.name)
      : (state.ownTeam.shortName && state.ownTeam.name.includes(state.ownTeam.shortName)
          ? state.ownTeam.shortName : state.ownTeam.name.trim() || "自チーム"),
    score: displayOwnScore
  };
  const opponentSlot = {
    key: "opponent",
    name: state.opponentTeam.shortName || getBroadcastTeamName(getOpponentName(state)),
    score: displayOpponentScore
  };
  const slots = state.ownTeam.battingSide === "top" ? [ownSlot, opponentSlot] : [opponentSlot, ownSlot];
  const liveCountPending = pendingPitchContext === "live-count" || Boolean(needsPlateConfirm && (droppedCause || droppedStrikeOut));
  const balkPending = fieldPlay.nodes.some(node => node.advanceReason === "balk");
  const firstBaseAwardPending = needsPlateConfirm &&
    (isBattingInterference(state.plate.result) || state.plate.result === "IB");
  const deadBallPending = pendingPitchContext === "dead-ball" || Boolean(pitchAdvanceRequest) || firstBaseAwardPending;
  const pendingScoredRunners = scoredRunners.filter((runner) => !runner.committed);
  const committedScoredRunners = scoredRunners.filter((runner) => runner.committed);
  const visiblePendingScoredRunners = pendingScoredRunners.filter(
    (runner) => !runnerAnimations.some((animation) => animation.source === runner.source)
  );

  function hasHitPlay() {
    return fieldPlay.segments.some((segment) => segment.kind === "hit");
  }

  function getInitialHitLocation(play = fieldPlay) {
    if (play.zone) return play.zone.location;
    const node = play.nodes.find(
      (node) => node.kind === "position" && play.segments.some((segment) => segment.kind === "hit" && segment.toNodeId === node.id)
    );
    if (!node) return undefined;
    return isOutfieldOverNode(node) ? `${node.label}+` : node.label;
  }

  function clearHomeRunAnimationTimers() {
    homeRunAnimationTimerRefs.current.forEach((timerId) => window.clearTimeout(timerId));
    homeRunAnimationTimerRefs.current = [];
  }

  useEffect(() => {
    setFieldPlay({
      activeNodeId: null,
      ballNodeId: null,
      nodes: [],
      segments: []
    });
    setAdvanceTarget(null);
    setManualAdvancePlay(null);
    setContactFlight(false);
    setNextThrowIndex(0);
    setRunnerAnimations([]);
    setHomeRunAnimating(false);
    setPositionMovePoints({});
    setScoredRunners([]);
    onPlateActionLockChange(false);
    if (runnerAnimationTimerRef.current) {
      window.clearTimeout(runnerAnimationTimerRef.current);
      runnerAnimationTimerRef.current = null;
    }
    clearHomeRunAnimationTimers();
    if (advanceTargetTimerRef.current) {
      window.clearTimeout(advanceTargetTimerRef.current);
      advanceTargetTimerRef.current = null;
    }
    Object.values(positionMoveAnimationFrameRefs.current).forEach((frameId) => window.cancelAnimationFrame(frameId));
    positionMoveAnimationFrameRefs.current = {};
    preForcedAdvanceRef.current = null;
    beforeThrowErrors.current.clear();
    setCallChoice(null);
  }, [resetToken]);

  useEffect(() => {
    return () => {
      if (runnerAnimationTimerRef.current) window.clearTimeout(runnerAnimationTimerRef.current);
      clearHomeRunAnimationTimers();
      if (advanceTargetTimerRef.current) window.clearTimeout(advanceTargetTimerRef.current);
      Object.values(positionMoveAnimationFrameRefs.current).forEach((frameId) => window.cancelAnimationFrame(frameId));
      onPlateActionLockChange(false);
    };
  }, [onPlateActionLockChange]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const fieldArt = fieldArtRef.current;
    const board = boardRef.current;
    if (!stage || !fieldArt || !board) return;

    // Compare the actual turf heights, not the viewport widths. The phone's
    // landscape layout puts the score and controls beside the field.
    const sideBySide = window.matchMedia("(orientation: landscape) and (min-width: 500px) and (max-height: 540px)");
    let portrait: { width: number; height: number; field: number } | undefined;
    // A game can open directly in landscape. On tablets the controls stay
    // stacked. On phones allow for the portrait controls and safe areas.
    function estimatePortraitHeight(w: number, h: number, height: number, inset: number) {
      if (!sideBySide.matches) return Math.min(566, height + w - h);
      const controls = w <= 650 ? 287 : w <= 705 ? 300 : 310;
      const safeArea = inset > 0 ? inset + 34 : 0;
      const extra = window.matchMedia("(display-mode: standalone)").matches && w > 600 ? 8 : 0;
      return Math.min(566, h * 1.35, Math.max(280, w - controls - safeArea - extra));
    }
    function fieldIconScale(height: number, inset: number) {
      const { innerWidth: w, innerHeight: h } = window;
      if (w <= h) {
        portrait = { width: w, height: h, field: height };
        return 1;
      }
      const reference = portrait && portrait.width === h && portrait.height === w
        ? portrait.field
        : estimatePortraitHeight(w, h, height, inset);
      return Math.min(1, Math.max(0.6, height / reference));
    }

    const syncFieldArtBox = () => {
      const stageRect = stage.getBoundingClientRect();
      const fieldArtRect = fieldArt.getBoundingClientRect();
      if (!fieldArtRect.width || !fieldArtRect.height) return;

      const foulY = fieldArtRect.top + fieldArtRect.height * FIELD_IMAGE_POINTS["foul-zone-left"].y / FIELD_IMAGE_HEIGHT;
      const badgeHeight = board.querySelector(".live-pitches")!.getBoundingClientRect().height;
      const next = {
        left: fieldArtRect.left - stageRect.left,
        top: fieldArtRect.top - stageRect.top,
        width: fieldArtRect.width,
        height: fieldArtRect.height,
        iconScale: fieldIconScale(fieldArtRect.height, stageRect.left),
        landscape: window.innerWidth > window.innerHeight,
        // Leave room for the 38px target, the ball beside the cap and the badge gap.
        splitPitchCount: board.getBoundingClientRect().top - foulY < badgeHeight + 28
      };
      setFieldArtBox(current => current && current.left === next.left && current.top === next.top &&
        current.width === next.width && current.height === next.height && current.iconScale === next.iconScale &&
        current.landscape === next.landscape && current.splitPitchCount === next.splitPitchCount ? current : next);
    };

    // Safari may update the visual viewport after the orientation event.
    let settle = 0;
    const rotated = () => {
      clearTimeout(settle);
      settle = window.setTimeout(syncFieldArtBox, 400);
    };
    syncFieldArtBox();
    const resizeObserver = new ResizeObserver(syncFieldArtBox);
    resizeObserver.observe(stage);
    resizeObserver.observe(fieldArt);
    resizeObserver.observe(board);
    window.addEventListener("orientationchange", rotated);
    window.visualViewport?.addEventListener("resize", syncFieldArtBox);
    fieldArt.addEventListener("load", syncFieldArtBox);
    window.addEventListener("resize", syncFieldArtBox);

    return () => {
      clearTimeout(settle);
      window.removeEventListener("orientationchange", rotated);
      window.visualViewport?.removeEventListener("resize", syncFieldArtBox);
      resizeObserver.disconnect();
      fieldArt.removeEventListener("load", syncFieldArtBox);
      window.removeEventListener("resize", syncFieldArtBox);
    };
  }, []);

  // Recheck the visible button at both ends of a touch. Leave runner drags,
  // keyboard/mouse input and the lesson's own tap handling alone.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage || practicing || readOnly) return;
    const taps = bindSingleTap(stage, touch => {
      const button = document.elementFromPoint(touch.clientX, touch.clientY)?.closest<HTMLButtonElement>("button:enabled");
      if (!button || !stage.contains(button)) return;
      if (button.matches(".position, [data-cover-cap], .base-marker, .foul-zone-marker, .hit-zone, .play-decision-bubble button, .advance-bubble button")) {
        return button;
      }
    });
    window.addEventListener("orientationchange", taps.resetTap);
    return () => {
      window.removeEventListener("orientationchange", taps.resetTap);
      taps.unbind();
    };
  }, [practicing, readOnly]);

  // Nodes and throw segments are in artwork pixels, while the buttons use
  // percentages. Re-anchor the in-progress play after React sizes the layer.
  useLayoutEffect(() => {
    const before = previousArtBox.current;
    previousArtBox.current = fieldArtBox;
    if (!before || !fieldArtBox || (before.width === fieldArtBox.width && before.height === fieldArtBox.height)) return;
    // The runner labels can resize the field by a pixel between pitches.
    if (before.landscape !== fieldArtBox.landscape) {
      setContactFlight(false);
      setNextThrowIndex(fieldPlay.segments.length);
    }
    const scaleX = fieldArtBox.width / before.width;
    const scaleY = fieldArtBox.height / before.height;
    const anchors = new Map<FieldPoint, FieldPoint>();
    for (const node of fieldPlay.nodes) {
      if (!node.marker && targetRefs.current[node.key]) anchors.set(node.point, getTargetPoint(node.key));
    }
    // The hit line, loose ball and pickup share this endpoint, even after a throw.
    const hit = fieldPlay.segments[0];
    if (hit?.kind === "hit" && fieldPlay.zone?.inFrontOf) {
      anchors.set(hit.to, landingPoint(fieldPlay.zone));
    }
    const project = (point: FieldPoint) => {
      const anchor = anchors.get(point);
      if (anchor) return anchor;
      const next = { x: point.x * scaleX, y: point.y * scaleY };
      anchors.set(point, next);
      return next;
    };
    if (fieldPlay.nodes.length) setFieldPlay(current => ({
      ...current,
      nodes: current.nodes.map(n => ({
        ...n, point: project(n.point),
        displayPoint: n.displayPoint && project(n.displayPoint),
        pickupPoint: n.pickupPoint && project(n.pickupPoint)
      })),
      segments: current.segments.map(s => ({ ...s, from: project(s.from), to: project(s.to) }))
    }));
    if (runnerAnimations.length) setRunnerAnimations(current => current.map(a => ({
      ...a, from: project(a.from), to: project(a.to)
    })));
  }, [fieldArtBox]);

  const draggingRunner = !!runnerDrag;
  useEffect(() => {
    if (!draggingRunner) return;

    const scrollPosition = { x: window.scrollX, y: window.scrollY };

    const html = document.documentElement;
    const body = document.body;
    const previousHtmlOverflow = html.style.overflow;
    const previousHtmlOverscrollBehavior = html.style.overscrollBehavior;
    const previousBodyOverflow = body.style.overflow;
    const previousBodyTouchAction = body.style.touchAction;

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    body.style.touchAction = "none";

    const preventDefault = (event: Event) => event.preventDefault();
    const preventZoomWheel = (event: WheelEvent) => {
      if (event.ctrlKey) event.preventDefault();
    };

    window.addEventListener("touchmove", preventDefault, { passive: false });
    window.addEventListener("wheel", preventZoomWheel, { passive: false });
    document.addEventListener("gesturestart", preventDefault as EventListener, { passive: false });
    document.addEventListener("gesturechange", preventDefault as EventListener, { passive: false });

    return () => {
      window.removeEventListener("touchmove", preventDefault);
      window.removeEventListener("wheel", preventZoomWheel);
      document.removeEventListener("gesturestart", preventDefault as EventListener);
      document.removeEventListener("gesturechange", preventDefault as EventListener);

      html.style.overflow = previousHtmlOverflow;
      html.style.overscrollBehavior = previousHtmlOverscrollBehavior;
      body.style.overflow = previousBodyOverflow;
      body.style.touchAction = previousBodyTouchAction;

      window.scrollTo(scrollPosition.x, scrollPosition.y);
    };
  }, [draggingRunner]);

  useEffect(() => {
    if (!runnerDrag) return;
    const fieldHitModeActive = Boolean(state.game.hitType) || fieldPlay.segments.some((segment) => segment.kind === "hit");

    const handlePointerMove = (event: globalThis.PointerEvent) => {
      setRunnerDrag((current) => (current ? { ...current, x: event.clientX, y: event.clientY } : current));
    };

    const handlePointerUp = (event: globalThis.PointerEvent) => {
      const stageRect = fieldLayerRef.current?.getBoundingClientRect();
      const currentDrag = runnerDrag;
      setRunnerDrag(null);
      if (!stageRect || !currentDrag) return;

      const stagePoint = {
        x: event.clientX - stageRect.left,
        y: event.clientY - stageRect.top
      };
      const drop = getNearestDrop(stagePoint);
      if (!drop) return;
      if (practiceDestination && (drop.kind === "box" ? drop.box : drop.destination) !== practiceDestination) return;

      if (currentDrag.source === "batter" && canRunOnThirdStrike) {
        if (drop.kind === "base" && drop.destination === "first") {
          preForcedAdvanceRef.current = state;
          if (state.game.runners.first && state.game.runners.second && state.game.runners.third) {
            addScoredRunner("third", false, true);
          }
          onRunnerMove("batter", "first", "dropped-third-strike");
        }
        return;
      }
      if (drop.kind === "box" && currentDrag.source === "batter") {
        onBatterBoxChange(drop.box);
        return;
      }

      if (drop.kind !== "base") return;
      if (currentDrag.source !== "batter" && currentDrag.source === drop.destination) return;
      if (!canRunnerAdvanceToDestination(currentDrag.source, drop.destination, getRunnerIdForSource(currentDrag.source))) return;
      if (currentDrag.source === "batter" && currentBatterIsOnBase && droppedCause) {
        // Already on first. Keep the third strike and its cause on an extra base.
        const reason = droppedCause === "PB" ? "passed-ball" : droppedCause === "WP" ? "wild-pitch" : "error";
        applyAdvance("batter", drop.destination, reason);
        return;
      }
      if (fieldHitModeActive) {
        clearHomeRunCandidateBubble();
        if (drop.destination === "home") {
          const advanceChain = getAdvanceChain(currentDrag.source, drop.destination);
          previewForcedAdvanceFlow(currentDrag.source, drop.destination);
          advanceChain
            .filter((step) => step.source !== currentDrag.source)
            .forEach((step) => {
              onRunnerMove(step.source, step.destination, "hit", getInitialHitLocation());
              if (step.destination === "home") {
                const runnerId = getPendingScoredRunnerId(step.source) ?? getRunnerIdForSource(step.source);
                markScoredRunnerArrived(step.source, runnerId);
                commitScoredRunner(step.source, runnerId);
              }
            });

          ensureManualAdvanceBaseNode(currentDrag.source, "home", "hit");
          addScoredRunner(currentDrag.source, false, true, currentDrag.source === "batter");
          onRunnerMove(currentDrag.source, "home", "hit", getInitialHitLocation());
          setAdvanceTarget(null);
          return;
        }

        previewForcedAdvanceFlow(currentDrag.source, drop.destination);
        onRunnerMove(currentDrag.source, drop.destination, "hit", getInitialHitLocation());
        setAdvanceTarget(null);
        return;
      }

      openAdvanceTarget(currentDrag.source, drop.destination);
    };

    const cancelDrag = () => setRunnerDrag(null);
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp, { once: true });
    window.addEventListener("pointercancel", cancelDrag);
    window.addEventListener("orientationchange", cancelDrag);
    window.addEventListener("resize", cancelDrag);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", cancelDrag);
      window.removeEventListener("orientationchange", cancelDrag);
      window.removeEventListener("resize", cancelDrag);
    };
  }, [fieldPlay.segments, runnerDrag, state.game.hitType, practiceDestination, canRunOnThirdStrike]);

  useEffect(() => {
    if (!pitchAdvanceRequest) return;
    if (handledPitchAdvanceRequestRef.current === pitchAdvanceRequest.id) return;

    handledPitchAdvanceRequestRef.current = pitchAdvanceRequest.id;
    startForcedAdvanceAnimation(() => onPitchAdvanceAnimationComplete(pitchAdvanceRequest.type));
  }, [pitchAdvanceRequest]);

  const bases = [
    { key: "base-first", className: "base-first", label: "一塁" },
    { key: "base-second", className: "base-second", label: "二塁" },
    { key: "base-third", className: "base-third", label: "三塁" },
    { key: "base-home", className: "base-home", label: "本塁" }
  ];
  const positions = [
    ["pos-left", 7],
    ["pos-center", 8],
    ["pos-right", 9],
    ["pos-short", 6],
    ["pos-second", 4],
    ["pos-third", 5],
    ["pos-first", 3],
    ["pos-pitcher", 1],
    ["pos-catcher", 2]
  ] as const;
  const foulZones = [
    ["left", "foul-zone-left", "\u5de6\u30d5\u30a1\u30fc\u30eb\u30be\u30fc\u30f3"],
    ["right", "foul-zone-right", "\u53f3\u30d5\u30a1\u30fc\u30eb\u30be\u30fc\u30f3"],
    ["back", "foul-zone-back", "\u5f8c\u65b9\u30d5\u30a1\u30fc\u30eb\u30be\u30fc\u30f3"]
  ] as const;

  function makeBaseTarget(base: { key: string; className: string; label: string }): FieldTarget {
    return { ...base, kind: "base" };
  }

  function getBaseTargetForDestination(destination: RunnerDestination) {
    const base = bases.find((current) => getBaseDestinationFromKey(current.key) === destination);
    return base ? makeBaseTarget(base) : null;
  }

  // A runner can advance without a play at the bag. Keep the runner's
  // identity for a later throw, without opening a verdict or moving the ball.
  function ensureManualAdvanceBaseNode(source: RunnerSource, destination: RunnerDestination, advanceReason?: AdvanceReason) {
    const base = getBaseTargetForDestination(destination);
    if (!base) return;
    const runnerId = (destination === "home" ? getPendingScoredRunnerId(source) : undefined) ?? getRunnerIdForSource(source);
    const advance: FieldPlayNode = {
      ...base, id: `${base.key}-advance-${runnerId ?? source}`, point: getFieldPlayTargetPoint(base),
      subject: getRunnerSubject(source, runnerId), runnerSource: source, runnerId, advanceReason
    };
    setFieldSelection(advanceReason === "hit" || advanceReason === "steal" ? `advance-${destination}` : base.key);
    onFieldPlayStarted();
    setFieldPlay(current => ({
      ...current,
      nodes: [...current.nodes.filter(n => n.id !== advance.id), advance]
    }));
  }

  function makePositionTarget(className: string, number: number): FieldTarget {
    return {
      key: `position-${number}`,
      className,
      label: String(number),
      kind: "position"
    };
  }

  const pendingInfield = infieldPickupZone(fieldSelection);
  const zoneStart = fieldPlay.nodes[0];
  const pendingCover = fieldSelection?.startsWith("cover-") ? fieldSelection.slice(6) as RunnerDestination : null;
  // The advance, not a transient tap, determines the bag for a steal. A
  // cancelled drag must leave it available, without blocking another steal.
  const last = fieldPlay.nodes[fieldPlay.nodes.length - 1];
  const stealCover = !runnerDrag && !advanceTarget && last?.kind === "base" &&
    last.advanceReason === "steal" && !last.decisionEnabled
    ? manualAdvancePlay?.reason === "steal" ? manualAdvancePlay.destination : getBaseDestinationFromKey(last.key)
    : null;
  const coverTarget = pendingCover ?? stealCover;
  const lastBaseError = [...fieldPlay.nodes].reverse().find(node => node.kind === "base" && node.decision === "error");
  const pickoffError = fieldPlay.nodes.some(n => n.pickoff) ? lastBaseError : undefined;
  const awaitingPickup = Boolean(zoneStart?.marker);
  const canSelectZone = !needsPlateConfirm && !fieldPlay.nodes.length && !state.plate.result &&
    !pitchAdvanceRequest && !runnerDrag && !advanceTarget && !manualAdvancePlay;

  function landingPoint(zone: HitZone): FieldPoint {
    if (!zone.inFrontOf) {
      return {x: zone.x * (fieldArtBox?.width ?? 0) / FIELD_IMAGE_WIDTH,
        y: zone.y * (fieldArtBox?.height ?? 0) / FIELD_IMAGE_HEIGHT};
    }
    const cap = getTargetPoint(`position-${zone.inFrontOf}`);
    const clearance = 34 * (fieldArtBox?.iconScale ?? 1);
    if (zone.inFrontOf === 8) return {x: cap.x, y: cap.y + clearance};

    // The corner outfielders sit lower on short fields. Keep the ball on
    // the grass and limit the inward offset so the line clears the infielders.
    const second = getTargetPoint("base-second");
    const dy = Math.min(clearance * 0.85, Math.max(0, second.y - cap.y) / 3);
    const dx = Math.min(Math.sqrt(clearance ** 2 - dy ** 2), Math.abs(second.x - cap.x) * 0.29);
    return {x: cap.x + (zone.inFrontOf === 7 ? dx : -dx), y: cap.y + dy};
  }

  function selectZone(zone: HitZone) {
    if (!canSelectZone) return;
    if (infieldPickupZone(zone.key)) {
      setContactFlight(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      setFieldSelection(zone.key);
      onFieldPlayStarted();
      return;
    }
    // No fielder is implied by a gap or landing point. The first cap will
    // replace this marker without adding a throw or changing the hit location.
    handleFieldTarget({key:zone.key, className:zone.kind, label:zone.location.replace("+",""),
      kind:"position", marker:zone, point:landingPoint(zone), suppressDecisionBubble:true});
  }

  function pickUpBall(node: FieldPlayNode, cap: FieldTarget) {
    const from = getFieldPlayTargetPoint(cap);
    // A circle records where the ball went. Only a gap arrow implies a ground ball.
    const canJudge = node.marker?.kind === "landing";
    setContactFlight(false);
    setFieldSelection(cap.key);
    setFieldPlay(current => ({
      ...current, activeNodeId:canJudge ? node.id : null, ballNodeId:node.id,
      nodes:current.nodes.map(n => n.id !== node.id ? n : {
        ...n, ...cap, marker:undefined, point:from, displayPoint:node.point, pickupPoint:node.point,
        showPositionTrail:true, suppressDecisionBubble:!canJudge, decisionEnabled:canJudge, bubbleOpen:false
      })
    }));
    startPositionCoverAnimation(node.id, from, node.point);
  }

  function makeFoulTarget(side: "left" | "right" | "back"): FieldTarget {
    return {
      key: `foul-${side}`,
      className: `foul-zone-${side}`,
      label: "\u25b3",
      kind: "foul",
      suppressDecisionBubble: true
    };
  }

  function setTargetRef(key: string, node: HTMLElement | null) {
    targetRefs.current[key] = node;
  }

  function getTargetPoint(key: string): FieldPoint {
    const target = targetRefs.current[key];
    const targetRect = target?.getBoundingClientRect();
    const layerRect = fieldLayerRef.current?.getBoundingClientRect();
    if (!targetRect || !layerRect) return { x: 0, y: 0 };

    return {
      x: targetRect.left - layerRect.left + targetRect.width / 2,
      y: targetRect.top - layerRect.top + targetRect.height / 2
    };
  }

  function getFieldAnchorStyle(key: keyof typeof FIELD_IMAGE_POINTS) {
    const point = FIELD_IMAGE_POINTS[key];
    return {
      left: `${(point.x / FIELD_IMAGE_WIDTH) * 100}%`,
      top: key === "position-7" || key === "position-9"
        ? `max(80px, ${point.y / FIELD_IMAGE_HEIGHT * 100}%)`
        : `${point.y / FIELD_IMAGE_HEIGHT * 100}%`
    } as CSSProperties;
  }

  function getFieldLayerStyle() {
    if (!fieldArtBox) return undefined;

    return {
      left: `${fieldArtBox.left}px`,
      top: `${fieldArtBox.top}px`,
      width: `${fieldArtBox.width}px`,
      height: `${fieldArtBox.height}px`
    } as CSSProperties;
  }

  function getRunnerSlotStyle(destination: RunnerDestination, point?: FieldPoint) {
    if (destination === "home") {
      return point ? ({ left: `${point.x}px`, top: `${point.y}px` } as CSSProperties) : undefined;
    }

    return getFieldAnchorStyle(`runner-slot-${destination}` as keyof typeof FIELD_IMAGE_POINTS);
  }

  function getFieldPlayTargetPoint(target: FieldTarget): FieldPoint {
    if (target.point) return target.point;
    return getTargetPoint(target.key);
  }

  function getBaseDestinationFromKey(key: string): RunnerDestination {
    return key.replace("base-", "") as RunnerDestination;
  }

  function getBaseKeyForDestination(destination: RunnerDestination) {
    return `base-${destination}`;
  }

  function getNextRunnerDestination(destination: Exclude<RunnerDestination, "home">): RunnerDestination {
    if (destination === "first") return "second";
    if (destination === "second") return "third";
    return "home";
  }

  function getClosestBaseDestination(point: FieldPoint): RunnerDestination {
    const baseTargets: RunnerDestination[] = ["first", "second", "third", "home"];
    return baseTargets
      .map((destination) => ({
        destination,
        distance: getDistance(point, getTargetPoint(getBaseKeyForDestination(destination)))
      }))
      .sort((a, b) => a.distance - b.distance)[0].destination;
  }

  function isCurrentBatterRunner(runner: RunnerState | null | undefined) {
    return isScorebookCurrentBatterRunner(state, runner);
  }

  function getRunnerBaseById(runnerId?: string) {
    if (!runnerId) return null;
    return (["first", "second", "third"] as BaseKey[]).find((base) => state.game.runners[base]?.id === runnerId) ?? null;
  }

  function getRunnerSourceById(runnerId?: string): RunnerSource | null {
    const base = getRunnerBaseById(runnerId);
    if (!base) return null;
    return isCurrentBatterRunner(state.game.runners[base]) ? "batter" : base;
  }

  function getPendingHomeRunner() {
    return [...scoredRunners].reverse().find((runner) => !runner.committed) ?? null;
  }

  function getPendingHomeRunnerSource(play = fieldPlay) {
    const pendingScoredRunner = [...scoredRunners].reverse().find((runner) => !runner.committed);
    if (pendingScoredRunner) return pendingScoredRunner.source;

    const pendingHomeNode = [...play.nodes]
      .reverse()
      .find((node) => node.kind === "base" && getBaseDestinationFromKey(node.key) === "home" && !node.decision);
    if (pendingHomeNode?.runnerSource) return pendingHomeNode.runnerSource;

    const homePoint = getRunnerDestinationPoint("home");
    const pendingAnimation = [...runnerAnimations]
      .reverse()
      .find((animation) => getDistance(animation.to, homePoint) < 2);
    return pendingAnimation?.source ?? null;
  }

  function getRunnerCurrentLocation(source: RunnerSource, runnerId?: string): RunnerSource | RunnerDestination | null {
    const baseById = getRunnerBaseById(runnerId);
    if (baseById) return baseById;
    if (runnerId && scoredRunners.some((runner) => runner.id === runnerId)) return "home";

    if (source === "batter") {
      return getCurrentBatterBase() ?? (showBatterRunner ? "batter" : null);
    }

    if (state.game.runners[source]) return source;
    if (scoredRunners.some((runner) => runner.source === source)) return "home";

    const fieldNode = [...fieldPlay.nodes]
      .reverse()
      .find(
        (node) =>
          node.kind === "base" &&
          node.runnerSource === source &&
          (!runnerId || node.runnerId === runnerId) &&
          Boolean(node.decision)
      );
    return fieldNode ? getBaseDestinationFromKey(fieldNode.key) : null;
  }

  function canRunnerBeJudgedAtDestination(source: RunnerSource | null, destination: RunnerDestination, runnerId?: string) {
    if (!source) return false;
    const currentLocation = getRunnerCurrentLocation(source, runnerId);
    if (!currentLocation) return false;
    return RUNNER_PROGRESS_RANK[destination] >= RUNNER_PROGRESS_RANK[currentLocation];
  }

  function canRunnerAdvanceToDestination(source: RunnerSource, destination: RunnerDestination, runnerId?: string) {
    const currentLocation = getRunnerCurrentLocation(source, runnerId);
    if (!currentLocation) return false;
    return RUNNER_PROGRESS_RANK[destination] > RUNNER_PROGRESS_RANK[currentLocation];
  }

  function getRunnerSourceAtBase(destination: RunnerDestination): RunnerSource | null {
    if (destination === "home") return getPendingHomeRunner()?.source ?? null;

    const runner = state.game.runners[destination];
    if (!runner) return null;
    return isCurrentBatterRunner(runner) ? "batter" : destination;
  }

  function getAnimatingRunnerSourceToDestination(destination: RunnerDestination): RunnerSource | null {
    const targetPoint = getRunnerDestinationPoint(destination);
    return runnerAnimations.find((animation) => getDistance(animation.to, targetPoint) < 2)?.source ?? null;
  }

  function getBaseDecisionRunnerSource(destination: RunnerDestination): RunnerSource | null {
    // During the initial advance the previous occupant is still in state.
    // A quick tap must target the incoming runner, just as it will after the move.
    const animatingSource = getAnimatingRunnerSourceToDestination(destination);
    if (runnerAnimationTimerRef.current && animatingSource) return animatingSource;

    const sourceAtBase = getRunnerSourceAtBase(destination);
    if (sourceAtBase && canRunnerBeJudgedAtDestination(sourceAtBase, destination)) return sourceAtBase;

    if (animatingSource && canRunnerBeJudgedAtDestination(animatingSource, destination)) return animatingSource;

    return null;
  }

  function getOccupiedBaseRunnerSource(destination: RunnerDestination): RunnerSource | null {
    if (destination === "home") return null;

    const runner = state.game.runners[destination];
    if (!runner) return null;

    return isScorebookCurrentBatterRunner(state, runner) ? "batter" : destination;
  }

  function getRunnerIdForSource(source: RunnerSource | null) {
    if (!source) return undefined;

    if (source !== "batter") return state.game.runners[source]?.id;

    const existingBatterRunner = Object.values(state.game.runners).find(
      (runner) => isScorebookCurrentBatterRunner(state, runner)
    );
    if (existingBatterRunner) return existingBatterRunner.id;

    const batter = getCurrentBatter(state);
    const jerseyNumber = normalizeNumber(batter?.jerseyNumber);
    return `${battingTeamKey}-${state.game.battingOrder}-${jerseyNumber || normalizeNumber(batter?.name) || "unknown"}`;
  }

  function getPendingScoredRunnerId(source: RunnerSource | null) {
    if (!source) return undefined;
    return [...scoredRunners].reverse().find((runner) => runner.source === source && !runner.committed)?.id;
  }

  function isRunnerAlreadyOnNodeBase(node: FieldPlayNode) {
    if (node.kind !== "base" || !node.runnerSource) return false;

    const destination = getBaseDestinationFromKey(node.key);
    if (destination === "home") return false;

    const runner = state.game.runners[destination];
    const nodeRunnerId = node.runnerId ?? getRunnerIdForSource(node.runnerSource);
    return Boolean(runner?.id && nodeRunnerId && runner.id === nodeRunnerId);
  }

  function isRunnerBeyondNodeBase(node: FieldPlayNode) {
    if (node.kind !== "base" || !node.runnerSource) return false;
    // Once a trailing runner has taken this base, keep the old out only
    // in the score strip. Its bubble must not judge the new occupant.
    if (state.plate.displacedRunners?.some(r => r.id === node.runnerId)) return true;

    const destination = getBaseDestinationFromKey(node.key);
    const nodeRunnerId = node.runnerId ?? getRunnerIdForSource(node.runnerSource);
    const currentLocation = getRunnerCurrentLocation(node.runnerSource, nodeRunnerId);
    if (!currentLocation) return false;
    return RUNNER_PROGRESS_RANK[currentLocation] > RUNNER_PROGRESS_RANK[destination];
  }

  function isRunnerOut(source: RunnerSource, runnerId?: string) {
    const resolvedRunnerId = runnerId ?? getRunnerIdForSource(source);
    return Boolean(resolvedRunnerId && outRunnerIds.has(resolvedRunnerId)) || outRunnerSources.has(source);
  }

  function isRunnerInBasePlay(source: RunnerSource, runnerId?: string) {
    const resolvedRunnerId = runnerId ?? getRunnerIdForSource(source);
    return Boolean(resolvedRunnerId && basePlayRunnerIds.has(resolvedRunnerId)) || basePlayRunnerSources.has(source);
  }

  function isRunnerDecisionTarget(source: RunnerSource, runnerId?: string) {
    const resolvedRunnerId = runnerId ?? getRunnerIdForSource(source);
    return Boolean(resolvedRunnerId && decisionTargetRunnerIds.has(resolvedRunnerId)) || decisionTargetRunnerSources.has(source);
  }

  function getRunnerSubject(source: RunnerSource | null, runnerId?: string) {
    // Keep the runner's identity in the call even when the base is now occupied
    // by a different runner (e.g. second to third, third to home).
    const earlier = runnerId && fieldPlay.nodes.find(n => n.kind === "base" && n.runnerId === runnerId);
    if (earlier) return earlier.subject;
    const atContact = preForcedAdvanceRef.current?.game.runners;
    if (runnerId && atContact) {
      source = (["first", "second", "third"] as const).find(base => atContact[base]?.id === runnerId) ?? source;
    }
    if (source === "batter") return "\u6253\u8005\u8d70\u8005";
    if (source === "first") return "\u4e00\u5841\u8d70\u8005";
    if (source === "second") return "\u4e8c\u5841\u8d70\u8005";
    if (source === "third") return "\u4e09\u5841\u8d70\u8005";
    return "\u8d70\u8005";
  }

  function isInitialHitNode(node: FieldPlayNode) {
    return fieldPlay.nodes[0]?.id === node.id && hasHitPlay();
  }

  function isOutfieldOverNode(node: FieldPlayNode) {
    return node.kind === "position" && node.key.endsWith("-over");
  }

  function isHomeRunDecisionNode(node: FieldPlayNode) {
    return isInitialHitNode(node) && isOutfieldOverNode(node);
  }

  function isFoulCatchNode(node: FieldPlayNode) {
    if (node.kind !== "position" || !node.decisionEnabled) return false;
    const segment = fieldPlay.segments.find((current) => current.toNodeId === node.id);
    if (!segment?.fromNodeId) return false;
    const sourceNode = fieldPlay.nodes.find((current) => current.id === segment.fromNodeId);
    return sourceNode?.kind === "foul";
  }

  function isInitialHitDecisionNode(node: FieldPlayNode) {
    return isInitialHitNode(node) && node.kind === "position" && !isHomeRunDecisionNode(node);
  }

  function getResolvedRunnerSource(node: FieldPlayNode): RunnerSource | null {
    if (isInitialHitNode(node)) return "batter";
    if (node.runnerId) return getRunnerSourceById(node.runnerId) ?? node.runnerSource;
    if (node.kind === "base") return node.runnerSource ?? getRunnerSourceAtBase(getBaseDestinationFromKey(node.key));
    return node.runnerSource;
  }

  function getJudgementDestination(node: FieldPlayNode): RunnerDestination {
    if (node.kind === "base") return getBaseDestinationFromKey(node.key);
    return getClosestBaseDestination(node.point);
  }

  function hasOutgoingThrowSegment(nodeId: string) {
    return fieldPlay.segments.some((segment) => segment.kind === "throw" && segment.fromNodeId === nodeId);
  }

  function getPositionOriginPoint(node: FieldPlayNode) {
    if (node.kind === "position" && node.suppressDecisionBubble) return getTargetPoint(`position-${node.label}`);
    return node.point;
  }

  function isPositionDisplaced(node: FieldPlayNode, point = getNodeDisplayPoint(node)) {
    if (node.kind !== "position") return false;
    return getDistance(getPositionOriginPoint(node), point) > 1;
  }

  function getNodeActionPoint(node: FieldPlayNode) {
    return getNodeDisplayPoint(node);
  }

  function getNodeDisplayPoint(node: FieldPlayNode) {
    return node.displayPoint ?? node.point;
  }

  function getCurrentBallHolderNode(play = fieldPlay) {
    if (play.ballNodeId) {
      const explicitBallHolder = play.nodes.find((node) => node.id === play.ballNodeId) ?? null;
      if (explicitBallHolder) return explicitBallHolder;
    }

    const lastSegmentTargetNode = [...play.segments]
      .reverse()
      .map((segment) => play.nodes.find((node) => node.id === segment.toNodeId) ?? null)
      .find((node): node is FieldPlayNode => Boolean(node));
    if (lastSegmentTargetNode) return lastSegmentTargetNode;

    return [...play.nodes]
      .reverse()
      .find((node) => node.kind === "position" || node.kind === "base" || node.kind === "foul") ?? null;
  }

  function getNodeBubblePoint(node: FieldPlayNode) {
    if (node.kind === "foul") {
      if (node.key.endsWith("back")) {
        return { x: node.point.x, y: node.point.y - 44 };
      }
      return {
        x: node.point.x + (node.key.endsWith("left") ? 34 : -34),
        y: node.point.y - 8
      };
    }
    if (isInitialHitNode(node)) return node.pickupPoint ?? node.point;
    return getNodeActionPoint(node);
  }

  function getDecisionBubbleSize(node: FieldPlayNode) {
    // Reserve only the space needed for the actions shown by renderDecisionButtons.
    const height = 42;
    if (isHomeRunDecisionNode(node)) return { width: 82, height };
    if (isFoulCatchNode(node)) return { width: 54, height };
    return { width: 86, height };
  }

  function getDecisionBubbleEntries() {
    const visibleNodes = fieldPlay.nodes.filter((node) => {
      if (node.kind === "base" && isRunnerBeyondNodeBase(node)) return false;
      // Reversing a catch restores the runners to the moment of contact.
      // Close that choice once a following throw or advance depends on it.
      if (node.kind === "position" && node !== last) return false;
      const canShowDecisionBubble =
        isHomeRunDecisionNode(node) ||
        (!node.suppressDecisionBubble &&
          (isFoulCatchNode(node) || isInitialHitDecisionNode(node) || (node.kind === "base" && node.decisionEnabled)));
      return canShowDecisionBubble && (node.decision || node.bubbleOpen || node.id === fieldPlay.activeNodeId);
    });
    if (!visibleNodes.length) return [];
    // Reserve the narrow gap beside second first. On a double play, the
    // first-base call also fits below its runner.
    const priority = (node: FieldPlayNode) => node.key === "base-second" ? 0 : node.id === fieldPlay.activeNodeId ? 1 : 2;
    const placementOrder = [...visibleNodes].sort((a, b) => priority(a) - priority(b));
    const placedRects: { left: number; right: number; top: number; bottom: number }[] = [];
    const entries = new Map<string, { point: FieldPoint; shift: FieldPoint; zIndex: number }>();
    const bubbleInset = 6;
    // The field artwork is cropped on narrow screens. Constrain the full
    // button row to the visible stage, in artwork coordinates.
    const stage = stageRef.current;
    const left = fieldArtBox?.left ?? 0;
    const top = fieldArtBox?.top ?? 0;
    const placementBounds = {
      // Use the side margins on short screens to keep the center fielder clear.
      left: -left + bubbleInset,
      right: (stage?.clientWidth ?? 0) - left - bubbleInset,
      top: Math.max(0, -top) + (practicing ? bubbleInset : 30),
      bottom: Math.min(fieldArtBox?.height ?? 0, (stage?.clientHeight ?? 0) - top) - bubbleInset
    };
    const candidates: FieldPoint[] = [
      { x: 0, y: 0 },
      { x: 0, y: -16 },
      { x: -24, y: -10 },
      { x: 24, y: -10 },
      { x: -34, y: 8 },
      { x: 34, y: 8 },
      { x: 0, y: -34 },
      { x: -34, y: -32 },
      { x: 34, y: -32 },
      { x: 0, y: 30 },
      { x: -34, y: 30 },
      { x: 34, y: 30 },
      { x: 0, y: -58 },
      { x: 0, y: -98 },
      { x: 0, y: 96 }
    ];
    const runners = (["first", "second", "third"] as const)
      .filter(base => state.game.runners[base] || basePlayRunnerNodes.some(node => node.key === "base-" + base))
      .map(base => getTargetPoint("runner-slot-" + base));
    // The scoring lane sits below the plate on its first-base side.
    const homeRunner = fieldArtBox && { x: fieldArtBox.width * .68, y: fieldArtBox.height * .875 + 21 };
    if (homeRunner && (scoredRunners.length || previewHome || homePlayRunnerNodes.length)) {
      runners.push(homeRunner);
    }
    const layer = fieldLayerRef.current?.getBoundingClientRect();
    const badges = [boardRef.current, boardRef.current?.querySelector(".live-pitches")].flatMap(element => {
      if (!element || !layer) return [];
      const rect = element.getBoundingClientRect();
      return [{ left: rect.left - layer.left, right: rect.right - layer.left,
        top: rect.top - layer.top, bottom: rect.bottom - layer.top }];
    });
    const fieldObstacles = [
      ...positions.map(([, number]) => ({ point: getTargetPoint(`position-${number}`), size: 46, weakWhenAnchored: true })),
      ...bases.map((base) => ({ point: getTargetPoint(base.key), size: 46, weakWhenAnchored: true })),
      ...fieldPlay.nodes
        .filter((node) => node.kind === "position")
        .flatMap((node) => {
          const displayPoint = getNodeDisplayPoint(node);
          const moved = isPositionDisplaced(node, displayPoint);
          return [
            { point: displayPoint, size: 48, weakWhenAnchored: false },
            ...(moved ? [{ point: getPositionOriginPoint(node), size: 42, weakWhenAnchored: false }] : [])
          ];
        })
    ];

    const makeRect = (point: FieldPoint, shift: FieldPoint, bubbleSize: { width: number; height: number }) => {
      const bottom = point.y + shift.y - 22;
      return {
        left: point.x + shift.x - bubbleSize.width / 2,
        right: point.x + shift.x + bubbleSize.width / 2,
        top: bottom - bubbleSize.height,
        bottom
      };
    };
    const clampPlacement = (point: FieldPoint, shift: FieldPoint, bubbleSize: { width: number; height: number }) => {
      const rect = makeRect(point, shift, bubbleSize);
      let adjustX = 0;
      let adjustY = 0;

      if (rect.left < placementBounds.left) adjustX += placementBounds.left - rect.left;
      if (rect.right > placementBounds.right) adjustX -= rect.right - placementBounds.right;
      if (rect.top < placementBounds.top) adjustY += placementBounds.top - rect.top;
      if (rect.bottom > placementBounds.bottom) adjustY -= rect.bottom - placementBounds.bottom;

      const clampedShift = {
        x: shift.x + adjustX,
        y: shift.y + adjustY
      };
      return {
        shift: clampedShift,
        rect: makeRect(point, clampedShift, bubbleSize),
        penalty: (Math.abs(adjustX) + Math.abs(adjustY)) * 260
      };
    };
    const getOverlapArea = (a: { left: number; right: number; top: number; bottom: number }, b: { left: number; right: number; top: number; bottom: number }) => {
      const overlapX = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left) + 8);
      const overlapY = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + 8);
      return overlapX * overlapY;
    };
    const rectFromPoint = (point: FieldPoint, size: number) => ({
      left: point.x - size / 2,
      right: point.x + size / 2,
      top: point.y - size / 2,
      bottom: point.y + size / 2
    });
    const getPointRectDistance = (point: FieldPoint, rect: { left: number; right: number; top: number; bottom: number }) => {
      const dx = Math.max(rect.left - point.x, 0, point.x - rect.right);
      const dy = Math.max(rect.top - point.y, 0, point.y - rect.bottom);
      return Math.hypot(dx, dy);
    };
    const lines = fieldPlay.segments.filter(s => s.kind !== "run").map(segment => {
      const start = getSegmentSourcePoint(segment);
      if (segment.kind === "throw") {
        const line = throwLine(segment, start, getSegmentTargetPoint(segment));
        return { kind: segment.kind, start: line.from, end: line.to };
      }
      return { kind: segment.kind, start, end: getVisibleLineEnd(start, getSegmentTargetPoint(segment), 24) };
    });
    const getLinePenalty = (rect: { left: number; right: number; top: number; bottom: number }) => {
      return lines.reduce((sum, segment) => {
        let penalty = 0;
        for (let index = 0; index <= 16; index += 1) {
          const ratio = index / 16;
          const point = getLinearPoint(segment.start, segment.end, ratio);
          const distance = getPointRectDistance(point, rect);
          if (distance < 1) penalty += segment.kind === "hit" ? 4200 : 3200;
          else if (distance < 14) penalty += (14 - distance) * 120;
        }
        return sum + penalty;
      }, 0);
    };

    for (const node of placementOrder) {
      const point = getNodeBubblePoint(node);
      const bubbleSize = getDecisionBubbleSize(node);
      // Give calls above shallow fly balls room on either side of the ball.
      const beside = bubbleSize.width / 2 + 24;
      const alongsideY = Math.max(placementBounds.top + bubbleSize.height - point.y + 22, 22 + bubbleSize.height / 2);
      const topRow = placementBounds.top + bubbleSize.height + 22 - point.y;
      // A base and its runner are separate targets. Try the runner's side of
      // the diamond before sending a call to a free corner in the outfield.
      const destination = node.kind === "base" && getBaseDestinationFromKey(node.key);
      const runner = destination === "home" ? homeRunner
        : destination ? getTargetPoint("runner-slot-" + destination) : null;
      const nearRunner: FieldPoint[] = [];
      if (runner) {
        const right = runner.x > (placementBounds.left + placementBounds.right) / 2;
        const edgeX = (right ? placementBounds.right - bubbleSize.width / 2
          : placementBounds.left + bubbleSize.width / 2) - point.x;
        const outfield = getTargetPoint(right ? "position-9" : "position-7");
        const infield = getTargetPoint(right ? "position-3" : "position-5");
        const centerOffset = 22 + bubbleSize.height / 2;
        nearRunner.push({ x: edgeX, y: (outfield.y + infield.y) / 2 + centerOffset - point.y });
        const dy = runner.y - point.y;
        const dx = runner.x - point.x;
        const side = (right ? 1 : -1) * (bubbleSize.width / 2 + 26);
        for (const x of [edgeX, dx, dx + side, dx - side]) {
          for (const y of [dy - 8, dy - 24, dy + centerOffset, dy + 52 + bubbleSize.height]) {
            nearRunner.push({ x, y });
          }
        }
      }
      const ranked = [...candidates,
        ...nearRunner,
        { x: placementBounds.left + bubbleSize.width / 2 - point.x, y: topRow },
        { x: placementBounds.right - bubbleSize.width / 2 - point.x, y: topRow },
        { x: -beside, y: alongsideY }, { x: beside, y: alongsideY },
        { x: -beside, y: 0 }, { x: beside, y: 0 }
      ]
        .map((shift) => {
          const clamped = clampPlacement(point, shift, bubbleSize);
          const rect = clamped.rect;
          const bubbleOverlap = placedRects.some(placed => getOverlapArea(rect, placed) > 0) ? 1500000 : 0;
          const obstacleOverlap = fieldObstacles.reduce((sum, obstacle) => {
            const isAnchorObstacle = obstacle.weakWhenAnchored && getDistance(obstacle.point, point) < 4;
            // Some overlap with the edges of a touch target is preferable
            // to blocking a fielder, the ball, or another call entirely.
            const blocked = getPointRectDistance(obstacle.point, rect) < 12;
            return sum + (blocked ? 300000 : 0) +
              getOverlapArea(rect, rectFromPoint(obstacle.point, obstacle.size)) * (isAnchorObstacle ? 1.6 : 8);
          }, 0);
          // A runner must remain reachable for the next drag, even on a narrow field.
          const runnerPenalty = runners.reduce((penalty, runner) => {
            const distance = getPointRectDistance(runner, rect);
            return penalty + (distance < 12 ? 1000000 : Math.max(0, 20 - distance) * 4000);
          }, 0);
          const linePenalty = getLinePenalty(rect) * 0.72;
          const targetPenalty = Math.max(0, 14 - getPointRectDistance(point, rect)) * 50;
          const farPenalty = Math.max(0, Math.abs(shift.y) - 36) * 34 + Math.max(0, Math.abs(shift.x) - 34) * 28;
          const movementPenalty = runner
            ? Math.hypot((rect.left + rect.right) / 2 - runner.x, (rect.bottom + rect.top) / 2 - runner.y) * 400
              + (rect.top > runner.y ? 14000 : 0)
              + badges.reduce((sum, badge) => sum + getOverlapArea(rect, badge) * 250, 0)
            : Math.abs(shift.y) * 5.4 + Math.abs(shift.x) * 3.1 + farPenalty + clamped.penalty;
          return {
            shift: clamped.shift,
            rect,
            score: runnerPenalty + bubbleOverlap + obstacleOverlap + linePenalty + targetPenalty + movementPenalty
          };
        })
        .sort((a, b) => a.score - b.score || Math.abs(a.shift.y) - Math.abs(b.shift.y) || Math.abs(a.shift.x) - Math.abs(b.shift.x));
      const selected = ranked[0];
      placedRects.push(selected.rect);
      entries.set(node.id, {
        point,
        shift: selected.shift,
        zIndex: node.id === fieldPlay.activeNodeId ? 32 : 28
      });
    }

    return visibleNodes.map((node) => ({
      node,
      ...(entries.get(node.id) ?? { point: getNodeBubblePoint(node), shift: { x: 0, y: 0 }, zIndex: 28 })
    }));
  }

  function getStraightPath(from: FieldPoint, to: FieldPoint) {
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }

  function getLinearPoint(from: FieldPoint, to: FieldPoint, ratio: number) {
    return {
      x: from.x + (to.x - from.x) * ratio,
      y: from.y + (to.y - from.y) * ratio
    };
  }

  function getCubicPoint(from: FieldPoint, control1: FieldPoint, control2: FieldPoint, to: FieldPoint, ratio: number) {
    const inverse = 1 - ratio;
    return {
      x:
        inverse ** 3 * from.x +
        3 * inverse ** 2 * ratio * control1.x +
        3 * inverse * ratio ** 2 * control2.x +
        ratio ** 3 * to.x,
      y:
        inverse ** 3 * from.y +
        3 * inverse ** 2 * ratio * control1.y +
        3 * inverse * ratio ** 2 * control2.y +
        ratio ** 3 * to.y
    };
  }

  function getDiamondCenter() {
    return ["base-first", "base-second", "base-third", "base-home"]
      .map((key) => getTargetPoint(key))
      .reduce(
        (sum, point, _, points) => ({
          x: sum.x + point.x / points.length,
          y: sum.y + point.y / points.length
        }),
        { x: 0, y: 0 }
      );
  }

  function getCoverRunEndpoints(from: FieldPoint, targetCenter: FieldPoint) {
    return {
      start: from,
      end: targetCenter
    };
  }

  function getPointToSegmentDistance(point: FieldPoint, from: FieldPoint, to: FieldPoint) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const lengthSquared = dx ** 2 + dy ** 2;
    if (!lengthSquared) return getDistance(point, from);

    const ratio = Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared));
    const projected = {
      x: from.x + dx * ratio,
      y: from.y + dy * ratio
    };
    return getDistance(point, projected);
  }

  function getPointSegmentRatio(point: FieldPoint, from: FieldPoint, to: FieldPoint) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const lengthSquared = dx ** 2 + dy ** 2;
    if (!lengthSquared) return 0;
    return ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared;
  }

  function shouldCurveCoverRun(from: FieldPoint, targetCenter: FieldPoint, sourceNodeId?: string | null) {
    const { start, end } = getCoverRunEndpoints(from, targetCenter);
    const sourceNode = sourceNodeId ? fieldPlay.nodes.find((node) => node.id === sourceNodeId) : null;
    const sourcePositionLabel = sourceNode?.kind === "position" ? sourceNode.label : null;

    return positions.some(([, number]) => {
      if (sourcePositionLabel === String(number)) return false;

      const obstaclePoint = getTargetPoint(`position-${number}`);
      if (getDistance(obstaclePoint, start) < 30) return false;

      const ratio = getPointSegmentRatio(obstaclePoint, start, end);
      if (ratio < 0.08 || ratio > 0.98) return false;

      return getPointToSegmentDistance(obstaclePoint, start, end) < 30;
    });
  }

  function getCoverRunGeometry(from: FieldPoint, targetCenter: FieldPoint) {
    const { start, end } = getCoverRunEndpoints(from, targetCenter);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const distance = Math.hypot(dx, dy) || 1;
    const forward = { x: dx / distance, y: dy / distance };
    const normal = { x: -forward.y, y: forward.x };
    const radius = distance / 2;
    const midpoint = {
      x: (start.x + end.x) / 2,
      y: (start.y + end.y) / 2
    };
    const diamondCenter = getDiamondCenter();
    const arcPeakA = {
      x: midpoint.x + normal.x * radius,
      y: midpoint.y + normal.y * radius
    };
    const arcPeakB = {
      x: midpoint.x - normal.x * radius,
      y: midpoint.y - normal.y * radius
    };
    const outward = getDistance(arcPeakA, diamondCenter) >= getDistance(arcPeakB, diamondCenter) ? normal : { x: -normal.x, y: -normal.y };
    const peak = {
      x: midpoint.x + outward.x * radius,
      y: midpoint.y + outward.y * radius
    };
    const handle = radius * 0.5522847498;
    const firstControl1 = {
      x: start.x + outward.x * handle,
      y: start.y + outward.y * handle
    };
    const firstControl2 = {
      x: peak.x - forward.x * handle,
      y: peak.y - forward.y * handle
    };
    const secondControl1 = {
      x: peak.x + forward.x * handle,
      y: peak.y + forward.y * handle
    };
    const secondControl2 = {
      x: end.x + outward.x * handle,
      y: end.y + outward.y * handle
    };

    return { start, firstControl1, firstControl2, peak, secondControl1, secondControl2, end };
  }

  function splitCubicAt(from: FieldPoint, control1: FieldPoint, control2: FieldPoint, to: FieldPoint, ratio: number) {
    const point01 = getLinearPoint(from, control1, ratio);
    const point12 = getLinearPoint(control1, control2, ratio);
    const point23 = getLinearPoint(control2, to, ratio);
    const point012 = getLinearPoint(point01, point12, ratio);
    const point123 = getLinearPoint(point12, point23, ratio);
    const point0123 = getLinearPoint(point012, point123, ratio);

    return {
      start: from,
      control1: point01,
      control2: point012,
      end: point0123
    };
  }

  function getCoverRunGeometryPoint(geometry: ReturnType<typeof getCoverRunGeometry>, ratio: number) {
    if (ratio <= 0.5) return getCubicPoint(geometry.start, geometry.firstControl1, geometry.firstControl2, geometry.peak, ratio * 2);
    return getCubicPoint(geometry.peak, geometry.secondControl1, geometry.secondControl2, geometry.end, (ratio - 0.5) * 2);
  }

  function getCoverRunVisibleRatio(geometry: ReturnType<typeof getCoverRunGeometry>, targetCenter: FieldPoint, inset: number) {
    let low = 0;
    let high = 1;

    for (let index = 0; index < 12; index += 1) {
      const midpoint = (low + high) / 2;
      const distance = getDistance(getCoverRunGeometryPoint(geometry, midpoint), targetCenter);
      if (distance > inset) low = midpoint;
      else high = midpoint;
    }

    return low;
  }

  function getCoverRunPath(from: FieldPoint, targetCenter: FieldPoint, sourceNodeId?: string | null) {
    if (!shouldCurveCoverRun(from, targetCenter, sourceNodeId)) {
      const { start } = getCoverRunEndpoints(from, targetCenter);
      const end = getVisibleLineEnd(start, targetCenter, 16);
      return getStraightPath(start, end);
    }

    const geometry = getCoverRunGeometry(from, targetCenter);
    const visibleRatio = getCoverRunVisibleRatio(geometry, targetCenter, 16);

    if (visibleRatio <= 0.5) {
      const firstCurve = splitCubicAt(geometry.start, geometry.firstControl1, geometry.firstControl2, geometry.peak, visibleRatio * 2);
      return `M ${firstCurve.start.x} ${firstCurve.start.y} C ${firstCurve.control1.x} ${firstCurve.control1.y} ${firstCurve.control2.x} ${firstCurve.control2.y} ${firstCurve.end.x} ${firstCurve.end.y}`;
    }

    const secondCurve = splitCubicAt(geometry.peak, geometry.secondControl1, geometry.secondControl2, geometry.end, (visibleRatio - 0.5) * 2);
    return `M ${geometry.start.x} ${geometry.start.y} C ${geometry.firstControl1.x} ${geometry.firstControl1.y} ${geometry.firstControl2.x} ${geometry.firstControl2.y} ${geometry.peak.x} ${geometry.peak.y} C ${secondCurve.control1.x} ${secondCurve.control1.y} ${secondCurve.control2.x} ${secondCurve.control2.y} ${secondCurve.end.x} ${secondCurve.end.y}`;
  }

  function getCoverRunPoint(from: FieldPoint, targetCenter: FieldPoint, ratio: number, sourceNodeId?: string | null) {
    if (!shouldCurveCoverRun(from, targetCenter, sourceNodeId)) {
      const { start, end } = getCoverRunEndpoints(from, targetCenter);
      return getLinearPoint(start, end, ratio);
    }

    const { start, firstControl1, firstControl2, peak, secondControl1, secondControl2, end } = getCoverRunGeometry(from, targetCenter);
    return getCoverRunGeometryPoint({ start, firstControl1, firstControl2, peak, secondControl1, secondControl2, end }, ratio);
  }

  function startPositionCoverAnimation(nodeId: string, from: FieldPoint, to: FieldPoint, onComplete?: () => void) {
    const existingFrame = positionMoveAnimationFrameRefs.current[nodeId];
    if (existingFrame) window.cancelAnimationFrame(existingFrame);

    const duration = 360;
    const startTime = performance.now();

    setPositionMovePoints((current) => ({
      ...current,
      [nodeId]: getLinearPoint(from, to, 0)
    }));

    const tick = (time: number) => {
      const progress = Math.min(1, (time - startTime) / duration);
      const easedProgress = 1 - (1 - progress) ** 3;
      const point = getLinearPoint(from, to, easedProgress);
      const box = previousArtBox.current;
      if (box && fieldArtBox && box !== fieldArtBox) {
        point.x *= box.width / fieldArtBox.width;
        point.y *= box.height / fieldArtBox.height;
      }

      setPositionMovePoints((current) => ({
        ...current,
        [nodeId]: point
      }));

      if (progress < 1) {
        positionMoveAnimationFrameRefs.current[nodeId] = window.requestAnimationFrame(tick);
        return;
      }

      delete positionMoveAnimationFrameRefs.current[nodeId];
      setPositionMovePoints((current) => {
        const { [nodeId]: _finishedPoint, ...next } = current;
        return next;
      });
      onComplete?.();
    };

    positionMoveAnimationFrameRefs.current[nodeId] = window.requestAnimationFrame(tick);
  }

  function activateFieldDecisionNode(nodeId: string, expectedKey?: string) {
    setFieldPlay((current) =>
      current.nodes.some((node) => node.id === nodeId && (!expectedKey || node.key === expectedKey))
        ? {
            ...current,
            activeNodeId: nodeId,
            nodes: current.nodes.map((node) => (node.id === nodeId ? { ...node, bubbleOpen: true } : node))
          }
        : current
    );
  }

  function getAdvanceChain(source: RunnerSource, destination: RunnerDestination) {
    const steps: { source: RunnerSource; destination: RunnerDestination }[] = [{ source, destination }];
    const sourceLocation = getRunnerCurrentLocation(source, getRunnerIdForSource(source));
    if (!sourceLocation) return steps;

    const visitedSources = new Set<RunnerSource>([source]);
    const basesToCheck = (["first", "second", "third"] as const)
      .filter(
        (base) =>
          RUNNER_PROGRESS_RANK[base] > RUNNER_PROGRESS_RANK[sourceLocation] &&
          RUNNER_PROGRESS_RANK[base] <= RUNNER_PROGRESS_RANK[destination]
      )
      .sort((left, right) => RUNNER_PROGRESS_RANK[right] - RUNNER_PROGRESS_RANK[left]);

    basesToCheck.forEach((base) => {
      const occupiedSource = getOccupiedBaseRunnerSource(base);
      if (!occupiedSource || isRunnerOut(occupiedSource) || visitedSources.has(occupiedSource)) return;
      visitedSources.add(occupiedSource);
      steps.push({ source: occupiedSource, destination: getNextRunnerDestination(base) });
    });

    return steps;
  }

  function getForcedAdvanceSteps(source: RunnerSource, destination: RunnerDestination, advanceReason: AdvanceReason) {
    return getAdvanceChain(source, destination).map((step) => ({ ...step, advanceReason }));
  }

  function previewForcedAdvanceFlow(source: RunnerSource, destination: RunnerDestination) {
    if (source === "batter" && destination === "first" && showBatterRunner) {
      if (!forcedBases.length) return false;
      ensureManualAdvanceBaseNode(source, destination);
      for (const base of forcedBases) startFieldRunnerAnimation(base, getNextRunnerDestination(base));
      return true;
    }
    const steps = getAdvanceChain(source, destination);
    if (steps.length <= 1) return false;

    steps.forEach((step, index) => {
      ensureManualAdvanceBaseNode(step.source, step.destination);
      if (index > 0) startFieldRunnerAnimation(step.source, step.destination);
      // A hit moves the lead runner home immediately. The home call is still
      // pending, but a later safe call must not score the new occupant of third.
      if (step.destination === "home") addScoredRunner(step.source, false, hasHitPlay(), step.source === "batter");
    });

    return true;
  }

  function clearHomeRunCandidateBubble() {
    setFieldPlay((current) => ({
      ...current,
      activeNodeId:
        current.activeNodeId && current.nodes.some((node) => node.id === current.activeNodeId && isHomeRunDecisionNode(node))
          ? null
          : current.activeNodeId,
      nodes: current.nodes.map((node) => (isHomeRunDecisionNode(node) && !node.decision ? { ...node, bubbleOpen: false } : node))
    }));
  }

  function getVisibleLineStart(from: FieldPoint, to: FieldPoint, inset = 18) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= inset + 8) return from;
    const ratio = inset / distance;
    return {
      x: from.x + dx * ratio,
      y: from.y + dy * ratio
    };
  }

  function getVisibleLineEnd(from: FieldPoint, to: FieldPoint, inset = 18) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= inset + 8) return to;
    const ratio = (distance - inset) / distance;
    return {
      x: from.x + dx * ratio,
      y: from.y + dy * ratio
    };
  }

  function isPointOnPositionCircle(point: FieldPoint) {
    return positions.some(([, number]) => getDistance(point, getTargetPoint(`position-${number}`)) < 2);
  }

  function getThrowTargetInset(targetNode: FieldPlayNode | undefined, targetPoint: FieldPoint) {
    if (targetNode?.kind === "position" || isPointOnPositionCircle(targetPoint)) return 18;
    if (targetNode?.kind === "base") return 13;
    return 0;
  }

  function getThrowSourceInset(sourceNode: FieldPlayNode | null, sourcePoint: FieldPoint) {
    if (sourceNode?.kind === "position" || isPointOnPositionCircle(sourcePoint)) return 18;
    return 0;
  }

  function getVisibleThrowSegment(from: FieldPoint, to: FieldPoint, sourceInset: number, targetInset: number) {
    const distance = getDistance(from, to);
    if (!distance) return { from, to };

    // On a short toss (e.g. first baseman to pitcher covering first) the
    // caps fill the whole gap. Run the arrow parallel, just above the caps.
    const scale = fieldArtBox?.iconScale ?? 1;
    if (distance < (sourceInset + targetInset + 10) * scale) {
      const offset = (to.x > from.x ? 1 : -1) * 19 * scale / distance;
      const point = (t: number) => {
        const p = getLinearPoint(from, to, t);
        return { x: p.x + (to.y - from.y) * offset, y: p.y - (to.x - from.x) * offset };
      };
      return { from: point(.1), to: point(.9), short: true };
    }
    sourceInset *= scale;
    targetInset *= scale;
    const startRatio = Math.min(0.48, sourceInset / distance);
    const endRatio = Math.max(0, Math.min(1, (distance - targetInset) / distance));
    if (endRatio <= startRatio) {
      const midpoint = getLinearPoint(from, to, 0.5);
      return { from: midpoint, to: midpoint };
    }

    return {
      from: getLinearPoint(from, to, startRatio),
      to: getLinearPoint(from, to, endRatio)
    };
  }

  function isPositionTrailMoving(node: FieldPlayNode) {
    const moving = positionMovePoints[node.id];
    const displaced = isPositionDisplaced(node, moving ?? getNodeDisplayPoint(node));
    return node.showPositionTrail !== false && displaced;
  }

  function getPositionLineSourcePoint(node: FieldPlayNode, segmentKind: FieldPlaySegment["kind"]) {
    const originPoint = getPositionOriginPoint(node);
    if (segmentKind === "run") {
      if (node.pickupPoint) return node.pickupPoint;
      if (isPositionDisplaced(node)) return originPoint;
      return getNodeActionPoint(node);
    }

    if (isPositionTrailMoving(node)) {
      return originPoint;
    }
    if (positionMovePoints[node.id]) {
      return positionMovePoints[node.id];
    }

    return getNodeActionPoint(node);
  }

  function getSegmentTargetPoint(segment: FieldPlaySegment) {
    const targetNode = fieldPlay.nodes.find((node) => node.id === segment.toNodeId);
    if (targetNode?.kind !== "position") return segment.to;
    if (segment.kind === "run") return targetNode.displayPoint ?? segment.to;
    // The receiving fielder runs to the throw. Later movement must not redirect it.
    if (segment.kind === "throw") return segment.to;

    if (isPositionTrailMoving(targetNode)) return targetNode.point;
    return targetNode.displayPoint ?? segment.to;
  }

  function getSegmentSourcePoint(segment: FieldPlaySegment) {
    // A later self-cover must not move the origin of an earlier throw.
    if (segment.kind === "throw") return segment.from;
    const sourceNode = segment.fromNodeId ? fieldPlay.nodes.find((node) => node.id === segment.fromNodeId) : null;
    if (sourceNode?.kind !== "position") return segment.from;
    return getPositionLineSourcePoint(sourceNode, segment.kind);
  }

  function throwLine(segment: FieldPlaySegment, from: FieldPoint, to: FieldPoint) {
    const source = fieldPlay.nodes.find(n => n.id === segment.fromNodeId) ?? null;
    const target = fieldPlay.nodes.find(n => n.id === segment.toNodeId);
    // Leave room for the cap at the bag even before the receiver is known.
    const line = getVisibleThrowSegment(from, to, getThrowSourceInset(source, from), target ? getThrowTargetInset(target, to) : 18);
    const hit = fieldPlay.segments[0];
    if (hit?.kind !== "hit" || isOutfieldRecovery(segment)) return line;
    return separateThrow(line, hit, fieldArtBox?.iconScale ?? 1);
  }

  function getSegmentPath(segment: FieldPlaySegment) {
    const targetNode = fieldPlay.nodes.find((node) => node.id === segment.toNodeId);
    const sourcePoint = getSegmentSourcePoint(segment);
    const targetPoint = getSegmentTargetPoint(segment);
    if (segment.kind === "hit") {
      // A fielder can move after the pickup. Keep the hit aimed at the original spot.
      const inset = fieldPlay.zone || targetNode?.pickupPoint ? 20 : 24;
      return getStraightPath(sourcePoint, getVisibleLineEnd(sourcePoint, segment.to, inset));
    }
    if (segment.kind === "run") return getCoverRunPath(sourcePoint, targetPoint, segment.fromNodeId);
    if (segment.kind === "throw") {
      const visibleThrow = throwLine(segment, sourcePoint, targetPoint);
      return getStraightPath(visibleThrow.from, visibleThrow.to);
    }

    const visibleTo = getVisibleLineEnd(sourcePoint, targetPoint, 24);
    return getStraightPath(sourcePoint, visibleTo);
  }

  function getCurrentBatterBase() {
    return (["first", "second", "third"] as BaseKey[]).find((base) => {
      const runner = state.game.runners[base];
      return isScorebookCurrentBatterRunner(state, runner);
    });
  }

  function getRunnerPointForSource(source: RunnerSource) {
    if (source === "batter") {
      const batterBase = getCurrentBatterBase();
      return getTargetPoint(batterBase ? `runner-${batterBase}` : "runner-batter");
    }

    return getTargetPoint(`runner-${source}`);
  }

  function getRunnerDestinationPoint(destination: RunnerDestination) {
    if (destination === "home") return getHomePendingPoint();
    return getTargetPoint(`runner-slot-${destination}`);
  }

  function getHomePendingPoint(index = 0, total = 1): FieldPoint {
    const homePoint = getTargetPoint("base-home");
    const verticalSpread = (index - (total - 1) / 2) * 24;
    return {
      x: homePoint.x + 48,
      y: homePoint.y - 6 + verticalSpread
    };
  }

  function startFieldRunnerAnimation(source: RunnerSource, destination: RunnerDestination) {
    if (destination !== "home" && source === destination) return;

    const id = `field-runner-${source}-${destination}-${Date.now()}`;
    const animation: RunnerAnimation = {
      id,
      source,
      from: getRunnerPointForSource(source),
      to: getRunnerDestinationPoint(destination),
      fromBox: source === "batter" && !currentBatterIsOnBase
    };

    setRunnerAnimations((current) => [...current.filter((runnerAnimation) => runnerAnimation.source !== source), animation]);
    window.setTimeout(() => {
      setRunnerAnimations((current) => current.filter((runnerAnimation) => runnerAnimation.id !== id));
    }, 360);
  }

  function buildForcedHitAdvanceAnimations(): RunnerAnimation[] {
    const animations: RunnerAnimation[] = [
      {
        id: `advance-batter-${Date.now()}`,
        source: "batter",
        from: getTargetPoint("runner-batter"),
        to: getTargetPoint("runner-slot-first"),
        fromBox: true
      }
    ];

    for (const base of forcedBases) {
      animations.push({
        id: `advance-${base}-${Date.now()}`,
        source: base,
        from: getTargetPoint(`runner-${base}`),
        to: getRunnerDestinationPoint(getNextRunnerDestination(base))
      });
    }

    return animations;
  }

  function getRunnerImageForSource(source: RunnerSource) {
    if (source === "batter") return batterAsset(ownBatting);
    return ownBatting ? RUNNER_RED_ASSET : RUNNER_BLUE_ASSET;
  }

  function addScoredRunner(source: RunnerSource, committed = true, arrived = committed, forceRunnerVisual = false) {
    const batterRunner = Object.values(state.game.runners).find(
      (runner) => isScorebookCurrentBatterRunner(state, runner)
    );
    const scoredRunner = source === "batter" ? batterRunner : state.game.runners[source];
    const visualId = scoredRunner?.id ?? `${source}-${battingTeamKey}-${state.game.battingOrder}`;
    const isBatterIcon = source === "batter" && !scoredRunner && !forceRunnerVisual;
    const nextImageSrc = isBatterIcon ? getRunnerImageForSource("batter") : getRunnerImageForSource("first");

    setScoredRunners((current) => {
      const existingRunner = current.find((runner) => runner.id === visualId);
      if (existingRunner) {
        const nextCommitted = existingRunner.committed || committed;
        const nextArrived = existingRunner.arrived || arrived;
        if (
          existingRunner.committed === nextCommitted &&
          existingRunner.arrived === nextArrived &&
          existingRunner.batter === isBatterIcon &&
          existingRunner.imageSrc === nextImageSrc
        ) {
          return current;
        }
        return current.map((runner) =>
          runner.id === visualId
            ? {
                ...runner,
                imageSrc: nextImageSrc,
                batter: isBatterIcon,
                committed: nextCommitted,
                arrived: nextArrived
              }
            : runner
        );
      }

      return [
        ...current,
        {
          id: visualId,
          source,
          teamKey: battingTeamKey,
          imageSrc: nextImageSrc,
          batter: isBatterIcon,
          arrived,
          committed
        }
      ];
    });
  }

  function commitScoredRunner(source: RunnerSource | null, runnerId?: string) {
    if (!source && !runnerId) return;

    setScoredRunners((current) =>
      current.map((runner) =>
        (runnerId && runner.id === runnerId) || (!runnerId && source && runner.source === source)
          ? { ...runner, arrived: true, committed: true }
          : runner
      )
    );
  }

  function markScoredRunnerArrived(source: RunnerSource | null, runnerId?: string) {
    if (!source && !runnerId) return;

    setScoredRunners((current) =>
      current.map((runner) =>
        (runnerId && runner.id === runnerId) || (!runnerId && source && runner.source === source) ? { ...runner, arrived: true } : runner
      )
    );
  }

  function commitArrivedScoredRunners() {
    setScoredRunners((current) =>
      current.map((runner) => (runner.arrived && !runner.committed ? { ...runner, committed: true } : runner))
    );
  }

  function getScoredRunnerDecisionNode(runner: ScoredRunnerVisual) {
    const reversedNodes = [...homePlayRunnerNodes].reverse();
    return (
      reversedNodes.find((node) => node.runnerId && node.runnerId === runner.id) ??
      reversedNodes.find((node) => !node.runnerId && node.runnerSource === runner.source) ??
      null
    );
  }

  const hitRunMs = 450;
  function isPendingHitAdvance(source: RunnerSource, destination: RunnerDestination) {
    return runnerAnimationTimerRef.current !== null && hasHitPlay() &&
      (source === "batter" ? destination === "first" : forcedBases.includes(source) && getNextRunnerDestination(source) === destination);
  }

  function startForcedAdvanceAnimation(onComplete: () => void, contactDelay?: number) {
    if (runnerAnimationTimerRef.current) window.clearTimeout(runnerAnimationTimerRef.current);
    const thirdRunnerWillScore = forcedBases.includes("third");
    setRunnerAnimations(buildForcedHitAdvanceAnimations().map(a => ({...a, contactDelay})));
    runnerAnimationTimerRef.current = window.setTimeout(() => {
      if (thirdRunnerWillScore) addScoredRunner("third", false, true);
      onComplete();
      setRunnerAnimations([]);
      runnerAnimationTimerRef.current = null;
    }, contactDelay === undefined ? 360 : contactDelay + hitRunMs);
  }

  function startForcedHitAdvanceAnimation(hitLocation: string, contactDelay: number, onComplete?: () => void) {
    startForcedAdvanceAnimation(() => {
      onAdvance("batter", "hit", hitLocation);
      onComplete?.();
    }, contactDelay);
  }

  function startHomeRunAnimation() {
    clearHomeRunAnimationTimers();
    if (runnerAnimationTimerRef.current) {
      window.clearTimeout(runnerAnimationTimerRef.current);
      runnerAnimationTimerRef.current = null;
    }
    setRunnerAnimations([]);
    commitArrivedScoredRunners();
    setHomeRunAnimating(true);
    onPlateActionLockChange(true);

    const phases: RunnerAnimation[][] = [];
    const phaseScores: RunnerSource[][] = [];
    const pushPhaseAnimation = (phaseIndex: number, animation: RunnerAnimation) => {
      if (!phases[phaseIndex]) phases[phaseIndex] = [];
      phases[phaseIndex].push(animation);
    };
    const pushPhaseScore = (phaseIndex: number, source: RunnerSource) => {
      if (!phaseScores[phaseIndex]) phaseScores[phaseIndex] = [];
      phaseScores[phaseIndex].push(source);
    };

    const homePoint = getHomePendingPoint();
    const phaseDuration = 360;
    const now = Date.now();
    const batterBase = getCurrentBatterBase();
    const isBatterRunnerAt = (base: BaseKey) => batterBase === base;

    if (state.game.runners.third && !isBatterRunnerAt("third")) {
      pushPhaseAnimation(0, {
        id: `hr-third-0-${now}`,
        source: "third",
        from: getTargetPoint("runner-third"),
        to: homePoint
      });
      pushPhaseScore(0, "third");
    }

    if (state.game.runners.second && !isBatterRunnerAt("second")) {
      pushPhaseAnimation(0, {
        id: `hr-second-0-${now}`,
        source: "second",
        from: getTargetPoint("runner-second"),
        to: getTargetPoint("runner-slot-third")
      });
      pushPhaseAnimation(1, {
        id: `hr-second-1-${now}`,
        source: "second",
        from: getTargetPoint("runner-slot-third"),
        to: homePoint
      });
      pushPhaseScore(1, "second");
    }

    if (state.game.runners.first && !isBatterRunnerAt("first")) {
      pushPhaseAnimation(0, {
        id: `hr-first-0-${now}`,
        source: "first",
        from: getTargetPoint("runner-first"),
        to: getTargetPoint("runner-slot-second")
      });
      pushPhaseAnimation(1, {
        id: `hr-first-1-${now}`,
        source: "first",
        from: getTargetPoint("runner-slot-second"),
        to: getTargetPoint("runner-slot-third")
      });
      pushPhaseAnimation(2, {
        id: `hr-first-2-${now}`,
        source: "first",
        from: getTargetPoint("runner-slot-third"),
        to: homePoint
      });
      pushPhaseScore(2, "first");
    }

    if (!batterBase) {
      pushPhaseAnimation(0, {
        id: `hr-batter-0-${now}`,
        source: "batter",
        from: getTargetPoint("runner-batter"),
        to: getTargetPoint("runner-slot-first"),
        fromBox: true
      });
      pushPhaseAnimation(1, {
        id: `hr-batter-1-${now}`,
        source: "batter",
        from: getTargetPoint("runner-slot-first"),
        to: getTargetPoint("runner-slot-second")
      });
      pushPhaseAnimation(2, {
        id: `hr-batter-2-${now}`,
        source: "batter",
        from: getTargetPoint("runner-slot-second"),
        to: getTargetPoint("runner-slot-third")
      });
      pushPhaseAnimation(3, {
        id: `hr-batter-3-${now}`,
        source: "batter",
        from: getTargetPoint("runner-slot-third"),
        to: homePoint
      });
      pushPhaseScore(3, "batter");
    } else if (batterBase === "first") {
      pushPhaseAnimation(0, {
        id: `hr-batter-1-${now}`,
        source: "batter",
        from: getTargetPoint("runner-first"),
        to: getTargetPoint("runner-slot-second")
      });
      pushPhaseAnimation(1, {
        id: `hr-batter-2-${now}`,
        source: "batter",
        from: getTargetPoint("runner-slot-second"),
        to: getTargetPoint("runner-slot-third")
      });
      pushPhaseAnimation(2, {
        id: `hr-batter-3-${now}`,
        source: "batter",
        from: getTargetPoint("runner-slot-third"),
        to: homePoint
      });
      pushPhaseScore(2, "batter");
    } else if (batterBase === "second") {
      pushPhaseAnimation(0, {
        id: `hr-batter-2-${now}`,
        source: "batter",
        from: getTargetPoint("runner-second"),
        to: getTargetPoint("runner-slot-third")
      });
      pushPhaseAnimation(1, {
        id: `hr-batter-3-${now}`,
        source: "batter",
        from: getTargetPoint("runner-slot-third"),
        to: homePoint
      });
      pushPhaseScore(1, "batter");
    } else {
      pushPhaseAnimation(0, {
        id: `hr-batter-3-${now}`,
        source: "batter",
        from: getTargetPoint("runner-third"),
        to: homePoint
      });
      pushPhaseScore(0, "batter");
    }

    const effectivePhases = phases
      .map((phase, index) => ({ phase, scores: phaseScores[index] ?? [] }))
      .filter((entry) => entry.phase?.length);
    if (!effectivePhases.length) {
      setHomeRunAnimating(false);
      onPlateActionLockChange(false);
      onLiveScorePreview();
      return;
    }

    effectivePhases.forEach(({ phase, scores }, phaseIndex) => {
      const startTimer = window.setTimeout(() => {
        setRunnerAnimations(phase);
      }, phaseIndex * phaseDuration);
      homeRunAnimationTimerRefs.current.push(startTimer);

      const endTimer = window.setTimeout(() => {
        setRunnerAnimations((current) => current.filter((animation) => !phase.some((step) => step.id === animation.id)));
        scores.forEach((source) => addScoredRunner(source, true, true, source === "batter"));
        if (phaseIndex === effectivePhases.length - 1) {
          setHomeRunAnimating(false);
          onLiveScorePreview();
          onPlateActionLockChange(false);
        }
      }, (phaseIndex + 1) * phaseDuration);
      homeRunAnimationTimerRefs.current.push(endTimer);
    });
  }

  function handleHomeRunLikePlay() {
    setAdvanceTarget(null);
    setManualAdvancePlay(null);
    onHomeRun(getInitialHitLocation());
    startHomeRunAnimation();
  }

  function getDistance(a: FieldPoint, b: FieldPoint) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function getNearestDrop(point: FieldPoint) {
    const baseTargets: { key: string; destination: RunnerDestination }[] = [
      { key: "base-first", destination: "first" },
      { key: "base-second", destination: "second" },
      { key: "base-third", destination: "third" },
      { key: "base-home", destination: "home" }
    ];
    const boxTargets: { key: string; box: BatterBox }[] = [
      { key: "batter-box-right", box: "right" },
      { key: "batter-box-left", box: "left" }
    ];
    const nearestBase = baseTargets
      .map((target) => ({ ...target, distance: getDistance(point, getTargetPoint(target.key)) }))
      .sort((a, b) => a.distance - b.distance)[0];
    const nearestBox = boxTargets
      .map((target) => ({ ...target, distance: getDistance(point, getTargetPoint(target.key)) }))
      .sort((a, b) => a.distance - b.distance)[0];

    if (nearestBox && nearestBox.distance < 72 && (!nearestBase || nearestBox.distance < nearestBase.distance)) {
      return { kind: "box" as const, box: nearestBox.box };
    }

    if (nearestBase && nearestBase.distance < 92) {
      return { kind: "base" as const, destination: nearestBase.destination, point: getTargetPoint(nearestBase.key) };
    }

    return null;
  }

  function getDecisionSubject(target: FieldTarget) {
    if (target.kind === "position") return "野手";
    const source = getDecisionRunnerSource(target);
    if (source === "batter") return "打者走者";
    if (source === "first") return "一塁走者";
    if (source === "second") return "二塁走者";
    if (source === "third") return "三塁走者";
    return "走者";
  }

  function getDecisionRunnerSource(target: FieldTarget): RunnerSource | null {
    if (target.kind === "position") return "batter";
    const destination = target.key.replace("base-", "") as RunnerDestination;
    const sourceForBase = (base: BaseKey): RunnerSource => {
      const runner = state.game.runners[base];
      return isScorebookCurrentBatterRunner(state, runner) ? "batter" : base;
    };

    if (destination === "first") return state.game.runners.first ? sourceForBase("first") : "batter";
    if (destination === "second") return state.game.runners.second ? sourceForBase("second") : state.game.runners.first ? sourceForBase("first") : "batter";
    if (destination === "third") {
      return state.game.runners.third
        ? sourceForBase("third")
        : state.game.runners.second
          ? sourceForBase("second")
          : state.game.runners.first
            ? sourceForBase("first")
            : "batter";
    }
    if (destination === "home") {
      return state.game.runners.third
        ? sourceForBase("third")
        : state.game.runners.second
          ? sourceForBase("second")
          : state.game.runners.first
            ? sourceForBase("first")
            : "batter";
    }

    return null;
  }

  function getInitialFieldingPositionNode() {
    return (
      fieldPlay.nodes.find(
        (current) => current.kind === "position" && fieldPlay.segments.some((segment) => segment.kind === "hit" && segment.toNodeId === current.id)
      ) ?? fieldPlay.nodes.find((current) => current.kind === "position")
    );
  }

  function getPreviousPositionNode(node: FieldPlayNode) {
    const incomingSegment = fieldPlay.segments.find((segment) => segment.toNodeId === node.id);
    return fieldPlay.nodes.find((current) => current.kind === "position" && current.id === incomingSegment?.fromNodeId);
  }

  function getForceOutRunnerSource(node: Pick<FieldPlayNode, "id" | "runnerId">, destination: RunnerDestination, nodes = fieldPlay.nodes): BaseKey | null {
    const atContact = preForcedAdvanceRef.current?.game.runners;
    if (!atContact) return null;
    const retiredIds: string[] = [];
    for (const prior of nodes) {
      if (prior.id === node.id) break;
      if (prior.decision === "fly-out") return null;
      if (prior.decision !== "out") continue;
      if (prior.runnerSource === "batter") return null;
      if (prior.runnerId) retiredIds.push(prior.runnerId);
    }
    return getForcedRunnerBase(atContact, destination, node.runnerId, retiredIds);
  }

  // Keep a previous call independent of later throws and advances.
  function fieldingSequence(node: FieldPlayNode) {
    if (node.touches) return node.touches;
    const index = fieldPlay.nodes.findIndex(n => n.id === node.id);
    const linked = fieldPlay.segments.some(s => s.toNodeId === node.id);
    return (linked && index >= 0 ? fieldPlay.nodes.slice(0, index) : fieldPlay.nodes)
      .filter(n => n.kind === "position").map(n => n.label);
  }

  // Automatic force advances never imply an attempt. A fielder must
  // actually take the ball to that base, or receive a throw at home.
  const contactFielder = getInitialFieldingPositionNode();
  const leadSafeFielder = hasHitPlay() && (!fieldPlay.zone || state.plate.bunt) &&
    contactFielder && /^[1-6]$/.test(contactFielder.label) && !contactFielder.decision &&
    fieldPlay.nodes.some(node => node.kind === "base" && node.decisionEnabled &&
      node.runnerSource && node.runnerSource !== "batter" && (!node.decision || node.decision === "safe") &&
      (getPreviousPositionNode(node) || (node.key === "base-home" && fieldingSequence(node).includes("2"))))
    ? contactFielder.label : undefined;
  useLayoutEffect(() => {
    if (currentBatterIsOnBase && state.plate.leadSafeFielder !== leadSafeFielder) onLeadSafeFielder(leadSafeFielder);
  }, [currentBatterIsOnBase, state.plate.leadSafeFielder, leadSafeFielder]);

  function getRunnerThrowOutResultLabel(node: FieldPlayNode) {
    if (node.runnerSource === "batter" || node.kind !== "base" || hasHitPlay()) return "";
    return formatBasePlay(fieldingSequence(node), getJudgementDestination(node), "tag");
  }

  function isFoulFlyOutNode(node: FieldPlayNode) {
    const incomingSegment = fieldPlay.segments.find((segment) => segment.toNodeId === node.id);
    const incomingNode = fieldPlay.nodes.find((current) => current.id === incomingSegment?.fromNodeId);
    const lastNode = fieldPlay.nodes[fieldPlay.nodes.length - 1];
    return incomingNode?.kind === "foul" || (node.kind === "position" && !fieldPlay.nodes.some((current) => current.id === node.id) && lastNode?.kind === "foul");
  }

  function chooseBaseError(node: FieldPlayNode) {
    const sequence = fieldingSequence(node);
    const positions = node.selfCover ? sequence.slice(-1) : sequence;
    if (positions.length >= 2 && positions[positions.length - 2] !== positions[positions.length - 1]) {
      setCallChoice({ nodeId: node.id, positions });
    } else {
      chooseDecision(node.id, "error", formatBasePlay(positions, getJudgementDestination(node), "error") || "E");
    }
  }

  function getFieldOutResultLabel(node: FieldPlayNode, nodes = fieldPlay.nodes) {
    if (node.advanceReason === "steal") return formatCaughtStealingResultLabel(fieldingSequence(node));
    if (isPitchMisplay(node.advanceReason) || node.advanceReason === "error") {
      return formatBasePlay(fieldingSequence(node), getJudgementDestination(node), "tag") || "T.O";
    }
    if (node.kind === "base" && (hasHitPlay() || droppedCause)) {
      const destination = getBaseDestinationFromKey(node.key);
      const outcome = node.runnerSource === "batter"
        ? destination === "first" ? "force" : "advance-out"
        : getForceOutRunnerSource(node, destination, nodes) ? "force" : "tag";
      return formatBasePlay(fieldingSequence(node), destination, outcome) || "アウト";
    }
    if (node.runnerSource !== "batter") return getRunnerThrowOutResultLabel(node) || "走死";
    return fieldOutResultLabels[Number(node.label)] ?? "アウト";
  }

  function getFieldFlyOutResultLabel(node: FieldPlayNode) {
    return formatFlyOutResultLabel(node.label, isFoulFlyOutNode(node)) || "アウト";
  }

  function recordBaseOut(node: FieldPlayNode, nodes: FieldPlayNode[]) {
    if (!node.runnerSource) return;
    onFieldOutDecision({
      nodeId: node.id,
      playOrder: nodes.filter(n => n.decisionEnabled).indexOf(node) + 1,
      source: node.runnerSource,
      resultLabel: getFieldOutResultLabel(node, nodes),
      runnerId: node.runnerId,
      destination: getBaseDestinationFromKey(node.key),
      flyOut: false,
      pickoff: node.pickoff === true && !hasHitPlay()
    });
  }

  function resolveAdvanceReasonForNode(node: FieldPlayNode, resolvedRunnerSource: RunnerSource, decision: "safe" | "error") {
    if (decision === "error") return "error";
    if (node.advanceReason) return node.advanceReason;
    if (manualAdvancePlay?.source === resolvedRunnerSource && manualAdvancePlay.destination === getJudgementDestination(node) && manualAdvancePlay.reason) {
      return manualAdvancePlay.reason;
    }
    return hasHitPlay() ? "hit" : "passed-ball";
  }

  function finalizeHomeRunnerIfSafe(node: FieldPlayNode) {
    const resolvedRunnerSource = getResolvedRunnerSource(node);
    if (!resolvedRunnerSource) return;

    const resolvedRunnerId = node.runnerId ?? getRunnerIdForSource(resolvedRunnerSource);
    const homeRunnerVisual = resolvedRunnerId ? scoredRunners.find((runner) => runner.id === resolvedRunnerId) : null;

    if (!homeRunnerVisual?.arrived && canRunnerBeJudgedAtDestination(resolvedRunnerSource, "home", resolvedRunnerId)) {
      onRunnerMove(resolvedRunnerSource, "home", resolveAdvanceReasonForNode(node, resolvedRunnerSource, "safe"), getInitialHitLocation());
      markScoredRunnerArrived(resolvedRunnerSource, resolvedRunnerId);
    }
    commitScoredRunner(resolvedRunnerSource, resolvedRunnerId);
    onLiveScorePreview();
  }

  // A base tap previews the throw. Resolve the runner again when the cap is
  // chosen, after any forced advance or rotation.
  function basePlayAt(destination: RunnerDestination) {
    if (thirdOut || droppedStrikePending) return null;
    const key = getBaseKeyForDestination(destination);
    const advance = [...fieldPlay.nodes].reverse().find(n => n.key === key &&
      !n.decisionEnabled && !n.decision && !isRunnerBeyondNodeBase(n) &&
      (destination === "home" || isRunnerAlreadyOnNodeBase(n)));
    if (advance?.advanceReason === "runner-interference" || advance?.advanceReason === "dropped-third-strike") return null;
    if ((droppedStrikeOut && !advance) || (destination === "first" && droppedCause)) return null;
    const pickoff = !advance && !droppedCause && state.plate.result !== "B" && !hasHitPlay() && !manualAdvancePlay && !fieldPlay.nodes.length;
    if (!advance && !pickoff && !hasHitPlay() && !droppedCause) return null;
    const source = advance?.runnerSource ?? getBaseDecisionRunnerSource(destination);
    if (!source) return null;
    const runnerId = advance?.runnerId ?? (destination === "home" ? getPendingScoredRunnerId(source) : undefined)
      ?? getRunnerIdForSource(source);
    if (isRunnerOut(source, runnerId)) return null;
    if (droppedCause && !advance && !getForceOutRunnerSource({id: "", runnerId}, destination)) return null;
    const holder = [...fieldPlay.nodes].reverse().find(n => n.kind === "position");
    // A runner breaking for the next base after a pickoff does not start a
    // fresh throw from the catcher. Preserve the actual first thrower.
    const earlierPickoff = fieldPlay.nodes.find(n => n.pickoff);
    const fromPitch = earlierPickoff ? earlierPickoff.touches?.[0] === "2"
      : liveCountPending || isPitchMisplay(advance?.advanceReason) || advance?.advanceReason === "steal";
    return { source, runnerId, advance, pickoff, holder, start: fromPitch ? "2" : "1" } as const;
  }

  function throwToBase(destination: RunnerDestination, play: NonNullable<ReturnType<typeof basePlayAt>>): FieldPlaySegment {
    const { holder, start } = play;
    const key = getBaseKeyForDestination(destination);
    return {
      id: `${key}-throw-${fieldPlay.segments.length}`, kind: "throw",
      fromNodeId: holder?.id ?? null, toNodeId: key,
      from: holder ? getNodeDisplayPoint(holder) : getTargetPoint(`position-${start}`),
      to: getTargetPoint(key)
    };
  }

  function discardThrowPreview() {
    // The visual cursor may have passed the uncommitted arrow.
    setNextThrowIndex(i => Math.min(i, fieldPlay.segments.length));
  }

  function coverBase(destination: RunnerDestination, cap?: FieldTarget) {
    const base = getBaseTargetForDestination(destination);
    const play = basePlayAt(destination);
    if (!base || !play) return;
    const { source, runnerId, advance, pickoff, holder, start } = play;
    const lastNode = fieldPlay.nodes[fieldPlay.nodes.length - 1];
    if (!cap) {
      if (pendingCover === destination) return;
      if (pendingCover) discardThrowPreview();
      // Repeated taps on the displayed fielder must not duplicate a call.
      if (lastNode?.key === base.key && lastNode.decisionEnabled &&
          (runnerId ? lastNode.runnerId === runnerId : lastNode.runnerSource === source)) {
        setFieldSelection(base.key);
        activateFieldDecisionNode(lastNode.id);
        return;
      }
      onFieldPlayStarted();
      setContactFlight(false);
      setFieldSelection(`cover-${destination}`);
      return;
    }

    const bag = getFieldPlayTargetPoint(base);
    const nodes = fieldPlay.nodes.filter(n => n !== advance);
    const fielders = nodes.filter(n => n.kind === "position");
    const previous = [...fielders].reverse().find(n => n.label === cap.label);
    const origin = getFieldPlayTargetPoint(cap);
    const moveFrom = previous ? getNodeDisplayPoint(previous) : origin;
    const sender = holder?.label ?? start;
    const self = sender === cap.label;
    const id = `${base.key}-${Date.now()}-${nodes.length}`;
    const receiver: FieldPlayNode = self && holder
      ? { ...holder, displayPoint: bag, showPositionTrail: true }
      : { ...cap, id: id + "-cap", point: origin, displayPoint: bag, showPositionTrail: true,
          runnerSource: null, subject: "", decisionEnabled: false };
    // After a misplay the next tag starts a fresh chain with the fielder
    // recovering the ball. Keep all touches for a double or triple play.
    const priorError = advance?.advanceReason === "error"
      ? [...nodes].reverse().find(n => n.kind === "base" && n.decision === "error") : undefined;
    const recovery = priorError && getPreviousPositionNode(priorError);
    const involved = recovery ? fielders.slice(fielders.indexOf(recovery)) : fielders;
    const touches = coverSequence(involved.map(n => n.label), cap.label,
      hasHitPlay() || priorError ? undefined : start);
    const call: FieldPlayNode = {
      ...base, id, point: bag, subject: getRunnerSubject(source, runnerId),
      runnerSource: source, runnerId, pickoff, touches, selfCover: self, advanceReason: advance?.advanceReason,
      decisionEnabled: true, bubbleOpen: false
    };
    const segments = [...fieldPlay.segments];
    if (!self) {
      // Reuse the preview's key and animation progress. A self-cover only
      // appends the run, replacing the preview without recording a throw.
      segments.push({ ...throwToBase(destination, play), toNodeId: receiver.id, to: bag });
    }
    segments.push({
      id: id + "-cover", kind: "run", fromNodeId: receiver.id, toNodeId: id,
      from: moveFrom, to: bag
    });
    if (self && holder) nodes[nodes.indexOf(holder)] = receiver;
    else nodes.push(receiver);
    nodes.push(call);
    // A standalone pickoff has nothing to save until an out, error or
    // advance. A catcher's throw can still leave a real pitch to confirm.
    setFieldSelection(pickoff && !liveCountPending ? `pickoff-${destination}` : base.key);
    setAdvanceTarget(null);
    setContactFlight(false);
    setFieldPlay({ ...fieldPlay, nodes, segments, activeNodeId: null, ballNodeId: receiver.id });
    // Record the return throw even if the runner beats it and no call is tapped.
    const catchNode = getInitialFieldingPositionNode();
    if (source !== "batter" && touches.length > 1 && catchNode?.decision === "fly-out") {
      onFlyThrow(catchNode.id);
    }
    if (destination === "home") onLiveScorePreview();
    if (destination === "home" && !getPendingHomeRunnerSource() && !isPendingHitAdvance(source, destination)) {
      addScoredRunner(source, false, false, source === "batter");
    }
    startPositionCoverAnimation(receiver.id, moveFrom, bag, () => activateFieldDecisionNode(id));
  }

  function handleFieldTarget(target: FieldTarget) {
    if (homeRunAnimating || homeRunPlayLocked || deadBallPending || thirdOut || droppedStrikePending) return;
    const lastNode = fieldPlay.nodes[fieldPlay.nodes.length - 1];
    if (lastNode?.advanceReason === "runner-interference" && !pendingCover && target.kind !== "base") return;
    if (pendingInfield && target.kind !== "position") return;
    if (awaitingPickup) {
      if (target.kind === "position" && !target.marker) pickUpBall(zoneStart, target);
      return;
    }
    if (target.kind === "base") {
      if (lastNode?.kind !== "foul" && !advanceTarget && !runnerDrag) {
        coverBase(getBaseDestinationFromKey(target.key));
      }
      return;
    }
    if (coverTarget) {
      if (target.kind === "position" && !target.marker) coverBase(coverTarget, target);
      return;
    }
    const isPendingFoulCatch = lastNode?.kind === "foul" && target.kind === "position";
    const pitchThrowStart = (isPitchMisplay(manualAdvancePlay?.reason) || manualAdvancePlay?.reason === "steal") && !fieldPlay.ballNodeId;
    const currentBallHolderNode = pitchThrowStart ? null : getCurrentBallHolderNode();
    if (target.kind === "position") {
      // A base touch leaves the ball with the covering fielder. Tapping
      // the faded cap at their old position isn't another throw.
      const fielder = lastNode?.kind === "position" ? lastNode : currentBallHolderNode;
      if (fielder?.kind === "position" && target.label === fielder.label) return;
    }
    if (lastNode?.kind === "foul" && target.kind !== "position") return;

    const fieldHitModeActive = hasHitPlay();
    const runnerAdvanceModeActive = Boolean(runnerDrag || advanceTarget || manualAdvancePlay);
    const runnerFieldSequenceActive = !fieldHitModeActive && (runnerAdvanceModeActive || Boolean(lastNode));

    if (liveCountPending && (target.kind === "foul" || target.key.endsWith("-over") || !runnerFieldSequenceActive)) return;

    if (target.kind === "foul") {
      const canStartFoulPlay =
        !lastNode && !runnerDrag && !advanceTarget && !manualAdvancePlay && !pitchAdvanceRequest && !Boolean(state.plate.result);
      if (!canStartFoulPlay || !onFieldFoulStart()) {
        return;
      }
    }

    const targetPoint = getFieldPlayTargetPoint(target);
    const homePoint = getTargetPoint("base-home");
    const initialThrowPoint = getTargetPoint(liveCountPending || pitchThrowStart ? "position-2" : "position-1");
    const shouldAutoAdvanceBatterOnHit = !fieldPlay.nodes.length && target.kind === "position" && !runnerAdvanceModeActive;
    const shouldDelayHomeRunDecisionBubble = shouldAutoAdvanceBatterOnHit && target.kind === "position" && target.key.endsWith("-over");
    const runnerSource = isPendingFoulCatch || shouldAutoAdvanceBatterOnHit ? "batter" : null;
    const createdNodeId = `${target.key}-${Date.now()}-${fieldPlay.nodes.length}`;
    const foulCatchAnimationFrom =
      isPendingFoulCatch && target.kind === "position"
        ? getTargetPoint(`position-${target.label}` as keyof typeof FIELD_IMAGE_POINTS)
        : null;
    const foulCatchAnimationTo = isPendingFoulCatch ? lastNode?.point ?? null : null;
    const nodeRunnerId = target.runnerId ?? getRunnerIdForSource(runnerSource);
    setFieldSelection(target.key);
    setAdvanceTarget(null);
    const pickupPoint = pendingInfield && landingPoint(pendingInfield);
    const bunt = pendingInfield?.kind === "bt";
    // The ball has already reached the infield spot. Only move the fielder now.
    const animateContact = !pickupPoint && (shouldAutoAdvanceBatterOnHit || target.kind === "foul")
      && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setContactFlight(animateContact);
    onFieldPlayStarted(shouldAutoAdvanceBatterOnHit, bunt);
    if (pickupPoint) startPositionCoverAnimation(createdNodeId, targetPoint, pickupPoint);
    if (shouldAutoAdvanceBatterOnHit) {
      // Replay a changed catch decision from contact, counting the pitch only once.
      preForcedAdvanceRef.current = { ...state, plate: { ...addDelivery(state), ...(bunt && {bunt:true}) }, game: { ...state.game, gameStarted: true } };
      const initialHitLocation = target.kind === "position" && target.key.endsWith("-over") ? `${target.label}+` : target.label;
      // Picking a fielder replaces the over marker before the runner may reach first.
      startForcedHitAdvanceAnimation(initialHitLocation, animateContact ? HIT_START_MS : 0,
        shouldDelayHomeRunDecisionBubble ? () => activateFieldDecisionNode(createdNodeId, target.key) : undefined);
    }

    setFieldPlay((current) => {
      const lastNode = current.nodes[current.nodes.length - 1];
      const isFirstTarget = !lastNode;
      const isInitialHit = isFirstTarget && (target.kind === "position" || target.kind === "foul");
      const currentFoulCatchMode = lastNode?.kind === "foul" && target.kind === "position";
      const lastNodeIsBallHolder = Boolean(lastNode && currentBallHolderNode && lastNode.id === currentBallHolderNode.id);
      const shouldUseInitialThrowFromPendingBase = target.kind === "position" && lastNode?.kind === "base" && !lastNodeIsBallHolder;
      const ballHolderNodeForSegment =
        shouldUseInitialThrowFromPendingBase && currentBallHolderNode && currentBallHolderNode.id !== lastNode?.id ? currentBallHolderNode : null;
      const shouldUseBallHolderFromPendingBase = Boolean(ballHolderNodeForSegment);
      const segmentSourceNodeId = shouldUseBallHolderFromPendingBase
        ? ballHolderNodeForSegment?.id ?? null
        : shouldUseInitialThrowFromPendingBase
          ? null
          : lastNode?.id ?? null;
      const segmentSourcePoint = shouldUseBallHolderFromPendingBase
        ? getNodeActionPoint(ballHolderNodeForSegment!)
        : shouldUseInitialThrowFromPendingBase
          ? initialThrowPoint
          : lastNode
            ? getNodeActionPoint(lastNode)
            : isInitialHit
              ? homePoint
              : initialThrowPoint;
      const segmentKind =
        isInitialHit ? "hit" : currentFoulCatchMode ? "run" : "throw";
      const node: FieldPlayNode = {
        ...target,
        id: createdNodeId,
        point: targetPoint,
        subject: isInitialHit ? (target.kind === "foul" ? "\u30d5\u30a1\u30fc\u30eb" : "\u6253\u7403") : currentFoulCatchMode ? "\u30d5\u30e9\u30a4" : getRunnerSubject(runnerSource, nodeRunnerId),
        runnerSource,
        runnerId: nodeRunnerId,
        ...(currentFoulCatchMode ? { decision: "fly-out" as FieldDecision } : {}),
        decisionEnabled:
          (isInitialHit && target.kind === "position") ||
          currentFoulCatchMode,
        ...(shouldDelayHomeRunDecisionBubble ? { bubbleOpen: false } : {}),
        ...(pickupPoint && { displayPoint:pickupPoint, pickupPoint, showPositionTrail:true }),
        ...(currentFoulCatchMode ? { displayPoint: lastNode?.point, showPositionTrail: true } : {})
      };

      return {
        zone: current.zone ?? target.marker,
        activeNodeId: shouldDelayHomeRunDecisionBubble ? null : node.id,
        ballNodeId: segmentKind === "throw" || segmentKind === "hit" ? node.id : current.ballNodeId,
        nodes: [...current.nodes, node],
        segments: [
          ...current.segments,
          {
            id: `segment-${Date.now()}-${current.segments.length}`,
            fromNodeId: segmentSourceNodeId,
            toNodeId: node.id,
            from: segmentSourcePoint,
            to: pickupPoint ?? targetPoint,
            kind: segmentKind
          }
        ]
      };
    });

    if (isPendingFoulCatch && foulCatchAnimationFrom && foulCatchAnimationTo) {
      startPositionCoverAnimation(createdNodeId, foulCatchAnimationFrom, foulCatchAnimationTo);
      if (runnerAnimationTimerRef.current) {
        window.clearTimeout(runnerAnimationTimerRef.current);
        runnerAnimationTimerRef.current = null;
      }
      setRunnerAnimations([]);
      onFieldOutDecision({
        nodeId: createdNodeId,
        source: "batter",
        flyOut: true,
        resultLabel: getFieldFlyOutResultLabel({
          ...target,
          id: createdNodeId,
          point: targetPoint,
          subject: "\u30d5\u30e9\u30a4",
          runnerSource: "batter",
          decision: "fly-out",
          decisionEnabled: true
        } as FieldPlayNode),
        runnerId: getRunnerIdForSource("batter")
      });
    }

  }

  function chooseDecision(nodeId: string, decision: FieldDecision, errorLabel?: string) {
    if (thirdOut && (decision === "out" || decision === "fly-out")) return;
    const decidedNode = fieldPlay.nodes.find((node) => node.id === nodeId);
    if (!decidedNode || (decidedNode.decision === decision && decidedNode.throwErrorLabel === errorLabel)) return;
    const isInitialHitErrorDecision = decision === "error" && Boolean(decidedNode && isInitialHitDecisionNode(decidedNode));
    const isHomeRunDecision = decision === "home-run" && Boolean(decidedNode && isHomeRunDecisionNode(decidedNode));
    if (decidedNode?.kind !== "base" && decision !== "fly-out" && !isInitialHitErrorDecision && !isHomeRunDecision) return;
    if (decidedNode?.kind === "base" && !decidedNode.decisionEnabled) return;
    setContactFlight(false);

    if (isHomeRunDecision && decidedNode) {
      setFieldPlay((current) => ({
        ...current,
        activeNodeId: nodeId,
        nodes: current.nodes.map((node) => (node.id === nodeId ? { ...node, decision: "home-run" as FieldDecision } : node))
      }));
      handleHomeRunLikePlay();
      return;
    }

    const resolvedRunnerSource = decidedNode ? getResolvedRunnerSource(decidedNode) : null;
    const resolvedRunnerId = decidedNode?.runnerId ?? getRunnerIdForSource(resolvedRunnerSource);
    if (decidedNode?.kind === "base" && !canRunnerBeJudgedAtDestination(resolvedRunnerSource, getJudgementDestination(decidedNode), resolvedRunnerId)) {
      return;
    }
    const snapshot = beforeThrowErrors.current.get(nodeId);
    const beforeError = snapshot && undoThrowError(state, snapshot, getJudgementDestination(decidedNode),
      resolvedRunnerId, hasHitPlay() && !fieldPlay.nodes.some(n => n.id !== nodeId && n.decision === "error"));
    if (beforeError) {
      onRestorePlay(beforeError);
      beforeThrowErrors.current.delete(nodeId);
    }
    if (decidedNode.pickoff) {
      setFieldSelection(decision === "safe" && !liveCountPending
        ? `pickoff-${getJudgementDestination(decidedNode)}` : decidedNode.key);
    }
    // The cap has already moved. Changing the call must not replay the
    // movement or pull that fielder back from a later play.
    const updated = { ...decidedNode, decision, throwErrorLabel: errorLabel,
      runnerSource: resolvedRunnerSource, runnerId: resolvedRunnerId };
    const nodes = fieldPlay.nodes.map(node => node.id === nodeId ? updated : node);
    setFieldPlay(current => ({ ...current, activeNodeId: nodeId, nodes }));
    // Retiring a trailing runner can turn a later force into a tag (or vice versa).
    if (decidedNode.kind === "base" && hasHitPlay() && (decidedNode.decision === "out" || decision === "out")) {
      for (const later of nodes.slice(nodes.indexOf(updated) + 1)) {
        if (later.decision === "out" && getFieldOutResultLabel(later) !== getFieldOutResultLabel(later, nodes)) {
          recordBaseOut(later, nodes);
        }
      }
    }

    if (decision === "fly-out" && resolvedRunnerSource) {
      if (resolvedRunnerSource === "batter" && runnerAnimationTimerRef.current) {
        window.clearTimeout(runnerAnimationTimerRef.current);
        runnerAnimationTimerRef.current = null;
        setRunnerAnimations([]);
      }
      if (isInitialHitDecisionNode(decidedNode) && preForcedAdvanceRef.current) {
        onRestorePlay(preForcedAdvanceRef.current);
        setScoredRunners([]);
      }
      onFieldOutDecision({
        nodeId: decidedNode.id,
        source: resolvedRunnerSource,
        resultLabel: getFieldFlyOutResultLabel({ ...decidedNode, runnerSource: resolvedRunnerSource }),
        runnerId: resolvedRunnerId,
        flyOut: true
      });
      return;
    }

    if (decision === "out" && resolvedRunnerSource) {
      if (resolvedRunnerSource === "batter" && runnerAnimationTimerRef.current) {
        window.clearTimeout(runnerAnimationTimerRef.current);
        runnerAnimationTimerRef.current = null;
        setRunnerAnimations([]);
      }
      setManualAdvancePlay(null);
      recordBaseOut(updated, nodes);
      return;
    }

    if (decision === "error" && isInitialHitErrorDecision) {
      if (runnerAnimationTimerRef.current) {
        window.clearTimeout(runnerAnimationTimerRef.current);
        runnerAnimationTimerRef.current = null;
      }
      setRunnerAnimations([]);
      onFieldDecisionCleared(nodeId, "error");
      onInitialFieldErrorDecision(decidedNode.label, fieldPlay.zone?.location);
      return;
    }

    const atHome = getJudgementDestination(decidedNode) === "home";
    onFieldDecisionCleared(nodeId, decision === "safe" || decision === "error" ? decision : undefined,
      atHome ? resolvedRunnerId ?? undefined : undefined);

    if ((decision === "safe" || decision === "error") && resolvedRunnerSource) {
      const destination = decidedNode.kind === "base" ? getBaseDestinationFromKey(decidedNode.key) : getClosestBaseDestination(decidedNode.point);
      const currentRunnerLocation = getRunnerCurrentLocation(resolvedRunnerSource, resolvedRunnerId);
      const homeRunnerVisual =
        destination === "home" && resolvedRunnerId
          ? scoredRunners.find((runner) => runner.id === resolvedRunnerId)
          : null;
      // A quick call can beat the end of the hit animation. Settle that
      // advance once, so the call amends the arrival instead of moving twice.
      const arriving = isPendingHitAdvance(resolvedRunnerSource, destination);
      let arrivalState = beforeError ?? state;
      if (arriving) {
        window.clearTimeout(runnerAnimationTimerRef.current!);
        runnerAnimationTimerRef.current = null;
        setRunnerAnimations([]);
        if (forcedBases.includes("third")) addScoredRunner("third", false, true);
        arrivalState = advanceRunner(state, "batter", "hit", getInitialHitLocation());
        onRestorePlay(arrivalState);
      }
      const runnerAlreadyThere = arriving ||
        (destination === "home" ? Boolean(homeRunnerVisual?.arrived) : currentRunnerLocation === destination);
      // A pickoff or a successful steal only uses the error on a later, manual advance.
      const throwErrorResultLabel = isPitchMisplay(decidedNode.advanceReason) || hasHitPlay() ||
        (droppedCause && !decidedNode.advanceReason) ? errorLabel : undefined;
      // The call is safe at this base. Only a later drag can add another leg.
      if (runnerAlreadyThere && throwErrorResultLabel) {
        beforeThrowErrors.current.set(nodeId, arrivalState);
        onThrowErrorDecision(throwErrorResultLabel, destination, resolvedRunnerSource === "batter" ? undefined : resolvedRunnerId);
      } else if (!runnerAlreadyThere) {
        if (destination === "home") addScoredRunner(resolvedRunnerSource, false, false, resolvedRunnerSource === "batter");
        onRunnerMove(
          resolvedRunnerSource,
          destination,
          resolveAdvanceReasonForNode(decidedNode, resolvedRunnerSource, decision),
          getInitialHitLocation(),
          throwErrorResultLabel
        );
        if (destination === "home") markScoredRunnerArrived(resolvedRunnerSource, resolvedRunnerId);
      }
      if (destination === "home") {
        commitScoredRunner(resolvedRunnerSource, resolvedRunnerId);
        onLiveScorePreview();
      }
      setManualAdvancePlay(null);
    }
  }

  function pickoffErrorLabel(node: FieldPlayNode) {
    return node.throwErrorLabel ?? (getRunnerThrowOutResultLabel(node).replace(/ T\.O$/, "") + "E");
  }

  function getAdvanceTitle(source: RunnerSource, destination: RunnerDestination) {
    if (source === "batter") return destination === "first" ? "打者走者" : "打者";
    if (source === "first") return "一塁走者";
    if (source === "second") return "二塁走者";
    return "三塁走者";
  }

  function advanceChoice(reason: AdvanceReason): AdvanceChoice {
    return { reason, label: reason === "error" ? "エラー" : advanceReasonLabels[reason] };
  }
  function runnerReasons(source: BaseKey, destination: RunnerDestination, priorCall?: FieldPlayNode) {
    return runnerAdvanceReasons(state, source, destination, {
      livePitch: liveCountPending,
      pickoff: fieldPlay.nodes.some(n => n.pickoff),
      errorAtBase: Boolean(pickoffError) || priorCall?.decision === "error",
      throwAtBase: priorCall?.decisionEnabled,
      otherError: droppedStrikeError || Boolean(lastBaseError && lastBaseError.runnerId !== state.game.runners[source]?.id)
    });
  }

  function openAdvanceTarget(source: RunnerSource, droppedAt: RunnerDestination) {
    // After a walk the batter is already a runner. Keep their identity for
    // a later tag while looking up the menu at the awarded bag.
    const from = source === "batter" ? getCurrentBatterBase() : source;
    const destination = from ? droppedAt : "first";
    const title = getAdvanceTitle(source, destination);
    const choices: AdvanceChoice[] = [];
    if (!from) {
      if (canUseDroppedThirdStrike(state)) choices.push(advanceChoice("dropped-third-strike"));
      choices.push(advanceChoice("catcher-interference"));
      if (droppedAt === "first" && !needsPlateConfirm) choices.push(advanceChoice("intentional-walk"));
    } else {
      const priorCall = [...fieldPlay.nodes].reverse().find(n =>
        n.key === getBaseKeyForDestination(from) && n.runnerId === state.game.runners[from]?.id);
      const reasons = runnerReasons(from, destination, priorCall);
      if (!reasons.length) return;
      // A long drag before a pitch is not by itself evidence of obstruction.
      if (reasons.length === 1 && reasons[0] !== "runner-interference") {
        const previous = state.game.runners[from]?.scoreAdvances.find(a => a.destination === from && a.playGroup === getCurrentAdvancePlayGroup(state));
        const errorLabel = pickoffError && (!previous || priorCall?.decision === "error") ? pickoffErrorLabel(pickoffError)
          : priorCall?.advanceReason === "steal" ? priorCall.throwErrorLabel : undefined;
        applyAdvance(source, destination, reasons[0], errorLabel);
        return;
      }
      choices.push(...reasons.map(advanceChoice));
    }

    if (advanceTargetTimerRef.current) {
      window.clearTimeout(advanceTargetTimerRef.current);
      advanceTargetTimerRef.current = null;
    }

    setManualAdvancePlay({ source, destination });
    const previewStarted = previewForcedAdvanceFlow(source, destination);
    if (!previewStarted) {
      ensureManualAdvanceBaseNode(source, destination);
      setAdvanceTarget({ source, destination, title, choices });
      return;
    }

    advanceTargetTimerRef.current = window.setTimeout(() => {
      advanceTargetTimerRef.current = null;
      setAdvanceTarget({ source, destination, title, choices });
    }, 360);
  }

  function chooseAdvance(reason: AdvanceReason) {
    if (!advanceTarget?.choices.some(choice => choice.reason === reason)) return;
    if (reason === "passed-ball") {
      // One pitch has one cause, even when several runners advance.
      const group = getCurrentAdvancePlayGroup(state);
      const runners = [...Object.values(state.game.runners), ...(state.plate.scoringRunners ?? [])];
      const prior = runners.flatMap(r => r?.scoreAdvances ?? []).find(a =>
        a.playGroup === group && (isPitchMisplay(a.reason) || a.passedBallError));
      if (prior) {
        const wild = prior.reason === "wild-pitch" || prior.passedBallError === "WP";
        applyAdvance(advanceTarget.source, advanceTarget.destination, wild ? "wild-pitch" : "passed-ball");
        return;
      }
      if (droppedCause === "PB" || droppedCause === "WP") {
        applyAdvance(advanceTarget.source, advanceTarget.destination, droppedCause === "WP" ? "wild-pitch" : "passed-ball");
        return;
      }
      setFieldSelection("pitch-cause");
      return;
    }
    const errorLabel = lastBaseError?.throwErrorLabel ?? (droppedStrikeError ? droppedCause : undefined);
    applyAdvance(advanceTarget.source, advanceTarget.destination, reason, reason === "error" ? errorLabel : undefined);
  }

  function applyAdvance(source: RunnerSource, destination: RunnerDestination, reason: AdvanceReason, errorLabel?: string) {
    if (advanceTargetTimerRef.current) {
      window.clearTimeout(advanceTargetTimerRef.current);
      advanceTargetTimerRef.current = null;
    }

    const liveAdvance = reason === "steal" || isPitchMisplay(reason) || reason === "error";
    setManualAdvancePlay(liveAdvance ? { source, destination, reason } : null);

    if (liveAdvance) {
      // Keep a separate runner identity at every bag, including double steals.
      for (const step of getForcedAdvanceSteps(source, destination, reason)) {
        ensureManualAdvanceBaseNode(step.source, step.destination, step.advanceReason);
        if (step.destination === "home") addScoredRunner(step.source, false, true, step.source === "batter");
      }
    } else {
      ensureManualAdvanceBaseNode(source, destination, reason);
      if (source === "batter" && previewBases.includes("third")) addScoredRunner("third", true);
      if (destination === "home") addScoredRunner(source, true, true, source === "batter");
    }

    onRunnerMove(source, destination, reason, undefined, errorLabel);
    if (reason === "balk" && source !== "third" && state.game.runners.third) addScoredRunner("third");
    if (reason === "error" || reason === "balk") onLiveScorePreview();
    setAdvanceTarget(null);
  }

  function startRunnerDrag(source: RunnerSource, event: PointerEvent<HTMLButtonElement>) {
    if (homeRunAnimating || droppedStrikePending) return;
    if (homeRunPlayLocked || pendingInfield || pendingCover) return;
    if (deadBallPending) return;
    if (fieldPlay.nodes[0]?.kind === "foul" && !fieldPlay.nodes.some(n => n.decision === "fly-out")) return;
    if (isRunnerOut(source)) return;
    if (source === "batter" && !currentBatterIsOnBase && needsPlateConfirm && !canRunOnThirdStrike) return;
    // A two-out strikeout can still turn into a dropped third strike.
    // A run may be entered after a tag if it crossed home before the tag.
    if (thirdOut && !(source === "batter" && canRunOnThirdStrike)) {
      const third = [...fieldPlay.nodes].reverse().find(n => n.decision === "out" || n.decision === "fly-out");
      if (!third || third.decision === "fly-out" || droppedStrikeOut ||
          (third.runnerSource === "batter" && third.key === "base-first") ||
          getForceOutRunnerSource(third, getJudgementDestination(third))) return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (advanceTargetTimerRef.current) {
      window.clearTimeout(advanceTargetTimerRef.current);
      advanceTargetTimerRef.current = null;
    }
    if (fieldSelection === "pitch-cause") setFieldSelection(null);
    setAdvanceTarget(null);
    setManualAdvancePlay(null);
    setRunnerDrag({
      source,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY
    });
  }

  function dismissOpenBubbles() {
    if (pendingCover) {
      // A tap off the play cancels only the target. Keep a pitch or a
      // runner advance that was entered before it.
      if (fieldPlay.nodes.length || liveCountPending) {
        discardThrowPreview();
        setFieldSelection(null);
      }
      return;
    }
    if (fieldSelection === "pitch-cause") setFieldSelection(null);
    const pendingHomeSafeNodes = fieldPlay.nodes.filter(
      (node) => node.kind === "base" && getBaseDestinationFromKey(node.key) === "home" && node.decisionEnabled && node.bubbleOpen && !node.decision
    );

    pendingHomeSafeNodes.forEach((node) => finalizeHomeRunnerIfSafe(node));
    if (advanceTargetTimerRef.current) {
      window.clearTimeout(advanceTargetTimerRef.current);
      advanceTargetTimerRef.current = null;
    }
    setAdvanceTarget(null);
    setManualAdvancePlay(null);
    setFieldPlay((current) => ({
      ...current,
      activeNodeId: null,
      nodes: current.nodes.map((node) => (!node.decision ? { ...node, bubbleOpen: false } : node))
    }));
  }

  function clearBattedBallDecision(node: FieldPlayNode) {
    if (!node.decision) return;
    onFieldDecisionCleared(node.id, "safe");
    if (isFoulCatchNode(node)) {
      if (practiceFoulCatch) {
        // Keep the fielder visible so the learner can reselect the out.
        setFieldPlay(current => ({
          ...current, activeNodeId: node.id,
          nodes: current.nodes.map(n => n.id === node.id ? { ...n, decision: undefined } : n)
        }));
        return;
      }
      const foul = fieldPlay.nodes[0];
      setNextThrowIndex(0);
      setFieldPlay(current => ({
        ...current, nodes: [foul], segments: current.segments.slice(0, 1),
        activeNodeId: foul.id, ballNodeId: foul.id
      }));
      setFieldSelection(foul.key);
      return;
    }
    const contact = preForcedAdvanceRef.current;
    if (!contact) return;
    onRestorePlay(advanceRunner(contact, "batter", "hit", getInitialHitLocation()));
    if (contact.game.runners.first && contact.game.runners.second && contact.game.runners.third) {
      addScoredRunner("third", false, true);
    }
    setFieldPlay(current => ({
      ...current, activeNodeId: node.id,
      nodes: current.nodes.map(n => n.id === node.id ? { ...n, decision: undefined } : n)
    }));
  }

  function bubbleVerdict(node: FieldPlayNode) {
    if (node.decision === "out" || node.decision === "fly-out") return "アウト";
    if (node.kind === "foul") return "";
    if (node.decision === "error") return "エラー";
    return "";
  }

  function renderCallChoice(id: string) {
    if (!callChoice || callChoice.nodeId !== id) return null;
    return <CallChoice choice={callChoice} close={() => setCallChoice(null)}
        onPitch={cause => { onDroppedCause(cause); setCallChoice(null); }}
        onError={side => {
          const {nodeId, positions} = callChoice;
          setCallChoice(null);
          if (nodeId === DROPPED_STRIKE_CALL) {
            onDroppedCause(side === "throw-error" ? "2E-3" : "2-3E");
            return;
          }
          const node = fieldPlay.nodes.find(n => n.id === nodeId);
          if (node) chooseDecision(nodeId, "error", formatBasePlay(positions, getJudgementDestination(node), side));
        }}/>;
  }

  function renderDecisionButtons(node: FieldPlayNode) {
    if (isHomeRunDecisionNode(node)) {
      return (
        <button className={node.decision === "home-run" ? "selected" : ""} type="button" onClick={() => chooseDecision(node.id, "home-run")}>
          ホームラン
        </button>
      );
    }

    // Tap a selected call again to return to the unmarked play.
    const foul = isFoulCatchNode(node);
    const battedBall = isInitialHitDecisionNode(node) || foul;
    const out = battedBall ? "fly-out" : "out";
    function select(decision: FieldDecision) {
      if (node.decision === decision) {
        if (battedBall) clearBattedBallDecision(node);
        else chooseDecision(node.id, "safe");
      } else if (decision === "error" && !battedBall) chooseBaseError(node);
      else chooseDecision(node.id, decision);
    }
    return (
      <>
        {(!thirdOut || node.decision === out) && <button type="button" aria-pressed={node.decision === out}
          className={node.decision === out ? "selected danger-text" : "danger-text"}
          onClick={() => select(out)}>アウト</button>}
        {!foul && <button type="button" aria-pressed={node.decision === "error"}
          className={node.decision === "error" ? "selected error-text" : "error-text"}
          onClick={() => select("error")}>エラー</button>}
      </>
    );
  }

  const decisionBubbles = pendingCover ? [] : getDecisionBubbleEntries();
  const hasActiveBubble = decisionBubbles.some(({ node }) => node.id === fieldPlay.activeNodeId);
  const droppedStrikeCall = droppedStrikeAtFirst && (droppedStrikePending || !fieldPlay.nodes.some(n => n.decisionEnabled));
  const draggingBatter = runnerDrag?.source === "batter" && !currentBatterIsOnBase;
  // A tap or a horizontal drag changes batting sides. First base is up the field.
  const keepBat = draggingBatter && runnerDrag.y >= runnerDrag.startY - 8;
  const pendingPlay = pendingCover && basePlayAt(pendingCover);
  const previewThrow = pendingPlay && throwToBase(pendingCover, pendingPlay);
  const forcePlay = pendingPlay && pendingCover && (
    (pendingCover === "first" && pendingPlay.source === "batter") ||
    getForceOutRunnerSource({ id: "", runnerId: pendingPlay.runnerId }, pendingCover)
  );
  const hint = !practicing && !balkPending && fieldHint({
    cover: pendingPlay ? (forcePlay ? "force" : "tag") : undefined,
    needsPlateConfirm, thirdOut, canRunOnThirdStrike, droppedStrikeCall: droppedStrikePending,
    hasRunners: Object.values(state.game.runners).some(runner => runner && !isScorebookCurrentBatterRunner(state, runner)),
    runnerDrag: !runnerDrag ? undefined : draggingBatter ? "box" : "runner",
    choosingAdvance: Boolean(advanceTarget),
    pitchAdvancing: Boolean(pitchAdvanceRequest), deadBall: deadBallPending,
    homeRunAnimating, homeRun: homeRunPlayLocked,
    pendingBunt: pendingInfield?.kind === "bt", awaitingPickup: awaitingPickup || Boolean(pendingInfield),
    outfieldCircle: fieldPlay.zone?.kind === "landing",
    homeRunOffered: decisionBubbles.some(({node}) => isHomeRunDecisionNode(node)),
    first: zoneStart,
    // A throw after an advance replaces the pending call at the bag.
    last: stealCover ? last : fieldPlay.nodes.find(n => n.kind === "base" && n.id === fieldPlay.activeNodeId) ?? last,
    // A retired runner may already have given the base to a teammate.
    // Removing that bubble must not bring back the initial catch prompt.
    baseCalls: fieldPlay.nodes.filter(n => n.kind === "base" &&
      (n.decision === "out" || decisionBubbles.some(({node}) => node.id === n.id)))
  });

  const iconScale = fieldArtBox?.iconScale ?? 1;
  const firstSegment = fieldPlay.segments[0];
  const flightTarget = contactFlight && fieldArtBox
    ? pendingInfield ? landingPoint(pendingInfield)
      : firstSegment?.kind === "hit" && fieldPlay.segments.length === 1 ? firstSegment.to : null
    : null;
  // Keep the 32px cap and loose ball inside the backstop on short screens.
  // The held ball needs 10px for its offset plus its radius. Only adjust
  // the artwork, leaving touch targets and recorded play points alone.
  function insideBackstop(point: FieldPoint, clearance = 16) {
    const space = clearance * iconScale;
    return fieldArtBox && point.y > fieldArtBox.height - space
      ? { ...point, y: fieldArtBox.height - space }
      : point;
  }

  // A ball that went through an infielder is picked up, not thrown.
  function isOutfieldRecovery(segment: FieldPlaySegment) {
    const source = fieldPlay.nodes.find(n => n.id === segment.fromNodeId);
    return source?.decision === "error" && isInitialHitNode(source) &&
      /^[1-6]$/.test(source.label) && fieldPlay.nodes.some(n =>
        n.id === segment.toNodeId && n.kind === "position" && !n.displayPoint && /^[789]$/.test(n.label));
  }

  const visibleSegments = previewThrow ? [...fieldPlay.segments, previewThrow] : fieldPlay.segments;
  const throwIndex = visibleSegments.findIndex((s, i) =>
    i >= nextThrowIndex && s.kind === "throw" && !isOutfieldRecovery(s));
  const completedSegments = throwIndex < 0 ? visibleSegments : visibleSegments.slice(0, throwIndex);

  // A runner's drag creates a base node but does not transfer the ball.
  // A hit or an actual throw takes over from the pitch immediately.
  function fieldBall() {
    if (!fieldArtBox || homeRunPlayLocked || homeRunAnimating) return null;
    const side = currentBatterBox === "left" ? -1 : 1;
    const pitchX = fieldArtBox.width / 2 + side * 13 * iconScale;
    const pitcherY = FIELD_IMAGE_POINTS["position-1"].y * fieldArtBox.height / FIELD_IMAGE_HEIGHT;
    if (flightTarget) return <ContactFlight pitcher={{x: pitchX, y: pitcherY + 10 * iconScale}}
      home={getTargetPoint("base-home")} target={insideBackstop(flightTarget)}
      scale={iconScale} onFinish={finishContactFlight} />;
    if (pendingInfield) return <BallAtPoint point={landingPoint(pendingInfield)} picked={false}/>;
    if (throwIndex >= 0) {
      const segment = visibleSegments[throwIndex];
      const from = insideBackstop(segment.from, 20);
      const to = insideBackstop(getSegmentTargetPoint(segment), 20);
      return <ThrowFlight key={segment.id} index={throwIndex} scale={iconScale} from={from} to={to}
        fromLeft={segment.fromNodeId ? ballOnLeft(from) : side === -1} toLeft={ballOnLeft(to)}
        line={throwLine(segment, from, to)} onFinish={finishThrowFlight} />;
    }
    if (previewThrow) {
      const point = insideBackstop(previewThrow.to, 20);
      return <BallAtPoint point={point} picked left={ballOnLeft(point)}/>;
    }
    if (!fieldPlay.ballNodeId) {
      return <PitchFlight delivered={pendingPitchContext !== null} x={pitchX} pitcherY={pitcherY}
        catcherY={FIELD_IMAGE_POINTS["position-2"].y * fieldArtBox.height / FIELD_IMAGE_HEIGHT}
        scale={iconScale} />;
    }
    const holder = last && isFoulCatchNode(last) ? last : getCurrentBallHolderNode();
    if (!holder) return null;
    const moving = positionMovePoints[holder.id];
    if (holder.marker || holder.kind === "foul") return <BallAtPoint point={insideBackstop(holder.point)} picked={false}/>;
    const pickingUp = holder.pickupPoint && holder.displayPoint === holder.pickupPoint;
    if (moving && (pickingUp || isFoulCatchNode(holder)) && !hasOutgoingThrowSegment(holder.id)) {
      return <BallAtPoint point={insideBackstop(holder.pickupPoint ?? holder.displayPoint ?? holder.point)} picked={false}/>;
    }
    // The ball stays at the bag while the chosen receiver runs over to it.
    const received = moving && fieldPlay.segments.some(s =>
      s.kind === "throw" && s.toNodeId === holder.id && s.to === holder.displayPoint);
    const point = insideBackstop(moving && !received ? moving : getNodeDisplayPoint(holder), 20);
    return <BallAtPoint point={point} picked left={ballOnLeft(point)}/>;
  }

  function ballOnLeft(point: FieldPoint) {
    // Put the ball on the inside of the cap, flipping it if a nearby call
    // would hide it on a narrow field.
    const preferLeft = point.x > (fieldArtBox?.width ?? 0) / 2 + 2;
    const covered = (left: boolean) => decisionBubbles.some(({node, point: origin, shift}) => {
      const {width, height} = getDecisionBubbleSize(node);
      const dx = point.x + (left ? -13 : 13) * iconScale - (origin.x + shift.x);
      const dy = point.y + 10 * iconScale - (origin.y + shift.y - 22);
      const radius = 9 * iconScale;
      return Math.abs(dx) < width / 2 + radius && dy < radius && dy > -height - radius;
    });
    return covered(preferLeft) && !covered(!preferLeft) ? !preferLeft : preferLeft;
  }

  return (
    <section
      ref={stageRef}
      inert={readOnly || balkPending}
      style={{ "--field-icon-scale": iconScale } as CSSProperties}
      className={`field-stage ${ownBatting ? "own-batting" : "opponent-batting"}`}
      aria-label="守備位置とランナー"
      onPointerDown={(event) => {
        const target = event.target as HTMLElement;
        if (
          target.closest(
            ".call-choice, .play-decision-bubble, .advance-bubble, .base-marker, .foul-zone-marker, .position, .hit-zone, .field-play-position-node, .runner-button, .batter-runner-button"
          )
        ) {
          return;
        }
        dismissOpenBubbles();
      }}
    >
      <img ref={fieldArtRef} className="field-art" src="assets/school-field.svg" alt="" />

      {fieldArtBox && (
        // Rebuild WebKit's touch regions on rotation, keeping the play in FieldStage.
        <div key={practicing ? "lesson" : fieldArtBox.landscape ? "wide" : "tall"}
          ref={fieldLayerRef} className="field-anchor-layer" style={getFieldLayerStyle()}>
      <svg className="field-play-lines" aria-hidden="true">
        <defs>
          <marker id="field-hit-arrow" viewBox="0 0 10 10" refX="8.1" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
          <marker id="field-throw-arrow" viewBox="0 0 10 10" refX="8.1" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" />
          </marker>
        </defs>
        {pendingInfield && !flightTarget && <path className="field-play-line hit" markerEnd="url(#field-hit-arrow)"
          d={getStraightPath(getTargetPoint("base-home"), getVisibleLineEnd(getTargetPoint("base-home"), landingPoint(pendingInfield), 20))}/>}
        {completedSegments.filter((segment) => segment.kind !== "run").map((segment) => {
          if (flightTarget && segment.kind === "hit") return null;
          const sourceNode = segment.fromNodeId ? fieldPlay.nodes.find((node) => node.id === segment.fromNodeId) : null;
          const recovery = isOutfieldRecovery(segment);
          const lineKind = recovery ? "hit" : segment.kind;
          const shouldMaskSourceCircle = segment.kind === "throw" && sourceNode?.kind === "position";
          const sourcePoint = shouldMaskSourceCircle ? getSegmentSourcePoint(segment) : null;
          const maskId = `line-source-mask-${segment.id}`;

          return (
            <Fragment key={segment.id}>
              {sourcePoint && (
                <mask id={maskId} maskUnits="userSpaceOnUse">
                  <rect x="-1000" y="-1000" width="3000" height="3000" fill="white" />
                  <circle cx={sourcePoint.x} cy={sourcePoint.y} r={18 * iconScale} fill="black" />
                </mask>
              )}
              <path
                className={`field-play-line ${lineKind}`}
                strokeDasharray={recovery ? "4 6" : undefined}
                d={getSegmentPath(segment)}
                markerEnd={`url(#field-${lineKind}-arrow)`}
                mask={sourcePoint ? `url(#${maskId})` : undefined}
              />
            </Fragment>
          );
        })}
      </svg>

      {bases.map((base) => (
        <button
          className={`base-marker ${base.className}${fieldSelection === base.key || fieldSelection === `pickoff-${getBaseDestinationFromKey(base.key)}` ? " selected" : ""}`}
          type="button"
          key={base.key}
          aria-label={`${base.label}ベース`}
          data-cover={coverTarget === getBaseDestinationFromKey(base.key) || undefined}
          style={getFieldAnchorStyle(base.key as keyof typeof FIELD_IMAGE_POINTS)}
          ref={(node) => setTargetRef(base.key, node)}
          onClick={() => handleFieldTarget(makeBaseTarget(base))}
        />
      ))}

      {(canSelectZone || fieldPlay.nodes[0]?.kind === "foul") && foulZones.map(([side, pointKey, label]) => (
        <button
          className={`foul-zone-marker foul-zone-${side}${fieldSelection === `foul-${side}` ? " selected" : ""}`}
          type="button"
          key={pointKey}
          aria-label={label}
          style={getFieldAnchorStyle(pointKey as keyof typeof FIELD_IMAGE_POINTS)}
          ref={(node) => setTargetRef(`foul-${side}`, node)}
          onClick={() => handleFieldTarget(makeFoulTarget(side))}
        >
          <svg className="foul-zone-icon" viewBox="-18 -18 36 36" aria-hidden="true">
            <ellipse rx="14" ry="6" strokeDasharray="3 2" />
          </svg>
        </button>
      ))}

      {positions.map(([className, number]) => (
        <button
          className={`position ${className}${fieldSelection === `position-${number}` ? " selected" : ""}${
            fieldPlay.nodes.some(
              (node) =>
                node.kind === "position" &&
                node.label === String(number) &&
                node.showPositionTrail !== false &&
                node.displayPoint &&
                getDistance(node.point, node.displayPoint) > 1
            )
              ? " position-origin-muted"
              : ""
          }${
            fieldPlay.nodes.some(
              (node) =>
                node.kind === "position" &&
                node.label === String(number) &&
                node.showPositionTrail === false &&
                node.displayPoint &&
                getDistance(node.point, node.displayPoint) > 1
            )
              ? " position-origin-hidden"
              : ""
          }${
            fieldPlay.nodes.some(
              (node) =>
                node.kind === "position" &&
                node.suppressDecisionBubble && !node.pickupPoint &&
                node.label === String(number) &&
                fieldPlay.segments.some((segment) => segment.fromNodeId === node.id)
            )
              ? " position-origin-hidden"
              : ""
          }`}
          type="button"
          key={className}
          aria-label={`\u5b88\u5099\u4f4d\u7f6e${number}`}
          style={getFieldAnchorStyle(`position-${number}` as keyof typeof FIELD_IMAGE_POINTS)}
          ref={(node) => setTargetRef(`position-${number}`, node)}
          onClick={() => handleFieldTarget(makePositionTarget(className, number))}
        >
          {number}
        </button>
      ))}

      {canSelectZone && fieldZones.map(zone => (
        <button key={zone.key} type="button" aria-label={zone.name}
          className={"hit-zone " + zone.kind + " " + zone.key}
          style={{left:zone.x/FIELD_IMAGE_WIDTH*100+"%", top:zone.y/FIELD_IMAGE_HEIGHT*100+"%"}}
          onClick={() => selectZone(zone)}>
          <ZoneIcon zone={zone}/>
        </button>
      ))}

      {fieldBall()}
      {hint && <span className="field-hint" role="status">{hint}</span>}

      {fieldPlay.nodes
        .filter((node, index, nodes) => node.kind === "position" && !node.marker &&
          !nodes.slice(index + 1).some(n => n.kind === "position" && n.label === node.label))
        .map((node) => {
          const movingPoint = positionMovePoints[node.id];
          const originPoint = getPositionOriginPoint(node);
          const finalDisplayPoint = getNodeDisplayPoint(node);
          const displayPoint = insideBackstop(movingPoint ?? finalDisplayPoint);
          const moved = isPositionDisplaced(node, displayPoint);
          const showTrail = !node.pickupPoint && moved && (node.showPositionTrail !== false || hasOutgoingThrowSegment(node.id));
          const hasOutgoingSegment = fieldPlay.segments.some((segment) => segment.fromNodeId === node.id);
          const shouldShowOverNode = node.suppressDecisionBubble && hasOutgoingSegment;
          const hideUnmovedHitClone = isInitialHitNode(node) && !movingPoint && !node.displayPoint && !shouldShowOverNode;
          if (hideUnmovedHitClone) return null;

          return (
            <Fragment key={`field-node-${node.id}`}>
              {showTrail && (
                <button
                  className="field-play-position-node position-ghost"
                  type="button"
                  style={{ left: `${originPoint.x}px`, top: `${originPoint.y}px` }}
                  aria-label={`field original position ${node.label}`}
                >
                  {node.label}
                </button>
              )}
              <button
                className={`field-play-position-node${isInitialHitNode(node) ? " hit-node" : ""}${moved ? " moved-node" : ""}${
                  movingPoint ? " position-cover-moving" : ""
                }`}
                type="button"
                style={{ left: `${displayPoint.x}px`, top: `${displayPoint.y}px` }}
                aria-label={`field position ${node.label}`}
                data-cover-cap={coverTarget && moved ? node.label : undefined}
                onClick={() => coverTarget && handleFieldTarget(makePositionTarget(node.className, Number(node.label)))}
              >
                {node.label}
              </button>
            </Fragment>
          );
        })}

      <span
        className="batter-box-snap batter-box-left"
        style={getFieldAnchorStyle("batter-box-left")}
        ref={(node) => setTargetRef("batter-box-left", node)}
        aria-hidden="true"
      />
      <span
        className="batter-box-snap batter-box-right"
        style={getFieldAnchorStyle("batter-box-right")}
        ref={(node) => setTargetRef("batter-box-right", node)}
        aria-hidden="true"
      />
      <span
        className="runner-slot runner-first"
        style={getFieldAnchorStyle("runner-slot-first")}
        ref={(node) => setTargetRef("runner-slot-first", node)}
        aria-hidden="true"
      />
      <span
        className="runner-slot runner-second"
        style={getFieldAnchorStyle("runner-slot-second")}
        ref={(node) => setTargetRef("runner-slot-second", node)}
        aria-hidden="true"
      />
      <span
        className="runner-slot runner-third"
        style={getFieldAnchorStyle("runner-slot-third")}
        ref={(node) => setTargetRef("runner-slot-third", node)}
        aria-hidden="true"
      />
      {/* Keep the batter in the box through the pitch, or until a ball in front of the plate is picked up. */}
      {showBatterRunner && (!fieldPlay.zone || batterWaitMs > 0) && (
      <button
        className={`batter-runner-button batter-${currentBatterBox}${isRunnerOut("batter") ? " runner-out" : ""}${
          isRunnerDecisionTarget("batter") ? " runner-decision-target" : ""
        }${
          animatingRunnerSources.has("batter") || isRunnerInBasePlay("batter") || runnerDrag?.source === "batter" ? " runner-advancing-source" : ""
        }`}
        type="button"
        aria-label="batter runner"
        disabled={Boolean(pendingInfield)}
        style={{
          ...getFieldAnchorStyle(`batter-box-${currentBatterBox}` as keyof typeof FIELD_IMAGE_POINTS),
          ...(batterWaitMs > 0 && { animation: `batter-wait ${batterWaitMs}ms step-end` })
        }}
        ref={(node) => setTargetRef("runner-batter", node)}
        onPointerDown={(event) => startRunnerDrag("batter", event)}
      >
        <img src={batterAsset(ownBatting)} alt="" />
      </button>
      )}

      {(["third", "second", "first"] as BaseKey[]).map((baseKey) => {
        const runner = state.game.runners[baseKey];
        if (!runner) return null;
        if (previewBases.includes(baseKey)) {
          if (baseKey === "third" || animatingRunnerSources.has(baseKey)) return null;
          const destination = getNextRunnerDestination(baseKey);
          return <img key={runner.id} className={`field-decision-runner runner-${destination}`}
            style={getRunnerSlotStyle(destination)} src={getRunnerImageForSource(baseKey)} alt={formatPlayerLabel(runner)} />;
        }
        const runnerSource = isScorebookCurrentBatterRunner(state, runner) ? "batter" : baseKey;

        return (
          <button
            className={`runner-button runner-${baseKey}${fieldSelection === `runner-${baseKey}` ? " selected" : ""}${
              isRunnerOut(runnerSource, runner.id) ? " runner-out" : ""
            }${isRunnerDecisionTarget(runnerSource, runner.id) ? " runner-decision-target" : ""}${
              animatingRunnerSources.has(runnerSource) || isRunnerInBasePlay(runnerSource, runner.id) || runnerDrag?.source === runnerSource
                ? " runner-advancing-source"
                : ""
            }`}
            type="button"
            key={`${baseKey}-${runner.id}`}
            aria-label={`${formatPlayerLabel(runner)} \u30e9\u30f3\u30ca\u30fc`}
            style={getFieldAnchorStyle(`runner-slot-${baseKey}` as keyof typeof FIELD_IMAGE_POINTS)}
            ref={(node) => setTargetRef(`runner-${baseKey}`, node)}
            onPointerDown={(event) => {
              if (pendingInfield || pendingCover || droppedStrikePending) return;
              if (!fieldSelection?.startsWith("pickoff-")) setFieldSelection(`runner-${baseKey}`);
              startRunnerDrag(runnerSource, event);
            }}
          >
            <img className="runner-icon" src={ownBatting ? RUNNER_RED_ASSET : RUNNER_BLUE_ASSET} alt="" />
          </button>
        );
      })}

      {droppedStrikeCall && (
          <div className="play-decision-bubble dropped-strike-call"
            style={{ top: getFieldAnchorStyle("runner-slot-first").top, right: 6 - (fieldArtBox?.left ?? 0) }}
            role="group" aria-label="振り逃げ" data-verdict={droppedStrikeOut ? "アウト" : droppedStrikeError ? "エラー" : droppedStrikeSafe ? "セーフ" : ""}>
            {renderCallChoice(DROPPED_STRIKE_CALL)}
            <div className="play-decision-subject">振り逃げ{droppedStrikeSafe && (droppedCause === "WP" ? "（暴投）" : "（捕逸）")}</div>
            <div className="play-decision-actions">
              <button type="button" aria-haspopup="dialog" aria-pressed={droppedStrikeSafe} className={droppedStrikeSafe ? "selected" : ""}
                onClick={() => setCallChoice({ nodeId: DROPPED_STRIKE_CALL, positions: [] })}>{advanceReasonLabels["passed-ball"]}</button>
              {(!thirdOut || droppedStrikeOut) && <button type="button" aria-pressed={droppedStrikeOut} className={droppedStrikeOut ? "selected danger-text" : "danger-text"}
                onClick={() => {
                  if (!droppedStrikeOut) onFieldOutDecision({ nodeId: DROPPED_STRIKE_CALL, source: "batter", resultLabel: "2-3", destination: "first" });
                }}>アウト</button>}
              <button type="button" aria-haspopup="dialog" aria-pressed={droppedStrikeError} className={droppedStrikeError ? "selected error-text" : "error-text"}
                onClick={() => setCallChoice({ nodeId: DROPPED_STRIKE_CALL, positions: ["2", "3"] })}>エラー</button>
            </div>
          </div>
        )}

      {basePlayRunnerNodes.map((node) => {
        if (!node.decision && node.runnerSource && animatingRunnerSources.has(node.runnerSource)) return null;
        const destination = getBaseDestinationFromKey(node.key);
        const isHomePlay = destination === "home";
        if (isHomePlay) return null;

        return (
          <img
            className={`field-decision-runner${isHomePlay ? " runner-home-play" : ` runner-${destination}`}${
              node.decision === "out" ? " runner-out" : ""
            }${
              node.decisionEnabled && (node.bubbleOpen || node.decision) ? " runner-decision-target" : ""
            }`}
            key={`runner-at-${node.id}`}
            style={isHomePlay ? ({ left: `${node.point.x}px`, top: `${node.point.y}px` } as CSSProperties) : getRunnerSlotStyle(destination, node.point)}
            src={ownBatting ? RUNNER_RED_ASSET : RUNNER_BLUE_ASSET}
            alt=""
          />
        );
      })}

      {runnerAnimations.map((animation) => {
        const style = {
          ...(animation.contactDelay !== undefined && {
            animationDelay: `${animation.contactDelay}ms`,
            animationDuration: `${hitRunMs}ms`,
            animationFillMode: animation.fromBox ? "forwards" : "both"
          }),
          left: `${animation.from.x}px`,
          top: `${animation.from.y}px`,
          "--advance-x": `${animation.to.x - animation.from.x}px`,
          "--advance-y": `${animation.to.y - animation.from.y}px`,
          "--runner-scale-x": animation.fromBox ? "-1" : "1"
        } as CSSProperties & Record<"--advance-x" | "--advance-y" | "--runner-scale-x", string>;

        return (
          <img
            className={`runner-auto-advance${animation.fromBox ? " batter-advance" : ""}`}
            src={ownBatting ? RUNNER_RED_ASSET : RUNNER_BLUE_ASSET}
            alt=""
            key={animation.id}
            style={style}
          />
        );
      })}

      {(previewHome || visiblePendingScoredRunners.length > 0 || committedScoredRunners.length > 0) && (
        <div className="scored-runner-lane" aria-label="ホームイン済みランナー">
          {previewHome && <img className="pending-home-runner" src={getRunnerImageForSource("third")} alt="三塁走者" />}
          {visiblePendingScoredRunners.map((runner) => {
            const decisionNode = getScoredRunnerDecisionNode(runner);
            return (
              <img
                className={`pending-home-runner${runner.batter ? " batter-scored" : ""}${decisionNode?.decision === "out" ? " runner-out" : ""}${
                  isRunnerDecisionTarget(runner.source, runner.id) ? " runner-decision-target" : ""
                }`}
                src={runner.imageSrc}
                alt=""
                key={`pending-home-${runner.id}`}
              />
            );
          })}
          {committedScoredRunners.map((runner) => {
            const decisionNode = getScoredRunnerDecisionNode(runner);
            return (
              <img
                className={`scored-runner-icon${runner.batter ? " batter-scored" : ""}${
                  decisionNode?.decision === "out" ? " runner-out" : ""
                }${isRunnerDecisionTarget(runner.source, runner.id) ? " runner-decision-target" : ""}`}
                src={runner.imageSrc}
                alt=""
                key={runner.id}
              />
            );
          })}
        </div>
      )}

      <div className="field-bubble-layer">
        {decisionBubbles.map(({ node, point, shift, zIndex }) => {
          const verdict = bubbleVerdict(node);
          // Keep the original runner label for any subsequent play on the same runner.
          const base = node.pickoff ? getBaseDestinationFromKey(node.key) : null;
          const subject = base && base !== "home" ? baseNames[base] + "牽制" : node.subject;
          return (
            <div
              className={`play-decision-bubble${isHomeRunDecisionNode(node) ? " home-run-bubble" : ""}${node.decision ? ` is-${node.decision}` : ""}`}
              key={node.id}
              data-play-key={node.key}
              data-previous={!practicing && node.id !== fieldPlay.activeNodeId && (hasActiveBubble || node.decision) ? true : undefined}
              data-call={isInitialHitDecisionNode(node) ? "hit" : isFoulCatchNode(node) ? "foul" : undefined}
              data-verdict={verdict}
              style={
                {
                  left: `${point.x}px`,
                  top: `${point.y}px`,
                  zIndex,
                  width: getDecisionBubbleSize(node).width,
                  "--bubble-shift-x": `${shift.x}px`,
                  "--bubble-shift-y": `${shift.y}px`
                } as CSSProperties & Record<"--bubble-shift-x" | "--bubble-shift-y", string>
              }
            >
              {renderCallChoice(node.id)}
              <div className="play-decision-subject">{subject}{verdict && isHomeRunDecisionNode(node) && <strong>{verdict}</strong>}</div>
              <div className="play-decision-actions">
                {renderDecisionButtons(node)}
              </div>
            </div>
          );
        })}

        {advanceTarget && (
          <div className="advance-bubble" style={getFieldAnchorStyle(`base-${advanceTarget.destination}`)}>
            {fieldSelection === "pitch-cause"
              ? <button className="choice-back" type="button" aria-label="進塁の理由に戻る"
                  onClick={() => setFieldSelection(getBaseKeyForDestination(advanceTarget.destination))}>捕逸？　暴投？</button>
              : <div className="advance-bubble-title">{advanceTarget.title}</div>}
            <div className="advance-actions">
              {fieldSelection === "pitch-cause"
                ? <PitchCauseButtons onSelect={cause => applyAdvance(advanceTarget.source, advanceTarget.destination,
                    cause === "WP" ? "wild-pitch" : "passed-ball")}/>
                : advanceTarget.choices.map((choice) => (
                <button type="button" key={choice.reason} data-advance={choice.reason} onClick={() => chooseAdvance(choice.reason)}>
                  {choice.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
        </div>
      )}

      {runnerDrag && (
        <img
          className={`runner-drag-preview${draggingBatter && (!keepBat || currentBatterBox === "left") ? " mirrored" : ""}`}
          src={keepBat ? batterAsset(ownBatting) : ownBatting ? RUNNER_RED_ASSET : RUNNER_BLUE_ASSET}
          alt=""
          style={{ left: `${runnerDrag.x}px`, top: `${runnerDrag.y}px` }}
        />
      )}

      <aside ref={boardRef} className="broadcast-board" aria-label="broadcast board"
        data-split={fieldArtBox?.splitPitchCount || undefined}>
        <div className="live-pitches">
          <span>投球数</span><strong>{pitchCount}</strong>
        </div>
        <div className="broadcast-inning">{state.game.inning}回{state.game.half}
          {state.game.tieBreakInning && <span className="tie-break-tag" aria-label="タイブレーク">TB</span>}
        </div>
        <div className="broadcast-score">
          <span className={`team side-left ${slots[0].key}${slots[0].key === battingTeamKey ? " batting" : ""}`}>{slots[0].name}</span>
          <strong className={`${slots[0].key}${slots[0].key === battingTeamKey ? " batting" : ""}`}>{slots[0].score}</strong>
          <span className="separator">-</span>
          <strong className={`${slots[1].key}${slots[1].key === battingTeamKey ? " batting" : ""}`}>{slots[1].score}</strong>
          <span className={`team side-right ${slots[1].key}${slots[1].key === battingTeamKey ? " batting" : ""}`}>{slots[1].name}</span>
        </div>
        <div className="broadcast-counts" aria-label="カウント">
          <div><span>B</span><strong>{state.game.balls}</strong></div>
          <div><span>S</span><strong>{state.game.strikes}</strong></div>
          <div><span>O</span><strong>{Math.min(3, state.game.outs + Number(droppedStrikeOut))}</strong></div>
        </div>
      </aside>
    </section>
  );
}

function PlayerDialog({
  state,
  pinchBase,
  practiceJersey,
  mode,
  forceRegistration,
  ownBatting,
  closeDialog,
  registerBatter,
  substituteBatter,
  setOwnPitcher,
  setOpponentPitcher
}: {
  state: AppState;
  mode: DialogMode;
  pinchBase: BaseKey | null;
  practiceJersey?: string;
  forceRegistration: boolean;
  ownBatting: boolean;
  closeDialog: () => void;
  registerBatter: (jerseyNumber: string, position?: string) => void;
  substituteBatter: (rowId: string, jerseyNumber?: string) => void;
  setOwnPitcher: (player: Player) => void;
  setOpponentPitcher: (jerseyNumber: string) => void;
}) {
  const [jerseyNumber, setJerseyNumber] = useState("");
  const bench = availableBench(state, ownBatting ? "own" : "opponent");
  const [pendingBench, setPendingBench] = useState<Player | null>(null);
  const [registerCurrent, setRegisterCurrent] = useState(false);
  const [position, setPosition] = useState("");
  const batter = getCurrentBatter(state);
  const opponentBatter = mode === "batter" && !ownBatting && !pendingBench && !pinchBase;
  const knownNumber = opponentBatter ? batter?.jerseyNumber || "" : "";
  const knownPosition = opponentBatter ? batter?.positionNumber || "" : "";
  const { selectedNumber, selectedPosition, warning, unnumberedSub } = opponentBatter && batter
    ? opponentRegistration(state, batter, jerseyNumber, position)
    : { selectedNumber: jerseyNumber, selectedPosition: "", warning: "", unnumberedSub: false };
  const ready = !warning && (practiceJersey ? selectedNumber === practiceJersey :
    (!!selectedNumber && !knownNumber) || (!!selectedPosition && !knownPosition));
  // Match setOpponentPitcher, which selects the first row for a jersey.
  const opponentPlayers = new Map<string, Player>();
  for (const player of state.opponentOrder) {
    const jersey = normalizeNumber(player.jerseyNumber);
    if (jersey && !opponentPlayers.has(jersey)) opponentPlayers.set(jersey, player);
  }

  const showRegistration = mode === "batter" && (forceRegistration || registerCurrent || !!pendingBench);
  const showBench = mode === "batter" && !showRegistration;
  const showOwnPitchers = mode === "pitcher" && !ownBatting;
  const showOpponentPitchers = mode === "pitcher" && ownBatting;

  return (
    <section className="batter-dialog">
      <div className="batter-dialog-backdrop" onClick={closeDialog} />
      <section className="batter-dialog-panel" data-practice-jersey={practiceJersey} aria-label="選手変更">
        <header>
          <strong>{mode === "pitcher" ? "ピッチャー交代" : pinchBase ? (pendingBench ? "代走の背番号登録" : baseNames[pinchBase] + "の代走を選択") : pendingBench ? "代打の背番号登録" : showRegistration ? (opponentBatter ? "相手の" + state.game.battingOrder + "番を登録" : "背番号登録") : "バッター変更"}</strong>
          <button type="button" onClick={closeDialog} aria-label="close dialog">
            {"\u00d7"}
          </button>
        </header>

        {showBench && (
          <div className="bench-player-list">
            {!pinchBase && (!normalizeNumber(batter?.jerseyNumber) || (opponentBatter && !knownPosition)) &&
              <button type="button" className="bench-player-button register-current" onClick={() => setRegisterCurrent(true)}>
                {opponentBatter ? "今のバッターの背番号・守備位置を登録" : "今のバッターの背番号を登録"}
              </button>}
            {bench.map((player, index) => (
              <button className="bench-player-button" data-player={player.rowId} type="button" key={player.rowId}
                onClick={() => normalizeNumber(player.jerseyNumber) ? substituteBatter(player.rowId) : setPendingBench(player)}>
                <span>{formatJerseyNumber(player.jerseyNumber) || "―"}</span>
                <strong>{player.name || (player.jerseyNumber ? "控え選手" : "未登録")}</strong>
                <small>控え {index + 1}</small>
              </button>
            ))}
          </div>
        )}

        {showRegistration && (
          <form
            className="opponent-batter-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!ready) return;
              if (pendingBench) substituteBatter(pendingBench.rowId, jerseyNumber);
              else registerBatter(selectedNumber, selectedPosition);
            }}
          >
            <div className={opponentBatter ? "opponent-registration" : undefined}>
              <label>
                背番号
                <input type="number" inputMode="numeric" min="0" value={selectedNumber}
                  readOnly={!!knownNumber && !unnumberedSub} autoFocus={!knownNumber} onChange={(event) => setJerseyNumber(event.target.value)} />
              </label>
              {opponentBatter && <label>
                守備位置
                <select aria-label="守備位置" value={selectedPosition} disabled={!!knownPosition}
                  onChange={event => setPosition(event.target.value)}>
                  <option value="">未登録</option>
                  {positionNames.slice(1).map((name,i) => {
                    const n = String(i + 1);
                    return <option key={n} value={n} disabled={state.opponentOrder.slice(0,9).some(
                      p => p.rowId !== batter?.rowId && p.positionNumber === n)}>{n} {name}</option>;
                  })}
                </select>
              </label>}
            </div>
            {opponentBatter && <p className="opponent-registration-help" role={warning ? "alert" : undefined}>
              {warning || "わかる項目だけで登録できます。"}
            </p>}
            <div className="jersey-actions">
              <button type="button" className="jersey-skip" onClick={() => {
                if (pendingBench) substituteBatter(pendingBench.rowId);
                else closeDialog();
              }}>スキップ</button>
              <button type="submit" disabled={!ready}>登録</button>
            </div>
          </form>
        )}

        {showOwnPitchers && (
          <div className="bench-player-list">
            {!state.ownOrder.some(p => p.name || p.jerseyNumber) &&
              <div className="empty-bench-message">オーダーで選手を登録してください</div>}
            {state.ownOrder.map((player, index) => (player.name || player.jerseyNumber) && (
              <button className="bench-player-button" data-player={player.rowId} type="button" key={player.rowId} onClick={() => setOwnPitcher(player)}>
                <span>{formatJerseyNumber(player.jerseyNumber)}</span>
                <strong>{player.name}</strong>
                <small>{index >= 9 ? "控え" : player.positionNumber === "1" ? "現在" : positionName(player.positionNumber) || "出場中"}</small>
              </button>
            ))}
          </div>
        )}

        {showOpponentPitchers && (
          <>
            <div className="bench-player-list">
              {opponentPlayers.size === 0 && <div className="empty-bench-message">登録済み背番号がありません</div>}
              {[...opponentPlayers].map(([jersey, player]) => (
                <button className="bench-player-button" type="button" key={jersey} onClick={() => setOpponentPitcher(jersey)}>
                  <span>{formatJerseyNumber(jersey)}</span>
                  <strong>{player.name?.trim() || "名前未登録"}</strong>
                  <small>{state.game.currentOpponentPitcherJerseyNumber === jersey ? "現在" : "投手"}</small>
                </button>
              ))}
            </div>
            <form
              className="opponent-batter-form"
              onSubmit={(event) => {
                event.preventDefault();
                setOpponentPitcher(jerseyNumber);
              }}
            >
              <label>
                背番号
                <input type="number" inputMode="numeric" min="0" value={jerseyNumber} onChange={(event) => setJerseyNumber(event.target.value)} />
              </label>
              <button type="submit">登録</button>
            </form>
          </>
        )}
      </section>
    </section>
  );
}
