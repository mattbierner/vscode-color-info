import * as tinycolor from 'tinycolor2';
import * as vscode from 'vscode';

/**
 * A found color value in some text
 */
export interface ColorMatch {
    value: string;
    color: tinycolor.Instance;
    span: vscode.Range;
}

export type ColorValueExtractorType =
  | "hex"
  | "hex+alpha"
  | "rgb"
  | "hsl"
  | "css-color-names"
  | "bare-hsl";

/**
 * Extracts colors from lines of text.
 */
interface ColorValueExtractor {
  type: ColorValueExtractorType;
  getColors(input: string, position: vscode.Position): ColorMatch[];
}

/**
 * Extract all matches for a given regular expression on a line
 */
const getRegExForLine = (
  re: RegExp,
  line: string,
  lineNumber: number
): ColorMatch[] => {
  const matches: ColorMatch[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(line))) {
    const color = tinycolor(match[1]);
    if (color && color.isValid()) {
      const span = new vscode.Range(
        new vscode.Position(lineNumber, match.index),
        new vscode.Position(lineNumber, match.index + match[0].length)
      );

      matches.push({
        value: match[0],
        color,
        span,
      });
    }
  }
  return matches;
};

/**
 * Get all `rgb(...)` colors in a line of text.
 */
const rgbExtractor: ColorValueExtractor = {
  type: "rgb",
  getColors(line: string, position: vscode.Position) {
    return getRegExForLine(/(?:\b|^)(rgba?\(.+?\))/g, line, position.line);
  },
};

/**
 * Get all `hsl(...)` colors in a line of text.
 */
const hslExtractor: ColorValueExtractor = {
  type: "hsl",
  getColors(line: string, position: vscode.Position) {
    return getRegExForLine(/(?:\b|^)(hsla?\(.+?\))/g, line, position.line);
  },
};

/**
 * Get all hex colors in a line of text.
 */
const hexExtractor: ColorValueExtractor = {
  type: "hex",
  getColors(line: string, position: vscode.Position) {
    return getRegExForLine(
      /(?:^|\s|\W)(#(?:[0-9a-fA-F]{3}){1,2})(\b|$)/g,
      line,
      position.line
    );
  },
};

/**
 * Get all hex colors with alpha in a line of text.
 */
const hexaExtractor: ColorValueExtractor = {
  type: "hex+alpha",
  getColors(line: string, position: vscode.Position) {
    return getRegExForLine(
      /(?:^|\s|\W)(#(?:[0-9a-fA-F]{4}){1,2})(\b|$)/g,
      line,
      position.line
    );
  },
};

/**
 * Extracts named css colors
 */
const cssNameExtractor: ColorValueExtractor = {
  type: "css-color-names",
  getColors(line: string, position: vscode.Position) {
    const colorNameCharacter = /[a-z]/i;
    let right = "";
    for (let i = position.character; i < line.length; ++i) {
      const char = line[i];
      if (!char.match(colorNameCharacter)) {
        break;
      }
      right += char;
    }

    let left = "";
    let leftHead = position.character - 1;
    for (; leftHead >= 0; --leftHead) {
      const char = line[leftHead];
      if (!char.match(colorNameCharacter)) {
        break;
      }
      left = char + left;
    }

    // Make sure not to grab potential hex strings
    if (leftHead > 0 && line[leftHead] === "#") {
      return [];
    }

    leftHead = Math.max(leftHead, 0);

    const word = left + right;
    const color = tinycolor(word);
    if (color && color.isValid()) {
      const span = new vscode.Range(
        new vscode.Position(position.line, leftHead),
        new vscode.Position(position.line, leftHead + word.length)
      );

      return [
        {
          value: word,
          color,
          span,
        },
      ];
    }
    return [];
  },
};

const bareHslExtractor: ColorValueExtractor = {
  type: "bare-hsl",
  getColors(line: string, position: vscode.Position) {
    const re =
      /([0-9]{1,3})\s+([0-9]+(\.\d+)?%?)\s+([0-9]+(\.\d+)?%?)(?:\s*\/\s*([0-9]+(\.\d+)?%?|[0-1](\.\d+)?))?/g;
    const matches: ColorMatch[] = [];
    let match: RegExpExecArray | null;
    while ((match = re.exec(line))) {
      const h = parseInt(match[1]);

      const s_raw = match[2];
      const s_is_percent = s_raw.includes("%");
      let s = parseFloat(s_raw.replace("%", ""));
      if (!s_is_percent && s <= 1) s *= 100;

      const l_raw = match[4];
      const l_is_percent = l_raw.includes("%");
      let l = parseFloat(l_raw.replace("%", ""));
      if (!l_is_percent && l <= 1) l *= 100;

      let a = 1;
      if (match[6]) {
        const a_raw = match[6];
        const a_is_percent = a_raw.includes("%");
        const a_str = a_raw.replace("%", "");
        a = parseFloat(a_str);
        if (a_is_percent) a /= 100;
        else if (a <= 1) a = a; // already 0-1
        else a /= 100; // assume percent without %
      }
      if (h > 360 || s < 0 || s > 100 || l < 0 || l > 100 || a < 0 || a > 1)
        continue;
      const color = tinycolor({ h, s, l, a });
      if (color.isValid()) {
        const span = new vscode.Range(
          new vscode.Position(position.line, match.index),
          new vscode.Position(position.line, match.index + match[0].length)
        );
        matches.push({
          value: match[0],
          color,
          span,
        });
      }
    }
    return matches;
  },
};

interface ExtractorRegistry {
  [kind: string]: ColorValueExtractor;
}

const valueExtractorRegistry = [
  rgbExtractor,
  hslExtractor,
  hexExtractor,
  hexaExtractor,
  cssNameExtractor,
  bareHslExtractor,
].reduce((registry, extractor) => {
  registry[extractor.type] = extractor;
  return registry;
}, {} as ExtractorRegistry);

/**
 * Extracts color values from text
 */
export class ColorExtractor {
  private _valueExtractors: Set<ColorValueExtractor>;

  constructor(valueExtractorTypes: Set<ColorValueExtractorType>) {
    this._valueExtractors = new Set();
    for (const t of valueExtractorTypes) {
      const extractor = valueExtractorRegistry[t];
      if (extractor) {
        this._valueExtractors.add(extractor);
      }
    }
  }

  public getColorAtPosition(
    line: string,
    position: vscode.Position
  ): ColorMatch | undefined {
    const allColors = this.getColorsForLine(position, line).filter((x) =>
      x.span.contains(position)
    );
    return allColors[0];
  }

  public getAllColors(document: vscode.TextDocument): ColorMatch[] {
    const matches: ColorMatch[] = [];
    for (let i = 0; i < document.lineCount; i++) {
      const line = document.lineAt(i);
      matches.push(...this.getColorsForLine(line.range.start, line.text));
    }
    return matches;
  }

  /**
   * Get all color values in a line of text.
   */
  private getColorsForLine(
    position: vscode.Position,
    line: string
  ): ColorMatch[] {
    const matches: ColorMatch[] = [];
    for (const valueExtractor of this._valueExtractors) {
      matches.push(...valueExtractor.getColors(line, position));
    }
    return matches;
  }
}
