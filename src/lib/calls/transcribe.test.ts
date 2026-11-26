import { describe, it, expect, vi, afterEach } from "vitest";
import { parseScribeResponse, transcribeAudio } from "./transcribe";

const w = (text: string, start: number, end: number, ch: number) => [
  { text, start, end, type: "word", speaker_id: `speaker_${ch}`, channel_index: ch },
  { text: " ", start: end, end: end, type: "spacing", speaker_id: `speaker_${ch}`, channel_index: ch },
];

const stereo = {
  language_code: "ukr",
  language_probability: 0.97,
  text: "...",
  words: [
    ...w("Добрий", 0.2, 0.5, 0), ...w("день,", 0.5, 0.8, 0), ...w("GENEVITY,", 0.8, 1.4, 0),
    ...w("Алло,", 2.0, 2.4, 1), ...w("скажіть", 2.5, 2.9, 1), ...w("ціну", 3.0, 3.3, 1),
    ...w("Звісно.", 4.0, 4.6, 0),
  ],
};

describe("parseScribeResponse", () => {
  it("groups a combined 2-channel transcript into alternating ch0/ch1 segments", () => {
    const r = parseScribeResponse(stereo);
    expect(r.channels).toBe(2);
    expect(r.language).toBe("ukr");
    expect(r.segments).toEqual([
      { start: 0.2, end: 1.4, speaker: "ch0", text: "Добрий день, GENEVITY," },
      { start: 2.0, end: 3.3, speaker: "ch1", text: "Алло, скажіть ціну" },
      { start: 4.0, end: 4.6, speaker: "ch0", text: "Звісно." },
    ]);
  });

  it("merges the 'separate' multichannel shape by start time", () => {
    const r = parseScribeResponse({
      transcripts: [
        { language_code: "ukr", channel_index: 0, words: [...w("Добрий", 0, 0.5, 0), ...w("день", 3, 3.5, 0)] },
        { language_code: "ukr", channel_index: 1, words: [...w("Алло", 1, 1.5, 1)] },
      ],
    });
    expect(r.channels).toBe(2);
    expect(r.segments.map((s) => s.speaker)).toEqual(["ch0", "ch1", "ch0"]);
  });

  it("uses speaker_id for a diarized mono transcript", () => {
    const r = parseScribeResponse({
      language_code: "rus",
      words: [
        { text: "Да", start: 0, end: 0.3, type: "word", speaker_id: "speaker_0" },
        { text: "Нет", start: 1, end: 1.3, type: "word", speaker_id: "speaker_1" },
      ],
    });
    expect(r.channels).toBe(1);
    expect(r.segments.map((s) => s.speaker)).toEqual(["speaker_0", "speaker_1"]);
  });

  it("does not let a short backchannel split the other speaker's sentence", () => {
    const r = parseScribeResponse({
      language_code: "ukr",
      words: [...w("Чим", 3.0, 3.2, 0), ...w("можу", 3.2, 3.5, 0), ...w("А-а-а,", 3.6, 3.9, 1), ...w("допомогти?", 4.0, 4.6, 0)],
    });
    expect(r.segments).toEqual([
      { start: 3.0, end: 4.6, speaker: "ch0", text: "Чим можу допомогти?" },
      { start: 3.6, end: 3.9, speaker: "ch1", text: "А-а-а," },
    ]);
  });

  it("keeps a non-overlapping real turn («Я подумаю.») in its place", () => {
    const r = parseScribeResponse({
      language_code: "ukr",
      words: [...w("Ціна", 8, 9, 0), ...w("5000.", 9, 10, 0), ...w("Я", 10.2, 10.4, 1), ...w("подумаю.", 10.4, 10.9, 1),
        ...w("Що", 11.0, 11.3, 0), ...w("зупиняє?", 11.3, 12, 0)],
    });
    expect(r.segments.map((s) => `${s.start}|${s.speaker}:${s.text}`)).toEqual([
      "8|ch0:Ціна 5000.", "10.2|ch1:Я подумаю.", "11|ch0:Що зупиняє?",
    ]);
  });

  it("merges an overlapping «ага» and keeps chronological order", () => {
    const r = parseScribeResponse({
      language_code: "ukr",
      words: [...w("Лікарка", 3.0, 3.4, 0), ...w("приймає", 3.4, 3.9, 0), ...w("ага", 3.6, 3.8, 1),
        ...w("у", 4.0, 4.1, 0), ...w("четвер.", 4.1, 4.6, 0)],
    });
    expect(r.segments.map((s) => `${s.speaker}:${s.text}`)).toEqual(["ch0:Лікарка приймає у четвер.", "ch1:ага"]);
    const starts = r.segments.map((s) => s.start);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it("never moves a non-overlapping answer «Так.»", () => {
    const r = parseScribeResponse({
      language_code: "ukr",
      words: [...w("Вам", 1.0, 1.3, 0), ...w("зручно", 1.3, 1.8, 0), ...w("Так.", 2.0, 2.3, 1),
        ...w("Записую.", 2.5, 3.0, 0)],
    });
    expect(r.segments.map((s) => `${s.speaker}:${s.text}`)).toEqual(["ch0:Вам зручно", "ch1:Так.", "ch0:Записую."]);
  });

  it("joins a moved backchannel with the same speaker's next turn", () => {
    const r = parseScribeResponse({
      language_code: "ukr",
      words: [...w("Чим", 3.0, 3.2, 0), ...w("можу", 3.2, 3.5, 0), ...w("А-а-а,", 3.6, 3.9, 1),
        ...w("допомогти?", 4.0, 4.6, 0), ...w("Добрий", 4.8, 5.1, 1), ...w("ранок", 5.1, 5.4, 1)],
    });
    expect(r.segments.map((s) => `${s.speaker}:${s.text}`)).toEqual(["ch0:Чим можу допомогти?", "ch1:А-а-а, Добрий ранок"]);
  });

  it("returns no segments for empty words", () => {
    expect(parseScribeResponse({ language_code: "ukr", words: [] }).segments).toEqual([]);
    expect(parseScribeResponse({}).segments).toEqual([]);
  });
});

describe("transcribeAudio", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends scribe_v3 multichannel request and parses it", async () => {
    process.env.ELEVENLABS_API_KEY = "k";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(stereo), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await transcribeAudio(new ArrayBuffer(8), "a.mp3");
    expect(r.channels).toBe(2);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("k");
    const form = init.body as FormData;
    expect(form.get("model_id")).toBe("scribe_v3");
    expect(form.get("use_multi_channel")).toBe("true");
    expect(form.get("timestamps_granularity")).toBe("word");
    expect(form.getAll("keyterms")).toContain("GENEVITY");
  });

  it("retries with diarization when the audio turns out to be mono", async () => {
    process.env.ELEVENLABS_API_KEY = "k";
    const mono = { language_code: "ukr", words: [{ text: "Так", start: 0, end: 1, type: "word", speaker_id: "speaker_0" }] };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: { message: "multichannel requires >1 channel" } }), { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(mono), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await transcribeAudio(new ArrayBuffer(8), "a.mp3");
    expect(r.segments[0].speaker).toBe("speaker_0");
    const form = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as FormData;
    expect(form.get("use_multi_channel")).toBeNull();
    expect(form.get("diarize")).toBe("true");
  });
});
