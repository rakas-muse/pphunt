import { expect, test, type Page } from "@playwright/test";

// /replay は SPA ルート（ルーター導入の第一ステップ）。
// 本番では public/_redirects がシェルを返し、dev サーバーでは SPA
// フォールバックで同じシェルが返るため、どちらでも直アクセスできる。
test.describe("PPHunt Replay Analysis ページ", () => {
  test("/replay 直アクセスでタイトルと見出しが表示される", async ({ page }) => {
    const response = await page.goto("/replay");
    expect(response?.ok()).toBeTruthy();

    await expect(page).toHaveTitle("PPHunt Replay Analysis");
    await expect(page.locator("h1")).toHaveText("PPHunt Replay Analysis");
  });

  test("トップのフッターリンクから遷移し、戻りリンクで / に戻る", async ({
    page,
  }) => {
    await page.goto("/");
    const replayLink = page.getByRole("link", {
      name: "PPHunt Replay Analysis",
    });
    await expect(replayLink).toBeVisible();
    await expect(replayLink).toHaveAttribute("href", "/replay");

    await replayLink.click();
    await expect(page).toHaveURL(/\/replay$/);
    await expect(page.locator("h1")).toHaveText("PPHunt Replay Analysis");

    await page.getByRole("link", { name: "トップページへ戻る" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByPlaceholder("検索するプレイヤー名を入力"),
    ).toBeVisible();
  });

  test("/ は従来どおりスコア解析ページを表示する", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByPlaceholder("検索するプレイヤー名を入力"),
    ).toBeVisible();
    await expect(page).toHaveTitle(/PPHunt/);
  });
});

// ---- 入力フロー〜解析表示（API モック＋合成 .dat） ----

const MAP_HASH = "0123456789ABCDEF0123456789ABCDEF01234567";

interface MockSearchPlayer {
  id: string;
  name: string;
  country: string;
  [key: string]: unknown;
}

const makeSearchPlayer = (
  id: string,
  name: string,
  country: string,
): MockSearchPlayer => ({
  id,
  name,
  playerNameInGame: name,
  country,
  role: null,
  avatar: "",
  avatarVersion: 1,
  permissions: 0,
  banned: false,
  silenced: false,
  inactive: false,
  stats: {
    realmId: 1,
    realmName: "Global",
    rank: 100,
    countryRank: 10,
    rankChange: null,
    totalPP: 1000,
    plusOnePP: 1,
    totalScore: "0",
    totalRankedScore: "0",
    totalPlayedLeaderboards: 1,
    totalPlayedRankedLeaderboards: 1,
    totalSubmittedPlays: 1,
    totalReplayViews: 0,
    averageAccuracy: 90,
    weightedAverageAccuracy: 90,
    completionAccuracy: 90,
    device: null,
  },
});

const playerA = makeSearchPlayer("player-a", "Aoi Player", "JP");
const playerB = makeSearchPlayer("player-b", "Mira Player", "JP");
const playerNoReplay = makeSearchPlayer("player-c", "Sora Player", "JP");
const playerGlobal = makeSearchPlayer("player-us", "Global Star", "US");
const playerNoCountry = makeSearchPlayer("player-d", "No Country", "");

interface MockScore {
  id: number;
  rank: number;
  accuracy: number;
  pp: number;
  mods: string[];
  hasReplay: boolean;
  player: { id: string; name: string; country: string; [key: string]: unknown };
}

const makeScore = (
  id: number,
  rank: number,
  accuracy: number,
  hasReplay: boolean,
  player: MockSearchPlayer,
): MockScore => ({
  id,
  rank,
  accuracy,
  pp: 300,
  mods: [] as string[],
  hasReplay,
  player: {
    id: player.id,
    name: player.name,
    playerNameInGame: player.name,
    country: player.country,
    role: null,
    avatar: "",
    avatarVersion: 1,
    permissions: 0,
  },
});

/** テスト用の合成 .dat 組み立て（lib のテストと同じ考え方）。 */
class ByteWriter {
  private readonly bytes: number[] = [];
  int32(value: number): this {
    const buffer = new DataView(new ArrayBuffer(4));
    buffer.setInt32(0, value, true);
    this.bytes.push(...new Uint8Array(buffer.buffer));
    return this;
  }
  float32(value: number): this {
    const buffer = new DataView(new ArrayBuffer(4));
    buffer.setFloat32(0, value, true);
    this.bytes.push(...new Uint8Array(buffer.buffer));
    return this;
  }
  bool(value: boolean): this {
    this.bytes.push(value ? 1 : 0);
    return this;
  }
  string(value: string): this {
    const encoded = new TextEncoder().encode(value);
    this.int32(encoded.length);
    this.bytes.push(...encoded);
    return this;
  }
  vector3(x: number, y: number, z: number): this {
    return this.float32(x).float32(y).float32(z);
  }
  quaternion(x: number, y: number, z: number, w: number): this {
    return this.float32(x).float32(y).float32(z).float32(w);
  }
  zeros(count: number): this {
    for (let i = 0; i < count; i += 1) this.bytes.push(0);
    return this;
  }
  get length(): number {
    return this.bytes.length;
  }
  toUint8Array(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

interface SyntheticReplayOptions {
  modifiers: string[];
  beforeRating: number;
  swingAmplitude: number;
  missAtIndex: number | null;
}

const buildSyntheticDat = async (
  options: SyntheticReplayOptions,
): Promise<Buffer> => {
  const metadata = new ByteWriter();
  metadata
    .string("3.1.0")
    .string(`custom_level_${MAP_HASH}`)
    .int32(9)
    .string("Standard")
    .string("DefaultEnvironment")
    .int32(options.modifiers.length);
  for (const modifier of options.modifiers) metadata.string(modifier);
  metadata
    .float32(0.4)
    .bool(false)
    .float32(1.69)
    .float32(0)
    .vector3(0, 0, 0)
    .float32(0)
    .string("1.29.1")
    .string("3.4.1.0")
    .string("PC");

  // 12 秒分、10Hz のフレーム。手は正弦波で振る
  const frames = new ByteWriter();
  const frameCount = 120;
  frames.int32(frameCount);
  for (let i = 0; i < frameCount; i += 1) {
    const time = 0.1 + i * 0.1;
    const swing = Math.sin(time * Math.PI * 2) * options.swingAmplitude;
    // 刃方向も上下に振る（x軸まわり回転）。振幅は時間とともに大きくなるため、
    // 再生が進むほど振り角度の範囲が広がる
    const bladeSwing =
      Math.sin(time * Math.PI * 2) *
      options.swingAmplitude *
      2 *
      (time / 12);
    const leftHalf = bladeSwing / 2;
    const rightHalf = -bladeSwing / 2;
    frames
      .vector3(0, 1.6, 0)
      .quaternion(0, 0, 0, 1)
      .vector3(-0.3, 1.2 + swing, 0.2)
      .quaternion(Math.sin(leftHalf), 0, 0, Math.cos(leftHalf))
      .vector3(0.3, 1.2 - swing, 0.2)
      .quaternion(Math.sin(rightHalf), 0, 0, Math.cos(rightHalf))
      .int32(90)
      .float32(time);
  }

  const notes = new ByteWriter();
  const noteCount = 21;
  notes.int32(noteCount);
  const cutDirections = [1, 0, 2, 3, 8];
  for (let i = 0; i < noteCount; i += 1) {
    const noteTime = 1 + i * 0.5;
    const colorType = i % 2;
    notes
      .float32(noteTime)
      .int32(i % 3) // lineLayer
      .int32(i % 4) // lineIndex
      .int32(colorType)
      .int32(cutDirections[i % cutDirections.length])
      .int32(0)
      .int32(1)
      .float32(0)
      .int32(i === options.missAtIndex ? 3 : 1) // eventType: miss / good
      .vector3(0, 1, 0.5)
      .vector3(0, 1, 0)
      .vector3(0, -1, 0)
      .int32(colorType) // saberType
      .bool(true)
      .float32(20)
      .float32(-90)
      .float32(0.05)
      .float32(2)
      .float32(options.beforeRating)
      .float32(1)
      .float32(noteTime + 0.01)
      .float32(1)
      .float32(1)
      .float32(0.01)
      .zeros(60);
  }

  const metadataBytes = metadata.toUint8Array();
  const frameBytes = frames.toUint8Array();
  const noteBytes = notes.toUint8Array();
  const metadataOffset = 40;
  const poseOffset = metadataOffset + metadataBytes.length;
  const heightOffset = poseOffset + frameBytes.length;
  const noteOffset = heightOffset + 4;
  const scoreOffset = noteOffset + noteBytes.length;
  const header = new ByteWriter();
  for (const pointer of [
    metadataOffset,
    poseOffset,
    heightOffset,
    noteOffset,
    scoreOffset,
    scoreOffset + 4,
    scoreOffset + 8,
    scoreOffset + 12,
    scoreOffset + 16,
  ]) {
    header.int32(pointer);
  }
  header.zeros(4);

  const decompressed = new Uint8Array(
    header.length + metadataBytes.length + frameBytes.length + 4 +
      noteBytes.length + 20,
  );
  let offset = 0;
  for (const part of [
    header.toUint8Array(),
    metadataBytes,
    frameBytes,
    new Uint8Array(4),
    noteBytes,
    new Uint8Array(20),
  ]) {
    decompressed.set(part, offset);
    offset += part.length;
  }

  const { default: lzmaWorker } = await import("lzma/src/lzma_worker.js");
  const payload = await new Promise<Uint8Array>((resolve, reject) => {
    lzmaWorker.LZMA.compress(
      Array.from(decompressed),
      1,
      (result: number[] | null, error?: unknown) => {
        if (error || result === null) {
          reject(error instanceof Error ? error : new Error("compress failed"));
          return;
        }
        resolve(Uint8Array.from(result));
      },
    );
  });
  const magic = new TextEncoder().encode("ScoreSaber Replay 👌🤠\r\n");
  const dat = new Uint8Array(magic.length + payload.length);
  dat.set(magic, 0);
  dat.set(payload, magic.length);
  return Buffer.from(dat);
};

interface MockReplayOptions {
  /** B のリプレイ取得に返す HTTP ステータス（429 等）。 */
  replayBStatus?: number;
  /** B のリプレイ本体の差し替え（legacy / 壊れた .dat）。 */
  replayBDat?: Buffer;
  /** 難易度取得に返す HTTP ステータス（404 = hash404）。 */
  difficultiesStatus?: number;
  /** 難易度取得の初回だけ 400 で失敗させ、再試行で成功させる。 */
  difficultiesFailFirst?: boolean;
  /** SoloStandard が無い譜面（SoloLawless のみ）にする。 */
  onlyLawless?: boolean;
  /** 難易度一覧を空配列で返す。 */
  emptyDifficulties?: boolean;
}

const mockReplayApis = async (page: Page, options: MockReplayOptions = {}) => {
  let difficultiesAttempts = 0;
  const datA = await buildSyntheticDat({
    modifiers: [],
    beforeRating: 0.8,
    swingAmplitude: 0.2,
    missAtIndex: 5,
  });
  const datB = await buildSyntheticDat({
    modifiers: ["FS"],
    beforeRating: 0.95,
    swingAmplitude: 0.35,
    missAtIndex: null,
  });

  await page.route("**/api/beatsaver/**", async (route) => {
    const url = new URL(route.request().url());
    // 譜面情報（hash 指定）と短縮キー解決（id 指定）だけに応答する
    const isHashLookup =
      url.pathname === `/api/beatsaver/maps/hash/${MAP_HASH}`;
    const isKeyLookup = /^\/api\/beatsaver\/maps\/id\/[0-9a-z]+$/i.test(
      url.pathname,
    );
    if (!isHashLookup && !isKeyLookup) {
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ error: "Not Found" }),
      });
      return;
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: "25f",
        name: "Test Song (Mapper)",
        metadata: {
          songName: "Test Song",
          songAuthorName: "Test Artist",
          levelAuthorName: "Test Mapper",
          bpm: 180,
        },
        versions: [{ hash: MAP_HASH, coverURL: "", diffs: [] }],
      }),
    });
  });

  await page.route("**/api/scoresaber/api/v2/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/api/scoresaber/api/v2", "");
    const fulfillJson = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    // プレイヤー検索
    if (path === "/players") {
      const search = url.searchParams.get("search") ?? "";
      const all: MockSearchPlayer[] = [
        playerA,
        playerB,
        playerNoReplay,
        playerGlobal,
        playerNoCountry,
      ];
      const matched = all.filter((player) =>
        player.name.toLowerCase().includes(search.toLowerCase()),
      );
      return fulfillJson({
        data: matched,
        metadata: { page: 1, itemsPerPage: 10, totalItems: matched.length, totalPages: 1 },
      });
    }
    // プレイヤー取得（URL復元）
    const playerMatch = path.match(/^\/players\/([^/]+)$/);
    if (playerMatch) {
      const player = [
        playerA,
        playerB,
        playerNoReplay,
        playerGlobal,
        playerNoCountry,
      ].find(
        (candidate) => candidate.id === playerMatch[1],
      );
      return player
        ? fulfillJson(player)
        : fulfillJson({ statusCode: 404, error: "Not Found" }, 404);
    }
    // スコア特定・リプレイ有無
    const scoreMatch = path.match(
      /^\/players\/([^/]+)\/scores\/hash\/([^/]+)\/([^/]+)\/(\d+)$/,
    );
    if (scoreMatch) {
      // hash / mode / difficulty のパスパラメータを厳密に照合する
      const [, playerId, hash, mode, difficulty] = scoreMatch;
      if (
        hash !== MAP_HASH ||
        mode !== "SoloStandard" ||
        !["7", "9"].includes(difficulty)
      ) {
        return fulfillJson({ statusCode: 404, error: "Not Found" }, 404);
      }
      switch (playerId) {
        case playerA.id:
          return fulfillJson(makeScore(1001, 50, 0.925, true, playerA));
        case playerB.id:
          return fulfillJson(makeScore(1002, 3, 0.9725, true, playerB));
        case playerNoReplay.id:
          return fulfillJson(makeScore(1003, 80, 0.901, false, playerNoReplay));
        case playerNoCountry.id:
          return fulfillJson(makeScore(1005, 60, 0.91, true, playerNoCountry));
        default:
          return fulfillJson({ statusCode: 404, error: "Not Found" }, 404);
      }
    }
    // 難易度列挙
    if (path === `/leaderboards/hash/${MAP_HASH}`) {
      difficultiesAttempts += 1;
      if (options.difficultiesStatus) {
        return fulfillJson(
          { statusCode: options.difficultiesStatus, error: "Error" },
          options.difficultiesStatus,
        );
      }
      if (options.difficultiesFailFirst && difficultiesAttempts === 1) {
        return fulfillJson({ statusCode: 400, error: "Bad Request" }, 400);
      }
      interface MockDifficulty {
        id: number;
        difficulty: number;
        gameMode: string;
        rawDifficulty: string;
      }
      const difficulties: MockDifficulty[] = [
        { id: 11, difficulty: 7, gameMode: "SoloStandard", rawDifficulty: "_Expert_SoloStandard" },
        { id: 12, difficulty: 9, gameMode: "SoloStandard", rawDifficulty: "_ExpertPlus_SoloStandard" },
        { id: 13, difficulty: 9, gameMode: "SoloLawless", rawDifficulty: "_ExpertPlus_SoloLawless" },
      ];
      return fulfillJson(
        options.emptyDifficulties
          ? []
          : options.onlyLawless
            ? difficulties.filter((d) => d.gameMode !== "SoloStandard")
            : difficulties,
      );
    }
    // リーダーボード上位者
    const leaderboardMatch = path.match(
      /^\/leaderboards\/hash\/([^/]+)\/([^/]+)\/(\d+)\/scores$/,
    );
    if (leaderboardMatch) {
      const [, hash, mode, difficulty] = leaderboardMatch;
      const scope = url.searchParams.get("scope");
      if (
        hash !== MAP_HASH ||
        !["SoloStandard", "SoloLawless"].includes(mode) ||
        !["7", "9"].includes(difficulty) ||
        (scope !== null && scope !== "JP")
      ) {
        return fulfillJson({ statusCode: 404, error: "Not Found" }, 404);
      }
      const jpEntries: MockScore[] = [
        makeScore(1002, 1, 0.9725, true, playerB),
        makeScore(1003, 2, 0.901, false, playerNoReplay),
      ];
      const globalEntries: MockScore[] = [
        makeScore(1004, 1, 0.985, true, playerGlobal),
        makeScore(1002, 2, 0.9725, true, playerB),
        makeScore(1003, 3, 0.901, false, playerNoReplay),
      ];
      const data = scope === "JP" ? jpEntries : globalEntries;
      return fulfillJson({
        data,
        metadata: { page: 1, itemsPerPage: 100, totalItems: data.length, totalPages: 1 },
      });
    }
    // リプレイ本体
    const replayMatch = path.match(/^\/scores\/(\d+)\/replay$/);
    if (replayMatch) {
      if (replayMatch[1] === "1001") {
        return route.fulfill({
          contentType: "application/octet-stream",
          body: datA,
        });
      }
      if (replayMatch[1] === "1002") {
        if (options.replayBStatus) {
          return fulfillJson(
            { statusCode: options.replayBStatus, error: "Error" },
            options.replayBStatus,
          );
        }
        return route.fulfill({
          contentType: "application/octet-stream",
          body: options.replayBDat ?? datB,
        });
      }
      return fulfillJson({ statusCode: 404, error: "Not Found" }, 404);
    }
    return fulfillJson({ statusCode: 404, error: "Not Found" }, 404);
  });
};

/**
 * Worker の生成と応答を数える。LZMA 展開がメインスレッド実行へ
 * フォールバックしても緑にならないよう、生成数だけでなく
 * Worker からの message 応答数も assert する。
 */
const installWorkerCounter = async (page: Page) => {
  await page.addInitScript(() => {
    interface WorkerStats {
      constructed: number;
      responses: number;
      urls: string[];
    }
    const stats: WorkerStats = { constructed: 0, responses: 0, urls: [] };
    (window as unknown as { __workerStats: WorkerStats }).__workerStats =
      stats;
    const OriginalWorker = window.Worker;
    class CountingWorker extends OriginalWorker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        stats.constructed += 1;
        stats.urls.push(String(args[0]));
        this.addEventListener("message", () => {
          stats.responses += 1;
        });
      }
    }
    window.Worker = CountingWorker;
  });
};

const readWorkerStats = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __workerStats: {
            constructed: number;
            responses: number;
            urls: string[];
          };
        }
      ).__workerStats,
  );

test.describe("PPHunt Replay Analysis 入力フローと解析表示", () => {
  test("A検索→hash→難易度→B候補（国別）→解析開始で比較ビューが表示される", async ({
    page,
  }) => {
    await mockReplayApis(page);
    await installWorkerCounter(page);
    await page.goto("/replay");

    // ① プレイヤーA検索
    await page.getByPlaceholder("自分のプレイヤー名を検索").fill("Aoi");
    await page.getByRole("option", { name: /Aoi Player/ }).click();
    await expect(page.getByText("Aoi Player")).toBeVisible();

    // ② hash（URL貼り付けでも抽出）→ 譜面情報と難易度候補
    await page
      .getByLabel("譜面ハッシュ")
      .fill(`https://beatsaver.com/maps/${MAP_HASH.toLowerCase()}`);
    await expect(page.getByText("Test Song")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Expert+", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    // 特性切替UIは廃止し SoloStandard 前提（仕様変更）。
    // SoloLawless の難易度があっても切替ボタンは出ない
    await expect(
      page.getByRole("button", { name: "SoloStandard" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "SoloLawless" }),
    ).toHaveCount(0);

    // A のリプレイ有無が開始前に分かる
    await expect(page.getByTestId("score-status-a")).toContainText(
      "リプレイあり（92.50% / #50）",
    );

    // ④ B候補: 既定はAと同じ国（JP）フィルタで、全体の1位は出ない
    await expect(
      page.getByRole("button", { name: "Mira Player をプレイヤーBに選ぶ" }),
    ).toBeVisible();
    await expect(page.getByText("Global Star")).toHaveCount(0);
    // リプレイなしの候補は選択不可
    await expect(
      page.getByRole("button", { name: "Sora Player をプレイヤーBに選ぶ" }),
    ).toBeDisabled();

    // 全体に切り替えると US のプレイヤーが出る。JP に戻す
    await page.getByRole("button", { name: "全体" }).click();
    await expect(page.getByText("Global Star")).toBeVisible();
    await page.getByLabel("JP のみ表示").click();
    await expect(page.getByText("Global Star")).toHaveCount(0);

    await page
      .getByRole("button", { name: "Mira Player をプレイヤーBに選ぶ" })
      .click();
    await expect(
      page.getByRole("button", { name: "Mira Player をプレイヤーBに選ぶ" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("score-status-b")).toContainText(
      "リプレイあり（97.25% / #3）",
    );

    // 入力状態が URL クエリに反映される
    await expect(page).toHaveURL(/a=player-a/);
    await expect(page).toHaveURL(/b=player-b/);
    await expect(page).toHaveURL(new RegExp(`hash=${MAP_HASH}`));
    await expect(page).toHaveURL(/diff=9/);
    await expect(page).toHaveURL(/mode=SoloStandard/);

    // ⑤ 解析開始 → 比較ビュー
    const startButton = page.getByRole("button", { name: "解析開始" });
    await expect(startButton).toBeEnabled();
    await startButton.click();

    const comparison = page.getByTestId("comparison-view");
    await expect(comparison).toBeVisible();
    // LZMA 展開は A/B とも Worker で行われ、応答が返っている
    // （フォールバックのメインスレッド実行では緑にならない）
    await expect
      .poll(async () => (await readWorkerStats(page)).constructed)
      .toBeGreaterThanOrEqual(2);
    await expect
      .poll(async () => (await readWorkerStats(page)).responses)
      .toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId("saber-canvas")).toBeVisible();
    await expect(page.getByTestId("timeline-seekbar")).toBeVisible();
    // 視点切替: 既定は正面、横に切り替えると見出し・注記・描画が変わる
    const canvas = page.getByTestId("saber-canvas");
    await expect(canvas).toHaveAttribute("data-view", "front");
    await expect(comparison).toContainText("正面図（左右はプレイヤー視点）");
    const frontImage = await canvas.evaluate((element) =>
      (element as HTMLCanvasElement).toDataURL(),
    );
    await page.getByRole("button", { name: "横", exact: true }).click();
    await expect(canvas).toHaveAttribute("data-view", "side");
    await expect(comparison).toContainText("横から見た図（右が前方）");
    await expect(comparison).toContainText("画面右が前方");
    // 横視点のガイド線は区間内の1ノーツ目（合成リプレイでは1.01秒）を
    // 斬った後から表示される。再生位置0と、1ノーツ目より前（0.48秒）では
    // 表示されず、斬った後（2.4秒）で角度が出る
    await expect(canvas).toHaveAttribute("data-swing-angles", /AL:none/);
    // 回転支点も1ノーツ目を斬る前は表示せず、座標パネルは推定不可になる
    await expect(canvas).toHaveAttribute("data-pivots", /AL:none/);
    const pivotCoords = page.getByTestId("pivot-coords");
    await expect(pivotCoords).toContainText("回転支点（推定）");
    await expect(pivotCoords).toContainText("推定不可");
    await expect(comparison).toContainText("振り上げた最大角度");
    const seekbarEarly = page.getByTestId("timeline-seekbar");
    await seekbarEarly.scrollIntoViewIfNeeded();
    const earlyBox = await seekbarEarly.boundingBox();
    if (!earlyBox) throw new Error("seekbar has no bounding box");
    await seekbarEarly.click({
      position: { x: earlyBox.width * 0.04, y: earlyBox.height / 2 },
    });
    await expect(canvas).toHaveAttribute("data-swing-angles", /AL:none/);
    await seekbarEarly.click({
      position: { x: earlyBox.width * 0.2, y: earlyBox.height / 2 },
    });
    await expect(canvas).toHaveAttribute(
      "data-swing-angles",
      /AL:[+-]\d+°\/[+-]\d+°/,
    );
    await expect(
      page.getByRole("button", { name: "横", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(async () =>
        canvas.evaluate((element) =>
          (element as HTMLCanvasElement).toDataURL(),
        ),
      )
      .not.toBe(frontImage);
    await page.getByRole("button", { name: "正面", exact: true }).click();
    await expect(canvas).toHaveAttribute("data-view", "front");
    // 正面視点では振り角度ガイド線を表示しない
    await expect(canvas).toHaveAttribute("data-swing-angles", "");
    await expect(comparison).toContainText("正面図（左右はプレイヤー視点）");
    // モディファイア違いの警告（A: なし / B: FS）
    await expect(comparison).toContainText("モディファイアが異なります");
    // 数値パネルに A vs B と差分が出る
    const metrics = page.getByTestId("metrics-panel");
    await expect(metrics).toContainText("推定スコア（/115）");
    await expect(metrics).toContainText("差分 (B−A)");
    await expect(metrics).toContainText("腕振り比率");
    // 差分の色の注記は実装どおり（Bが良い=緑）、good のみ平均の注記もある
    await expect(comparison).toContainText("緑は「Bの方が良い」差分");
    await expect(comparison).toContainText("goodノートのみの平均");
    // 数値と差分符号: 推定スコア A=98.5 / B=109.0 / 差分 +10.5（n=20/21）
    const estimatedRow = metrics.getByRole("row", {
      name: /^推定スコア（\/115）/,
    });
    await expect(estimatedRow).toContainText("n=20/21");
    await expect(estimatedRow.locator("td")).toHaveText([
      "98.5",
      "109.0",
      "+10.5",
    ]);
    // ミス数 A=1 / B=0 / 差分 -1
    const missRow = metrics.getByRole("row", { name: /^ミス数/ });
    await expect(missRow.locator("td")).toHaveText(["1", "0", "-1"]);

    // シークバークリックで再生位置が動く
    const seekbar = page.getByTestId("timeline-seekbar");
    await seekbar.scrollIntoViewIfNeeded();
    const box = await seekbar.boundingBox();
    if (!box) throw new Error("seekbar has no bounding box");
    await seekbar.click({
      position: { x: box.width * 0.52, y: box.height / 2 },
    });
    await expect(page.getByTestId("playback-time")).not.toContainText(
      "0:00.0 /",
    );

    // 区間開始を現在位置に設定すると選択区間表示が変わる
    await page
      .getByRole("button", { name: "現在位置を区間開始に" })
      .click();
    await expect(page.getByTestId("selected-range")).not.toContainText(
      "0:00.0 –",
    );
    // 区間変更で指標が再計算される（ミス位置 3.5 秒が区間外になり A のミス数 0）
    await expect(missRow.locator("td").first()).toHaveText("0");

    // 横視点の振り角度ガイド線は再生位置で変わる
    // （区間開始直後はサンプルが少なく、区間後半まで進むと角度範囲が広がる）
    await page.getByRole("button", { name: "横", exact: true }).click();
    await expect(canvas).toHaveAttribute("data-view", "side");
    // 区間選択後も、区間内の最初のノート（6.51秒）を斬るまでは
    // ガイド線を表示しない（区間開始位置6.24秒では表示なし）
    await seekbar.click({
      position: { x: box.width * 0.52, y: box.height / 2 },
    });
    await expect(canvas).toHaveAttribute("data-swing-angles", /AL:none/);
    // 区間内の最初のノートを過ぎるとガイド線が出る
    await seekbar.click({
      position: { x: box.width * 0.7, y: box.height / 2 },
    });
    await expect(canvas).toHaveAttribute(
      "data-swing-angles",
      /AL:[+-]\d+°\/[+-]\d+°/,
    );
    const anglesAtRangeStart =
      await canvas.getAttribute("data-swing-angles");
    expect(anglesAtRangeStart).toMatch(/AL:[+-]\d+°\/[+-]\d+°/);
    await seekbar.click({
      position: { x: box.width * 0.9, y: box.height / 2 },
    });
    await expect
      .poll(async () => canvas.getAttribute("data-swing-angles"))
      .not.toBe(anglesAtRangeStart);
    await expect(canvas).toHaveAttribute(
      "data-swing-angles",
      /BR:[+-]\d+°\/[+-]\d+°/,
    );
    // 回転が十分大きい時刻では支点が推定され、頭基準相対座標が表示される
    await expect(canvas).toHaveAttribute(
      "data-pivots",
      /AL:-?\d+\.\d+,-?\d+\.\d+,-?\d+\.\d+/,
    );
    await expect(pivotCoords).toContainText("(x ");
    await expect(pivotCoords).toContainText("支点");
    await expect(canvas).toHaveAttribute("data-guide-mode", "range");
    // ガイド線を上下中央値モードに切り替えると、振り上げ中央値/
    // 振り下げ中央値の表示になり、最大・最小とは値が変わる
    const rangeAngles = await canvas.getAttribute("data-swing-angles");
    await page.getByRole("button", { name: "上下中央値", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "上下中央値", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(canvas).toHaveAttribute("data-guide-mode", "median");
    await expect(canvas).toHaveAttribute(
      "data-swing-angles",
      /AL:[+-]\d+°\/[+-]\d+°/,
    );
    await expect
      .poll(async () => canvas.getAttribute("data-swing-angles"))
      .not.toBe(rangeAngles);
    await expect(comparison).toContainText("振り上げ角度の中央値");
    await page
      .getByRole("button", { name: "最大・最小", exact: true })
      .click();
    await expect(canvas).toHaveAttribute("data-guide-mode", "range");
    await expect(canvas).toHaveAttribute(
      "data-swing-angles",
      /AL:[+-]\d+°\/[+-]\d+°/,
    );
    await page.getByRole("button", { name: "正面", exact: true }).click();
    await expect(canvas).toHaveAttribute("data-swing-angles", "");

    // 再生 / 一時停止（再生で時刻が進むことも確認）
    const timeBeforePlay = await page
      .getByTestId("playback-time")
      .textContent();
    await page.getByRole("button", { name: "再生", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "一時停止" }),
    ).toBeVisible();
    await expect
      .poll(async () => page.getByTestId("playback-time").textContent())
      .not.toBe(timeBeforePlay);
    await page.getByRole("button", { name: "一時停止" }).click();
    await expect(
      page.getByRole("button", { name: "再生", exact: true }),
    ).toBeVisible();
  });

  test("クエリ付きURLで入力状態が復元される", async ({ page }) => {
    await mockReplayApis(page);
    await page.goto(
      `/replay?a=player-a&b=player-b&hash=${MAP_HASH}&diff=7&mode=SoloStandard`,
    );

    await expect(page.getByText("Aoi Player").first()).toBeVisible();
    await expect(page.getByText("Mira Player").first()).toBeVisible();
    await expect(page.getByText("Test Song")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Expert", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("score-status-a")).toContainText(
      "リプレイあり",
    );
    await expect(page.getByTestId("score-status-b")).toContainText(
      "リプレイあり",
    );
    await expect(page.getByRole("button", { name: "解析開始" })).toBeEnabled();
  });

  test("リプレイが無い側があると解析開始できない", async ({ page }) => {
    await mockReplayApis(page);
    await page.goto("/replay");

    await page.getByPlaceholder("自分のプレイヤー名を検索").fill("Aoi");
    await page.getByRole("option", { name: /Aoi Player/ }).click();
    await page.getByLabel("譜面ハッシュ").fill(MAP_HASH);
    await expect(page.getByText("Test Song")).toBeVisible();

    // B を自由検索で、リプレイの無いプレイヤーにする
    await page.getByPlaceholder("比較相手のプレイヤー名を検索").fill("Sora");
    await page.getByRole("option", { name: /Sora Player/ }).click();

    await expect(page.getByTestId("score-status-b")).toContainText(
      "リプレイがありません",
    );
    await expect(page.getByRole("button", { name: "解析開始" })).toBeDisabled();
  });

  // ---- エラー系（D5） ----

  const gotoReadyToStart = async (page: Page) => {
    await page.goto(
      `/replay?a=player-a&b=player-b&hash=${MAP_HASH}&diff=9&mode=SoloStandard`,
    );
    const startButton = page.getByRole("button", { name: "解析開始" });
    // 並列実行時は共有クライアントのペーシングで確認が遅れることがある
    await expect(startButton).toBeEnabled({ timeout: 15_000 });
    return startButton;
  };

  test("リプレイ取得が429だとレート制限のエラーが出る", async ({ page }) => {
    await mockReplayApis(page, { replayBStatus: 429 });
    const startButton = await gotoReadyToStart(page);
    await startButton.click();
    await expect(
      page.getByText("ScoreSaberのレート制限に達しました"),
    ).toBeVisible();
    await expect(page.getByTestId("comparison-view")).toHaveCount(0);
  });

  test("legacy形式の .dat は旧形式エラーになる", async ({ page }) => {
    await mockReplayApis(page, {
      replayBDat: Buffer.from("ScoreSaber Replay legacy-format-data"),
    });
    const startButton = await gotoReadyToStart(page);
    await startButton.click();
    await expect(page.getByText(/旧形式のため解析できません/)).toBeVisible();
    await expect(page.getByTestId("comparison-view")).toHaveCount(0);
  });

  test("壊れた .dat は読み取りエラーになる", async ({ page }) => {
    await mockReplayApis(page, {
      replayBDat: Buffer.from("this is not a replay file at all......"),
    });
    const startButton = await gotoReadyToStart(page);
    await startButton.click();
    await expect(page.getByText(/リプレイを読み取れませんでした/)).toBeVisible();
    await expect(page.getByTestId("comparison-view")).toHaveCount(0);
  });

  test("難易度取得が404（hash404）だと譜面が見つからない表示になる", async ({
    page,
  }) => {
    await mockReplayApis(page, { difficultiesStatus: 404 });
    await page.goto(`/replay?hash=${MAP_HASH}`);
    await expect(
      page.getByText(/この譜面がScoreSaberに見つかりません/),
    ).toBeVisible();
  });

  test("難易度取得の失敗は再試行で回復できる", async ({ page }) => {
    await mockReplayApis(page, { difficultiesFailFirst: true });
    await page.goto(`/replay?hash=${MAP_HASH}`);
    await expect(page.getByText("難易度の取得に失敗しました")).toBeVisible();
    await page.getByRole("button", { name: "再試行" }).click();
    await expect(page.getByText("Test Song")).toBeVisible();
  });

  // ---- 共有URLと localStorage（C1/C5） ----

  const seedStoredPlayerA = async (page: Page) => {
    await page.addInitScript(() => {
      const key = "pphunt-replay-player-a";
      if (!window.localStorage.getItem(key)) {
        window.localStorage.setItem(
          key,
          JSON.stringify({ id: "player-a", name: "Aoi Player", country: "JP" }),
        );
      }
    });
  };

  test("共有URLの他人のAでlocalStorageが上書きされず、保存済みAはURLに混入しない", async ({
    page,
  }) => {
    await mockReplayApis(page);
    await seedStoredPlayerA(page);
    await page.goto("/replay?a=player-b&foo=bar");
    await expect(page.getByText("Mira Player").first()).toBeVisible();
    // 未知パラメータは保持される
    await expect(page).toHaveURL(/foo=bar/);
    const stored = await page.evaluate(() =>
      window.localStorage.getItem("pphunt-replay-player-a"),
    );
    expect(stored).toContain("player-a");
    expect(stored).not.toContain("player-b");

    // クエリ無しで開くと保存済みAが復元され、?a= には自動混入しない
    await page.goto("/replay");
    await expect(page.getByText("Aoi Player").first()).toBeVisible();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("a"))
      .toBeNull();
  });

  test("無効なAのIDは表示され、保存済みAへフォールバックする", async ({
    page,
  }) => {
    await mockReplayApis(page);
    await seedStoredPlayerA(page);
    await page.goto("/replay?a=unknown-id");
    await expect(
      page.getByText(/プレイヤーAのIDが見つからなかったため/),
    ).toBeVisible();
    await expect(page.getByText("Aoi Player").first()).toBeVisible();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("a"))
      .toBeNull();
  });

  test("BeatSaver短縮キーURLから譜面を特定できる", async ({ page }) => {
    await mockReplayApis(page);
    await page.goto("/replay");
    await page
      .getByLabel("譜面ハッシュ")
      .fill("https://beatsaver.com/maps/25f");
    await expect(page.getByText("Test Song")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`hash=${MAP_HASH}`));
  });

  test("Aに国が無い場合はリーダーボード既定が全体になる", async ({ page }) => {
    await mockReplayApis(page);
    await page.goto("/replay");
    await page.getByPlaceholder("自分のプレイヤー名を検索").fill("No Country");
    await page.getByRole("option", { name: /No Country/ }).click();
    await page.getByLabel("譜面ハッシュ").fill(MAP_HASH);
    await expect(page.getByText("Test Song")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "全体" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Global Star")).toBeVisible();
  });

  test("SoloStandardが無い譜面は選択不可と表示され難易度を選べない", async ({
    page,
  }) => {
    await mockReplayApis(page, { onlyLawless: true });
    await page.goto("/replay");
    await page.getByLabel("譜面ハッシュ").fill(MAP_HASH);
    await expect(page.getByText("Test Song")).toBeVisible();
    await expect(
      page.getByText(/SoloStandard が無いため/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Expert+", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "解析開始" }),
    ).toBeDisabled();
  });

  test("警告が4件重なっても1280x800で比較ビューがパネル外へ溢れない", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockReplayApis(page);
    await page.goto(
      `/replay?a=player-a&b=player-b&hash=${MAP_HASH}&diff=9&mode=SoloStandard`,
    );
    const startButton = page.getByRole("button", { name: "解析開始" });
    await expect(startButton).toBeEnabled();
    await startButton.click();
    const comparison = page.getByTestId("comparison-view");
    await expect(comparison).toBeVisible();
    // 実データでは最大4件の警告が重なり得る。既存の警告（モディファイア
    // 相違）を複製して4件状態を再現し、溢れを検証する
    const result = await comparison.evaluate((el) => {
      const alerts = el.querySelectorAll(".MuiAlert-root");
      const first = alerts[0];
      for (let i = alerts.length; i < 4 && first; i += 1) {
        first.parentElement?.insertBefore(
          first.cloneNode(true),
          first.nextSibling,
        );
      }
      const rect = el.getBoundingClientRect();
      const canvas = el.querySelector('[data-testid="saber-canvas"]');
      const reset = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("区間を全体に戻す"),
      );
      return {
        alertCount: el.querySelectorAll(".MuiAlert-root").length,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        viewBottom: rect.bottom,
        canvasBottom: canvas?.getBoundingClientRect().bottom ?? Infinity,
        resetBottom: reset?.getBoundingClientRect().bottom ?? Infinity,
      };
    });
    expect(result.alertCount).toBe(4);
    expect(result.scrollHeight).toBeLessThanOrEqual(result.clientHeight + 1);
    expect(result.canvasBottom).toBeLessThanOrEqual(result.viewBottom + 1);
    expect(result.resetBottom).toBeLessThanOrEqual(result.viewBottom + 1);
  });

  test("難易度一覧が空配列でも選択不可と表示され難易度を選べない", async ({
    page,
  }) => {
    await mockReplayApis(page, { emptyDifficulties: true });
    await page.goto("/replay");
    await page.getByLabel("譜面ハッシュ").fill(MAP_HASH);
    await expect(page.getByText("Test Song")).toBeVisible();
    await expect(page.getByText(/SoloStandard が無いため/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Expert+", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "解析開始" }),
    ).toBeDisabled();
  });
});
