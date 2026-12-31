import React, { useMemo } from "react";
import { resolveAuthorDisplay } from "../../../lib/profileUtils";
import ActivityInviteCard, { type ActivityInviteData } from "./ActivityInviteCard";
import type { AppProfile, AppServer } from "../../../types/domain";
import type { PeerLike } from "../../../lib/profileUtils";

interface PollVoter {
  id?: string;
  name?: string;
  avatar?: string | null;
}

interface PollOption {
  id: string;
  text?: string;
  voters?: PollVoter[];
}

interface PollData {
  pollId?: string;
  question?: string;
  options?: PollOption[];
}

interface PluginEmbedPayload {
  type?: string;
  pluginId?: string;
  data?: ActivityInviteData & PollData;
}

export interface MessagePluginEmbedProps {
  rawText?: string | null;
  msgId?: string;
  profile?: AppProfile | null;
  peers?: Map<string, PeerLike> | PeerLike[] | Record<string, PeerLike | undefined> | null;
  server?: AppServer | null;
  onPluginAction?: (
    msgId: string | undefined,
    pluginId: string | undefined,
    action: string,
    payload: Record<string, unknown>
  ) => void;
}

export default function MessagePluginEmbed({
  rawText,
  msgId,
  profile,
  peers,
  server,
  onPluginAction,
}: MessagePluginEmbedProps) {
  const embedPayload = useMemo<PluginEmbedPayload | null>(() => {
    try {
      if (!rawText || !rawText.startsWith("[PLUGIN_EMBED]:")) return null;
      const jsonStr = rawText.substring("[PLUGIN_EMBED]:".length);
      return JSON.parse(jsonStr) as PluginEmbedPayload;
    } catch {
      return null;
    }
  }, [rawText]);

  if (!embedPayload || !embedPayload.type) return null;

  const currentUserId = profile?.id || "self";

  // 1. Tarjeta unificada para invitaciones de actividades (Juegos, Cinema, Watch Party, etc.)
  if (embedPayload.type === "activity_invite" && embedPayload.data) {
    return (
      <ActivityInviteCard
        data={embedPayload.data}
        pluginId={embedPayload.pluginId}
        profile={profile}
        server={server}
      />
    );
  }

  // 2. Encuestas interactivas
  if (embedPayload.type === "poll" && embedPayload.data) {
    const pollData = embedPayload.data;
    const totalVotes = (pollData.options || []).reduce(
      (acc, opt) => acc + (opt.voters ? opt.voters.length : 0),
      0
    );

    const myVotedOptionId = (() => {
      if (!pollData.options) return null;
      for (const opt of pollData.options) {
        if (
          opt.voters &&
          opt.voters.some(
            (v) =>
              v.id === currentUserId ||
              v.id === profile?.id ||
              v.id === "self"
          )
        ) {
          return opt.id;
        }
      }
      return null;
    })();

    const handleOptionClick = (optionId: string) => {
      onPluginAction?.(msgId, embedPayload.pluginId, "VOTE", {
        pollId: pollData.pollId,
        optionId,
      });
    };

    return (
      <div className="w-full max-w-md my-2 p-4 rounded-onicord-inner bg-onicord-mantle border border-onicord-island select-none text-onicord-text font-sans transition-all duration-normal">
        <div className="text-base font-bold text-onicord-text leading-snug mb-1 break-words">
          {pollData.question}
        </div>

        <div className="text-2xs font-bold text-onicord-muted mb-3 uppercase tracking-wider">
          Selección única
        </div>

        <div className="flex flex-col gap-2.5">
          {pollData.options?.map((option) => {
            const isSelected = myVotedOptionId === option.id;
            const voters = option.voters || [];
            const voteCount = voters.length;
            const percentage =
              totalVotes > 0 ? Math.round((voteCount / totalVotes) * 100) : 0;

            return (
              <div
                key={option.id}
                onClick={() => handleOptionClick(option.id)}
                className={`relative flex flex-col p-3 rounded-xl border transition-all duration-normal cursor-pointer overflow-hidden group ${
                  isSelected
                    ? "bg-onicord-accent/15 border-onicord-accent"
                    : "bg-onicord-tint/[0.02] border border-onicord-island hover:bg-onicord-tint/[0.05]"
                }`}
              >
                <div
                  className="absolute inset-y-0 left-0 bg-onicord-accent/25 transition-all duration-slow ease-out pointer-events-none rounded-xl"
                  style={{ width: `${percentage}%` }}
                />

                <div className="relative z-10 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className={`w-5 h-5 rounded-full flex items-center justify-center border transition-all shrink-0 ${
                        isSelected
                          ? "border-onicord-accent bg-onicord-accent text-onicord-on-accent"
                          : "border-onicord-muted/40 bg-transparent group-hover:border-onicord-subtext"
                      }`}
                    >
                      {isSelected && (
                        <svg
                          className="w-3.5 h-3.5 stroke-[3]"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M5 13l4 4L19 7"
                          />
                        </svg>
                      )}
                    </div>

                    <span className="text-sm font-semibold text-onicord-text truncate">
                      {option.text}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {voters.length > 0 && (
                      <div className="flex items-center -space-x-1.5 overflow-hidden py-0.5">
                        {voters.slice(0, 3).map((v, i) => {
                          const display = resolveAuthorDisplay(v.id, profile, peers, {
                            authorNickname: v.name,
                            authorAvatar: v.avatar,
                          });
                          return (
                            <div
                              key={v.id || i}
                              className="w-5 h-5 rounded-full border border-onicord-base bg-onicord-island overflow-hidden shrink-0"
                              title={display.nickname || "Votante"}
                            >
                              {display.avatar ? (
                                <img
                                  src={display.avatar}
                                  alt=""
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-2xs font-bold text-onicord-text uppercase">
                                  {(display.nickname || "?").charAt(0)}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <span className="text-xs font-mono font-bold text-onicord-subtext min-w-[16px] text-right">
                      {voteCount}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return null;
}
