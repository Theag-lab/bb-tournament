import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bbtcTeamIdOf, bbtcTeamPdfUrl, bbtcTeamUrl } from './types';

const ID = '6b7b15b163066fe265b35af471a0bc00';

test('bbtcTeamIdOf accepts saved team links (edit, details, PDF), with or without scheme/www/query', () => {
  for (const link of [
    `https://bbtc.pl/team/edit/${ID}`,
    `  https://www.bbtc.pl/team/edit/${ID.toUpperCase()}/  `,
    `bbtc.pl/team/edit/${ID}?ruleset=WC2027_04`,
    `http://bbtc.pl/team/details/${ID}#top`,
    `https://bbtc.pl/pdf/team/${ID}`,
  ]) {
    assert.equal(bbtcTeamIdOf(link), ID, link);
  }
});

test('bbtcTeamIdOf rejects other sites, team builder pages and malformed ids', () => {
  for (const link of [
    '',
    'https://bbtc.pl/team/bb2025/goblin?ruleset=WC2027_04',
    `https://bbtc.pl/team/edit/${ID.slice(1)}`,
    `https://bbtc.pl.evil.com/team/edit/${ID}`,
    `https://evil.com/?u=https://bbtc.pl/team/edit/${ID}`,
    `https://bbtc.pl/team/edit/${ID}/../../x`,
  ]) {
    assert.equal(bbtcTeamIdOf(link), null, link);
  }
});

test('bbtc team and PDF URLs', () => {
  assert.equal(bbtcTeamUrl(ID), `https://bbtc.pl/team/edit/${ID}`);
  assert.equal(bbtcTeamPdfUrl(ID), `https://bbtc.pl/pdf/team/${ID}`);
});
