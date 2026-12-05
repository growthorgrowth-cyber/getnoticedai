/*
 * Load this external script with defer before the Command React module.
 * Required: window.GNA_COMMAND_APPLICATION_ENDPOINT = a verified public HTTPS URL.
 * Optional: window.GNA_COMMAND_APPLICATION_CONFIG = {
 *   acceptEmptyJson: false, // Set true ONLY for a verified endpoint returning {} on acceptance.
 *   successField: '',      // Otherwise require this top-level field to be boolean true.
 *   successStatus: '',     // Exact verified live queue receipt, never a test-mode receipt.
 *   requireReceiptId: false,
 *   timeoutMs: 15000        // Clamped to 1000–30000 ms.
 * };
 * Default response contract: HTTP 2xx and {success:true} or {accepted:true}.
 * Never embed CRM credentials here. The configured workflow saves accepted queue requests.
 * Unchanged retries reuse submission_id, but server-side deduplication is not implemented.
 * No automatic retry: a timeout may occur after acceptance, so applicants should check first.
 */
(function () {
  'use strict';

  var SELECTOR = '#root .application-form';
  var DEMO_NOTE = 'Demo only. No information is transmitted or stored from this preview.';
  var PRIVACY_NOTE = 'Your information is used to review your business and market. Submission does not reserve a territory or charge your card.';
  var UNAVAILABLE = 'Applications are temporarily unavailable. Nothing has been sent. Please email eric@getnoticedai.com with any questions.';
  var UNCONFIRMED = 'We could not confirm receipt of your application. Your entries are still here. Please try again or email eric@getnoticedai.com before submitting again if you are unsure.';
  var LIMITS = {
    name: 120, email: 254, company: 200, website: 2048, industry: 100,
    market: 200, revenue: 100, jobValue: 80, opportunities: 10, crm: 100,
    followUpOwner: 100, pain: 4000, phone: 40,
    keyword_1: 120, keyword_2: 120, keyword_3: 120
  };
  var REQUIRED = ['name', 'email', 'company', 'website', 'industry', 'market',
    'revenue', 'jobValue', 'opportunities', 'crm', 'followUpOwner', 'pain', 'readiness'];
  var forms = new WeakMap();
  var ownValidation = new WeakSet();
  var pending = false;
  var received = false;
  var attempt = null;
  var nextFormId = 0;

  function settings() {
    var config = window.GNA_COMMAND_APPLICATION_CONFIG || {};
    var endpoint = window.GNA_COMMAND_APPLICATION_ENDPOINT;
    var url = null;
    try {
      if (typeof endpoint === 'string' && endpoint.trim() && endpoint.length <= 4096) {
        url = new URL(endpoint.trim());
        if (url.protocol !== 'https:' || url.username || url.password || url.hash) url = null;
      }
    } catch (_) { /* An absent or malformed endpoint must never reach the demo handler. */ }
    var timeout = Number(config.timeoutMs);
    return {
      endpoint: url ? url.href : '',
      acceptEmptyJson: config.acceptEmptyJson === true,
      successField: typeof config.successField === 'string' ? config.successField.slice(0, 64) : '',
      successStatus: typeof config.successStatus === 'string' ? config.successStatus.slice(0, 200) : '',
      requireReceiptId: config.requireReceiptId === true,
      timeoutMs: Number.isFinite(timeout) ? Math.max(1000, Math.min(30000, timeout)) : 15000
    };
  }

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function status(form, message, error, focus) {
    var state = forms.get(form);
    if (!state || state.received) return;
    var node = state.status;
    if (!form.contains(node)) form.appendChild(node);
    var role = error ? 'alert' : 'status';
    if (node.getAttribute('role') !== role) node.setAttribute('role', role);
    var live = error ? 'assertive' : 'polite';
    if (node.getAttribute('aria-live') !== live) node.setAttribute('aria-live', live);
    if (node.textContent !== message) node.textContent = message;
    node.hidden = !message;
    if (focus) node.focus();
  }

  function submitButtons(form, disabled) {
    form.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])').forEach(function (button) {
      button.disabled = disabled;
    });
    if (form.getAttribute('aria-busy') !== String(pending)) {
      form.setAttribute('aria-busy', String(pending));
    }
  }

  function privacy(form, configured) {
    var note = form.querySelector('.form-note');
    if (!configured || !note || note.textContent !== DEMO_NOTE) return;
    note.textContent = PRIVACY_NOTE + ' ';
    var link = element('a', '', 'Privacy policy');
    link.href = '/privacy.html';
    note.appendChild(link);
    // Override the preview's very faint 9px note without modifying the stylesheet.
    note.style.color = '#0d2828';
    note.style.fontSize = '12px';
    note.style.lineHeight = '1.6';
  }

  function showReceived(form) {
    var state = forms.get(form);
    if (!state || state.received) return;
    state.received = true;
    form.textContent = '';
    form.classList.add('application-success');
    form.setAttribute('aria-busy', 'false');
    var icon = element('span', 'success-icon', '\u2713');
    icon.setAttribute('aria-hidden', 'true');
    var heading = element('h3', '', 'Application received. Awaiting market approval.');
    heading.id = state.id + '-received';
    heading.tabIndex = -1;
    var describedBy = (form.getAttribute('aria-describedby') || '').split(/\s+/).filter(function (id) {
      return id && id !== state.status.id;
    }).join(' ');
    if (describedBy) form.setAttribute('aria-describedby', describedBy);
    else form.removeAttribute('aria-describedby');
    form.setAttribute('aria-labelledby', heading.id);
    form.appendChild(icon);
    form.appendChild(element('p', 'kicker', 'Submitted for review'));
    form.appendChild(heading);
    form.appendChild(element('p', '', 'We will review your business economics and market. Your submission does not approve or reserve a territory, begin implementation, or charge your card.'));
    var link = element('a', 'text-button', 'Have a question? Email Eric');
    link.href = 'mailto:eric@getnoticedai.com';
    form.appendChild(link);
    var confirmation = element('p', '', 'Your application has been received for review. Market approval is still pending.');
    confirmation.setAttribute('role', 'status');
    confirmation.setAttribute('aria-live', 'polite');
    confirmation.setAttribute('aria-atomic', 'true');
    form.appendChild(confirmation);
    heading.focus();
  }

  function install(form) {
    if (!forms.has(form)) {
      var id = 'gna-command-application-' + (++nextFormId);
      var node = element('p', '', '');
      node.id = id + '-status';
      node.tabIndex = -1;
      node.setAttribute('role', 'status');
      node.setAttribute('aria-live', 'polite');
      node.setAttribute('aria-atomic', 'true');
      node.style.color = '#0d2828';
      node.style.fontSize = '14px';
      node.style.lineHeight = '1.6';
      forms.set(form, { id: id, status: node, received: false });
      var describedBy = form.getAttribute('aria-describedby') || '';
      form.setAttribute('aria-describedby', (describedBy + ' ' + node.id).trim());
      form.appendChild(node);
      Object.keys(LIMITS).forEach(function (name) {
        var control = form.elements.namedItem(name);
        if (control && (control.tagName === 'TEXTAREA' ||
            (control.tagName === 'INPUT' && control.type !== 'number'))) {
          control.maxLength = LIMITS[name];
        }
      });
      var volume = form.elements.namedItem('opportunities');
      if (volume) { volume.max = '1000000'; volume.step = '1'; }
    }
    if (received) { showReceived(form); return; }
    var config = settings();
    privacy(form, !!config.endpoint);
    submitButtons(form, pending || !config.endpoint);
    if (!config.endpoint) status(form, UNAVAILABLE, true, false);
    else if (pending) status(form, 'Sending your application. Please wait.', false, false);
    else if (forms.get(form).status.textContent === UNAVAILABLE) status(form, '', false, false);
  }

  function refresh() {
    document.querySelectorAll(SELECTOR).forEach(install);
  }

  function invalidate(control, message) {
    control.setCustomValidity(message);
    ownValidation.add(control);
  }

  function values(form) {
    var data = {};
    var missing = REQUIRED.some(function (name) { return !form.elements.namedItem(name); });
    if (missing) throw new Error('form-schema');
    Object.keys(LIMITS).forEach(function (name) {
      var control = form.elements.namedItem(name);
      data[name] = control ? String(control.value).trim() : '';
      if (!control) return;
      if (ownValidation.has(control)) { control.setCustomValidity(''); ownValidation.delete(control); }
      if (control.required && !data[name]) invalidate(control, 'Please complete this field.');
      else if (data[name].length > LIMITS[name]) invalidate(control, 'Please use no more than ' + LIMITS[name] + ' characters.');
    });
    var website = form.elements.namedItem('website');
    if (data.website) {
      try {
        var url = new URL(data.website);
        if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('website');
      } catch (_) { invalidate(website, 'Please enter a valid http:// or https:// website address.'); }
    }
    if (!form.checkValidity()) { form.reportValidity(); return null; }
    data.readiness = form.elements.namedItem('readiness').checked;
    return data;
  }

  function submissionId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'command-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }

  function payload(data, pageUrl) {
    var timestamp = new Date().toISOString();
    var names = data.name.split(/\s+/);
    var utm = {};
    new URL(pageUrl).searchParams.forEach(function (value, key) {
      if (/^utm_[a-z0-9_]{1,40}$/i.test(key) && !Object.prototype.hasOwnProperty.call(utm, key)) {
        utm[key] = value.slice(0, 500);
      }
    });
    var result = Object.assign({}, data, {
      firstname: names[0], first_name: names[0], last_name: names.slice(1).join(' '),
      business_name: data.company, business_category: data.industry, city_state: data.market,
      primaryMarket: data.market, averageValue: data.jobValue, leadVolume: data.opportunities,
      leak: data.pain, source: 'command-application', consent: false, consent_sms: false,
      consent_timestamp: null, submitted_at: timestamp, page_url: pageUrl,
      submission_id: submissionId(), utm: utm
    });
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (key) {
      result[key] = utm[key] || '';
    });
    var fields = [
      ['Your name', 'name'], ['Work email', 'email'], ['Phone (not requested on this form)', 'phone'],
      ['Business name', 'company'], ['Website', 'website'], ['Industry', 'industry'],
      ['Primary market', 'market'], ['Approximate annual revenue', 'revenue'],
      ['Average job, sale, or case value', 'jobValue'], ['New calls, forms, or inquiries per month', 'opportunities'],
      ['Current CRM', 'crm'], ['Follow-up owner', 'followUpOwner'], ['Biggest leak to fix', 'pain'],
      ['Keyword 1 (not requested on this form)', 'keyword_1'],
      ['Keyword 2 (not requested on this form)', 'keyword_2'],
      ['Keyword 3 (not requested on this form)', 'keyword_3']
    ];
    var lines = ['COMMAND APPLICATION'];
    fields.forEach(function (field) { lines.push(field[0] + ': ' + (data[field[1]] || '(not provided)')); });
    lines.push('Investment readiness ($5,000 implementation and $3,500/month): ' + (data.readiness ? 'Yes' : 'No'),
      'Marketing consent: No', 'SMS consent: No', 'Consent timestamp: Not applicable (no consent requested or given)',
      'Source: command-application', 'Page URL: ' + pageUrl, 'Submitted at: ' + timestamp,
      'Submission ID: ' + result.submission_id, 'UTM context: ' + JSON.stringify(utm));
    result.application_summary = lines.join('\n');
    return result;
  }

  function accepted(json, config) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return false;
    // Explicit negative responses always override the empty-object compatibility mode.
    if (json.success === false || json.accepted === false || json.error || json.errors) return false;
    if (config.successField) return Object.prototype.hasOwnProperty.call(json, config.successField) && json[config.successField] === true;
    if (config.successStatus) return json.status === config.successStatus &&
      (!config.requireReceiptId || (typeof json.id === 'string' && json.id.trim().length > 0 && json.id.length <= 128));
    return json.success === true || json.accepted === true ||
      (config.acceptEmptyJson && Object.keys(json).length === 0);
  }

  async function readResponse(response) {
    var limit = 16384;
    if (Number(response.headers.get('content-length')) > limit) throw new Error('response-size');
    if (!response.body || typeof response.body.getReader !== 'function') {
      var text = await response.text();
      if (new TextEncoder().encode(text).length > limit) throw new Error('response-size');
      return JSON.parse(text);
    }
    var reader = response.body.getReader();
    var decoder = new TextDecoder();
    var total = 0;
    var body = '';
    try {
      while (true) {
        var chunk = await reader.read();
        if (chunk.done) break;
        total += chunk.value.byteLength;
        if (total > limit) { await reader.cancel(); throw new Error('response-size'); }
        body += decoder.decode(chunk.value, { stream: true });
      }
      return JSON.parse(body + decoder.decode());
    } finally { reader.releaseLock(); }
  }

  async function send(config, body) {
    var controller = new AbortController();
    var timer;
    var deadline = new Promise(function (_, reject) {
      timer = window.setTimeout(function () { controller.abort(); reject(new Error('timeout')); }, config.timeoutMs);
    });
    try {
      return await Promise.race([deadline, (async function () {
        var response = await window.fetch(config.endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: body, signal: controller.signal, credentials: 'omit', cache: 'no-store',
          redirect: 'error', referrerPolicy: 'no-referrer'
        });
        if (!response.ok) throw new Error('http');
        if (!accepted(await readResponse(response), config)) throw new Error('unconfirmed');
        return true;
      })()]);
    } finally { window.clearTimeout(timer); controller.abort(); }
  }

  function analytics() {
    // Match the existing event channels, without form values, URLs, IDs or UTM values.
    var event = 'command_application_submit';
    var detail = { command_event: event, command_path: window.location.pathname, placement: 'application_form' };
    try { window.dataLayer = window.dataLayer || []; window.dataLayer.push(Object.assign({ event: event }, detail)); } catch (_) {}
    try { if (window.umami) window.umami.track(event, detail); } catch (_) {}
    try { if (window.fbq) window.fbq('trackCustom', event, detail); } catch (_) {}
    try { window.dispatchEvent(new CustomEvent('command:analytics', { detail: detail })); } catch (_) {}
  }

  // Register immediately, before React's root listener: no mock success even if unconfigured.
  document.addEventListener('submit', async function (event) {
    var form = event.target;
    if (!form || !form.matches || !form.matches(SELECTOR)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pending || received) return;
    install(form);
    var config = settings();
    if (!config.endpoint) { status(form, UNAVAILABLE, true, true); return; }
    try {
      var data = values(form);
      if (!data) { status(form, 'Please check the required fields and highlighted entries.', true, false); return; }
      var pageUrl = window.location.href;
      if (pageUrl.length > 8192) throw new Error('page-size');
      var fingerprint = JSON.stringify([config.endpoint, data, pageUrl]);
      if (!attempt || attempt.fingerprint !== fingerprint) {
        attempt = { fingerprint: fingerprint, payload: payload(data, pageUrl) };
      }
      var body = JSON.stringify(attempt.payload);
      if (new TextEncoder().encode(body).length > 65536) throw new Error('payload-size');
      pending = true;
      refresh();
      await send(config, body);
      received = true;
      pending = false;
      refresh();
      analytics();
      attempt = null;
    } catch (_) {
      pending = false;
      refresh();
      status(form, UNCONFIRMED, true, true);
      // No response bodies, endpoints, payloads or sensitive errors go to logs/analytics.
    }
  }, true);

  function clearValidation(event) {
    var control = event.target;
    if (control && control.closest && control.closest(SELECTOR) && ownValidation.has(control)) {
      control.setCustomValidity('');
      ownValidation.delete(control);
    }
  }
  document.addEventListener('input', clearValidation, true);
  document.addEventListener('change', clearValidation, true);

  function observe() {
    var root = document.getElementById('root');
    if (!root) return;
    refresh();
    // Only child-list mutations under React's root, and only application-form changes.
    new MutationObserver(function (records) {
      var changed = new Set();
      records.forEach(function (record) {
        var target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        var form = target && target.closest(SELECTOR);
        if (form) changed.add(form);
        record.addedNodes.forEach(function (node) {
          if (node.nodeType !== 1) return;
          if (node.matches(SELECTOR)) changed.add(node);
          node.querySelectorAll(SELECTOR).forEach(function (addedForm) { changed.add(addedForm); });
        });
      });
      changed.forEach(function (form) { if (root.contains(form)) install(form); });
    }).observe(root, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observe, { once: true });
  else observe();
  window.GNA_COMMAND_APPLICATION_HANDLER_READY = true;
})();
