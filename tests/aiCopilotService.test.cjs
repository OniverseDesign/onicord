const test = require("node:test");
const assert = require("node:assert/strict");

const {
  isLocalEndpoint,
  containsReservedProtocolPrefix,
  canSendAttachmentToEndpoint,
  normalizeBaseUrl,
  extractModelIds,
  parseSseChunk,
  accumulateToolCallDeltas,
} = require("../electron/services/aiCopilotService.cjs");

test("normalizeBaseUrl validates protocol and trims trailing slashes", () => {
  assert.equal(normalizeBaseUrl(""), "");
  assert.equal(normalizeBaseUrl("   "), "");
  assert.equal(normalizeBaseUrl("http://127.0.0.1:11434/v1///"), "http://127.0.0.1:11434/v1");
  assert.equal(normalizeBaseUrl("https://api.openai.com/v1/"), "https://api.openai.com/v1");

  assert.throws(() => normalizeBaseUrl("not-a-url"), /Invalid provider URL/);
  assert.throws(() => normalizeBaseUrl("file:///etc/passwd"), /http:\/\/ or https:\/\//);
  assert.throws(() => normalizeBaseUrl("javascript:alert(1)"), /http:\/\/ or https:\/\//);
});

test("extractModelIds parses OpenAI /v1/models and Ollama /api/tags responses", () => {
  const openAiModels = extractModelIds({
    data: [
      { id: "gpt-4o-mini" },
      { id: "qwen2.5:7b" },
      { id: "gpt-4o-mini" },
      { id: "" },
    ],
  });
  assert.deepEqual(openAiModels, ["gpt-4o-mini", "qwen2.5:7b"]);

  const ollamaModels = extractModelIds({
    models: [
      { name: "llama3.2:latest" },
      { name: "deepseek-r1:8b" },
      { model: "mistral:7b" },
    ],
  });
  assert.deepEqual(ollamaModels, ["deepseek-r1:8b", "llama3.2:latest", "mistral:7b"]);
  assert.deepEqual(extractModelIds(null), []);
});

test("parseSseChunk handles partial lines, content/reasoning events, and [DONE]", () => {
  const chunk1 =
    'data: {"choices":[{"delta":{"reasoning_content":"step 1"}}]}\n' +
    'data: {"choices":[{"delta":{"content":"Hola';
  const res1 = parseSseChunk("", chunk1);
  assert.equal(res1.events.length, 1);
  assert.equal(res1.events[0].choices[0].delta.reasoning_content, "step 1");
  assert.equal(res1.remainder, 'data: {"choices":[{"delta":{"content":"Hola');

  const chunk2 = ' mundo"}}]}\n\n: keepalive\ndata: [DONE]\n';
  const res2 = parseSseChunk(res1.remainder, chunk2);
  assert.equal(res2.events.length, 2);
  assert.equal(res2.events[0].choices[0].delta.content, "Hola mundo");
  assert.deepEqual(res2.events[1], { done: true });
  assert.equal(res2.remainder, "");
});

test("accumulateToolCallDeltas merges streamed tool call fragments across indices", () => {
  const acc = new Map();

  accumulateToolCallDeltas(acc, [
    {
      index: 0,
      id: "call_1",
      type: "function",
      function: { name: "send_chat_", arguments: '{"te' },
    },
    {
      index: 1,
      id: "call_2",
      type: "function",
      function: { name: "react_to_message", arguments: '{"messageId":"m1",' },
    },
  ]);

  accumulateToolCallDeltas(acc, [
    {
      index: 0,
      function: { name: "message", arguments: 'xt":"Hola!"}' },
    },
    {
      index: 1,
      function: { arguments: '"emoji":"🔥"}' },
    },
  ]);

  assert.equal(acc.size, 2);
  assert.equal(acc.get(0).id, "call_1");
  assert.equal(acc.get(0).function.name, "send_chat_message");
  assert.equal(acc.get(0).function.arguments, '{"text":"Hola!"}');
  assert.equal(acc.get(1).id, "call_2");
  assert.equal(acc.get(1).function.name, "react_to_message");
  assert.equal(acc.get(1).function.arguments, '{"messageId":"m1","emoji":"🔥"}');
});

test("accumulateToolCallDeltas preserves Gemini extra_content.thought_signature across chunks", () => {
  const acc = new Map();

  accumulateToolCallDeltas(acc, [
    {
      index: 0,
      id: "call_gemini_1",
      type: "function",
      extra_content: {
        google: {
          thought_signature: "sig_abc123",
        },
      },
      function: { name: "send_chat_message", arguments: '{"text":"Prueba"}' },
    },
  ]);

  accumulateToolCallDeltas(acc, [
    {
      index: 0,
      function: { arguments: "" },
    },
  ]);

  assert.equal(acc.get(0).extra_content?.google?.thought_signature, "sig_abc123");
});

test("isLocalEndpoint identifies loopback URLs vs external endpoints", () => {
  assert.equal(isLocalEndpoint("http://127.0.0.1:11434/v1"), true);
  assert.equal(isLocalEndpoint("http://localhost:1234/v1"), true);
  assert.equal(isLocalEndpoint("http://[::1]:8080/v1"), true);
  assert.equal(isLocalEndpoint("https://generativelanguage.googleapis.com/v1beta/openai"), false);
  assert.equal(isLocalEndpoint("https://api.openai.com/v1"), false);
  assert.equal(isLocalEndpoint(""), false);
});

test("canSendAttachmentToEndpoint blocks other users attachments on external APIs", () => {
  assert.equal(
    canSendAttachmentToEndpoint({
      baseUrl: "http://127.0.0.1:11434/v1",
      authorId: "peer_2",
      currentUserId: "user_1",
    }).allowed,
    true
  );

  assert.equal(
    canSendAttachmentToEndpoint({
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      authorId: "user_1",
      currentUserId: "user_1",
    }).allowed,
    true
  );

  const blocked = canSendAttachmentToEndpoint({
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    authorId: "peer_2",
    currentUserId: "user_1",
  });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, "external_peer_attachment_blocked");
});

test("containsReservedProtocolPrefix detects internal Onicord message prefixes", () => {
  assert.equal(containsReservedProtocolPrefix("[EDIT_MESSAGE]:{}"), true);
  assert.equal(containsReservedProtocolPrefix("[PIN_ACTION]:{}"), true);
  assert.equal(containsReservedProtocolPrefix("Hola\n[REACTION_ACTION]:{}"), true);
  assert.equal(containsReservedProtocolPrefix("[plugin_embed]:{}"), true);
  assert.equal(containsReservedProtocolPrefix("Prueba de IA normal"), false);
});
