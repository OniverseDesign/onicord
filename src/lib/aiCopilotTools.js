import {
  WB_COLORS,
  WB_SHAPES,
  WB_CONNECTORS,
  createWbId,
} from "../components/whiteboard/whiteboardConstants";

export const INTERNAL_PROTOCOL_PREFIXES = [
  "[REACTION_ACTION]:",
  "[EDIT_MESSAGE]:",
  "[FORWARD_MESSAGE]:",
  "[PLUGIN_EMBED]:",
  "[PLUGIN_ACTION]:",
  "[WHITEBOARD_ACTION]:",
  "[CINEMA_ACTION]:",
  "[FILE_ATTACHMENT]:",
];

export const TOOL_RISK_LEVELS = {
  read_channel_history: "read",
  get_room_members: "read",
  get_room_overview: "read",
  inspect_message: "read",
  whiteboard_read_elements: "read",
  get_safe_app_settings: "read",
  send_chat_message: "write",
  react_to_message: "write",
  invoke_addon_command: "write",
  whiteboard_create_diagram: "write",
  whiteboard_update_elements: "write",
  whiteboard_clear: "sensitive",
  update_app_setting: "sensitive",
};

export function isLocalEndpoint(baseUrl) {
  const raw = String(baseUrl || "").trim();
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    const host = String(parsed.hostname || "").toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  } catch (_) {
    return false;
  }
}

export function containsReservedProtocolPrefix(text) {
  const raw = String(text || "");
  if (!raw.trim()) return false;
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim().toUpperCase();
    if (!trimmed) continue;
    if (INTERNAL_PROTOCOL_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
      return true;
    }
  }
  return false;
}

export function shouldAutoApproveTool(config, toolName) {
  const risk = TOOL_RISK_LEVELS[toolName] || "write";
  if (risk === "sensitive") {
    return false; // Always requires manual confirmation, immune to Turbo
  }
  const mode = config?.approvalMode || "auto";
  if (mode === "turbo") return true;
  if (mode === "request") return false;
  if (risk === "read") {
    return config?.autoApproveTools?.read_channel_history !== false;
  }
  return Boolean(config?.autoApproveTools?.[toolName]);
}

const VALID_SHAPE_KINDS = new Set(WB_SHAPES.map((s) => s.kind));
const VALID_CONNECTOR_KINDS = new Set(WB_CONNECTORS.map((c) => c.kind));
const COLOR_BY_ID = new Map(WB_COLORS.map((c) => [c.id, c]));

export const SAFE_APP_SETTINGS_SCHEMA = {
  themeMode: {
    type: "enum",
    values: ["dark", "light"],
    label: "Theme mode",
  },
  "general.zoomLevel": {
    type: "number",
    min: 80,
    max: 150,
    integer: true,
    label: "UI Zoom (%)",
  },
  "general.blurNsfwContent": {
    type: "boolean",
    label: "Blur NSFW content",
  },
  "general.alwaysRelayVoice": {
    type: "boolean",
    label: "Always relay voice (TURN)",
  },
  "general.streamerMode": {
    type: "boolean",
    label: "Streamer mode",
  },
  "general.enableOpenGraph": {
    type: "boolean",
    label: "OpenGraph link previews",
  },
  "general.enableNotifications": {
    type: "boolean",
    label: "Notifications",
  },
  "general.sfxLevel": {
    type: "number",
    min: 0,
    max: 3,
    integer: true,
    label: "Interface SFX level",
  },
  "overlay.enabled": {
    type: "boolean",
    label: "In-game voice overlay",
  },
  "overlay.opacity": {
    type: "number",
    min: 0.2,
    max: 1.0,
    integer: false,
    label: "Overlay opacity",
  },
  "audio.isMuted": {
    type: "boolean",
    label: "Microphone muted",
  },
  "audio.isDeafened": {
    type: "boolean",
    label: "Audio deafened",
  },
  "audio.inputVolume": {
    type: "number",
    min: 0,
    max: 200,
    integer: true,
    label: "Microphone volume",
  },
  "audio.outputVolume": {
    type: "number",
    min: 0,
    max: 200,
    integer: true,
    label: "Output volume",
  },
  "audio.noiseSuppression": {
    type: "boolean",
    label: "Noise suppression",
  },
  "audio.echoCancellation": {
    type: "boolean",
    label: "Echo cancellation",
  },
  "audio.autoGainControl": {
    type: "boolean",
    label: "Auto gain control",
  },
  "audio.autoDucking": {
    type: "boolean",
    label: "Audio auto-ducking",
  },
};

export function validateSafeSettingPatch(key, rawValue) {
  const spec = SAFE_APP_SETTINGS_SCHEMA[key];
  if (!spec) {
    return {
      ok: false,
      forbidden: true,
      error: `Setting "${key}" is forbidden or outside the safe allowlist.`,
    };
  }

  if (spec.type === "boolean") {
    if (typeof rawValue === "boolean") return { ok: true, value: rawValue, spec };
    if (rawValue === "true") return { ok: true, value: true, spec };
    if (rawValue === "false") return { ok: true, value: false, spec };
    return { ok: false, error: `Setting "${key}" expects a boolean.` };
  }

  if (spec.type === "enum") {
    const val = String(rawValue || "").trim().toLowerCase();
    if (!spec.values.includes(val)) {
      return { ok: false, error: `Setting "${key}" must be one of: ${spec.values.join(", ")}.` };
    }
    return { ok: true, value: val, spec };
  }

  if (spec.type === "number") {
    const num = Number(rawValue);
    if (!Number.isFinite(num)) {
      return { ok: false, error: `Setting "${key}" expects a number.` };
    }
    const clamped = Math.min(spec.max, Math.max(spec.min, num));
    const finalVal = spec.integer ? Math.round(clamped) : Math.round(clamped * 100) / 100;
    return { ok: true, value: finalVal, spec };
  }

  return { ok: false, error: "Unsupported setting type." };
}

function extractUrls(text) {
  if (typeof text !== "string" || !text) return [];
  const matches = text.match(/https?:\/\/[^\s<>()]+/gi);
  return matches ? Array.from(new Set(matches)).slice(0, 6) : [];
}

function decodePluginEmbed(rawText) {
  if (typeof rawText !== "string") return null;
  const idx = rawText.indexOf("[PLUGIN_EMBED]:");
  if (idx === -1) return null;
  const jsonPart = rawText.slice(idx + "[PLUGIN_EMBED]:".length).trim();
  try {
    const parsed = JSON.parse(jsonPart);
    const data = parsed?.data || {};
    const type = parsed?.type || "embed";
    if (type === "poll") {
      const options = Array.isArray(data.options)
        ? data.options.map((o) => `${o.text} (${Array.isArray(o.voters) ? o.voters.length : 0} votes)`)
        : [];
      return {
        pluginId: parsed.pluginId,
        type,
        summary: `Poll: "${data.question || ""}" [${options.join("; ")}]`,
      };
    }
    if (type === "activity_invite") {
      return {
        pluginId: parsed.pluginId,
        type,
        summary: `Activity Invite: ${data.title || "Activity"} (${data.providerName || parsed.pluginId || ""})`,
      };
    }
    return {
      pluginId: parsed.pluginId,
      type,
      summary: `${data.title || type}${data.url ? ` (${data.url})` : ""}${data.subtitle ? ` — ${data.subtitle}` : ""}`,
    };
  } catch (_) {
    return null;
  }
}

export function extractAttachmentInfo(msg) {
  if (!msg) return null;
  if (msg.filePath || msg.fileName) {
    return {
      filePath: msg.filePath || null,
      fileName: msg.fileName || "attachment",
      fileSize: msg.fileSize || null,
      fileType: msg.fileType || null,
      authorId: msg.authorId || null,
    };
  }
  const text = String(msg.text || msg.content || "");
  const marker = "[FILE_ATTACHMENT]:";
  const idx = text.indexOf(marker);
  if (idx === -1) return null;
  try {
    const parsed = JSON.parse(text.slice(idx + marker.length).trim());
    return {
      filePath: parsed.filePath || null,
      fileName: parsed.fileName || parsed.name || "attachment",
      fileSize: parsed.fileSize || parsed.size || null,
      fileType: parsed.fileType || parsed.type || null,
      authorId: msg.authorId || null,
    };
  } catch (_) {
    return null;
  }
}

export function summarizeMessageForAi(msg, maxChars = 600) {
  if (!msg) return null;
  const rawText = String(msg.text || msg.content || "");
  const embed = decodePluginEmbed(rawText);
  const attachment = extractAttachmentInfo(msg);

  let cleanText = rawText;
  if (rawText.includes("[FILE_ATTACHMENT]:")) {
    cleanText = rawText.split("[FILE_ATTACHMENT]:")[0].trim();
  }
  if (embed) {
    cleanText = `[Embed ${embed.pluginId || "addon"}] ${embed.summary}`;
  }

  const urls = extractUrls(cleanText);
  const author = msg.authorNickname || msg.authorName || msg.complementName || "User";
  const attachmentNote = attachment ? ` [attachment: ${attachment.fileName}]` : "";

  return {
    id: msg.id,
    author,
    authorId: msg.authorId || null,
    text: `${cleanText.trim().slice(0, maxChars)}${attachmentNote}`,
    urls,
    embed,
    attachment,
    reactions: msg.reactions || null,
    timestamp: msg.timestamp,
  };
}

export const MAX_WHITEBOARD_ELEMENTS_PER_CALL = 40;

/**
 * Builds validated WhiteboardElement objects (shapes, text, tables, connectors)
 * with automatic grid/flow layout when coordinates are omitted.
 */
export function buildDiagramElements({ nodes = [], edges = [], startX = 120, startY = 120 } = {}) {
  const safeNodes = Array.isArray(nodes) ? nodes : [];
  const safeEdges = Array.isArray(edges) ? edges : [];

  if (safeNodes.length + safeEdges.length > MAX_WHITEBOARD_ELEMENTS_PER_CALL) {
    throw new Error(
      `Whiteboard diagram exceeds max ${MAX_WHITEBOARD_ELEMENTS_PER_CALL} elements per call.`
    );
  }
  if (safeNodes.length === 0) {
    throw new Error("At least one node is required to create a whiteboard diagram.");
  }

  const idMap = new Map();
  const createdNodes = [];
  const baseX = Number.isFinite(Number(startX)) ? Number(startX) : 120;
  const baseY = Number.isFinite(Number(startY)) ? Number(startY) : 120;
  const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(safeNodes.length))));
  const cellW = 240;
  const cellH = 140;

  safeNodes.forEach((node, index) => {
    const key = String(node?.id || `node_${index}`);
    const wbId = createWbId();
    idMap.set(key, wbId);

    const col = Number.isInteger(node?.col) ? node.col : index % cols;
    const row = Number.isInteger(node?.row) ? node.row : Math.floor(index / cols);

    const x = Number.isFinite(Number(node?.x)) ? Number(node.x) : baseX + col * cellW;
    const y = Number.isFinite(Number(node?.y)) ? Number(node.y) : baseY + row * cellH;
    const w = Math.max(80, Math.min(480, Number(node?.w) || 180));
    const h = Math.max(48, Math.min(360, Number(node?.h) || 76));

    const color = COLOR_BY_ID.get(node?.color) || COLOR_BY_ID.get("lavender");
    const shapeKind = VALID_SHAPE_KINDS.has(node?.shape) ? node.shape : "rect";
    const isTextOnly = node?.type === "text";

    const element = isTextOnly
      ? {
          id: wbId,
          type: "text",
          x,
          y,
          w,
          h,
          text: String(node?.label || node?.text || "").slice(0, 500),
          style: {
            fill: "transparent",
            stroke: color.stroke,
            fontSizeToken: "base",
            fontSize: 15,
          },
        }
      : {
          id: wbId,
          type: "shape",
          x,
          y,
          w,
          h,
          text: String(node?.label || node?.text || "").slice(0, 500),
          style: {
            fill: color.fill,
            stroke: color.stroke,
            strokeWidth: 2,
            strokeStyle: "solid",
            shapeKind,
            borderRadius: shapeKind === "rect" ? 12 : 0,
            fontSizeToken: "sm",
            fontSize: 14,
          },
        };

    createdNodes.push(element);
  });

  const nodeByWbId = new Map(createdNodes.map((n) => [n.id, n]));
  const createdEdges = [];

  for (const edge of safeEdges) {
    const fromWbId = idMap.get(String(edge?.from || ""));
    const toWbId = idMap.get(String(edge?.to || ""));
    if (!fromWbId || !toWbId || fromWbId === toWbId) continue;

    const fromNode = nodeByWbId.get(fromWbId);
    const toNode = nodeByWbId.get(toWbId);
    if (!fromNode || !toNode) continue;

    const dx = toNode.x + toNode.w / 2 - (fromNode.x + fromNode.w / 2);
    const dy = toNode.y + toNode.h / 2 - (fromNode.y + fromNode.h / 2);
    const horizontal = Math.abs(dx) >= Math.abs(dy);

    const fromSide = horizontal ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
    const toSide = horizontal ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom";

    const connectorKind = VALID_CONNECTOR_KINDS.has(edge?.connector) ? edge.connector : "arrow";
    const edgeColor = COLOR_BY_ID.get(edge?.color);

    createdEdges.push({
      id: createWbId(),
      type: "connector",
      fromId: fromWbId,
      fromSide,
      toId: toWbId,
      toSide,
      x1: fromNode.x + fromNode.w / 2,
      y1: fromNode.y + fromNode.h / 2,
      x2: toNode.x + toNode.w / 2,
      y2: toNode.y + toNode.h / 2,
      ...(edge?.label ? { text: String(edge.label).slice(0, 120) } : {}),
      style: {
        stroke: edgeColor ? edgeColor.stroke : "#A1A1AA",
        strokeWidth: 2.5,
        connectorKind,
      },
    });
  }

  return {
    elements: [...createdNodes, ...createdEdges],
    nodeCount: createdNodes.length,
    edgeCount: createdEdges.length,
    idMap: Object.fromEntries(idMap.entries()),
  };
}

export const COPILOT_TOOLS = [
  {
    type: "function",
    function: {
      name: "read_channel_history",
      description:
        "Reads the most recent decrypted messages from the active channel (or a @-linked channel in the same server).",
      parameters: {
        type: "object",
        properties: {
          channelId: {
            type: "string",
            description: "Optional channel ID from the same server (only if explicitly linked by the user).",
          },
          limit: {
            type: "number",
            description: "Maximum number of recent messages to read (between 1 and 100).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "inspect_message",
      description:
        "Reads the full untruncated content, decoded embeds, attachments metadata, and reactions of a specific message ID.",
      parameters: {
        type: "object",
        properties: {
          messageId: { type: "string", description: "Target message ID." },
          channelId: { type: "string", description: "Optional channel ID if inspecting another linked channel." },
        },
        required: ["messageId"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_room_members",
      description: "Lists members in the current server with their nicknames, IDs, roles, and voice/online presence.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_room_overview",
      description:
        "Returns the server's channels (text, forum, whiteboard, voice) and enabled addons/slash commands.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "send_chat_message",
      description:
        "Sends a plain text message to the active Onicord channel on behalf of the user (internal protocol prefixes are blocked).",
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "The exact message text to post in the channel.",
          },
        },
        required: ["text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "react_to_message",
      description:
        "Adds or toggles an emoji reaction on a specific message in the active channel.",
      parameters: {
        type: "object",
        properties: {
          messageId: {
            type: "string",
            description: "The ID of the target message.",
          },
          emoji: {
            type: "string",
            description:
              "A Unicode emoji character (👍, 🔥, 😂) or Onicord custom emoji shortcode (pepehacker or :pepehacker:).",
          },
        },
        required: ["messageId", "emoji"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "invoke_addon_command",
      description:
        "Executes a slash command from an addon currently enabled in this server (e.g., /roll, /p, /g, /y).",
      parameters: {
        type: "object",
        properties: {
          command: {
            type: "string",
            description: "Slash command starting with '/', e.g. '/roll' or '/p'.",
          },
          args: {
            type: "string",
            description: "Optional arguments string passed after the command.",
          },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "whiteboard_read_elements",
      description:
        "Reads active elements (shapes, text, connectors) in the active whiteboard channel or a specified whiteboard channel ID.",
      parameters: {
        type: "object",
        properties: {
          channelId: {
            type: "string",
            description: "Optional whiteboard channel ID (defaults to active channel if it is a whiteboard).",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "whiteboard_create_diagram",
      description:
        "Creates shapes, text nodes, tables (via row/col grid), and connectors in a whiteboard channel (max 40 elements per call).",
      parameters: {
        type: "object",
        properties: {
          channelId: {
            type: "string",
            description: "Optional whiteboard channel ID (defaults to active whiteboard channel).",
          },
          startX: { type: "number", description: "Starting X coordinate (default 120)." },
          startY: { type: "number", description: "Starting Y coordinate (default 120)." },
          nodes: {
            type: "array",
            description: "Nodes to place on the whiteboard.",
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "Local node key referenced by edges." },
                label: { type: "string", description: "Visible text inside the node." },
                shape: {
                  type: "string",
                  enum: ["rect", "circle", "diamond", "triangle", "pill", "cylinder"],
                },
                type: { type: "string", enum: ["shape", "text"] },
                color: {
                  type: "string",
                  enum: ["lavender", "yellow", "coral", "mint", "sky", "peach", "white", "slate"],
                },
                col: { type: "number", description: "Optional 0-based grid column for auto-layout." },
                row: { type: "number", description: "Optional 0-based grid row for auto-layout." },
                x: { type: "number" },
                y: { type: "number" },
                w: { type: "number" },
                h: { type: "number" },
              },
              required: ["id", "label"],
            },
          },
          edges: {
            type: "array",
            description: "Optional connectors between node IDs.",
            items: {
              type: "object",
              properties: {
                from: { type: "string" },
                to: { type: "string" },
                connector: { type: "string", enum: ["arrow", "line", "elbow"] },
                label: { type: "string" },
                color: {
                  type: "string",
                  enum: ["lavender", "yellow", "coral", "mint", "sky", "peach", "white", "slate"],
                },
              },
              required: ["from", "to"],
            },
          },
        },
        required: ["nodes"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "whiteboard_update_elements",
      description:
        "Updates text/color/position of existing unlocked whiteboard elements or deletes unlocked elements by ID.",
      parameters: {
        type: "object",
        properties: {
          channelId: { type: "string", description: "Optional whiteboard channel ID." },
          updates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                text: { type: "string" },
                x: { type: "number" },
                y: { type: "number" },
                w: { type: "number" },
                h: { type: "number" },
                color: {
                  type: "string",
                  enum: ["lavender", "yellow", "coral", "mint", "sky", "peach", "white", "slate"],
                },
              },
              required: ["id"],
            },
          },
          deleteIds: {
            type: "array",
            items: { type: "string" },
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "whiteboard_clear",
      description:
        "Clears all elements in the whiteboard channel. Sensitive action: always requires explicit user confirmation.",
      parameters: {
        type: "object",
        properties: {
          channelId: { type: "string", description: "Optional whiteboard channel ID." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_safe_app_settings",
      description:
        "Reads current values of safe allowlisted UX and local audio/voice settings in Onicord.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "update_app_setting",
      description:
        "Updates one allowlisted UX or local audio/voice setting (sensitive: always requires user confirmation with before/after preview).",
      parameters: {
        type: "object",
        properties: {
          key: {
            type: "string",
            enum: Object.keys(SAFE_APP_SETTINGS_SCHEMA),
            description: "Exact allowlisted setting key.",
          },
          value: {
            description: "New validated value for the setting.",
          },
        },
        required: ["key", "value"],
      },
    },
  },
];
