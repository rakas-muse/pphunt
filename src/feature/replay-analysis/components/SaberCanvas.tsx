import { useEffect, useMemo, useRef, useState } from "react";
import { Box, useTheme } from "@mui/material";
import { useTranslation } from "react-i18next";
import type { Pose, Quaternion, Vector3 } from "../lib/datReplay";
import { SABER_COLORS } from "../lib/saberColors";
import {
  rotateVector,
  saberTipPosition,
  type ResampledFrame,
  type TimeRange,
} from "../lib/replayAnalysis";
import {
  computeSwingAngleRange,
  formatSwingAngle,
  type SwingAngleStats,
  type SwingGuideMode,
  type SwingHand,
} from "../lib/swingAngle";
import {
  projectPoint,
  VIEW_BOUNDS,
  type SaberView,
} from "../lib/viewProjection";

export interface SaberCanvasProps {
  framesA: ResampledFrame[];
  framesB: ResampledFrame[];
  /** 表示時刻（秒）。 */
  time: number;
  /** 視点（正面/横）。既定は正面。 */
  view?: SaberView;
  /** 横視点ガイド線の表示モード（最大・最小 / 上下中央値）。既定は最大・最小。 */
  guideMode?: SwingGuideMode;
  /**
   * A のガイド線集計区間（選択区間のうち、区間内の最初のノート判定時刻
   * 以降）。横視点の振り角度ガイド線は、この区間のうち再生時点までに
   * 経過した部分を集計する。null なら A のガイド線は描かない
   * （区間内にノートが無い場合）。未指定なら両者とも描かない。
   */
  guideRangeA?: TimeRange | null;
  /** B のガイド線集計区間。意味は guideRangeA と同じ。 */
  guideRangeB?: TimeRange | null;
  /**
   * 回転支点の推定位置（頭基準相対）。薄い丸印で表示する。
   * null の手は表示しない。正面・横どちらの視点でも表示する。
   */
  pivots?: {
    A: { left: Vector3 | null; right: Vector3 | null };
    B: { left: Vector3 | null; right: Vector3 | null };
  };
  ariaLabel: string;
}

/** 軌跡残像の長さ（秒）。 */
const TRAIL_SECONDS = 0.4;
const TRAIL_STEP_SECONDS = 0.02;
/**
 * ノートレーン中心の目安（間隔 0.6m、中心 ±0.3m / ±0.9m）。
 * 頭 x=0 前提の固定線で、実際の頭の左右移動は反映されない。
 */
const LANE_CENTERS_X = [-0.9, -0.3, 0.3, 0.9] as const;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

const lerpVector = (a: Vector3, b: Vector3, t: number): Vector3 => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
  z: lerp(a.z, b.z, t),
});

/** 回転の正規化 lerp（nlerp）。スロー再生でも滑らかに補間する。 */
const nlerpQuaternion = (a: Quaternion, b: Quaternion, t: number): Quaternion => {
  const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = dot < 0 ? -1 : 1;
  const q = {
    x: lerp(a.x, sign * b.x, t),
    y: lerp(a.y, sign * b.y, t),
    z: lerp(a.z, sign * b.z, t),
    w: lerp(a.w, sign * b.w, t),
  };
  const length = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
};

const lerpPose = (a: Pose, b: Pose, t: number): Pose => ({
  position: lerpVector(a.position, b.position, t),
  rotation: nlerpQuaternion(a.rotation, b.rotation, t),
});

/**
 * 時刻のフレームを前後フレームの補間（位置 lerp＋回転 nlerp）で作る。
 * フレーム範囲外では最終姿勢で凍結表示せず null を返す
 * （呼び出し側で「データなし」を表示する）。
 */
const frameAt = (
  frames: readonly ResampledFrame[],
  time: number,
): ResampledFrame | null => {
  if (frames.length === 0) return null;
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (time < first.time || time > last.time) return null;
  if (frames.length === 1 || time === last.time) return last;
  let low = 0;
  let high = frames.length - 1;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid].time <= time) {
      low = mid;
    } else {
      high = mid;
    }
  }
  const a = frames[low];
  const b = frames[high];
  const span = b.time - a.time;
  if (span <= 0) return a;
  const t = (time - a.time) / span;
  if (t <= 0) return a;
  if (t >= 1) return b;
  return {
    time,
    head: lerpPose(a.head, b.head, t),
    leftHand: lerpPose(a.leftHand, b.leftHand, t),
    rightHand: lerpPose(a.rightHand, b.rightHand, t),
  };
};

const hasDataAt = (frames: readonly ResampledFrame[], time: number): boolean =>
  frames.length > 0 &&
  time >= frames[0].time &&
  time <= frames[frames.length - 1].time;

/**
 * 振り方プレビュー: 頭基準相対座標で両者のセイバー（柄＋刃）と先端軌跡の
 * 残像を重ね描きする。視点は正面（x→右、y→上。左右はプレイヤー視点）と
 * 横（z→右＝前方、y→上）の2つで、投影は表示側のみの変換。
 * 左手=赤・右手=青、A=実線・B=半透明＋破線。
 * フレーム範囲外のプレイヤーは描かず、「データなし」を表示する。
 */
export const SaberCanvas = ({
  framesA,
  framesB,
  time,
  view = "front",
  guideMode = "range",
  guideRangeA,
  guideRangeB,
  pivots,
  ariaLabel,
}: SaberCanvasProps) => {
  const { t } = useTranslation();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const noDataA = !hasDataAt(framesA, time);
  const noDataB = !hasDataAt(framesB, time);

  // 横視点の振り角度ガイド線（A左/A右/B左/B右）。
  // 再生中の毎フレーム再集計を避けるため、再生時点は 0.1 秒単位に丸める
  const swingBucket = Math.floor(time * 10) / 10;
  const swingGuides = useMemo(() => {
    if (view !== "side") return null;
    if (guideRangeA === undefined && guideRangeB === undefined) return null;
    const statsFor = (
      frames: ResampledFrame[],
      hand: SwingHand,
      guideRange: TimeRange | null | undefined,
    ): SwingAngleStats | null => {
      // 区間内にノートが無いプレイヤーはガイド線を表示しない。
      // 集計区間開始（区間内の最初のノート判定時刻）より前の再生時点では
      // computeSwingAngleRange が null を返すため、1ノーツ目を斬るまでは
      // 表示されない
      if (!guideRange) return null;
      // 丸めた時点が集計開始より前になる場合は実際の再生時点を使う
      // （1ノーツ目を斬った直後にサンプルなし表示にならないように）
      const endTime =
        swingBucket < guideRange.start
          ? Math.min(time, guideRange.end)
          : swingBucket;
      return computeSwingAngleRange(frames, hand, guideRange, endTime);
    };
    return [
      { player: "A" as const, hand: "left" as const, stats: statsFor(framesA, "left", guideRangeA) },
      { player: "A" as const, hand: "right" as const, stats: statsFor(framesA, "right", guideRangeA) },
      { player: "B" as const, hand: "left" as const, stats: statsFor(framesB, "left", guideRangeB) },
      { player: "B" as const, hand: "right" as const, stats: statsFor(framesB, "right", guideRangeB) },
    ];
    // time は swingBucket（0.1秒単位）経由でのみ追随させる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, guideRangeA, guideRangeB, framesA, framesB, swingBucket]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setSize((current) =>
        current.width === entry.contentRect.width &&
        current.height === entry.contentRect.height
          ? current
          : {
              width: entry.contentRect.width,
              height: entry.contentRect.height,
            },
      );
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const { width, height } = size;
      if (width === 0 || height === 0) return;
      const dpr = window.devicePixelRatio || 1;
      // canvas サイズ設定はビットマップのクリアを伴うため変化時のみ行う
      const targetWidth = Math.round(width * dpr);
      const targetHeight = Math.round(height * dpr);
      if (canvas.width !== targetWidth) canvas.width = targetWidth;
      if (canvas.height !== targetHeight) canvas.height = targetHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bounds = VIEW_BOUNDS[view];
      const scale = Math.min(
        width / (bounds.uMax - bounds.uMin),
        height / (bounds.vMax - bounds.vMin),
      );
      const originX = width / 2 - ((bounds.uMin + bounds.uMax) / 2) * scale;
      const originY = height / 2 + ((bounds.vMin + bounds.vMax) / 2) * scale;
      const toScreen = (point: Vector3): { x: number; y: number } => {
        const projected = projectPoint(view, point);
        return {
          x: originX + projected.u * scale,
          y: originY - projected.v * scale,
        };
      };
      const toScreenUV = (u: number, v: number): { x: number; y: number } => ({
        x: originX + u * scale,
        y: originY - v * scale,
      });

      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = theme.palette.background.paper;
      ctx.fillRect(0, 0, width, height);

      // 0.5m グリッドと中心軸
      ctx.lineWidth = 1;
      for (
        let gu = Math.ceil(bounds.uMin * 2) / 2;
        gu <= bounds.uMax;
        gu += 0.5
      ) {
        const { x } = toScreenUV(gu, 0);
        ctx.strokeStyle =
          gu === 0 ? theme.palette.text.secondary : theme.palette.divider;
        ctx.globalAlpha = gu === 0 ? 0.5 : 1;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (
        let gv = Math.ceil(bounds.vMin * 2) / 2;
        gv <= bounds.vMax;
        gv += 0.5
      ) {
        const { y } = toScreenUV(0, gv);
        ctx.strokeStyle =
          gv === 0 ? theme.palette.text.secondary : theme.palette.divider;
        ctx.globalAlpha = gv === 0 ? 0.5 : 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // ノートレーン中心の目安（間隔 0.6m、頭 x=0 前提の固定線）。
      // 左右方向が画面横軸になる正面図でのみ意味を持つため横視点では描かない
      if (view === "front") {
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = theme.palette.text.secondary;
        ctx.globalAlpha = 0.4;
        for (const laneX of LANE_CENTERS_X) {
          const { x } = toScreen({ x: laneX, y: 0, z: 0 });
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }

      // 頭（原点に固定）
      const headCenter = toScreen({ x: 0, y: 0, z: 0 });
      ctx.strokeStyle = theme.palette.text.secondary;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(headCenter.x, headCenter.y, 0.11 * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = theme.palette.text.secondary;
      ctx.beginPath();
      ctx.arc(headCenter.x, headCenter.y, 2, 0, Math.PI * 2);
      ctx.fill();

      const colors = isDark ? SABER_COLORS.dark : SABER_COLORS.light;

      const drawSaber = (
        frames: readonly ResampledFrame[],
        hand: "left" | "right",
        alpha: number,
        dashed: boolean,
      ) => {
        const color = hand === "left" ? colors.left : colors.right;
        const poseOf = (frame: ResampledFrame): Pose =>
          hand === "left" ? frame.leftHand : frame.rightHand;

        // 先端軌跡の残像（古いほど薄く、alpha は二乗カーブ）。
        // フレーム範囲外の時刻は描かない
        const trail: Array<{ x: number; y: number }> = [];
        for (
          let back = TRAIL_SECONDS;
          back >= 0;
          back -= TRAIL_STEP_SECONDS
        ) {
          const frame = frameAt(frames, time - back);
          if (!frame) continue;
          trail.push(toScreen(saberTipPosition(poseOf(frame))));
        }
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.setLineDash(dashed ? [6, 5] : []);
        for (let i = 1; i < trail.length; i += 1) {
          const ratio = i / trail.length;
          ctx.strokeStyle = color;
          ctx.globalAlpha = alpha * ratio * ratio * 0.6;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
          ctx.lineTo(trail[i].x, trail[i].y);
          ctx.stroke();
        }

        const frame = frameAt(frames, time);
        if (!frame) {
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          return;
        }
        const pose = poseOf(frame);
        const direction = rotateVector(pose.rotation, { x: 0, y: 0, z: 1 });
        const handPoint = toScreen(pose.position);
        const tipPoint = toScreen(saberTipPosition(pose));
        const gripEnd = toScreen({
          x: pose.position.x - direction.x * 0.14,
          y: pose.position.y - direction.y * 0.14,
          z: pose.position.z - direction.z * 0.14,
        });

        // 柄
        ctx.strokeStyle = theme.palette.text.primary;
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(gripEnd.x, gripEnd.y);
        ctx.lineTo(handPoint.x, handPoint.y);
        ctx.stroke();

        // 刃
        ctx.strokeStyle = color;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(handPoint.x, handPoint.y);
        ctx.lineTo(tipPoint.x, tipPoint.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // 手位置
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(handPoint.x, handPoint.y, 3.5, 0, Math.PI * 2);
        ctx.fill();

        // 先端が描画範囲外なら、端にインジケータを出して見失わないようにする
        if (
          tipPoint.x < 0 ||
          tipPoint.x > width ||
          tipPoint.y < 0 ||
          tipPoint.y > height
        ) {
          const edgeX = Math.min(Math.max(tipPoint.x, 8), width - 8);
          const edgeY = Math.min(Math.max(tipPoint.y, 8), height - 8);
          ctx.beginPath();
          ctx.arc(edgeX, edgeY, 5, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      };


      // 横視点のみ: 振り角度ガイド線。選択区間の再生時点までに刃方向が
      // 達した最大角度（振り上げ側）と最小角度（振り下げ側）の方向へ、
      // 現在の手位置を起点に直線を引き、終端に角度を表示する。
      // 角度は水平前方0°・上向き正（+90°=真上、-90°=真下、±180°=後方）。
      // 起点を手位置にすることで、刃が手首を中心にどれだけ振れたかが読める
      const GUIDE_LENGTH_M = 1.35;
      const drawSwingGuides = (
        frames: readonly ResampledFrame[],
        hand: "left" | "right",
        stats: SwingAngleStats | null,
        guideRange: TimeRange | null | undefined,
        alpha: number,
        dashed: boolean,
      ) => {
        if (!stats) return;
        // 起点は現在の手位置。区間終了後・フレーム範囲外で現在位置が
        // 取れない場合は、集計対象の終端（区間終了時点、それも範囲外なら
        // フレーム範囲の端）の手位置にフォールバックし、ガイド線自体は
        // 消さない（集計値は区間終了で止まっているため）
        const originTime =
          guideRange && frames.length > 0
            ? Math.min(
                Math.max(Math.min(time, guideRange.end), frames[0].time),
                frames[frames.length - 1].time,
              )
            : time;
        const frame = frameAt(frames, originTime);
        if (!frame) return;
        const pose = hand === "left" ? frame.leftHand : frame.rightHand;
        const color = hand === "left" ? colors.left : colors.right;
        const origin = toScreen(pose.position);
        // range: 最大・最小の2本。median: 振り上げ側中央値・振り下げ側
        // 中央値の2本（等間隔サンプルの中央値＝時間で重み付けした値）。
        // 中央値モードでは最大・最小を併記しない（中央値が限界の代替のため）。
        // 片側サンプルが無い場合はその側の線を描かない
        const guideAngles: Array<number | null> =
          guideMode === "median"
            ? [stats.upMedianDeg, stats.downMedianDeg]
            : stats.maxDeg === stats.minDeg
              ? [stats.maxDeg]
              : [stats.maxDeg, stats.minDeg];
        const lines: Array<{ deg: number; emphasized: boolean }> =
          guideAngles
            .filter((deg): deg is number => deg !== null)
            .map((deg) => ({ deg, emphasized: true }));
        ctx.lineCap = "round";
        for (const { deg, emphasized } of lines) {
          const rad = (deg * Math.PI) / 180;
          const end = toScreen({
            x: pose.position.x,
            y: pose.position.y + Math.sin(rad) * GUIDE_LENGTH_M,
            z: pose.position.z + Math.cos(rad) * GUIDE_LENGTH_M,
          });
          // ガイド線本体（刃より細く、軌跡残像を邪魔しない）
          ctx.strokeStyle = color;
          ctx.globalAlpha = alpha * (emphasized ? 0.75 : 0.25);
          ctx.lineWidth = emphasized ? 2 : 1;
          ctx.setLineDash(dashed ? [6, 4] : []);
          ctx.beginPath();
          ctx.moveTo(origin.x, origin.y);
          ctx.lineTo(end.x, end.y);
          ctx.stroke();
          ctx.setLineDash([]);
          if (!emphasized) continue;
          // 終端の角度ラベル（線の延長方向に少し外へ置く）
          const label = formatSwingAngle(deg);
          ctx.font = "600 11px sans-serif";
          const labelWidth = ctx.measureText(label).width;
          const labelX = Math.min(
            Math.max(end.x + Math.cos(rad) * 14, labelWidth / 2 + 4),
            width - labelWidth / 2 - 4,
          );
          const labelY = Math.min(
            Math.max(end.y - Math.sin(rad) * 14, 12),
            height - 6,
          );
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = theme.palette.background.paper;
          ctx.fillRect(
            labelX - labelWidth / 2 - 3,
            labelY - 11,
            labelWidth + 6,
            15,
          );
          ctx.globalAlpha = alpha;
          ctx.fillStyle = color;
          ctx.textAlign = "center";
          ctx.fillText(label, labelX, labelY);
          ctx.textAlign = "left";
        }
        ctx.globalAlpha = 1;
      };

      if (swingGuides) {
        const guideFor = (player: "A" | "B", hand: "left" | "right") =>
          swingGuides.find(
            (guide) => guide.player === player && guide.hand === hand,
          )?.stats ?? null;
        // B（半透明＋破線）を先に、A（実線）を上に描く
        drawSwingGuides(framesB, "left", guideFor("B", "left"), guideRangeB, 0.55, true);
        drawSwingGuides(framesB, "right", guideFor("B", "right"), guideRangeB, 0.55, true);
        drawSwingGuides(framesA, "left", guideFor("A", "left"), guideRangeA, 1, false);
        drawSwingGuides(framesA, "right", guideFor("A", "right"), guideRangeA, 1, false);
      }

      // 回転支点の推定位置を薄い丸印＋十字で表示する（両視点共通）。
      // セイバー本体より下に描き、振りの邪魔をしない
      if (pivots) {
        const drawPivot = (
          pivot: Vector3 | null,
          hand: "left" | "right",
          alpha: number,
          dashed: boolean,
        ) => {
          if (!pivot) return;
          const color = hand === "left" ? colors.left : colors.right;
          const point = toScreen(pivot);
          ctx.strokeStyle = color;
          ctx.globalAlpha = alpha * 0.45;
          ctx.lineWidth = 1.5;
          ctx.setLineDash(dashed ? [4, 4] : []);
          ctx.beginPath();
          ctx.arc(point.x, point.y, 7, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(point.x - 10, point.y);
          ctx.lineTo(point.x + 10, point.y);
          ctx.moveTo(point.x, point.y - 10);
          ctx.lineTo(point.x, point.y + 10);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        };
        drawPivot(pivots.B.left, "left", 0.55, true);
        drawPivot(pivots.B.right, "right", 0.55, true);
        drawPivot(pivots.A.left, "left", 1, false);
        drawPivot(pivots.A.right, "right", 1, false);
      }

      // B（半透明＋破線）を先に、A（実線）を上に描く
      drawSaber(framesB, "left", 0.5, true);
      drawSaber(framesB, "right", 0.5, true);
      drawSaber(framesA, "left", 1, false);
      drawSaber(framesA, "right", 1, false);

      // フレーム範囲外は凍結表示せず「データなし」を明示する
      const noDataCandidates: Array<string | null> = [
        noDataA ? t("replay.compare.noDataA") : null,
        noDataB ? t("replay.compare.noDataB") : null,
      ];
      const noDataLabels = noDataCandidates.filter(
        (label): label is string => label !== null,
      );
      if (noDataLabels.length > 0) {
        ctx.font = "600 13px sans-serif";
        const labelX = 6;
        noDataLabels.forEach((label, index) => {
          const y = 22 + index * 20;
          const textWidth = ctx.measureText(label).width;
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = theme.palette.background.paper;
          ctx.fillRect(labelX, y - 14, textWidth + 12, 19);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = theme.palette.divider;
          ctx.lineWidth = 1;
          ctx.strokeRect(labelX, y - 14, textWidth + 12, 19);
          ctx.fillStyle = theme.palette.text.secondary;
          ctx.fillText(label, labelX + 6, y);
        });
      }
    };

    draw();
  }, [
    framesA,
    framesB,
    time,
    view,
    guideMode,
    guideRangeA,
    guideRangeB,
    pivots,
    swingGuides,
    isDark,
    theme,
    size,
    noDataA,
    noDataB,
    t,
  ]);

  return (
    <Box
      ref={containerRef}
      sx={{
        width: "100%",
        // モバイルは 4:3、ワイド画面ではビューポート高に合わせて
        // ステージを大きく取る（横長レターボックス化の防止）
        aspectRatio: { xs: "4 / 3", lg: "auto" },
        // ワイド画面では比較ビューの残り高さにフィットさせ、
        // Canvas 全体がスクロールなしで見えるようにする
        flex: { lg: 1 },
        minHeight: { lg: 240 },
        maxHeight: { xs: 520, lg: "none" },
        border: `1px solid ${theme.palette.divider}`,
        bgcolor: "background.paper",
      }}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={ariaLabel}
        data-testid="saber-canvas"
        data-view={view}
        data-guide-mode={swingGuides ? guideMode : ""}
        data-swing-angles={
          swingGuides
            ? swingGuides
                .map((guide) => {
                  const key = `${guide.player}${guide.hand === "left" ? "L" : "R"}`;
                  if (!guide.stats) return `${key}:none`;
                  if (guideMode === "median") {
                    // 振り上げ側中央値/振り下げ側中央値。片側が無ければ none
                    const up =
                      guide.stats.upMedianDeg === null
                        ? "none"
                        : formatSwingAngle(guide.stats.upMedianDeg);
                    const down =
                      guide.stats.downMedianDeg === null
                        ? "none"
                        : formatSwingAngle(guide.stats.downMedianDeg);
                    return up === "none" && down === "none"
                      ? `${key}:none`
                      : `${key}:${up}/${down}`;
                  }
                  return `${key}:${formatSwingAngle(guide.stats.maxDeg)}/${formatSwingAngle(guide.stats.minDeg)}`;
                })
                .join(" ")
            : ""
        }
        data-pivots={
          pivots
            ? (["A", "B"] as const)
                .flatMap((player) =>
                  (["left", "right"] as const).map((hand) => {
                    const pivot = pivots[player][hand];
                    const key = `${player}${hand === "left" ? "L" : "R"}`;
                    return pivot
                      ? `${key}:${pivot.x.toFixed(2)},${pivot.y.toFixed(2)},${pivot.z.toFixed(2)}`
                      : `${key}:none`;
                  }),
                )
                .join(" ")
            : ""
        }
        data-no-data={`${noDataA ? "A" : ""}${noDataB ? "B" : ""}`}
        style={{ display: "block", width: "100%", height: "100%" }}
      />
    </Box>
  );
};
