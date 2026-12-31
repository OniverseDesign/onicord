import React, { memo } from "react";
import MaterialIcon from "../../icons/MaterialIcon";

interface WebhookEmbedAuthor {
  name?: string;
  url?: string;
  icon_url?: string;
}

interface WebhookEmbedField {
  name?: string;
  value?: string;
  inline?: boolean;
}

interface WebhookEmbedMedia {
  url?: string;
}

export interface WebhookEmbed {
  id?: string | number;
  color?: string | number | null;
  author?: WebhookEmbedAuthor;
  title?: string;
  description?: string;
  url?: string;
  fields?: WebhookEmbedField[];
  thumbnail?: WebhookEmbedMedia | string | null;
  image?: WebhookEmbedMedia | string | null;
}

export interface MessageWebhookEmbedProps {
  embeds?: Array<WebhookEmbed | unknown>;
}

function formatEmbedColor(color: string | number | null | undefined): string | null {
  if (!color) return null;
  if (typeof color === "string") {
    return color.startsWith("#") ? color : `#${color}`;
  }
  if (typeof color === "number") {
    return `#${color.toString(16).padStart(6, "0")}`;
  }
  return null;
}

function SingleWebhookEmbed({ embed }: { embed: WebhookEmbed }) {
  if (!embed) return null;

  const accentColor = formatEmbedColor(embed.color);
  const author = embed.author;
  const title = embed.title;
  const description = embed.description;
  const fields = Array.isArray(embed.fields) ? embed.fields : [];
  const rawThumbnail =
    typeof embed.thumbnail === "string"
      ? embed.thumbnail
      : (embed.thumbnail?.url || null);
  const rawImage =
    typeof embed.image === "string"
      ? embed.image
      : (embed.image?.url || null);

  // If title or description is present, single images are rendered as compact right-aligned thumbnails (OpenGraph style).
  // Full-width bottom layout is only used for secondary banners or embeds without descriptive text.
  const sideThumbnail = rawThumbnail || (rawImage && (title || description) ? rawImage : null);
  const bottomImage = rawThumbnail ? rawImage : (!title && !description ? rawImage : null);

  return (
    <div
      className="flex flex-col max-w-[520px] mt-2 rounded-onicord-inner overflow-hidden bg-onicord-mantle border border-onicord-island hover:border-onicord-accent/40 p-3.5 gap-2 text-left transition-all duration-normal select-none shadow-none"
      style={
        accentColor
          ? { borderLeftWidth: "3px", borderLeftColor: accentColor }
          : undefined
      }
    >
      {/* 1. Header: Author / Site Label */}
      <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-onicord-muted truncate">
        {author?.icon_url ? (
          <img
            src={author.icon_url}
            alt=""
            className="w-4 h-4 rounded-full object-cover shrink-0"
            onError={(e) => { e.currentTarget.style.display = "none"; }}
          />
        ) : (
          <MaterialIcon name="hub" size={13} className="text-onicord-accent shrink-0" />
        )}

        {author?.url ? (
          <a
            href={author.url}
            target="_blank"
            rel="noreferrer noopener"
            className="text-onicord-muted hover:underline hover:text-onicord-text truncate"
          >
            {author.name || "Webhook"}
          </a>
        ) : (
          <span className="truncate">{author?.name || "Webhook"}</span>
        )}
      </div>

      {/* 2. Title & Thumbnail Grid */}
      <div className="flex justify-between items-start gap-3">
        <div className="flex flex-col min-w-0 flex-1 gap-1">
          {title && (
            <h4 className="text-sm font-bold text-onicord-text leading-snug line-clamp-2">
              {embed.url ? (
                <a
                  href={embed.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="hover:underline hover:text-onicord-accent inline-flex items-center gap-1 text-onicord-text"
                >
                  <span>{title}</span>
                  <MaterialIcon name="open_in_new" size={13} className="opacity-60 shrink-0" />
                </a>
              ) : (
                title
              )}
            </h4>
          )}

          {description && (
            <p className="text-xs text-onicord-subtext leading-relaxed whitespace-pre-wrap break-words -mt-0.5">
              {description}
            </p>
          )}
        </div>

        {/* Thumbnail lateral compacto con estilo OpenGraph */}
        {sideThumbnail && (
          <div
            className="w-[120px] sm:w-[140px] h-[92px] shrink-0 bg-onicord-scrim-soft overflow-hidden rounded-onicord-button border border-onicord-border flex items-center justify-center cursor-pointer hover:opacity-95 transition-opacity"
            onClick={(e) => {
              e.stopPropagation();
              if (embed.url) {
                window.open(embed.url, "_blank");
              } else {
                window.open(sideThumbnail, "_blank");
              }
            }}
            title={embed.url ? "Abrir enlace" : "Ver imagen"}
          >
            <img
              src={sideThumbnail}
              alt=""
              className="w-full h-full object-cover animate-fade-in"
              onError={(e) => { e.currentTarget.style.display = "none"; }}
            />
          </div>
        )}
      </div>

      {/* 3. Fields Matrix */}
      {fields.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-onicord-island/60">
          {fields.map((field, idx) => (
            <div key={idx} className={field.inline ? "min-w-0" : "col-span-full min-w-0"}>
              <span className="text-2xs font-bold uppercase tracking-wider text-onicord-muted block truncate">
                {field.name}
              </span>
              <p className="text-xs text-onicord-text leading-relaxed whitespace-pre-wrap break-words mt-0.5">
                {field.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* 4. Large Image Box */}
      {bottomImage && (
        <div className="w-full relative bg-onicord-scrim overflow-hidden rounded-xl border border-onicord-border flex items-center justify-center max-h-[360px] mt-1">
          <img
            src={bottomImage}
            alt=""
            className="w-full max-h-[360px] object-cover rounded-xl cursor-pointer hover:opacity-95 transition-opacity"
            onClick={() => window.open(bottomImage, "_blank")}
            onError={(e) => { e.currentTarget.style.display = "none"; }}
          />
        </div>
      )}
    </div>
  );
}

const MessageWebhookEmbed = memo(function MessageWebhookEmbed({
  embeds,
}: MessageWebhookEmbedProps) {
  if (!Array.isArray(embeds) || embeds.length === 0) return null;

  return (
    <div className="flex flex-col gap-1.5 w-full">
      {embeds.map((embed, idx) => {
        const typedEmbed = embed as WebhookEmbed;
        return <SingleWebhookEmbed key={typedEmbed.id || idx} embed={typedEmbed} />;
      })}
    </div>
  );
});

export default MessageWebhookEmbed;
