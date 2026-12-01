// Tool settings panel: the active tool, and for points the code (618 = šupátko, 527 = značka …) and numbering.
import { getPref, setPref } from '../prefs';
import { h } from '../dom';
import { t } from '../i18n';
import { TOOL_KEYS } from '../cad/controller';
import type { ToolName } from '../cad/tools';

export class ToolPanel {
  readonly element = h('div', { class: 'panel tool-panel' });
  private readonly toolName = h('div', { class: 'tool-name' });
  private readonly code = h('input', { class: 'input mono point-code', maxlength: '16', placeholder: '618', autocomplete: 'off' }) as HTMLInputElement;
  private readonly next = h('div', { class: 'faint tool-next' });
  private readonly atVertices = h('input', { type: 'checkbox' }) as HTMLInputElement;
  private readonly vertexOption = h('label', { class: 'check vertex-option' }, this.atVertices, h('span', {}, t('toolpanel.vertexPoints')));
  private tool: ToolName | null = null;

  constructor() {
    this.code.value = getPref<string>('cad-code') ?? '';
    this.code.addEventListener('input', () => setPref('cad-code', this.code.value.trim()));
    // Enter in the code box goes back to drawing.
    this.code.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') this.code.blur(); });
    this.atVertices.checked = getPref<boolean>('cad-vertex-points') ?? false;
    this.atVertices.addEventListener('change', () => { setPref('cad-vertex-points', this.atVertices.checked); this.setTool(this.tool); });
    this.element.append(h('div', { class: 'tool-body' },
      this.toolName,
      this.vertexOption,
      h('label', { class: 'field' }, h('span', {}, t('toolpanel.code')), this.code),
      this.next));
    this.setTool(null);
  }

  get pointCode() { return this.code.value.trim(); }
  get vertexPoints() { return this.atVertices.checked; }

  setTool(name: ToolName | null) {
    this.tool = name;
    this.toolName.textContent = name ? t(TOOL_KEYS[name]) : t('toolpanel.none');
    const lines = name === 'line' || name === 'polyline';
    this.vertexOption.hidden = !lines;
    // The code box is in use whenever points are made.
    this.element.classList.toggle('point-tool', name === 'point' || name === 'vertexpoints' || (lines && this.atVertices.checked));
  }

  /** A point was saved with this number. */
  pointSaved(n: number) { this.next.textContent = `${t('toolpanel.last')} ${n} · ${t('toolpanel.next')} ${n + 1}`; }
}
