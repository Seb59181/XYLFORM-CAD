/**
 * Calculs des scripts : expressions arithmétiques sûres (sans `eval`) utilisées par SOIT, POUR,
 * SI et les accolades `{…}` des lignes de script.
 *
 *   + − × ÷ : `+ - * /`, puissance `^`, reste `%`, parenthèses ;
 *   comparaisons `< <= > >= == !=` (1 = vrai, 0 = faux), `et`/`&&`, `ou`/`||`, `non`/`!` ;
 *   fonctions : sin cos tan asin acos atan (degrés), atan2, sqrt racine, abs, min, max, round
 *   arrondi, floor, ceil, pow, hypot, log, exp ; constante `pi`.
 */

export type Vars = Record<string, number>;

const FUNCS: Record<string, (...a: number[]) => number> = {
  sin: (d) => Math.sin((d * Math.PI) / 180),
  cos: (d) => Math.cos((d * Math.PI) / 180),
  tan: (d) => Math.tan((d * Math.PI) / 180),
  asin: (v) => (Math.asin(v) * 180) / Math.PI,
  acos: (v) => (Math.acos(v) * 180) / Math.PI,
  atan: (v) => (Math.atan(v) * 180) / Math.PI,
  atan2: (y, x) => (Math.atan2(y, x) * 180) / Math.PI,
  sqrt: Math.sqrt,
  racine: Math.sqrt,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  round: (v, n = 0) => Math.round(v * 10 ** n) / 10 ** n,
  arrondi: (v, n = 0) => Math.round(v * 10 ** n) / 10 ** n,
  floor: Math.floor,
  ceil: Math.ceil,
  pow: Math.pow,
  hypot: Math.hypot,
  log: Math.log,
  exp: Math.exp,
};

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)/.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', v: Number(num[1]) });
      i += num[1]!.length;
      continue;
    }
    const id = /^[A-Za-z_À-ÿ][\wÀ-ÿ]*/.exec(src.slice(i));
    if (id) {
      out.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) {
      out.push({ t: 'op', v: two });
      i += 2;
      continue;
    }
    if ('+-*/^%()<>,!='.includes(c)) {
      out.push({ t: 'op', v: c === '=' ? '==' : c });
      i++;
      continue;
    }
    throw new Error(`Caractère inattendu « ${c} » dans « ${src} ».`);
  }
  return out;
}

/** Valeur d'une expression ; erreur explicite (variable inconnue, syntaxe…). */
export function evalExpr(src: string, vars: Vars): number {
  const toks = lex(src);
  let pos = 0;
  const peek = () => toks[pos];
  const isOp = (v: string) => {
    const t = peek();
    return !!t && t.t === 'op' && t.v === v;
  };
  const isWord = (v: string) => {
    const t = peek();
    return !!t && t.t === 'id' && t.v.toLowerCase() === v;
  };
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`« ${v} » attendu dans « ${src} ».`);
    pos++;
  };
  const or = (): number => {
    let a = and();
    while (isOp('||') || isWord('ou')) {
      pos++;
      const b = and();
      a = a || b ? 1 : 0;
    }
    return a;
  };
  const and = (): number => {
    let a = cmp();
    while (isOp('&&') || isWord('et')) {
      pos++;
      const b = cmp();
      a = a && b ? 1 : 0;
    }
    return a;
  };
  const cmp = (): number => {
    let a = sum();
    for (;;) {
      const t = peek();
      if (!t || t.t !== 'op' || !['<', '<=', '>', '>=', '==', '!='].includes(t.v)) return a;
      pos++;
      const b = sum();
      const e = 1e-9;
      a = (t.v === '<' ? a < b - e : t.v === '<=' ? a <= b + e : t.v === '>' ? a > b + e : t.v === '>=' ? a >= b - e : t.v === '==' ? Math.abs(a - b) <= e : Math.abs(a - b) > e) ? 1 : 0;
    }
  };
  const sum = (): number => {
    let a = prod();
    while (isOp('+') || isOp('-')) {
      const op = toks[pos++]!.v;
      const b = prod();
      a = op === '+' ? a + b : a - b;
    }
    return a;
  };
  const prod = (): number => {
    let a = unary();
    while (isOp('*') || isOp('/') || isOp('%')) {
      const op = toks[pos++]!.v;
      const b = unary();
      if ((op === '/' || op === '%') && b === 0) throw new Error(`Division par zéro dans « ${src} ».`);
      a = op === '*' ? a * b : op === '/' ? a / b : a % b;
    }
    return a;
  };
  const unary = (): number => {
    if (isOp('-')) return pos++, -unary();
    if (isOp('+')) return pos++, unary();
    if (isOp('!') || isWord('non')) return pos++, unary() ? 0 : 1;
    return power();
  };
  const power = (): number => {
    const a = atom();
    if (isOp('^')) {
      pos++;
      return Math.pow(a, unary());
    }
    return a;
  };
  const atom = (): number => {
    const t = toks[pos++];
    if (!t) throw new Error(`Expression incomplète : « ${src} ».`);
    if (t.t === 'num') return t.v;
    if (t.t === 'op' && t.v === '(') {
      const v = or();
      expect(')');
      return v;
    }
    if (t.t === 'id') {
      const name = t.v;
      if (isOp('(')) {
        pos++;
        const f = FUNCS[name.toLowerCase()];
        if (!f) throw new Error(`Fonction inconnue : ${name}.`);
        const args: number[] = [];
        if (!isOp(')')) {
          args.push(or());
          while (isOp(',')) pos++, args.push(or());
        }
        expect(')');
        return f(...args);
      }
      if (name.toLowerCase() === 'pi') return Math.PI;
      if (name in vars) return vars[name]!;
      const ci = Object.keys(vars).find((k) => k.toLowerCase() === name.toLowerCase());
      if (ci) return vars[ci]!;
      throw new Error(`Variable inconnue : ${name} (définissez-la avec SOIT ${name} = …).`);
    }
    throw new Error(`Expression incorrecte : « ${src} ».`);
  };
  const v = or();
  if (pos < toks.length) throw new Error(`Expression incorrecte : « ${src} ».`);
  if (!Number.isFinite(v)) throw new Error(`Résultat non numérique : « ${src} ».`);
  return v;
}

/** Nombre écrit pour la ligne de commande (point décimal, 6 décimales au plus). */
export const fmtNum = (v: number) => String(Math.round(v * 1e6) / 1e6);

/** Remplace chaque `{expression}` du texte (hors guillemets non) par sa valeur. */
export function substitute(text: string, vars: Vars): string {
  return text.replace(/\{([^{}]*)\}/g, (_, e: string) => fmtNum(evalExpr(e, vars)));
}
