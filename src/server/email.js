/**
 * Outbound email. The only message so far is the sign-in code.
 *
 * Safety switch: nothing is sent unless the Script Property MAIL_MODE is exactly "live". Any other value (or none)
 * sends nothing, so a staging or misconfigured project fails closed. Plain text only; no tracking, no links.
 */
var Email = (function () {
  'use strict';

  function liveMode() {
    return PropertiesService.getScriptProperties().getProperty('MAIL_MODE') === 'live';
  }

  /** Sends the sign-in code. Returns true if an email was handed to Gmail, false if the switch is off. */
  function sendCode(to, code, replyTo) {
    if (!liveMode()) return false;
    MailApp.sendEmail({
      to: to,
      subject: 'Your MACC Judge Hub sign-in code',
      name: 'MACC Judge Hub',
      replyTo: replyTo,
      body: [
        'Your sign-in code is ' + code + '.',
        '',
        'It expires in 10 minutes. If you did not ask for this code, you can ignore this email.',
        '',
        'Moorhead Area Communicators Club - Judge Recruiting Hub'
      ].join('\n')
    });
    return true;
  }

  return { liveMode: liveMode, sendCode: sendCode };
})();
