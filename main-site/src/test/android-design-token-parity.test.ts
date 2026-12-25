import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const palettePath = resolve(
  process.cwd(),
  '../android-app/core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/BsdcColorPalette.kt',
);
const cssPath = resolve(process.cwd(), 'src/styles/base.css');
const componentsCssPath = resolve(process.cwd(), 'src/styles/components.css');
const palette = readFileSync(palettePath, 'utf8');
const styles = readFileSync(cssPath, 'utf8');
const componentsStyles = readFileSync(componentsCssPath, 'utf8');

function lightTokens(): string {
  const start = styles.indexOf(':root,');
  if (start < 0) throw new Error('Missing CSS light token selector');
  const openBrace = styles.indexOf('{', start);
  const closeBrace = styles.indexOf('}', openBrace);
  if (openBrace < 0 || closeBrace < 0) throw new Error('Malformed CSS light token block');
  return styles.slice(openBrace + 1, closeBrace);
}

function cssColor(token: string): string {
  const match = lightTokens().match(new RegExp(`--bsdc-${token}:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  const value = match?.[1];
  if (value === undefined) throw new Error(`Missing --bsdc-${token} in light tokens`);
  return value.toUpperCase();
}

function androidColor(name: string): string {
  const match = palette.match(new RegExp(`val ${name}\\s*=\\s*Color\\(0xFF([0-9a-fA-F]{6})\\)`));
  const value = match?.[1];
  if (value === undefined) throw new Error(`Missing BsdcPalette.${name}`);
  return `#${value}`.toUpperCase();
}

const semanticPairs = [
  ['LightBlue', 'blue'],
  ['LightBlueText', 'blue-text'],
  ['LightBlueFill', 'blue-fill'],
  ['LightDanger', 'danger'],
  ['LightDangerText', 'danger-text'],
  ['LightDangerSoft', 'danger-soft'],
  ['LightWarn', 'warn'],
  ['LightWarnText', 'warn-text'],
  ['LightWarnSoft', 'warn-soft'],
] as const;

describe('Android design tokens — Web parity', () => {
  it('keeps accessible semantic colors aligned on the single light theme', () => {
    for (const [androidToken, webToken] of semanticPairs) {
      expect(androidColor(androidToken), `${androidToken} should match --bsdc-${webToken}`).toBe(
        cssColor(webToken),
      );
    }
  });

  it('does not ship a separate dark or high-contrast token block', () => {
    for (const css of [styles, componentsStyles]) {
      expect(css).not.toContain("[data-theme='dark']");
      expect(css).not.toContain("[data-theme='high-contrast']");
    }
  });
});
