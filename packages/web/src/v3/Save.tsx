// Save.tsx — one big Save button (Export with the last choices: full size JPEG unless Pro says
// otherwise); on a phone it opens the share sheet (Save Image), as Export does (D-059).

import { canShareFiles } from '../io/export.ts';
import { exportNow } from '../panel/ExportPanel.tsx';
import { busy } from '../state.ts';

export function SaveButton() {
  return (
    <button class="primary big" data-action="save" disabled={busy.value !== null} onClick={() => void exportNow()}
      title="Save the picture at full size">{canShareFiles() ? 'Save or share the picture' : 'Save the picture'}</button>
  );
}
