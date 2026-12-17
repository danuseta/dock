import { JiraAPI } from '../datasources/JiraAPI';
import { StorageService } from '../storage/service';
import { confluenceFrom } from './confluence';
import { framed } from './duet-mcp';
import { sprintFilesService } from './sprint-files';
import { confluencePageId, developerReferenceLine, developerReferenceLink, emptySprintSources, firstLink, sprintSourcesLine, storageText, textPart, type SprintSources } from './sprint-sources';

export type GuideSource = 'reference' | 'contract' | 'file';

const jira = new JiraAPI();
const storage = new StorageService();

async function credentials() {
  const settings = await storage.getSettings();
  const value = (key: string) => settings.find((row) => row.key === key)?.value || '';
  const found = { domain: value('jiraUrl'), email: value('jiraEmail'), apiToken: value('jiraApiToken') };
  return found.domain && found.email && found.apiToken ? found : null;
}

async function sourcesOf(sprint: string | null): Promise<SprintSources> {
  if (!sprint) return emptySprintSources();
  const { sprintSourcesService } = await import('./sprint-draft-live');
  return sprintSourcesService.get(sprint).catch(() => emptySprintSources());
}

const sprintOf = (name: string | null | undefined) => (name && name !== 'No Sprint' ? name : null);

async function filePaths(sprint: string | null): Promise<string[]> {
  return sprint ? (await sprintFilesService.list(sprint).catch(() => [])).map((file) => file.path) : [];
}

export async function taskSourceLines(key: string, sprintOverride?: string | null): Promise<string[]> {
  const ticket = await jira.getTicket(key).catch(() => null);
  const sprint = sprintOverride ?? sprintOf(ticket?.sprintName);
  const reference = developerReferenceLine(ticket?.developerContext);
  const sources = sprint ? sprintSourcesLine(sprint, await sourcesOf(sprint), await filePaths(sprint)) : null;
  return [reference, sources].filter((line): line is string => !!line);
}

async function confluencePage(link: string, part: number, source: GuideSource): Promise<unknown> {
  const id = confluencePageId(link);
  if (!id) return 'the link names no Confluence page id';
  const found = await credentials();
  const body = found ? await confluenceFrom(found).pageBody(id).catch(() => null) : null;
  if (!body) return 'the page could not be read';
  const chunk = textPart(storageText(body.storage), part);
  return { source, title: body.page.title, version: body.page.version, part: chunk.part, parts: chunk.parts, text: framed(chunk.text) };
}

export async function ticketGuide(key: string, part: number, source: GuideSource, name?: string | null, sprintOverride?: string | null) {
  const ticket = await jira.getTicket(key).catch(() => null);
  const link = developerReferenceLink(ticket?.developerContext);
  const sprint = sprintOverride ?? sprintOf(ticket?.sprintName);
  const sources = await sourcesOf(sprint);
  const contract = sources.links.find((item) => item.kind === 'contract')?.url ?? firstLink(sources.contract);
  const files = sprint ? await sprintFilesService.list(sprint).catch(() => []) : [];
  let page: unknown;
  if (source === 'file') {
    const file = files.find((item) => item.name === name);
    if (!file) page = 'no sprint file has that name';
    else if (!file.readable) page = `${file.name} is not a text file; it is at ${file.path}`;
    else {
      const raw = await sprintFilesService.text(sprint as string, file.name);
      const chunk = textPart(/\.html?$/i.test(file.name) ? storageText(raw ?? '') : raw ?? '', part);
      page = { source, name: file.name, part: chunk.part, parts: chunk.parts, text: framed(chunk.text) };
    }
  } else {
    const target = source === 'contract' ? contract : link;
    page = target ? await confluencePage(target, part, source) : source === 'contract' ? 'the sprint sources have no contract link' : 'the ticket has no Developer Context page';
  }
  return {
    developerReference: link,
    contract,
    page,
    sprint,
    links: sources.links.map((item) => ({ kind: item.kind, label: framed(item.label), url: item.url })),
    notes: framed(sources.notes),
    files: files.map((file) => ({ name: file.name, readable: file.readable, path: file.path })),
  };
}
