import { del } from "@vercel/blob";
import { getCallsSettings } from "./settings";
import { listAudioToPurge, markAudioDeleted } from "@/lib/db/queries/calls";

const DAY = 86_400_000;
const BATCH = 200;
const MAX_BATCHES = 10;

/**
 * Deletes recordings older than the configured retention (call_settings.audio_retention_days) and
 * stamps audio_deleted_at. Transcripts and analyses are kept. Returns the number of blobs removed.
 */
export async function purgeOldAudio(now: Date): Promise<number> {
  const { audioRetentionDays } = await getCallsSettings();
  const cutoff = new Date(now.getTime() - audioRetentionDays * DAY);
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const batch = await listAudioToPurge(cutoff, BATCH);
    if (batch.length === 0) break;
    await del(batch.map((b) => b.blobPathname));
    await markAudioDeleted(batch.map((b) => b.id));
    total += batch.length;
    if (batch.length < BATCH) break;
  }
  return total;
}
