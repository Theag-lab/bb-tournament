/**
 * Picks the ruleset's checks: one team's sheet, then the squad-wide rules (different races, Star
 * Players not shared, and Picbowl's shared gold).
 */
import type { RosterSheet } from './rosterSheet';
import type { RosterSheetAnalysis } from './rosterSheetAnalysis';
import { checkRosterRuleset, checkSquadRosters, WC2027_RULESET, type RulesetCheck } from './rosterRulesets';
import { checkPicbowlRoster, checkPicbowlSquad, type SquadRulesetResult } from './rosterRulesetPicbowl';
import type { RosterRulesetId } from './types';

export type { SquadRulesetResult };

export function checkTeamRoster(ruleset: RosterRulesetId, sheet: RosterSheet, analysis: RosterSheetAnalysis): RulesetCheck {
  switch (ruleset) {
    case 'wc2027':
      return checkRosterRuleset(sheet, analysis, WC2027_RULESET);
    case 'picbowl4':
      return checkPicbowlRoster(sheet, analysis);
  }
}

export interface SquadRulesetMember {
  teamId: string;
  /** Coach name, for messages. */
  label: string;
  /** Race read on the sheet, else the registered one. */
  race: string | null;
  /** English names. */
  starPlayers: string[];
  /** Gold spent per the team's sheet under the ruleset, or null when no sheet was read. */
  goldSpent: number | null;
}

/** Squad-wide issues and summary lines, per team id. */
export function checkSquadRuleset(ruleset: RosterRulesetId, members: SquadRulesetMember[]): Map<string, SquadRulesetResult> {
  const results = new Map<string, SquadRulesetResult>(members.map((m) => [m.teamId, { issues: [], lines: [] }]));
  for (const [teamId, issues] of checkSquadRosters(members)) results.get(teamId)?.issues.push(...issues);
  if (ruleset === 'picbowl4') {
    for (const [teamId, r] of checkPicbowlSquad(members)) {
      results.get(teamId)?.issues.push(...r.issues);
      results.get(teamId)?.lines.push(...r.lines);
    }
  }
  return results;
}
