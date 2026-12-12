import { contrast, type HostPalette } from '../src/theme';

const TEXT_PAIRS: readonly (readonly [string, string])[] = [
  ['text', 'canvas'],
  ['text', 'surface'],
  ['text', 'surfaceRaised'],
  ['textMuted', 'surfaceRaised'],
  ['placeholder', 'surfaceRaised'],
  ['text', 'surfaceOverlay'],
  ['toolbarForeground', 'toolbar'],
  ['toolbarControlForeground', 'toolbarControl'],
  ['secondaryForeground', 'secondary'],
  ['mutedForeground', 'muted'],
  ['messageForeground', 'messageSurface'],
  ['messageActionForeground', 'messageAction'],
  ['accentForeground', 'accent'],
  ['accentSurfaceForeground', 'accentSurface'],
  ['codeForeground', 'codeBackground'],
  ['searchMatchForeground', 'searchMatchBackground'],
  ['searchMatchActiveForeground', 'searchMatchActiveBackground'],
  ['sidebarForeground', 'sidebar'],
  ['sidebarMutedForeground', 'sidebar'],
  ['terminalForeground', 'terminalBackground'],
  ['errorForeground', 'errorSurface'],
  ['warningForeground', 'warningSurface'],
  ['updateForeground', 'updateSurface'],
];

const UI_PAIRS: readonly (readonly [string, string])[] = [
  ['messageAction', 'canvas'],
  ['messageAction', 'surface'],
  ['messageActionHover', 'canvas'],
  ['focus', 'canvas'],
  ['terminalCursor', 'terminalBackground'],
  ['searchMatchActiveBackground', 'canvas'],
  ['error', 'canvas'],
  ['warning', 'canvas'],
  ['update', 'canvas'],
];

export function paletteViolations(palette: HostPalette): string[] {
  const { colors, appearance } = palette;
  const failures: string[] = [];
  for (const [role, value] of Object.entries(colors)) {
    if (!/^#[0-9a-f]{6}$/.test(value)) failures.push(`${role} is not opaque lowercase hex: ${value}`);
  }
  for (const [fg, bg] of TEXT_PAIRS) {
    const ratio = contrast(colors[fg], colors[bg]);
    if (ratio < 4.5) failures.push(`text contrast ${fg} (${colors[fg]}) on ${bg} (${colors[bg]}) = ${ratio.toFixed(2)} < 4.5`);
  }
  for (const [fg, bg] of UI_PAIRS) {
    const ratio = contrast(colors[fg], colors[bg]);
    if (ratio < 3) failures.push(`UI contrast ${fg} (${colors[fg]}) on ${bg} (${colors[bg]}) = ${ratio.toFixed(2)} < 3.0`);
  }
  const inputRatio = contrast(colors.input, colors.canvas);
  if (inputRatio < 1.4) failures.push(`input contrast input (${colors.input}) on canvas (${colors.canvas}) = ${inputRatio.toFixed(2)} < 1.4`);
  if (appearance === 'dark') {
    const thumbRatio = contrast(colors.mutedForeground, colors.input);
    if (thumbRatio < 3) failures.push(`dark unchecked thumb contrast mutedForeground (${colors.mutedForeground}) on input (${colors.input}) = ${thumbRatio.toFixed(2)} < 3.0`);
  }
  return failures;
}
