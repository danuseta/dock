import { routineEvent } from './duet-budget';
import type { DuetSettings } from './duet-settings';

interface RoleEvent { source: string; kind: string; payload?: string | null }

export const operatorOnly = (events: RoleEvent[], settings: Pick<DuetSettings, 'roleSplit'>): boolean =>
  settings.roleSplit === true && events.length > 0 && events.every(routineEvent);

export const plannerModel = (settings: Pick<DuetSettings, 'model' | 'plannerModel'>): string =>
  settings.plannerModel && settings.plannerModel !== 'default' ? settings.plannerModel : settings.model;
