'use strict';
// Tests for the roster import (src/shared/roster-import.js, src/server/admin-roster-import.js).
// Every person, address, and sheet here is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const RosterImport = require('../src/shared/roster-import.js');
const { createEnv, sheetFile } = require('./helpers/fake-apps-script.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const ROSTER = [
  { id: 'r-admin', email: 'admin@example.com', first_name: 'Alex', last_name: 'Admin', last_initial: 'A', role: 'admin', family_id: '', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-pa', email: 'parent@example.com', first_name: 'Pat', last_name: 'Evans', last_initial: 'E', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'TRUE' },
  { id: 'r-s1', email: '', first_name: 'Sam', last_name: 'Evans', last_initial: 'E', role: 'student', family_id: 'fam-a', is_student: 'TRUE', active: 'TRUE' },
  { id: 'r-old', email: 'old@example.com', first_name: 'Oli', last_name: 'Dale', last_initial: 'D', role: 'parent', family_id: 'fam-a', is_student: 'FALSE', active: 'FALSE' },
];
const FAMS = [{ id: 'fam-a', name: 'Evans', active: 'TRUE' }, { id: 'fam-x', name: 'Gone', active: 'FALSE' }];
// The club's own column order (Owner, Dec 20 2026).
const HEAD = ['Last Name', 'First Name', 'Role', 'Email', 'Phone', 'Family Name'];
const plan = (rows, head = HEAD) => RosterImport.plan([head].concat(rows), ROSTER, FAMS, 'r-admin');

test('RosterImport.plan: adds good rows, matches families by name, and names new families once', () => {
  const p = plan([
    ['Garcia', 'Maria', 'Parent', 'Maria@Example.com', '218-555-0101', 'Garcia'],
    ['Garcia', 'Leo', 'student', '', '', 'garcia'],
    ['Evans', 'Lee', 'Students', '', '', ' evans '],
    ['Boss', 'Bo', 'admin', 'bo@example.com', '', ''],
  ]);
  assert.equal(p.ok, true, p.message);
  assert.equal(p.rows, 4);
  assert.deepEqual(p.add.map((a) => [a.row, a.value.first_name, a.value.role, a.family, a.newFamily]), [
    [2, 'Maria', 'parent', 'Garcia', true], [3, 'Leo', 'student', 'Garcia', true], [4, 'Lee', 'student', 'Evans', false], [5, 'Bo', 'admin', '', false],
  ]);
  assert.equal(p.add[0].value.email, 'maria@example.com');
  assert.equal(p.add[0].value.phone, '218-555-0101');
  assert.equal(p.add[0].value.last_initial, 'G');
  assert.equal(p.add[1].value.is_student, 'TRUE');
  assert.equal(p.add[2].familyKey, 'fam-a');
  assert.equal(p.add[0].familyKey, p.add[1].familyKey); // one new family for both rows
  assert.deepEqual(p.newFamilies, ['Garcia']);
  assert.deepEqual([p.skipped, p.problems], [[], []]);
});

test('RosterImport.plan: columns in any order, loose names, extra columns ignored, blank rows skipped', () => {
  const head = ['Notes', 'family', 'E-mail address', 'first_name', 'SURNAME', 'type', 'Cell phone'];
  const p = plan([['hi', 'Nguyen', 'tran@example.com', 'Tran', 'Nguyen', 'parent', 2185550102], ['', '', '', '', '', '', ''], []], head);
  assert.equal(p.ok, true, p.message);
  assert.equal(p.rows, 1);
  assert.equal(p.add[0].value.phone, '2185550102'); // a number cell is read as text
  assert.equal(p.add[0].value.last_name, 'Nguyen');
  assert.equal(p.add[0].family, 'Nguyen');
});

test('RosterImport.plan: skips people already on the roster and rows listed twice, and says why', () => {
  const p = plan([
    ['Evans', 'Patricia', 'parent', 'PARENT@example.com', '', 'Evans'], // same email
    ['evans', 'sam', 'student', '', '', 'Evans'], // same name and family
    ['Dale', 'Oli', 'parent', 'old@example.com', '', 'Evans'], // inactive, same email
    ['Kim', 'Jo', 'parent', 'jo@example.com', '', 'Kim'],
    ['Kim', 'Joanne', 'parent', 'JO@example.com', '', 'Kim'], // same email as row 5
    ['Kim', 'Ari', 'student', '', '', 'Kim'],
    ['Kim', 'Ari', 'student', '', '', 'kim'], // same name and family as row 7
    ['Evans', 'Sam', 'student', '', '', 'Garcia'], // same name, other family: a different person
  ]);
  assert.equal(p.ok, true, p.message);
  assert.deepEqual(p.skipped.map((s) => [s.row, s.name, s.reason]), [
    [2, 'Patricia Evans', 'Already on the roster (same email)'],
    [3, 'sam evans', 'Already on the roster (same name and family)'],
    [4, 'Oli Dale', 'On the roster as inactive (same email)'],
    [6, 'Joanne Kim', 'Listed twice in the sheet (same as row 5)'],
    [8, 'Ari Kim', 'Listed twice in the sheet (same as row 7)'],
  ]);
  assert.deepEqual(p.add.map((a) => a.row), [5, 7, 9]);
  assert.deepEqual(p.newFamilies, ['Kim', 'Garcia']);
});

test('RosterImport.plan: rows that break the roster rules are listed with a plain message', () => {
  const p = plan([
    ['', 'Jamie', 'parent', 'jamie@example.com', '', 'Lee'],
    ['Lee', '', 'student', '', '', 'Lee'],
    ['Lee', 'Jo', 'parent', '', '', 'Lee'],
    ['Lee', 'Al', 'teacher', '', '', 'Lee'],
    ['Lee', 'Cy', 'student', 'not-an-email', '', 'Lee'],
    ['Lee', 'Di', 'student', '', 'call me', 'Lee'],
    ['Lee', 'Ed', 'student', '', '', ''],
    ['7even', 'Fi', 'student', '', '', 'Lee'],
  ]);
  assert.equal(p.ok, true, p.message);
  assert.deepEqual(p.problems.map((x) => [x.row, x.name]), [[2, 'Jamie'], [3, 'Lee'], [4, 'Jo Lee'], [5, 'Al Lee'], [6, 'Cy Lee'], [7, 'Di Lee'], [8, 'Ed Lee'], [9, 'Fi 7even']]);
  const msgs = p.problems.map((x) => x.message);
  assert.match(msgs[0], /last name/);
  assert.match(msgs[1], /first name/);
  assert.match(msgs[2], /need an email/);
  assert.match(msgs[3], /student, parent, or admin/);
  assert.match(msgs[4], /email/);
  assert.match(msgs[5], /phone/);
  assert.match(msgs[6], /Family Name/);
  assert.match(msgs[7], /start with a letter/);
  assert.deepEqual(p.add, []);
  assert.deepEqual(p.newFamilies, []); // nobody in "Lee" is added, so the family isn't either
});

test('RosterImport.plan: only the import’s columns make a row count (checkboxes elsewhere don’t)', () => {
  const head = HEAD.concat(['Paid']);
  const rows = [['Kim', 'Jo', 'parent', 'jo@example.com', '', 'Kim', true]];
  for (let i = 0; i < 40; i++) rows.push(['', '', '', '', '', '', false]); // unchecked boxes read FALSE
  const p = plan(rows, head);
  assert.equal(p.ok, true, p.message);
  assert.deepEqual([p.rows, p.add.length, p.problems.length], [1, 1, 0]);
});

test('RosterImport.plan: family names that match built-in object names are just names', () => {
  const p = RosterImport.plan([HEAD, ['Constructor', 'Al', 'student', '', '', 'constructor'], ['Tostring', 'Bo', 'student', '', '', 'toString'],
    ['Tostring', 'Cy', 'student', '', '', '__proto__']], ROSTER, FAMS.concat([{ id: 'fam-c', name: 'constructor', active: 'TRUE' }]), 'r-admin');
  assert.deepEqual(p.problems, []);
  assert.deepEqual(p.add.map((a) => [a.family, a.newFamily, a.familyKey]), [['constructor', false, 'fam-c'], ['toString', true, 'new:tostring'], ['__proto__', true, 'new:__proto__']]);
});

test('RosterImport.plan: new family names follow the roster form’s limit, and take the spelling of a row that is added', () => {
  const p = plan([
    ['Garcia', 'Gil', 'parent', '', '', 'garcia'], // refused (no email), so its spelling isn't used
    ['Garcia', 'Leo', 'student', '', '', 'Garcia'],
    ['Long', 'Lu', 'student', '', '', 'L'.repeat(61)],
    ['Ok', 'Oz', 'student', '', '', 'O'.repeat(60)],
  ]);
  assert.deepEqual(p.problems.map((x) => [x.row, x.message]), [[2, 'Parents and admins need an email to sign in.'], [4, 'Family names can be up to 60 letters.']]);
  assert.deepEqual(p.add.map((a) => a.family), ['Garcia', 'O'.repeat(60)]);
  assert.deepEqual(p.newFamilies, ['Garcia', 'O'.repeat(60)]);
});

test('RosterImport.plan: two admins with no family may share a name', () => {
  const p = plan([['Smith', 'Alex', 'admin', 'alex1@example.com', '', ''], ['Smith', 'Alex', 'admin', 'alex2@example.com', '', '']]);
  assert.deepEqual([p.add.length, p.skipped.length], [2, 0]);
});

test('RosterImport.fingerprint: changes with any detail of who would be added', () => {
  const base = [['Garcia', 'Maria', 'parent', 'maria@example.com', '', 'Garcia']];
  const f = (rows) => RosterImport.fingerprint(plan(rows));
  assert.equal(f(base), f(base.map((r) => r.slice())));
  for (const [i, v] of [[0, 'Garcia-Lopez'], [1, 'Mary'], [2, 'admin'], [3, 'mg@example.com'], [4, '218-555-0199'], [5, 'Lopez']]) {
    const changed = [base[0].slice()]; changed[0][i] = v;
    assert.notEqual(f(changed), f(base), `column ${i}`);
  }
  assert.notEqual(f([[''], base[0]]), f(base)); // the same person on another row
});

test('RosterImport.plan: refuses sheets it can’t use', () => {
  assert.match(RosterImport.plan([], ROSTER, FAMS, 'r-admin').message, /empty/);
  assert.match(RosterImport.plan('nope', ROSTER, FAMS, 'r-admin').message, /empty/);
  assert.match(plan([['a', 'b']], ['Last Name', 'First Name', 'Email']).message, /named Role/);
  assert.match(plan([['a']], ['Name']).message, /First Name, Last Name, Role/);
  assert.match(plan([]).message, /no people yet/);
  const many = Array.from({ length: RosterImport.MAX_ROWS + 1 }, (_, i) => ['Kim', 'P' + i, 'student', '', '', 'Kim']);
  assert.match(plan(many).message, /301 people\. Import up to 300/);
  assert.equal(plan(many.slice(1)).ok, true);
});

test('RosterImport.sheetIdFrom: only a Google Sheets link gives an id', () => {
  const id = 'Ab' + 'c1'.repeat(15);
  const base = 'https://docs.google.com/spreadsheets/d/';
  assert.equal(RosterImport.sheetIdFrom(`${base}${id}/edit?gid=0#gid=0`), id);
  assert.equal(RosterImport.sheetIdFrom(`  ${base}${id}  `), id);
  assert.equal(RosterImport.sheetIdFrom(`https://docs.google.com/spreadsheets/u/1/d/${id}/edit`), id);
  assert.equal(RosterImport.sheetIdFrom(`${base}${id}`), id);
  for (const bad of [id, `http://docs.google.com/spreadsheets/d/${id}/edit`, `https://evil.example.com/spreadsheets/d/${id}`,
    `https://docs.google.com.evil.example/spreadsheets/d/${id}`, `https://docs.google.com/document/d/${id}/edit`, `${base}short/edit`,
    `${base}${id}!x`, 42, null, `${base}${id}/` + 'x'.repeat(500)]) {
    assert.equal(RosterImport.sheetIdFrom(bad), '', String(bad));
  }
});

// Server calls, against the in-memory fake.
const GOOD = 'good' + 'x'.repeat(20);
const LINK = `https://docs.google.com/spreadsheets/d/${GOOD}/edit#gid=0`;
const SHEET = [HEAD,
  ['Garcia', 'Maria', 'parent', 'maria@example.com', '218-555-0101', 'Garcia'],
  ['Garcia', 'Leo', 'student', '', '', 'Garcia'],
  ['Evans', 'Pat', 'parent', 'parent@example.com', '', 'Evans'],
  ['Lee', 'Jamie', 'parent', '', '', 'Lee'],
];
function setupEnv(values = SHEET) {
  const files = new Map([[GOOD, sheetFile(values, 'Club roster 2027')]]);
  const env = createEnv({ files });
  env.files = files;
  env.runSetup();
  env.props.set('MAIL_MODE', 'live');
  ROSTER.forEach((r) => env.context.Db.append('Roster', r));
  FAMS.forEach((f) => env.context.Db.append('Families', f));
  env.context.authNow_ = () => Date.UTC(2026, 11, 20, 18, 0, 0);
  env.signIn = (email) => {
    env.context.requestCode(email);
    const code = env.mail[env.mail.length - 1].body.match(/code is (\d{6})/)[1];
    return env.context.verifyCode(email, code).token;
  };
  return env;
}

test('rosterImportCheck: admins only, and it writes nothing', () => {
  const env = setupEnv();
  assert.deepEqual(plain(env.context.rosterImportCheck('bad', LINK)), { ok: false, signedIn: false });
  assert.match(env.context.rosterImportCheck(env.signIn('parent@example.com'), LINK).message, /Only an admin/);
  const before = env.context.Db.readTable('Roster').length;
  const r = plain(env.context.rosterImportCheck(env.signIn('admin@example.com'), LINK));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.sheetName, 'Club roster 2027');
  assert.equal(r.rows, 4);
  assert.deepEqual(r.add.map((a) => [a.first_name, a.last_name, a.role, a.email, a.family, a.newFamily]), [
    ['Maria', 'Garcia', 'parent', 'maria@example.com', 'Garcia', true], ['Leo', 'Garcia', 'student', '', 'Garcia', true],
  ]);
  assert.deepEqual(r.skipped, [{ row: 4, name: 'Pat Evans', reason: 'Already on the roster (same email)' }]);
  assert.deepEqual(r.problems.map((p) => p.row), [5]);
  assert.deepEqual(r.newFamilies, ['Garcia']);
  assert.equal(env.context.Db.readTable('Roster').length, before);
  assert.equal(JSON.stringify(r).includes('familyKey'), false); // no internal ids in the answer
});

test('rosterImportCheck: a bad link or a sheet the hub can’t open gets a plain message', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  assert.match(env.context.rosterImportCheck(admin, 'not a link').message, /full link/);
  assert.match(env.context.rosterImportCheck(admin, { url: LINK }).message, /full link/);
  const other = `https://docs.google.com/spreadsheets/d/${'n'.repeat(25)}/edit`;
  assert.match(env.context.rosterImportCheck(admin, other).message, /can.t open that sheet\. If you made it yourself, share it/);
  env.files.set('empty' + 'x'.repeat(20), sheetFile([], 'Empty'));
  assert.match(env.context.rosterImportCheck(admin, `https://docs.google.com/spreadsheets/d/${'empty' + 'x'.repeat(20)}`).message, /empty/);
});

test('rosterImportAdd: adds the people and new families, logs counts only, and returns the roster with what was skipped', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const shown = env.context.rosterImportCheck(admin, LINK);
  assert.match(shown.check, /^[0-9a-f]{64}$/);
  const r = plain(env.context.rosterImportAdd(admin, LINK, shown.check));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual([r.imported.added, r.imported.newFamilies], [2, 1]);
  assert.deepEqual(r.imported.skipped.map((s) => s.row), [4]);
  assert.deepEqual(r.imported.problems.map((s) => s.row), [5]);
  const fam = r.families.find((f) => f.name === 'Garcia');
  assert.ok(fam && /^fam-/.test(fam.id));
  const maria = r.people.find((p) => p.email === 'maria@example.com');
  assert.deepEqual([maria.family_id, maria.role, maria.phone, maria.active], [fam.id, 'parent', '218-555-0101', true]);
  assert.equal(r.people.find((p) => p.first_name === 'Leo').family_id, fam.id);
  assert.equal(env.context.Db.readTable('Families').filter((f) => f.name === 'Garcia').length, 1);
  // One write per tab (Gemini, PR 97): the two people land in one two-row range.
  const writes = env.spreadsheet.getSheetByName('Roster').formats.filter((f) => f.row > ROSTER.length + 1);
  assert.deepEqual(writes.map((f) => f.numRows), [2]);
  const audit = env.context.Db.readTable('AuditLog').filter((a) => a.action === 'roster_import');
  assert.equal(audit.length, 1);
  assert.equal(audit[0].summary, 'Imported 2 people, 1 new family; skipped 1; 1 to fix');
  assert.doesNotMatch(JSON.stringify(audit), /Maria|maria|Garcia|Jamie/);
  // The new parent can sign in, and a second import of the same sheet adds nobody.
  assert.equal(env.context.whoAmI(env.signIn('maria@example.com')).ok, true);
  const again = plain(env.context.rosterImportCheck(admin, LINK));
  assert.deepEqual([again.add.length, again.skipped.length], [0, 3]);
  assert.match(env.context.rosterImportAdd(admin, LINK, again.check).message, /Nobody new/);
});

test('rosterImportAdd: refuses unless the list is exactly the one the admin checked, and for non-admins', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const code = env.context.rosterImportCheck(admin, LINK).check;
  assert.match(env.context.rosterImportAdd(admin, LINK, 2).message, /changed since you checked/); // a count is not enough
  assert.match(env.context.rosterImportAdd(admin, LINK, 'x'.repeat(64)).message, /changed since you checked/);
  assert.match(env.context.rosterImportAdd(env.signIn('parent@example.com'), LINK, code).message, /Only an admin/);
  assert.deepEqual(plain(env.context.rosterImportAdd('bad', LINK, code)), { ok: false, signedIn: false });
  // Same number of people, but one row now makes Leo an admin (Gemini, PR 97): refused until checked again.
  env.files.get(GOOD).getSheets()[0].write(3, 3, 'admin');
  env.files.get(GOOD).getSheets()[0].write(3, 4, 'leo@example.com');
  assert.match(env.context.rosterImportAdd(admin, LINK, code).message, /changed since you checked/);
  assert.equal(env.context.Db.readTable('Roster').length, ROSTER.length);
  const fresh = env.context.rosterImportCheck(admin, LINK);
  assert.equal(fresh.add.find((a) => a.first_name === 'Leo').role, 'admin'); // shown to the admin before it can be added
  assert.equal(env.context.rosterImportAdd(admin, LINK, fresh.check).ok, true);
});

test('rosterImportCheck: a sheet wider than 40 columns is refused, not cut off', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const tab = env.files.get(GOOD).getSheets()[0];
  tab.write(1, 40, 'Notes');
  assert.equal(env.context.rosterImportCheck(admin, LINK).ok, true);
  tab.write(1, 41, 'Phone 2');
  assert.match(env.context.rosterImportCheck(admin, LINK).message, /has 41 columns\. Keep it to 40 or fewer/);
});

test('rosterImportCheck: a sheet that goes past the rows read is refused, not cut short', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const tab = env.files.get(GOOD).getSheets()[0];
  tab.write(RosterImport.MAX_SHEET_ROWS, 1, 'Late'); tab.write(RosterImport.MAX_SHEET_ROWS, 2, 'Lou');
  tab.write(RosterImport.MAX_SHEET_ROWS, 3, 'student'); tab.write(RosterImport.MAX_SHEET_ROWS, 6, 'Late');
  const r = plain(env.context.rosterImportCheck(admin, LINK));
  assert.equal(r.ok, true, r.message); // the last row read is still a person, far below the others
  assert.equal(r.add.find((a) => a.first_name === 'Lou').row, RosterImport.MAX_SHEET_ROWS);
  tab.write(RosterImport.MAX_SHEET_ROWS + 1, 1, 'note');
  assert.match(env.context.rosterImportCheck(admin, LINK).message, /goes down to row 2001\. Keep the people in the first 2000 rows/);
});

test('rosterImportAdd: an admin demoted while waiting for the lock can’t import', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const realLock = env.context.Db.withLock;
  env.context.Db.withLock = (fn) => realLock(() => {
    env.context.Db.update('Roster', 'id', 'r-admin', { role: 'parent', family_id: 'fam-a' });
    return fn();
  });
  assert.match(env.context.rosterImportAdd(admin, LINK, env.context.rosterImportCheck(admin, LINK).check).message, /Only an admin/);
  assert.equal(env.context.Db.readTable('Roster').length, ROSTER.length);
});

test('rosterTemplate: makes a blank sheet with the club’s columns and shares it with the admin', () => {
  const env = setupEnv();
  assert.match(env.context.rosterTemplate(env.signIn('parent@example.com')).message, /Only an admin/);
  const r = plain(env.context.rosterTemplate(env.signIn('admin@example.com')));
  assert.equal(r.ok, true, r.message);
  assert.equal(r.sharedWith, 'admin@example.com');
  const ss = env.created[0];
  assert.deepEqual(ss.editors, ['admin@example.com']);
  const club = env.context.Db.config().values.club_short_name;
  assert.ok(club);
  assert.equal(ss.getName(), club + ' roster import'); // the club's short name from Settings (Gemini, PR 97)
  assert.equal(r.url, ss.getUrl());
  const tab = ss.getSheets()[0];
  assert.deepEqual(tab.rows[0], HEAD);
  assert.equal(tab.rows.length, 1); // no sample rows that could be imported by mistake
  assert.equal(tab.frozen, 1);
  assert.deepEqual(plain(tab.validations[0].v.list), ['admin', 'parent', 'student']);
  assert.equal(tab.validations[0].col, 3);
  // Its link imports straight away (the hub owns it): column names only, so nobody to add yet.
  env.files.set(ss.id, ss);
  assert.match(env.context.rosterImportCheck(env.signIn('admin@example.com'), r.url).message, /no people yet/);
  assert.equal(env.context.Db.readTable('AuditLog').filter((a) => a.action === 'roster_template').length, 1);
});

test('rosterTemplate: says so when Google won’t share it', () => {
  const env = setupEnv();
  const admin = env.signIn('admin@example.com');
  const realCreate = env.context.SpreadsheetApp.create;
  env.context.SpreadsheetApp.create = (n) => { const ss = realCreate(n); ss.failShare = true; return ss; };
  assert.match(env.context.rosterTemplate(admin).message, /wouldn.t share it with admin@example\.com/);
});
