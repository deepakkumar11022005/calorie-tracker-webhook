import type { Context } from 'grammy';
import type { User } from '../services/users';

/** Context after the user-loading middleware has run. */
export type BotContext = Context & { user: User };
