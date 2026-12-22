/** Shared editor/designer contract. Callbacks commit one undoable action. Units are mm. */
import type { TemplateId, FontId, TextStyle, PageItem } from '../../lib/core/types';
export type { TemplateId, FontId, TextStyle } from '../../lib/core/types';
export type Scope = 'all' | 'sheet';
export type FieldOption = { id: string; label: string; value?: string; sheetDependent?: boolean; group?: string };
export type QuickLayoutsProps = { compact?: boolean; value: TemplateId; disabled?: boolean; onchange: (value: TemplateId) => void; ondefault?: () => void; oncleardefault?: () => void; hasDefault?: boolean; defaultTemplate?: TemplateId };
export type InspectorSelection = Pick<PageItem, 'id' | 'kind' | 'x' | 'y' | 'w' | 'h' | 'rotation' | 'style' | 'hidden' | 'true_scale' | 'overlaps' | 'edited' | 'stroke' | 'fill' | 'bar_um' | 'sheet_dependent'> & { added?: boolean; typed?: boolean; typedSheet?: boolean };
export type ItemInspectorProps = {
  selection: InspectorSelection[]; scope: Scope; disabled?: boolean; note?: string;
  hiddenItems: { id: string; label: string }[];
  onscope: (scope: Scope) => void;
  onchange: (patch: Omit<Partial<InspectorSelection>, 'style'> & { style?: Partial<TextStyle> }) => void;
  onaction: (action: 'align-left' | 'align-center' | 'align-right' | 'align-top' | 'align-middle' | 'align-bottom' | 'distribute-x' | 'distribute-y' | 'forward' | 'backward' | 'group' | 'ungroup' | 'duplicate' | 'delete' | 'style-similar' | 'reset-item' | 'reset-page' | 'fit-grains' | 'use-live') => void;
  onrestore: (id: string) => void;
  oncanvas?: (id: string) => void;
  onadd: (kind: 'text' | 'line' | 'rect') => void;
};
export type TextToolbarProps = { style: TextStyle; disabled?: boolean; typed?: boolean; placement?: 'above' | 'below'; onreset?: () => void; onstylesimilar?: () => void; ondone?: () => void; canField?: boolean; onchange: (patch: Partial<TextStyle>) => void; onfield: (anchor: HTMLButtonElement) => void; onuselive?: () => void };
export type FieldMenuProps = { fields: FieldOption[]; open: boolean; anchor?: HTMLElement; placement?: 'above' | 'below'; oninsert: (field: string) => void; onclose: () => void };
