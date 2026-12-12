import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { maskSecrets } from '../integrations/duet-senders';
import { prisma } from '../storage/client';

const args = process.argv.slice(2);
const keepKeys = args.includes('--keep-keys');
const target = args.find((arg) => !arg.startsWith('--'));
const out = path.resolve(target || path.join(os.homedir(), '.local', 'state', 'dock', 'duet-replay'));
const fakes = new Map<string, string>();
const clean = (text: string | null) => {
  if (text === null) return null;
  const masked = maskSecrets(text);
  if (keepKeys) return masked;
  return masked.replace(/\b([A-Z][A-Z0-9_]{0,19})-(\d{1,9})\b/g, (_all, prefix: string, number: string) => {
    const key = `${prefix}-${number}`;
    if (!fakes.has(key)) fakes.set(key, `${prefix}-${1001 + fakes.size}`);
    return fakes.get(key) as string;
  });
};

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const findings = await prisma.judgeFinding.findMany({ where: { judgeCall: 'mistake', NOT: { ownerCall: 'not' } }, orderBy: { createdAt: 'asc' } });
  for (const finding of findings) {
    const answer = finding.messageId ? await prisma.chatMessage.findUnique({ where: { id: finding.messageId } }) : null;
    const wake = answer ? await prisma.chatMessage.findFirst({ where: { sessionId: answer.sessionId, role: 'user', id: { lt: answer.id } }, orderBy: { id: 'desc' } }) : null;
    fakes.clear();
    const scenario = {
      id: `judge-${finding.id.slice(0, 8)}`,
      cause: finding.cause,
      source: clean(`JudgeFinding ${finding.id} of ${finding.day}: ${finding.text}`),
      kind: 'judge-row',
      wakeText: clean(wake?.text ?? null),
      answerText: clean(answer?.text ?? null),
      quote: clean(finding.quote),
      shouldHave: { text: clean(finding.shouldHave) },
    };
    fs.writeFileSync(path.join(out, `${scenario.id}.json`), `${JSON.stringify(scenario, null, 2)}\n`);
  }
  process.stdout.write(`${findings.length} findings written to ${out}\n`);
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'unknown error'}\n`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
