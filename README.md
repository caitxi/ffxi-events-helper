# FFXI Events Helper

**English** | [日本語](README.ja.md)

A lightweight viewer for **FINAL FANTASY XI** campaigns, events, deadlines, monthly content, maintenance, and updates, designed for phones, tablets, and desktops.

The viewer is a single dark-theme HTML file ([index.html](index.html)) with no external libraries required.

## Features

### Schedule Mode (Player ToDo View)
- **Check off what you need to do**: View sub-campaigns, reward/login deadlines, Ambuscade play & reward exchange, events, welcome-back/discounts, and maintenance as individual ToDos. Checkmarks are saved in your browser.
- **List & Timeline views**: Switch between a grouped ToDo list (with an **Ending Soon** alert section) and a horizontal **Gantt-style timeline** with a Today line, short-event milestones (`◆`), tentative update zones, and collapsible campaign groups (expanded by default).
- **Filter & search**: Filter by kind (`Deadlines & Rewards`, `Monthly`, `Campaign`, `Event`, `Welcome / Discount`, `Maint / Updates`), search by title or sub-campaign name, hide completed items, or show ended items.
- **Direct links**: Jump to official PlayOnline pages and, when available, exact **FF11 用語辞典** (`wiki.ffo.jp`) pages.

### Notices Mode (RSS View)
- **List & Month Calendar views**: Browse official PlayOnline announcements by status (`Active`, `Upcoming`, `All`, `Ended`), category, or monthly calendar grid.
- **Latest RSS panel**: Quickly check recent notices including non-scheduled posts.

### Settings & Language
- Switch between **日本語** and **English** (auto-detected on first load from your browser settings).
- Choose Sunday or Monday as the first day of the week in the calendar.
- Download the schedule as **iCal (`.ics`)** or load a local JSON file manually.

## Getting Started

1. Serve the repository directory over HTTP (or open it via GitHub Pages):

```bash
npx --yes serve .
```

2. Open [index.html](index.html) in your browser.

If you open `index.html` directly via `file://`, click **Load JSON file** and select `data/schedule.json`.

## Data Storage

Language, filter preferences, and ToDo checkmarks are saved automatically in your browser's `localStorage`. No user data is sent to any server.

## Notes

- All times are displayed in **JST (Asia/Tokyo)**.
- Data is generated from official PlayOnline RSS feeds, TOPICS detail pages, and FF11 用語辞典.
- For extractor CLI options, JSON/iCal schemas, and GitHub Actions setup, see [docs/architecture.md](docs/architecture.md).

## License

[MIT License](LICENSE)
