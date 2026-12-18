// Run with node --test tests/live.test.cjs. No browser, network or provider key required.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const html = readFileSync(join(__dirname, "..", "index.html"), "utf8");
const section = (start, end) => {
  const a = html.indexOf(start), b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `Missing script section ${start}`);
  return html.slice(a, b);
};
const script = new vm.Script([
  section("function toggleMic()", "typed.addEventListener(\"keydown\""),
  section("const OAI_URL =", "// First launch only:")
].join("\n"));
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(status = 200) {
  const noop = () => {}, fields = new Map(), sent = [], sessions = [], backup = [], tracks = [], logs = [];
  const $ = id => {
    if (!fields.has(id)) fields.set(id, { id, value: "", dataset: {}, setAttribute: noop, addEventListener: noop, blur: noop, pause: noop });
    return fields.get(id);
  };
  class Peer {
    addTrack(t) { this.track = t; }
    addTransceiver() { return { sender: { replaceTrack: async t => this.addTrack(t) } }; }
    createDataChannel() {
      return this.channel = { readyState: "open", send: data => sent.push(JSON.parse(data)), close: noop };
    }
    async createOffer() { return { sdp: "offer" }; }
    async setLocalDescription() {}
    async setRemoteDescription() { this.channel.onopen(); }
    getSenders() { return []; }
    close() { this.closed = true; }
  }
  const brain = { name: "Winslow", persona: "Test persona", openaiKey: "dummy", memory: [], history: [], convo: false };
  const app = {
    document: { getElementById: $, hidden: false, body: { classList: { add: noop, remove: noop, toggle: noop } } },
    navigator: { onLine: true, mediaDevices: { async getUserMedia() {
      const t = { stop() { this.stopped = true; } };
      tracks.push(t);
      return { getTracks: () => [t], getAudioTracks: () => [t] };
    } } },
    RTCPeerConnection: Peer, isSecureContext: true, addEventListener: noop, AbortController,
    async fetch(url, options) {
      if (url.endsWith("/calls")) return new Response("answer");
      sessions.push(JSON.parse(options.body).session);
      if (status === "offline") throw Error("offline");
      return Response.json(status === 200 ? { value: "ephemeral" } : { error: { message: "Unavailable" } }, { status });
    },
    $, brain, live: null, DEFAULTS: { liveMaxMin: 10, liveIdleMin: 2 }, MEM_CATS: { fact: "Fact" },
    MIC_CONSTRAINTS: {}, AFTER_SPEECH_MS: 300, SECRET_RE: /fake-secret/g,
    busy: false, ringing: [], listening: false, rec: null, listenGen: 0, staged: null, capturing: false,
    pendingBrief: false, pendingSpend: null, pendingConfirm: null, convo: false, mood: "neutral", camGen: 0,
    camOpening: false, clipRec: null, sayHide: null, dashIsOpen: () => false, isSpeaking: () => false,
    unlockSpeech: noop, bargeOn: () => false, bumpIdle: noop, endConvo: noop, hideDock: noop,
    setTimeout: noop, clearTimeout: noop, setInterval: noop, clearInterval: noop, save: noop, show: noop,
    chirp: noop, mouthOff: noop, setMood: m => app.mood = m, poke: noop, micApplied: noop,
    touchEndsDream: noop, wakeRelease: noop, audioBedStop: noop, notePresence: noop,
    addr: () => "sir", scrub: String, esc: String, mmss: String, nowText: () => "Today", moodPrompt: () => "",
    memoryPromptLines: () => brain.memory.map(e => e.text).join("\n"), rememberFact: e => { brain.memory.push(e); return e; },
    heardHook: noop, logEvent: (type, text) => logs.push({ type, text }),
    updateSendBtn: noop, clearStaged: noop, think: text => backup.push(text), startListening: () => backup.push("mic"),
    previewOpen: () => false, openPreview: async () => { app.camGen++; app.previewOpen = () => true; return true; },
    grabFrame: async () => "data:image/jpeg;base64,dGVzdA==", camLabel: () => "front", sleep: async () => {},
    closePreview: () => { app.previewOpen = () => false; }, displayFrom: r => r.display,
    addNote: (note, sources, frame) => app.card = { note, frame }, openDashboard: tab => app.tab = tab
  };
  app.window = app;
  script.runInNewContext(app);
  const type = text => { $("typed").value = text; app.sendTyped(); };
  const reply = (id, output = [], status = "completed") => {
    app.liveEvent({ type: "response.created", response: { id } });
    return app.liveDone({ id, output, status });
  };
  return { app, brain, sessions, tracks, backup, sent, logs, type, reply };
}

test("typed turns queue once, then the mic joins the same session", async () => {
  const { app, type, sessions, tracks, sent, reply, brain } = fixture();
  type("Hello"); type("Still there?");
  await settle();
  assert.deepEqual(sent.slice(0, 2).map(e => e.item.content[0].text), ["Hello", "Still there?"]);
  assert.equal(sent[2].type, "response.create");
  assert.equal(tracks.length, 0);
  await reply("one", [{ content: [{ transcript: "Indeed." }] }]);
  app.toggleMic();
  await settle();
  assert.equal(sessions.length, 1);
  assert.equal(tracks.length, 1);
  assert.equal(app.live.pc.track, tracks[0]);
  assert.match(sessions[0].instructions, /British accent/);
  assert.deepEqual(sessions[0].tools.map(t => t.name), ["emote", "show", "look", "remember"]);
  assert.match(brain.history.at(-1).content, /Indeed/);
  app.liveStop("tap");
  assert.ok(tracks[0].stopped);
});

test("missing key, rejected keys, rate limits, network failure and opt-out use the old brain", async () => {
  for (const status of [0, 401, 429, "offline", "disabled"]) {
    const { app, brain, type, backup, sessions } = fixture(status);
    if (!status) brain.openaiKey = "";
    if (status === "disabled") brain.liveMain = false;
    type("Hello");
    await settle();
    assert.deepEqual(backup, ["Hello"]);
    assert.equal(app.live, null);
    if (status === "disabled") assert.equal(sessions.length, 0);
    else assert.equal(app.$("liveState").textContent, "Using my backup brain");
  }
});

test("quota failure forwards a completed spoken request once, then closes the mic", async () => {
  const { app, tracks, backup } = fixture();
  app.toggleMic();
  await settle();
  app.liveEvent({ type: "conversation.item.input_audio_transcription.completed", transcript: "What time is it?", item_id: "u" });
  await app.liveDone({ id: "a", status: "failed", status_details: { error: { code: "insufficient_quota" } } });
  assert.deepEqual(backup, ["What time is it?"]);
  assert.ok(tracks[0].stopped);
});

test("session expiry carries context and replays only unanswered text", async () => {
  const { app, type, sessions, reply, brain, sent } = fixture();
  type("Tell me about clocks.");
  await settle();
  await reply("first", [{ content: [{ transcript: "They keep time." }] }]);
  type("And watches?");
  const prior = app.live;
  app.liveEvent({ type: "error", error: { code: "session_expired" } });
  await settle();
  assert.ok(prior.pc.closed);
  assert.match(sessions[1].instructions, /They keep time/);
  assert.doesNotMatch(sessions[1].instructions, /And watches/);
  assert.equal(sent.at(-2).item.content[0].text, "And watches?");
  assert.equal(brain.history.filter(m => m.content === "And watches?").length, 1);
  app.liveStop("hidden");
  prior.dc.onclose();
  assert.equal(app.live, null);
});

test("renewal keeps the mic choice and silence clock, then idle ends the call", async () => {
  const { app, sessions, tracks } = fixture();
  app.toggleMic();
  await settle();
  const prior = app.live;
  prior.lastVoiceAt -= 30000;
  app.liveEvent({ type: "session.created", session: { expires_at: Date.now() / 1000 + 10 } });
  app.liveTick(prior.gen);
  await settle();
  assert.equal(sessions.length, 2);
  assert.equal(app.live.lastVoiceAt, prior.lastVoiceAt);
  assert.ok(tracks[0].stopped);
  assert.equal(app.live.pc.track, tracks[1]);
  app.live.lastVoiceAt -= 120000;
  app.liveTick(app.live.gen);
  assert.equal(app.live.state, "ending");
  assert.equal(tracks[1].enabled, false);
  app.liveEvent({ type: "session.ended" });
  assert.equal(app.live, null);
  assert.equal(sessions.length, 2);
});

test("late speech transcription precedes the answer in history and is logged once", async () => {
  const { app, reply, brain, logs } = fixture();
  app.toggleMic();
  await settle();
  app.liveEvent({ type: "input_audio_buffer.speech_started", item_id: "u" });
  app.liveEvent({ type: "input_audio_buffer.speech_stopped", item_id: "u" });
  await reply("a", [{ content: [{ transcript: "Of course." }] }]);
  const event = { type: "conversation.item.input_audio_transcription.completed", item_id: "u", transcript: "Are you ready?" };
  app.liveEvent(event);
  app.liveEvent(event);
  assert.equal(brain.history[0].content, event.transcript);
  assert.match(brain.history[1].content, /Of course/);
  assert.equal(logs.filter(e => e.type === "heard").length, 1);
  assert.equal(app.live.pending.length, 0);
});

test("interrupting a pending look releases the camera and sends no late image or reply", async () => {
  const { app, type, reply, sent } = fixture();
  type("Take a look");
  await settle();
  let finish;
  app.grabFrame = () => new Promise(resolve => { finish = resolve; });
  const looking = reply("a", [{ type: "function_call", name: "look", call_id: "camera", arguments: "{}" }]);
  await settle();
  type("Never mind");
  assert.equal(app.previewOpen(), false);
  const result = sent.find(e => e.item?.call_id === "camera");
  assert.equal(JSON.parse(result.item.output).ok, false);
  assert.equal(sent.at(-2).item.content[0].text, "Never mind");
  const count = sent.length;
  finish("data:image/jpeg;base64,dGVzdA==");
  await looking;
  assert.equal(sent.length, count);
  assert.equal(app.live.lastLook, null);
});

test("live tools share a single frame, log actions, and ignore cancelled or repeated calls", async () => {
  const { app, type, reply, brain, sent, logs } = fixture();
  type("Look and show me");
  await settle();
  const tool = (name, args) => ({ type: "function_call", name, call_id: name, arguments: JSON.stringify(args) });
  const remember = tool("remember", { fact: "Prefers tea" });
  await reply("interrupted", [remember], "cancelled");
  assert.equal(brain.memory.length, 0);
  await reply("tools", [tool("look", {}), tool("show", { title: "Desk", text: "A lamp", image_from_last_look: true }),
    tool("emote", { emotion: "happy" }), remember, remember]);
  assert.equal(brain.memory.length, 1);
  assert.equal(app.mood, "happy");
  assert.equal(app.previewOpen(), false);
  assert.equal(app.tab, "notes");
  assert.equal(sent.find(e => e.item?.content?.[0].type === "input_image").item.content[0].image_url, app.card.frame);
  assert.doesNotMatch(JSON.stringify({ brain, logs }), /base64/);
  assert.match(JSON.stringify(brain.history), /Showed card/);
  assert.ok(logs.some(e => e.text.includes("Looked")));
});
