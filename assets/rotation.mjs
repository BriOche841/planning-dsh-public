export const defaultCycle = Object.freeze(["F22","Nd","D","A²","off","off","F20","N","16/22","A","off","off"]);
export const defaultFormula = "(depart + seqService) % nbPersonnes + 1";
const variables = new Set(["depart", "seqService", "nbPersonnes", "jour", "jourSem"]);
const functions = new Map([["Math.floor", Math.floor], ["Math.ceil", Math.ceil], ["Math.round", Math.round], ["Math.abs", Math.abs]]);
const operators = new Map([["+", (a,b)=>a+b], ["-", (a,b)=>a-b], ["*", (a,b)=>a*b], ["/", (a,b)=>a/b], ["%", (a,b)=>a%b]]);
const cache = new Map();

export function compileFormula(source) {
  if (typeof source !== "string" || source.length > 512) throw new Error("Formule trop longue.");
  if (cache.has(source)) return cache.get(source);
  const tokens = source.trim().match(/(?:\d+(?:\.\d+)?|[A-Za-z][\w.]*)|[^\s]/g) || [];
  let i = 0;
  const invalid = () => { throw new Error("Formule invalide : utilisez les variables et opérations indiquées."); };
  function take(w) { if (tokens[i] !== w) invalid(); i++; }
  function atom() {
    const token = tokens[i++];
    if (token === "(") { const inner = expression(0); take(")"); return inner; }
    if (token === "-" || token === "+") {
      const inner = atom();
      return vars => (token === "-" ? -1 : 1) * inner(vars);
    }
    if (token && /^\d/.test(token)) return () => Number(token);
    if (variables.has(token)) return vars => vars[token];
    if (functions.has(token)) {
      const fn = functions.get(token);
      take("("); const inner = expression(0); take(")");
      return vars => fn(inner(vars));
    }
    return invalid();
  }
  function expression(min) {
    let left = atom();
    while (operators.has(tokens[i])) {
      const op = tokens[i], priority = op === "+" || op === "-" ? 1 : 2;
      if (priority < min) break;
      i++;
      const first = left, right = expression(priority + 1), apply = operators.get(op);
      left = vars => apply(first(vars), right(vars));
    }
    return left;
  }
  const result = expression(0);
  if (i !== tokens.length) invalid();
  if (cache.size >= 128) cache.clear();
  cache.set(source, result);
  return result;
}

export function evaluerAlgo(formule, depart, seqService, nbPersonnes, dateKey, jour, jourSem) {
  try {
    const value = compileFormula(formule)({depart, seqService, nbPersonnes, jour, jourSem});
    return Number.isFinite(value) ? Math.round(value) : "";
  } catch { return ""; }
}

export function dateKey(date) {
  return [String(date.getFullYear()).padStart(4,"0"), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
}

export function generateMonth(start, first, cycle, count, formula, people, positions) {
  const debut = new Date(start + "T00:00:00");
  const an = debut.getFullYear(), mois = debut.getMonth();
  const dernierJour = new Date(an, mois + 1, 0).getDate();
  const rows = [];
  for (let j = debut.getDate(); j <= dernierJour; j++, first++) {
    const date = new Date(an, mois, j);
    const indexService = first % cycle.length;
    const service = cycle[indexService];
    const seqService = service !== "off" ? count++ : -1;
    const badges = Object.create(null);
    if (service !== "off") {
      for (const p of people) badges[p] = evaluerAlgo(formula, positions[p]?.depart || 0, seqService, people.length, dateKey(date), j, date.getDay());
    }
    rows.push({date,indexService,service,seqService,badges,formule:formula});
  }
  return rows;
}

export function detecterBornesMois(rows) {
  const result = [];
  for (const [i, row] of rows.entries()) {
    const mois = row.date.getMonth();
    const last = result[result.length - 1];
    if (!last || mois !== last.mois) result.push({debut:i,fin:i,mois});
    else last.fin = i;
  }
  return result;
}

// Absence masks a cell in the UI, never its planned assignment in statistics.
export function tallyBadges(rows, cycle, changes, width, badgeFor, sizeFor) {
  const services = [...new Set(cycle.filter(s => s !== "off"))];
  const days = Array.from({length:width+1}, () => Array(7).fill(0));
  const byService = Array.from({length:width+1}, () => Object.assign(Object.create(null), Object.fromEntries(services.map(s => [s,0]))));
  for (const row of rows) {
    const key = dateKey(row.date);
    const service = changes[key] || row.service;
    if (service === "off") continue;
    const badge = parseInt(badgeFor(row,key),10);
    if (badge >= 1 && badge <= width && badge <= sizeFor(key)) {
      days[badge][row.date.getDay()]++;
      if (Object.hasOwn(byService[badge],service)) byService[badge][service]++;
    }
  }
  return {days, byService, services};
}
