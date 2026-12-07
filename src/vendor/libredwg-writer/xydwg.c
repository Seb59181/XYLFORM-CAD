/* Conversion DXF -> DWG (R2000) pour Xylform CAD, basée sur LibreDWG (GPL-3.0). */
#include <stdio.h>
#include <string.h>
#include "dwg.h"
#include "common.h"
#include "bits.h"


#include <emscripten/emscripten.h>

EMSCRIPTEN_KEEPALIVE int xy_dxf_to_dwg (const char *in, const char *out)
{
  Dwg_Data dwg;
  int error;
  memset (&dwg, 0, sizeof (dwg));
  dwg.opts = 0;
  dwg.header.version = R_2000;
  error = dxf_read_file (in, &dwg);
  if (error >= DWG_ERR_CRITICAL) { dwg_free (&dwg); return error; }
  dwg.header.version = R_2000;
  if (dwg.header.from_version == R_INVALID) dwg.header.from_version = dwg.header.version;
  error = dwg_write_file (out, &dwg);
  dwg_free (&dwg);
  return error;
}

