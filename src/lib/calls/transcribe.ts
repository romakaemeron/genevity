import type { Segment } from "./types";

/**
 * ElevenLabs Scribe speech-to-text.
 *
 * Binotel 701 recordings are stereo (8 kHz, 2 ch, one party per channel; verified
 * 2026-11-26), so we ask for multichannel transcription and get exact speaker
 * separation for free. Multichannel mode requires `diarize=false` (ElevenLabs docs);
 * if the file turns out to be mono (API rejects it, or returns a single channel)
 * we retry once with diarization instead.
 */
const ENDPOINT = "https://api.elevenlabs.io/v1/speech-to-text";
export const SCRIBE_MODEL = "scribe_v3";
const TIMEOUT_MS = 180_000;
/** A pause this long inside one speaker's turn starts a new segment (keeps segments citeable). */
const PAUSE_SPLIT_S = 2.5;

export class TranscribeError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = "TranscribeError";
  }
}

type ScribeWord = { text?: string; start?: number; end?: number; type?: string; speaker_id?: string; channel_index?: number };
type ScribeTranscript = { language_code?: string; channel_index?: number; words?: ScribeWord[] };

export type Transcription = { language: string; channels: number; segments: Segment[] };

function wordsOf(json: Record<string, unknown>): { language: string; words: ScribeWord[]; multichannel: boolean } {
  if (Array.isArray(json.transcripts)) {
    const ts = json.transcripts as ScribeTranscript[];
    const words = ts.flatMap((t, i) =>
      (t.words ?? []).map((w) => ({ ...w, channel_index: w.channel_index ?? t.channel_index ?? i })),
    );
    words.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
    return { language: ts.find((t) => t.language_code)?.language_code ?? "", words, multichannel: true };
  }
  const words = Array.isArray(json.words) ? (json.words as ScribeWord[]) : [];
  return {
    language: typeof json.language_code === "string" ? json.language_code : "",
    words,
    multichannel: words.some((w) => typeof w.channel_index === "number"),
  };
}

/** A backchannel is a tiny interjection («ага», «так», «А-а-а») said over the other speaker. */
const BACKCHANNEL_MAX_WORDS = 3;
const BACKCHANNEL_MAX_S = 1.5;
const RESUME_GAP_S = 1.0;
/**
 * Interjections that never carry a turn of their own (normalised: lower-case, no punctuation/hyphens,
 * repeats collapsed). Answer words («так», «да», «добре») are deliberately NOT here: a patient's
 * "Так." can be a real answer, so it is moved only when it overlaps the other speaker.
 */
const BACKCHANNEL_LEXICON = new Set(["ага", "угу", "а", "м", "мгм", "ну", "ок", "окей"]);

const normToken = (t: string) =>
  t.toLowerCase().replace(/[^\p{L}]/gu, "").replace(/(\p{L})\1+/gu, "$1");

function isLexicalBackchannel(text: string): boolean {
  const tokens = text.split(/\s+/).map(normToken).filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => BACKCHANNEL_LEXICON.has(t));
}

/**
 * Stereo calls interleave words by start time, so a short "ага" from the patient splits the
 * operator's sentence in two. Pattern A, b, A with A resuming quickly, where b is short AND either
 * overlaps A's speech or is a lexicon backchannel → merge the two A parts and put b right after.
 * Output stays in chronological order of segment start.
 */
function mergeBackchannels(segs: Segment[]): Segment[] {
  const out: Segment[] = [];
  let i = 0;
  while (i < segs.length) {
    let cur = segs[i];
    const held: Segment[] = [];
    let j = i + 1;
    while (j + 1 < segs.length) {
      const b = segs[j];
      const next = segs[j + 1];
      // Only a real interjection may be moved: it must overlap the other speaker's speech, or be
      // a pure backchannel word. A non-overlapping «Я подумаю.» is a turn and keeps its place.
      const overlaps = b.start < cur.end || next.start < b.end;
      const isBackchannel =
        b.speaker !== cur.speaker &&
        b.text.split(/\s+/).length <= BACKCHANNEL_MAX_WORDS &&
        b.end - b.start <= BACKCHANNEL_MAX_S &&
        (overlaps || isLexicalBackchannel(b.text));
      if (!isBackchannel || next.speaker !== cur.speaker || next.start - cur.end > RESUME_GAP_S) break;
      cur = { ...cur, end: Math.max(cur.end, next.end), text: `${cur.text} ${next.text}` };
      held.push(b);
      j += 2;
    }
    out.push(cur, ...held);
    i = j;
  }
  // A moved backchannel can now touch the same speaker's next turn: join those.
  const joined: Segment[] = [];
  for (const s of out) {
    const prev = joined[joined.length - 1];
    if (prev && prev.speaker === s.speaker && s.start >= prev.start && s.start - prev.end <= PAUSE_SPLIT_S) {
      joined[joined.length - 1] = { ...prev, end: Math.max(prev.end, s.end), text: `${prev.text} ${s.text}` };
    } else joined.push(s);
  }
  // Merged segments start where their first part started, so order by start still holds; sort defensively.
  return joined.sort((a, b) => a.start - b.start);
}

export function parseScribeResponse(json: unknown): Transcription {
  const obj = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const { language, words, multichannel } = wordsOf(obj);
  const channelSet = new Set(words.filter((w) => typeof w.channel_index === "number").map((w) => w.channel_index));
  const channels = multichannel ? Math.max(channelSet.size, 1) : 1;
  const speakerOf = (w: ScribeWord) =>
    multichannel ? `ch${w.channel_index ?? 0}` : (w.speaker_id ?? "speaker_0");

  type Draft = { start: number; end: number; speaker: string; parts: string[] };
  const drafts: Draft[] = [];
  for (const w of words) {
    if (w.type === "audio_event") continue;
    const text = w.text ?? "";
    const last = drafts[drafts.length - 1];
    if (w.type === "spacing") {
      last?.parts.push(text);
      continue;
    }
    const speaker = speakerOf(w);
    const start = w.start ?? 0;
    const end = w.end ?? start;
    if (!last || last.speaker !== speaker || start - last.end > PAUSE_SPLIT_S) {
      drafts.push({ start, end, speaker, parts: [text] });
    } else {
      if (!/\s$/.test(last.parts[last.parts.length - 1] ?? " ")) last.parts.push(" ");
      last.parts.push(text);
      last.end = Math.max(last.end, end);
    }
  }
  const segments = mergeBackchannels(
    drafts
      .map((d) => ({ start: d.start, end: d.end, speaker: d.speaker, text: d.parts.join("").replace(/\s+/g, " ").trim() }))
      .filter((s) => s.text),
  );
  return { language, channels, segments };
}

function buildForm(audio: Blob, filename: string, multichannel: boolean): FormData {
  const f = new FormData();
  f.append("file", audio, filename);
  f.append("model_id", SCRIBE_MODEL);
  // Calls are Ukrainian with Russian mixed in; declaring both improves accuracy on scribe_v3.
  f.append("language_code", "uk");
  f.append("secondary_language_codes", "ru");
  f.append("timestamps_granularity", "word");
  f.append("numbers_format", "digits");
  f.append("tag_audio_events", "false");
  // The clinic name is otherwise heard as "Generic"/"Женеві" (seen on real calls). +20% cost, worth it.
  f.append("keyterms", "GENEVITY");
  if (multichannel) {
    f.append("use_multi_channel", "true");
    f.append("multichannel_output_style", "combined");
    f.append("diarize", "false"); // required by multichannel mode
  } else {
    f.append("diarize", "true");
    f.append("num_speakers", "2");
  }
  return f;
}

async function post(form: FormData): Promise<{ ok: true; json: unknown } | { ok: false; status: number; message: string }> {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new TranscribeError("ELEVENLABS_API_KEY not set");
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "xi-api-key": key },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) return { ok: true, json: await res.json() };
  // Error bodies are short validation messages, never transcript content.
  const message = (await res.text().catch(() => "")).slice(0, 300);
  return { ok: false, status: res.status, message };
}

export async function transcribeAudio(audio: Blob | ArrayBuffer, filename: string): Promise<Transcription> {
  const blob = audio instanceof Blob ? audio : new Blob([audio], { type: "audio/mpeg" });

  const multi = await post(buildForm(blob, filename, true));
  if (multi.ok) {
    const parsed = parseScribeResponse(multi.json);
    if (parsed.channels >= 2 || parsed.segments.length === 0) return parsed;
    // Single channel came back: speakers are not separated, fall through to diarization.
  } else if (multi.status >= 500 || multi.status === 401 || multi.status === 429) {
    throw new TranscribeError(`ElevenLabs HTTP ${multi.status}: ${multi.message}`, multi.status);
  }

  const mono = await post(buildForm(blob, filename, false));
  if (!mono.ok) throw new TranscribeError(`ElevenLabs HTTP ${mono.status}: ${mono.message}`, mono.status);
  return parseScribeResponse(mono.json);
}
