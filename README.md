# Ledgerly — Personal Finance Tracker

A responsive personal finance tracker built with clean, modern **HTML, CSS, and vanilla JavaScript** — zero frameworks, zero external image dependencies, and full offline persistence in `localStorage`.

## Features

- **Overview Dashboard**: Net balance, monthly income, monthly expenses, savings rate with month-over-month comparison badges, interactive 6-month Cash Flow bar chart, Spending by Category donut chart, recent transactions, and budget progress.
- **Transactions Ledger**: Add, edit, delete (with undo toast), bulk select & delete, search, filter by period/type/category, sort by date or amount, recurring entry tags, and mobile card layout.
- **Monthly Budgets**: Overall budget summary with safe daily spend calculation, per-category progress bars, and warning/over-budget status indicators.
- **Savings Goals**: Track target amounts, deadlines, required monthly pace, and log contributions directly as savings transactions.
- **Analytics**: 6-month cumulative net balance trend chart, ranked category spending breakdown, and calculated financial insights.
- **Multi-Currency**: Clean switching between **INR (₹)**, **USD ($)**, **EUR (€)**, and **GBP (£)** using built-in reference rates and tabular numeral alignment.
- **Light & Dark Mode**: Neutral slate and emerald palette with automatic system preference detection and manual toggle.
- **Import / Export / Backup**: Import and export CSV files, print clean PDF statements (`@media print`), and download/restore full JSON backups.
- **Zero-Friction Workspace**: Opens directly into your expense tracker with no login wall; all entries persist automatically in `localStorage`.
- **Support Page**: Matching `support.html` page with collapsible FAQ accordion and local support ticket form.

## Files

- `index.html` — Main responsive finance tracker dashboard, quick expense bar, and modals
- `style.css` — Unified design system, light/dark themes, responsive breakpoints, and print stylesheet
- `app.js` — Application state, `localStorage` persistence, interactive SVG charts, filtering, CSV/JSON I/O
- `support.html` — FAQ accordion and local support ticket form

## Getting Started

Open `index.html` directly in any modern browser. It starts clean with zero dummy entries, and you can optionally load sample data from the welcome banner or **Settings → Data & Backup**.

## Live Site

- [Finance Tracker](https://financetracker-lovat-seven.vercel.app/)
