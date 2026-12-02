// Sign in: password, then the second factor when the account has one. Staff
// must have one (set up on gftv.asia); for public accounts it is optional,
// and the server answers step "done" straight after the password.
//
// An emailed sign-in link (migrations/028) lands here as /login#email=<token>:
// the token is taken out of the address at once and sent to the server,
// which signs in only the browser that asked for the email.

import { session } from '../app.js';
import { t as translate, onChange } from '../../assets/i18n/i18n.js';
import { post } from '../api.js';
import { withBusy, toast, showEmailResting, restOnQuotaError } from '../ui.js';
import { passkeysSupported, usePasskey, passkeyErrorCode } from '../passkeys.js';
import { humanCheck } from '../turnstile.js';

const byId = (id) => document.getElementById(id);
let challenge = null;
let method = null;
const check = humanCheck(byId('humanCheck'));

// Only a path on this site, so ?next= cannot send anyone elsewhere.
function nextPath() {
  let next = new URLSearchParams(location.search).get('next');
  if (!next) {
    next = '';
  }
  if (/^\/(?!\/)[A-Za-z0-9/_\-.?=&%]*$/.test(next) && !next.startsWith('/login')) {
    return next;
  }
  return '/';
}

session.then((currentSession) => {
  if (currentSession.signedIn) {
    location.replace(nextPath());
  }
});

function show(step) {
  for (const id of ['stepPassword', 'stepFactor']) {
    byId(id).hidden = id !== step;
  }
  const heading = document.querySelector(`#${step} h1`);
  if (heading && step !== 'stepPassword') {
    heading.tabIndex = -1;
    heading.focus();
  }
}

function startOver(message) {
  challenge = null;
  show('stepPassword');
  let errorMessage = message;
  if (!errorMessage) {
    errorMessage = '';
  }
  byId('passwordError').textContent = errorMessage;
  byId('password').focus();
}

function handleExpiry(error) {
  if (error.code === 'challenge_expired') {
    startOver(translate('error.challenge_expired'));
  }
}

// ---------------------------------------------------------------------------
// Step one: the password
// ---------------------------------------------------------------------------

byId('passwordForm').addEventListener('submit', (event) => {
  event.preventDefault();
  withBusy(byId('passwordSubmit'), byId('passwordError'), async () => {
    try {
      const data = await post('/api/auth/login', {
        identifier: byId('identifier').value,
        password: byId('password').value,
        ...(await check.fields()),
      });
      challenge = data.challenge;
      byId('password').value = '';
      if (data.step === 'done') {
        signedIn();
      } else {
        showFactors(data.methods, data.emailQuota);
      }
    } finally {
      check.reset();
    }
  });
});

// ---------------------------------------------------------------------------
// Step two: the second factor
// ---------------------------------------------------------------------------

const HELP_KEYS = { totp: 'login.help-totp', passkey: 'login.help-passkey', telegram: 'login.help-telegram', email: 'login.help-email', backup: 'login.help-backup' };

// Shows the second step with a button for each method this account has (a
// passkey only where the browser supports them), and picks the first of
// authenticator, passkey, Telegram, email, backup code. emailQuota: whether
// email is resting (Resend's quota used up), which greys out its button.
function showFactors(methods, emailQuota) {
  showEmailResting(byId('emailSend'), byId('emailRestingNote'), emailQuota);
  let passkeyUsable = methods.passkey;
  if (passkeyUsable) {
    passkeyUsable = passkeysSupported();
  }
  const usable = {
    totp: methods.totp,
    passkey: passkeyUsable,
    telegram: methods.telegram,
    email: methods.emailCodes === true,
    backup: methods.backup,
  };
  document.querySelectorAll('#methodPicker [data-method]').forEach((button) => {
    button.hidden = !usable[button.dataset.method];
  });
  show('stepFactor');
  // Picking Telegram or email sends nothing by itself: the code goes out only
  // when "Send me a code" or "Email me a code" is pressed.
  let firstMethod = 'backup';
  if (usable.totp) {
    firstMethod = 'totp';
  } else if (usable.passkey) {
    firstMethod = 'passkey';
  } else if (usable.telegram) {
    firstMethod = 'telegram';
  } else if (usable.email) {
    firstMethod = 'email';
  }
  pick(firstMethod);
}

// Switches the second step to one method: presses its button, sets the help
// line, and shapes the code field for it (six digits for the authenticator,
// Telegram and email, up to 16 characters for a backup code, none for a
// passkey).
function pick(name) {
  method = name;
  document.querySelectorAll('#methodPicker [data-method]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.method === name));
  });
  byId('codeHelp').textContent = translate(HELP_KEYS[name]);
  const codeInput = byId('code');
  codeInput.value = '';
  byId('codeError').textContent = '';
  let numeric = false;
  if (name === 'totp' || name === 'telegram' || name === 'email') {
    numeric = true;
  }
  if (numeric) {
    codeInput.inputMode = 'numeric';
    codeInput.maxLength = 6;
  } else {
    codeInput.inputMode = 'text';
    codeInput.maxLength = 16;
  }
  codeInput.classList.toggle('code-input', numeric);
  let labelKey = 'field.code';
  if (name === 'backup') {
    labelKey = 'field.backup-code';
  } else if (name === 'telegram') {
    labelKey = 'field.telegram-code';
  } else if (name === 'email') {
    labelKey = 'field.email-code';
  }
  byId('codeLabel').textContent = translate(labelKey);
  byId('codeField').hidden = name === 'passkey';
  byId('codeSubmitRow').hidden = name === 'passkey';
  byId('passkeyRow').hidden = name !== 'passkey';
  byId('telegramSendRow').hidden = name !== 'telegram';
  byId('emailSendRow').hidden = name !== 'email';
}

document.querySelectorAll('#methodPicker [data-method]').forEach((button) => {
  button.addEventListener('click', () => pick(button.dataset.method));
});

function signedIn() {
  location.replace(nextPath());
}

byId('codeForm').addEventListener('submit', (event) => {
  event.preventDefault();
  withBusy(byId('codeSubmit'), byId('codeError'), async () => {
    try {
      await post('/api/auth/verify', { challenge, method, code: byId('code').value });
      signedIn();
    } catch (error) {
      handleExpiry(error);
      throw error;
    }
  });
});

byId('telegramSend').addEventListener('click', () => {
  withBusy(byId('telegramSend'), byId('codeError'), async () => {
    try {
      await post('/api/auth/verify', { challenge, method: 'telegram-send' });
    } catch (error) {
      handleExpiry(error);
      throw error;
    }
    toast(translate('telegram.sent'));
    byId('code').focus();
  });
});

byId('emailSend').addEventListener('click', () => {
  withBusy(byId('emailSend'), byId('codeError'), async () => {
    try {
      await post('/api/auth/verify', { challenge, method: 'email-send' });
    } catch (error) {
      if (restOnQuotaError(error, byId('emailSend'), byId('emailRestingNote'))) {
        return;
      }
      handleExpiry(error);
      throw error;
    }
    toast(translate('email.sent'));
    byId('code').focus();
  });
});

// /login#email=<token>: the emailed link. The token leaves the address
// before anything else, so it is not kept in the history or bookmarked.
function emailLinkToken() {
  const match = /^#email=([A-Za-z0-9_-]{32,64})$/.exec(location.hash);
  if (!match) {
    return null;
  }
  history.replaceState(null, '', location.pathname + location.search);
  return match[1];
}

const linkFromEmail = emailLinkToken();
if (linkFromEmail) {
  const box = byId('passwordError');
  withBusy(byId('passwordSubmit'), box, async () => {
    // A plain note while it works; an error shows as one.
    box.classList.remove('danger');
    box.textContent = translate('login.email-link-busy');
    try {
      await post('/api/auth/verify', { method: 'email-link', link: linkFromEmail });
    } catch (error) {
      box.classList.add('danger');
      throw error;
    }
    signedIn();
  });
}

byId('passkeyUse').addEventListener('click', () => {
  withBusy(byId('passkeyUse'), byId('codeError'), async () => {
    try {
      const { options } = await post('/api/auth/verify', { challenge, method: 'passkey-options' });
      let response;
      try {
        response = await usePasskey(options);
      } catch (cause) {
        throw Object.assign(new Error('passkey'), { code: passkeyErrorCode(cause) });
      }
      await post('/api/auth/verify', { challenge, method: 'passkey', response });
      signedIn();
    } catch (error) {
      handleExpiry(error);
      throw error;
    }
  });
});

byId('startOver').addEventListener('click', () => startOver());

onChange(() => {
  if (method && !byId('stepFactor').hidden) {
    pick(method);
  }
});
