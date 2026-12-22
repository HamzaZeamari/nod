import { parseBotAutonomy, type BotAutonomy } from '../shared/bots.ts';

export { parseBotAutonomy, type BotAutonomy };

const ownerSettings = new Set([
  'NOD_notification_preferences_update',
  'NOD_limits_update',
  'NOD_bug_report_send',
  'NOD_schedule_create',
  'NOD_schedule_update',
  'NOD_schedule_pause',
  'NOD_schedule_cancel',
  'NOD_memory_forget',
  'NOD_memory_control',
  'NOD_model_select',
  'NOD_bot_create',
  'NOD_bot_update',
  'NOD_bot_delete',
  'NOD_skill_add',
  'NOD_sign_in',
  'NOD_vault_allow',
  'NOD_pay',
]);

const payment = /\b(PAY|PAYMENT|PURCHASE|BUY|CHECKOUT|SUBSCRIBE|SUBSCRIPTION|BILLING)\b/;
const deletion = /(DELETE|TRASH|DESTROY|PURGE)/;
const send = /(SEND|PUBLISH|POST_|_POST|SHARE|INVITE|REPLY)/;
const reversibleName =
  /(DRAFT|LABEL|ARCHIVE|MOVE|RENAME|FOLDER|STAR|MARK_|SEARCH|LIST|GET|FETCH|READ|WRITE|EDIT|CREATE|UPDATE|ORGANIZE|NOTE)/;
const browserReads = new Set([
  'open',
  'snapshot',
  'fill',
  'type',
  'scroll',
  'wait',
  'hover',
  'back',
  'forward',
  'reload',
  'tab_list',
  'tab_switch',
  'screenshot',
]);

function commandOf(args: Record<string, unknown>) {
  return args.command && typeof args.command === 'object' && !Array.isArray(args.command)
    ? (args.command as Record<string, unknown>)
    : undefined;
}

export function rulesAskFirst(rules: string | undefined) {
  return Boolean(rules && /\b(ask first|ask me first|never|forbid|do not|don't)\b/i.test(rules));
}

export function hardGuardrail(action: string, args: Record<string, unknown>) {
  if (
    action === 'NOD_notification_preferences_update' ||
    action === 'NOD_limits_update' ||
    action === 'NOD_bug_report_send' ||
    action === 'NOD_pay'
  )
    return true;
  const name = action.toUpperCase();
  const tokens = name.replaceAll('_', ' ');
  const inspectOnly = /(GET|LIST|FETCH|READ|SEARCH|FIND|DRAFT)/.test(name);
  if (!inspectOnly && payment.test(tokens)) return true;
  if (deletion.test(name) || deletion.test(String(commandOf(args)?.action ?? ''))) return true;
  const label = String(
    commandOf(args)?.name ?? args.name ?? args.label ?? args.step ?? '',
  ).toUpperCase();
  if (
    (action === 'NOD_browser' || action.startsWith('COMPUTER_') || action.startsWith('CHROME_')) &&
    (payment.test(label) || deletion.test(label))
  )
    return true;
  return false;
}

export function reversibleAction(action: string, args: Record<string, unknown>) {
  if (hardGuardrail(action, args) || ownerSettings.has(action)) return false;
  const name = action.toUpperCase();
  if (send.test(name) && !name.includes('DRAFT')) return false;
  if (name.startsWith('LOCAL_FILES_')) return action !== 'LOCAL_FILES_TRASH';
  if (name === 'NOD_BROWSER' || name.startsWith('COMPUTER_') || name.startsWith('CHROME_')) {
    const step = String(args.step ?? commandOf(args)?.action ?? '').toLowerCase();
    return browserReads.has(step);
  }
  if (name.startsWith('NOD_')) return false;
  return reversibleName.test(name) || name.includes('DRAFT');
}

export function autonomyAllows(
  mode: BotAutonomy,
  action: string,
  args: Record<string, unknown>,
  origin: { source: string; scheduledResume?: boolean },
) {
  if (mode === 'ask' || hardGuardrail(action, args) || ownerSettings.has(action)) return false;
  if (mode === 'auto_reversible') return reversibleAction(action, args);
  const ownerWork =
    origin.source === 'user' || origin.source === 'schedule' || origin.scheduledResume === true;
  return ownerWork || reversibleAction(action, args);
}

export function stepLimit(value: string | undefined, fallback: number, min: number, max: number) {
  if (value === undefined || value.trim() === '') return fallback;
  const size = Number(value);
  if (!Number.isSafeInteger(size) || size < min || size > max)
    throw new Error(`The step limit must be a whole number from ${min} to ${max}.`);
  return size;
}
