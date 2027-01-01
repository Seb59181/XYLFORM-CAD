/**
 * Outil MCP « projet » : arborescence du projet partagé ouvert, verrous, ouverture d'un plan,
 * création d'un dossier ou d'un plan. Un plan verrouillé par quelqu'un d'autre s'ouvre en
 * lecture seule : les scripts ne peuvent pas le modifier.
 */
import { lockText } from '../../core/project/locks';
import { findByPath, nodeLabel, treeText } from '../../core/project/model';
import type { AppHost } from '../AppHost';
import { newFolder, newPlan } from '../project/actions';
import { openPlan } from '../project/controller';

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export async function projectMcp(app: AppHost, a: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
  const s = app.project;
  if (!s) return { text: 'Aucun projet partagé ouvert dans Xylform CAD (barre Projet à gauche : Nouveau projet ou Ouvrir un projet). Sans projet, travaille dans le dessin actif.', isError: true };
  await s.refresh().catch(() => undefined);
  const action = str(a.action) || 'arbre';
  const describe = () => {
    const tree = treeText(s.data, (n) => {
      if (n.kind !== 'plan') return '';
      const other = s.lockedByOther(n.id);
      const saved = (s.planMtimes.get(n.id) ?? 0) > 0;
      return `${other ? ` — verrouillé : ouvert par ${lockText(other)} (lecture seule)` : s.mine.has(n.id) ? ' — ouvert par l’utilisateur (modifiable)' : ''}${saved ? '' : ' — jamais enregistré (vide)'}`;
    });
    const p = app.tab.plan;
    const active = p ? `Dessin actif : plan « ${nodeLabel(s.data, p.id)} »${p.readOnly ? ' en LECTURE SEULE (ne pas le modifier)' : ' (modifiable)'}.` : `Dessin actif : « ${app.doc.fileName} » (hors projet).`;
    const people = s.presence.length ? `Aussi ouvert par : ${s.presence.map((x) => x.user).join(', ')}.` : '';
    return [`Projet « ${s.name} » (${s.local ? 'dans ce navigateur' : s.dir})`, tree, active, people].filter(Boolean).join('\n');
  };
  switch (action) {
    case 'arbre':
      return { text: describe() };
    case 'ouvrir': {
      const target = str(a.plan);
      const node = target ? findByPath(s.data, target) : null;
      if (!node || node.kind !== 'plan') return { text: `Plan « ${target} » introuvable.\n\n${describe()}`, isError: true };
      const tab = await openPlan(app, node.id, { quiet: true });
      if (!tab) return { text: 'Ouverture annulée.', isError: true };
      return { text: `${tab.plan?.readOnly ? `« ${nodeLabel(s.data, node.id)} » ouvert en LECTURE SEULE${tab.plan.holder ? ` (ouvert par ${lockText(tab.plan.holder)})` : ''} : ne le modifie pas, préviens l’utilisateur.` : `« ${nodeLabel(s.data, node.id)} » ouvert et verrouillé pour l’utilisateur : tu peux le modifier par script, puis l’enregistrer (ENREG).`}\n\n${describe()}` };
    }
    case 'nouveau_dossier':
    case 'nouveau_plan': {
      const nom = str(a.nom);
      if (!nom) return { text: 'Donne le nom (nom="…").', isError: true };
      const dans = str(a.dans);
      const parent = dans ? findByPath(s.data, dans) : null;
      if (dans && (!parent || parent.kind !== 'folder')) return { text: `Dossier « ${dans} » introuvable.\n\n${describe()}`, isError: true };
      const n = action === 'nouveau_dossier' ? await newFolder(app, parent?.id ?? null, nom) : await newPlan(app, parent?.id ?? null, nom);
      return { text: `${action === 'nouveau_dossier' ? 'Dossier' : 'Plan'} « ${n ? nodeLabel(s.data, n.id) : nom} » créé.\n\n${describe()}` };
    }
    default:
      return { text: `Action inconnue « ${action} » : arbre, ouvrir, nouveau_dossier, nouveau_plan.`, isError: true };
  }
}
