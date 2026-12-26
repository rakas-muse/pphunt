import { useMemo } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonGroup,
  Stack,
  Typography,
  useTheme,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { ReplayData } from "../lib/datReplay";
import { computeMetrics, resampleFrames } from "../lib/replayAnalysis";
import type { PlayerScoreInfo, ReplayPlayer } from "../lib/replayApi";
import { SaberCanvas } from "./SaberCanvas";
import { SABER_VIEWS } from "../lib/viewProjection";
import { SWING_GUIDE_MODES, swingGuideRange } from "../lib/swingAngle";
import {
  estimateRotationPivot,
  formatHeadRelativeCoords,
  handPositionAt,
} from "../lib/swingPivot";
import { SABER_COLORS } from "../lib/saberColors";
import { formatTime } from "../lib/formatTime";
import { TimelineSeekbar } from "./TimelineSeekbar";
import { MetricsPanel } from "./MetricsPanel";
import { useReplayPlayback } from "../hooks/useReplayPlayback";

export interface ComparisonViewProps {
  replayA: ReplayData;
  replayB: ReplayData;
  playerA: ReplayPlayer;
  playerB: ReplayPlayer;
  scoreA: PlayerScoreInfo;
  scoreB: PlayerScoreInfo;
}

const SPEEDS = [0.25, 0.5, 1] as const;

const replayDuration = (replay: ReplayData): number =>
  Math.max(
    replay.frames.length > 0
      ? replay.frames[replay.frames.length - 1].time
      : 0,
    ...replay.notes.map((note) => note.noteTime),
    0,
  );

/**
 * 比較ビュー本体: シークバー（区間選択）＋振り方Canvas（正面/横切替、区間ループ再生）＋
 * 数値パネル。区間を変更すると数値指標もその区間で再計算される。
 * 再生制御の状態は useReplayPlayback が持つ。
 */
export const ComparisonView = ({
  replayA,
  replayB,
  playerA,
  playerB,
  scoreA,
  scoreB,
}: ComparisonViewProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";

  const duration = useMemo(
    () => Math.max(replayDuration(replayA), replayDuration(replayB)),
    [replayA, replayB],
  );
  const framesA = useMemo(() => resampleFrames(replayA.frames), [replayA]);
  const framesB = useMemo(() => resampleFrames(replayB.frames), [replayB]);

  // 再生制御（時刻・再生/一時停止・速度・区間・視点・ガイドモード）は
  // useReplayPlayback が持ち、このコンポーネントは描画と
  // props からの派生計算（ガイド区間・支点・指標・警告）のみを担う
  const {
    view,
    setView,
    guideMode,
    setGuideMode,
    time,
    seek,
    playing,
    togglePlaying,
    speed,
    setSpeed,
    range,
    changeRange,
    markRangeStart,
    markRangeEnd,
    resetRange,
    metricsRange,
  } = useReplayPlayback(duration);
  // ガイド線の集計区間は A/B それぞれ、選択区間内の最初のノート判定時刻
  // 以降に限る（1ノーツ目を斬るまでは表示せず、イントロ中の振りも
  // 集計に入れない）。区間内にノートが無ければ null で表示しない
  const guideRangeA = useMemo(
    () => swingGuideRange(replayA.notes, range),
    [replayA, range],
  );
  const guideRangeB = useMemo(
    () => swingGuideRange(replayB.notes, range),
    [replayB, range],
  );
  // 回転支点の推定と手位置（頭基準相対）。ガイド線と同じく、区間内の
  // 最初のノートを斬る前は支点を表示しない。再生に追随して更新するが、
  // 毎フレーム再推定しないよう再生時点は 0.1 秒単位に丸める
  // （SaberCanvas のガイド線集計と同じバケット）
  const pivotBucket = Math.floor(time * 10) / 10;
  const pivots = useMemo(
    () => ({
      A: {
        left: estimateRotationPivot(framesA, "left", guideRangeA, pivotBucket),
        right: estimateRotationPivot(
          framesA,
          "right",
          guideRangeA,
          pivotBucket,
        ),
      },
      B: {
        left: estimateRotationPivot(framesB, "left", guideRangeB, pivotBucket),
        right: estimateRotationPivot(
          framesB,
          "right",
          guideRangeB,
          pivotBucket,
        ),
      },
    }),
    [framesA, framesB, guideRangeA, guideRangeB, pivotBucket],
  );
  const handPositions = useMemo(
    () => ({
      A: {
        left: handPositionAt(framesA, "left", time),
        right: handPositionAt(framesA, "right", time),
      },
      B: {
        left: handPositionAt(framesB, "left", time),
        right: handPositionAt(framesB, "right", time),
      },
    }),
    [framesA, framesB, time],
  );

  const metrics = useMemo(() => {
    const isFullRange =
      metricsRange.start <= 0 && metricsRange.end >= duration;
    const applied = isFullRange ? undefined : metricsRange;
    return {
      a: computeMetrics(replayA, applied),
      b: computeMetrics(replayB, applied),
    };
  }, [replayA, replayB, metricsRange, duration]);

  const warnings: string[] = [];
  const modifiersA = [...replayA.metadata.modifiers].sort().join(",");
  const modifiersB = [...replayB.metadata.modifiers].sort().join(",");
  if (modifiersA !== modifiersB) {
    warnings.push(
      t("replay.compare.modifiersDiffer", {
        a: replayA.metadata.modifiers.join(" ") || t("replay.compare.none"),
        b: replayB.metadata.modifiers.join(" ") || t("replay.compare.none"),
      }),
    );
  }
  if (replayA.metadata.leftHanded !== replayB.metadata.leftHanded) {
    warnings.push(t("replay.compare.leftHandedDiffer"));
  }
  if (replayA.metadata.failTime > 0 || replayB.metadata.failTime > 0) {
    warnings.push(t("replay.compare.failedReplay"));
  }
  const isRotationMap = (characteristic: string): boolean =>
    /90|360/.test(characteristic);
  if (
    isRotationMap(replayA.metadata.characteristic) ||
    isRotationMap(replayB.metadata.characteristic)
  ) {
    warnings.push(t("replay.compare.rotationMapWarning"));
  }

  const colors = isDark ? SABER_COLORS.dark : SABER_COLORS.light;
  const swatch = (color: string, opacity: number, dashed = false) => (
    <Box
      component="span"
      aria-hidden="true"
      sx={{
        display: "inline-block",
        width: 22,
        height: 0,
        borderTop: `4px ${dashed ? "dashed" : "solid"} ${color}`,
        opacity,
        verticalAlign: "middle",
        mr: 0.75,
      }}
    />
  );

  const scoreboardSide = (
    label: string,
    player: ReplayPlayer,
    score: PlayerScoreInfo,
    align: "left" | "right",
  ) => (
    <Box sx={{ textAlign: align, minWidth: 0 }}>
      <Typography
        variant="h6"
        component="p"
        sx={{
          fontWeight: 700,
          lineHeight: 1.3,
          overflowWrap: "anywhere",
        }}
      >
        {label}: {player.name}
      </Typography>
      <Typography
        variant="body2"
        color="text.secondary"
        sx={{ fontVariantNumeric: "tabular-nums" }}
      >
        {(score.accuracy * 100).toFixed(2)}% / #{score.rank}
        {score.mods.length > 0 ? ` / ${score.mods.join(" ")}` : ""}
      </Typography>
    </Box>
  );

  return (
    <Box
      data-testid="comparison-view"
      sx={{
        // Canvas はメイン要素: 比較ビュー全体をビューポート高に収め、
        // スクロールしなくても Canvas 全体＋シークバー＋再生操作が
        // 見えるようにする（Canvas が残り高さで伸縮する）。
        // パネル上下余白 40px＋枠線分を差し引く。極端に低い画面では
        // minHeight で下限を守り、ページスクロールに逃がす
        display: { lg: "flex" },
        flexDirection: { lg: "column" },
        height: { lg: "calc(100svh - 42px)" },
        minHeight: { lg: 600 },
        // 警告が重なる等で収まらない場合の最終的な逃げ。
        // 内容がパネル外へ溢れず、内部スクロールで到達できる
        overflowY: { lg: "auto" },
      }}
    >
      {/* スコアボード: A（左） vs B（右）を対向させて見比べる */}
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
          alignItems: "center",
          gap: { xs: 1.5, sm: 3 },
          pb: 1.25,
          mb: 1.5,
          borderBottom: (muiTheme) =>
            `1px solid ${muiTheme.palette.divider}`,
        }}
      >
        {scoreboardSide("A", playerA, scoreA, "left")}
        <Typography
          aria-hidden="true"
          variant="body2"
          color="text.disabled"
          sx={{ fontWeight: 700, letterSpacing: "0.2em" }}
        >
          VS
        </Typography>
        {scoreboardSide("B", playerB, scoreB, "right")}
      </Box>

      {warnings.length > 0 ? (
        <Box
          sx={{
            // 警告は最大4件重なり得る。無制限に積むと 1280×800 で
            // Canvas＋操作がパネル外へ溢れる（実測108px）ため、
            // ワイド画面では警告エリア自体を内部スクロールに逃がし、
            // メイン要素の Canvas の高さを守る
            maxHeight: { lg: 132 },
            overflowY: { lg: "auto" },
            flexShrink: { lg: 0 },
            mb: 1.5,
          }}
        >
          {warnings.map((warning, index) => (
            <Alert
              key={warning}
              severity="warning"
              sx={{ mb: index < warnings.length - 1 ? 1.5 : 0 }}
            >
              {warning}
            </Alert>
          ))}
        </Box>
      ) : null}

      {/*
        ワイド画面ではステージ（Canvas・シークバー・操作）と指標パネルを
        横並びにし、指標は sticky で追随させる。モバイルでは縦積み。
      */}
      <Box
        sx={{
          display: "grid",
          gap: { xs: 3, lg: 3.5 },
          gridTemplateColumns: {
            xs: "minmax(0, 1fr)",
            lg: "minmax(0, 1fr) 520px",
            xl: "minmax(0, 1fr) 580px",
          },
          alignItems: { xs: "start", lg: "stretch" },
          flex: { lg: 1 },
          minHeight: { lg: 0 },
        }}
      >
        <Box
          sx={{
            minWidth: 0,
            display: { lg: "flex" },
            flexDirection: { lg: "column" },
            minHeight: { lg: 0 },
          }}
        >
      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", flexWrap: "wrap", mb: 0.5, gap: 1 }}
      >
        <Typography variant="subtitle1" component="h2" sx={{ display: { lg: "none" } }}>
          {view === "front"
            ? t("replay.compare.frontView")
            : t("replay.compare.sideView")}
        </Typography>
        <ButtonGroup
          size="small"
          variant="outlined"
          aria-label={t("replay.compare.viewLabel")}
        >
          {SABER_VIEWS.map((candidate) => (
            <Button
              key={candidate}
              aria-pressed={view === candidate}
              variant={view === candidate ? "contained" : "outlined"}
              onClick={() => setView(candidate)}
            >
              {candidate === "front"
                ? t("replay.compare.viewFront")
                : t("replay.compare.viewSide")}
            </Button>
          ))}
        </ButtonGroup>
        {view === "side" && (
          <ButtonGroup
            size="small"
            variant="outlined"
            aria-label={t("replay.compare.guideModeLabel")}
          >
            {SWING_GUIDE_MODES.map((candidate) => (
              <Button
                key={candidate}
                aria-pressed={guideMode === candidate}
                variant={guideMode === candidate ? "contained" : "outlined"}
                onClick={() => setGuideMode(candidate)}
              >
                {candidate === "range"
                  ? t("replay.compare.guideRange")
                  : t("replay.compare.guideMedian")}
              </Button>
            ))}
          </ButtonGroup>
        )}
        <Stack
          direction="row"
          spacing={2}
          sx={{ flexWrap: "wrap", ml: { lg: "auto" } }}
          aria-label={t("replay.compare.legend")}
        >
        <Typography variant="body2">
          {swatch(theme.palette.text.primary, 1)}
          {t("replay.compare.legendA")}
        </Typography>
        <Typography variant="body2">
          {swatch(theme.palette.text.primary, 0.5, true)}
          {t("replay.compare.legendB")}
        </Typography>
        <Typography variant="body2">
          {swatch(colors.left, 1)}
          {t("replay.compare.legendLeft")}
        </Typography>
        <Typography variant="body2">
          {swatch(colors.right, 1)}
          {t("replay.compare.legendRight")}
          </Typography>
        </Stack>
      </Stack>

      <SaberCanvas
        framesA={framesA}
        framesB={framesB}
        time={time}
        view={view}
        guideMode={guideMode}
        guideRangeA={guideRangeA}
        guideRangeB={guideRangeB}
        pivots={pivots}
        ariaLabel={
          view === "front"
            ? t("replay.compare.canvasLabel")
            : t("replay.compare.canvasLabelSide")
        }
      />
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{
          display: "block",
          mt: 0.5,
          whiteSpace: { lg: "nowrap" },
          overflow: { lg: "hidden" },
          textOverflow: { lg: "ellipsis" },
        }}
      >
        {view === "front"
          ? t("replay.compare.laneNote")
          : t("replay.compare.sideNote")}
      </Typography>
      <Box sx={{ mt: 1.25 }}>
        <TimelineSeekbar
          duration={duration}
          time={time}
          range={range}
          notesA={replayA.notes}
          notesB={replayB.notes}
          onSeek={seek}
          onRangeChange={changeRange}
          ariaLabel={t("replay.compare.seekbarLabel")}
        />
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ mt: 0.5, display: { xs: "block", lg: "none" } }}
        >
          {t("replay.compare.timelineNote")}
        </Typography>
      </Box>

      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", flexWrap: "wrap", mt: 1.5, gap: 1 }}
      >
        <Button
          variant="contained"
          onClick={togglePlaying}
        >
          {playing ? t("replay.compare.pause") : t("replay.compare.play")}
        </Button>
        <ButtonGroup
          variant="outlined"
          aria-label={t("replay.compare.speed")}
        >
          {SPEEDS.map((candidate) => (
            <Button
              key={candidate}
              aria-pressed={speed === candidate}
              variant={speed === candidate ? "contained" : "outlined"}
              onClick={() => setSpeed(candidate)}
            >
              {candidate}x
            </Button>
          ))}
        </ButtonGroup>
        <Typography variant="body2" data-testid="playback-time">
          {formatTime(time)} / {formatTime(duration)}
        </Typography>
        <Box sx={{ flexBasis: { xs: "100%", xl: "auto" }, width: { xl: 12 } }} />
        <Typography variant="body2" data-testid="selected-range">
          {t("replay.compare.range", {
            start: formatTime(range.start),
            end: formatTime(range.end),
          })}
        </Typography>
        <Button
          size="small"
          variant="outlined"
          onClick={markRangeStart}
        >
          {t("replay.compare.setRangeStart")}
        </Button>
        <Button
          size="small"
          variant="outlined"
          onClick={markRangeEnd}
        >
          {t("replay.compare.setRangeEnd")}
        </Button>
        <Button
          size="small"
          variant="outlined"
          onClick={resetRange}
        >
          {t("replay.compare.resetRange")}
        </Button>
      </Stack>

        </Box>

        <Box
          component="aside"
          sx={{
            minWidth: 0,
            border: (muiTheme) => `1px solid ${muiTheme.palette.divider}`,
            px: { xs: 1.5, sm: 2.5 },
            py: 2.5,
            // 比較ビュー自体がビューポート高に収まるため、指標は
            // その高さいっぱいで内部スクロールする
            maxHeight: { lg: "100%" },
            minHeight: { lg: 0 },
            overflowY: { lg: "auto" },
          }}
        >
          <Typography variant="h6" component="h2" sx={{ mb: 1 }}>
            {t("replay.metrics.heading")}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t("replay.metrics.note")}
          </Typography>
          <MetricsPanel
            metricsA={metrics.a}
            metricsB={metrics.b}
            nameA={playerA.name}
            nameB={playerB.name}
          />
      <Box data-testid="pivot-coords" sx={{ mt: 3 }}>
        {/* 支点座標は指標サイドバー側に置き、ステージ側は Canvas＋操作に集中させる */}
        <Stack
          direction="row"
          spacing={1.5}
          sx={{ alignItems: "baseline", flexWrap: "wrap" }}
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {t("replay.compare.pivotTitle")}
          </Typography>
        </Stack>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: {
              xs: "minmax(0, 1fr)",
              sm: "minmax(0, 1fr) minmax(0, 1fr)",
            },
            gap: 0.75,
            mt: 0.75,
          }}
        >
          {(["A", "B"] as const).flatMap((player) =>
            (["left", "right"] as const).map((hand) => {
              const pivot = pivots[player][hand];
              const handPosition = handPositions[player][hand];
              return (
                <Box
                  key={`${player}-${hand}`}
                  sx={{
                    border: (muiTheme) =>
                      `1px solid ${muiTheme.palette.divider}`,
                    borderLeft: `3px solid ${
                      hand === "left" ? colors.left : colors.right
                    }`,
                    px: 1.25,
                    py: 0.75,
                    opacity: player === "A" ? 1 : 0.75,
                  }}
                >
                  <Typography
                    variant="caption"
                    sx={{ fontWeight: 700, display: "block" }}
                  >
                    {player}
                    {hand === "left"
                      ? t("replay.compare.legendLeft")
                      : t("replay.compare.legendRight")}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{
                      fontVariantNumeric: "tabular-nums",
                      display: "block",
                    }}
                  >
                    {t("replay.compare.pivotLabel")}{" "}
                    {pivot
                      ? formatHeadRelativeCoords(pivot)
                      : t("replay.compare.pivotNone")}{" "}
                    / {t("replay.compare.handLabel")}{" "}
                    {handPosition
                      ? formatHeadRelativeCoords(handPosition)
                      : t("replay.compare.pivotNone")}
                  </Typography>
                </Box>
              );
            }),
          )}
        </Box>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: "block", mt: 0.5 }}
        >
          {t("replay.compare.pivotNote")}
        </Typography>
      </Box>
        </Box>
      </Box>
    </Box>
  );
};
