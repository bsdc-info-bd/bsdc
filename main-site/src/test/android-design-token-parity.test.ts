import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const palettePath = resolve(
  process.cwd(),
  '../android-app/core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/BsdcColorPalette.kt',
);
const cssPath = resolve(process.cwd(), 'src/styles/base.css');
const palette = readFileSync(palettePath, 'utf8');
const styles = readFileSync(cssPath, 'utf8');

function cssThemeBlock(selector: string): string {
  const start = styles.indexOf(selector);
  if (start < 0) throw new Error(`Missing CSS theme selector: ${selector}`);
  const openBrace = styles.indexOf('{', start);
  const closeBrace = styles.indexOf('}', openBrace);
  if (openBrace < 0 || closeBrace < 0) throw new Error(`Malformed CSS theme block: ${selector}`);
  return styles.slice(openBrace + 1, closeBrace);
}

function cssColor(theme: string, token: string): string {
  const block = cssThemeBlock(theme);
  const match = block.match(new RegExp(`--bsdc-${token}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  const value = match?.[1];
  if (value === undefined) throw new Error(`Missing --bsdc-${token} in ${theme}`);
  return value.toUpperCase();
}

function androidColor(name: string): string {
  const match = palette.match(new RegExp(`val ${name}\\s*=\\s*Color\\(0xFF([0-9a-fA-F]{6})\\)`));
  const value = match?.[1];
  if (value === undefined) throw new Error(`Missing BsdcPalette.${name}`);
  return `#${value}`.toUpperCase();
}

const semanticPairs = [
  {
    theme: ":root,\n[data-theme='light']",
    colors: [
      ['LightBlue', 'blue'],
      ['LightBlueText', 'blue-text'],
      ['LightBlueFill', 'blue-fill'],
      ['LightDanger', 'danger'],
      ['LightDangerText', 'danger-text'],
      ['LightDangerSoft', 'danger-soft'],
      ['LightWarn', 'warn'],
      ['LightWarnText', 'warn-text'],
      ['LightWarnSoft', 'warn-soft'],
    ],
  },
  {
    theme: "[data-theme='dark']",
    colors: [
      ['DarkBlue', 'blue'],
      ['DarkBlueText', 'blue-text'],
      ['DarkBlueSoft', 'blue-soft'],
      ['DarkDanger', 'danger'],
      ['DarkDangerText', 'danger-text'],
      ['DarkDangerSoft', 'danger-soft'],
      ['DarkWarn', 'warn'],
      ['DarkWarnText', 'warn-text'],
      ['DarkWarnSoft', 'warn-soft'],
    ],
  },
  {
    theme: "[data-theme='high-contrast']",
    colors: [
      ['HighContrastBlue', 'blue'],
      ['HighContrastBlueText', 'blue-text'],
      ['HighContrastBlueSoft', 'blue-soft'],
      ['HighContrastDanger', 'danger'],
      ['HighContrastDangerText', 'danger-text'],
      ['HighContrastDangerSoft', 'danger-soft'],
      ['HighContrastWarn', 'warn'],
      ['HighContrastWarnText', 'warn-text'],
      ['HighContrastWarnSoft', 'warn-soft'],
    ],
  },
] as const;

describe('Android design tokens — Web parity', () => {
  it('keeps accessible semantic colors aligned across light, dark, and high-contrast themes', () => {
    for (const { theme, colors } of semanticPairs) {
      for (const [androidToken, webToken] of colors) {
        expect(
          androidColor(androidToken),
          `${androidToken} should match --bsdc-${webToken} in ${theme}`,
        ).toBe(cssColor(theme, webToken));
      }
    }
  });
});
