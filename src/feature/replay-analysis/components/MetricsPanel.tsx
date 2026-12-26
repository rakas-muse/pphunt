import { memo } from "react";
import {
  Alert,
  Box,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import type { ReplayMetrics } from "../lib/replayAnalysis";

export interface MetricsPanelProps {
  metricsA: ReplayMetrics;
  metricsB: ReplayMetrics;
  nameA: string;
  nameB: string;
}

interface MetricRow {
  label: string;
  /** サンプル数表示（"n=12/34" など）。無い指標は undefined。 */
  countText?: string;
  a: string;
  b: string;
  diff: string;
  /** 差分（B−A）が A から見て良い方向か。判定できない指標は null。 */
  tone: "good" | "bad" | null;
}

const NO_VALUE = "—";

const fmt = (value: number | null | undefined, digits: number): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return NO_VALUE;
  }
  const rounded = Number(value.toFixed(digits));
  // "-0.0" を表示しない
  return (rounded === 0 ? 0 : rounded).toFixed(digits);
};

/**
 * 差分文字列（B−A）と色判定を作る。
 * higherBetter が null の指標（待機位置など）は色を付けない。
 */
const diffOf = (
  a: number | null | undefined,
  b: number | null | undefined,
  digits: number,
  higherBetter: boolean | null,
): Pick<MetricRow, "diff" | "tone"> => {
  if (
    a === null ||
    a === undefined ||
    b === null ||
    b === undefined ||
    !Number.isFinite(a) ||
    !Number.isFinite(b)
  ) {
    return { diff: NO_VALUE, tone: null };
  }
  const delta = b - a;
  const rounded = Number(delta.toFixed(digits));
  const sign = rounded > 0 ? "+" : "";
  let tone: MetricRow["tone"] = null;
  if (higherBetter !== null && rounded !== 0) {
    tone = delta > 0 === higherBetter ? "good" : "bad";
  }
  return { diff: `${sign}${fmt(delta, digits)}`, tone };
};

/** 切断方向 0–8 の矢印表示。 */
const DIRECTION_ARROWS = ["↑", "↓", "←", "→", "↖", "↗", "↙", "↘", "●"];

/**
 * 数値指標パネル。A vs B と差分（B−A）を主役に表示する。
 * 差分の色は「B の方が良い」場合に緑、「A の方が良い」場合に赤
 * （タイミング平均など良し悪しを判定できない指標は色なし）。
 * 推定スコア・精度系は good ノートのみの平均である旨は
 * ページ側の注記（replay.metrics.note）で明示する。
 * 再生中の 60fps 再レンダーに巻き込まれないよう memo 化する。
 */
export const MetricsPanel = memo(function MetricsPanel({
  metricsA,
  metricsB,
  nameA,
  nameB,
}: MetricsPanelProps) {
  const { t } = useTranslation();

  const row = (
    label: string,
    a: number | null | undefined,
    b: number | null | undefined,
    digits: number,
    higherBetter: boolean | null,
    scale = 1,
    counts?: { a?: number; b?: number },
  ): MetricRow => ({
    label,
    countText:
      counts && (counts.a !== undefined || counts.b !== undefined)
        ? `n=${counts.a ?? "—"}/${counts.b ?? "—"}`
        : undefined,
    a: fmt(a === null || a === undefined ? a : a * scale, digits),
    b: fmt(b === null || b === undefined ? b : b * scale, digits),
    ...diffOf(
      a === null || a === undefined ? a : a * scale,
      b === null || b === undefined ? b : b * scale,
      digits,
      higherBetter,
    ),
  });

  const handLabel = (hand: "left" | "right"): string =>
    hand === "left" ? t("replay.metrics.leftHand") : t("replay.metrics.rightHand");

  const sections: Array<{ title: string; note?: string; rows: MetricRow[] }> = [
    {
      title: t("replay.metrics.accuracySection"),
      note: t("replay.metrics.estimatedScoreNote"),
      rows: [
        row(
          t("replay.metrics.estimatedScore"),
          metricsA.accuracy?.estimatedScore,
          metricsB.accuracy?.estimatedScore,
          1,
          true,
          1,
          { a: metricsA.accuracy?.count, b: metricsB.accuracy?.count },
        ),
        row(
          t("replay.metrics.beforeRating"),
          metricsA.accuracy?.beforeRating,
          metricsB.accuracy?.beforeRating,
          3,
          true,
        ),
        row(
          t("replay.metrics.afterRating"),
          metricsA.accuracy?.afterRating,
          metricsB.accuracy?.afterRating,
          3,
          true,
        ),
        row(
          t("replay.metrics.centerDistance"),
          metricsA.accuracy?.centerDistance,
          metricsB.accuracy?.centerDistance,
          1,
          false,
          100,
        ),
        row(
          t("replay.metrics.cutDirectionDeviation"),
          metricsA.cutDirectionDeviation?.meanAbsolute,
          metricsB.cutDirectionDeviation?.meanAbsolute,
          1,
          false,
          1,
          {
            a: metricsA.cutDirectionDeviation?.count,
            b: metricsB.cutDirectionDeviation?.count,
          },
        ),
        ...[0, 1].map((colorType) =>
          row(
            t("replay.metrics.colorScore", {
              hand: handLabel(colorType === 0 ? "left" : "right"),
            }),
            metricsA.byColor.find((entry) => entry.colorType === colorType)
              ?.estimatedScore,
            metricsB.byColor.find((entry) => entry.colorType === colorType)
              ?.estimatedScore,
            1,
            true,
            1,
            {
              a: metricsA.byColor.find(
                (entry) => entry.colorType === colorType,
              )?.count,
              b: metricsB.byColor.find(
                (entry) => entry.colorType === colorType,
              )?.count,
            },
          ),
        ),
      ],
    },
    {
      title: t("replay.metrics.timingSection"),
      rows: [
        row(
          t("replay.metrics.timingMean"),
          metricsA.timing?.meanDeviation,
          metricsB.timing?.meanDeviation,
          1,
          null,
          1000,
          { a: metricsA.timing?.count, b: metricsB.timing?.count },
        ),
        row(
          t("replay.metrics.timingStd"),
          metricsA.timing?.stdDeviation,
          metricsB.timing?.stdDeviation,
          1,
          false,
          1000,
        ),
        row(
          t("replay.metrics.missCount"),
          metricsA.missCount,
          metricsB.missCount,
          0,
          false,
        ),
        row(
          t("replay.metrics.badCount"),
          metricsA.badCount,
          metricsB.badCount,
          0,
          false,
        ),
        row(
          t("replay.metrics.noteCount"),
          metricsA.noteCount,
          metricsB.noteCount,
          0,
          null,
        ),
      ],
    },
    {
      title: t("replay.metrics.swingSection"),
      note: `${t("replay.metrics.armRatioNote")} ${t("replay.metrics.resetSpeedNote")}`,
      rows: (["left", "right"] as const).flatMap((hand) => [
        row(
          t("replay.metrics.tipSpeedP95", { hand: handLabel(hand) }),
          metricsA.saberTipSpeed[hand]?.p95,
          metricsB.saberTipSpeed[hand]?.p95,
          1,
          null,
          1,
          {
            a: metricsA.saberTipSpeed[hand]?.count,
            b: metricsB.saberTipSpeed[hand]?.count,
          },
        ),
        row(
          t("replay.metrics.tipSpeedMean", { hand: handLabel(hand) }),
          metricsA.saberTipSpeed[hand]?.mean,
          metricsB.saberTipSpeed[hand]?.mean,
          1,
          null,
        ),
        row(
          t("replay.metrics.armRatio", { hand: handLabel(hand) }),
          metricsA.swingRatio[hand]?.armRatio,
          metricsB.swingRatio[hand]?.armRatio,
          0,
          null,
          100,
        ),
        row(
          t("replay.metrics.resetSpeed", { hand: handLabel(hand) }),
          metricsA.resetSpeed[hand]?.mean,
          metricsB.resetSpeed[hand]?.mean,
          1,
          null,
          1,
          {
            a: metricsA.resetSpeed[hand]?.count,
            b: metricsB.resetSpeed[hand]?.count,
          },
        ),
      ]),
    },
    {
      title: t("replay.metrics.standbySection"),
      note: t("replay.metrics.standbyNote"),
      rows: (["left", "right"] as const).flatMap((hand) => {
        const standbyA = metricsA.standbyPosition[hand];
        const standbyB = metricsB.standbyPosition[hand];
        const positionText = (
          standby: typeof standbyA,
        ): string =>
          standby
            ? `(${fmt(standby.mean.x * 100, 0)}, ${fmt(standby.mean.y * 100, 0)}, ${fmt(standby.mean.z * 100, 0)})`
            : NO_VALUE;
        const positionDiff =
          standbyA && standbyB
            ? `(${fmt((standbyB.mean.x - standbyA.mean.x) * 100, 0)}, ${fmt((standbyB.mean.y - standbyA.mean.y) * 100, 0)}, ${fmt((standbyB.mean.z - standbyA.mean.z) * 100, 0)})`
            : NO_VALUE;
        return [
          {
            label: t("replay.metrics.standbyPosition", {
              hand: handLabel(hand),
            }),
            a: positionText(standbyA),
            b: positionText(standbyB),
            diff: positionDiff,
            tone: null,
            countText: `n=${standbyA?.count ?? "—"}/${standbyB?.count ?? "—"}`,
          } satisfies MetricRow,
          row(
            t("replay.metrics.standbySpread", { hand: handLabel(hand) }),
            standbyA?.spread,
            standbyB?.spread,
            1,
            false,
            100,
            { a: standbyA?.count, b: standbyB?.count },
          ),
        ];
      }),
    },
    {
      title: t("replay.metrics.directionSection"),
      rows: DIRECTION_ARROWS.map((arrow, cutDirection) =>
        row(
          `${arrow} ${t("replay.metrics.directionScore")}`,
          metricsA.byCutDirection.find(
            (entry) => entry.cutDirection === cutDirection,
          )?.estimatedScore,
          metricsB.byCutDirection.find(
            (entry) => entry.cutDirection === cutDirection,
          )?.estimatedScore,
          1,
          true,
          1,
          {
            a: metricsA.byCutDirection.find(
              (entry) => entry.cutDirection === cutDirection,
            )?.count,
            b: metricsB.byCutDirection.find(
              (entry) => entry.cutDirection === cutDirection,
            )?.count,
          },
        ),
      ).filter((entry) => entry.a !== NO_VALUE || entry.b !== NO_VALUE),
    },
  ];

  const positionCell = (lineIndex: number, lineLayer: number) => {
    const a = metricsA.byPosition.find(
      (entry) => entry.lineIndex === lineIndex && entry.lineLayer === lineLayer,
    );
    const b = metricsB.byPosition.find(
      (entry) => entry.lineIndex === lineIndex && entry.lineLayer === lineLayer,
    );
    if (!a && !b) return NO_VALUE;
    const { diff, tone } = diffOf(a?.estimatedScore, b?.estimatedScore, 1, true);
    return (
      <Box component="span">
        {fmt(a?.estimatedScore, 1)} / {fmt(b?.estimatedScore, 1)}{" "}
        <Box
          component="span"
          sx={{
            fontWeight: 700,
            color:
              tone === "good"
                ? "success.main"
                : tone === "bad"
                  ? "error.main"
                  : "text.secondary",
          }}
        >
          ({diff})
        </Box>{" "}
        <Box component="span" sx={{ color: "text.secondary", fontSize: "0.75em" }}>
          n={a?.count ?? "—"}/{b?.count ?? "—"}
        </Box>
      </Box>
    );
  };

  const isEmptyRange = metricsA.noteCount === 0 && metricsB.noteCount === 0;

  return (
    <Box data-testid="metrics-panel">
      {isEmptyRange ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t("replay.metrics.emptyRange")}
        </Alert>
      ) : null}
      {sections.map((section) =>
        section.rows.length === 0 ? null : (
          <Box key={section.title} sx={{ mb: 3 }}>
            <Typography variant="subtitle1" component="h3" sx={{ mb: 0.5 }}>
              {section.title}
            </Typography>
            {section.note ? (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: "block", mb: 0.5 }}
              >
                {section.note}
              </Typography>
            ) : null}
            <Box sx={{ overflowX: "auto" }}>
            <Table size="small" aria-label={section.title} sx={{ minWidth: 440 }}>
              <TableHead>
                <TableRow>
                  <TableCell>{t("replay.metrics.metric")}</TableCell>
                  <TableCell align="right">A: {nameA}</TableCell>
                  <TableCell align="right">B: {nameB}</TableCell>
                  <TableCell align="right">
                    {t("replay.metrics.diff")}
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {section.rows.map((entry) => (
                  <TableRow key={entry.label}>
                    <TableCell component="th" scope="row">
                      {entry.label}
                      {entry.countText ? (
                        <Typography
                          component="span"
                          variant="caption"
                          color="text.secondary"
                          sx={{ ml: 0.75, whiteSpace: "nowrap" }}
                        >
                          {entry.countText}
                        </Typography>
                      ) : null}
                    </TableCell>
                    <TableCell align="right">{entry.a}</TableCell>
                    <TableCell align="right">{entry.b}</TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontWeight: 700,
                        color:
                          entry.tone === "good"
                            ? "success.main"
                            : entry.tone === "bad"
                              ? "error.main"
                              : "text.primary",
                      }}
                    >
                      {entry.diff}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </Box>
          </Box>
        ),
      )}

      <Box>
        <Typography variant="subtitle1" component="h3" sx={{ mb: 0.5 }}>
          {t("replay.metrics.positionSection")}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
          {t("replay.metrics.positionNote")}
        </Typography>
        <Box sx={{ overflowX: "auto" }}>
        <Table
          size="small"
          aria-label={t("replay.metrics.positionSection")}
          sx={{ minWidth: 440 }}
        >
          <TableBody>
            {[2, 1, 0].map((lineLayer) => (
              <TableRow key={lineLayer}>
                {[0, 1, 2, 3].map((lineIndex) => (
                  <TableCell key={lineIndex} align="center">
                    {positionCell(lineIndex, lineLayer)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </Box>
      </Box>
    </Box>
  );
});
