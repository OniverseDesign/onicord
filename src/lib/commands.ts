

import i18n from "../i18n/config";

export interface ParsedPollOption {
  id: string;
  text: string;
  voters: unknown[];
}

export interface ParsedPoll {
  question: string;
  options: ParsedPollOption[];
}

export interface CommandContext {
  setMessages: (messages: []) => void;
  injectSystemMessage: (text: string) => void;
  currentPing?: number;
  updateProfile?: (nickname: string) => void;
  sendP2PMessage: (text: string) => void;
  fullInput?: string;
  resetInputState?: () => void;
}

export interface CommandDefinition {
  id?: string;
  pluginId?: string;
  isPlugin?: boolean;
  pluginName?: string;
  name: string;
  description: string;
  execute: (args: string[], ctx: CommandContext) => void;
}

export function parsePollInput(rawInput?: string | null): ParsedPoll | null {
  if (!rawInput || typeof rawInput !== "string") return null;

  let text = rawInput.trim();
  if (text.toLowerCase().startsWith("/p")) {
    text = text.substring(2).trim();
  }

  if (!text) return null;

  // Find the first dash separator between question and options
  const dashIndex = text.search(/(?<=\s|^)-(?=[^\s])/);
  if (dashIndex === -1) return null;

  let question = text.substring(0, dashIndex).trim();
  if (question.startsWith('"') && question.endsWith('"') && question.length > 1) {
    question = question.slice(1, -1).trim();
  }

  const optionsRaw = text.substring(dashIndex);
  const rawParts = optionsRaw
    .split(/(?<=\s|^)-(?=[^\s])/g)
    .map((s) => s.trim())
    .filter(Boolean);

  const options: string[] = [];
  for (const part of rawParts) {
    let optText = part;
    if (optText.startsWith("-")) optText = optText.substring(1).trim();
    if (optText.startsWith('"') && optText.endsWith('"') && optText.length > 1) {
      optText = optText.slice(1, -1).trim();
    }
    if (optText) options.push(optText);
  }

  if (!question || options.length < 2) return null;

  return {
    question,
    options: options.map((textStr, idx) => ({
      id: `opt_${idx}`,
      text: textStr,
      voters: [],
    })),
  };
}

export const ONICORD_COMMANDS: Record<string, CommandDefinition> = {
  "/clear": {
    name: "clear",
    description: "Clears messages from the current local view.",
    execute: (args, { setMessages }) => {
      setMessages([]);
    },
  },
  "/help": {
    name: "help",
    description: "Shows the list of available commands.",
    execute: (args, { injectSystemMessage }) => {
      const lista = Object.entries(ONICORD_COMMANDS)
        .map(([cmd, info]) => `• **${cmd}**: ${i18n.t(`commands.${info.name}.desc`, info.description)}`)
        .join("\n");
      injectSystemMessage(`🛰️ **${i18n.t("commands.helpHeader", "Available Onicord Commands:")}**\n${lista}`);
    },
  },
  "/ping": {
    name: "ping",
    description: "Tests local swarm latency.",
    execute: (args, { injectSystemMessage, currentPing }) => {
      injectSystemMessage(
        i18n.t("commands.pingResponse", "🏓 **Pong!** Current latency is **{{ms}}ms**.", { ms: currentPing || 0 }),
      );
    },
  },
  "/avatar": {
    name: "avatar",
    description: "Changes your express nickname in room. Usage: /avatar [Name]",
    execute: (args, { updateProfile }) => {
      if (!args.length) return;
      updateProfile?.(args.join(" "));
    },
  },
  "/tts": {
    name: "tts",
    description: "Sends a text message that will be read aloud.",
    execute: (args, { sendP2PMessage, injectSystemMessage }) => {
      if (!args.length) {
        injectSystemMessage(i18n.t("commands.ttsUsage", "⚠️ **Usage:** `/tts [message]`"));
        return;
      }
      sendP2PMessage(`[TTS_MESSAGE]:${args.join(" ")}`);
    },
  },
  "/bzz": {
    name: "bzz",
    description: "Sends a Messenger nudge to the room.",
    execute: (args, { sendP2PMessage, injectSystemMessage }) => {
      const target = args[0] ? args[0].trim() : "@everyone";
      if (target.toLowerCase() === "@everyone") {
        sendP2PMessage(`[NUDGE_MESSAGE]:ALL`);
      } else if (target.startsWith("@")) {
        sendP2PMessage(`[NUDGE_MESSAGE]:USER:${target.substring(1)}`);
      } else {
        injectSystemMessage(i18n.t("commands.bzzUsage", "⚠️ **Usage:** `/bzz @everyone` or `/bzz @user`."));
      }
    },
  },


  "/play": {
    name: "play",
    description:
      "Clears queue and plays a song immediately. Usage: /play [Link or search]",
    execute: (args) => {
      const query = args.join(" ").trim();
      if (query)
        window.dispatchEvent(
          new CustomEvent("onicord:broadcast-music", {
            detail: `PLAY_NOW:${query}`,
          }),
        );
    },
  },
  "/add": {
    name: "add",
    description: "Queues a song to playlist. Usage: /add [Link or search]",
    execute: (args) => {
      const query = args.join(" ").trim();
      if (query)
        window.dispatchEvent(
          new CustomEvent("onicord:broadcast-music", {
            detail: `QUEUE_ADD:${query}`,
          }),
        );
    },
  },
  "/stop": {
    name: "stop",
    description: "Stops music completely.",
    execute: () => {
      window.dispatchEvent(
        new CustomEvent("onicord:broadcast-music", { detail: `STOP_ALL` }),
      );
    },
  },
  "/pause": {
    name: "pause",
    description: "Pauses music across the room.",
    execute: () => {
      window.dispatchEvent(
        new CustomEvent("onicord:broadcast-music", { detail: `PAUSE` }),
      );
    },
  },
  "/resume": {
    name: "resume",
    description: "Resumes paused song.",
    execute: () => {
      window.dispatchEvent(
        new CustomEvent("onicord:broadcast-music", { detail: `RESUME` }),
      );
    },
  },
  "/skip": {
    name: "skip",
    description: "Skips to next song.",
    execute: () => {
      window.dispatchEvent(
        new CustomEvent("onicord:broadcast-music", { detail: `SKIP` }),
      );
    },
  },
};
