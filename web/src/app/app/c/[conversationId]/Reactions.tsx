"use client";

import { useDecrypted } from "@/lib/e2e/useDecrypted";
import { decodeReaction } from "@/lib/messaging/reply";
import { REACTIONS, reactionRef, type Reaction } from "@/lib/messaging/useChatFeel";

/** Reactions under a bubble. Mine can be tapped to remove. */
export function Reactions({
  conversationId,
  target,
  reactions,
  currentUserId,
  onRemove,
}: {
  conversationId: string;
  /** targetKey of the message these belong to. */
  target: string;
  reactions: Reaction[];
  currentUserId: string | null;
  onRemove: () => void;
}) {
  if (reactions.length === 0) return null;
  return (
    <div className="msg-reactions">
      {reactions.map((r) => {
        const remove = r.userId === currentUserId ? onRemove : undefined;
        return r.emoji ? (
          <Chip key={r.userId} emoji={r.emoji} onRemove={remove} />
        ) : (
          <ReactionChip key={r.userId} conversationId={conversationId} target={target} reaction={r} onRemove={remove} />
        );
      })}
    </div>
  );
}

function ReactionChip({
  conversationId,
  target,
  reaction,
  onRemove,
}: {
  conversationId: string;
  target: string;
  reaction: Reaction;
  onRemove?: () => void;
}) {
  const d = useDecrypted(conversationId, {
    id: reactionRef(reaction.userId, reaction.clientReactionId),
    senderId: reaction.userId,
    clientMessageId: reaction.clientReactionId,
    content: reaction.content,
  });
  // Shown only when it is genuine, from that person, and meant for this message.
  if (d?.kind !== "text" || !d.verified) return null;
  const sent = decodeReaction(d.text, target);
  const emoji = REACTIONS.find((e) => e === sent);
  if (!emoji) return null;
  return <Chip emoji={emoji} onRemove={onRemove} />;
}

function Chip({ emoji, onRemove }: { emoji: string; onRemove?: () => void }) {
  // Keyed by the emoji, so a change of mind pops again.
  return onRemove ? (
    <button key={emoji} type="button" className="msg-reaction msg-reaction--mine" onClick={onRemove} aria-label={`Remove your ${emoji} reaction`}>
      {emoji}
    </button>
  ) : (
    <span key={emoji} className="msg-reaction">{emoji}</span>
  );
}
