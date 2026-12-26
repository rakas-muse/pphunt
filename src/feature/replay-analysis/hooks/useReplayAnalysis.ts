import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { useScoreSaber } from "../../scoresaber/hooks/useScoreSaber";
import {
  parseDatReplay,
  ReplayParseError,
  type ReplayData,
} from "../lib/datReplay";
import {
  ReplayFetchError,
  fetchDifficulties,
  fetchLeaderboardScores,
  fetchMapInfo,
  fetchPlayerScore,
  fetchReplayBytes,
  resolveMapHashInput,
  type DifficultyOption,
  type LeaderboardEntry,
  type MapInfo,
  type PlayerScoreInfo,
  type ReplayPlayer,
} from "../lib/replayApi";

const STORED_PLAYER_A_KEY = "pphunt-replay-player-a";
const EMPTY_DIFFICULTIES: DifficultyOption[] = [];
const EMPTY_ENTRIES: LeaderboardEntry[] = [];

export type ScoreCheckStatus =
  | "idle"
  | "checking"
  | "ready"
  | "noScore"
  | "noReplay"
  | "failed";

export interface ScoreCheck {
  /** 対象を特定するキー。現在の入力と合わない結果は表示しない。 */
  key: string;
  status: ScoreCheckStatus;
  info: PlayerScoreInfo | null;
}

export interface AnalysisResult {
  key: string;
  replayA: ReplayData;
  replayB: ReplayData;
  playerA: ReplayPlayer;
  playerB: ReplayPlayer;
  scoreA: PlayerScoreInfo;
  scoreB: PlayerScoreInfo;
}

/**
 * 対象の特性は SoloStandard のみ（みんなが遊ぶのはこれが前提）。
 * 特性切替UIは持たず、SoloStandard 配下の難易度だけを選ぶ。
 * URL の mode= は既存共有URLとの互換のため読み書きを続けるが、
 * SoloStandard 以外が指定されていても無視して SoloStandard で扱う。
 */
export const REPLAY_GAME_MODE = "SoloStandard";

const scoreKey = (
  player: ReplayPlayer | null,
  hash: string | null,
  mode: string | null,
  difficulty: number | null,
): string =>
  player && hash && mode && difficulty !== null
    ? `${player.id}|${hash}|${mode}|${difficulty}`
    : "";

/**
 * プレイヤーAの出所。
 * - manual: ユーザーがこの画面で選択した（localStorage 保存と URL 反映の対象）
 * - url: 共有 URL の ?a= から復元した（保存しない。URL には残す）
 * - stored: localStorage から復元した（URL の ?a= には自動で混入させない）
 */
type PlayerASource = "manual" | "url" | "stored";

const loadStoredPlayerA = (): ReplayPlayer | null => {
  try {
    const raw = window.localStorage.getItem(STORED_PLAYER_A_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReplayPlayer>;
    if (typeof parsed.id === "string" && typeof parsed.name === "string") {
      return {
        id: parsed.id,
        name: parsed.name,
        country: typeof parsed.country === "string" ? parsed.country : "",
      };
    }
  } catch {
    // 保存データが壊れていても入力フロー自体は続行できる
  }
  return null;
};

export interface ReplayAnalysisInterface {
  playerA: ReplayPlayer | null;
  playerB: ReplayPlayer | null;
  restoreErrorA: "failed" | "fallback" | null;
  restoreErrorB: boolean;
  hashInput: string;
  hash: string | null;
  hashInvalid: boolean;
  hashResolving: boolean;
  hashResolveFailed: boolean;
  mapStatus: "idle" | "loading" | "ready" | "notFound" | "failed";
  mapInfo: MapInfo | null;
  mode: string | null;
  /** SoloStandard 配下の難易度候補（昇順）。 */
  difficulties: DifficultyOption[];
  /** 譜面はあるが SoloStandard が無い（選択不可を明示する）。 */
  noSoloStandard: boolean;
  difficulty: number | null;
  leaderboardEntries: LeaderboardEntry[];
  leaderboardStatus: "idle" | "loading" | "ready" | "failed";
  countries: string[];
  scope: string | null;
  currentCheckA: ScoreCheck;
  currentCheckB: ScoreCheck;
  isSamePlayer: boolean;
  canStart: boolean;
  startHint: string | null;
  analyzing: boolean;
  analysisProgress: string | null;
  analysisError: string | null;
  visibleResult: AnalysisResult | null;
  /** 結果表示時にスクロール先としてページが付ける参照。 */
  resultRef: RefObject<HTMLDivElement | null>;
  selectPlayerAManually: (player: ReplayPlayer | null) => void;
  selectPlayerBManually: (player: ReplayPlayer | null) => void;
  changeHashInputManually: (value: string) => void;
  selectDifficulty: (candidate: number) => void;
  changeScope: (nextScope: string | null) => void;
  retryHashResolution: () => void;
  retryMap: () => void;
  retryLeaderboard: () => void;
  retryScoreA: () => void;
  retryScoreB: () => void;
  runAnalysis: () => Promise<void>;
}

/**
 * リプレイ解析ページの状態・副作用・データ取得・URL 復元/同期・解析実行。
 * 入力フロー: ①プレイヤーA検索 → ②譜面hash → ③難易度 →
 * ④プレイヤーB（検索 or リーダーボード上位者）→ ⑤解析開始。
 * 入力状態は URL クエリに反映し、クエリ付きで開くと復元する。
 * ページ側はテーマ・レイアウト・描画のみを担う。
 */
export const useReplayAnalysis = (): ReplayAnalysisInterface => {
  const { t } = useTranslation();
  const { playerRepository } = useScoreSaber();
  const getPlayer = playerRepository.getPlayer;
  const [searchParams, setSearchParams] = useSearchParams();
  const initialParamsRef = useRef(searchParams);

  const [playerA, setPlayerA] = useState<ReplayPlayer | null>(null);
  const [playerASource, setPlayerASource] = useState<PlayerASource | null>(
    null,
  );
  const [playerB, setPlayerB] = useState<ReplayPlayer | null>(null);
  const [hashInput, setHashInput] = useState("");
  const hashInputRef = useRef("");
  // 復元中にユーザーが入力したら、遅れて届く復元結果で上書きしない
  const touchedRef = useRef({ a: false, b: false, hash: false });
  const [restoreErrorA, setRestoreErrorA] = useState<
    "failed" | "fallback" | null
  >(null);
  const [restoreErrorB, setRestoreErrorB] = useState(false);

  // hash 解決（BeatSaver 短縮キー URL 含む）は非同期。デバウンス＋
  // 入力一致チェックで競合を防ぐ
  const [hashResolution, setHashResolution] = useState<{
    input: string;
    hash: string | null;
    status: "ready" | "invalid" | "failed";
  } | null>(null);
  const [hashRetry, setHashRetry] = useState(0);
  const hash =
    hashResolution && hashResolution.input === hashInput
      ? hashResolution.hash
      : null;
  const hashResolving =
    hashInput.trim().length > 0 &&
    (!hashResolution || hashResolution.input !== hashInput);
  const hashResolveFailed =
    hashResolution?.input === hashInput &&
    hashResolution.status === "failed";

  const [mapRetry, setMapRetry] = useState(0);
  const [leaderboardRetry, setLeaderboardRetry] = useState(0);
  const [scoreRetryA, setScoreRetryA] = useState(0);
  const [scoreRetryB, setScoreRetryB] = useState(0);

  // 非同期取得結果は対象 hash 付きで保持し、現在の入力と合わないものは
  // 表示しない（loading 状態もキー不一致から導出する）
  const [mapData, setMapData] = useState<{
    hash: string;
    status: "ready" | "notFound" | "failed";
    options: DifficultyOption[];
  } | null>(null);
  const [mapInfoData, setMapInfoData] = useState<{
    hash: string;
    info: MapInfo | null;
  } | null>(null);
  const [selection, setSelection] = useState<{
    hash: string;
    difficulty: number;
  } | null>(null);
  const difficulties =
    mapData && mapData.hash === hash ? mapData.options : EMPTY_DIFFICULTIES;
  const mapInfo =
    mapInfoData && mapInfoData.hash === hash ? mapInfoData.info : null;
  const mapStatus: "idle" | "loading" | "ready" | "notFound" | "failed" =
    !hash
      ? "idle"
      : mapData && mapData.hash === hash
        ? mapData.status
        : "loading";
  const mode =
    selection && selection.hash === hash ? REPLAY_GAME_MODE : null;
  const difficulty =
    selection && selection.hash === hash ? selection.difficulty : null;
  /** URL 復元で指定された diff。難易度一覧取得後に一度だけ適用する。 */
  const pendingSelectionRef = useRef<{
    difficulty: number | null;
    /** 復元時の hash 入力。入力が変わっていたら適用しない。 */
    forInput: string | null;
  }>({ difficulty: null, forInput: null });

  // 国別フィルタの手動選択。プレイヤーAが変わると無効になり、
  // 既定（Aの国）に戻る
  const [scopeOverride, setScopeOverride] = useState<{
    playerId: string | null;
    value: string | null;
  } | null>(null);
  const scope =
    scopeOverride && scopeOverride.playerId === (playerA?.id ?? null)
      ? scopeOverride.value
      : playerA?.country
        ? playerA.country.toUpperCase()
        : null;
  const [globalData, setGlobalData] = useState<{
    key: string;
    entries: LeaderboardEntry[];
  } | null>(null);
  const [leaderboardData, setLeaderboardData] = useState<{
    key: string;
    status: "ready" | "failed";
    entries: LeaderboardEntry[];
  } | null>(null);

  const [scoreCheckA, setScoreCheckA] = useState<ScoreCheck>({
    key: "",
    status: "idle",
    info: null,
  });
  const [scoreCheckB, setScoreCheckB] = useState<ScoreCheck>({
    key: "",
    status: "idle",
    info: null,
  });

  const [analyzing, setAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const [restored, setRestored] = useState(false);
  const restoreStartedRef = useRef(false);

  /**
   * プレイヤーAの手動選択。localStorage への保存はこの経路のみ
   * （共有 URL を開いただけでは他人の ID で上書きしない）。
   * 未選択に戻した場合は保存も消す。
   */
  const selectPlayerAManually = (player: ReplayPlayer | null) => {
    touchedRef.current.a = true;
    setRestoreErrorA(null);
    setPlayerA(player);
    setPlayerASource(player ? "manual" : null);
    try {
      if (player) {
        window.localStorage.setItem(
          STORED_PLAYER_A_KEY,
          JSON.stringify({
            id: player.id,
            name: player.name,
            country: player.country,
          }),
        );
      } else {
        window.localStorage.removeItem(STORED_PLAYER_A_KEY);
      }
    } catch {
      // 保存できなくても解析自体には影響しない
    }
  };

  const selectPlayerBManually = (player: ReplayPlayer | null) => {
    touchedRef.current.b = true;
    setRestoreErrorB(false);
    setPlayerB(player);
  };

  const changeHashInputManually = (value: string) => {
    touchedRef.current.hash = true;
    hashInputRef.current = value;
    setHashInput(value);
  };

  // 初期復元: URL クエリ（?a=&b=&hash=&diff=&mode=）を優先し、
  // A が無ければ localStorage の前回プレイヤーAを使う。
  // A/B は並行取得し、復元中にユーザーが触った項目は上書きしない。
  // URL の A が無効なら表示して保存済み A へフォールバックする。
  useEffect(() => {
    if (restoreStartedRef.current) return;
    restoreStartedRef.current = true;
    const params = initialParamsRef.current;
    const aId = params.get("a");
    const bId = params.get("b");
    const hashParam = params.get("hash");
    const diffParam = params.get("diff");
    // mode= は互換のため読むが値は使わない（SoloStandard 前提）
    pendingSelectionRef.current = {
      difficulty: diffParam ? Number(diffParam) : null,
      forInput: hashParam,
    };
    if (hashParam && !touchedRef.current.hash) {
      hashInputRef.current = hashParam;
      setHashInput(hashParam);
    }

    const fetchPlayer = async (id: string): Promise<ReplayPlayer | null> => {
      try {
        const player = await getPlayer(id);
        return {
          id: player.id,
          name: player.name,
          country: player.country,
          avatar: player.avatar,
        };
      } catch {
        return null;
      }
    };

    const restoreA = async () => {
      if (aId) {
        const player = await fetchPlayer(aId);
        if (touchedRef.current.a) return;
        if (player) {
          // 共有 URL 由来の A は localStorage に保存しない
          setPlayerA(player);
          setPlayerASource("url");
          return;
        }
        const stored = loadStoredPlayerA();
        if (stored) {
          setPlayerA(stored);
          setPlayerASource("stored");
          setRestoreErrorA("fallback");
        } else {
          setRestoreErrorA("failed");
        }
        return;
      }
      if (!touchedRef.current.a) {
        const stored = loadStoredPlayerA();
        if (stored) {
          setPlayerA(stored);
          setPlayerASource("stored");
        }
      }
    };

    const restoreB = async () => {
      if (!bId) return;
      const player = await fetchPlayer(bId);
      if (touchedRef.current.b) return;
      if (player) {
        setPlayerB(player);
      } else {
        setRestoreErrorB(true);
      }
    };

    void (async () => {
      await Promise.all([restoreA(), restoreB()]);
      setRestored(true);
    })();
  }, [getPlayer]);

  // 入力状態を URL クエリへ反映する（復元完了前は上書きしない）。
  // 未知のクエリパラメータは保持し、localStorage 由来の A は
  // ?a= に自動で混入させない（手動選択・URL 由来のみ反映）。
  useEffect(() => {
    if (!restored) return;
    const next = new URLSearchParams(searchParams);
    if (playerA && playerASource !== "stored") {
      next.set("a", playerA.id);
    } else {
      next.delete("a");
    }
    if (playerB) next.set("b", playerB.id);
    else next.delete("b");
    // hash 解決中（共有 URL の復元直後など）は既存の hash/mode/diff を
    // 一時的に消さない
    const hashPending =
      hashInput.trim().length > 0 &&
      !hash &&
      hashResolution?.input !== hashInput;
    if (!hashPending) {
      if (hash) next.set("hash", hash);
      else next.delete("hash");
      if (mode) next.set("mode", mode);
      else next.delete("mode");
      if (difficulty !== null) next.set("diff", String(difficulty));
      else next.delete("diff");
    }
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [
    restored,
    playerA,
    playerASource,
    playerB,
    hash,
    hashInput,
    hashResolution,
    mode,
    difficulty,
    searchParams,
    setSearchParams,
  ]);

  // hash 入力を解決する（デバウンス＋競合防止）。
  // BeatSaver 短縮キー URL の解決も resolveMapHashInput が担う。
  useEffect(() => {
    const input = hashInput;
    if (input.trim().length === 0) {
      // 空入力では hash は入力不一致として null になるため何もしない
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      resolveMapHashInput(input)
        .then((resolved) => {
          if (cancelled) return;
          setHashResolution({
            input,
            hash: resolved,
            status: resolved ? "ready" : "invalid",
          });
        })
        .catch(() => {
          if (!cancelled) {
            setHashResolution({ input, hash: null, status: "failed" });
          }
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [hashInput, hashRetry]);

  // hash が確定したら難易度一覧と譜面情報を取得する
  useEffect(() => {
    if (!hash) return;
    let cancelled = false;
    void fetchMapInfo(hash).then((info) => {
      if (!cancelled) setMapInfoData({ hash, info });
    });
    fetchDifficulties(hash)
      .then((options) => {
        if (cancelled) return;
        // null は 404（譜面が ScoreSaber に無い）
        if (options === null) {
          setMapData({ hash, status: "notFound", options: [] });
          return;
        }
        // 空配列（全行が不正で除外された等）も、SoloStandard が無い
        // 譜面と同じ「選択不可」警告に寄せる（下の diffs 空判定へ）
        setMapData({ hash, status: "ready", options });
        const pending = pendingSelectionRef.current;
        // 復元後に hash 入力が変わっていたら、復元指定の diff は
        // 別の譜面への指定なので適用しない
        const pendingApplies =
          pending.forInput !== null &&
          pending.forInput === hashInputRef.current;
        const diffs = options
          .filter((option) => option.gameMode === REPLAY_GAME_MODE)
          .map((option) => option.difficulty);
        pendingSelectionRef.current = {
          difficulty: null,
          forInput: null,
        };
        if (diffs.length === 0) {
          // SoloStandard が無い譜面は別特性へ黙ってフォールバックせず、
          // 選択不可として明示する（noSoloStandard）
          setSelection(null);
          return;
        }
        const nextDifficulty =
          pendingApplies &&
          pending.difficulty !== null &&
          diffs.includes(pending.difficulty)
            ? pending.difficulty
            : Math.max(...diffs);
        setSelection({ hash, difficulty: nextDifficulty });
      })
      .catch(() => {
        if (!cancelled) {
          setMapData({ hash, status: "failed", options: [] });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hash, mapRetry]);

  const soloDifficulties = useMemo(
    () =>
      difficulties
        .filter((option) => option.gameMode === REPLAY_GAME_MODE)
        .sort((a, b) => a.difficulty - b.difficulty),
    [difficulties],
  );
  const noSoloStandard =
    mapStatus === "ready" && soloDifficulties.length === 0;

  // リーダーボード上位者（全体は国候補の算出にも使う）
  const leaderboardKey =
    hash && mode && difficulty !== null
      ? `${hash}|${mode}|${difficulty}`
      : "";
  const leaderboardFullKey = leaderboardKey
    ? `${leaderboardKey}|${scope ?? "global"}`
    : "";
  useEffect(() => {
    if (!leaderboardKey || !hash || !mode || difficulty === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const global = await fetchLeaderboardScores(hash, mode, difficulty);
        if (cancelled) return;
        setGlobalData({ key: leaderboardKey, entries: global });
        const entries =
          scope === null
            ? global
            : await fetchLeaderboardScores(hash, mode, difficulty, scope);
        if (cancelled) return;
        setLeaderboardData({
          key: leaderboardFullKey,
          status: "ready",
          entries,
        });
      } catch {
        if (!cancelled) {
          setLeaderboardData({
            key: leaderboardFullKey,
            status: "failed",
            entries: [],
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    leaderboardKey,
    leaderboardFullKey,
    hash,
    mode,
    difficulty,
    scope,
    leaderboardRetry,
  ]);

  const globalEntries =
    globalData && globalData.key === leaderboardKey
      ? globalData.entries
      : EMPTY_ENTRIES;
  const leaderboardEntries =
    leaderboardData && leaderboardData.key === leaderboardFullKey
      ? leaderboardData.entries
      : EMPTY_ENTRIES;
  const leaderboardStatus: "idle" | "loading" | "ready" | "failed" =
    !leaderboardKey
      ? "idle"
      : leaderboardData && leaderboardData.key === leaderboardFullKey
        ? leaderboardData.status
        : "loading";

  const countries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of globalEntries) {
      const country = entry.player.country?.toUpperCase();
      if (country) counts.set(country, (counts.get(country) ?? 0) + 1);
    }
    const sorted = [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([country]) => country);
    const ownCountry = playerA?.country?.toUpperCase();
    if (ownCountry) {
      // 一番上に来る国旗はプレイヤーAと同じ国
      return [ownCountry, ...sorted.filter((country) => country !== ownCountry)];
    }
    return sorted;
  }, [globalEntries, playerA]);

  // 両者のスコア・リプレイ有無を解析開始前に確認する
  const keyA = scoreKey(playerA, hash, mode, difficulty);
  const keyB = scoreKey(playerB, hash, mode, difficulty);
  useEffect(() => {
    if (!keyA || !playerA || !hash || !mode || difficulty === null) return;
    let cancelled = false;
    fetchPlayerScore(playerA.id, hash, mode, difficulty)
      .then((info) => {
        if (cancelled) return;
        setScoreCheckA({
          key: keyA,
          status: info === null ? "noScore" : info.hasReplay ? "ready" : "noReplay",
          info,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setScoreCheckA({ key: keyA, status: "failed", info: null });
        }
      });
    return () => {
      cancelled = true;
    };
    // playerA は keyA に含まれるため依存は keyA で代表する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyA, scoreRetryA]);
  useEffect(() => {
    if (!keyB || !playerB || !hash || !mode || difficulty === null) return;
    let cancelled = false;
    fetchPlayerScore(playerB.id, hash, mode, difficulty)
      .then((info) => {
        if (cancelled) return;
        setScoreCheckB({
          key: keyB,
          status: info === null ? "noScore" : info.hasReplay ? "ready" : "noReplay",
          info,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setScoreCheckB({ key: keyB, status: "failed", info: null });
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyB, scoreRetryB]);

  // 結果がまだ現在のキーに追いついていない間は checking として扱う
  const currentCheckA: ScoreCheck =
    scoreCheckA.key === keyA && keyA
      ? scoreCheckA
      : { key: keyA, status: keyA ? "checking" : "idle", info: null };
  const currentCheckB: ScoreCheck =
    scoreCheckB.key === keyB && keyB
      ? scoreCheckB
      : { key: keyB, status: keyB ? "checking" : "idle", info: null };

  const isSamePlayer =
    playerA !== null && playerB !== null && playerA.id === playerB.id;

  const canStart =
    !analyzing &&
    !isSamePlayer &&
    currentCheckA.status === "ready" &&
    currentCheckB.status === "ready" &&
    currentCheckA.info !== null &&
    currentCheckB.info !== null;

  const startHint = !playerA
    ? t("replay.form.needPlayerA")
    : !hash
      ? t("replay.form.needHash")
      : difficulty === null
        ? t("replay.form.needDifficulty")
        : !playerB
          ? t("replay.form.needPlayerB")
          : null;

  const runAnalysis = async () => {
    if (!playerA || !playerB || !currentCheckA.info || !currentCheckB.info) {
      return;
    }
    const scoreA = currentCheckA.info;
    const scoreB = currentCheckB.info;
    setAnalyzing(true);
    setAnalysisError(null);
    try {
      setAnalysisProgress(t("replay.analysis.fetchingA"));
      const bytesA = await fetchReplayBytes(scoreA.scoreId).catch(
        (error: unknown) => {
          throw { error, player: playerA };
        },
      );
      setAnalysisProgress(t("replay.analysis.fetchingB"));
      const bytesB = await fetchReplayBytes(scoreB.scoreId).catch(
        (error: unknown) => {
          throw { error, player: playerB };
        },
      );
      setAnalysisProgress(t("replay.analysis.parsing"));
      const replayA = await parseDatReplay(bytesA).catch((error: unknown) => {
        throw { error, player: playerA };
      });
      const replayB = await parseDatReplay(bytesB).catch((error: unknown) => {
        throw { error, player: playerB };
      });
      setResult({
        key: `${keyA}|${keyB}`,
        replayA,
        replayB,
        playerA,
        playerB,
        scoreA,
        scoreB,
      });
    } catch (caught) {
      const { error, player } = caught as {
        error: unknown;
        player: ReplayPlayer;
      };
      if (error instanceof ReplayParseError && error.kind === "legacy") {
        setAnalysisError(t("replay.analysis.legacy", { name: player.name }));
      } else if (
        error instanceof ReplayFetchError &&
        error.kind === "rateLimited"
      ) {
        setAnalysisError(t("replay.analysis.rateLimited"));
      } else if (error instanceof ReplayFetchError) {
        setAnalysisError(
          t("replay.analysis.fetchFailed", { name: player.name }),
        );
      } else {
        setAnalysisError(
          t("replay.analysis.parseFailed", { name: player.name }),
        );
      }
    } finally {
      setAnalyzing(false);
      setAnalysisProgress(null);
    }
  };

  const visibleResult =
    result && result.key === `${keyA}|${keyB}` ? result : null;

  // 入力が変わったら古い解析エラーを消す
  const inputKeyRef = useRef(`${keyA}|${keyB}`);
  useEffect(() => {
    const inputKey = `${keyA}|${keyB}`;
    if (inputKeyRef.current !== inputKey) {
      inputKeyRef.current = inputKey;
      setAnalysisError(null);
    }
  }, [keyA, keyB]);

  useEffect(() => {
    if (visibleResult) {
      resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    // 結果が新しく表示されたときだけスクロールする
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  // 描画側の操作を意味のある単位で公開する（状態の setter は外に出さない）
  const selectDifficulty = (candidate: number) => {
    if (hash) {
      setSelection({ hash, difficulty: candidate });
    }
  };

  const changeScope = (nextScope: string | null) => {
    setScopeOverride({ playerId: playerA?.id ?? null, value: nextScope });
  };

  const retryHashResolution = () => {
    setHashResolution(null);
    setHashRetry((count) => count + 1);
  };

  const retryMap = () => {
    setMapData(null);
    setMapRetry((count) => count + 1);
  };

  const retryLeaderboard = () => {
    setLeaderboardRetry((count) => count + 1);
  };

  const retryScoreA = () => {
    setScoreRetryA((count) => count + 1);
  };

  const retryScoreB = () => {
    setScoreRetryB((count) => count + 1);
  };

  const hashInvalid =
    hashResolution?.input === hashInput &&
    hashResolution.status === "invalid" &&
    hashInput.trim().length >= 4;

  return {
    playerA,
    playerB,
    restoreErrorA,
    restoreErrorB,
    hashInput,
    hash,
    hashInvalid,
    hashResolving,
    hashResolveFailed,
    mapStatus,
    mapInfo,
    mode,
    difficulties: soloDifficulties,
    noSoloStandard,
    difficulty,
    leaderboardEntries,
    leaderboardStatus,
    countries,
    scope,
    currentCheckA,
    currentCheckB,
    isSamePlayer,
    canStart,
    startHint,
    analyzing,
    analysisProgress,
    analysisError,
    visibleResult,
    resultRef,
    selectPlayerAManually,
    selectPlayerBManually,
    changeHashInputManually,
    selectDifficulty,
    changeScope,
    retryHashResolution,
    retryMap,
    retryLeaderboard,
    retryScoreA,
    retryScoreB,
    runAnalysis,
  };
};
