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

  /**
   * Sends the sign-in code. club: { shortName, fullName } from Settings (blank falls back to plain "Judge Hub" words).
   * Returns true if an email was handed to Gmail, false if the switch is off.
   */
  function sendCode(to, code, replyTo, club) {
    if (!liveMode()) return false;
    var shortName = String((club && club.shortName) || '').trim();
    var fullName = String((club && club.fullName) || '').trim();
    var hub = (shortName ? shortName + ' ' : '') + 'Judge Hub';
    MailApp.sendEmail({
      to: to,
      subject: 'Your ' + hub + ' sign-in code',
      name: hub,
      replyTo: replyTo,
      body: [
        'Your sign-in code is ' + code + '.',
        '',
        'It expires in 10 minutes. If you did not ask for this code, you can ignore this email.',
        '',
        (fullName ? fullName + ' - ' : '') + 'Judge Recruiting Hub'
      ].join('\n')
    });
    return true;
  }

  return { liveMode: liveMode, sendCode: sendCode };
})();
