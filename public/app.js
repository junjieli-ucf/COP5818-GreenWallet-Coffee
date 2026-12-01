// GreenWallet front end in plain JavaScript.
// The server owns the data and the rules. This file sends requests with fetch
// and displays what the API returns. It does not calculate or store balances.
'use strict';

const viewRoot = document.getElementById('view');
const noticeBox = document.getElementById('notice');
const residentSelect = document.getElementById('resident-select');

const CONNECTION_ERROR = 'Cannot reach the server. Check that it is running (npm start), then try again.';

const state = {
  view: 'wallet', // 'wallet' or 'admin'
  residentId: null,
  residents: [],
  upgradeTypes: {},
  enrollDraft: { upgrade_type: '', service_zip: '' }, // Unsent form input, kept across redraws.
  loadSequence: 0 // Lets a response that arrives too late be ignored.
};

// ---------- Helpers ----------

// Creates an element. Children are added as text nodes, so stored text is never read as HTML.
function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) continue;
    if (name === 'class') node.className = value;
    else node.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

function formatGc(amount) {
  return Number(amount).toLocaleString('en-US');
}

function formatDate(isoText) {
  return new Date(isoText).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}

// status is the HTTP status, or 0 when no response arrived. field names the input that failed validation.
class ApiError extends Error {
  constructor(message, status, field) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

// Shared request helper. fetch only rejects when no response arrives, so response.ok is checked as well.
async function api(path, options = {}) {
  const request = { method: options.method || 'GET', headers: {} };
  if (options.body !== undefined) {
    request.headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(options.body);
  }
  let response;
  try {
    response = await fetch(path, request);
  } catch {
    throw new ApiError(CONNECTION_ERROR, 0);
  }
  let data = null;
  try {
    data = await response.json();
  } catch { /* A missing JSON body is reported below. */ }
  if (!response.ok) {
    throw new ApiError(data?.error || `The server returned an error (HTTP ${response.status}).`, response.status, data?.field);
  }
  if (data === null) throw new ApiError('The server sent an unexpected response.', response.status);
  return data;
}

function clearNotice() {
  noticeBox.hidden = true;
  noticeBox.replaceChildren();
}

function showNotice(text, kind = 'success') {
  const dismiss = h('button', { type: 'button', 'aria-label': 'Dismiss message' }, '×');
  dismiss.addEventListener('click', clearNotice);
  noticeBox.dataset.kind = kind;
  noticeBox.replaceChildren(h('span', {}, text), dismiss);
  noticeBox.hidden = false;
}

// Runs one request for a button: disables it while pending, shows any error, then restores it.
// Returns the error when the action failed, otherwise undefined.
async function runAction(button, pendingLabel, action) {
  const label = button.textContent;
  button.disabled = true;
  if (pendingLabel) button.textContent = pendingLabel;
  clearNotice();
  try {
    await action();
    return undefined;
  } catch (err) {
    showNotice(err.message, 'error');
    return err;
  } finally {
    // After a successful action the view is redrawn, so the old button is no longer on the page.
    if (button.isConnected) {
      button.disabled = false;
      button.textContent = label;
    }
  }
}

function sectionIntro(title, text) {
  return h('div', { class: 'section-intro' }, h('div', {}, h('h2', {}, title), h('p', {}, text)));
}

// ---------- Routing: #/wallet/demo-001 or #/admin/demo-001 ----------

function readRoute() {
  const [, view, residentId] = location.hash.split('/');
  state.view = view === 'admin' ? 'admin' : 'wallet';
  if (residentId && residentId !== state.residentId) {
    state.residentId = decodeURIComponent(residentId);
    state.enrollDraft = { upgrade_type: '', service_zip: '' };
  }
}

function updateNavigation() {
  for (const link of document.querySelectorAll('.top-nav a')) {
    const view = link.dataset.view;
    link.href = `#/${view}/${encodeURIComponent(state.residentId)}`;
    if (view === state.view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  residentSelect.value = state.residents.some((resident) => resident.id === state.residentId) ? state.residentId : '';
}

// Loads the current view from the API and redraws it.
async function loadView() {
  const sequence = ++state.loadSequence;
  updateNavigation();
  viewRoot.setAttribute('aria-busy', 'true');
  try {
    let content;
    if (state.view === 'admin') {
      const [overview, ledger] = await Promise.all([api('/api/admin/overview'), api('/api/admin/ledger')]);
      content = renderAdmin(overview, ledger.transactions);
    } else {
      content = renderWallet(await api(`/api/residents/${encodeURIComponent(state.residentId)}/dashboard`));
    }
    if (sequence === state.loadSequence) viewRoot.replaceChildren(...content);
  } catch (err) {
    if (sequence === state.loadSequence) viewRoot.replaceChildren(renderLoadError(err, loadView));
  } finally {
    if (sequence === state.loadSequence) viewRoot.removeAttribute('aria-busy');
  }
}

function renderLoadError(err, retry) {
  const button = h('button', { class: 'button secondary', type: 'button' }, 'Try again');
  button.addEventListener('click', retry);
  const notFound = err.status === 404;
  return h('div', { class: 'empty-state', role: 'alert' },
    h('strong', {}, notFound ? 'Record not found' : 'This page could not be loaded'),
    h('p', {}, notFound ? `${err.message}. Choose a resident from the "Viewing as" list.` : err.message),
    notFound ? null : button);
}

// ---------- Resident Wallet ----------

function renderWallet(dashboard) {
  const { resident, program, wallet } = dashboard;
  return [
    h('section', { class: 'hero' },
      h('div', {},
        h('p', { class: 'eyebrow' }, `Resident wallet · ${program.name}`),
        h('h1', {}, 'Your ', h('em', {}, 'Green Wallet')),
        h('p', {}, `Earn ${formatGc(program.issue_credits)} Green Credits (GC) after your application is approved and ` +
          'your installation is confirmed. Redeem them for rewards from fictional local partners.')),
      h('div', { class: 'credit-card' },
        h('span', { class: 'card-brand' }, 'greenwallet'),
        h('div', {},
          h('span', { class: 'card-label' }, 'Available Green Credits'),
          h('span', { class: 'card-balance' }, formatGc(wallet.balance_gc), h('span', {}, 'GC'))),
        h('span', { class: 'card-holder' }, resident.name))),
    sectionIntro('Your progress at a glance', `${resident.name} · ${resident.address}`),
    h('div', { class: 'wallet-grid' },
      h('div', { class: 'column' }, renderJourney(dashboard), renderHistory(dashboard.ledger)),
      h('div', { class: 'column' }, renderBalance(wallet), renderRules(program))),
    sectionIntro('Rewards', 'Choose a reward. The server checks the wallet balance before it records a redemption.'),
    renderOffers(dashboard)
  ];
}

function renderJourney({ resident, program, enrollment }) {
  const steps = [
    ['Enroll', Boolean(enrollment)],
    ['Approval', Boolean(enrollment?.application_approved)],
    ['Installation', Boolean(enrollment?.installation_confirmed)],
    ['Reward', Boolean(enrollment?.credits_issued)]
  ];
  const currentIndex = steps.findIndex(([, done]) => !done);
  const credits = `${formatGc(program.issue_credits)} GC`;

  let status;
  if (!enrollment) {
    status = ['Ready to enroll', 'Submit the application below to begin.', 'Not enrolled', false];
  } else if (enrollment.credits_issued) {
    status = ['Credits issued', `${credits} were added to this wallet for the verified installation.`, 'Rewarded', true];
  } else if (enrollment.verified) {
    status = ['Both checks complete', `The coordinator can now issue ${credits}.`, 'Verified', true];
  } else if (enrollment.application_approved) {
    status = ['Application approved', 'Waiting for the coordinator to confirm the installation.', 'Approved', false];
  } else if (enrollment.installation_confirmed) {
    status = ['Installation confirmed', 'Waiting for the coordinator to approve the application.', 'In review', false];
  } else {
    status = ['Application submitted', 'Waiting for the coordinator to review the application.', 'In review', false];
  }
  const [statusTitle, statusText, chipText, chipGreen] = status;

  return h('section', { class: 'panel' },
    h('h3', {}, program.name),
    h('p', { class: 'panel-note' }, enrollment
      ? `${enrollment.upgrade_label} · ZIP ${enrollment.service_zip} · submitted ${formatDate(enrollment.submitted_at)}`
      : `Earn ${credits} once, after both verification checks are complete.`),
    h('ol', { class: 'journey-steps' }, steps.map(([label, done], index) =>
      h('li', { class: `journey-step${done ? ' complete' : ''}${index === currentIndex ? ' current' : ''}` },
        h('span', { class: 'step-circle' }, done ? '✓' : String(index + 1)), label))),
    h('div', { class: 'status-box' },
      h('div', {}, h('strong', {}, statusTitle), h('p', {}, statusText)),
      h('span', { class: `chip${chipGreen ? ' green' : ''}` }, chipText)),
    enrollment ? null : renderEnrollmentForm(resident));
}

// The form sends whatever was entered. The server validates it and names the field that failed.
function renderEnrollmentForm(resident) {
  const upgradeSelect = h('select', { id: 'upgrade-type', name: 'upgrade_type', 'aria-describedby': 'upgrade-type-error' },
    h('option', { value: '' }, 'Choose an upgrade'),
    Object.entries(state.upgradeTypes).map(([value, label]) => h('option', { value }, label)));
  upgradeSelect.value = state.enrollDraft.upgrade_type;
  const zipInput = h('input', {
    id: 'service-zip', name: 'service_zip', type: 'text', inputmode: 'numeric', autocomplete: 'off',
    placeholder: 'For example: 32801', 'aria-describedby': 'service-zip-help service-zip-error'
  });
  zipInput.value = state.enrollDraft.service_zip;
  const errors = {
    upgrade_type: h('p', { class: 'field-error', id: 'upgrade-type-error' }),
    service_zip: h('p', { class: 'field-error', id: 'service-zip-error' })
  };
  const inputs = { upgrade_type: upgradeSelect, service_zip: zipInput };
  const submit = h('button', { class: 'button', type: 'submit' }, 'Submit application');
  const form = h('form', { class: 'enroll-form', novalidate: true },
    h('div', { class: 'form-field' },
      h('label', { for: 'upgrade-type' }, 'Upgrade type (required)'), upgradeSelect, errors.upgrade_type),
    h('div', { class: 'form-field' },
      h('label', { for: 'service-zip' }, 'Service ZIP code (required)'), zipInput,
      h('p', { class: 'hint', id: 'service-zip-help' }, 'Five digits in the program area, 32801 to 32899.'),
      errors.service_zip),
    h('div', { class: 'form-actions' }, submit));

  form.addEventListener('input', () => {
    state.enrollDraft = { upgrade_type: upgradeSelect.value, service_zip: zipInput.value };
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    for (const field of Object.keys(inputs)) {
      inputs[field].removeAttribute('aria-invalid');
      errors[field].textContent = '';
    }
    const failure = await runAction(submit, 'Submitting…', async () => {
      await api(`/api/residents/${encodeURIComponent(resident.id)}/enrollment`, {
        method: 'POST',
        body: { upgrade_type: upgradeSelect.value, service_zip: zipInput.value }
      });
      state.enrollDraft = { upgrade_type: '', service_zip: '' };
      await loadView();
      showNotice('Application submitted. A coordinator can now review it in Program Admin.');
    });
    // A rejected submission keeps its inputs, and the message appears beside the field that failed.
    if (failure && inputs[failure.field]) {
      inputs[failure.field].setAttribute('aria-invalid', 'true');
      errors[failure.field].textContent = failure.message;
      inputs[failure.field].focus();
    }
  });
  return form;
}

function renderBalance(wallet) {
  return h('section', { class: 'balance-panel' },
    h('p', { class: 'eyebrow' }, 'Your wallet'),
    h('span', { class: 'balance-label' }, 'Available Green Credits'),
    h('div', { class: 'balance-number', id: 'wallet-balance' }, formatGc(wallet.balance_gc), h('span', {}, 'GC')),
    h('dl', { class: 'balance-breakdown' },
      h('div', {}, h('dt', {}, 'Total earned'), h('dd', { id: 'wallet-issued' }, `${formatGc(wallet.issued_gc)} GC`)),
      h('div', {}, h('dt', {}, 'Total redeemed'), h('dd', { id: 'wallet-redeemed' }, `${formatGc(wallet.redeemed_gc)} GC`))),
    h('p', { class: 'balance-formula' },
      `Balance = earned − redeemed = ${formatGc(wallet.issued_gc)} − ${formatGc(wallet.redeemed_gc)} = ` +
      `${formatGc(wallet.balance_gc)} GC, calculated from the ledger entries.`));
}

function renderRules(program) {
  return h('section', { class: 'panel' },
    h('h3', {}, 'How credits work'),
    h('p', { class: 'panel-note' },
      `One verified installation earns ${formatGc(program.issue_credits)} GC, once. Both the application approval and ` +
      'the installation confirmation are required. Green Credits are whole numbers and have no cash value.'));
}

function renderHistory(ledger) {
  const body = ledger.length === 0
    ? h('div', { class: 'empty-state' }, h('strong', {}, 'No credit activity yet'),
        'Credits earned and rewards redeemed will appear here.')
    : h('div', { class: 'table-wrap' }, h('table', { id: 'wallet-ledger' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'Date'), h('th', {}, 'Activity'),
          h('th', { class: 'amount' }, 'Amount'), h('th', { class: 'amount' }, 'Balance after'))),
        h('tbody', {}, ledger.map((entry) => h('tr', {},
          h('td', {}, formatDate(entry.created_at)),
          h('td', {}, entry.description),
          h('td', { class: `amount ${entry.signed_amount > 0 ? 'positive' : 'negative'}` },
            `${entry.signed_amount > 0 ? '+' : '−'}${formatGc(Math.abs(entry.signed_amount))} GC`),
          h('td', { class: 'amount' }, `${formatGc(entry.balance_after)} GC`))))));
  return h('section', { class: 'panel' },
    h('h3', {}, 'Credit history'),
    h('p', { class: 'panel-note' }, 'Every issue and redemption is one ledger entry. Newest first.'),
    body);
}

function renderOffers({ resident, wallet, offers }) {
  if (offers.length === 0) {
    return h('div', { class: 'empty-state' }, h('strong', {}, 'No rewards are available'), 'Check again later.');
  }
  return h('div', { class: 'offer-grid' }, offers.map((offer) => {
    const shortBy = offer.cost_gc - wallet.balance_gc;
    const button = h('button', { class: 'button', type: 'button', 'data-offer': offer.id }, 'Redeem');
    button.addEventListener('click', () => runAction(button, 'Redeeming…', async () => {
      const result = await api(`/api/residents/${encodeURIComponent(resident.id)}/redemptions`, {
        method: 'POST',
        body: { offer_id: offer.id }
      });
      await loadView();
      showNotice(`${result.message}. New balance: ${formatGc(result.balance_gc)} GC.`);
    }));
    return h('article', { class: 'panel offer-card' },
      h('span', { class: 'offer-partner' }, offer.partner_name),
      h('h3', {}, offer.title),
      h('p', {}, offer.description),
      h('div', { class: 'offer-bottom' },
        h('span', { class: 'offer-cost' }, formatGc(offer.cost_gc), h('span', {}, 'GC')), button),
      h('p', { class: 'offer-hint' }, shortBy > 0
        ? `This wallet needs ${formatGc(shortBy)} more GC.`
        : 'This wallet has enough GC.'));
  }));
}

// ---------- Program Admin ----------

function renderAdmin(overview, transactions) {
  const { program, snapshot, enrollments } = overview;
  const stat = (id, label, value, note) => h('div', { class: 'stat-card' },
    h('span', {}, label), h('strong', { id }, value), h('small', {}, note));

  const records = enrollments.length === 0
    ? h('div', { class: 'empty-state' }, h('strong', {}, 'No enrollments yet'),
        'An enrollment appears here after a resident submits an application.')
    : h('div', { class: 'records-list' }, enrollments.map((row) => renderRecord(row, program)));

  const exportLink = h('a', { class: 'button secondary', href: '/api/admin/ledger.csv', download: true }, 'Download CSV');
  const ledger = transactions.length === 0
    ? h('div', { class: 'empty-state' }, h('strong', {}, 'The ledger is empty'),
        'Entries appear after credits are issued or redeemed.')
    : h('div', { class: 'table-wrap' }, h('table', { id: 'program-ledger' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'Entry'), h('th', {}, 'Date'), h('th', {}, 'Resident'),
          h('th', {}, 'Type'), h('th', {}, 'Description'), h('th', { class: 'amount' }, 'Amount'))),
        h('tbody', {}, transactions.map((entry) => h('tr', {},
          h('td', {}, `#${entry.id}`),
          h('td', {}, formatDate(entry.created_at)),
          h('td', {}, entry.resident_name),
          h('td', {}, entry.kind),
          h('td', {}, entry.description),
          h('td', { class: `amount ${entry.signed_amount > 0 ? 'positive' : 'negative'}` },
            `${entry.signed_amount > 0 ? '+' : '−'}${formatGc(Math.abs(entry.signed_amount))} GC`))))));

  return [
    h('section', { class: 'admin-hero' },
      h('p', { class: 'eyebrow' }, `Coordinator view · ${program.name}`),
      h('h1', {}, 'Program ', h('em', {}, 'administration')),
      h('p', {}, 'Review enrollments, set the two verification checks, issue credits once for each verified ' +
        'installation, and watch the program totals. All records are fictional.')),
    sectionIntro('Program snapshot', 'Calculated from the ledger each time this page loads.'),
    h('div', { class: 'stats-grid' },
      stat('stat-participants', 'Participants', formatGc(snapshot.participants), 'Enrolled residents'),
      stat('stat-verified', 'Verified events', formatGc(snapshot.verified_events), 'Both checks complete'),
      stat('stat-issued', 'Credits issued', `${formatGc(snapshot.credits_issued)} GC`, 'Sum of ISSUE entries'),
      stat('stat-redeemed', 'Credits redeemed', `${formatGc(snapshot.credits_redeemed)} GC`, 'Sum of REDEEM entries'),
      stat('stat-outstanding', 'Outstanding', `${formatGc(snapshot.outstanding_credits)} GC`, 'Issued − redeemed')),
    h('p', { class: 'formula-note', id: 'snapshot-formula' },
      `Outstanding = issued − redeemed = ${formatGc(snapshot.credits_issued)} − ${formatGc(snapshot.credits_redeemed)} = ` +
      `${formatGc(snapshot.outstanding_credits)} GC.`),
    sectionIntro('Enrollment verification',
      `Set each check separately. Issuing adds ${formatGc(program.issue_credits)} GC once, and only when both checks are on.`),
    records,
    h('div', { class: 'section-intro' },
      h('div', {}, h('h2', {}, 'Program ledger'), h('p', {}, 'Every issue and redemption, newest first.')),
      exportLink),
    h('section', { class: 'panel' }, ledger)
  ];
}

function renderRecord(row, program) {
  const stateText = row.credits_issued ? 'Credits issued' : (row.verified ? 'Ready to issue' : 'Needs both checks');
  const issue = h('button', { class: 'button', type: 'button', disabled: row.credits_issued, 'data-issue': row.id },
    row.credits_issued ? 'Issued' : `Issue +${formatGc(program.issue_credits)} GC`);
  // The button stays enabled before both checks are on: the server decides, and its answer is shown.
  issue.addEventListener('click', () => runAction(issue, 'Issuing…', async () => {
    const result = await api(`/api/admin/enrollments/${row.id}/issue`, { method: 'POST' });
    await loadView();
    showNotice(`${result.message} for ${row.resident_name}. Wallet balance: ${formatGc(result.balance_gc)} GC.`);
  }));

  return h('article', { class: 'record-card', 'data-enrollment': row.id },
    h('div', { class: 'record-identity' },
      h('span', { class: 'record-avatar', 'aria-hidden': 'true' }, row.resident_name.slice(-2)),
      h('div', {},
        h('strong', {}, row.resident_name),
        h('span', {}, `${row.upgrade_label} · ZIP ${row.service_zip}`),
        h('a', { href: `#/wallet/${encodeURIComponent(row.resident_id)}` }, 'View wallet'))),
    h('div', { class: 'record-checks' },
      renderCheck(row, 'application_approved', 'Application approved', 'Approval removed'),
      renderCheck(row, 'installation_confirmed', 'Installation confirmed', 'Installation confirmation removed')),
    h('div', { class: 'record-action' },
      h('span', { class: `record-state${row.credits_issued || row.verified ? ' done' : ''}` }, stateText), issue));
}

function renderCheck(row, field, label, offMessage) {
  const isOn = row[field];
  const toggle = h('button', {
    class: 'toggle', type: 'button', role: 'switch', 'aria-checked': String(isOn), 'data-field': field,
    'aria-label': `${label}: ${row.resident_name}`,
    disabled: row.credits_issued,
    title: row.credits_issued ? 'Locked because credits were issued' : null
  });
  toggle.addEventListener('click', () => runAction(toggle, null, async () => {
    await api(`/api/admin/enrollments/${row.id}/mock-record`, { method: 'PATCH', body: { [field]: !isOn } });
    await loadView();
    showNotice(`${isOn ? offMessage : label} for ${row.resident_name}.`);
  }));
  return h('span', { class: 'check' }, toggle, label);
}

// ---------- Start ----------

async function start() {
  try {
    const data = await api('/api/residents');
    state.residents = data.residents;
    state.upgradeTypes = data.upgrade_types;
  } catch (err) {
    viewRoot.replaceChildren(renderLoadError(err, start));
    return;
  }
  residentSelect.replaceChildren(
    h('option', { value: '', disabled: true }, 'Unknown resident'),
    ...state.residents.map((resident) => h('option', { value: resident.id }, resident.name)));
  readRoute();
  if (!state.residentId) state.residentId = state.residents[0]?.id ?? null;
  if (!state.residentId) {
    viewRoot.replaceChildren(h('div', { class: 'empty-state' }, h('strong', {}, 'No residents found'),
      'Restore the sample data with: npm run db:reset'));
    return;
  }
  await loadView();
}

window.addEventListener('hashchange', () => {
  clearNotice();
  readRoute();
  loadView();
});
residentSelect.addEventListener('change', () => {
  location.hash = `#/wallet/${encodeURIComponent(residentSelect.value)}`;
});

start();
