/*
 * Runs the Apex tests of the rule classes on this computer, without a Salesforce org.
 * It changes the Apex code to JavaScript. It supports only the parts of Apex that the
 * rule classes use, so a pass here does not replace a test run in Salesforce.
 */
const fs = require('fs');
const path = require('path');
const { ApexParserFactory } = require('@apexdevtools/apex-parser');

const CLASSES = path.join(__dirname, '../force-app/main/default/classes');
const RULES = ['ValueRules', 'DomainRules', 'NameRules', 'MatchResult', 'AccountMatcher', 'AccountGrader', 'ContactMatcher', 'ResearchRules'];

const kind = (n) => n.constructor.name.replace(/Context$/, '');
const kids = (n) => n.children || [];
const text = (n) => n.getText();
const child = (n, k) => kids(n).find((c) => kind(c) === k);
const all = (n, k, out = []) => {
  for (const c of kids(n)) {
    if (kind(c) === k) out.push(c);
    all(c, k, out);
  }
  return out;
};

class Scope {
  constructor(parent) {
    this.parent = parent;
    this.names = new Set();
  }
  has(n) {
    return this.names.has(n) || (this.parent ? this.parent.has(n) : false);
  }
}

class Emitter {
  constructor() {
    this.stack = [];
    this.scope = new Scope(null);
  }
  inScope(fn) {
    this.scope = new Scope(this.scope);
    const r = fn();
    this.scope = this.scope.parent;
    return r;
  }
  resolve(name) {
    if (this.scope.has(name)) return name + '_';
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const c = this.stack[i];
      if (c.instance.has(name)) return 'this.' + name;
      if (c.statics.has(name)) return c.path + '.' + name;
    }
    return name;
  }
  classDecl(node, outer) {
    const name = text(child(node, 'Id'));
    const info = { path: outer ? `${outer}.${name}` : name, instance: new Set(), statics: new Set() };
    const members = kids(child(node, 'ClassBody')).filter((c) => child(c, 'MemberDeclaration'));
    const parts = members.map((m) => {
      const isStatic = kids(m).some((c) => kind(c) === 'Modifier' && text(c).toLowerCase() === 'static');
      return { isStatic, isTest: /@istest/i.test(text(m).slice(0, 8)), node: kids(child(m, 'MemberDeclaration'))[0] };
    });
    for (const p of parts) {
      const target = p.isStatic ? info.statics : info.instance;
      if (kind(p.node) === 'MethodDeclaration') target.add(text(child(p.node, 'Id')));
      if (kind(p.node) === 'FieldDeclaration') all(p.node, 'VariableDeclarator').forEach((v) => target.add(text(child(v, 'Id'))));
      if (kind(p.node) === 'ClassDeclaration') info.statics.add(text(child(p.node, 'Id')));
    }
    this.stack.push(info);
    const fields = [];
    const body = [];
    const after = [];
    let ctor = null;
    for (const p of parts) {
      const k = kind(p.node);
      if (k === 'FieldDeclaration') {
        for (const v of all(p.node, 'VariableDeclarator')) {
          const init = kids(v).length > 1 ? this.expr(kids(v)[2]) : 'null';
          const n = text(child(v, 'Id'));
          if (p.isStatic) after.push(`${info.path}.${n} = ${init};`);
          else fields.push(`this.${n} = ${init};`);
        }
      } else if (k === 'MethodDeclaration') {
        const n = text(child(p.node, 'Id'));
        body.push(`${p.isStatic ? 'static ' : ''}${n}${this.fn(p.node)}`);
        if (p.isTest) after.push(`$tests.push(['${info.path}.${n}', () => ${info.path}.${n}()]);`);
      } else if (k === 'ConstructorDeclaration') {
        ctor = this.fn(p.node);
      } else if (k === 'ClassDeclaration') {
        after.unshift(this.classDecl(p.node, info.path));
      } else throw new Error('Not supported: ' + k);
    }
    this.stack.pop();
    ctor = ctor ? ctor.replace('{', '{' + fields.join('')) : `(){${fields.join('')}}`;
    const head = outer ? `${info.path} = class ` : `globalThis.${name} = class ${name} `;
    return `${head}{constructor${ctor}\n${body.join('\n')}};\n${after.join('\n')}`;
  }
  fn(node) {
    return this.inScope(() => {
      const params = all(child(node, 'FormalParameters'), 'FormalParameter').map((f) => text(child(f, 'Id')));
      params.forEach((p) => this.scope.names.add(p));
      return `(${params.map((p) => p + '_').join(',')})${this.block(child(node, 'Block'))}`;
    });
  }
  block(node) {
    return this.inScope(() => '{' + kids(node).filter((c) => kind(c) === 'Statement').map((s) => this.stmt(s)).join('\n') + '}');
  }
  vars(node) {
    return 'let ' + all(node, 'VariableDeclarator').map((v) => {
      const n = text(child(v, 'Id'));
      const init = kids(v).length > 1 ? this.expr(kids(v)[2]) : 'null';
      this.scope.names.add(n);
      return `${n}_ = ${init}`;
    }).join(', ');
  }
  stmt(s) {
    const n = kind(s) === 'Statement' ? kids(s)[0] : s;
    const c = kids(n);
    switch (kind(n)) {
      case 'Block': return this.block(n);
      case 'LocalVariableDeclarationStatement': return this.vars(n) + ';';
      case 'ExpressionStatement': return this.expr(c[0]) + ';';
      case 'ReturnStatement': return `return ${c.length > 2 ? this.expr(c[1]) : ''};`;
      case 'ContinueStatement': return 'continue;';
      case 'BreakStatement': return 'break;';
      case 'IfStatement': {
        const st = c.filter((x) => kind(x) === 'Statement');
        return `if ${this.expr(child(n, 'ParExpression'))} ${this.stmt(st[0])}` + (st[1] ? ` else ${this.stmt(st[1])}` : '');
      }
      case 'WhileStatement': return `while ${this.expr(child(n, 'ParExpression'))} ${this.stmt(child(n, 'Statement'))}`;
      case 'ForStatement': return this.inScope(() => {
        const ctl = child(n, 'ForControl');
        const each = child(ctl, 'EnhancedForControl');
        if (each) {
          const list = this.expr(kids(each).at(-1));
          const v = text(child(each, 'Id'));
          this.scope.names.add(v);
          return `for (const ${v}_ of ${list}) ${this.stmt(child(n, 'Statement'))}`;
        }
        const init = this.vars(child(ctl, 'ForInit'));
        const cond = kids(ctl).find((x) => /Expression$/.test(kind(x)));
        const upd = kids(kids(child(ctl, 'ForUpdate'))[0]).filter((x) => text(x) !== ',').map((x) => this.expr(x));
        return `for (${init}; ${this.expr(cond)}; ${upd.join(',')}) ${this.stmt(child(n, 'Statement'))}`;
      });
      default: throw new Error('Not supported: ' + kind(n) + ' ' + text(n));
    }
  }
  args(node) {
    const list = node && child(node, 'ExpressionList');
    return list ? kids(list).filter((x) => text(x) !== ',').map((x) => this.expr(x)).join(',') : '';
  }
  expr(n) {
    const c = kids(n);
    switch (kind(n)) {
      case 'ParExpression': return `(${this.expr(c[1])})`;
      case 'SubExpression': return `(${this.expr(c[1])})`;
      case 'PrimaryExpression': {
        const p = c[0];
        if (kind(p) === 'ThisPrimary') return 'this';
        if (kind(p) === 'LiteralPrimary') return text(p).startsWith("'") ? text(p) : text(p).toLowerCase();
        if (kind(p) === 'IdPrimary') return this.resolve(text(p));
        throw new Error('Not supported: ' + kind(p));
      }
      case 'MethodCallExpression': {
        const call = c[0];
        return `${this.resolve(text(child(call, 'Id')))}(${this.args(call)})`;
      }
      case 'DotExpression': {
        const target = this.expr(c[0]);
        const m = c[2];
        if (kind(m) === 'DotMethodCall') return `$call(${target},'${text(child(m, 'AnyId'))}',[${this.args(m)}])`;
        return `${target}.${text(m)}`;
      }
      case 'ArrayExpression': return `$at(${this.expr(c[0])},${this.expr(c[2])})`;
      case 'NewExpression': {
        const cr = c.at(-1);
        const type = text(child(cr, 'CreatedName')).replace(/<.*/, '');
        const set = child(cr, 'SetCreatorRest') || child(cr, 'ArrayCreatorRest');
        if (type === 'List' || type === 'Set') {
          const items = set ? all(set, 'ExpressionList').slice(0, 1).flatMap((l) => kids(l)) : set ? kids(set) : [];
          const src = items.length ? items : set ? kids(set) : [];
          return `new $${type}([${src.filter((x) => !['{', '}', ','].includes(text(x))).map((x) => this.expr(x)).join(',')}])`;
        }
        const rest = child(cr, 'ClassCreatorRest');
        const ref = type.includes('.') ? type : this.resolve(type);
        return `new ${ref}(${this.args(child(rest, 'Arguments'))})`;
      }
      case 'EqualityExpression': return `${text(c[1]).startsWith('!') ? '!' : ''}$eq(${this.expr(c[0])},${this.expr(c[2])})`;
      case 'CondExpression': return `(${this.expr(c[0])} ? ${this.expr(c[2])} : ${this.expr(c[4])})`;
      default:
        if (/Expression$/.test(kind(n))) return c.map((x) => (/Expression$/.test(kind(x)) ? ` ${this.expr(x)} ` : text(x))).join('');
        throw new Error('Not supported: ' + kind(n) + ' ' + text(n));
    }
  }
}

/* Small copies of the Apex types. */
const rx = (p, f = 'u') => new RegExp(p.replace(/\\-|_-\]/g, (m) => (m === '_-]' ? '_\\-]' : m)), f);
const $List = class {
  constructor(a) { this.a = [...a]; }
  [Symbol.iterator]() { return this.a[Symbol.iterator](); }
  size() { return this.a.length; }
  add(v) { this.a.push(v); }
  remove(i) { return this.a.splice(i, 1)[0]; }
  contains(v) { return this.a.includes(v); }
};
const $Set = class {
  constructor(a) { this.s = new Set(a); }
  [Symbol.iterator]() { return this.s[Symbol.iterator](); }
  size() { return this.s.size; }
  add(v) { this.s.add(v); }
  contains(v) { return this.s.has(v); }
};
const S = {
  length: (s) => s.length, trim: (s) => s.trim(), toLowerCase: (s) => s.toLowerCase(),
  contains: (s, x) => s.includes(x), startsWith: (s, x) => s.startsWith(x), endsWith: (s, x) => s.endsWith(x),
  replace: (s, a, b) => s.split(a).join(b), replaceAll: (s, a, b) => s.replace(rx(a, 'gu'), b),
  replaceFirst: (s, a, b) => s.replace(rx(a), b), removeEnd: (s, x) => (s.endsWith(x) ? s.slice(0, -x.length) : s),
  split: (s, x) => {
    const r = s.split(rx(x));
    while (r.length > 1 && r.at(-1) === '') r.pop();
    return new $List(r);
  },
  left: (s, n) => s.slice(0, n), right: (s, n) => s.slice(-n), substring: (s, a, b) => s.substring(a, b),
  substringBefore: (s, x) => (s.includes(x) ? s.slice(0, s.indexOf(x)) : s),
  substringAfter: (s, x) => (s.includes(x) ? s.slice(s.indexOf(x) + x.length) : ''),
  substringAfterLast: (s, x) => (s.includes(x) ? s.slice(s.lastIndexOf(x) + x.length) : ''),
  getLevenshteinDistance: (a, b) => {
    let row = [...Array(b.length + 1).keys()];
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  },
};
const same = (a, b) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b);
const check = (ok, message) => { if (!ok) throw new Error(message); };
const env = {
  $List, $Set, $tests: [], $eq: same,
  $at: (l, i) => { check(i >= 0 && i < l.a.length, 'List index out of bounds: ' + i); return l.a[i]; },
  $call: (t, m, a) => {
    check(t !== null && t !== undefined, 'Null pointer: ' + m);
    if (typeof t === 'string') { check(S[m], 'Unknown String method: ' + m); return S[m](t, ...a); }
    check(typeof t[m] === 'function', 'Unknown method: ' + m);
    return t[m](...a);
  },
  $String: { isBlank: (s) => s === null || s.trim() === '', join: (l, x) => [...l].join(x) },
  $Pattern: { matches: (p, s) => rx(`^(?:${p})$`).test(s) },
  $Assert: {
    // Apex compares strings in Assert.areEqual with their case.
    areEqual: (e, a, m) => check(e === a, `${m || ''} expected <${e}> but got <${a}>`),
    isTrue: (v, m) => check(v === true, m || 'expected true'), isFalse: (v, m) => check(v === false, m || 'expected false'),
    isNull: (v, m) => check(v === null, `${m || ''} expected null but got <${v}>`),
  },
};

let js = '';
for (const name of [...RULES, ...RULES.map((r) => r + 'Test')]) {
  const file = path.join(CLASSES, name + '.cls');
  if (!fs.existsSync(file)) continue;
  const unit = ApexParserFactory.createParser(fs.readFileSync(file, 'utf8')).compilationUnit();
  js += new Emitter().classDecl(all(unit, 'ClassDeclaration')[0], null) + '\n';
}
if (process.argv.includes('--print')) console.log(js);
new Function(...Object.keys(env), 'String', 'Pattern', 'Assert', js)(...Object.values(env), env.$String, env.$Pattern, env.$Assert);
let failed = 0;
for (const [name, run] of env.$tests) {
  try { run(); console.log('ok    ' + name); } catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message}`); }
}
console.log(`${env.$tests.length - failed} of ${env.$tests.length} tests passed`);
process.exit(failed || !env.$tests.length ? 1 : 0);
