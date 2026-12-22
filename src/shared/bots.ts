import { z } from 'zod';
import { isClayAvatar } from './clay-avatar.ts';
import { isMessageReaction } from './emoji.ts';
import type { ModelSelection } from './models';
import { uploadedAvatarPattern } from './bot-profile.ts';

export {
  avatarUpload,
  botEmojis,
  botGreetingLimit,
  botInstructionsLimit,
  botJobLimit,
  botName,
  botNameLimit,
  botNames,
  botOpenSources,
  type BotOpenSource,
  pickBotName,
} from './bot-profile.ts';

export const botAvatarSchema = z.union([
  z.literal(''),
  z.string().refine(isClayAvatar, 'Choose a valid avatar.'),
  z.string().refine(isMessageReaction, 'Choose one emoji.'),
  z.string().regex(uploadedAvatarPattern),
]);

export type BotAvatar = z.infer<typeof botAvatarSchema>;
export type BotStatus = 'idle' | 'working' | 'needs_you' | 'failed';

export const botAutonomyModes = ['ask', 'auto_reversible', 'full'] as const;
export type BotAutonomy = (typeof botAutonomyModes)[number];
export const botAutonomySchema = z.enum(botAutonomyModes);

export function parseBotAutonomy(value: unknown): BotAutonomy {
  return botAutonomyModes.includes(value as BotAutonomy) ? (value as BotAutonomy) : 'ask';
}

export interface Bot {
  id: string;
  name: string;
  job: string;
  instructions: string;
  avatar: BotAvatar;
  model: ModelSelection;
  autonomy: BotAutonomy;
  createdAt: string;
  status: BotStatus;
  question: string | null;
  lastMessage: { from: 'owner' | 'bot'; text: string; at: string } | null;
  latestReply: { id: string; at: string } | null;
}
