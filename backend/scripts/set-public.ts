/**
 * Lists (or unlists) tournaments on the public tournaments page, from the command line — for
 * tournaments created before the page existed, whose admin token you may not have at hand.
 * Goes through storage.updateTournament, so the tracking index is updated the same way as from
 * the admin page.
 *
 * --index-only: adds the tournament to the index without writing the tournament itself (safe while
 * it is being played); it then stays listed until its admin unticks "Tournoi public".
 *
 * Usage (from backend/):
 *   npx esbuild scripts/set-public.ts --bundle --platform=node --target=node22 --outfile=dist-scripts/set-public.js
 *   DATA_BUCKET_NAME=<bucket> node dist-scripts/set-public.js [--private | --index-only] <tournamentId>...
 */
import * as storage from '../src/storage';
import { syncPublicListing } from '../src/tournamentIndex';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const isPublic = !args.includes('--private');
  const indexOnly = args.includes('--index-only');
  const ids = args.filter((a) => !a.startsWith('--'));
  if (ids.length === 0 || (indexOnly && !isPublic)) {
    console.error('Usage: set-public.js [--private | --index-only] <tournamentId>...');
    process.exit(1);
  }
  for (const id of ids) {
    if (indexOnly) {
      const t = await storage.getTournament(id); // read only: the tournament object is not written
      await syncPublicListing(t, { forceListed: true });
      console.log(`${id} (${t.name}): listed (index only)`);
      continue;
    }
    const name = await storage.updateTournament(id, (t) => {
      t.isPublic = isPublic;
      return t.name;
    });
    console.log(`${id} (${name}): ${isPublic ? 'public' : 'private'}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
