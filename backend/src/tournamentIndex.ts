/**
 * Tracking file for the public tournaments page: one JSON object listing every tournament its
 * admin made public, with its status (upcoming / ongoing / finished). Kept up to date on every
 * tournament write (see storage.ts), so listing never has to scan the bucket or read every
 * tournament.
 *
 * Lives under `tournaments/` because the Lambdas' S3 grants are scoped to that prefix; the `/` in
 * its key means no tournament id (route parameter) can ever reach it.
 */
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { tournamentListing, type Tournament, type TournamentListing } from '@bb-tournament/shared';
import { buildBracketView, getKnockoutChampion } from './bracket';

const s3 = new S3Client({});
const INDEX_KEY = 'tournaments/_index/public-tournaments.json';
/** `<id>-bkp-<N>`: a backup is a full tournament object of its own, never listed. */
const BACKUP_ID = /-bkp-\d+$/;

interface PublicTournamentIndex {
  tournaments: Record<string, TournamentListing>;
}

function bucketName(): string {
  const bucket = process.env.DATA_BUCKET_NAME;
  if (!bucket) throw new Error('DATA_BUCKET_NAME env var is not set');
  return bucket;
}

async function loadIndex(): Promise<{ index: PublicTournamentIndex; etag: string | null }> {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucketName(), Key: INDEX_KEY }));
    const index = JSON.parse(await res.Body!.transformToString()) as PublicTournamentIndex;
    return { index: { tournaments: index.tournaments ?? {} }, etag: res.ETag ?? null };
  } catch (e: any) {
    if (e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return { index: { tournaments: {} }, etag: null };
    throw e;
  }
}

/**
 * What the index should hold for this tournament: its listing, or nothing when it isn't public.
 * A tournament from before the `isPublic` flag (absent) stays listed if it already is — added to
 * the index by hand (scripts/set-public.ts --index-only) without touching the tournament itself,
 * e.g. while it is being played — and its status keeps being refreshed.
 */
function listingOf(t: Tournament, alreadyListed: boolean): TournamentListing | null {
  const isPublic = t.isPublic ?? alreadyListed;
  if (!isPublic || BACKUP_ID.test(t.id)) return null;
  return tournamentListing(t, getKnockoutChampion(buildBracketView(t)));
}

/**
 * Brings the index in line with this tournament, just saved. Only written when its entry actually
 * changes (most writes — a result, a roster — don't move the status), with a conditional PUT so
 * two tournaments saved at once don't overwrite each other's entry. Never fails the caller's
 * request: the tournament itself is already saved, the listing catches up on its next write.
 */
export async function syncPublicListing(t: Tournament, options: { forceListed?: boolean } = {}): Promise<void> {
  try {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const { index, etag } = await loadIndex();
      const current = index.tournaments[t.id] ?? null;
      const wanted = listingOf(t, options.forceListed === true || current !== null);
      if (JSON.stringify(current) === JSON.stringify(wanted)) return;
      if (wanted) index.tournaments[t.id] = wanted;
      else delete index.tournaments[t.id];
      try {
        await s3.send(
          new PutObjectCommand({
            Bucket: bucketName(),
            Key: INDEX_KEY,
            Body: JSON.stringify(index),
            ContentType: 'application/json',
            ...(etag ? { IfMatch: etag } : { IfNoneMatch: '*' }),
          })
        );
        return;
      } catch (e: any) {
        const status = e.$metadata?.httpStatusCode;
        if (status !== 412 && status !== 409) throw e; // concurrent index write: re-read and retry
      }
    }
    console.error(`Public tournament index: gave up updating ${t.id} after concurrent writes`);
  } catch (e) {
    console.error(`Public tournament index: could not update ${t.id}`, e);
  }
}

export async function readPublicListings(): Promise<TournamentListing[]> {
  const { index } = await loadIndex();
  return Object.values(index.tournaments);
}
