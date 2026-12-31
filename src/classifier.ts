import type { EventCategory, FeedSourceId } from "./types.ts";

/**
 * Classify an RSS item primarily by its title (and feed source),
 * avoiding false positives from passing references in the body text
 * (e.g. a starter guide article mentioning an upcoming campaign).
 */
export function classifyItem(
  source: FeedSourceId,
  title: string,
  plainText: string,
): EventCategory {
  if (/メンテナンス|月次処理|障害|不具合.*修正作業|サーバー作業/.test(title)) {
    return "maintenance";
  }

  if (/バージョンアップ|更新のお知らせ/.test(title)) {
    return "update";
  }

  if (/キャンペーン|割引|ディスカウント|ウェルカムバック/.test(title)) {
    return "campaign";
  }

  if (
    /ボナンザ|イベント|ヴァナ・バウト|再調査せよ|ジュノ大公|アニバーサリー|謹賀新年|星芒祭|ヴァレンティオン|ひなまつり|エッグハント|練武祭|あますず祭り|ハロウィン/.test(
      title,
    )
  ) {
    return "event";
  }

  if (/結果報告|スターターガイド|特設サイト更新|動画シリーズ|サポート対応|リニューアル|迎えました/.test(title)) {
    return "notice";
  }

  if (source === "polnews") {
    if (/メンテナンス|月次処理/.test(plainText)) {
      return "maintenance";
    }
    if (/バージョンアップ/.test(plainText)) {
      return "update";
    }
    return "notice";
  }

  if (/キャンペーン/.test(plainText) && /(開催期間|実施期間)/.test(plainText)) {
    return "campaign";
  }
  if (/(開催期間|実施期間)/.test(plainText)) {
    return "event";
  }

  return "notice";
}
