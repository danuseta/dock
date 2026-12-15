import { useRef, useState } from 'react';
import { Crown, Lock, Pencil, Plus } from 'lucide-react';
import { Badge, Button, Checkbox, Input, Select, Textarea } from '../../components/ui';
import { DEFAULT_DISCORD_MESSAGE_TEMPLATE, DEFAULT_PR_TAG_TEMPLATE, MAX_PR_TAG_ROLE_LENGTH, MAX_PR_TAG_TEMPLATE_LENGTH, getPrTagError, renderDiscordMessageTemplate, renderPrTag } from '../../lib/discordTemplate';
import { DEFAULT_PERSONALITIES, DEFAULT_REVIEW_POST_TEMPLATE, DEFAULT_REVIEW_REPLY_TEMPLATE, DEFAULT_REVIEW_SKILL, MAX_PERSONALITY_DESCRIPTION, MAX_PERSONALITY_NAME, MAX_TEMPLATE_CHARS, MESSAGE_FORMATS, MESSAGE_KEYS, MESSAGE_MARKER, TEMPLATE_PLACEHOLDERS, personalityError, previewMessage, withPersonality, type MessageKind, type Personality } from '../../lib/reviewMessages';
import { saveErrorText } from '../../lib/saveError';
import { sectionErrors, type SectionValues } from '../sections';
import { SettingRow, SettingsCard } from '../SettingsParts';

const TEMPLATE_FIELDS = ['ticketKey', 'ticketTitle', 'ticketUrl', 'relatedTickets', 'pullRequests', 'demoUrl'];

const previewData = {
  ticket: { key: 'QRD-1055', title: '[BE] Component Template: folder support', url: 'https://mysales.atlassian.net/browse/QRD-1055' },
  pullRequests: [{ repo: 'ms-admin-worker-backend', title: 'feat(QRD-1055): add folder support to the component template module', url: 'https://github.com/qonekid/ms-admin-worker-backend/pull/969', status: 'OPEN' }],
  demoUrl: '- **QRD-1055:** https://docs.google.com/document/u/0/',
};

const REVIEW_MESSAGES: Record<MessageKind, { title: string; caption: string; fallback: string }> = {
  post: { title: 'Review post', caption: 'The message DOCK posts to the pr-review thread after a review. A skill writes it; the DOCK template needs no model.', fallback: DEFAULT_REVIEW_POST_TEMPLATE },
  reply: { title: 'Review reply', caption: 'The reply DOCK posts after a fix, or when every finding was not valid.', fallback: DEFAULT_REVIEW_REPLY_TEMPLATE },
};

const ReviewerTagCard = ({ values, set }: { values: SectionValues; set: (key: string, value: string) => void }) => {
  const on = values.prTagEnabled === 'true';
  const error = getPrTagError(values.prTagTemplate, values.prTagRole);
  return (
    <SettingsCard title="Reviewer tag" caption="A second message DOCK sends in the new pull request thread right after the post, so the team is pinged. Notes typed when posting by hand go before it.">
      <label className="mb-3 flex items-start gap-3 text-sm">
        <Checkbox checked={on} onChange={(event) => set('prTagEnabled', String(event.target.checked))} />
        <span><b className="font-semibold text-foreground">Tag reviewers after the PR post</b><span className="block text-xs text-muted-foreground">{'{{slots}}'} is -1 when every posted ticket is a Bug in Jira, -2 otherwise. When Jira or the role cannot be read, you are told.</span></span>
      </label>
      <div className={on ? '' : 'opacity-50'}>
        <SettingRow label="Message" help="{{role}} is the role, {{slots}} is -1 or -2.">
          <Input aria-label="Reviewer tag message" className="font-mono text-xs" value={values.prTagTemplate} maxLength={MAX_PR_TAG_TEMPLATE_LENGTH} disabled={!on} aria-invalid={Boolean(error)} onChange={(event) => set('prTagTemplate', event.target.value)} />
        </SettingRow>
        <SettingRow label="Role" help="The Discord role name, found with the DOCK bot and pinged.">
          <Input aria-label="Reviewer tag role" className="w-48 font-mono text-xs" value={values.prTagRole} maxLength={MAX_PR_TAG_ROLE_LENGTH} disabled={!on} onChange={(event) => set('prTagRole', event.target.value)} />
        </SettingRow>
        {error && <p className="mt-2 text-pretty text-xs text-status-conflict" role="alert">{error}</p>}
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="m-0 font-mono text-xs text-muted-foreground" aria-live="polite">{renderPrTag(values.prTagTemplate, values.prTagRole, '-2')}</p>
          <Button size="sm" variant="ghost" disabled={!on} onClick={() => set('prTagTemplate', DEFAULT_PR_TAG_TEMPLATE)}>Restore default</Button>
        </div>
      </div>
    </SettingsCard>
  );
};

const ReviewMessageCard = ({ kind, values, set, skills, personalities }: { kind: MessageKind; values: SectionValues; set: (key: string, value: string) => void; skills: string[]; personalities: Personality[] }) => {
  const keys = MESSAGE_KEYS[kind];
  const chosen = personalities.find((item) => item.name === values[keys.personality])?.name ?? personalities[0]?.name;
  const info = REVIEW_MESSAGES[kind];
  const format = values[keys.format];
  const skill = values[keys.skill];
  const template = values[keys.template];
  const names = skills.includes(skill) ? skills : [skill, ...skills];
  return (
    <SettingsCard title={info.title} caption={info.caption}>
      <div className="mb-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label={`${info.title} format`}>
        {MESSAGE_FORMATS[kind].map((option) => (
          <button key={option.value} type="button" role="radio" aria-checked={format === option.value} onClick={() => set(keys.format, option.value)} className={`inline-flex items-center rounded-xs border px-2.5 py-1.5 text-[0.78rem] max-[900px]:min-h-11 ${format === option.value ? 'border-accent bg-accent-dim text-foreground' : 'border-border bg-surface-1 text-secondary-foreground hover:border-border-glow'}`}>{option.label}</button>
        ))}
      </div>
      {format === 'skill' && (
        <div className="mb-3">
          <Select aria-label={`${info.title} skill`} value={skill} onValueChange={(value) => set(keys.skill, value)} options={names.map((name) => ({ value: name, label: name === DEFAULT_REVIEW_SKILL ? `${name} (default)` : name }))} />
          <p className="mt-1 text-pretty text-xs text-muted-foreground">Any installed skill, your own included. The session writes the message with it and DOCK posts it. A skill that is gone, or an empty message, falls back to the DOCK template and you are told.</p>
        </div>
      )}
      {format === 'template' && (
        <div className="mb-3">
          <div className="mb-2 flex flex-wrap gap-1.5">{TEMPLATE_PLACEHOLDERS[kind].map((field) => <Badge key={field} variant="accent" className="font-mono text-[0.7rem]">{`{{${field}}}`}</Badge>)}</div>
          <Textarea aria-label={`${info.title} template`} className="min-h-[96px] bg-surface-0 font-mono text-xs leading-5" value={template} maxLength={MAX_TEMPLATE_CHARS} onChange={(event) => set(keys.template, event.target.value)} />
          <div className="mt-2 flex items-center justify-between gap-2"><Badge>{template.length}/{MAX_TEMPLATE_CHARS}</Badge><Button size="sm" variant="ghost" onClick={() => set(keys.template, info.fallback)}>Restore default</Button></div>
        </div>
      )}
      {format === 'personality' && (
        <div className="mb-3">
          <div className="flex flex-col gap-1.5" role="radiogroup" aria-label={`${info.title} personality`}>
            {personalities.map((item) => (
              <button key={item.name} type="button" role="radio" aria-checked={chosen === item.name} onClick={() => set(keys.personality, item.name)} className={`flex items-start gap-2.5 rounded-xs border px-3 py-2 text-left text-sm max-[900px]:min-h-11 ${chosen === item.name ? 'border-accent bg-accent-dim' : 'border-border bg-surface-1 hover:border-border-glow'}`}>
                <span className={`mt-1 size-3 flex-none rounded-full border ${chosen === item.name ? 'border-accent bg-accent' : 'border-muted-foreground'}`} aria-hidden="true" />
                <span className="min-w-0"><b className="font-semibold text-foreground">{item.name}</b><span className="block text-pretty text-xs text-muted-foreground">{item.description}</span></span>
              </button>
            ))}
          </div>
          <p className="mt-1 text-pretty text-xs text-muted-foreground">The session writes the message with {DEFAULT_REVIEW_SKILL} in this voice. The Guild Master adds and edits personalities.</p>
        </div>
      )}
      {format === 'builtin' && <p className="mb-3 text-pretty text-xs text-muted-foreground">DOCK writes the reply from the round: what was fixed at which commit, and what was left as is and why.</p>}
      <div className="rounded-md border border-border bg-[oklch(0.19_0.01_265)] p-4">
        <p className="mb-2 flex items-center gap-2 font-display text-sm font-bold"><span className="size-6 rounded-full bg-status-discord" aria-hidden="true" />DOCK <Badge className="px-1.5 py-0 text-[0.6rem]">APP</Badge><Badge variant="accent" className="ml-auto px-1.5 py-0 text-[0.6rem]">preview</Badge></p>
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6 text-foreground" aria-live="polite">{previewMessage(kind, format, template)}</pre>
        <p className="mt-2 mb-0 flex items-center gap-1.5 border-t border-border pt-2 font-mono text-[0.7rem] text-muted-foreground"><Lock size={11} aria-hidden="true" className="flex-none" />{MESSAGE_MARKER[kind]}</p>
      </div>
      <p className="mt-2 text-pretty text-xs text-muted-foreground">The marker line is added by DOCK and cannot be changed: a teammate's DOCK reads the review through it.</p>
    </SettingsCard>
  );
};

interface PersonalityDraft { index: number | null; name: string; description: string; pin: string }

export type SavePersonalities = (personalities: string, pin: string) => Promise<boolean>;

const GuildPersonalitiesCard = ({ personalities, onSave }: { personalities: Personality[]; onSave?: SavePersonalities }) => {
  const [draft, setDraft] = useState<PersonalityDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const canEdit = Boolean(onSave);
  const open = (index: number | null) => {
    const item = index === null ? null : personalities[index];
    setDraft({ index, name: item?.name ?? '', description: item?.description ?? '', pin: '' });
    setError(null);
  };
  const submit = async () => {
    if (!draft || !onSave) return;
    const invalid = personalityError(personalities, draft, draft.index);
    if (invalid) { setError(invalid); return; }
    if (!draft.pin) { setError('Enter the master PIN to save as Guild Master.'); return; }
    setLoading(true);
    try {
      if (!(await onSave(JSON.stringify(withPersonality(personalities, draft, draft.index)), draft.pin))) { setError('Not saved. Check the connection, then try again.'); return; }
      setDraft(null);
      setError(null);
    } catch (failure) {
      setError(saveErrorText(failure));
    } finally {
      setLoading(false);
    }
  };
  const form = draft && (
    <div className="flex flex-col gap-2 rounded-xs border border-accent bg-surface-0 p-3">
      <Input aria-label="Personality name" placeholder="Name" value={draft.name} maxLength={MAX_PERSONALITY_NAME} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
      <Textarea aria-label="Personality description" placeholder="How the session writes in this voice" className="min-h-[64px] text-sm" value={draft.description} maxLength={MAX_PERSONALITY_DESCRIPTION} onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      <Input type="password" inputMode="numeric" autoComplete="off" aria-label="Guild Master PIN" placeholder="Master PIN" className="w-40 font-mono" value={draft.pin} onChange={(event) => setDraft({ ...draft, pin: event.target.value })} />
      {error && <p className="m-0 text-pretty text-xs text-status-conflict" role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => { setDraft(null); setError(null); }}>Cancel</Button>
        <Button size="sm" disabled={loading} onClick={() => void submit()}>{loading ? 'Saving' : 'Save'}</Button>
      </div>
    </div>
  );
  return (
    <SettingsCard
      title="Guild personalities"
      caption={canEdit ? 'Only the Guild Master edits this list, with the master PIN. Every DOCK in the guild can pick one.' : 'Only the Guild Master edits this list. Set a master PIN in Security to edit it. Every DOCK in the guild can pick one.'}
      aside={canEdit ? <Button size="sm" variant="ghost" disabled={Boolean(draft)} onClick={() => open(null)}><Plus size={14} aria-hidden="true" />New personality</Button> : <Badge><Crown size={11} aria-hidden="true" />Guild Master</Badge>}
    >
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {personalities.map((item, index) => (
          <li key={item.name}>
            {draft?.index === index ? form : (
              <div className="flex items-start justify-between gap-3 rounded-xs border border-border bg-surface-1 px-3 py-2">
                <span className="min-w-0 text-sm"><b className="font-semibold text-foreground">{item.name}</b><span className="block text-pretty text-xs text-muted-foreground">{item.description}</span></span>
                {canEdit && <Button size="sm" variant="ghost" disabled={Boolean(draft)} aria-label={`Edit ${item.name}`} onClick={() => open(index)}><Pencil size={13} aria-hidden="true" />Edit</Button>}
              </div>
            )}
          </li>
        ))}
        {draft?.index === null && <li>{form}</li>}
      </ul>
      <p className="mt-2 text-pretty text-xs text-muted-foreground">Skill and DOCK template still work as before. The marker line stays.</p>
    </SettingsCard>
  );
};

export const DiscordMessagesSection = ({ values, set, skills = [], personalities = DEFAULT_PERSONALITIES, onSavePersonalities }: { values: SectionValues; set: (key: string, value: string) => void; skills?: string[]; personalities?: Personality[]; onSavePersonalities?: SavePersonalities }) => {
  const templateRef = useRef<HTMLTextAreaElement>(null);
  const template = values.discordMessageTemplate;
  const tagError = getPrTagError(values.prTagTemplate, values.prTagRole);
  const error = sectionErrors('messages', values).find((message) => message !== tagError);

  const insert = (field: string) => {
    const area = templateRef.current;
    const token = `{{${field}}}`;
    const start = area?.selectionStart ?? template.length;
    const end = area?.selectionEnd ?? template.length;
    set('discordMessageTemplate', template.slice(0, start) + token + template.slice(end));
    requestAnimationFrame(() => { area?.focus(); area?.setSelectionRange(start + token.length, start + token.length); });
  };

  return (
    <div className="flex flex-col gap-5">
    <div className="grid grid-cols-2 gap-5 max-[1100px]:grid-cols-1">
      <SettingsCard title="Message template" caption="Markdown. A line with a ticket field repeats per ticket in a group." aside={<Badge>{template.length}/2000</Badge>}>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {TEMPLATE_FIELDS.map((field) => <Button key={field} size="sm" variant="ghost" className="h-7 border-accent/30 bg-accent-dim px-2 font-mono text-[0.7rem] text-accent" onClick={() => insert(field)}>{`{{${field}}}`}</Button>)}
        </div>
        <Textarea ref={templateRef} aria-label="Message template" className="min-h-[260px] bg-surface-0 font-mono text-xs leading-5" value={template} maxLength={2000} aria-invalid={Boolean(error)} aria-describedby={error ? 'discord-template-error' : undefined} onChange={(event) => set('discordMessageTemplate', event.target.value)} />
        {error && <p id="discord-template-error" className="mt-2 text-pretty text-xs text-status-conflict" role="alert">{error}</p>}
        <div className="mt-3"><Button size="sm" variant="ghost" onClick={() => set('discordMessageTemplate', DEFAULT_DISCORD_MESSAGE_TEMPLATE)}>Restore default</Button></div>
      </SettingsCard>

      <SettingsCard title="Preview" caption="With a sample ticket, as Discord shows it." aside={<Badge>live</Badge>}>
        <div className="min-h-[260px] rounded-md border border-border bg-[oklch(0.19_0.01_265)] p-4">
          <p className="mb-2 flex items-center gap-2 font-display text-sm font-bold"><span className="size-6 rounded-full bg-status-discord" aria-hidden="true" />DOCK <Badge className="px-1.5 py-0 text-[0.6rem]">APP</Badge></p>
          {error
            ? <p className="text-pretty text-sm text-status-conflict">Fix the template error to see the preview.</p>
            : <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-6 text-foreground" aria-live="polite">{renderDiscordMessageTemplate(template, previewData)}</pre>}
        </div>
        <p className="mt-3 text-pretty text-xs text-muted-foreground">The ticket page lets you post to an existing thread or start a new one in a forum channel.</p>
      </SettingsCard>
    </div>
    <ReviewerTagCard values={values} set={set} />
    <div className="grid grid-cols-2 gap-5 max-[1100px]:grid-cols-1">
      <ReviewMessageCard kind="post" values={values} set={set} skills={skills} personalities={personalities} />
      <ReviewMessageCard kind="reply" values={values} set={set} skills={skills} personalities={personalities} />
    </div>
    <GuildPersonalitiesCard personalities={personalities} onSave={onSavePersonalities} />
    </div>
  );
};
