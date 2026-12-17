import {compileFormula} from "./rotation.mjs";

export const storageKey = "planning_dsh_config";
export const rollbackKey = storageKey + "_before_import";
export const maxBytes = 4 * 1024 * 1024;
const kind = "planning-dsh", version = 1;
export const encode = data => JSON.stringify({format:kind,version,data});

const fail = field => { throw new Error("Configuration invalide (" + field + ")."); };
const str = (v,n=250) => typeof v === "string" && v.length <= n;
const int = (v,min=0,max=1000000) => Number.isInteger(v) && v>=min && v<=max;
const dict = v => !!v && typeof v === "object" && !Array.isArray(v);
const entries = (v, test) => dict(v) && Object.entries(v).every(([k,x]) => str(k) && test(x,k));
const list = (v,max,test) => Array.isArray(v) && v.length<=max && v.every(x=>test(x));
const day = v => str(v,10) && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v;
const nameList = v => list(v,200,x=>str(x) && x.trim() === x && !!x && !/[\r\n]/.test(x));
const badge = v => int(v,-1000000) || str(v,120);
const formula = v => { try { compileFormula(v); return true; } catch { return false; } };
const dateMap = (v,test) => entries(v,(x,k)=>day(k)&&test(x));
const typeMap = (v,test) => entries(v,(x,k)=>["D","Nd,N","A²,A"].includes(k)&&test(x));
const bool = v => typeof v === "boolean";

export function decode(raw) {
  if (!str(raw,maxBytes) || new Blob([raw]).size > maxBytes) throw new Error("Fichier trop volumineux (4 Mo maximum).");
  let config;
  try { config = JSON.parse(raw); } catch { throw new Error("Le fichier n’est pas un JSON valide."); }
  if (!dict(config) || config.format !== kind || config.version !== version) {
    throw new Error("Format non compatible. Utilisez un export du Planning DSH v0.38 ou ultérieur compatible.");
  }
  const d = config.data;
  if (!dict(d)) fail("données");
  const fields = {
    cycle: v=>list(v,200,x=>str(x,120)) && !!v.length,
    prenoms: nameList,
    dateDebut: v=>v===""||day(v),
    titre: v=>str(v), titrePrincipal: v=>str(v), dateCreation: v=>str(v,10),
    premierService: v=>int(v,0,199),
    formuleCustomMode: bool, algo: formula,
    badges: v=>entries(v,x=>dict(x)&&int(x.depart)&&dateMap(x.modifs,badge)),
    donnees: v=>list(v,10000,x=>dict(x)&&day(x.date)&&int(x.indexService,0,199)&&str(x.service,120)&&int(x.seqService,-1)&&entries(x.badges,badge)&&formula(x.formule)),
    plage: v=>v===null||(dict(v)&&day(v.debut)&&day(v.fin)),
    equipesMois: v=>list(v,350,nameList),
    modifsServices: v=>dateMap(v,x=>str(x,120)),
    retours5em: v=>typeMap(v,x=>dateMap(x,nameList)),
    compteurs5em: v=>typeMap(v,x=>entries(x,v=>int(v))),
    absences: v=>entries(v,x=>dateMap(x,bool)),
    utiliserFormuleAlternative: v=>entries(v,(x,k)=>/^\d{1,3}$/.test(k)&&(int(x,0,20)||bool(x))),
    formuleSpeciale: v=>entries(v,(x,k)=>/^\d{1,3}$/.test(k)&&bool(x))
  };
  for (const [field,test] of Object.entries(fields)) if (!test(d[field])) fail(field);
  if (d.donnees.some((row,i)=>i>0 && row.date<=d.donnees[i-1].date)) fail("ordre des jours");
  return asData(Object.fromEntries(Object.keys(fields).map(field => [field, d[field]])));
}

function asData(value) {
  if (Array.isArray(value)) return value.map(asData);
  if (!dict(value)) return value;
  const result = Object.create(null);
  for (const [key, item] of Object.entries(value)) result[key] = asData(item);
  return result;
}

// Never modify storage on validation failure, or if the backup cannot be saved.
export function replace(storage, candidate) {
  const checked = decode(candidate);
  const previous = storage.getItem(storageKey);
  if (previous !== null) storage.setItem(rollbackKey,previous);
  storage.setItem(storageKey,encode(checked));
}
