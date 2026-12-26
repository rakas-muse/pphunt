import { useEffect, useMemo, type ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  Container,
  CssBaseline,
  LinearProgress,
  Link,
  Stack,
  TextField,
  ThemeProvider,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router";
import i18n, { getAppLanguage } from "../../../i18n";
import { AsciiBackdrop } from "../../../common/ascii/AsciiBackdrop";
import { AsciiPanel } from "../../../common/ascii/AsciiPanel";
import { createPPHuntThemeV2 } from "../../player-search/components/pphuntThemeV2";
import { difficultyLabel } from "../lib/replayApi";
import { PlayerPicker } from "../components/PlayerPicker";
import { LeaderboardCandidates } from "../components/LeaderboardCandidates";
import { ComparisonView } from "../components/ComparisonView";
import {
  useReplayAnalysis,
  type ScoreCheck,
} from "../hooks/useReplayAnalysis";

/**
 * PPHunt Replay Analysis ページ。
 * 状態・副作用・データ取得・URL 復元/同期・解析実行は
 * useReplayAnalysis が持ち、このページはテーマ・レイアウト・描画のみを担う。
 */
export const ReplayAnalysisPage = () => {
  const { t } = useTranslation();
  const language = getAppLanguage(i18n.resolvedLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t("replay.title");
  }, [language, t]);

  const prefersDarkMode = useMediaQuery("(prefers-color-scheme: dark)");
  const theme = useMemo(
    () => createPPHuntThemeV2(prefersDarkMode ? "dark" : "light"),
    [prefersDarkMode],
  );

  const {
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
    modes,
    mode,
    difficultiesInMode,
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
    selectMode,
    selectDifficulty,
    changeScope,
    retryHashResolution,
    retryMap,
    retryLeaderboard,
    retryScoreA,
    retryScoreB,
    runAnalysis,
  } = useReplayAnalysis();

  const scoreStatusText = (
    check: ScoreCheck,
    onRetry: () => void,
  ): ReactNode => {
    switch (check.status) {
      case "checking":
        return (
          <Typography variant="body2" color="text.secondary">
            {t("replay.score.checking")}
          </Typography>
        );
      case "ready":
        return (
          <Typography variant="body2" color="success.main">
            {t("replay.score.ready", {
              accuracy: check.info ? (check.info.accuracy * 100).toFixed(2) : "",
              rank: check.info?.rank ?? "",
            })}
          </Typography>
        );
      case "noScore":
        return (
          <Typography variant="body2" color="error">
            {t("replay.score.noScore")}
          </Typography>
        );
      case "noReplay":
        return (
          <Typography variant="body2" color="error">
            {t("replay.score.noReplay", {
              accuracy: check.info ? (check.info.accuracy * 100).toFixed(2) : "",
              rank: check.info?.rank ?? "",
            })}
          </Typography>
        );
      case "failed":
        return (
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <Typography variant="body2" color="error">
              {t("replay.score.failed")}
            </Typography>
            <Button size="small" variant="outlined" onClick={onRetry}>
              {t("replay.form.retry")}
            </Button>
          </Stack>
        );
      default:
        return null;
    }
  };

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Box sx={{ minHeight: "100svh", position: "relative" }}>
        <AsciiBackdrop />
        <Container
          maxWidth={false}
          sx={{
            position: "relative",
            zIndex: 1,
            maxWidth: 1720,
            mx: "auto",
            px: { xs: 2, sm: 3, lg: 4 },
            py: { xs: 3, lg: 4 },
          }}
        >
          <Stack
            direction={{ xs: "column", md: "row" }}
            spacing={2}
            sx={{
              justifyContent: "space-between",
              alignItems: { md: "flex-end" },
              mb: 1.5,
            }}
          >
            <Box>
              <Typography
                variant="h3"
                component="h1"
                sx={{
                  fontWeight: 700,
                  letterSpacing: "0.01em",
                  fontSize: { xs: "1.75rem", md: "2.5rem" },
                  lineHeight: 1.15,
                }}
              >
                {t("replay.title")}
              </Typography>
              <Typography
                variant="body1"
                color="text.secondary"
                sx={{ mt: 1, maxWidth: 900 }}
              >
                {t("replay.description")}
              </Typography>
            </Box>
            <Link
              component={RouterLink}
              to="/"
              underline="hover"
              color="text.secondary"
              variant="body2"
              sx={{ whiteSpace: "nowrap", pb: { md: 0.5 } }}
            >
              {t("replay.backToTop")}
            </Link>
          </Stack>
          <Stack direction="row" aria-hidden="true" sx={{ mb: 3 }}>
            <Box sx={{ width: 72, height: 3, bgcolor: "primary.main" }} />
            <Box
              sx={{
                flex: 1,
                height: 3,
                borderBottom: (muiTheme) =>
                  `1px solid ${muiTheme.palette.divider}`,
              }}
            />
          </Stack>

          {/*
            ワイド画面では入力ステップを2カラムに展開する:
            左列に ①A・②hash・③難易度、右列に ④B（候補リスト）と
            ⑤開始を置く。DOM順は①〜⑤のままで、配置だけ grid-area で変える
            （モバイルでは1カラムで①〜⑤の順に積む）。
          */}
          <Box
            sx={{
              display: "grid",
              gap: { xs: 2.5, lg: 3 },
              gridTemplateColumns: {
                xs: "minmax(0, 1fr)",
                lg: "minmax(0, 1fr) minmax(0, 1fr)",
              },
              gridTemplateAreas: {
                xs: '"a" "hash" "diff" "b" "start"',
                lg: '"a b" "hash b" "diff start"',
              },
              gridTemplateRows: { lg: "auto auto 1fr" },
              alignItems: "stretch",
              mb: 3,
            }}
          >
            <AsciiPanel sx={{ gridArea: "a" }}>
              <PlayerPicker
                heading={t("replay.form.playerAHeading")}
                placeholder={t("replay.form.playerAPlaceholder")}
                ariaLabel={t("replay.form.playerALabel")}
                player={playerA}
                onSelect={selectPlayerAManually}
                autoFocus
              />
              {restoreErrorA ? (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {t(
                    restoreErrorA === "fallback"
                      ? "replay.form.restoreFailedAFallback"
                      : "replay.form.restoreFailedA",
                  )}
                </Alert>
              ) : null}
              <Box data-testid="score-status-a" sx={{ mt: 0.75 }}>
                {scoreStatusText(currentCheckA, retryScoreA)}
              </Box>
            </AsciiPanel>

            <AsciiPanel sx={{ gridArea: "hash" }}>
              <Typography variant="subtitle1" component="h2" sx={{ mb: 1 }}>
                {t("replay.form.hashHeading")}
              </Typography>
              <TextField
                fullWidth
                size="small"
                value={hashInput}
                onChange={(event) =>
                  changeHashInputManually(event.target.value)
                }
                placeholder={t("replay.form.hashPlaceholder")}
                label={t("replay.form.hashLabel")}
                error={hashInvalid}
                helperText={
                  hashInvalid ? t("replay.form.hashInvalid") : undefined
                }
                slotProps={{
                  htmlInput: { "aria-label": t("replay.form.hashLabel") },
                }}
              />
              {hashResolving ? (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 1 }}
                >
                  {t("replay.form.hashResolving")}
                </Typography>
              ) : null}
              {hashResolveFailed ? (
                <Alert
                  severity="error"
                  sx={{ mt: 1.5 }}
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={retryHashResolution}
                    >
                      {t("replay.form.retry")}
                    </Button>
                  }
                >
                  {t("replay.form.hashResolveFailed")}
                </Alert>
              ) : null}
              {mapStatus === "loading" ? (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 1 }}
                >
                  {t("replay.form.mapLoading")}
                </Typography>
              ) : null}
              {mapStatus === "notFound" ? (
                <Alert severity="warning" sx={{ mt: 1.5 }}>
                  {t("replay.form.mapNotFound")}
                </Alert>
              ) : null}
              {mapStatus === "failed" ? (
                <Alert
                  severity="error"
                  sx={{ mt: 1.5 }}
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={retryMap}
                    >
                      {t("replay.form.retry")}
                    </Button>
                  }
                >
                  {t("replay.form.mapFailed")}
                </Alert>
              ) : null}
              {mapInfo && mapStatus === "ready" ? (
                <Stack
                  direction="row"
                  spacing={1.5}
                  sx={{ alignItems: "center", mt: 1.5 }}
                >
                  {mapInfo.coverURL ? (
                    <Box
                      component="img"
                      src={mapInfo.coverURL}
                      alt=""
                      sx={{
                        width: 64,
                        height: 64,
                        objectFit: "cover",
                        border: (muiTheme) =>
                          `1px solid ${muiTheme.palette.divider}`,
                      }}
                    />
                  ) : null}
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body1" sx={{ fontWeight: 700 }}>
                      {mapInfo.songName || mapInfo.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {[mapInfo.songAuthorName, mapInfo.levelAuthorName]
                        .filter(Boolean)
                        .join(" / ")}
                      {mapInfo.bpm ? ` · BPM ${mapInfo.bpm}` : ""}
                    </Typography>
                  </Box>
                </Stack>
              ) : null}
              {hash && mapStatus === "ready" ? (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: "block", mt: 0.75, wordBreak: "break-all" }}
                >
                  {hash}
                </Typography>
              ) : null}
            </AsciiPanel>

            <AsciiPanel sx={{ gridArea: "diff" }}>
              <Typography variant="subtitle1" component="h2" sx={{ mb: 1 }}>
                {t("replay.form.difficultyHeading")}
              </Typography>
              {modes.length > 1 ? (
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ flexWrap: "wrap", gap: 1, mb: 1.5 }}
                  role="group"
                  aria-label={t("replay.form.modeLabel")}
                >
                  {modes.map((candidate) => (
                    <Button
                      key={candidate}
                      size="small"
                      variant={mode === candidate ? "contained" : "outlined"}
                      aria-pressed={mode === candidate}
                      onClick={() => selectMode(candidate)}
                    >
                      {candidate}
                    </Button>
                  ))}
                </Stack>
              ) : null}
              <Stack
                direction="row"
                spacing={1}
                sx={{ flexWrap: "wrap", gap: 1 }}
                role="group"
                aria-label={t("replay.form.difficultyLabel")}
              >
                {difficultiesInMode.map((option) => (
                  <Button
                    key={option.id}
                    size="small"
                    variant={
                      difficulty === option.difficulty
                        ? "contained"
                        : "outlined"
                    }
                    aria-pressed={difficulty === option.difficulty}
                    onClick={() => selectDifficulty(option.difficulty)}
                  >
                    {difficultyLabel(option.difficulty)}
                  </Button>
                ))}
              </Stack>
              {currentCheckA.status === "noScore" ? (
                <Alert severity="info" sx={{ mt: 1.5 }}>
                  {t("replay.form.difficultyNoScoreHint")}
                </Alert>
              ) : null}
            </AsciiPanel>

            <AsciiPanel sx={{ gridArea: "b" }}>
              <PlayerPicker
                heading={t("replay.form.playerBHeading")}
                placeholder={t("replay.form.playerBPlaceholder")}
                ariaLabel={t("replay.form.playerBLabel")}
                player={playerB}
                onSelect={selectPlayerBManually}
              />
              {restoreErrorB ? (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {t("replay.form.restoreFailedB")}
                </Alert>
              ) : null}
              {isSamePlayer ? (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {t("replay.form.samePlayer")}
                </Alert>
              ) : null}
              <Box data-testid="score-status-b" sx={{ mt: 0.75, mb: 2 }}>
                {scoreStatusText(currentCheckB, retryScoreB)}
              </Box>
              {hash && mode && difficulty !== null ? (
                <LeaderboardCandidates
                  entries={leaderboardEntries}
                  isLoading={leaderboardStatus === "loading"}
                  hasError={leaderboardStatus === "failed"}
                  countries={countries}
                  scope={scope}
                  onScopeChange={changeScope}
                  selectedPlayerId={playerB?.id ?? null}
                  onSelect={(entry) =>
                    selectPlayerBManually(entry.player)
                  }
                  playerAId={playerA?.id ?? null}
                  onRetry={retryLeaderboard}
                />
              ) : null}
            </AsciiPanel>

            <AsciiPanel
              sx={{
              gridArea: "start",
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              }}
            >
              <Button
                variant="contained"
                size="large"
                fullWidth
                disabled={!canStart}
                onClick={() => void runAnalysis()}
              >
                {analyzing
                  ? t("replay.form.analyzing")
                  : t("replay.form.start")}
              </Button>
              {startHint && !analyzing ? (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 1 }}
                >
                  {startHint}
                </Typography>
              ) : null}
              {analyzing ? (
                <Box sx={{ mt: 2 }}>
                  <LinearProgress />
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 1 }}
                  >
                    {analysisProgress}
                  </Typography>
                </Box>
              ) : null}
              {analysisError ? (
                <Alert severity="error" sx={{ mt: 2 }}>
                  {analysisError}
                </Alert>
              ) : null}
            </AsciiPanel>
          </Box>

          {visibleResult ? (
            <Box ref={resultRef}>
              <AsciiPanel sx={{ mb: 3 }}>
                <ComparisonView
                  key={visibleResult.key}
                  replayA={visibleResult.replayA}
                  replayB={visibleResult.replayB}
                  playerA={visibleResult.playerA}
                  playerB={visibleResult.playerB}
                  scoreA={visibleResult.scoreA}
                  scoreB={visibleResult.scoreB}
                />
              </AsciiPanel>
            </Box>
          ) : null}
        </Container>
      </Box>
    </ThemeProvider>
  );
};
