/**
 * Import IGES (noyau B-rep) : une boîte écrite en IGES (faces séparées, mode 0) est relue,
 * recousue et refermée en solide. Lent (WASM) : OCC=1 npx vitest run tests/iges.test.ts
 */
import { beforeAll, describe, expect, it } from 'vitest';
import initOpenCascade from 'opencascade.js/dist/node.js';
import { OccKernel } from '../src/kernel/OccKernel';

let k: OccKernel;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let oc: any;

describe.skipIf(!process.env.OCC)('Import IGES', () => {
  beforeAll(async () => {
    oc = await initOpenCascade();
    k = new OccKernel(oc);
  }, 120_000);

  it('boîte en faces IGES → solide fermé du bon volume', () => {
    const box = new oc.BRepPrimAPI_MakeBox_2(10, 20, 30).Shape();
    const w = new oc.IGESControl_Writer_2('MM', 0);
    w.AddShape(box, new oc.Message_ProgressRange_1());
    w.ComputeModel();
    expect(w.Write_2('/t.igs', false)).toBe(true);
    const data = oc.FS.readFile('/t.igs') as Uint8Array;
    oc.FS.unlink('/t.igs');
    const r = k.importStep(data, 'iges');
    expect(r.length).toBe(1);
    expect(r[0]!.display.solidCount).toBe(1);
    expect(r[0]!.display.volume).toBeCloseTo(6000, 2);
  });
});
