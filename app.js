/* ==========================================================================
   Ledgerly — Personal Finance Tracker Application Logic
   Pure vanilla JavaScript. All data persisted locally in localStorage.
   ========================================================================== */

(function () {
  "use strict";

  const STORAGE_KEYS = {
    data: "ledgerly_data_v3",
    theme: "ledgerly_theme"
  };

  // Base storage currency is INR. Display converts using reference FX rates.
  const CURRENCIES = {
    INR: { symbol: "₹", locale: "en-IN", rate: 1, label: "INR ₹" },
    USD: { symbol: "$", locale: "en-US", rate: 1 / 84, label: "USD $" },
    EUR: { symbol: "€", locale: "de-DE", rate: 0.92 / 84, label: "EUR €" },
    GBP: { symbol: "£", locale: "en-GB", rate: 0.79 / 84, label: "GBP £" }
  };

  // Calm, grounded category palette (zero purple/violet/neon)
  const EXPENSE_CATEGORIES = {
    Housing: { color: "#0f766e", code: "HO" },
    Groceries: { color: "#15803d", code: "GR" },
    "Food & Dining": { color: "#c2410c", code: "FD" },
    Transport: { color: "#0369a1", code: "TR" },
    Utilities: { color: "#475569", code: "UT" },
    Healthcare: { color: "#be123c", code: "HC" },
    Entertainment: { color: "#b45309", code: "EN" },
    Shopping: { color: "#9a3412", code: "SH" },
    Education: { color: "#0e7490", code: "ED" },
    Savings: { color: "#166534", code: "SV" },
    Other: { color: "#64748b", code: "OT" }
  };

  const INCOME_CATEGORIES = {
    Salary: { color: "#15803d", code: "SA" },
    Freelance: { color: "#0f766e", code: "FR" },
    Investments: { color: "#0369a1", code: "IN" },
    Bonus: { color: "#b45309", code: "BN" },
    Refund: { color: "#475569", code: "RF" },
    Other: { color: "#64748b", code: "OT" }
  };

  const VIEW_META = {
    overview: { title: "Overview", subtitle: "Your financial summary for the selected month" },
    transactions: { title: "Transactions", subtitle: "Search, filter, import, and manage every entry" },
    budgets: { title: "Budgets", subtitle: "Keep monthly spending aligned with your targets" },
    goals: { title: "Savings Goals", subtitle: "Track long-term milestones and contributions" },
    analytics: { title: "Analytics", subtitle: "Six-month trends and spending insights" },
    settings: { title: "Settings", subtitle: "Preferences, profile, and local backups" }
  };

  // Runtime state
  let state = loadState();
  let currentView = "overview";
  let selectedDate = new Date();
  selectedDate = new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
  let selectedTxIds = new Set();
  let editingTxId = null;
  let editingGoalId = null;
  let contributingGoalId = null;
  let pendingConfirmFn = null;
  let welcomeDismissed = false;

  // Helpers
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function uid() {
    return "id_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function toISODate(year, monthIndex, day) {
    const lastDay = new Date(year, monthIndex + 1, 0).getDate();
    const safeDay = Math.min(day, lastDay);
    return `${year}-${pad2(monthIndex + 1)}-${pad2(safeDay)}`;
  }

  function getMonthKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
  }

  function shiftMonth(date, delta) {
    return new Date(date.getFullYear(), date.getMonth() + delta, 1);
  }

  function formatMonthLabel(date, long = false) {
    return date.toLocaleDateString("en-US", {
      month: long ? "long" : "short",
      year: "numeric"
    });
  }

  function formatShortDate(iso) {
    if (!iso) return "";
    const parts = iso.split("-").map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function getCurrency() {
    return CURRENCIES[state.currency] || CURRENCIES.INR;
  }

  function fromBase(inrAmount) {
    return Number(inrAmount) * getCurrency().rate;
  }

  function toBase(displayAmount) {
    return Number(displayAmount) / getCurrency().rate;
  }

  function formatMoney(inrAmount, { signed = false, compact = false } = {}) {
    const cur = getCurrency();
    const val = fromBase(inrAmount);
    const absVal = Math.abs(val);
    let formatted;
    if (compact && absVal >= 1000) {
      if (absVal >= 1000000) {
        formatted = cur.symbol + (absVal / 1000000).toFixed(1) + "M";
      } else if (cur.symbol === "₹" && absVal >= 100000) {
        formatted = cur.symbol + (absVal / 100000).toFixed(1) + "L";
      } else {
        formatted = cur.symbol + (absVal / 1000).toFixed(absVal >= 10000 ? 0 : 1) + "k";
      }
    } else {
      formatted = new Intl.NumberFormat(cur.locale, {
        style: "currency",
        currency: state.currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(absVal);
    }
    if (val < 0) return "-" + formatted;
    if (signed && val > 0) return "+" + formatted;
    return formatted;
  }

  function getCatMeta(category, type) {
    const map = type === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    if (map[category]) return map[category];
    return { color: "#64748b", code: (category || "OT").slice(0, 2).toUpperCase() };
  }

  function getMonthTransactions(monthKey) {
    return state.transactions.filter((t) => (t.date || "").startsWith(monthKey));
  }

  // Generate realistic demo data anchored relative to today
  function createSampleData() {
    const now = new Date();
    const tx = [];
    const add = (monthOffset, day, type, category, description, amount, method, note, recurring = false) => {
      const d = shiftMonth(new Date(now.getFullYear(), now.getMonth(), 1), monthOffset);
      tx.push({
        id: uid(),
        date: toISODate(d.getFullYear(), d.getMonth(), day),
        type,
        category,
        description,
        amount,
        method,
        note: note || "",
        recurring
      });
    };

    // 6 months of realistic cash flow
    const months = [-5, -4, -3, -2, -1, 0];
    months.forEach((m, i) => {
      add(m, 1, "income", "Salary", "Monthly Salary", 85000, "Bank Transfer", "Primary employer payroll", true);
      if (i % 2 === 1) {
        add(m, 14, "income", "Freelance", "Web Redesign Milestone", 18000 + i * 1500, "Bank Transfer", "Client invoice #" + (410 + i));
      }
      if (i === 2 || i === 5) {
        add(m, 11, "income", "Investments", "Quarterly Dividend", 4600 + i * 350, "Bank Transfer", "Index fund payout");
      }

      add(m, 2, "expense", "Housing", "Apartment Rent", 22000, "Bank Transfer", "Monthly lease", true);
      add(m, 4, "expense", "Utilities", "Electricity & Fiber Wi-Fi", 3200 + (i % 3) * 350, "UPI", "BESCOM & ACT Fibernet", true);
      add(m, 5, "expense", "Savings", "Index Fund SIP", 12000, "Bank Transfer", "Automated monthly investment", true);
      add(m, 6, "expense", "Groceries", "Fresh Market Groceries", 4800 + (i % 2) * 650, "UPI", "Weekly pantry restock");
      add(m, 9, "expense", "Transport", "Metro Pass & Fuel", 2600 + (i % 3) * 400, "Card", "Commute expenses");
      add(m, 12, "expense", "Food & Dining", "Weekend Dinner", 1850 + (i % 4) * 320, "Card", "Dinner with friends");
      add(m, 15, "expense", "Entertainment", "Streaming & Music", 1199, "Card", "Monthly digital subscriptions", true);
      if (i === 0 || i === 3 || i === 5) {
        add(m, 16, "expense", "Healthcare", "Pharmacy & Checkup", 1650 + (i === 5 ? 850 : 0), "UPI", "Routine medical care");
      }
      if (i === 1 || i === 4 || i === 5) {
        add(m, 10, "expense", "Shopping", i === 5 ? "Running Shoes" : "Work Accessories", 3900 + (i === 5 ? 1600 : 0), "Card", "Online order");
      }
      if (m < 0 || now.getDate() >= 18) {
        add(m, 18, "expense", "Groceries", "Supermarket Restock", 3750 + (i % 3) * 300, "UPI", "Produce and household items");
      }
      if (m < 0 || now.getDate() >= 14) {
        add(m, 13, "expense", "Food & Dining", "Coffee & Work Lunches", 1420 + (i % 2) * 280, "UPI", "Weekday lunches");
      }
    });

    // Budgets (in INR base)
    const budgets = {
      Housing: 22000,
      Groceries: 10000,
      "Food & Dining": 5000,
      Transport: 4000,
      Utilities: 4500,
      Shopping: 5000,
      Entertainment: 2500,
      Healthcare: 3000
    };

    const nextYear = now.getFullYear() + 1;
    const goals = [
      {
        id: uid(),
        name: "Emergency Fund",
        target: 300000,
        saved: 195000,
        deadline: `${nextYear}-06-30`
      },
      {
        id: uid(),
        name: "Laptop Upgrade",
        target: 110000,
        saved: 62000,
        deadline: `${nextYear}-03-15`
      },
      {
        id: uid(),
        name: "Annual Holiday Trip",
        target: 75000,
        saved: 28000,
        deadline: `${nextYear}-11-01`
      }
    ];

    return {
      currency: "INR",
      profile: { name: "Personal Ledger", email: "Saved locally in browser" },
      transactions: tx,
      budgets,
      goals
    };
  }

  function createEmptyData() {
    return {
      currency: "INR",
      profile: { name: "Personal Ledger", email: "Saved locally in browser" },
      transactions: [],
      budgets: {},
      goals: []
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.data);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.transactions)) {
          return {
            currency: parsed.currency && CURRENCIES[parsed.currency] ? parsed.currency : "INR",
            profile: parsed.profile || { name: "Personal Ledger", email: "Saved locally in browser" },
            transactions: parsed.transactions,
            budgets: parsed.budgets || {},
            goals: Array.isArray(parsed.goals) ? parsed.goals : []
          };
        }
      }
    } catch (e) {
      // Fallback to clean empty state
    }
    const empty = createEmptyData();
    try {
      localStorage.setItem(STORAGE_KEYS.data, JSON.stringify(empty));
    } catch (e) {}
    return empty;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEYS.data, JSON.stringify(state));
    } catch (e) {
      showToast("Storage limit reached. Export a backup.", "error");
    }
  }

  // Profile sync (local workspace, no login required)
  function syncProfileUI() {
    const displayName = state.profile?.name || "Personal Ledger";
    const displayEmail = state.profile?.email || "Saved locally in browser";

    $("#user-name").textContent = displayName;
    $("#user-email").textContent = displayEmail;

    const initials = displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0].toUpperCase())
      .join("") || "P";
    $("#user-avatar").textContent = initials;

    $("#profile-name").value = displayName === "Personal Ledger" ? "" : displayName;
    $("#profile-email").value = displayEmail === "Saved locally in browser" ? "" : displayEmail;
  }

  // Theme management
  function applyTheme(theme) {
    if (theme === "dark") {
      document.documentElement.setAttribute("data-theme", "dark");
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
    try {
      localStorage.setItem(STORAGE_KEYS.theme, theme);
    } catch (e) {}

    const isDark = theme === "dark";
    $("#theme-icon-moon").classList.toggle("hidden", isDark);
    $("#theme-icon-sun").classList.toggle("hidden", !isDark);
    $("#pref-theme-light").classList.toggle("active", !isDark);
    $("#pref-theme-dark").classList.toggle("active", isDark);
  }

  function currentTheme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  // Toast Notifications
  function showToast(message, type = "info", undoFn = null) {
    const container = $("#toast-container");
    const toast = document.createElement("div");
    toast.className = "toast" + (type === "error" ? " error" : type === "success" ? " success" : "");
    const textSpan = document.createElement("span");
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    if (typeof undoFn === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-undo";
      btn.textContent = "Undo";
      btn.addEventListener("click", () => {
        undoFn();
        toast.remove();
      });
      toast.appendChild(btn);
    }

    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transition = "opacity 180ms ease";
      setTimeout(() => toast.remove(), 200);
    }, undoFn ? 5000 : 3000);
  }

  // Modals
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add("open");
    const focusable = el.querySelector("input:not([type=hidden]), select, button");
    if (focusable) setTimeout(() => focusable.focus(), 60);
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove("open");
  }

  function openConfirm(title, message, okLabel, onConfirm) {
    $("#confirm-title").textContent = title;
    $("#confirm-message").textContent = message;
    $("#confirm-ok-btn").textContent = okLabel || "Confirm";
    pendingConfirmFn = onConfirm;
    openModal("confirm-modal");
  }

  // Tooltip for SVG charts
  const tooltipEl = $("#chart-tooltip");
  function showTooltip(event, html) {
    tooltipEl.innerHTML = html;
    tooltipEl.style.left = `${event.clientX}px`;
    tooltipEl.style.top = `${event.clientY - 12}px`;
    tooltipEl.classList.add("visible");
  }
  function hideTooltip() {
    tooltipEl.classList.remove("visible");
  }

  // ==========================================================================
  // View Switching
  // ==========================================================================

  function switchView(view) {
    if (!VIEW_META[view]) return;
    currentView = view;
    $$(".view-section").forEach((s) => s.classList.remove("active"));
    $(`#view-${view}`).classList.add("active");

    $$(".nav-item[data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });

    $("#page-title").textContent = VIEW_META[view].title;
    $("#page-subtitle").textContent = VIEW_META[view].subtitle;

    // Close mobile sidebar
    $("#sidebar").classList.remove("open");
    $("#sidebar-backdrop").classList.remove("open");

    renderCurrentView();
  }

  function renderAll() {
    $("#month-label").textContent = formatMonthLabel(selectedDate);
    $("#currency-select").value = state.currency;
    $("#pref-currency").value = state.currency;
    $("#nav-tx-count").textContent = state.transactions.length;

    const sym = getCurrency().symbol;
    ["#tx-currency-label", "#budget-currency-label", "#goal-currency-label", "#contrib-currency-label"].forEach((sel) => {
      const el = $(sel);
      if (el) el.textContent = sym;
    });

    populateFilterCategories();
    syncQuickForm();
    renderCurrentView();
  }

  function syncQuickForm() {
    const qType = $("#qtx-type").value || "expense";
    const map = qType === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    const catSel = $("#qtx-category");
    const prev = catSel.value;
    const keys = Object.keys(map);
    catSel.innerHTML = keys.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join("");
    if (keys.includes(prev)) catSel.value = prev;
    $("#qtx-amount").placeholder = `Amount (${getCurrency().symbol})`;

    const submitLabel = $("#qtx-submit-btn span");
    if (submitLabel) submitLabel.textContent = qType === "income" ? "Add Income" : "Add Expense";

    const qDate = $("#qtx-date");
    if (!qDate.value) {
      const today = new Date();
      qDate.value = toISODate(today.getFullYear(), today.getMonth(), today.getDate());
    }
  }

  function renderCurrentView() {
    if (currentView === "overview") renderOverview();
    else if (currentView === "transactions") renderTransactions();
    else if (currentView === "budgets") renderBudgets();
    else if (currentView === "goals") renderGoals();
    else if (currentView === "analytics") renderAnalytics();
  }

  // ==========================================================================
  // OVERVIEW RENDER
  // ==========================================================================

  function calcTotals(txList) {
    let income = 0;
    let expense = 0;
    for (const t of txList) {
      if (t.type === "income") income += Number(t.amount);
      else expense += Number(t.amount);
    }
    return { income, expense, net: income - expense };
  }

  function pctChangeBadge(curr, prev, invertColor = false) {
    if (prev <= 0 && curr <= 0) return `<span class="trend-pill flat">No change</span>`;
    if (prev <= 0) return `<span class="trend-pill ${invertColor ? "down" : "up"}">New this month</span>`;
    const pct = ((curr - prev) / prev) * 100;
    if (Math.abs(pct) < 0.5) return `<span class="trend-pill flat">0% vs last mo</span>`;
    const isUp = pct > 0;
    const good = invertColor ? !isUp : isUp;
    const sign = isUp ? "+" : "";
    return `<span class="trend-pill ${good ? "up" : "down"}">${sign}${pct.toFixed(1)}% vs last mo</span>`;
  }

  function renderOverview() {
    const banner = $("#welcome-banner");
    if (banner) {
      banner.classList.toggle("hidden", state.transactions.length > 0 || welcomeDismissed);
    }

    const key = getMonthKey(selectedDate);
    const prevKey = getMonthKey(shiftMonth(selectedDate, -1));
    const monthTx = getMonthTransactions(key);
    const prevTx = getMonthTransactions(prevKey);

    const allTotals = calcTotals(state.transactions);
    const curTotals = calcTotals(monthTx);
    const prevTotals = calcTotals(prevTx);

    const savingsRate = curTotals.income > 0 ? (curTotals.net / curTotals.income) * 100 : 0;

    $("#kpi-balance").textContent = formatMoney(allTotals.net);
    $("#kpi-balance-meta").textContent = `${state.transactions.length} total recorded transactions`;

    $("#kpi-income").textContent = formatMoney(curTotals.income);
    $("#kpi-income-meta").innerHTML = pctChangeBadge(curTotals.income, prevTotals.income, false);

    $("#kpi-expense").textContent = formatMoney(curTotals.expense);
    $("#kpi-expense-meta").innerHTML = pctChangeBadge(curTotals.expense, prevTotals.expense, true);

    $("#kpi-savings-rate").textContent = `${savingsRate.toFixed(1)}%`;
    const netLabel = curTotals.net >= 0 ? `Saved ${formatMoney(curTotals.net)}` : `Over by ${formatMoney(Math.abs(curTotals.net))}`;
    $("#kpi-savings-meta").innerHTML = `<span class="trend-pill ${curTotals.net >= 0 ? "up" : "down"}">${netLabel}</span>`;

    renderCashflowChart();
    renderDonutChart(monthTx);
    renderRecentTransactions(monthTx);
    renderOverviewBudgets(monthTx);
  }

  function renderCashflowChart() {
    const container = $("#cashflow-chart");
    const months = [];
    for (let i = -5; i <= 0; i++) {
      const d = shiftMonth(selectedDate, i);
      const t = calcTotals(getMonthTransactions(getMonthKey(d)));
      months.push({
        label: d.toLocaleDateString("en-US", { month: "short" }),
        fullLabel: formatMonthLabel(d, true),
        income: t.income,
        expense: t.expense
      });
    }

    const maxVal = Math.max(1000, ...months.map((m) => Math.max(m.income, m.expense)));
    const W = 620;
    const H = 250;
    const pad = { top: 18, right: 14, bottom: 30, left: 58 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const steps = 4;
    let grid = "";
    for (let i = 0; i <= steps; i++) {
      const val = (maxVal / steps) * i;
      const y = pad.top + plotH - (plotH * i) / steps;
      grid += `
        <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-width="1" stroke-dasharray="${i === 0 ? "0" : "3 3"}" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="var(--text-muted)" font-size="11" class="tabular">${escapeHtml(formatMoney(val, { compact: true }))}</text>
      `;
    }

    const groupW = plotW / months.length;
    const barW = Math.min(24, Math.max(10, groupW * 0.28));
    const gap = 5;

    let bars = "";
    months.forEach((m, idx) => {
      const cx = pad.left + groupW * idx + groupW / 2;
      const incH = Math.max(0, (m.income / maxVal) * plotH);
      const expH = Math.max(0, (m.expense / maxVal) * plotH);
      const incY = pad.top + plotH - incH;
      const expY = pad.top + plotH - expH;

      bars += `
        <g class="cf-group" data-idx="${idx}" style="cursor:pointer;">
          <rect x="${cx - groupW / 2}" y="${pad.top}" width="${groupW}" height="${plotH}" fill="transparent" />
          <rect x="${cx - barW - gap / 2}" y="${incY}" width="${barW}" height="${incH}" rx="4" fill="var(--income)" />
          <rect x="${cx + gap / 2}" y="${expY}" width="${barW}" height="${expH}" rx="4" fill="var(--expense)" />
          <text x="${cx}" y="${H - 8}" text-anchor="middle" fill="var(--text-muted)" font-size="11" font-weight="500">${m.label}</text>
        </g>
      `;
    });

    container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Cash flow bar chart">${grid}${bars}</svg>`;

    $$(".cf-group", container).forEach((g) => {
      const m = months[Number(g.dataset.idx)];
      g.addEventListener("mousemove", (e) => {
        const net = m.income - m.expense;
        showTooltip(
          e,
          `<strong>${escapeHtml(m.fullLabel)}</strong><br>
           Income: ${escapeHtml(formatMoney(m.income))}<br>
           Expenses: ${escapeHtml(formatMoney(m.expense))}<br>
           Net: ${escapeHtml(formatMoney(net, { signed: true }))}`
        );
      });
      g.addEventListener("mouseleave", hideTooltip);
    });
  }

  function renderDonutChart(monthTx) {
    const body = $("#donut-chart-body");
    $("#donut-subtitle").textContent = `${formatMonthLabel(selectedDate, true)} breakdown`;

    const expenses = monthTx.filter((t) => t.type === "expense");
    const byCat = {};
    let total = 0;
    for (const t of expenses) {
      byCat[t.category] = (byCat[t.category] || 0) + Number(t.amount);
      total += Number(t.amount);
    }

    const sorted = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
    if (!sorted.length) {
      body.innerHTML = `
        <div class="empty-state" style="padding:28px 12px;">
          <p>No expenses recorded for ${escapeHtml(formatMonthLabel(selectedDate))}.</p>
        </div>`;
      return;
    }

    // Group anything past top 5 into "Other"
    const top = sorted.slice(0, 5);
    const restSum = sorted.slice(5).reduce((acc, [, v]) => acc + v, 0);
    if (restSum > 0) top.push(["Other", restSum]);

    const r = 68;
    const strokeW = 22;
    const circ = 2 * Math.PI * r;
    let offset = 0;

    let arcs = "";
    top.forEach(([cat, amt]) => {
      const frac = amt / total;
      const dash = Math.max(0, frac * circ);
      const color = getCatMeta(cat, "expense").color;
      arcs += `<circle class="donut-arc" data-cat="${escapeHtml(cat)}" data-amt="${amt}" data-pct="${(frac * 100).toFixed(1)}"
        cx="88" cy="88" r="${r}" fill="none" stroke="${color}" stroke-width="${strokeW}"
        stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-offset}"
        transform="rotate(-90 88 88)" style="cursor:pointer; transition: opacity 120ms ease;" />`;
      offset += dash;
    });

    const legendHtml = top
      .map(([cat, amt]) => {
        const pct = ((amt / total) * 100).toFixed(0);
        const color = getCatMeta(cat, "expense").color;
        return `
          <div class="donut-legend-row">
            <span class="donut-swatch" style="background:${color};"></span>
            <span class="donut-name">${escapeHtml(cat)}</span>
            <span class="donut-pct tabular">${pct}%</span>
            <span class="donut-amt tabular">${escapeHtml(formatMoney(amt, { compact: true }))}</span>
          </div>`;
      })
      .join("");

    body.innerHTML = `
      <div class="donut-wrap">
        <div class="donut-svg-wrap">
          <svg viewBox="0 0 176 176" width="176" height="176" role="img" aria-label="Spending by category donut chart">
            <circle cx="88" cy="88" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="${strokeW}" />
            ${arcs}
          </svg>
          <div class="donut-center">
            <span class="donut-center-label">Total Spent</span>
            <span class="donut-center-val tabular">${escapeHtml(formatMoney(total, { compact: true }))}</span>
          </div>
        </div>
        <div class="donut-legend">${legendHtml}</div>
      </div>`;

    $$(".donut-arc", body).forEach((arc) => {
      arc.addEventListener("mousemove", (e) => {
        showTooltip(
          e,
          `<strong>${escapeHtml(arc.dataset.cat)}</strong><br>
           ${escapeHtml(formatMoney(Number(arc.dataset.amt)))} (${arc.dataset.pct}%)`
        );
      });
      arc.addEventListener("mouseleave", hideTooltip);
    });
  }

  function renderRecentTransactions(monthTx) {
    const container = $("#recent-tx-container");
    const list = [...monthTx]
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
      .slice(0, 6);

    if (!list.length) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">
            <svg class="icon" viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h10"></path></svg>
          </div>
          <h3>No entries yet</h3>
          <p>Add your first income or expense for ${escapeHtml(formatMonthLabel(selectedDate))}.</p>
          <button type="button" class="btn btn-primary btn-sm" id="empty-add-tx">Add Transaction</button>
        </div>`;
      const btn = $("#empty-add-tx", container);
      if (btn) btn.addEventListener("click", () => openTxModal());
      return;
    }

    const rows = list
      .map((t) => {
        const meta = getCatMeta(t.category, t.type);
        const signedAmt = t.type === "income" ? t.amount : -t.amount;
        return `
          <tr>
            <td>
              <div class="tx-desc-cell">
                <span class="tx-cat-icon" style="background:${meta.color};">${escapeHtml(meta.code)}</span>
                <div style="min-width:0;">
                  <div class="tx-title">${escapeHtml(t.description)}</div>
                  <div class="tx-note">${escapeHtml(formatShortDate(t.date))} &middot; ${escapeHtml(t.category)}</div>
                </div>
              </div>
            </td>
            <td class="align-right">
              <span class="tx-amount ${t.type} tabular">${escapeHtml(formatMoney(signedAmt, { signed: true }))}</span>
            </td>
            <td class="align-right no-print" style="width:76px;">
              <div class="row-actions">
                <button type="button" class="btn-icon-only" data-edit-tx="${escapeHtml(t.id)}" title="Edit" aria-label="Edit transaction">
                  <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>
                </button>
                <button type="button" class="btn-icon-only danger" data-del-tx="${escapeHtml(t.id)}" title="Delete" aria-label="Delete transaction">
                  <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"></path></svg>
                </button>
              </div>
            </td>
          </tr>`;
      })
      .join("");

    container.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Transaction</th>
            <th class="align-right">Amount</th>
            <th class="align-right no-print">Edit</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;

    bindTxRowButtons(container);
  }

  function renderOverviewBudgets(monthTx) {
    const body = $("#overview-budgets-body");
    const entries = Object.entries(state.budgets);
    if (!entries.length) {
      body.innerHTML = `<div class="empty-state" style="padding:24px 12px;"><p>No category budgets configured yet.</p></div>`;
      return;
    }

    const spentByCat = {};
    monthTx.filter((t) => t.type === "expense").forEach((t) => {
      spentByCat[t.category] = (spentByCat[t.category] || 0) + Number(t.amount);
    });

    // Show top 5 closest to/over limit
    const items = entries
      .map(([cat, limit]) => {
        const spent = spentByCat[cat] || 0;
        const pct = limit > 0 ? (spent / limit) * 100 : 0;
        return { cat, limit, spent, pct };
      })
      .sort((a, b) => b.pct - a.pct)
      .slice(0, 5);

    body.innerHTML = `<div class="budget-mini-list">${items
      .map((item) => {
        const barClass = item.pct >= 100 ? "over" : item.pct >= 75 ? "warning" : "";
        const color = getCatMeta(item.cat, "expense").color;
        return `
          <div class="budget-mini-item">
            <div class="budget-mini-head">
              <span class="budget-mini-name">
                <span class="cat-dot" style="background:${color};"></span>
                ${escapeHtml(item.cat)}
              </span>
              <span class="budget-mini-nums tabular">
                <strong>${escapeHtml(formatMoney(item.spent, { compact: true }))}</strong> / ${escapeHtml(formatMoney(item.limit, { compact: true }))}
              </span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${barClass}" style="width:${Math.min(100, item.pct).toFixed(1)}%;"></div>
            </div>
          </div>`;
      })
      .join("")}</div>`;
  }

  // ==========================================================================
  // TRANSACTIONS VIEW RENDER
  // ==========================================================================

  function populateFilterCategories() {
    const sel = $("#tx-filter-category");
    const prev = sel.value || "all";
    const cats = new Set([
      ...Object.keys(EXPENSE_CATEGORIES),
      ...Object.keys(INCOME_CATEGORIES),
      ...state.transactions.map((t) => t.category)
    ]);
    sel.innerHTML = `<option value="all">All Categories</option>` +
      Array.from(cats)
        .sort()
        .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
        .join("");
    if (Array.from(cats).includes(prev)) sel.value = prev;
  }

  function getFilteredTransactions() {
    const query = ($("#tx-search").value || "").trim().toLowerCase();
    const scope = $("#tx-filter-scope").value;
    const type = $("#tx-filter-type").value;
    const cat = $("#tx-filter-category").value;
    const sort = $("#tx-sort").value;
    const monthKey = getMonthKey(selectedDate);

    let list = state.transactions.filter((t) => {
      if (scope === "month" && !(t.date || "").startsWith(monthKey)) return false;
      if (type !== "all" && t.type !== type) return false;
      if (cat !== "all" && t.category !== cat) return false;
      if (query) {
        const hay = `${t.description} ${t.category} ${t.note || ""} ${t.method || ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sort === "date-desc") return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
      if (sort === "date-asc") return a.date > b.date ? 1 : a.date < b.date ? -1 : 0;
      if (sort === "amount-desc") return Number(b.amount) - Number(a.amount);
      if (sort === "amount-asc") return Number(a.amount) - Number(b.amount);
      return 0;
    });

    return list;
  }

  function renderTransactions() {
    const list = getFilteredTransactions();
    const totals = calcTotals(list);

    $("#tx-sum-income").textContent = formatMoney(totals.income);
    $("#tx-sum-expense").textContent = formatMoney(totals.expense);
    const netEl = $("#tx-sum-net");
    netEl.textContent = formatMoney(totals.net, { signed: true });
    netEl.style.color = totals.net > 0 ? "var(--income)" : totals.net < 0 ? "var(--expense)" : "var(--text)";

    const tbody = $("#transactions-tbody");
    const mobileList = $("#transactions-mobile-list");
    const emptyEl = $("#transactions-empty");

    // Purge stale selections
    const validIds = new Set(list.map((t) => t.id));
    for (const id of Array.from(selectedTxIds)) {
      if (!validIds.has(id)) selectedTxIds.delete(id);
    }

    if (!list.length) {
      tbody.innerHTML = "";
      mobileList.innerHTML = "";
      $("#tx-select-all").checked = false;
      $("#bulk-bar").classList.add("hidden");
      emptyEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">
            <svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>
          </div>
          <h3>No matching transactions</h3>
          <p>Try clearing your filters or add a new transaction.</p>
          <button type="button" class="btn btn-primary btn-sm" id="tx-empty-add">Add Transaction</button>
        </div>`;
      const btn = $("#tx-empty-add", emptyEl);
      if (btn) btn.addEventListener("click", () => openTxModal());
      return;
    }

    emptyEl.innerHTML = "";

    tbody.innerHTML = list
      .map((t) => {
        const meta = getCatMeta(t.category, t.type);
        const signedAmt = t.type === "income" ? t.amount : -t.amount;
        const checked = selectedTxIds.has(t.id) ? "checked" : "";
        return `
          <tr>
            <td class="align-center no-print">
              <input type="checkbox" class="checkbox tx-row-check" data-id="${escapeHtml(t.id)}" ${checked} aria-label="Select transaction">
            </td>
            <td>
              <div class="tx-desc-cell">
                <span class="tx-cat-icon" style="background:${meta.color};">${escapeHtml(meta.code)}</span>
                <div style="min-width:0;">
                  <div class="tx-title">${escapeHtml(t.description)}${t.recurring ? `<span class="recurring-tag">Monthly</span>` : ""}</div>
                  ${t.note ? `<div class="tx-note">${escapeHtml(t.note)}</div>` : ""}
                </div>
              </div>
            </td>
            <td>
              <span class="cat-pill"><span class="cat-dot" style="background:${meta.color};"></span>${escapeHtml(t.category)}</span>
            </td>
            <td class="tabular" style="white-space:nowrap; color:var(--text-secondary);">${escapeHtml(formatShortDate(t.date))}</td>
            <td><span class="method-text">${escapeHtml(t.method || "—")}</span></td>
            <td class="align-right">
              <span class="tx-amount ${t.type} tabular">${escapeHtml(formatMoney(signedAmt, { signed: true }))}</span>
            </td>
            <td class="align-right no-print">
              <div class="row-actions">
                <button type="button" class="btn-icon-only" data-edit-tx="${escapeHtml(t.id)}" title="Edit" aria-label="Edit transaction">
                  <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>
                </button>
                <button type="button" class="btn-icon-only danger" data-del-tx="${escapeHtml(t.id)}" title="Delete" aria-label="Delete transaction">
                  <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"></path></svg>
                </button>
              </div>
            </td>
          </tr>`;
      })
      .join("");

    mobileList.innerHTML = list
      .map((t) => {
        const meta = getCatMeta(t.category, t.type);
        const signedAmt = t.type === "income" ? t.amount : -t.amount;
        return `
          <div class="mobile-tx-item">
            <span class="tx-cat-icon" style="background:${meta.color};">${escapeHtml(meta.code)}</span>
            <div class="mobile-tx-main">
              <div class="tx-title">${escapeHtml(t.description)}</div>
              <div class="tx-note">${escapeHtml(t.category)} &middot; ${escapeHtml(formatShortDate(t.date))}</div>
            </div>
            <div class="mobile-tx-right">
              <div class="tx-amount ${t.type} tabular">${escapeHtml(formatMoney(signedAmt, { signed: true }))}</div>
              <div class="mobile-tx-actions">
                <button type="button" class="btn-icon-only" data-edit-tx="${escapeHtml(t.id)}" aria-label="Edit">
                  <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>
                </button>
                <button type="button" class="btn-icon-only danger" data-del-tx="${escapeHtml(t.id)}" aria-label="Delete">
                  <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"></path></svg>
                </button>
              </div>
            </div>
          </div>`;
      })
      .join("");

    bindTxRowButtons(tbody);
    bindTxRowButtons(mobileList);

    $$(".tx-row-check", tbody).forEach((cb) => {
      cb.addEventListener("change", () => {
        if (cb.checked) selectedTxIds.add(cb.dataset.id);
        else selectedTxIds.delete(cb.dataset.id);
        updateBulkBar(list.length);
      });
    });

    updateBulkBar(list.length);
  }

  function updateBulkBar(totalCount) {
    const count = selectedTxIds.size;
    $("#bulk-bar").classList.toggle("hidden", count === 0);
    $("#bulk-count").textContent = `${count} selected`;
    $("#tx-select-all").checked = count > 0 && count === totalCount;
  }

  function bindTxRowButtons(root) {
    $$("[data-edit-tx]", root).forEach((btn) => {
      btn.addEventListener("click", () => {
        const tx = state.transactions.find((t) => t.id === btn.dataset.editTx);
        if (tx) openTxModal(tx);
      });
    });
    $$("[data-del-tx]", root).forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.delTx;
        const idx = state.transactions.findIndex((t) => t.id === id);
        if (idx === -1) return;
        const [removed] = state.transactions.splice(idx, 1);
        selectedTxIds.delete(id);
        saveState();
        renderAll();
        showToast(`Deleted "${removed.description}"`, "info", () => {
          state.transactions.splice(idx, 0, removed);
          saveState();
          renderAll();
        });
      });
    });
  }

  // ==========================================================================
  // BUDGETS VIEW RENDER
  // ==========================================================================

  function renderBudgets() {
    const monthTx = getMonthTransactions(getMonthKey(selectedDate)).filter((t) => t.type === "expense");
    const spentByCat = {};
    monthTx.forEach((t) => {
      spentByCat[t.category] = (spentByCat[t.category] || 0) + Number(t.amount);
    });

    const entries = Object.entries(state.budgets);
    const totalLimit = entries.reduce((acc, [, lim]) => acc + Number(lim), 0);
    const totalSpent = entries.reduce((acc, [cat]) => acc + (spentByCat[cat] || 0), 0);
    const remaining = totalLimit - totalSpent;
    const pct = totalLimit > 0 ? (totalSpent / totalLimit) * 100 : 0;

    // Safe daily spend based on remaining days in selected month
    const now = new Date();
    const isCurrentMonth =
      selectedDate.getFullYear() === now.getFullYear() && selectedDate.getMonth() === now.getMonth();
    const daysInMonth = new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 0).getDate();
    const daysLeft = isCurrentMonth ? Math.max(1, daysInMonth - now.getDate() + 1) : daysInMonth;
    const safeDaily = remaining > 0 ? remaining / daysLeft : 0;

    $("#budget-summary-subtitle").textContent = `${formatMonthLabel(selectedDate, true)} spending limits`;
    $("#budget-total-limit").textContent = formatMoney(totalLimit);
    $("#budget-total-spent").textContent = formatMoney(totalSpent);

    const remEl = $("#budget-total-remaining");
    remEl.textContent = formatMoney(remaining);
    remEl.style.color = remaining < 0 ? "var(--expense)" : "var(--income)";

    $("#budget-safe-daily").textContent = formatMoney(safeDaily);

    const overallBar = $("#budget-overall-bar");
    overallBar.style.width = `${Math.min(100, pct).toFixed(1)}%`;
    overallBar.className = "progress-fill" + (pct >= 100 ? " over" : pct >= 75 ? " warning" : "");

    const grid = $("#budgets-grid");
    if (!entries.length) {
      grid.innerHTML = `
        <article class="card" style="grid-column:1 / -1;">
          <div class="empty-state">
            <div class="empty-state-icon">
              <svg class="icon" viewBox="0 0 24 24"><path d="M12 3v18"></path><path d="M17 7.5c0-1.9-2.2-3-5-3s-5 1.1-5 3 2.2 2.8 5 3.3 5 1.4 5 3.4-2.2 3.3-5 3.3-5-1.2-5-3.2"></path></svg>
            </div>
            <h3>No budgets set yet</h3>
            <p>Create category limits to monitor your monthly spending automatically.</p>
            <button type="button" class="btn btn-primary btn-sm" id="empty-add-budget">Set Your First Budget</button>
          </div>
        </article>`;
      const btn = $("#empty-add-budget", grid);
      if (btn) btn.addEventListener("click", () => openBudgetModal());
      return;
    }

    grid.innerHTML = entries
      .sort((a, b) => (spentByCat[b[0]] || 0) / b[1] - (spentByCat[a[0]] || 0) / a[1])
      .map(([cat, limit]) => {
        const spent = spentByCat[cat] || 0;
        const catPct = limit > 0 ? (spent / limit) * 100 : 0;
        const diff = limit - spent;
        const meta = getCatMeta(cat, "expense");
        const barClass = catPct >= 100 ? "over" : catPct >= 75 ? "warning" : "";
        const badgeClass = catPct >= 100 ? "over" : catPct >= 75 ? "warning" : "ok";
        const badgeText = catPct >= 100 ? "Over budget" : catPct >= 75 ? "Near limit" : "On track";

        return `
          <article class="budget-card">
            <div class="budget-card-head">
              <div class="budget-card-title">
                <span class="tx-cat-icon" style="background:${meta.color};">${escapeHtml(meta.code)}</span>
                <span>${escapeHtml(cat)}</span>
              </div>
              <div class="row-actions">
                <button type="button" class="btn-icon-only" data-edit-budget="${escapeHtml(cat)}" title="Edit limit" aria-label="Edit ${escapeHtml(cat)} budget">
                  <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>
                </button>
                <button type="button" class="btn-icon-only danger" data-del-budget="${escapeHtml(cat)}" title="Remove budget" aria-label="Remove ${escapeHtml(cat)} budget">
                  <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"></path></svg>
                </button>
              </div>
            </div>
            <div class="budget-amounts">
              <span class="budget-spent tabular">${escapeHtml(formatMoney(spent))}</span>
              <span class="budget-limit tabular">of ${escapeHtml(formatMoney(limit))}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${barClass}" style="width:${Math.min(100, catPct).toFixed(1)}%;"></div>
            </div>
            <div class="budget-status">
              <span class="status-badge ${badgeClass}">${badgeText} (${catPct.toFixed(0)}%)</span>
              <span class="tabular">${diff >= 0 ? escapeHtml(formatMoney(diff)) + " left" : escapeHtml(formatMoney(Math.abs(diff))) + " over"}</span>
            </div>
          </article>`;
      })
      .join("");

    $$("[data-edit-budget]", grid).forEach((btn) => {
      btn.addEventListener("click", () => openBudgetModal(btn.dataset.editBudget));
    });
    $$("[data-del-budget]", grid).forEach((btn) => {
      btn.addEventListener("click", () => {
        const cat = btn.dataset.delBudget;
        openConfirm("Remove Budget", `Remove the monthly budget limit for ${cat}?`, "Remove", () => {
          delete state.budgets[cat];
          saveState();
          renderBudgets();
          showToast(`Removed budget for ${cat}`);
        });
      });
    });
  }

  // ==========================================================================
  // GOALS VIEW RENDER
  // ==========================================================================

  function renderGoals() {
    const grid = $("#goals-grid");
    if (!state.goals.length) {
      grid.innerHTML = `
        <article class="card" style="grid-column:1 / -1;">
          <div class="empty-state">
            <div class="empty-state-icon">
              <svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"></circle><circle cx="12" cy="12" r="5"></circle><circle cx="12" cy="12" r="1.5"></circle></svg>
            </div>
            <h3>No savings goals yet</h3>
            <p>Add a target like an emergency fund, laptop, or trip to stay motivated.</p>
            <button type="button" class="btn btn-primary btn-sm" id="empty-add-goal">Create a Savings Goal</button>
          </div>
        </article>`;
      const btn = $("#empty-add-goal", grid);
      if (btn) btn.addEventListener("click", () => openGoalModal());
      return;
    }

    const now = new Date();
    grid.innerHTML = state.goals
      .map((g) => {
        const pct = g.target > 0 ? Math.min(100, (g.saved / g.target) * 100) : 0;
        const remaining = Math.max(0, g.target - g.saved);
        const done = g.saved >= g.target;
        const dParts = (g.deadline || "").split("-").map(Number);
        const targetDate = dParts.length === 3 ? new Date(dParts[0], dParts[1] - 1, dParts[2]) : null;
        const monthsLeft = targetDate
          ? Math.max(1, (targetDate.getFullYear() - now.getFullYear()) * 12 + (targetDate.getMonth() - now.getMonth()))
          : 1;
        const perMonth = remaining > 0 ? remaining / monthsLeft : 0;

        return `
          <article class="goal-card">
            <div class="goal-card-head">
              <div>
                <h3 class="card-title">${escapeHtml(g.name)}</h3>
                <p class="card-subtitle">Target: ${escapeHtml(formatShortDate(g.deadline))}</p>
              </div>
              <span class="status-badge ${done ? "done" : "ok"}">${done ? "Reached" : pct.toFixed(0) + "%"}</span>
            </div>
            <div class="budget-amounts">
              <span class="budget-spent tabular">${escapeHtml(formatMoney(g.saved))}</span>
              <span class="budget-limit tabular">of ${escapeHtml(formatMoney(g.target))}</span>
            </div>
            <div class="progress-track lg">
              <div class="progress-fill ${done ? "success" : ""}" style="width:${pct.toFixed(1)}%;"></div>
            </div>
            <div class="goal-meta-row">
              <span>${done ? "Goal completed" : `${escapeHtml(formatMoney(remaining))} to go`}</span>
              <span class="tabular">${done ? "—" : escapeHtml(formatMoney(perMonth, { compact: true })) + "/mo"}</span>
            </div>
            <div class="goal-actions">
              <button type="button" class="btn btn-primary btn-sm" data-contrib-goal="${escapeHtml(g.id)}">
                + Contribute
              </button>
              <button type="button" class="btn-icon-only" data-edit-goal="${escapeHtml(g.id)}" title="Edit goal" aria-label="Edit goal">
                <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>
              </button>
              <button type="button" class="btn-icon-only danger" data-del-goal="${escapeHtml(g.id)}" title="Delete goal" aria-label="Delete goal">
                <svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"></path></svg>
              </button>
            </div>
          </article>`;
      })
      .join("");

    $$("[data-contrib-goal]", grid).forEach((btn) => {
      btn.addEventListener("click", () => {
        const g = state.goals.find((x) => x.id === btn.dataset.contribGoal);
        if (!g) return;
        contributingGoalId = g.id;
        $("#contrib-goal-name").textContent = `Contributing toward "${g.name}" (${formatMoney(g.saved)} / ${formatMoney(g.target)})`;
        $("#contrib-amount").value = "";
        $("#contrib-form-error").textContent = "";
        openModal("contrib-modal");
      });
    });

    $$("[data-edit-goal]", grid).forEach((btn) => {
      btn.addEventListener("click", () => {
        const g = state.goals.find((x) => x.id === btn.dataset.editGoal);
        if (g) openGoalModal(g);
      });
    });

    $$("[data-del-goal]", grid).forEach((btn) => {
      btn.addEventListener("click", () => {
        const g = state.goals.find((x) => x.id === btn.dataset.delGoal);
        if (!g) return;
        openConfirm("Delete Goal", `Delete "${g.name}"? This will not delete past transactions.`, "Delete", () => {
          state.goals = state.goals.filter((x) => x.id !== g.id);
          saveState();
          renderGoals();
          showToast(`Deleted goal "${g.name}"`);
        });
      });
    });
  }

  // ==========================================================================
  // ANALYTICS VIEW RENDER
  // ==========================================================================

  function renderAnalytics() {
    renderNetWorthChart();
    renderInsights();
    renderRankedCategories();
  }

  function renderNetWorthChart() {
    const container = $("#networth-chart");
    const points = [];

    for (let i = -5; i <= 0; i++) {
      const d = shiftMonth(selectedDate, i);
      const endKey = getMonthKey(d);
      // Cumulative balance up to end of month d
      const cumTx = state.transactions.filter((t) => (t.date || "").slice(0, 7) <= endKey);
      const totals = calcTotals(cumTx);
      points.push({
        label: d.toLocaleDateString("en-US", { month: "short" }),
        fullLabel: formatMonthLabel(d, true),
        value: totals.net
      });
    }

    const vals = points.map((p) => p.value);
    const minV = Math.min(0, ...vals);
    const maxV = Math.max(1000, ...vals);
    const range = maxV - minV || 1;

    const W = 620;
    const H = 250;
    const pad = { top: 20, right: 18, bottom: 30, left: 62 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const xOf = (i) => pad.left + (plotW * i) / Math.max(1, points.length - 1);
    const yOf = (v) => pad.top + plotH - ((v - minV) / range) * plotH;

    let grid = "";
    for (let i = 0; i <= 4; i++) {
      const val = minV + (range * i) / 4;
      const y = yOf(val);
      grid += `
        <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-width="1" stroke-dasharray="${i === 0 ? "0" : "3 3"}" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="var(--text-muted)" font-size="11" class="tabular">${escapeHtml(formatMoney(val, { compact: true }))}</text>
      `;
    }

    const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(p.value).toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${xOf(points.length - 1).toFixed(1)},${(pad.top + plotH).toFixed(1)} L${xOf(0).toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`;

    const dots = points
      .map(
        (p, i) => `
        <g class="nw-pt" data-idx="${i}" style="cursor:pointer;">
          <circle cx="${xOf(i)}" cy="${yOf(p.value)}" r="12" fill="transparent" />
          <circle cx="${xOf(i)}" cy="${yOf(p.value)}" r="4.5" fill="var(--surface)" stroke="var(--accent)" stroke-width="2.5" />
          <text x="${xOf(i)}" y="${H - 8}" text-anchor="middle" fill="var(--text-muted)" font-size="11" font-weight="500">${p.label}</text>
        </g>`
      )
      .join("");

    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Net balance trend chart">
        ${grid}
        <path d="${areaPath}" fill="var(--accent-soft)" />
        <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
        ${dots}
      </svg>`;

    $$(".nw-pt", container).forEach((pt) => {
      const p = points[Number(pt.dataset.idx)];
      pt.addEventListener("mousemove", (e) => {
        showTooltip(e, `<strong>${escapeHtml(p.fullLabel)}</strong><br>Net Balance: ${escapeHtml(formatMoney(p.value))}`);
      });
      pt.addEventListener("mouseleave", hideTooltip);
    });
  }

  function renderInsights() {
    const grid = $("#insights-grid");
    const monthTx = getMonthTransactions(getMonthKey(selectedDate));
    const expenses = monthTx.filter((t) => t.type === "expense");
    const totals = calcTotals(monthTx);

    const byCat = {};
    expenses.forEach((t) => {
      byCat[t.category] = (byCat[t.category] || 0) + Number(t.amount);
    });
    const topCat = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];

    const daysInMonth = new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 1, 0).getDate();
    const now = new Date();
    const elapsedDays =
      selectedDate.getFullYear() === now.getFullYear() && selectedDate.getMonth() === now.getMonth()
        ? Math.max(1, now.getDate())
        : daysInMonth;
    const avgDaily = totals.expense / elapsedDays;

    const biggestTx = [...expenses].sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    const annualProjection = totals.net * 12;

    grid.innerHTML = `
      <div class="insight-tile">
        <span class="insight-label">Top Category</span>
        <span class="insight-value">${topCat ? escapeHtml(topCat[0]) : "—"}</span>
        <span class="insight-desc tabular">${topCat ? `${escapeHtml(formatMoney(topCat[1]))} (${totals.expense > 0 ? ((topCat[1] / totals.expense) * 100).toFixed(0) : 0}% of spend)` : "No expenses recorded"}</span>
      </div>
      <div class="insight-tile">
        <span class="insight-label">Avg Daily Spend</span>
        <span class="insight-value tabular">${escapeHtml(formatMoney(avgDaily))}</span>
        <span class="insight-desc">Across ${elapsedDays} day${elapsedDays === 1 ? "" : "s"} in ${escapeHtml(selectedDate.toLocaleDateString("en-US", { month: "short" }))}</span>
      </div>
      <div class="insight-tile">
        <span class="insight-label">Largest Expense</span>
        <span class="insight-value tabular">${biggestTx ? escapeHtml(formatMoney(biggestTx.amount)) : "—"}</span>
        <span class="insight-desc">${biggestTx ? escapeHtml(biggestTx.description) : "No expenses recorded"}</span>
      </div>
      <div class="insight-tile">
        <span class="insight-label">Annualized Net Pace</span>
        <span class="insight-value tabular" style="color:${annualProjection >= 0 ? "var(--income)" : "var(--expense)"};">${escapeHtml(formatMoney(annualProjection, { signed: true, compact: true }))}</span>
        <span class="insight-desc">At this month's net savings rate</span>
      </div>`;
  }

  function renderRankedCategories() {
    const container = $("#ranked-categories");
    const expenses = getMonthTransactions(getMonthKey(selectedDate)).filter((t) => t.type === "expense");
    const total = expenses.reduce((acc, t) => acc + Number(t.amount), 0);

    const groups = {};
    expenses.forEach((t) => {
      if (!groups[t.category]) groups[t.category] = { sum: 0, count: 0 };
      groups[t.category].sum += Number(t.amount);
      groups[t.category].count += 1;
    });

    const ranked = Object.entries(groups).sort((a, b) => b[1].sum - a[1].sum);
    if (!ranked.length) {
      container.innerHTML = `<div class="empty-state" style="padding:24px;"><p>No expense data for ${escapeHtml(formatMonthLabel(selectedDate))}.</p></div>`;
      return;
    }

    container.innerHTML = ranked
      .map(([cat, info]) => {
        const pct = total > 0 ? (info.sum / total) * 100 : 0;
        const avg = info.sum / info.count;
        const color = getCatMeta(cat, "expense").color;
        return `
          <div class="ranked-item">
            <div class="ranked-head">
              <span class="budget-mini-name">
                <span class="cat-dot" style="background:${color};"></span>
                ${escapeHtml(cat)}
              </span>
              <span class="tabular"><strong>${escapeHtml(formatMoney(info.sum))}</strong> <span style="color:var(--text-muted); font-size:0.78rem;">(${pct.toFixed(1)}%)</span></span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct.toFixed(1)}%; background:${color};"></div>
            </div>
            <div class="ranked-meta">
              <span>${info.count} transaction${info.count === 1 ? "" : "s"}</span>
              <span class="tabular">Avg ${escapeHtml(formatMoney(avg))} / entry</span>
            </div>
          </div>`;
      })
      .join("");
  }

  // ==========================================================================
  // MODAL FORMS (Transaction, Budget, Goal, Contribute)
  // ==========================================================================

  function populateTxCategories(type, selected = "") {
    const map = type === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    const sel = $("#tx-category");
    const keys = Object.keys(map);
    sel.innerHTML = keys.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join("");
    if (selected && keys.includes(selected)) sel.value = selected;
  }

  function setTxType(type, preferredCat = "") {
    $("#tx-type").value = type;
    $("#tx-type-expense").classList.toggle("active", type === "expense");
    $("#tx-type-income").classList.toggle("active", type === "income");
    populateTxCategories(type, preferredCat);
  }

  function openTxModal(tx = null) {
    editingTxId = tx ? tx.id : null;
    $("#tx-modal-title").textContent = tx ? "Edit Transaction" : "Add Transaction";
    $("#tx-submit-btn").textContent = tx ? "Update Transaction" : "Save Transaction";
    $("#tx-form-error").textContent = "";

    if (tx) {
      setTxType(tx.type, tx.category);
      $("#tx-amount").value = Number(fromBase(tx.amount)).toFixed(2);
      $("#tx-date").value = tx.date;
      $("#tx-description").value = tx.description;
      $("#tx-method").value = tx.method || "UPI";
      $("#tx-note").value = tx.note || "";
      $("#tx-recurring").checked = Boolean(tx.recurring);
    } else {
      setTxType("expense");
      $("#tx-amount").value = "";
      const today = new Date();
      const defaultDate =
        selectedDate.getFullYear() === today.getFullYear() && selectedDate.getMonth() === today.getMonth()
          ? toISODate(today.getFullYear(), today.getMonth(), today.getDate())
          : toISODate(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
      $("#tx-date").value = defaultDate;
      $("#tx-description").value = "";
      $("#tx-method").value = "UPI";
      $("#tx-note").value = "";
      $("#tx-recurring").checked = false;
    }

    openModal("tx-modal");
  }

  function openBudgetModal(category = "") {
    const sel = $("#budget-category");
    sel.innerHTML = Object.keys(EXPENSE_CATEGORIES)
      .map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`)
      .join("");
    $("#budget-form-error").textContent = "";

    if (category) {
      $("#budget-modal-title").textContent = `Edit Budget: ${category}`;
      sel.value = category;
      sel.disabled = true;
      $("#budget-limit").value = Number(fromBase(state.budgets[category] || 0)).toFixed(2);
    } else {
      $("#budget-modal-title").textContent = "Set Category Budget";
      sel.disabled = false;
      const unused = Object.keys(EXPENSE_CATEGORIES).find((k) => !(k in state.budgets));
      if (unused) sel.value = unused;
      $("#budget-limit").value = "";
    }
    openModal("budget-modal");
  }

  function openGoalModal(goal = null) {
    editingGoalId = goal ? goal.id : null;
    $("#goal-modal-title").textContent = goal ? "Edit Savings Goal" : "New Savings Goal";
    $("#goal-form-error").textContent = "";

    if (goal) {
      $("#goal-name").value = goal.name;
      $("#goal-target").value = Number(fromBase(goal.target)).toFixed(2);
      $("#goal-saved").value = Number(fromBase(goal.saved)).toFixed(2);
      $("#goal-deadline").value = goal.deadline;
    } else {
      const nextYr = new Date();
      nextYr.setMonth(nextYr.getMonth() + 6);
      $("#goal-name").value = "";
      $("#goal-target").value = "";
      $("#goal-saved").value = "0";
      $("#goal-deadline").value = toISODate(nextYr.getFullYear(), nextYr.getMonth(), nextYr.getDate());
    }
    openModal("goal-modal");
  }

  // ==========================================================================
  // CSV / JSON IMPORT & EXPORT
  // ==========================================================================

  function csvEscape(val) {
    const s = String(val ?? "");
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  }

  function exportCSV() {
    const list = currentView === "transactions" ? getFilteredTransactions() : state.transactions;
    if (!list.length) {
      showToast("No transactions to export.", "error");
      return;
    }
    const header = ["Date", "Description", "Category", "Type", `Amount (${state.currency})`, "Method", "Notes"];
    const rows = list.map((t) => [
      t.date,
      t.description,
      t.category,
      t.type,
      fromBase(t.amount).toFixed(2),
      t.method || "",
      t.note || ""
    ]);
    const csv = [header, ...rows].map((r) => r.map(csvEscape).join(",")).join("\r\n");
    downloadFile(csv, `ledgerly-transactions-${getMonthKey(selectedDate)}.csv`, "text/csv;charset=utf-8;");
    showToast(`Exported ${list.length} transactions to CSV`, "success");
  }

  function parseCSVLine(line) {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ",") {
          out.push(cur.trim());
          cur = "";
        } else {
          cur += ch;
        }
      }
    }
    out.push(cur.trim());
    return out;
  }

  function handleCSVImport(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "");
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        showToast("CSV file is empty or missing rows.", "error");
        return;
      }
      let added = 0;
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCSVLine(lines[i]);
        const date = cols[0];
        const description = cols[1];
        const category = cols[2] || "Other";
        const type = (cols[3] || "expense").toLowerCase() === "income" ? "income" : "expense";
        const amtDisplay = parseFloat(cols[4]);
        const method = cols[5] || "Bank Transfer";
        const note = cols[6] || "";

        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !description || !isFinite(amtDisplay) || amtDisplay <= 0) {
          continue;
        }
        state.transactions.push({
          id: uid(),
          date,
          description,
          category,
          type,
          amount: toBase(amtDisplay),
          method,
          note,
          recurring: false
        });
        added++;
      }
      if (added > 0) {
        saveState();
        renderAll();
        showToast(`Imported ${added} transaction${added === 1 ? "" : "s"} from CSV`, "success");
      } else {
        showToast("No valid rows found. Expected: Date,Description,Category,Type,Amount,Method,Notes", "error");
      }
    };
    reader.readAsText(file);
  }

  function exportJSONBackup() {
    const json = JSON.stringify(state, null, 2);
    downloadFile(json, `ledgerly-backup-${getMonthKey(new Date())}.json`, "application/json");
    showToast("Backup downloaded", "success");
  }

  function handleJSONRestore(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        if (!parsed || !Array.isArray(parsed.transactions)) throw new Error("Invalid format");
        state = {
          currency: parsed.currency && CURRENCIES[parsed.currency] ? parsed.currency : "INR",
          profile: parsed.profile || { name: "Personal Ledger", email: "Saved locally in browser" },
          transactions: parsed.transactions,
          budgets: parsed.budgets || {},
          goals: Array.isArray(parsed.goals) ? parsed.goals : []
        };
        saveState();
        syncProfileUI();
        renderAll();
        showToast(`Restored ${state.transactions.length} transactions`, "success");
      } catch (e) {
        showToast("Invalid backup JSON file.", "error");
      }
    };
    reader.readAsText(file);
  }

  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  // ==========================================================================
  // EVENT WIRING
  // ==========================================================================

  function bindEvents() {
    // Sidebar nav
    $$(".nav-item[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    $$("[data-goto]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.goto));
    });

    // Mobile drawer
    const openDrawer = () => {
      $("#sidebar").classList.add("open");
      $("#sidebar-backdrop").classList.add("open");
    };
    const closeDrawer = () => {
      $("#sidebar").classList.remove("open");
      $("#sidebar-backdrop").classList.remove("open");
    };
    $("#menu-btn").addEventListener("click", openDrawer);
    $("#sidebar-close").addEventListener("click", closeDrawer);
    $("#sidebar-backdrop").addEventListener("click", closeDrawer);

    // Month switcher
    $("#month-prev").addEventListener("click", () => {
      selectedDate = shiftMonth(selectedDate, -1);
      renderAll();
    });
    $("#month-next").addEventListener("click", () => {
      selectedDate = shiftMonth(selectedDate, 1);
      renderAll();
    });

    // Currency selectors
    const onCurrencyChange = (val) => {
      if (!CURRENCIES[val]) return;
      state.currency = val;
      saveState();
      renderAll();
      showToast(`Display currency switched to ${val}`);
    };
    $("#currency-select").addEventListener("change", (e) => onCurrencyChange(e.target.value));
    $("#pref-currency").addEventListener("change", (e) => onCurrencyChange(e.target.value));

    // Theme toggle
    $("#theme-toggle").addEventListener("click", () => applyTheme(currentTheme() === "dark" ? "light" : "dark"));
    $("#pref-theme-light").addEventListener("click", () => applyTheme("light"));
    $("#pref-theme-dark").addEventListener("click", () => applyTheme("dark"));

    // Welcome banner & quick-fill presets
    $("#welcome-dismiss").addEventListener("click", () => {
      welcomeDismissed = true;
      $("#welcome-banner").classList.add("hidden");
    });
    $("#welcome-load-demo").addEventListener("click", () => {
      const cur = state.currency;
      state = createSampleData();
      state.currency = cur;
      saveState();
      renderAll();
      showToast("Sample data loaded. You can clear it anytime in Settings.", "success");
    });

    $$(".preset-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        $("#qtx-type").value = chip.dataset.presetType || "expense";
        syncQuickForm();
        $("#qtx-category").value = chip.dataset.presetCat || "Other";
        $("#qtx-desc").value = chip.dataset.presetDesc || "";
        $("#qtx-amount").focus();
      });
    });

    // Quick Log Entry form
    $("#qtx-type").addEventListener("change", syncQuickForm);
    $("#quick-tx-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const type = $("#qtx-type").value;
      const amtDisplay = parseFloat($("#qtx-amount").value);
      const description = $("#qtx-desc").value.trim();
      const category = $("#qtx-category").value;
      const date = $("#qtx-date").value;

      if (!isFinite(amtDisplay) || amtDisplay <= 0) {
        showToast("Enter an amount greater than 0.", "error");
        $("#qtx-amount").focus();
        return;
      }
      if (!description) {
        showToast("Enter a short description.", "error");
        $("#qtx-desc").focus();
        return;
      }
      if (!date) {
        showToast("Select a valid date.", "error");
        $("#qtx-date").focus();
        return;
      }

      state.transactions.push({
        id: uid(),
        type,
        amount: toBase(amtDisplay),
        date,
        description,
        category,
        method: "UPI",
        note: "",
        recurring: false
      });

      const parts = date.split("-").map(Number);
      selectedDate = new Date(parts[0], parts[1] - 1, 1);

      $("#qtx-amount").value = "";
      $("#qtx-desc").value = "";
      saveState();
      renderAll();
      showToast(`${type === "income" ? "Income" : "Expense"} logged: ${description}`, "success");
    });

    // Open Add modals
    $("#open-add-tx").addEventListener("click", () => openTxModal());
    $("#open-add-budget").addEventListener("click", () => openBudgetModal());
    $("#open-add-goal").addEventListener("click", () => openGoalModal());

    // Close modals
    $$("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    $$(".modal-overlay").forEach((overlay) => {
      overlay.addEventListener("click", (e) => {
        if (e.target === overlay) closeModal(overlay.id);
      });
    });

    // Confirm modal button
    $("#confirm-ok-btn").addEventListener("click", () => {
      const fn = pendingConfirmFn;
      pendingConfirmFn = null;
      closeModal("confirm-modal");
      if (typeof fn === "function") fn();
    });

    // Transaction type toggle
    $("#tx-type-expense").addEventListener("click", () => setTxType("expense"));
    $("#tx-type-income").addEventListener("click", () => setTxType("income"));

    // Transaction form submit
    $("#tx-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const type = $("#tx-type").value;
      const amtDisplay = parseFloat($("#tx-amount").value);
      const date = $("#tx-date").value;
      const description = $("#tx-description").value.trim();
      const category = $("#tx-category").value;
      const method = $("#tx-method").value;
      const note = $("#tx-note").value.trim();
      const recurring = $("#tx-recurring").checked;

      if (!isFinite(amtDisplay) || amtDisplay <= 0) {
        $("#tx-form-error").textContent = "Please enter an amount greater than 0.";
        return;
      }
      if (!date) {
        $("#tx-form-error").textContent = "Please select a valid date.";
        return;
      }
      if (!description) {
        $("#tx-form-error").textContent = "Please enter a short description.";
        return;
      }

      const payload = {
        id: editingTxId || uid(),
        type,
        amount: toBase(amtDisplay),
        date,
        description,
        category,
        method,
        note,
        recurring
      };

      if (editingTxId) {
        const idx = state.transactions.findIndex((t) => t.id === editingTxId);
        if (idx !== -1) state.transactions[idx] = payload;
        showToast("Transaction updated", "success");
      } else {
        state.transactions.push(payload);
        // Jump month view to the added transaction's month
        const parts = date.split("-").map(Number);
        selectedDate = new Date(parts[0], parts[1] - 1, 1);
        showToast("Transaction added", "success");
      }

      saveState();
      closeModal("tx-modal");
      renderAll();
    });

    // Budget form submit
    $("#budget-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const cat = $("#budget-category").value;
      const limitDisplay = parseFloat($("#budget-limit").value);
      if (!isFinite(limitDisplay) || limitDisplay <= 0) {
        $("#budget-form-error").textContent = "Enter a monthly limit greater than 0.";
        return;
      }
      state.budgets[cat] = toBase(limitDisplay);
      saveState();
      closeModal("budget-modal");
      renderBudgets();
      showToast(`Budget saved for ${cat}`, "success");
    });

    // Goal form submit
    $("#goal-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = $("#goal-name").value.trim();
      const targetDisplay = parseFloat($("#goal-target").value);
      const savedDisplay = parseFloat($("#goal-saved").value || "0");
      const deadline = $("#goal-deadline").value;

      if (!name) {
        $("#goal-form-error").textContent = "Please name your goal.";
        return;
      }
      if (!isFinite(targetDisplay) || targetDisplay <= 0) {
        $("#goal-form-error").textContent = "Target amount must be greater than 0.";
        return;
      }
      if (!deadline) {
        $("#goal-form-error").textContent = "Select a target date.";
        return;
      }

      const payload = {
        id: editingGoalId || uid(),
        name,
        target: toBase(targetDisplay),
        saved: Math.max(0, toBase(isFinite(savedDisplay) ? savedDisplay : 0)),
        deadline
      };

      if (editingGoalId) {
        const idx = state.goals.findIndex((g) => g.id === editingGoalId);
        if (idx !== -1) state.goals[idx] = payload;
        showToast("Goal updated", "success");
      } else {
        state.goals.push(payload);
        showToast("Savings goal created", "success");
      }

      saveState();
      closeModal("goal-modal");
      renderGoals();
    });

    // Contribute form submit
    $("#contrib-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const goal = state.goals.find((g) => g.id === contributingGoalId);
      const amtDisplay = parseFloat($("#contrib-amount").value);
      if (!goal || !isFinite(amtDisplay) || amtDisplay <= 0) {
        $("#contrib-form-error").textContent = "Enter a valid contribution amount.";
        return;
      }
      const amtBase = toBase(amtDisplay);
      goal.saved += amtBase;

      if ($("#contrib-log-tx").checked) {
        const today = new Date();
        state.transactions.push({
          id: uid(),
          date: toISODate(today.getFullYear(), today.getMonth(), today.getDate()),
          type: "expense",
          category: "Savings",
          description: `Goal: ${goal.name}`,
          amount: amtBase,
          method: "Bank Transfer",
          note: "Automated goal contribution",
          recurring: false
        });
      }

      saveState();
      closeModal("contrib-modal");
      renderAll();
      showToast(`Added ${formatMoney(amtBase)} to "${goal.name}"`, "success");
    });

    // Filters & sorting
    ["#tx-search", "#tx-filter-scope", "#tx-filter-type", "#tx-filter-category", "#tx-sort"].forEach((sel) => {
      const ev = sel === "#tx-search" ? "input" : "change";
      $(sel).addEventListener(ev, renderTransactions);
    });

    // Bulk selection
    $("#tx-select-all").addEventListener("change", (e) => {
      const list = getFilteredTransactions();
      if (e.target.checked) list.forEach((t) => selectedTxIds.add(t.id));
      else selectedTxIds.clear();
      renderTransactions();
    });
    $("#bulk-clear").addEventListener("click", () => {
      selectedTxIds.clear();
      renderTransactions();
    });
    $("#bulk-delete").addEventListener("click", () => {
      const ids = Array.from(selectedTxIds);
      if (!ids.length) return;
      openConfirm(
        "Delete Selected Transactions",
        `Delete ${ids.length} selected transaction${ids.length === 1 ? "" : "s"}?`,
        "Delete All",
        () => {
          const idSet = new Set(ids);
          state.transactions = state.transactions.filter((t) => !idSet.has(t.id));
          selectedTxIds.clear();
          saveState();
          renderAll();
          showToast(`Deleted ${ids.length} transactions`);
        }
      );
    });

    // Import / Export / Print
    $("#export-csv-btn").addEventListener("click", exportCSV);
    $("#print-report-btn").addEventListener("click", () => window.print());
    $("#import-csv-btn").addEventListener("click", () => $("#import-csv-input").click());
    $("#import-csv-input").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) handleCSVImport(file);
      e.target.value = "";
    });

    // Settings data actions
    $("#backup-json-btn").addEventListener("click", exportJSONBackup);
    $("#restore-json-btn").addEventListener("click", () => $("#restore-json-input").click());
    $("#restore-json-input").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) handleJSONRestore(file);
      e.target.value = "";
    });

    $("#reset-demo-btn").addEventListener("click", () => {
      openConfirm(
        "Load Sample Data",
        "Replace current entries with 6 months of realistic sample transactions, budgets, and goals?",
        "Load Samples",
        () => {
          const cur = state.currency;
          state = createSampleData();
          state.currency = cur;
          saveState();
          renderAll();
          showToast("Sample data loaded", "success");
        }
      );
    });

    $("#clear-data-btn").addEventListener("click", () => {
      openConfirm(
        "Clear All Data",
        "Permanently erase all transactions, budgets, and goals from this browser? Download a backup first if needed.",
        "Clear Everything",
        () => {
          state.transactions = [];
          state.budgets = {};
          state.goals = [];
          selectedTxIds.clear();
          saveState();
          renderAll();
          showToast("All financial records cleared");
        }
      );
    });

    // Profile form
    $("#profile-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = $("#profile-name").value.trim() || "Personal Ledger";
      const email = $("#profile-email").value.trim() || "Saved locally in browser";
      state.profile = { name, email };
      saveState();
      syncProfileUI();
      showToast("Profile updated", "success");
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        $$(".modal-overlay.open").forEach((m) => m.classList.remove("open"));
        closeDrawer();
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        switchView("transactions");
        setTimeout(() => $("#tx-search").focus(), 60);
      }
    });
  }

  // Boot
  applyTheme(currentTheme());
  syncProfileUI();
  bindEvents();
  renderAll();
})();
