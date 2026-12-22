import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import {
  autonomyAllows,
  hardGuardrail,
  reversibleAction,
  rulesAskFirst,
  stepLimit,
} from '../src/server/autonomy.ts';
import { botAutonomySchema, parseBotAutonomy } from '../src/shared/bots.ts';
import { becauseOf } from '../src/server/trust-basis.ts';
import { systemPrompt } from '../src/runtime/prompt.ts';

const workspace = {
  path: '/workspace',
  instructions: 'Stay in the workspace.',
  exec: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
};

test('autonomy defaults to ask and classifies reversible work apart from gated actions', () => {
  assert.equal(parseBotAutonomy(undefined), 'ask');
  assert.equal(parseBotAutonomy('full'), 'full');
  assert.equal(botAutonomySchema.parse('auto_reversible'), 'auto_reversible');
  assert.throws(() => botAutonomySchema.parse('always'));
  assert.equal(hardGuardrail('GMAIL_SEND_EMAIL', { recipient: 'ana@example.test' }), false);
  assert.equal(hardGuardrail('GMAIL_DELETE_MESSAGE', { id: 'm1' }), true);
  assert.equal(hardGuardrail('SHOP_CHECKOUT', { item: 'preview' }), true);
  assert.equal(hardGuardrail('GMAIL_GET_PAYMENT', { id: 'p1' }), false);
  assert.equal(hardGuardrail('NOD_limits_update', { monthlyUsd: 20 }), true);
  assert.equal(hardGuardrail('NOD_notification_preferences_update', { rules: 'Ask first' }), true);
  assert.equal(hardGuardrail('NOD_bug_report_send', {}), true);
  assert.equal(
    hardGuardrail('NOD_browser', { command: { action: 'click', name: 'Pay now' } }),
    true,
  );
  assert.equal(reversibleAction('GMAIL_CREATE_DRAFT', { subject: 'Notes' }), true);
  assert.equal(reversibleAction('GMAIL_ADD_LABEL', { id: 'm1' }), true);
  assert.equal(reversibleAction('LOCAL_FILES_WRITE', { path: '/tmp/note.txt' }), true);
  assert.equal(reversibleAction('GMAIL_SEND_EMAIL', { recipient: 'ana@example.test' }), false);
  assert.equal(rulesAskFirst('Always ask first before sending email.'), true);
  assert.equal(rulesAskFirst('Archive newsletters.'), false);
  assert.equal(
    autonomyAllows('ask', 'GMAIL_CREATE_DRAFT', { subject: 'Notes' }, { source: 'user' }),
    false,
  );
  assert.equal(
    autonomyAllows(
      'auto_reversible',
      'GMAIL_CREATE_DRAFT',
      { subject: 'Notes' },
      { source: 'user' },
    ),
    true,
  );
  assert.equal(
    autonomyAllows(
      'auto_reversible',
      'GMAIL_SEND_EMAIL',
      { recipient: 'ana@example.test' },
      { source: 'schedule' },
    ),
    false,
  );
  assert.equal(
    autonomyAllows(
      'auto_reversible',
      'GMAIL_CREATE_DRAFT',
      { subject: 'Notes' },
      { source: 'schedule' },
    ),
    true,
  );
  assert.equal(
    autonomyAllows(
      'auto_reversible',
      'GMAIL_CREATE_DRAFT',
      { subject: 'Notes' },
      { source: 'event' },
    ),
    true,
  );
  assert.equal(
    autonomyAllows(
      'full',
      'GMAIL_SEND_EMAIL',
      { recipient: 'ana@example.test' },
      { source: 'user' },
    ),
    true,
  );
  assert.equal(
    autonomyAllows(
      'full',
      'GMAIL_SEND_EMAIL',
      { recipient: 'ana@example.test' },
      { source: 'schedule' },
    ),
    true,
  );
  assert.equal(
    autonomyAllows(
      'full',
      'GMAIL_SEND_EMAIL',
      { recipient: 'ana@example.test' },
      { source: 'event' },
    ),
    false,
  );
  assert.equal(
    autonomyAllows('full', 'GMAIL_DELETE_MESSAGE', { id: 'm1' }, { source: 'user' }),
    false,
  );
  assert.equal(autonomyAllows('full', 'NOD_pay', {}, { source: 'user' }), false);
  assert.equal(stepLimit(undefined, 40, 1, 80), 40);
  assert.equal(stepLimit('12', 40, 1, 80), 12);
  assert.throws(() => stepLimit('0', 40, 1, 80), /1 to 80/);
  assert.equal(becauseOf({ kind: 'autonomy' }, true)?.kind, 'autonomy');
});

test('autonomy modes change the bot prompt without weakening gated actions', () => {
  const ask = systemPrompt(workspace, undefined, undefined, false, false, 'ask').systemPrompt;
  const reversible = systemPrompt(
    workspace,
    undefined,
    undefined,
    true,
    false,
    'auto_reversible',
  ).systemPrompt;
  const full = systemPrompt(workspace, undefined, undefined, false, false, 'full').systemPrompt;
  assert.doesNotMatch(ask, /Autonomy is/);
  assert.match(reversible, /Autonomy is auto_reversible/);
  assert.match(reversible, /Finish reversible steps/);
  assert.match(full, /Autonomy is full/);
  assert.match(full, /payment, purchase, destructive deletion/);
});

test(
  'bot autonomy lets reversible and full writes run, and still asks for guardrails and rules',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_autonomy_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    const databaseUrl = new URL(process.env.TEST_DATABASE_URL!);
    databaseUrl.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = databaseUrl.href;
    process.env.PGBOSS_SCHEMA = `test_autonomy_boss_${suffix}`;
    const db = await import('../src/server/db.ts');
    const { createTrust } = await import('../src/server/trust.ts');
    const { ownerId } = await import('../src/server/config.ts');
    const { createPersonalService } = await import('../src/server/personal.ts');
    const { createTasks } = await import('../src/server/tasks.ts');
    const thread = await import('../src/server/thread.ts');
    t.after(async () => {
      await thread.stopThreadWorkers().catch(() => {});
      await db.pool.end().catch(() => {});
      await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await admin.query(`DROP SCHEMA IF EXISTS ${process.env.PGBOSS_SCHEMA} CASCADE`);
      await admin.end();
    });
    await db.initializeDatabase();
    await thread.initializeThreads();
    const personal = createPersonalService({
      pool: db.pool,
      ownerId,
      scheduler: thread.boss,
      enqueueTurn: thread.enqueueTurn,
      refresh() {},
    });
    await personal.initialize({ workers: false });
    await createTasks({ pool: db.pool, ownerId }).initialize();
    const pool = db.pool;
    const botId = randomUUID();
    const threadId = randomUUID();
    await pool.query(
      `INSERT INTO bots(id,owner_id,name,job,instructions,avatar,model,autonomy,uid)
       VALUES($1,$2,'Scout','Research','','', '{}'::jsonb,'ask',100001)`,
      [botId, ownerId],
    );
    await pool.query(`INSERT INTO threads(id,owner_id) VALUES($1,$2)`, [threadId, ownerId]);
    await pool.query(
      `INSERT INTO preferences(owner_id,rules) VALUES($1,'') ON CONFLICT (owner_id) DO UPDATE SET rules=''`,
      [ownerId],
    );

    const start = async (source: 'user' | 'schedule' | 'event', prompt: string) => {
      const turnId = randomUUID();
      const messageId = source === 'user' ? randomUUID() : null;
      if (messageId)
        await pool.query(
          `INSERT INTO messages(id,owner_id,role,text,thread_id,bot_id) VALUES($1,$2,'user',$3,$4,$5)`,
          [messageId, ownerId, prompt, threadId, botId],
        );
      await pool.query(
        `INSERT INTO turns(id,owner_id,thread_id,session_id,source,status,prompt,bot_id,message_id,background)
         VALUES($1,$2,$3,$4,$5,'running',$6,$7,$8,$9)`,
        [turnId, ownerId, threadId, botId, source, prompt, botId, messageId, source !== 'user'],
      );
      if (source === 'schedule')
        await pool.query(
          `INSERT INTO schedule_runs(id,owner_id,schedule_id,schedule_revision,job_id,title,turn_id,scheduled_for,time_zone,authority)
           VALUES($1,$2,$3,0,$4,'Digest',$5,now(),'UTC',$6)`,
          [
            randomUUID(),
            ownerId,
            randomUUID(),
            randomUUID(),
            turnId,
            { messages: [{ id: null, at: new Date().toISOString(), text: prompt }] },
          ],
        );
      return { threadId, turnId };
    };

    const trust = createTrust({
      pool,
      ownerId,
      review: async () => ({ run: false, source: null, rule: false }),
    });

    const setMode = (autonomy: string) =>
      pool.query('UPDATE bots SET autonomy=$1 WHERE id=$2', [autonomy, botId]);

    const askTurn = await start('user', 'Draft a note for Ana.');
    assert.equal(
      (await trust.check(askTurn, 'GMAIL_CREATE_DRAFT', { subject: 'Notes' })).confirm,
      true,
    );

    await setMode('auto_reversible');
    const draftTurn = await start('user', 'Draft a note for Ana.');
    const draft = await trust.check(draftTurn, 'GMAIL_CREATE_DRAFT', { subject: 'Notes' });
    assert.equal(draft.confirm, false);
    if (!draft.confirm) assert.equal(draft.basis.kind, 'autonomy');

    const sendTurn = await start('user', 'Draft a note for Ana.');
    assert.equal(
      (await trust.check(sendTurn, 'GMAIL_SEND_EMAIL', { recipient_email: 'ana@example.test' }))
        .confirm,
      true,
    );

    const scheduled = await start('schedule', 'Organize the synthetic inbox.');
    const organized = await trust.check(scheduled, 'GMAIL_ADD_LABEL', { label: 'Later' });
    assert.equal(organized.confirm, false);
    if (!organized.confirm) assert.equal(organized.basis.kind, 'autonomy');

    const scheduledSend = await start('schedule', 'Organize the synthetic inbox.');
    assert.equal(
      (
        await trust.check(scheduledSend, 'GMAIL_SEND_EMAIL', {
          recipient_email: 'ana@example.test',
        })
      ).confirm,
      true,
    );

    const background = await start('event', 'Prepare a private draft.');
    const prepared = await trust.check(background, 'GMAIL_CREATE_DRAFT', { subject: 'Notes' });
    assert.equal(prepared.confirm, false);
    if (!prepared.confirm) assert.equal(prepared.basis.kind, 'autonomy');

    const backgroundSend = await start('event', 'Prepare a private draft.');
    assert.equal(
      (
        await trust.check(backgroundSend, 'GMAIL_SEND_EMAIL', {
          recipient_email: 'ana@example.test',
        })
      ).confirm,
      true,
    );

    await setMode('full');
    const fullSend = await start('user', 'Send Ana the synthetic report.');
    const sent = await trust.check(fullSend, 'GMAIL_SEND_EMAIL', {
      recipient_email: 'ana@example.test',
    });
    assert.equal(sent.confirm, false);
    if (!sent.confirm) assert.equal(sent.basis.kind, 'autonomy');

    const scheduledFull = await start('schedule', 'Send Ana the synthetic digest.');
    const digest = await trust.check(scheduledFull, 'GMAIL_SEND_EMAIL', {
      recipient_email: 'ana@example.test',
    });
    assert.equal(digest.confirm, false);
    if (!digest.confirm) assert.equal(digest.basis.kind, 'autonomy');

    const pay = await start('user', 'Buy the preview edition.');
    assert.equal((await trust.check(pay, 'SHOP_CHECKOUT', { item: 'preview' })).confirm, true);
    const wipe = await start('user', 'Delete the old message.');
    assert.equal((await trust.check(wipe, 'GMAIL_DELETE_MESSAGE', { id: 'm1' })).confirm, true);
    const limits = await start('user', 'Raise the monthly limit.');
    assert.equal(
      (await trust.check(limits, 'NOD_limits_update', { monthlyUsd: 40 })).confirm,
      true,
    );
    const prefs = await start('user', 'Change the notification rule.');
    assert.equal(
      (await trust.check(prefs, 'NOD_notification_preferences_update', { rules: 'Ask first' }))
        .confirm,
      true,
    );
    const report = await start('user', 'Send the bug report.');
    assert.equal((await trust.check(report, 'NOD_bug_report_send', {})).confirm, true);

    const allowing = createTrust({
      pool,
      ownerId,
      review: async (_instructions, input) => {
        const messages = (input as { userMessages?: unknown[] }).userMessages;
        return messages?.length
          ? { run: true, source: `message:${messages.length - 1}`, rule: false }
          : { run: false, source: null, rule: false };
      },
    });
    const allowedPay = await start('user', 'Buy the preview edition.');
    assert.equal(
      (await allowing.check(allowedPay, 'SHOP_CHECKOUT', { item: 'preview' })).confirm,
      true,
    );

    await pool.query(`UPDATE preferences SET rules=$1 WHERE owner_id=$2`, [
      'Always ask first before sending email.',
      ownerId,
    ]);
    const ruledTrust = createTrust({
      pool,
      ownerId,
      review: async () => ({ run: false, source: null, rule: true }),
    });
    const ruled = await start('user', 'Send Ana the synthetic report.');
    const verdict = await ruledTrust.check(ruled, 'GMAIL_SEND_EMAIL', {
      recipient_email: 'ana@example.test',
    });
    assert.equal(verdict.confirm, true);
    if (verdict.confirm) assert.equal(verdict.reason, 'rule');
  },
);
