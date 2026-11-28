// The account page's HelloMiles tab (migrations/030, api/me/miles.js): the
// balance and what it is worth, and every row of the history, newest first.
// Loaded when the page opens (which also adds anything earned and not given
// yet) and again whenever the tab is opened.

import { t as translate, getLocale, onChange } from '../assets/i18n/i18n.js';
import { api } from './api.js';
import { createElement, errorText, formatDate } from './ui.js';
import { formatMoney } from './format.js';

const byId = (id) => document.getElementById(id);
let data = null;

function number(value) {
  return new Intl.NumberFormat(getLocale()).format(value);
}

function rowText(row) {
  let title = translate('miles.event-gone');
  if (row.event) {
    title = row.event.title;
  }
  return translate(`miles.kind.${row.kind}`, { event: title });
}

function historyRow(row) {
  let sign = '';
  if (row.amount > 0) {
    sign = '+';
  }
  let amountClass = 'miles-amount';
  if (row.amount < 0) {
    amountClass = 'miles-amount is-spent';
  }
  return createElement('li', { class: 'miles-row' }, [
    createElement('span', { class: 'miles-what' }, [
      createElement('span', { text: rowText(row) }),
      createElement('span', { class: 'muted small', text: formatDate(row.at) }),
    ]),
    createElement('strong', { class: amountClass, text: `${sign}${number(row.amount)}` }),
  ]);
}

function render() {
  if (!data) {
    return;
  }
  byId('milesBalance').textContent = translate('miles.balance', { miles: number(data.balance) });
  byId('milesWorth').textContent = translate('miles.worth', { value: formatMoney(data.balance * data.mileSgd, 'SGD') });
  byId('milesHistory').replaceChildren(...data.history.map(historyRow));
  byId('milesEmpty').hidden = data.history.length > 0;
}

async function load() {
  byId('milesError').textContent = '';
  try {
    data = await api('/api/me/miles');
    render();
  } catch (error) {
    byId('milesError').textContent = errorText(error);
  }
}

export function startAccountMiles() {
  load();
  byId('tab-miles').addEventListener('click', load);
  onChange(render);
}
