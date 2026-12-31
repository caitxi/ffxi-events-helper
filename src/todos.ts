import type {
  AmbuscadeInfo,
  FlatScheduleEvent,
  ScheduleOutput,
  TodoItem,
  TodoLink,
} from "./types.ts";

const GENERIC_LABELS = new Set([
  "開催期間",
  "実施期間",
  "日時",
  "予定時期",
]);

function copyScheduleFields(
  target: TodoItem,
  ev: FlatScheduleEvent,
): void {
  target.precision = ev.precision;
  target.start = ev.start;
  target.end = ev.end;
  target.approximate = ev.approximate;
  target.raw = ev.raw;
  if (ev.approxYear !== undefined) target.approxYear = ev.approxYear;
  if (ev.approxMonth !== undefined) target.approxMonth = ev.approxMonth;
  if (ev.approxPart !== undefined) target.approxPart = ev.approxPart;
}

function buildAmbuscadeTodos(
  amb: AmbuscadeInfo,
  nextMonthlyUpdate: FlatScheduleEvent | undefined,
): TodoItem[] {
  const todos: TodoItem[] = [];
  const parentId = `ambuscade:${amb.cycle}`;
  const parentTitle = `アンバスケード（${amb.cycle}）`;
  const group = "月次コンテンツ（アンバスケード）";

  const nmParts: string[] = [];
  if (amb.chapter1) nmParts.push(`一章: ${amb.chapter1}`);
  if (amb.chapter2) nmParts.push(`二章: ${amb.chapter2}`);
  const nmNote = nmParts.length > 0 ? nmParts.join(" ／ ") : undefined;

  const baseLinks: TodoLink[] = [
    { label: "ホールマーク", url: amb.hallmarkUrl },
    { label: "ガラントリー", url: amb.gallantryUrl },
  ];
  if (amb.versionUpdateUrl) {
    baseLinks.push({ label: "前回更新", url: amb.versionUpdateUrl });
  }

  const playEnd = nextMonthlyUpdate?.end ?? nextMonthlyUpdate?.start ?? null;
  const playTodo: TodoItem = {
    id: `todo:ambuscade:${amb.cycle}:play`,
    parentId,
    parentTitle,
    sourceEventId: nextMonthlyUpdate?.itemId ?? null,
    kind: "monthly",
    title: `アンバスケード消化（${amb.cycle}分）`,
    group,
    precision: "date",
    start: amb.updatedDate,
    end: playEnd,
    approximate: true,
    raw: nextMonthlyUpdate ? `${amb.updatedDate ?? ""} 〜 ${nextMonthlyUpdate.raw}` : `${amb.updatedDate ?? ""}〜`,
    wikiUrl: amb.wikiUrl,
    links: baseLinks,
  };
  if (nmNote) playTodo.note = nmNote;
  if (nextMonthlyUpdate) {
    playTodo.officialUrl = nextMonthlyUpdate.url;
    if (nextMonthlyUpdate.approxYear !== undefined) playTodo.approxYear = nextMonthlyUpdate.approxYear;
    if (nextMonthlyUpdate.approxMonth !== undefined) playTodo.approxMonth = nextMonthlyUpdate.approxMonth;
    if (nextMonthlyUpdate.approxPart !== undefined) playTodo.approxPart = nextMonthlyUpdate.approxPart;
  }
  todos.push(playTodo);

  const exchangeTodo: TodoItem = {
    id: `todo:ambuscade:${amb.cycle}:exchange`,
    parentId,
    parentTitle,
    sourceEventId: nextMonthlyUpdate?.itemId ?? null,
    kind: "deadline",
    title: `アンバスケード報酬の交換（${amb.cycle}分）`,
    group,
    note: "次回バージョンアップ前までにホールマーク・ガラントリーを交換",
    precision: nextMonthlyUpdate?.precision ?? "month_part",
    start: nextMonthlyUpdate?.start ?? null,
    end: nextMonthlyUpdate?.end ?? null,
    approximate: true,
    raw: nextMonthlyUpdate?.raw ?? "次回バージョンアップ前まで",
    wikiUrl: amb.hallmarkUrl,
    links: [
      { label: "アンバスケード", url: amb.wikiUrl },
      { label: "ガラントリー", url: amb.gallantryUrl },
    ],
  };
  if (nextMonthlyUpdate) {
    exchangeTodo.officialUrl = nextMonthlyUpdate.url;
    if (nextMonthlyUpdate.approxYear !== undefined) exchangeTodo.approxYear = nextMonthlyUpdate.approxYear;
    if (nextMonthlyUpdate.approxMonth !== undefined) exchangeTodo.approxMonth = nextMonthlyUpdate.approxMonth;
    if (nextMonthlyUpdate.approxPart !== undefined) exchangeTodo.approxPart = nextMonthlyUpdate.approxPart;
  }
  todos.push(exchangeTodo);

  return todos;
}

/**
 * Derive player-oriented ToDos from official events and monthly cycle metadata (e.g. Ambuscade).
 * Every TodoItem has a deterministic `id` suitable for localStorage completion tracking.
 */
export function deriveTodos(output: ScheduleOutput): TodoItem[] {
  const todos: TodoItem[] = [];

  // Locate the latest upcoming monthly version update notice (used to anchor Ambuscade deadlines)
  const monthlyUpdates = output.events
    .filter((ev) => ev.category === "update" && /次回バージョンアップ/.test(ev.itemTitle))
    .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  const nextMonthlyUpdate = monthlyUpdates[0];

  if (output.ambuscade) {
    todos.push(...buildAmbuscadeTodos(output.ambuscade, nextMonthlyUpdate));
  }

  for (const ev of output.events) {
    const title = ev.itemTitle;
    const label = ev.label ?? "";
    const combined = `${title} ${label}`;

    // 1. Campaigns with extracted sub-campaigns -> 1 ToDo per sub-campaign
    if (ev.category === "campaign" && ev.subCampaigns && ev.subCampaigns.length > 0) {
      for (const sub of ev.subCampaigns) {
        const todo: TodoItem = {
          id: `todo:${ev.itemId}:sub:${sub.name}`,
          parentId: ev.itemId,
          parentTitle: title,
          sourceEventId: ev.itemId,
          kind: "campaign",
          title: sub.name,
          precision: ev.precision,
          start: ev.start,
          end: ev.end,
          approximate: ev.approximate,
          raw: ev.raw,
          officialUrl: ev.url,
        };
        if (sub.section) todo.group = sub.section;
        if (sub.wikiUrl) todo.wikiUrl = sub.wikiUrl;
        copyScheduleFields(todo, ev);
        todos.push(todo);
      }
      continue;
    }

    // 2. Maintenance / monthly processing
    if (ev.category === "maintenance") {
      const todo: TodoItem = {
        id: `todo:${ev.itemId}:maint:${ev.start ?? ""}`,
        parentId: ev.itemId,
        parentTitle: title,
        sourceEventId: ev.itemId,
        kind: "ops",
        title,
        note: "開始前のログアウト・手続き確認",
        precision: ev.precision,
        start: ev.start,
        end: ev.end,
        approximate: ev.approximate,
        raw: ev.raw,
        officialUrl: ev.url,
      };
      if (ev.wikiUrl) todo.wikiUrl = ev.wikiUrl;
      copyScheduleFields(todo, ev);
      todos.push(todo);
      continue;
    }

    // 3. Version updates
    if (ev.category === "update") {
      const isMonthly = /次回バージョンアップ/.test(title);
      const todo: TodoItem = {
        id: `todo:${ev.itemId}:update:${ev.start ?? ev.approxMonth ?? ""}`,
        parentId: ev.itemId,
        parentTitle: title,
        sourceEventId: ev.itemId,
        kind: "ops",
        title,
        precision: ev.precision,
        start: ev.start,
        end: ev.end,
        approximate: ev.approximate,
        raw: ev.raw,
        officialUrl: ev.url,
      };
      if (isMonthly) {
        todo.note = "月次リセットあり（アンバスケード報酬・ポイント等に注意）";
      }
      if (ev.wikiUrl) todo.wikiUrl = ev.wikiUrl;
      copyScheduleFields(todo, ev);
      todos.push(todo);
      continue;
    }

    // 4. Deadlines / reward reception / login campaigns
    if (/受け渡し|ポイント付与|ポイント交換|ログイン|ずっとずっとありがとう/.test(combined)) {
      const displayTitle =
        label && !GENERIC_LABELS.has(label) ? `${title}（${label}）` : title;
      let note: string | undefined;
      if (/ポイント付与/.test(label)) {
        note = "期間中の毎日のログインでポイント獲得";
      } else if (/ポイント交換/.test(label)) {
        note = "期限までにポイントをアイテムと交換";
      } else if (/受け渡し/.test(label)) {
        note = "期限までに Bonanza Moogle から賞品・賞金を受取";
      } else if (/ずっとずっとありがとう/.test(title)) {
        note = "週ごとの初回ログインでアイテム受取";
      }

      const todo: TodoItem = {
        id: `todo:${ev.itemId}:deadline:${label || "main"}`,
        parentId: ev.itemId,
        parentTitle: title,
        sourceEventId: ev.itemId,
        kind: "deadline",
        title: displayTitle,
        precision: ev.precision,
        start: ev.start,
        end: ev.end,
        approximate: ev.approximate,
        raw: ev.raw,
        officialUrl: ev.url,
      };
      if (note) todo.note = note;
      if (ev.wikiUrl) todo.wikiUrl = ev.wikiUrl;
      copyScheduleFields(todo, ev);
      todos.push(todo);
      continue;
    }

    // 5. Welcome back / discount services
    if (/ウェルカムバック|ディスカウント|割引/.test(combined)) {
      const displayTitle = label && !GENERIC_LABELS.has(label) ? label : title;
      const todo: TodoItem = {
        id: `todo:${ev.itemId}:service:${label || "main"}`,
        parentId: ev.itemId,
        parentTitle: title,
        sourceEventId: ev.itemId,
        kind: "service",
        title: displayTitle,
        precision: ev.precision,
        start: ev.start,
        end: ev.end,
        approximate: ev.approximate,
        raw: ev.raw,
        officialUrl: ev.url,
      };
      if (ev.wikiUrl) todo.wikiUrl = ev.wikiUrl;
      copyScheduleFields(todo, ev);
      todos.push(todo);
      continue;
    }

    // 6. Limited-time / seasonal events
    if (ev.category === "event") {
      const displayTitle =
        label && !GENERIC_LABELS.has(label) ? `${title}（${label}）` : title;
      const todo: TodoItem = {
        id: `todo:${ev.itemId}:event:${label || "main"}`,
        parentId: ev.itemId,
        parentTitle: title,
        sourceEventId: ev.itemId,
        kind: "event",
        title: displayTitle,
        precision: ev.precision,
        start: ev.start,
        end: ev.end,
        approximate: ev.approximate,
        raw: ev.raw,
        officialUrl: ev.url,
      };
      if (ev.wikiUrl) todo.wikiUrl = ev.wikiUrl;
      copyScheduleFields(todo, ev);
      todos.push(todo);
      continue;
    }

    // 7. Standalone campaign without sub-campaigns
    if (ev.category === "campaign") {
      const displayTitle =
        label && !GENERIC_LABELS.has(label) ? `${title}（${label}）` : title;
      const todo: TodoItem = {
        id: `todo:${ev.itemId}:campaign:${label || "main"}`,
        parentId: ev.itemId,
        parentTitle: title,
        sourceEventId: ev.itemId,
        kind: "campaign",
        title: displayTitle,
        precision: ev.precision,
        start: ev.start,
        end: ev.end,
        approximate: ev.approximate,
        raw: ev.raw,
        officialUrl: ev.url,
      };
      if (ev.wikiUrl) todo.wikiUrl = ev.wikiUrl;
      copyScheduleFields(todo, ev);
      todos.push(todo);
    }
  }

  return todos;
}
