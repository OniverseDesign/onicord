const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function loadEsm(relPath) {
  const fullUrl = pathToFileURL(path.resolve(__dirname, "..", relPath)).href;
  return import(fullUrl);
}

test("computeFirstUnreadIndex: locates first unread message by lastReadMessageId skipping self messages", async () => {
  const { computeFirstUnreadIndex } = await loadEsm("src/lib/unreadDividerUtils.ts");
  const messages = [
    { id: "m1", authorId: "u2", timestamp: 1000 },
    { id: "m2", authorId: "u1", timestamp: 2000 }, // self
    { id: "m3", authorId: "u2", timestamp: 3000 },
    { id: "m4", authorId: "u3", timestamp: 4000 },
  ];

  assert.equal(
    computeFirstUnreadIndex(messages, {
      lastReadMessageId: "m1",
      lastReadTimestamp: 1000,
      currentUserId: "u1",
    }),
    2
  );
});

test("computeFirstUnreadIndex: falls back to timestamp and unreadCount", async () => {
  const { computeFirstUnreadIndex } = await loadEsm("src/lib/unreadDividerUtils.ts");
  const messages = [
    { id: "m1", authorId: "u2", timestamp: 1000 },
    { id: "m2", authorId: "u2", timestamp: 2500 },
    { id: "m3", authorId: "u2", timestamp: 3500 },
  ];

  assert.equal(
    computeFirstUnreadIndex(messages, {
      lastReadTimestamp: 2000,
      currentUserId: "u1",
    }),
    1
  );

  assert.equal(
    computeFirstUnreadIndex(messages, {
      unreadCount: 2,
      currentUserId: "u1",
    }),
    1
  );

  assert.equal(
    computeFirstUnreadIndex(messages, {
      lastReadTimestamp: 5000,
      currentUserId: "u1",
    }),
    -1
  );
});

test("groupMembersByActivity: groups game + app + playing variants in the same voice channel", async () => {
  const { groupMembersByActivity } = await loadEsm("src/lib/memberActivityGrouping.ts");
  const members = [
    { id: "u1", nickname: "Alice", status: "online", activity: { name: "Counter-Strike 2", type: "game" } },
    { id: "u2", nickname: "Bob", status: "online", activity: { name: "Counter Strike 2™", type: "app" } },
    { id: "u3", nickname: "Charlie", status: "online", activity: { name: "Counter: Strike 2", type: "playing" } },
    { id: "u4", nickname: "Dana", status: "online", activity: { name: "Steam", type: "launcher" } },
    { id: "u5", nickname: "Eve", status: "online", activity: { name: "Steam", type: "launcher" } },
  ];
  const voiceMembers = [
    { id: "u1", channelId: "vc-1" },
    { id: "u2", channelId: "vc-1" },
    { id: "u3", channelId: "vc-1" },
  ];

  const result = groupMembersByActivity({ members, voiceMembers });
  assert.equal(result.activityGroups.length, 1);
  assert.equal(result.activityGroups[0].members.length, 3);
  assert.deepEqual(
    result.activityGroups[0].members.map((m) => m.id),
    ["u1", "u2", "u3"]
  );
  assert.deepEqual(
    result.justOnline.map((m) => m.id),
    ["u4", "u5"]
  );
  assert.equal(result.inVoice.length, 0);
});

test("groupMembersByActivity: groups client (e.g. League of Legends in menus) only when in same voice channel", async () => {
  const { groupMembersByActivity } = await loadEsm("src/lib/memberActivityGrouping.ts");
  const members = [
    { id: "u1", nickname: "Oniverse", status: "online", activity: { name: "League of Legends", type: "client" } },
    { id: "u2", nickname: "Juancarlo", status: "idle", activity: { name: "League of Legends", type: "client" } },
  ];

  // Not in voice -> not grouped
  const noVoice = groupMembersByActivity({ members, voiceMembers: [] });
  assert.equal(noVoice.activityGroups.length, 0);
  assert.equal(noVoice.justOnline.length, 2);

  // Different voice channels -> not grouped
  const diffVoice = groupMembersByActivity({
    members,
    voiceMembers: [
      { id: "u1", channelId: "vc-1" },
      { id: "u2", channelId: "vc-2" },
    ],
  });
  assert.equal(diffVoice.activityGroups.length, 0);
  assert.equal(diffVoice.inVoice.length, 2);

  // Same voice channel -> grouped together, not duplicated in inVoice
  const sameVoice = groupMembersByActivity({
    members,
    voiceMembers: [
      { id: "u1", channelId: "vc-1" },
      { id: "u2", channelId: "vc-1" },
    ],
  });
  assert.equal(sameVoice.activityGroups.length, 1);
  assert.equal(sameVoice.activityGroups[0].displayName, "League of Legends");
  assert.equal(sameVoice.activityGroups[0].members.length, 2);
  assert.equal(sameVoice.inVoice.length, 0);
});

test("groupMembersByActivity: groups Cinema details with movie type and voice fallback for self", async () => {
  const { groupMembersByActivity } = await loadEsm("src/lib/memberActivityGrouping.ts");
  const members = [
    { id: "self", isSelf: true, nickname: "Me", status: "online", activity: null },
    { id: "u2", nickname: "Bob", status: "online", activity: { name: "Interstellar", type: "watching" } },
    { id: "u3", nickname: "Carol", status: "offline", activity: { name: "Interstellar", type: "movie" } },
  ];
  const voiceMembers = [
    {
      id: "profile-1",
      isSelf: true,
      channelId: "vc-1",
      activity: { name: "Cinema", details: "Viendo Interstellar", type: "movie", source: "addon:onicord-cinema" },
    },
    { id: "u2", channelId: "vc-1" },
  ];

  const result = groupMembersByActivity({ members, voiceMembers });
  assert.equal(result.activityGroups.length, 1);
  assert.equal(result.activityGroups[0].type, "movie");
  assert.equal(result.activityGroups[0].members.length, 2);
  assert.equal(result.inVoice.length, 0);
});

test("groupMembersByActivity: propagates LAN and Remote Play capabilities for shared activity groups", async () => {
  const { groupMembersByActivity, getActivityMultiplayerCapabilities } = await loadEsm("src/lib/memberActivityGrouping.ts");

  const emptyCaps = getActivityMultiplayerCapabilities({ name: "Notepad", type: "app" });
  assert.equal(emptyCaps.lan, false);
  assert.equal(emptyCaps.remotePlay, false);
  assert.deepEqual(emptyCaps.defaultPorts, []);

  const members = [
    {
      id: "u1",
      nickname: "Alice",
      status: "online",
      activity: {
        name: "Dolphin",
        type: "game",
        multiplayer: { lan: true, remotePlay: true, defaultPorts: [2626], maxLocalPlayers: 4 },
      },
    },
    {
      id: "u2",
      nickname: "Bob",
      status: "online",
      activity: {
        name: "Dolphin",
        type: "game",
      },
    },
  ];
  const voiceMembers = [
    { id: "u1", channelId: "vc-1" },
    { id: "u2", channelId: "vc-1" },
  ];

  const result = groupMembersByActivity({ members, voiceMembers });
  assert.equal(result.activityGroups.length, 1);
  assert.equal(result.activityGroups[0].supportsLan, true);
  assert.equal(result.activityGroups[0].supportsRemotePlay, true);
  assert.deepEqual(result.activityGroups[0].multiplayer.defaultPorts, [2626]);
  assert.equal(result.activityGroups[0].multiplayer.maxLocalPlayers, 4);
});

test("groupMembersByActivity: matches voiceMembers when members.id differs from voiceMembers.id via peerId", async () => {
  const { groupMembersByActivity } = await loadEsm("src/lib/memberActivityGrouping.ts");
  const members = [
    {
      id: "user-self",
      isSelf: true,
      nickname: "Me",
      status: "online",
      activity: { name: "Vampire Survivors", type: "game", multiplayer: { lan: false, remotePlay: true } },
    },
    {
      id: "user-2",
      peerId: "peer-2",
      nickname: "Local User 2",
      status: "online",
      activity: { name: "Vampire Survivors", type: "game", multiplayer: { lan: false, remotePlay: true } },
    },
  ];
  const voiceMembers = [
    { id: "user-self", isSelf: true, channelId: "vc-1" },
    { id: "peer-2", peerId: "peer-2", channelId: "vc-1" },
  ];

  const result = groupMembersByActivity({ members, voiceMembers });
  assert.equal(result.activityGroups.length, 1);
  assert.equal(result.activityGroups[0].displayName, "Vampire Survivors");
  assert.equal(result.activityGroups[0].supportsRemotePlay, true);
  assert.equal(result.activityGroups[0].members.length, 2);
  assert.equal(result.inVoice.length, 0);
});
