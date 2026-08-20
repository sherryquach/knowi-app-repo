const state = {
  txRows: [],
  txColumns: [],
  loading: true,
  error: null,
  sessionExpired: false,
  activeLocation: 'all',
  activeTab: 'floor',
};

const el = (sel) => document.querySelector(sel);

function fmtCurrency(n) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
}
function fmtCurrency2(n) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(n);
}
function fmtNum(n) {
  return new Intl.NumberFormat('en-US').format(n);
}

async function apiGet(path) {
  const res = await fetch(path, { headers: { Accept: 'application/json' } });
  if (res.status === 401) {
    state.sessionExpired = true;
    render();
    throw new Error('session-expired');
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

function idx(columns, name) {
  return columns.indexOf(name);
}

function buildRows(columns, rows) {
  return rows.map((r) => {
    const o = {};
    columns.forEach((c, i) => { o[c] = r[i]; });
    return o;
  });
}

// ---------- Analysis ----------

function computeAnalysis() {
  const rows = state.txRows;
  const byItem = new Map();
  const byLocation = new Map();
  const pairCounts = new Map();
  const byCategory = new Map();
  const byTxn = new Map();

  for (const r of rows) {
    const item = r.item_name || 'Unlabeled item';
    const qty = Number(r.quantity) || 0;
    const total = Number(r.line_total) || 0;
    const loc = r.location_name || 'Unspecified location';
    const cat = r.sales_category || 'Uncategorized';
    const txn = r.transaction_id;

    if (!byItem.has(item)) byItem.set(item, { name: item, qty: 0, revenue: 0, category: cat, orders: new Set() });
    const it = byItem.get(item);
    it.qty += qty;
    it.revenue += total;
    if (txn) it.orders.add(txn);

    if (!byLocation.has(loc)) byLocation.set(loc, { name: loc, revenue: 0, qty: 0, orders: new Set() });
    const lo = byLocation.get(loc);
    lo.revenue += total;
    lo.qty += qty;
    if (txn) lo.orders.add(txn);

    if (!byCategory.has(cat)) byCategory.set(cat, { name: cat, revenue: 0, qty: 0 });
    const ct = byCategory.get(cat);
    ct.revenue += total;
    ct.qty += qty;

    if (txn) {
      if (!byTxn.has(txn)) byTxn.set(txn, new Set());
      byTxn.get(txn).add(item);
    }
  }

  for (const items of byTxn.values()) {
    const list = Array.from(items);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const key = [list[i], list[j]].sort().join(' :: ');
        pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
      }
    }
  }

  const items = Array.from(byItem.values()).sort((a, b) => b.revenue - a.revenue);
  const totalRevenue = items.reduce((s, i) => s + i.revenue, 0);
  const totalQty = items.reduce((s, i) => s + i.qty, 0);
  const totalOrders = byTxn.size;
  const avgTicket = totalOrders ? totalRevenue / totalOrders : 0;

  const topSellers = items.slice(0, 8);
  const laggards = items.filter((i) => i.qty > 0).sort((a, b) => a.revenue - b.revenue).slice(0, 6);

  const pairs = Array.from(pairCounts.entries())
    .map(([key, count]) => {
      const [a, b] = key.split(' :: ');
      return { a, b, count };
    })
    .sort((x, y) => y.count - x.count)
    .slice(0, 8);

  const locations = Array.from(byLocation.values()).sort((a, b) => b.revenue - a.revenue);
  const categories = Array.from(byCategory.values()).sort((a, b) => b.revenue - a.revenue);

  return { items, totalRevenue, totalQty, totalOrders, avgTicket, topSellers, laggards, pairs, locations, categories };
}

function buildRecommendations(a) {
  const recs = [];

  if (a.pairs.length) {
    const top = a.pairs[0];
    recs.push({
      title: `Bundle "${top.a}" with "${top.b}"`,
      body: `These two appear together in ${top.count} order${top.count === 1 ? '' : 's'} already. Offer them as a named combo at a small discount so the pairing becomes the default order, not a coincidence.`,
      tag: 'Bundle',
    });
  }
  if (a.pairs.length > 1) {
    const second = a.pairs[1];
    recs.push({
      title: `Train staff to suggest "${second.b}" with "${second.a}"`,
      body: `Second-strongest pairing in the data. A one-line suggestion at order time ("want to add ${second.b}?") converts existing behavior into a scripted upsell.`,
      tag: 'Script',
    });
  }
  if (a.laggards.length) {
    const slow = a.laggards[0];
    const star = a.topSellers[0];
    recs.push({
      title: `Pair slow-moving "${slow.name}" with best-seller "${star ? star.name : 'your top item'}"`,
      body: `"${slow.name}" is under-selling relative to the rest of the menu. Anchoring it next to a proven favorite on the menu board or register prompt gives it visibility it isn't getting alone.`,
      tag: 'Promote',
    });
  }
  if (a.categories.length > 1) {
    const top = a.categories[0];
    const under = a.categories[a.categories.length - 1];
    recs.push({
      title: `Cross-sell "${under.name}" to "${top.name}" buyers`,
      body: `"${top.name}" drives the most revenue, while "${under.name}" lags behind. Prompt add-ons from the weaker category whenever a strong-category item is rung up.`,
      tag: 'Cross-sell',
    });
  }
  if (a.avgTicket > 0) {
    recs.push({
      title: `Set a per-order upsell target above ${fmtCurrency2(a.avgTicket)}`,
      body: `Current average ticket is ${fmtCurrency2(a.avgTicket)}. A single well-timed add-on suggestion per order, sized to beat this average, compounds fast across a shift.`,
      tag: 'Target',
    });
  }
  return recs.slice(0, 5);
}

// ---------- Rendering ----------

function renderKpis(a) {
  const wrap = el('#kpi-grid');
  wrap.innerHTML = '';
  const kpis = [
    { label: 'Revenue in view', value: fmtCurrency(a.totalRevenue) },
    { label: 'Units sold', value: fmtNum(a.totalQty) },
    { label: 'Orders', value: fmtNum(a.totalOrders) },
    { label: 'Average ticket', value: fmtCurrency2(a.avgTicket) },
  ];
  for (const k of kpis) {
    const card = document.createElement('div');
    card.className = 'kpi-card';
    card.innerHTML = `<span class="kpi-value">${k.value}</span><span class="kpi-label">${escapeHtml(k.label)}</span>`;
    wrap.appendChild(card);
  }
}

function escapeHtml(s) {
  const div = document.createElement('div');
  div.textContent = String(s);
  return div.innerHTML;
}

function renderTopSellers(a) {
  const wrap = el('#top-sellers-list');
  wrap.innerHTML = '';
  if (!a.topSellers.length) {
    wrap.innerHTML = '<p class="empty-note">No sales in this view yet.</p>';
    return;
  }
  const max = a.topSellers[0].revenue || 1;
  for (const item of a.topSellers) {
    const row = document.createElement('div');
    row.className = 'bar-row';
    const pct = Math.max(4, Math.round((item.revenue / max) * 100));
    row.innerHTML = `
      <div class="bar-row-head">
        <span class="bar-row-name">${escapeHtml(item.name)}</span>
        <span class="bar-row-value">${fmtCurrency(item.revenue)}</span>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      <span class="bar-row-meta">${fmtNum(item.qty)} units · ${escapeHtml(item.category)}</span>
    `;
    wrap.appendChild(row);
  }
}

function renderLaggards(a) {
  const wrap = el('#laggards-list');
  wrap.innerHTML = '';
  if (!a.laggards.length) {
    wrap.innerHTML = '<p class="empty-note">Not enough data to flag slow movers.</p>';
    return;
  }
  for (const item of a.laggards) {
    const row = document.createElement('li');
    row.className = 'laggard-item';
    row.innerHTML = `
      <div class="laggard-text">
        <span class="laggard-name">${escapeHtml(item.name)}</span>
        <span class="laggard-meta">${fmtNum(item.qty)} units · ${fmtCurrency(item.revenue)} · ${escapeHtml(item.category)}</span>
      </div>
    `;
    wrap.appendChild(row);
  }
}

function renderPairs(a) {
  const wrap = el('#pairs-grid');
  wrap.innerHTML = '';
  if (!a.pairs.length) {
    wrap.innerHTML = '<p class="empty-note">No repeat item pairings found in the current orders.</p>';
    return;
  }
  for (const p of a.pairs) {
    const card = document.createElement('div');
    card.className = 'pair-card';
    card.innerHTML = `
      <div class="pair-items">
        <span class="pair-item">${escapeHtml(p.a)}</span>
        <span class="pair-link" aria-hidden="true">+</span>
        <span class="pair-item">${escapeHtml(p.b)}</span>
      </div>
      <span class="pair-count">${p.count} order${p.count === 1 ? '' : 's'} together</span>
    `;
    wrap.appendChild(card);
  }
}

function renderLocations(a) {
  const wrap = el('#location-list');
  wrap.innerHTML = '';
  if (!a.locations.length) {
    wrap.innerHTML = '<p class="empty-note">No location data available.</p>';
    return;
  }
  for (const loc of a.locations) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'location-chip' + (state.activeLocation === loc.name ? ' is-active' : '');
    btn.setAttribute('aria-pressed', state.activeLocation === loc.name ? 'true' : 'false');
    btn.innerHTML = `<span class="location-name">${escapeHtml(loc.name)}</span><span class="location-value">${fmtCurrency(loc.revenue)}</span>`;
    btn.addEventListener('click', () => {
      state.activeLocation = state.activeLocation === loc.name ? 'all' : loc.name;
      renderAll();
    });
    wrap.appendChild(btn);
  }
}

function renderRecommendations(a) {
  const wrap = el('#rec-list');
  wrap.innerHTML = '';
  const recs = buildRecommendations(a);
  if (!recs.length) {
    wrap.innerHTML = '<p class="empty-note">Once there is order data to analyze, upsell suggestions will appear here.</p>';
    return;
  }
  for (const rec of recs) {
    const card = document.createElement('article');
    card.className = 'rec-card';
    card.innerHTML = `
      <span class="rec-tag">${escapeHtml(rec.tag)}</span>
      <h3 class="rec-title">${escapeHtml(rec.title)}</h3>
      <p class="rec-body">${escapeHtml(rec.body)}</p>
    `;
    wrap.appendChild(card);
  }
}

function getFilteredRows() {
  if (state.activeLocation === 'all') return state.txRows;
  return state.txRows.filter((r) => (r.location_name || 'Unspecified location') === state.activeLocation);
}

function renderAll() {
  if (state.sessionExpired) return;
  const filtered = getFilteredRows();
  const savedRows = state.txRows;
  state.txRows = filtered;
  const a = computeAnalysis();
  state.txRows = savedRows;

  renderKpis(a);
  renderTopSellers(a);
  renderLaggards(a);
  renderPairs(a);
  renderRecommendations(a);

  const allSaved = state.activeLocation;
  state.activeLocation = allSaved;
  renderLocationsFull();
}

function renderLocationsFull() {
  const full = computeAnalysisFull();
  renderLocations(full);
}

function computeAnalysisFull() {
  const savedRows = state.txRows;
  const a = computeAnalysis();
  state.txRows = savedRows;
  return a;
}

function render() {
  const loadingEl = el('#loading-state');
  const errorEl = el('#error-state');
  const sessionEl = el('#session-expired-state');
  const contentEl = el('#dashboard-content');

  loadingEl.hidden = !state.loading;
  errorEl.hidden = !state.error || state.loading;
  sessionEl.hidden = !state.sessionExpired;
  contentEl.hidden = state.loading || Boolean(state.error) || state.sessionExpired;

  if (state.error) {
    el('#error-message').textContent = state.error;
  }

  if (!state.loading && !state.error && !state.sessionExpired) {
    renderAll();
  }
}

function setupTabs() {
  const tabs = document.querySelectorAll('.tab-button');
  const panels = {
    floor: el('#panel-floor'),
    dashboard: el('#panel-dashboard'),
  };
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      state.activeTab = target;
      tabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      Object.entries(panels).forEach(([key, panel]) => {
        panel.hidden = key !== target;
      });
      if (target === 'dashboard') {
        loadDashboardEmbed();
      }
    });
  });
}

let dashboardLoaded = false;
async function loadDashboardEmbed() {
  if (dashboardLoaded) return;
  const frameWrap = el('#dashboard-frame-wrap');
  const dashLoading = el('#dashboard-loading');
  const dashError = el('#dashboard-error');
  try {
    dashLoading.hidden = false;
    dashError.hidden = true;
    const data = await apiGet('api/dashboard-embed');
    const iframe = document.createElement('iframe');
    iframe.src = data.url;
    iframe.title = 'Product Mix dashboard';
    iframe.className = 'dashboard-iframe';
    frameWrap.innerHTML = '';
    frameWrap.appendChild(iframe);
    dashboardLoaded = true;
  } catch (err) {
    if (err.message !== 'session-expired') {
      dashError.hidden = false;
      dashError.querySelector('.dash-error-text').textContent = err.message || 'Could not load the dashboard.';
    }
  } finally {
    dashLoading.hidden = true;
  }
}

el('#retry-dashboard') && el('#retry-dashboard').addEventListener('click', () => {
  dashboardLoaded = false;
  loadDashboardEmbed();
});

async function loadTransactions() {
  state.loading = true;
  state.error = null;
  render();
  try {
    const data = await apiGet('api/transactions');
    state.txColumns = data.columns;
    state.txRows = buildRows(data.columns, data.rows);
    state.loading = false;
    render();
  } catch (err) {
    if (err.message === 'session-expired') return;
    state.loading = false;
    state.error = err.message || 'Could not load transaction data.';
    render();
  }
}

function init() {
  setupTabs();
  const retryBtn = el('#retry-load');
  if (retryBtn) retryBtn.addEventListener('click', loadTransactions);
  const retryDash = el('#retry-dashboard');
  if (retryDash) retryDash.addEventListener('click', () => { dashboardLoaded = false; loadDashboardEmbed(); });
  loadTransactions();
}

document.addEventListener('DOMContentLoaded', init);
