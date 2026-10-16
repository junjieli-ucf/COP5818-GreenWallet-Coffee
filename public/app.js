const appRoot = document.querySelector('#app');
const state = { residents: [], residentId: 'demo-001', view: 'wallet', busy: false };

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || `Request failed (${response.status})`);
  return payload;
}

function esc(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function moneyLike(value) { return Number(value || 0).toLocaleString('en-US'); }
function selectedName() { return state.residents.find((resident) => resident.id === state.residentId)?.name || 'Resident'; }
function notice(message, error = false) {
  document.querySelector('.notice')?.remove();
  const node = document.createElement('div');
  node.className = `notice${error ? ' error' : ''}`;
  node.setAttribute('role', error ? 'alert' : 'status');
  node.textContent = message;
  document.body.append(node);
  setTimeout(() => node.remove(), 3600);
}

async function refresh() {
  const [dashboard, overview] = await Promise.all([
    api(`/api/residents/${encodeURIComponent(state.residentId)}/dashboard`),
    api('/api/admin/overview')
  ]);
  state.dashboard = dashboard;
  state.overview = overview;
  render();
}

function picker() {
  return `<div class="resident-picker"><label for="resident-select">Viewing demo resident</label><select id="resident-select" aria-label="Choose a synthetic resident">${state.residents.map((r) => `<option value="${esc(r.id)}" ${r.id === state.residentId ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></div>`;
}

function progressCard(dashboard) {
  const enrollment = dashboard.enrollment;
  const approval = Boolean(enrollment?.verification?.application_approved);
  const install = Boolean(enrollment?.verification?.installation_confirmed);
  const issued = dashboard.ledger.some((row) => row.kind === 'ISSUE');
  const steps = [
    ['Enrollment submitted', Boolean(enrollment && enrollment.status !== 'draft'), 'Your demo application is on file'],
    ['Application approved', approval, 'Coordinator checks mock program record'],
    ['Installation confirmed', install, 'Second verification must be complete'],
    ['Credits issued', issued, '500 GC for one verified installation']
  ];
  const needsEnrollment = !enrollment || enrollment.status === 'draft';
  return `<section class="card progress-card"><div class="card-title-row"><h2>Your program progress</h2><span class="small-kicker">4 steps</span></div>
    <ol class="progress-list">${steps.map(([title, done, description], index) => `<li class="progress-step"><span class="step-icon ${done ? 'done' : ''}">${done ? '✓' : index + 1}</span><div><p class="step-title">${title}</p><p class="step-desc">${description}</p></div><span class="step-status">${done ? 'Complete' : 'Next'}</span></li>`).join('')}</ol>
    ${needsEnrollment ? `<button class="button button-primary enrollment-button" data-action="enroll" ${state.busy ? 'disabled' : ''}>${enrollment ? 'Resume demo enrollment' : 'Submit demo enrollment'}</button>` : ''}
    <div class="flow-callout"><strong>Demo tip:</strong> use the Coordinator desk to confirm Resident 01’s installation and issue 500 GC, then return here to redeem a coffee.</div></section>`;
}

function walletView() {
  const d = state.dashboard;
  const issueTotal = d.ledger.filter((row) => row.kind === 'ISSUE').reduce((sum, row) => sum + Number(row.signed_amount), 0);
  const redeemedTotal = Math.abs(d.ledger.filter((row) => row.kind === 'REDEEM').reduce((sum, row) => sum + Number(row.signed_amount), 0));
  return `<div class="page-heading"><div><p class="eyebrow">Resident wallet / Energy Savings Program</p><h1>Your GreenWallet</h1><p class="subtitle">A clear view of your demo credits and program progress.</p></div>${picker()}</div>
  <div class="wallet-grid"><section class="card balance-card"><div class="balance-top"><p class="balance-label">Available to redeem</p><span class="demo-chip">Demo balance</span></div><p class="balance-amount">${moneyLike(d.balance)}<span>GC</span></p><p class="balance-note">Green Credits are fictional program points with no cash value.</p><div class="balance-foot"><div class="balance-foot-item"><strong>${moneyLike(issueTotal)} GC</strong><span>Total earned</span></div><div class="balance-foot-item"><strong>${moneyLike(redeemedTotal)} GC</strong><span>Total redeemed</span></div><div class="balance-foot-item"><strong>${d.ledger.length}</strong><span>Ledger entries</span></div></div></section>${progressCard(d)}</div>
  <section class="section-block"><div class="section-heading"><div><h2>Rewards for your neighborhood</h2><p>Redeem credits for a simulated local partner offer.</p></div><span class="small-kicker">${d.offers.length} demo offers</span></div><div class="reward-grid">${d.offers.map((offer, index) => `<article class="card reward-card"><div class="reward-art ${index ? 'bike' : ''}" aria-hidden="true">${index ? '🚲' : '☕'}</div><div><p class="reward-name">${esc(offer.title)}</p><p class="reward-partner">${esc(offer.partner_name)} · ${esc(offer.description)}</p><div class="reward-price">${moneyLike(offer.cost)} GC</div></div><button class="button ${index ? 'button-light' : 'button-primary'}" data-action="redeem" data-offer="${esc(offer.id)}" ${d.balance < offer.cost || state.busy ? 'disabled' : ''}>${d.balance < offer.cost ? 'Not enough GC' : 'Redeem reward'}</button></article>`).join('')}</div></section>
  <section class="section-block lower-grid"><section class="card panel"><div class="card-title-row"><h2>Recent wallet activity</h2><span class="small-kicker">Ledger</span></div>${d.ledger.length ? `<ul class="ledger-list">${d.ledger.map((entry) => `<li class="ledger-row"><span class="ledger-icon ${entry.kind === 'REDEEM' ? 'redeem' : ''}">${entry.kind === 'REDEEM' ? '↗' : '＋'}</span><span class="ledger-main"><strong>${entry.kind === 'REDEEM' ? 'Reward redeemed' : 'Program credits issued'}</strong><span>${esc(entry.kind === 'REDEEM' ? entry.details.title || 'Simulated reward' : 'Verified installation')} · ${esc(new Date(entry.created_at + (entry.created_at.endsWith('Z') ? '' : 'Z')).toLocaleDateString())}</span></span><span class="ledger-amount ${entry.signed_amount > 0 ? 'positive' : 'negative'}">${entry.signed_amount > 0 ? '+' : '−'}${moneyLike(Math.abs(entry.signed_amount))} GC</span></li>`).join('')}</ul>` : `<p class="empty-state">No credit activity yet. Once both verification checks are complete, your coordinator can issue the first 500 GC.</p>`}</section>
  <section class="card panel how-card"><div><p class="eyebrow">How GreenWallet works</p><h2>Verified actions earn credits.</h2><p>Credits are added only after application approval and installation confirmation. Every issue and redemption is saved to the demo ledger.</p></div><ol class="how-list"><li><span class="how-number">1</span>Apply to the fictional program</li><li><span class="how-number">2</span>Pass both mock verification checks</li><li><span class="how-number">3</span>Earn 500 GC and redeem a reward</li></ol></section></section>`;
}

function status(value) { return `<span class="status-pill ${value ? 'yes' : ''}"><span>${value ? '✓' : '○'}</span>${value ? 'Complete' : 'Pending'}</span>`; }
function adminView() {
  const overview = state.overview;
  const stats = overview.stats;
  return `<div class="page-heading"><div><p class="eyebrow">Coordinator desk / Mock program console</p><h1>Program overview</h1><p class="subtitle">Review synthetic enrollments and keep the credit ledger consistent.</p></div><button class="button button-light" data-action="refresh">↻ Refresh overview</button></div>
  <div class="admin-banner"><div><strong>Local demo records only</strong><p>Approval, installation, issuance, and redemption run against this app’s SQLite database. No City or OUC connection exists.</p></div><button class="button button-primary" data-action="select-resident">View Resident 01 wallet</button></div>
  <section class="metric-grid" aria-label="Program snapshot"><article class="card metric-card"><span class="metric-label">Participants</span><strong class="metric-value">${moneyLike(stats.participants)}</strong></article><article class="card metric-card"><span class="metric-label">Verified events</span><strong class="metric-value">${moneyLike(stats.verified_events)}</strong></article><article class="card metric-card"><span class="metric-label">Credits issued</span><strong class="metric-value">${moneyLike(stats.credits_issued)} <small>GC</small></strong></article><article class="card metric-card"><span class="metric-label">Credits redeemed</span><strong class="metric-value">${moneyLike(stats.credits_redeemed)} <small>GC</small></strong></article><article class="card metric-card"><span class="metric-label">Outstanding</span><strong class="metric-value">${moneyLike(stats.outstanding_credits)} <small>GC</small></strong></article></section>
  <section class="section-block card panel"><div class="table-caption"><div><h2>Enrollment verification</h2><span>Set each mock check separately; issue once both are complete.</span></div><span>${overview.enrollments.length} synthetic records</span></div><div class="table-wrap"><table class="resident-table"><thead><tr><th>Resident</th><th>Enrollment</th><th>Application</th><th>Installation</th><th>Issuance</th><th>Coordinator actions</th></tr></thead><tbody>${overview.enrollments.map((row) => `<tr><td><div class="resident-cell"><span class="avatar">${String(row.resident_name).slice(-2)}</span><span><strong>${esc(row.resident_name)}</strong><small>${esc(row.resident_id)}</small></span></div></td><td>${esc(row.status)}</td><td>${status(row.verification.application_approved)}</td><td>${status(row.verification.installation_confirmed)}</td><td>${row.credits_issued ? '<span class="status-pill yes">Issued</span>' : '<span class="status-pill">Not issued</span>'}</td><td><div class="row-actions"><button class="button button-light small-button" data-action="toggle-check" data-id="${row.id}" data-field="application_approved" data-value="${!row.verification.application_approved}" ${row.credits_issued || row.status === 'draft' ? 'disabled' : ''}>${row.verification.application_approved ? 'Undo approval' : 'Approve'}</button><button class="button button-light small-button" data-action="toggle-check" data-id="${row.id}" data-field="installation_confirmed" data-value="${!row.verification.installation_confirmed}" ${row.credits_issued || row.status === 'draft' ? 'disabled' : ''}>${row.verification.installation_confirmed ? 'Undo install' : 'Confirm install'}</button><button class="button button-primary small-button issue-button" data-action="issue" data-id="${row.id}" ${!row.verification.verified || row.credits_issued || state.busy ? 'disabled' : ''}>${row.credits_issued ? 'Issued' : 'Issue +500'}</button></div></td></tr>`).join('')}</tbody></table></div></section>
  <p class="empty-state">Snapshot formula: outstanding GC = credits issued − credits redeemed. The starting 500 / 300 / 200 values come from synthetic seed records.</p>`;
}

function render() {
  document.querySelectorAll('.nav-tab').forEach((button) => button.classList.toggle('active', button.dataset.view === state.view));
  appRoot.innerHTML = state.view === 'wallet' ? walletView() : adminView();
}

async function perform(action, button) {
  if (state.busy) return;
  state.busy = true;
  if (button) button.disabled = true;
  try {
    if (action === 'enroll') {
      await api(`/api/residents/${encodeURIComponent(state.residentId)}/enrollment`, { method: 'POST' });
      notice('Your synthetic demo enrollment has been submitted.');
    } else if (action === 'redeem') {
      await api(`/api/residents/${encodeURIComponent(state.residentId)}/redemptions`, { method: 'POST', body: JSON.stringify({ offer_id: button.dataset.offer }) });
      notice('Reward redeemed. Your wallet and program snapshot have been updated.');
    } else if (action === 'issue') {
      await api(`/api/admin/enrollments/${button.dataset.id}/issue`, { method: 'POST' });
      notice('500 GC issued to the resident ledger.');
    } else if (action === 'toggle-check') {
      const patch = { [button.dataset.field]: button.dataset.value === 'true' };
      await api(`/api/admin/enrollments/${button.dataset.id}/mock-record`, { method: 'PATCH', body: JSON.stringify(patch) });
      notice(patch.installation_confirmed ? 'Mock installation confirmed.' : patch.application_approved ? 'Mock application approved.' : 'Verification record updated.');
    }
    await refresh();
  } catch (error) {
    notice(error.message, true);
    await refresh();
  } finally {
    state.busy = false;
    render();
  }
}

async function start() {
  try {
    const result = await api('/api/residents');
    state.residents = result.residents;
    if (!state.residents.some((resident) => resident.id === state.residentId)) state.residentId = state.residents[0]?.id;
    await refresh();
  } catch (error) {
    appRoot.innerHTML = `<div class="error-state"><h2>Demo server unavailable</h2><p>${esc(error.message)}<br>Start the local server with <code>npm start</code>, then refresh this page.</p></div>`;
  }
}

document.addEventListener('click', (event) => {
  const nav = event.target.closest('[data-view]');
  if (nav) { state.view = nav.dataset.view; render(); return; }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'refresh') refresh().catch((error) => notice(error.message, true));
  else if (action === 'select-resident') {
    state.residentId = 'demo-001'; state.view = 'wallet';
    refresh().catch((error) => notice(error.message, true));
  } else perform(action, button);
});

document.addEventListener('change', (event) => {
  if (event.target.id === 'resident-select') {
    state.residentId = event.target.value;
    refresh().catch((error) => notice(error.message, true));
  }
});

start();
