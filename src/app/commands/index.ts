/** Enregistrement de toutes les commandes de l'application. */
import type { CommandRegistry } from '../../core/commands';
import { constraintCommands } from './constraints';
import { drawCommands } from './draw';
import { dimensionCommands } from './dimensions';
import { annotateCommands } from './annotate';
import { guideCommands } from './guides';
import { sheetCommands } from './sheets';
import { blockCommands } from './blocks';
import { templateCommands } from './templates';
import { ucsCommands } from './ucs';
import { faceEditCommands } from './faceEdit';
import { plotStyleCommands } from './plotStyles';
import { tools2dCommands } from './tools2d';
import { groupCommands } from './groups';
import { tableCommands } from './tables';
import { draftingCommands } from './drafting';
import { assemblyCommands } from './assembly';
import { surfaces3dCommands } from './surfaces3d';
import { exchangeCommands } from './exchange';
import { fileCommands } from './files';
import { tools3dCommands } from './tools3d';
import { sectionPlaneCommands } from './sectionPlanes';
import { presentationCommands } from './presentation';
import { holeCommands } from './holes';
import { array3dCommands } from './arrays3d';
import { drawingCommands } from './drawing';
import { layoutCommands } from './layouts';
import { sheetMetalCommands } from './sheetmetal';
import { renderCommands } from './render';
import { painterCommands } from './painter';
import { jointCommands } from './joints';
import { measureCommands } from './measure';
import { text3dCommands } from './text3d';
import { textFlipCommands } from './textFlip';
import { modifyCommands } from './modify';
import { selectCommands } from './select';
import { solidCommands } from './solids';
import { underlayCommands } from './underlays';
import { utilityCommands } from './utility';
import { interfaceCommands } from './interface';
import { updateCommands } from './updates';
import { scriptCommands } from './script';
import { bimCommands } from './bim';
import { print3dCommands } from './print3d';

export function registerAll(registry: CommandRegistry): void {
  for (const def of [...drawCommands, ...dimensionCommands, ...annotateCommands, ...guideCommands, ...modifyCommands, ...solidCommands, ...constraintCommands, ...utilityCommands, ...fileCommands, ...underlayCommands, ...tools3dCommands, ...sectionPlaneCommands, ...presentationCommands, ...selectCommands, ...measureCommands, ...text3dCommands, ...textFlipCommands, ...jointCommands, ...holeCommands, ...array3dCommands, ...renderCommands, ...painterCommands, ...drawingCommands, ...layoutCommands, ...sheetCommands, ...blockCommands, ...templateCommands, ...ucsCommands, ...faceEditCommands, ...plotStyleCommands, ...tools2dCommands, ...groupCommands, ...tableCommands, ...draftingCommands, ...assemblyCommands, ...surfaces3dCommands, ...exchangeCommands, ...sheetMetalCommands, ...interfaceCommands, ...updateCommands, ...scriptCommands, ...bimCommands, ...print3dCommands]) registry.register(def);
}
