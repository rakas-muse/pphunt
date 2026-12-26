import { useState, type ReactNode } from "react";
import {
  Box,
  Button,
  ButtonBase,
  Chip,
  CircularProgress,
  Stack,
  Typography,
  useTheme,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { CountryFlagV2 } from "../../player-search/components/CountryFlagV2";
import { designTokens } from "../../player-search/components/pphuntThemeV2";
import type { LeaderboardEntry } from "../lib/replayApi";

export interface LeaderboardCandidatesProps {
  entries: LeaderboardEntry[];
  isLoading: boolean;
  hasError: boolean;
  /** 国別フィルタの候補（プレイヤーAの国を先頭に並べ済み）。 */
  countries: string[];
  /** 選択中の国コード。null は全体（フィルタなし）。 */
  scope: string | null;
  onScopeChange: (scope: string | null) => void;
  selectedPlayerId: string | null;
  onSelect: (entry: LeaderboardEntry) => void;
  /** プレイヤーAのID。自己比較防止のため候補から選択不可にする。 */
  playerAId?: string | null;
  /** 取得失敗時の再試行。 */
  onRetry?: () => void;
}

const MAX_VISIBLE_ENTRIES = 30;

/**
 * プレイヤーB候補: リーダーボード上位者リスト＋国別フィルタ。
 * 国旗チップの先頭はプレイヤーAと同じ国（親が並び順と既定値を決める）。
 * リプレイの無いスコアは選択不可として明示する。
 */
export const LeaderboardCandidates = ({
  entries,
  isLoading,
  hasError,
  countries,
  scope,
  onScopeChange,
  selectedPlayerId,
  onSelect,
  playerAId = null,
  onRetry,
}: LeaderboardCandidatesProps) => {
  // 「もっと見る」の展開状態は候補リスト単位で保持する
  // （リストが差し替われば自動で初期表示に戻る）
  const [expandedFor, setExpandedFor] = useState<LeaderboardEntry[] | null>(
    null,
  );
  const isExpanded = expandedFor === entries;
  const visibleCount = isExpanded ? entries.length : MAX_VISIBLE_ENTRIES;
  const { t } = useTranslation();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const accent = isDark ? designTokens.accent.dark : designTokens.accent.light;
  const accentSoft = isDark
    ? designTokens.accentSoft.dark
    : designTokens.accentSoft.light;

  const scopeChip = (
    key: string,
    label: ReactNode,
    value: string | null,
    ariaLabel: string,
  ) => (
    <Chip
      key={key}
      label={label}
      aria-label={ariaLabel}
      aria-pressed={scope === value}
      variant={scope === value ? "filled" : "outlined"}
      color={scope === value ? "primary" : "default"}
      onClick={() => onScopeChange(value)}
      sx={{ cursor: "pointer", flexShrink: 0 }}
    />
  );

  return (
    <Box>
      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "baseline", flexWrap: "wrap", mb: 0.25 }}
      >
        <Typography variant="body2" sx={{ fontWeight: 700 }}>
          {t("replay.leaderboard.heading")}
        </Typography>
        {!isLoading && !hasError ? (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ fontVariantNumeric: "tabular-nums" }}
          >
            {t("replay.leaderboard.summary", {
              scope: scope ?? t("replay.leaderboard.global"),
              count: entries.length,
            })}
          </Typography>
        ) : null}
      </Stack>
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: "block", mb: 1 }}
      >
        {t("replay.leaderboard.hint")}
      </Typography>
      <Stack
        direction="row"
        spacing={0.75}
        sx={{
          flexWrap: "nowrap",
          gap: 0.75,
          mb: 1.5,
          overflowX: "auto",
          pb: 0.5,
          // 国の数が多くてもチップが何段にも折り返して候補リストを
          // 押し下げないよう、1行横スクロールにする
          scrollbarWidth: "thin",
        }}
        role="group"
        aria-label={t("replay.leaderboard.countryFilter")}
      >
        {countries.length > 0
          ? scopeChip(
              `country-${countries[0]}`,
              <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                <CountryFlagV2 country={countries[0]} isDark={isDark} />
                <span>
                  {countries[0]}
                  <Typography
                    component="span"
                    variant="caption"
                    sx={{ ml: 0.75, opacity: 0.75 }}
                  >
                    {t("replay.leaderboard.sameCountryAsA")}
                  </Typography>
                </span>
              </Stack>,
              countries[0],
              t("replay.leaderboard.countryScope", { country: countries[0] }),
            )
          : null}
        {scopeChip(
          "global",
          t("replay.leaderboard.global"),
          null,
          t("replay.leaderboard.global"),
        )}
        {countries.slice(1).map((country) =>
          scopeChip(
            `country-${country}`,
            <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
              <CountryFlagV2 country={country} isDark={isDark} />
              <span>{country}</span>
            </Stack>,
            country,
            t("replay.leaderboard.countryScope", { country }),
          ),
        )}
      </Stack>

      {isLoading ? (
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", py: 1 }}>
          <CircularProgress size={16} />
          <Typography variant="body2" color="text.secondary">
            {t("replay.leaderboard.loading")}
          </Typography>
        </Stack>
      ) : hasError ? (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
          <Typography variant="body2" color="error">
            {t("replay.leaderboard.failed")}
          </Typography>
          {onRetry ? (
            <Button size="small" variant="outlined" onClick={onRetry}>
              {t("replay.form.retry")}
            </Button>
          ) : null}
        </Stack>
      ) : entries.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t("replay.leaderboard.empty")}
        </Typography>
      ) : (
        <>
        <Box
          sx={{
            maxHeight: 320,
            overflowY: "auto",
            border: `1px solid ${theme.palette.divider}`,
          }}
        >
          <Stack
            direction="row"
            aria-hidden="true"
            sx={{
              px: 1.5,
              py: 0.5,
              gap: 1.25,
              alignItems: "center",
              borderBottom: `1px solid ${theme.palette.divider}`,
              position: "sticky",
              top: 0,
              bgcolor: "background.paper",
              zIndex: 1,
            }}
          >
            <Typography variant="caption" color="text.secondary" sx={{ minWidth: 44 }}>
              {t("replay.leaderboard.colRank")}
            </Typography>
            {/* 行側の国旗（16px）分のスペーサーで見出し位置を揃える */}
            <Box aria-hidden="true" sx={{ width: 16, flexShrink: 0 }} />
            <Typography variant="caption" color="text.secondary" sx={{ flex: 1, minWidth: 0 }}>
              {t("replay.leaderboard.colPlayer")}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ minWidth: 64, textAlign: "right" }}>
              {t("replay.leaderboard.colAccuracy")}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ minWidth: 64, textAlign: "right", display: { xs: "none", sm: "block" } }}
            >
              {t("replay.leaderboard.colPp")}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ minWidth: 92, textAlign: "center" }}>
              {t("replay.leaderboard.colStatus")}
            </Typography>
          </Stack>
          {entries.slice(0, visibleCount).map((entry) => {
            const isSelected = entry.player.id === selectedPlayerId;
            const isSameAsA =
              playerAId !== null && entry.player.id === playerAId;
            const disabled = !entry.hasReplay || isSameAsA;
            return (
              <ButtonBase
                key={entry.scoreId}
                disabled={disabled}
                aria-pressed={isSelected}
                onClick={() => onSelect(entry)}
                aria-label={t("replay.leaderboard.selectPlayer", {
                  name: entry.player.name,
                })}
                sx={{
                  display: "flex",
                  width: "100%",
                  justifyContent: "flex-start",
                  textAlign: "left",
                  px: 1.5,
                  py: 0.9,
                  gap: 1.25,
                  alignItems: "center",
                  borderBottom: `1px solid ${theme.palette.divider}`,
                  bgcolor: isSelected ? accentSoft : "transparent",
                  boxShadow: isSelected ? `inset 3px 0 0 ${accent}` : "none",
                  opacity: disabled ? 0.55 : 1,
                  "&:hover": disabled
                    ? undefined
                    : { bgcolor: accentSoft },
                }}
              >
                <Typography
                  variant="body2"
                  sx={{ minWidth: 44, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
                >
                  #{entry.rank}
                </Typography>
                <CountryFlagV2 country={entry.player.country} isDark={isDark} />
                <Typography
                  variant="body2"
                  sx={{
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    fontWeight: isSelected ? 700 : 400,
                  }}
                >
                  {entry.player.name}
                </Typography>
                <Typography
                  variant="body2"
                  sx={{
                    minWidth: 64,
                    textAlign: "right",
                    fontVariantNumeric: "tabular-nums",
                    fontWeight: 600,
                  }}
                >
                  {(entry.accuracy * 100).toFixed(2)}%
                </Typography>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{
                    minWidth: 64,
                    textAlign: "right",
                    fontVariantNumeric: "tabular-nums",
                    display: { xs: "none", sm: "block" },
                  }}
                >
                  {entry.pp.toFixed(1)}pp
                </Typography>
                <Chip
                  size="small"
                  variant={isSelected ? "filled" : "outlined"}
                  color={
                    isSelected || (entry.hasReplay && !isSameAsA)
                      ? "primary"
                      : "default"
                  }
                  sx={{ minWidth: 92, justifyContent: "center" }}
                  label={
                    isSelected
                      ? t("replay.leaderboard.selected")
                      : isSameAsA
                        ? t("replay.leaderboard.sameAsA")
                        : entry.hasReplay
                          ? t("replay.leaderboard.hasReplay")
                          : t("replay.leaderboard.noReplay")
                  }
                />
              </ButtonBase>
            );
          })}
        </Box>
        {entries.length > MAX_VISIBLE_ENTRIES ? (
          <Button
            size="small"
            variant="text"
            sx={{ mt: 0.5 }}
            onClick={() => setExpandedFor(isExpanded ? null : entries)}
          >
            {isExpanded
              ? t("replay.leaderboard.showLess")
              : t("replay.leaderboard.showMore", {
                  count: entries.length - visibleCount,
                })}
          </Button>
        ) : null}
        </>
      )}
    </Box>
  );
};
